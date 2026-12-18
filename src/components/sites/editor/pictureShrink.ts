import { PAGE_PICTURE_LIMITS } from "@/lib/sites/blocks/pictures";

/**
 * How the browser makes a page picture ready before upload (SITES_FULL_EDITOR_ENABLED), as the
 * email header picker does for a banner: drawn at most 2,000 pixels wide, and encoded until it is
 * at most 900 KB if it can be, so one picture alone stays under the checks' weight advice. A JPEG is always drawn again, so the browser turns a phone photo the
 * right way up and its details go; a PNG or WebP with see-through parts stays a PNG and only gets
 * narrower. Pure: the picker runs the canvas and the tests run these on made-up sizes.
 */

export type PictureType = "image/png" | "image/jpeg" | "image/webp";

/** The widest a picture is drawn before upload. */
export const PICTURE_MAX_WIDTH = 2000;
/** What the ladder aims for, under the checks' weight advice; past it, the smallest result within the upload limit is sent. */
export const PICTURE_TARGET_BYTES = 900_000;

export function isPictureType(mime: string): mime is PictureType {
  return mime === "image/png" || mime === "image/jpeg" || mime === "image/webp";
}

/** The size a picture is drawn at: its own, scaled down (never up), keeping its shape, within `maxWidth` and the tallest a picture may be. */
export function pictureSize(width: number, height: number, maxWidth: number = PICTURE_MAX_WIDTH): { width: number; height: number } | null {
  if (!(width > 0) || !(height > 0)) return null;
  const scale = Math.min(1, maxWidth / width, PAGE_PICTURE_LIMITS.height / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** One try: the file as picked, or drawn again at most `maxWidth` wide in `mime`. */
export type PictureStep = "original" | { maxWidth: number; mime: "image/png" | "image/jpeg"; quality?: number };

/** The steps the picker tries, in order. */
export function pictureAttempts(input: { type: PictureType; opaque: boolean; width: number; height: number }): PictureStep[] {
  const jpeg = (maxWidth: number, quality: number): PictureStep => ({ maxWidth, mime: "image/jpeg", quality });
  const png = (maxWidth: number): PictureStep => ({ maxWidth, mime: "image/png" });
  const size = pictureSize(input.width, input.height);
  const fits = size !== null && size.width === input.width && size.height === input.height;
  const redraws = [jpeg(PICTURE_MAX_WIDTH, 0.85), jpeg(PICTURE_MAX_WIDTH, 0.75), jpeg(1600, 0.8), jpeg(1200, 0.8)];
  if (input.type === "image/jpeg") return redraws;
  if (input.opaque) return fits ? ["original", ...redraws] : redraws;
  return [fits ? "original" : png(PICTURE_MAX_WIDTH), png(1600), png(1200)];
}

/**
 * Try each step: the first result at most PICTURE_TARGET_BYTES, else the smallest within the upload
 * limit. "unreadable" when a step can't be encoded, "too_big" when nothing fits the limit.
 */
export async function climbPictureLadder<T extends { size: number }>(steps: readonly PictureStep[], encode: (step: PictureStep) => Promise<T | null>): Promise<{ step: PictureStep; result: T } | "unreadable" | "too_big"> {
  let smallest: { step: PictureStep; result: T } | null = null;
  for (const step of steps) {
    const result = await encode(step);
    if (!result) return "unreadable";
    if (result.size <= PICTURE_TARGET_BYTES) return { step, result };
    if (result.size <= PAGE_PICTURE_LIMITS.bytes && (!smallest || result.size < smallest.result.size)) smallest = { step, result };
  }
  return smallest ?? "too_big";
}

/** The name a picture is sent under: the picked name without its path or extension, with the extension of what's sent. */
export function pictureFileName(name: string, type: PictureType): string {
  const ext = type === "image/png" ? ".png" : type === "image/webp" ? ".webp" : ".jpg";
  const stem = (name.split(/[/\\]/).pop() ?? "").trim().replace(/\.(png|jpe?g|jfif|webp|gif|heic|heif|avif|svg|bmp|tiff?)$/i, "").trim() || "Page picture";
  return `${stem.slice(0, 200 - ext.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}${ext}`;
}
