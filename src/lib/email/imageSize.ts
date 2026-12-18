/**
 * An image's pixel size, read from its own header — no decoding, no dependency. Pure. The
 * email header-image upload uses it to refuse an oversized file (or a small file declaring a
 * huge size) and to record the size the band's `height` attribute is built from, so that
 * never depends on a browser's measurement. It also stores the file without its metadata
 * (stripImageMetadata), since the banner is served publicly to every recipient. An idea page's
 * pictures, which may also be WebP, are read and stripped the same way.
 */

export interface ImageSize {
  width: number;
  height: number;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/** PNG (the IHDR chunk), JPEG (the first SOFn segment) or WebP (its first chunk). Null when unreadable or zero. */
export function readImageSize(bytes: Uint8Array): ImageSize | null {
  return pngSize(bytes) ?? jpegSize(bytes) ?? webpSize(bytes);
}

const u16 = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const le16 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const le24 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
const le32 = (b: Uint8Array, i: number) => (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0;
const u32 = (b: Uint8Array, i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;

function sized(width: number, height: number): ImageSize | null {
  return width > 0 && height > 0 ? { width, height } : null;
}

/** The signature, then the first chunk, which must be IHDR: width at 16, height at 20 (big-endian). */
function pngSize(b: Uint8Array): ImageSize | null {
  if (b.length < 24 || PNG_SIGNATURE.some((v, i) => b[i] !== v)) return null;
  // "IHDR"
  if (b[12] !== 0x49 || b[13] !== 0x48 || b[14] !== 0x44 || b[15] !== 0x52) return null;
  return sized(u32(b, 16), u32(b, 20));
}

/** A start-of-frame marker: C0–CF, except DHT (C4), JPG (C8) and DAC (CC). */
const isSof = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

/**
 * Walk the segments after SOI until the first SOFn: its height is at +5 and width at +7 from
 * the marker's 0xFF. Stops (null) at SOS or EOI, on a bad marker, or on a segment that runs
 * past the end.
 */
function jpegSize(b: Uint8Array): ImageSize | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    // Fill bytes: any number of 0xFF before the marker.
    while (i < b.length && b[i] === 0xff) i++;
    if (i >= b.length) return null;
    const marker = b[i]!;
    i++;
    // Standalone markers carry no length: TEM, RST0–7, and a stray SOI.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (i + 2 > b.length) return null;
    const length = u16(b, i);
    if (length < 2 || i + length > b.length) return null;
    if (isSof(marker)) {
      // Length, precision (1), height (2), width (2).
      if (length < 7) return null;
      return sized(u16(b, i + 5), u16(b, i + 3));
    }
    i += length;
  }
  return null;
}

/**
 * The image without its metadata, for a file served publicly to every email recipient: a PNG
 * keeps only the chunks that draw it (IHDR, PLTE, tRNS, IDAT, IEND, and the colour ones gAMA,
 * cHRM, sRGB, iCCP, sBIT), so eXIf, tEXt/zTXt/iTXt (author, software, XMP), tIME and the rest
 * go; a JPEG loses COM and every APPn but a JFIF APP0 (its thumbnail dropped), the ICC profile
 * (APP2) and Adobe's colour transform (APP14), so EXIF (GPS, camera, orientation) and XMP go.
 * Whatever follows the end (IEND, EOI) goes too. A WebP keeps its picture (VP8 or VP8L), its
 * alpha (ALPH), its colour profile (ICCP) and its extended header (VP8X, with the EXIF and XMP
 * flags cleared), so EXIF, XMP and anything else go; an animated WebP is refused. The pixels are
 * copied as they are. Null when the file isn't a whole, readable PNG, JPEG or still WebP.
 */
export function stripImageMetadata(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length >= 8 && PNG_SIGNATURE.every((v, i) => bytes[i] === v)) return stripPng(bytes);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return stripJpeg(bytes);
  if (isWebp(bytes)) return stripWebp(bytes);
  return null;
}

/** "RIFF", the size of what follows, "WEBP": how every WebP file starts. */
function isWebp(b: Uint8Array): boolean {
  return b.length >= 12 && ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP");
}

interface WebpChunk {
  type: string;
  /** Where the chunk starts (its type) and ends (after its padding byte, when its size is odd). */
  start: number;
  end: number;
  payload: Uint8Array;
}

/**
 * The chunks after the header (type, size, payload, a padding byte when the size is odd), up to the
 * end the RIFF size gives. Null when that end is past the file, a chunk runs past it, bytes are
 * left over, or there are none. Whatever follows the RIFF end is not part of the file.
 */
function webpChunks(b: Uint8Array): WebpChunk[] | null {
  if (!isWebp(b)) return null;
  const riffEnd = 8 + le32(b, 4);
  if (riffEnd < 12 || riffEnd > b.length) return null;
  const chunks: WebpChunk[] = [];
  let i = 12;
  while (i + 8 <= riffEnd) {
    const size = le32(b, i + 4);
    const end = i + 8 + size + (size & 1);
    if (end > riffEnd) return null;
    chunks.push({ type: String.fromCharCode(b[i]!, b[i + 1]!, b[i + 2]!, b[i + 3]!), start: i, end, payload: b.subarray(i + 8, i + 8 + size) });
    i = end;
  }
  return i === riffEnd && chunks.length > 0 ? chunks : null;
}

/** A VP8 or VP8L frame's own size: a lossy frame holds it after its start code (14 bits each, at 6 and 8); a lossless one holds it less one after its signature byte (14 bits each). */
function frameSize(chunk: WebpChunk): ImageSize | null {
  const p = chunk.payload;
  if (chunk.type === "VP8 ") {
    if (p.length < 10 || p[3] !== 0x9d || p[4] !== 0x01 || p[5] !== 0x2a) return null;
    return sized(le16(p, 6) & 0x3fff, le16(p, 8) & 0x3fff);
  }
  if (chunk.type === "VP8L") {
    if (p.length < 5 || p[0] !== 0x2f) return null;
    const bits = le32(p, 1);
    return sized((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  return null;
}

/**
 * The picture's size. A simple file is one VP8 or VP8L frame, which holds it. An extended file
 * starts with VP8X, whose canvas holds width and height less one (24 bits each, at 4 and 7); its
 * frame must be the canvas's size, as decoders require, so a small canvas can't hide a huge frame.
 */
function webpSize(b: Uint8Array): ImageSize | null {
  const chunks = webpChunks(b);
  const first = chunks?.[0];
  if (!chunks || !first) return null;
  if (first.type !== "VP8X") return frameSize(first);
  const p = first.payload;
  if (p.length < 10) return null;
  const canvas = sized(le24(p, 4) + 1, le24(p, 7) + 1);
  const frame = chunks.find((c) => c.type === "VP8 " || c.type === "VP8L");
  if (!canvas || !frame) return null;
  const own = frameSize(frame);
  return own && own.width === canvas.width && own.height === canvas.height ? canvas : null;
}

/** The WebP chunks that draw a still picture as it looks. */
const WEBP_KEEP = new Set(["VP8X", "VP8 ", "VP8L", "ALPH", "ICCP"]);
/** VP8X's flags: the file has EXIF, the file has XMP, the file is animated. */
const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;
const VP8X_ANIMATION = 0x02;

/**
 * Chunk by chunk: the first must be VP8X, VP8 or VP8L, and there must be one VP8 or VP8L; an
 * animated file (the VP8X flag, ANIM or ANMF) is refused, since its frames aren't kept. The kept
 * chunks go into a new RIFF whose size is theirs.
 */
function stripWebp(b: Uint8Array): Uint8Array | null {
  const chunks = webpChunks(b);
  if (!chunks || !["VP8X", "VP8 ", "VP8L"].includes(chunks[0]!.type)) return null;
  if (chunks.filter((c) => c.type === "VP8 " || c.type === "VP8L").length !== 1) return null;
  if (chunks.some((c) => c.type === "ANIM" || c.type === "ANMF")) return null;
  const parts: Uint8Array[] = [];
  for (const c of chunks) {
    if (!WEBP_KEEP.has(c.type)) continue;
    if (c.type === "VP8X") {
      if (c.payload.length < 10 || c.payload[0]! & VP8X_ANIMATION) return null;
      const header = b.slice(c.start, c.end);
      header[8] = header[8]! & ~(VP8X_EXIF | VP8X_XMP);
      parts.push(header);
    } else parts.push(b.subarray(c.start, c.end));
  }
  const body = joined(parts);
  const out = new Uint8Array(12 + body.length);
  out.set([0x52, 0x49, 0x46, 0x46]); // "RIFF"
  const size = 4 + body.length;
  out.set([size & 0xff, (size >>> 8) & 0xff, (size >>> 16) & 0xff, (size >>> 24) & 0xff], 4);
  out.set([0x57, 0x45, 0x42, 0x50], 8); // "WEBP"
  out.set(body, 12);
  return out;
}

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const ascii = (b: Uint8Array, i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));

/** The chunks a PNG needs to be drawn as it looks: the critical four, transparency, and colour. */
const PNG_KEEP = new Set(["IHDR", "PLTE", "tRNS", "IDAT", "IEND", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT"]);

/**
 * Chunk by chunk (length, type, data, CRC), from IHDR to IEND; null if one runs past the end or
 * IEND never comes.
 */
function stripPng(b: Uint8Array): Uint8Array | null {
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const end = i + 12 + u32(b, i);
    if (end > b.length) return null;
    const type = String.fromCharCode(b[i + 4]!, b[i + 5]!, b[i + 6]!, b[i + 7]!);
    if (i === 8 && type !== "IHDR") return null;
    if (PNG_KEEP.has(type)) parts.push(b.subarray(i, end));
    if (type === "IEND") return joined(parts);
    i = end;
  }
  return null;
}

/** A JFIF APP0 payload without its thumbnail (version, units and density kept); null if it isn't one. */
function jfifWithoutThumbnail(payload: Uint8Array): Uint8Array | null {
  if (payload.length < 14 || !ascii(payload, 0, "JFIF\0")) return null;
  const kept = new Uint8Array(14);
  kept.set(payload.subarray(0, 12)); // "JFIF\0", version (2), units (1), X and Y density (2 each)
  return kept; // thumbnail width and height 0, and no thumbnail
}

/** An APPn or COM segment's payload as kept (possibly trimmed), or null to drop it. */
function keptPayload(marker: number, payload: Uint8Array): Uint8Array | null {
  if (marker === 0xe0) return jfifWithoutThumbnail(payload);
  if (marker === 0xe2) return ascii(payload, 0, "ICC_PROFILE\0") ? payload : null;
  if (marker === 0xee) return ascii(payload, 0, "Adobe") ? payload : null;
  return null; // every other APPn (EXIF, XMP, MPF, …) and COM
}

/**
 * In scan data, a marker starts at 0xFF unless a stuffed 0x00 or an RSTn follows (both are part
 * of the data); 0xFF 0xFF is fill before one.
 */
function startsMarker(b: Uint8Array, i: number): boolean {
  if (b[i] !== 0xff || i + 1 >= b.length) return false;
  const m = b[i + 1]!;
  return m !== 0x00 && !(m >= 0xd0 && m <= 0xd7);
}

/**
 * Segment by segment after SOI: APPn (E0–EF) and COM (FE) are kept only as keptPayload says,
 * everything else as it is; after SOS, its entropy-coded data runs to the next marker that
 * isn't a stuffed 0xFF00 or an RSTn. Ends at EOI; null if a segment runs past the end, a
 * marker isn't one, or EOI never comes.
 */
function stripJpeg(b: Uint8Array): Uint8Array | null {
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) return null;
    // Fill bytes: any number of 0xFF before the marker.
    while (i < b.length && b[i] === 0xff) i++;
    if (i >= b.length) return null;
    const marker = b[i]!;
    i++;
    if (marker === 0xd9) {
      parts.push(Uint8Array.of(0xff, 0xd9));
      return joined(parts);
    }
    // Standalone markers carry no length: TEM and RST0–7. A second SOI isn't a JPEG.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(Uint8Array.of(0xff, marker));
      continue;
    }
    if (marker === 0xd8 || marker === 0x00) return null;
    if (i + 2 > b.length) return null;
    const length = u16(b, i);
    if (length < 2 || i + length > b.length) return null;
    const end = i + length;
    if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) {
      const payload = keptPayload(marker, b.subarray(i + 2, end));
      if (payload) {
        const kept = payload.length + 2;
        parts.push(Uint8Array.of(0xff, marker, kept >> 8, kept & 0xff), payload);
      }
      i = end;
      continue;
    }
    let next = end;
    if (marker === 0xda) {
      // SOS: the scan's data follows its header, up to the next real marker.
      while (next < b.length && !startsMarker(b, next)) next++;
    }
    parts.push(b.subarray(i - 2, next));
    i = next;
  }
  return null;
}
