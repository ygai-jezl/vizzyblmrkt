import sharp, { type Metadata, type Sharp } from "sharp";

/** A page 17,000 pixels long at twice its size. */
const MAX_PIXELS = 50_000_000;
const MAX_UNPACKED = 100_000_000;

/**
 * How many bytes a picture takes to open. Most are read a strip at a time and need next to nothing.
 * But a WebP, a progressive JPEG and an interlaced PNG are unpacked whole before the first pixel is
 * known, and so is a photo that has to be turned: one of a few megabytes can take half a gigabyte.
 */
function unpacked({ format, width, height, channels, depth, isProgressive, chromaSubsampling, orientation = 1 }: Metadata): number {
  const each = () => {
    if (format === "webp") return 4 * channels;
    if (format === "png") return isProgressive ? channels * (depth === "ushort" ? 2 : 1) : 0;
    const whole = chromaSubsampling === "4:2:0" ? 3 : 2 * channels;
    return (isProgressive ? whole : 0) + (orientation > 4 ? channels : 0);
  };
  return width * height * each();
}

/** Opens a picture somebody uploaded, the right way up. Throws when it isn't a PNG, JPEG or WebP, or when the server hasn't the memory for it. */
export async function openImage(file: Uint8Array): Promise<Sharp> {
  // A phone keeps a photo as its sensor saw it, with a note of which way up it goes.
  const image = sharp(file, { limitInputPixels: MAX_PIXELS, autoOrient: true });
  const about = await image.metadata();
  if (!["png", "jpeg", "webp"].includes(about.format)) throw new Error("This isn't a picture a slide can show.");
  if (unpacked(about) > MAX_UNPACKED) throw new Error("This picture is too large to open.");
  return image;
}
