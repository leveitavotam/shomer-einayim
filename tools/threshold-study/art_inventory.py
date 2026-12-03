"""Enumerate a WooCommerce category and its product galleries."""
from concurrent.futures import ThreadPoolExecutor
import json
import re
import time
from urllib.parse import urljoin, urlsplit
from xml.etree import ElementTree

from bs4 import BeautifulSoup
from inference import public_get
from replay import GORDON

SITE = "https://gordonart.co.il/"
SLUG = GORDON.rstrip("/").split("/")[-1]
HOSTS = {"gordonart.co.il", "www.gordonart.co.il"}
API = urljoin(SITE, "wp-json/wc/store/v1/products")
LIMIT = 4_000_000


def local_url(base, value):
    url = urljoin(base, value)
    parts = urlsplit(url)
    if parts.scheme in {"http", "https"} and parts.hostname in HOSTS:
        return url.split("#")[0]
    return None


def html(url):
    return BeautifulSoup(public_get(url, LIMIT), "html.parser")


def inventory(deadline):
    products, failures, sources, gallery = {}, {}, {}, {}
    direct = set()

    def add_product(value, trusted):
        url = local_url(SITE, value)
        if url:
            parts = urlsplit(url)
            key = parts.path.rstrip("/") if "/product/" in parts.path or not parts.query else parts.path + "?" + parts.query
            products[key] = (url, trusted or products.get(key, (None, False))[1])

    def add_image(target, address, value):
        if not value:
            return
        url = local_url(address, value)
        if url and "/uploads/" in urlsplit(url).path:
            target.add(url)

    try:
        cats = json.loads(public_get(API + "/categories?slug=" + SLUG, LIMIT))
        cat = next(item for item in cats if item["slug"] == SLUG)
        count = int(cat["count"])
        for page in range(1, (count + 49) // 50 + 1):
            if time.monotonic() >= deadline:
                break
            result = json.loads(public_get(f"{API}?category={int(cat['id'])}&per_page=50&page={page}", LIMIT))
            for item in result:
                add_product(item["permalink"], True)
                for image in item.get("images", []):
                    add_image(direct, SITE, image.get("src"))
        sources["woo_category_reported_count"] = count
        sources["woo_products_found"] = len(products)
    except Exception as error:
        failures["WooCommerce Store API"] = type(error).__name__

    pages = [GORDON]
    visited = set()
    while pages and time.monotonic() < deadline:
        url = pages.pop(0)
        if url in visited:
            continue
        visited.add(url)
        try:
            soup = html(url)
            for a in soup.select(".products .product a[href], .woocommerce-loop-product__link[href]"):
                if "/product/" in a["href"]:
                    add_product(a["href"], True)
            for a in soup.select(".woocommerce-pagination a[href], a[rel~=next], .page-numbers[href]"):
                link = local_url(url, a["href"])
                if link and SLUG in link and link not in visited and link not in pages:
                    pages.append(link)
            for image in soup.select(".products .product img"):
                add_image(direct, url, image.get("data-src") or image.get("src"))
        except Exception as error:
            failures[url] = type(error).__name__
    sources["category_pages_attempted"] = len(visited)
    sources["category_pages_pending"] = len(pages)

    maps = [urljoin(SITE, p) for p in ("sitemap_index.xml", "wp-sitemap.xml", "sitemap.xml")]
    mapped = set()
    while maps and time.monotonic() < deadline:
        url = maps.pop(0)
        if url in mapped:
            continue
        mapped.add(url)
        try:
            root = ElementTree.fromstring(public_get(url, LIMIT))
            for entry in root:
                loc = entry.find("{*}loc")
                link = local_url(url, loc.text.strip()) if loc is not None and loc.text else None
                if not link:
                    continue
                if entry.tag.endswith("sitemap") and re.search(r"(product|sitemap.index)", link, re.I):
                    maps.append(link)
                elif "/product/" in link:
                    add_product(link, False)
        except Exception as error:
            failures[url] = type(error).__name__
    sources["sitemaps_attempted"] = len(mapped)
    sources["sitemaps_pending"] = len(maps)

    def read_product(item):
        key, (address, trusted) = item
        try:
            soup = html(address)
            if not trusted:
                links = soup.select(".posted_in a[href], .woocommerce-breadcrumb a[href], .product_meta a[href], a[rel~=tag]")
                if not any(SLUG in a["href"] for a in links):
                    return key, "category-unconfirmed", []
            images = set()
            for a in soup.select(".woocommerce-product-gallery a[href], .woocommerce-product-gallery img, .product-gallery img"):
                value = a.get("href") or a.get("data-large_image") or a.get("data-src") or a.get("src")
                add_image(images, address, value)
            for meta in soup.select('meta[property="og:image"][content]'):
                add_image(images, address, meta["content"])
            return key, "ok" if images else "no-gallery-images", sorted(images)
        except Exception as error:
            return key, type(error).__name__, []

    batch = list(products.items())
    attempted = {}
    with ThreadPoolExecutor(max_workers=8) as pool:
        for offset in range(0, len(batch), 16):
            if time.monotonic() >= deadline:
                break
            for key, status, images in pool.map(read_product, batch[offset:offset + 16]):
                attempted[key] = status
                if images:
                    gallery[products[key][0]] = images
                    direct.update(images)
    coverage = {
        "sources": sources, "failures": failures, "products": {
            url: {"category_confirmed_by_listing": trusted, "status": attempted.get(key, "pending")}
            for key, (url, trusted) in products.items()
        }, "galleries": gallery,
    }
    return sorted(direct), coverage
