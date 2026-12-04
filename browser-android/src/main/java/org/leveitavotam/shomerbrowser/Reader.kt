package org.leveitavotam.shomerbrowser

import android.graphics.BitmapFactory
import android.net.Uri
import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import org.jsoup.Jsoup
import org.jsoup.nodes.Element
import org.jsoup.safety.Cleaner
import org.jsoup.safety.Safelist
import java.io.ByteArrayOutputStream
import java.net.Proxy
import java.util.concurrent.TimeUnit

internal const val ORIGIN = "https://appassets.androidplatform.net"
private const val MAX_HTML = 2 * 1024 * 1024
private const val MAX_IMAGE = 12 * 1024 * 1024

internal fun remoteUrl(value: String): String? {
    if (value.length > 4096) return null
    val url = value.toHttpUrlOrNull() ?: return null
    if (!url.isHttps || url.port != 443 || url.username.isNotEmpty() || url.password.isNotEmpty() ||
        url.host == "appassets.androidplatform.net") return null
    return url.toString()
}

internal fun localUrl(route: String, remote: String): String =
    "$ORIGIN/$route/" + Uri.encode(remote)

internal class Reader {
    private val client = OkHttpClient.Builder()
        .proxy(Proxy.NO_PROXY)
        .dns(object : Dns {
            override fun lookup(hostname: String): List<java.net.InetAddress> =
                Dns.SYSTEM.lookup(hostname).filter { address ->
                    val bytes = address.address
                    !address.isAnyLocalAddress && !address.isLoopbackAddress &&
                        !address.isLinkLocalAddress && !address.isSiteLocalAddress &&
                        !address.isMulticastAddress &&
                        !(bytes.size == 16 && (bytes[0].toInt() and 0xfe) == 0xfc) &&
                        !(bytes.size == 4 && bytes[0].toInt() == 100 && (bytes[1].toInt() and 0xc0) == 64)
                }.ifEmpty { throw java.net.UnknownHostException(hostname) }
        })
        .followRedirects(false)
        .callTimeout(12, TimeUnit.SECONDS)
        .build()

    fun page(url: String): String {
        val (address, bytes) = download(url, MAX_HTML, "text/html")
        val document = Jsoup.parse(bytes.inputStream(), null, address)
        return render(document, address)
    }

    fun image(url: String): ByteArray {
        val (_, bytes) = download(url, MAX_IMAGE, "image/*")
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
        require(options.outWidth in 1..8192 && options.outHeight in 1..8192)
        require(options.outWidth.toLong() * options.outHeight <= 16_000_000)
        return bytes
    }

    private fun download(url: String, limit: Int, accept: String): Pair<String, ByteArray> {
        var address = url
        repeat(5) {
            val request = Request.Builder().url(requireNotNull(remoteUrl(address)))
                .header("Accept", accept).build()
            client.newCall(request).execute().use { response ->
                if (response.code in listOf(301, 302, 303, 307, 308)) {
                    address = requireNotNull(request.url.resolve(requireNotNull(response.header("Location")))).toString()
                    return@repeat
                }
                check(response.isSuccessful)
                val body = requireNotNull(response.body)
                check(body.contentLength() <= limit)
                if (accept == "text/html") {
                    val type = body.contentType()
                    check(type?.type == "text" && type.subtype == "html")
                }
                val output = ByteArrayOutputStream()
                val input = body.byteStream()
                val chunk = ByteArray(8192)
                while (true) {
                    val count = input.read(chunk)
                    if (count < 0) break
                    check(output.size() + count <= limit)
                    output.write(chunk, 0, count)
                }
                return address to output.toByteArray()
            }
        }
        error("Redirect limit")
    }

    companion object {
        fun render(source: org.jsoup.nodes.Document, address: String): String {
            // Strip author-created placeholders and remove all author-controlled attributes.
            source.select("[data-photo]").removeAttr("data-photo")
            source.select("script,style,noscript,template,iframe,object,embed,svg,math,canvas,video,audio,form").remove()
            val photos = source.select("img")
            photos.forEachIndexed { index, photo ->
                val url = remoteUrl(photo.absUrl("src"))
                val placeholder = Element("span").text(photo.attr("alt"))
                if (index < 120 && url != null) placeholder.attr("data-photo", Uri.encode(url))
                photo.replaceWith(placeholder)
            }
            source.select("a").forEach { link ->
                val url = remoteUrl(link.absUrl("href"))
                link.clearAttributes()
                if (url != null) link.attr("href", localUrl("page", url))
            }
            val allowed = Safelist.none()
                .addTags("a", "p", "div", "span", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li",
                    "br", "hr", "strong", "em", "b", "i", "blockquote", "pre", "code", "table", "thead",
                    "tbody", "tr", "th", "td", "figure", "figcaption", "section", "main", "article")
                .addAttributes("a", "href")
                .addProtocols("a", "href", "https")
                .addAttributes("span", "data-photo")
            val clean = Cleaner(allowed).clean(source)
            val title = Element("h1").text(source.title().ifBlank { Uri.parse(address).host.orEmpty() })
            return shell(title.outerHtml() + clean.body().html())
        }

        fun shell(body: String, message: String = "מכין מנוע סינון…", engine: Boolean = true): String = """
            <!doctype html><html lang="he" dir="auto"><head><meta charset="utf-8">
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <link rel="stylesheet" href="/assets/reader.css"></head><body>
            <p id="status" role="status">$message</p>
            <canvas id="work" hidden></canvas><article ${if (engine) "hidden" else ""}>$body</article>
            ${if (engine) """<script type="module" src="/assets/reader.js"></script>""" else ""}
            </body></html>
        """.trimIndent()
    }
}
