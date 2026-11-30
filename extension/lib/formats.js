// זיהוי סוג קובץ התמונה לפי הבייטים עצמם (לא לפי מה שהשרת טוען),
// וזיהוי תמונות מונפשות. כל ספק => תוצאה מחמירה.

const ascii = (bytes, start, len) => {
  let s = '';
  for (let i = start; i < start + len && i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
};

/**
 * @param {Uint8Array} bytes
 * @returns {{kind: string, mime: string}}
 */
export function sniffFormat(bytes) {
  if (bytes.length < 4) return { kind: 'unknown', mime: '' };
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { kind: 'jpeg', mime: 'image/jpeg' };
  if (bytes[0] === 0x89 && ascii(bytes, 1, 3) === 'PNG') return { kind: 'png', mime: 'image/png' };
  if (ascii(bytes, 0, 4) === 'GIF8') return { kind: 'gif', mime: 'image/gif' };
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return { kind: 'webp', mime: 'image/webp' };
  if (ascii(bytes, 4, 4) === 'ftyp') {
    const brands = ftypBrands(bytes);
    if (brands.some((b) => b === 'avif' || b === 'avis')) return { kind: 'avif', mime: 'image/avif' };
    return { kind: 'unknown', mime: '' };
  }
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) return { kind: 'bmp', mime: 'image/bmp' };
  if (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0) return { kind: 'ico', mime: 'image/x-icon' };
  if (looksLikeSvg(bytes)) return { kind: 'svg', mime: 'image/svg+xml' };
  return { kind: 'unknown', mime: '' };
}

function ftypBrands(bytes) {
  const size = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
  const end = Math.min(size || 32, bytes.length, 256);
  const brands = [ascii(bytes, 8, 4)];
  for (let i = 16; i + 4 <= end; i += 4) brands.push(ascii(bytes, i, 4));
  return brands;
}

function headText(bytes, max = 4096) {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, Math.min(max, bytes.length)));
  } catch (_) {
    return '';
  }
}

function looksLikeSvg(bytes) {
  const t = headText(bytes).replace(/^﻿/, '').trimStart().toLowerCase();
  if (!(t.startsWith('<svg') || t.startsWith('<?xml') || t.startsWith('<!--') || t.startsWith('<!doctype svg'))) return false;
  if (t.includes('<html')) return false;
  return t.includes('<svg');
}

/**
 * האם התמונה מונפשת (או שלא ניתן לקבוע בוודאות).
 * @param {Uint8Array} bytes
 * @param {string} kind
 */
export function isAnimated(bytes, kind) {
  switch (kind) {
    case 'gif': return gifFrameCount(bytes) !== 1;          // שגיאת פענוח => נחשב מונפש
    case 'png': return pngIsAnimated(bytes);
    case 'webp': return webpIsAnimated(bytes);
    case 'avif': return ftypBrands(bytes).includes('avis');
    case 'svg': return svgIsAnimated(bytes);
    default: return false;
  }
}

/** מספר הפריימים ב-GIF, או -1 אם הקובץ פגום */
export function gifFrameCount(b) {
  try {
    if (b.length < 13) return -1;
    let p = 6;
    const packed = b[p + 4];
    p += 7;
    if (packed & 0x80) p += 3 * (1 << ((packed & 0x07) + 1));
    let frames = 0;
    const skipSubBlocks = () => {
      while (p < b.length) {
        const n = b[p++];
        if (n === 0) return true;
        p += n;
      }
      return false;
    };
    while (p < b.length) {
      const block = b[p++];
      if (block === 0x3b) return frames;                 // trailer
      if (block === 0x21) {                              // extension
        p++;                                             // label
        if (!skipSubBlocks()) return -1;
      } else if (block === 0x2c) {                       // image descriptor
        if (p + 9 > b.length) return -1;
        const lp = b[p + 8];
        p += 9;
        if (lp & 0x80) p += 3 * (1 << ((lp & 0x07) + 1));
        p++;                                             // LZW min code size
        if (!skipSubBlocks()) return -1;
        frames++;
        if (frames > 1) return frames;
      } else {
        return -1;
      }
    }
    return frames || -1;
  } catch (_) {
    return -1;
  }
}

function pngIsAnimated(b) {
  let p = 8;
  while (p + 8 <= b.length) {
    const len = ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
    const type = ascii(b, p + 4, 4);
    if (type === 'acTL') return true;
    if (type === 'IDAT' || type === 'IEND') return false;
    p += 12 + len;
  }
  return true; // לא הגענו ל-IDAT – קובץ חשוד
}

function webpIsAnimated(b) {
  if (ascii(b, 12, 4) === 'VP8X') return (b[20] & 0x02) !== 0;
  return false;
}

function svgIsAnimated(bytes) {
  const t = new TextDecoder('utf-8', { fatal: false }).decode(bytes).toLowerCase();
  return /<animate|<set[\s>]|@keyframes|animation\s*:|animation-name/.test(t);
}
