import { crc32 } from "node:zlib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { openImage } from "./images";

const small = (channels: 3 | 4 = 3) => sharp({ create: { width: 64, height: 64, channels, background: { r: 200, g: 80, b: 40, alpha: 0.5 } } });
type Size = [width: number, height: number];

/** The same file, but it says it is another size. Nothing this large is ever made or opened here. */
const png = (file: Buffer, [width, height]: Size) => {
  const out = Buffer.from(file);
  out.writeUInt32BE(width, 16);
  out.writeUInt32BE(height, 20);
  out.writeUInt32BE(crc32(out.subarray(12, 29)), 29);
  return out;
};
const jpeg = (file: Buffer, [width, height]: Size) => {
  const out = Buffer.from(file);
  // The part that says how the picture is kept: C0 when it goes from top to bottom, C2 when it sharpens as it loads.
  for (let at = 2; ; at += 2 + out.readUInt16BE(at + 2)) {
    if (out[at + 1] !== 0xc0 && out[at + 1] !== 0xc2) continue;
    out.writeUInt16BE(height, at + 5);
    out.writeUInt16BE(width, at + 7);
    return out;
  }
};
const webp = (file: Buffer, [width, height]: Size) => {
  const out = Buffer.from(file);
  const at = out.indexOf(Buffer.from([0x9d, 0x01, 0x2a]));
  out.writeUInt16LE(width, at + 3);
  out.writeUInt16LE(height, at + 5);
  return out;
};
const turned = (progressive: boolean) => small().withMetadata({ orientation: 6 }).jpeg({ progressive }).toBuffer();

describe("a picture somebody uploaded", () => {
  const most: Size = [7000, 7000]; // 49 million pixels
  const past: Size = [7100, 7100];
  it.each([
    ["a PNG", small().png().toBuffer(), png, most, past],
    ["a JPEG", small().jpeg().toBuffer(), jpeg, most, past],
    ["a PNG that sharpens as it loads", small().png({ progressive: true }).toBuffer(), png, [5700, 5800], [5800, 5800]],
    ["one with see-through parts", small(4).png({ progressive: true }).toBuffer(), png, [5000, 4990], [5000, 5010]],
    ["one with 16 bits a colour", small().toColourspace("rgb16").png({ progressive: true }).toBuffer(), png, [4000, 4100], [4100, 4100]],
    ["a JPEG that sharpens as it loads", small().jpeg({ progressive: true }).toBuffer(), jpeg, [5700, 5800], [5800, 5800]],
    ["one that keeps every pixel's colour", small().jpeg({ progressive: true, chromaSubsampling: "4:4:4" }).toBuffer(), jpeg, [4000, 4100], [4100, 4100]],
    ["a photo to turn the right way up", turned(false), jpeg, [5700, 5800], [5800, 5800]],
    ["one to turn that sharpens as it loads", turned(true), jpeg, [4000, 4100], [4100, 4100]],
    ["a WebP", small().webp().toBuffer(), webp, [2850, 2900], [2900, 2900]],
  ] as [string, Promise<Buffer>, (file: Buffer, size: Size) => Buffer, Size, Size][])("opens, unless it would take too much memory: %s", async (_name, file, saying, fits, tooLarge) => {
    const about = await (await openImage(saying(await file, fits))).metadata();
    expect([about.width, about.height]).toEqual(fits);
    await expect(openImage(saying(await file, tooLarge))).rejects.toThrow(tooLarge === past ? "pixel limit" : "too large");
  });

  it("comes out as it went in", async () => {
    const file = await small(4).png({ progressive: true }).toBuffer();
    const { data, info } = await (await openImage(file)).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height, ...data.subarray(0, 4)]).toEqual([64, 64, 200, 80, 40, 128]);
  });

  it("is a PNG, a JPEG or a WebP and nothing else", async () => {
    await expect(openImage(await small().gif().toBuffer())).rejects.toThrow("isn't a picture");
    await expect(openImage(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>`))).rejects.toThrow("isn't a picture");
    await expect(openImage(await small().tiff().toBuffer())).rejects.toThrow("isn't a picture");
    await expect(openImage(Buffer.from("just some words"))).rejects.toThrow();
  });
});
