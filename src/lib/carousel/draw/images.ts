import sharp, { type Metadata, type Sharp } from "sharp";
import { inTurn } from "./queue";

// The server has about one core, shared with everyone it is answering: one thread a picture, and
// nothing kept from one picture to the next.
sharp.concurrency(1);
sharp.cache(false);
// An Android phone's HDR photo is a JPEG with more behind it. This reader of theirs doesn't say how
// the JPEG is kept, so we couldn't tell what it takes. The ordinary one does, and shows the same photo.
sharp.block({ operation: ["VipsForeignLoadUhdr"] });

/** A page 17,000 pixels long at twice its size. */
const MAX_PIXELS = 50_000_000;
const MAX_UNPACKED = 100_000_000;
/** How often a JPEG may draw itself again, each time sharper. Most do it about ten times. A small file can ask for thousands, and each takes a few thousandths of a second. */
const MAX_SCANS = 500;
const SCAN = Buffer.from([0xff, 0xda]);
/** The parts of a PNG that say what it looks like. The rest are notes, and eighty kilobytes of those can unpack to half a gigabyte. */
const PNG_PARTS = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "cICP", "eXIf"]);

/**
 * How many bytes a picture takes to open. Most are read a strip at a time and need next to nothing.
 * But a WebP, a progressive JPEG and an interlaced PNG are unpacked whole before the first pixel is
 * known, and so is a picture that has to be turned: one of a few megabytes can take half a gigabyte.
 */
function unpacked({ format, width, height, channels, depth, isProgressive, chromaSubsampling, orientation = 1 }: Metadata): number {
  const each = () => {
    if (format === "webp") return 4 * channels;
    const pixel = channels * (depth === "ushort" ? 2 : 1);
    const whole = format === "png" ? pixel : chromaSubsampling === "4:2:0" ? 3 : 2 * channels;
    // The first two ways up are read as they are kept. The others need its far end first.
    return (isProgressive ? whole : 0) + (orientation > 2 ? pixel : 0);
  };
  return width * height * each();
}

function scansIn(jpeg: Buffer): number {
  let scans = 0;
  for (let at = jpeg.indexOf(SCAN); at >= 0 && scans <= MAX_SCANS; at = jpeg.indexOf(SCAN, at + 2)) scans++;
  return scans;
}

function withoutNotes(png: Buffer): Buffer {
  const kept = [png.subarray(0, 8)];
  for (let at = 8; at + 12 <= png.length; ) {
    const end = at + 12 + png.readUInt32BE(at);
    if (PNG_PARTS.has(png.toString("latin1", at + 4, at + 8))) kept.push(png.subarray(at, end));
    at = end;
  }
  return Buffer.concat(kept);
}

/**
 * How many pixels across make one of the page's, when a screenshot says so: a Mac writes 144 dots an
 * inch for a screen with two. The usual 72 and 96 say nothing, because any program writes those.
 */
export function densityIn(png: Buffer): number | undefined {
  if (png.toString("latin1", 1, 4) !== "PNG") return undefined;
  for (let at = 8; at + 21 <= png.length; at += 12 + png.readUInt32BE(at)) {
    const part = png.toString("latin1", at + 4, at + 8);
    if (part === "IDAT") return undefined;
    if (part !== "pHYs") continue;
    // Dots a metre, and a 1 that says it's metres.
    const density = Math.round(png.readUInt32BE(at + 8) * 0.0254) / 72;
    return png[at + 16] === 1 && (density === 2 || density === 3) ? density : undefined;
  }
  return undefined;
}

/** Opens a picture somebody uploaded, the right way up. Throws when it isn't a PNG, JPEG or WebP, or when the server hasn't the memory or the time for it. */
export async function openImage(file: Uint8Array): Promise<Sharp> {
  const whole = Buffer.from(file.buffer, file.byteOffset, file.byteLength);
  const bytes = whole.toString("latin1", 1, 4) === "PNG" ? withoutNotes(whole) : whole;
  // A phone keeps a photo as its sensor saw it, with a note of which way up it goes.
  const image = sharp(bytes, { limitInputPixels: MAX_PIXELS, autoOrient: true });
  const about = await image.metadata();
  if (!["png", "jpeg", "webp"].includes(about.format)) throw new Error("This isn't a picture a slide can show.");
  if (unpacked(about) > MAX_UNPACKED) throw new Error("This picture is too large to open.");
  if (about.format === "jpeg" && scansIn(bytes) > MAX_SCANS) throw new Error("This picture takes too long to open.");
  return image;
}

/** How large a picture is, the right way up. Throws as openImage does. */
export async function uprightSize(file: Uint8Array): Promise<{ width: number; height: number }> {
  const { width, height } = (await (await openImage(file)).metadata()).autoOrient;
  return { width, height };
}

/** The same picture the right way up in its own pixels, to keep without the note that says how to turn it. Throws as openImage does, and when too many slides are waiting. */
export async function uprightFile(file: Uint8Array): Promise<Uint8Array> {
  const image = await openImage(file);
  const { orientation = 1 } = await image.metadata();
  return orientation === 1 ? file : inTurn(() => image.jpeg({ quality: 90, force: false }).toBuffer());
}

/** The picture as a model is shown it: no more than `most` pixels either way, and a JPEG, whose small words stay sharp when every pixel keeps its own colour. Throws as openImage does, and when too many slides are waiting. */
export async function forModel(file: Uint8Array, most: number): Promise<{ image: Uint8Array; mimeType: "image/jpeg" }> {
  return inTurn(async () => {
    const image = await openImage(file);
    return { image: await image.resize(most, most, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer(), mimeType: "image/jpeg" };
  });
}

/** The whole picture in greys, `width` across, for finding the gaps in it (edges.ts). Throws as openImage does, and when too many slides are waiting. */
export async function greysOf(file: Uint8Array, width: number): Promise<{ data: Uint8Array; width: number; height: number }> {
  return inTurn(async () => {
    const image = await openImage(file);
    const { data, info } = await image.resize(width).flatten({ background: "#fff" }).greyscale().raw().toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  });
}
