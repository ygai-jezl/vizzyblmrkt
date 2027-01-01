import { crc32, deflateSync } from "node:zlib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { densityIn, openImage } from "./images";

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
/** The same photo as an Android phone keeps it for bright screens: a second, small picture after it, and notes in both that say so. */
const hdr = async (photo: Promise<Buffer>) => {
  const [first, second] = await Promise.all([photo, small().resize(16).jpeg().toBuffer()]);
  const [says, lists, how] = [
    "ffe2002275726e3a69736f3a7374643a69736f3a74733a32313439363a2d310000000000",
    "ffe200584d5046004d4d002a000000080003b00000070000000430313030b00100040000000100000002b0020007000000200000003200000000000300000005319c0000000000000000000000000000975f00052be700000000",
    "ffe2005b75726e3a69736f3a7374643a69736f3a74733a32313439363a2d3100000000004000000000000000010059f5410010000000000000000000010059f54100100000000000010000000100000000000000010000000000000001",
  ].map((note) => Buffer.from(note, "hex"));
  return Buffer.concat([first.subarray(0, 2), says!, lists!, first.subarray(2), second.subarray(0, 2), how!, second.subarray(2)]);
};
/** A PNG with one more part before its picture. */
const withPart = (file: Buffer, name: string, content: Buffer) => {
  const part = Buffer.concat([Buffer.alloc(4), Buffer.from(name, "latin1"), content, Buffer.alloc(4)]);
  part.writeUInt32BE(content.length, 0);
  part.writeUInt32BE(crc32(part.subarray(4, -4)), part.length - 4);
  return Buffer.concat([file.subarray(0, 33), part, file.subarray(33)]);
};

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
    ["a photo that is upside down", small().withMetadata({ orientation: 3 }).jpeg().toBuffer(), jpeg, [5700, 5800], [5800, 5800]],
    ["a photo that is the other way round, as in a mirror", small().withMetadata({ orientation: 2 }).jpeg().toBuffer(), jpeg, most, past],
    ["a PNG to turn", small().withMetadata({ orientation: 6 }).png().toBuffer(), png, [5700, 5800], [5800, 5800]],
    ["one to turn with 16 bits a colour", small().toColourspace("rgb16").withMetadata({ orientation: 6 }).png().toBuffer(), png, [4000, 4100], [4100, 4100]],
    ["an Android phone's photo for bright screens", hdr(small().jpeg({ progressive: true, chromaSubsampling: "4:4:4" }).toBuffer()), jpeg, [4000, 4100], [4100, 4100]],
    ["a WebP", small().webp().toBuffer(), webp, [2850, 2900], [2900, 2900]],
  ] as [string, Promise<Buffer>, (file: Buffer, size: Size) => Buffer, Size, Size][])("opens, unless it would take too much memory: %s", async (_name, file, saying, fits, tooLarge) => {
    const about = await (await openImage(saying(await file, fits))).metadata();
    expect([about.width, about.height]).toEqual(fits);
    await expect(openImage(saying(await file, tooLarge))).rejects.toThrow(tooLarge === past ? "pixel limit" : "too large");
  });

  it.each([
    ["every pixel's own colour", { progressive: true }],
    ["a list of its colours, and how solid each is", { palette: true }],
  ])("comes out as it went in: a PNG with %s", async (_name, how) => {
    const { data, info } = await (await openImage(await small(4).png(how).toBuffer())).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height, ...data.subarray(0, 4)]).toEqual([64, 64, 200, 80, 40, 128]);
  });

  it("is opened without the notes in a PNG, which can be packed so tight that they fill the server's memory", async () => {
    const plain = await small(4).withMetadata({ orientation: 6, icc: "p3" }).png().toBuffer();
    const note = Buffer.concat([Buffer.from("Comment\0\0"), deflateSync(Buffer.alloc(1_000_000, "a"))]);
    const noted = withPart(withPart(plain, "zTXt", note), "tEXt", Buffer.from("Author\0Acme"));
    expect((await sharp(noted).metadata()).comments).toHaveLength(2);
    const { comments, orientation, icc } = await (await openImage(noted)).metadata();
    expect([comments, orientation, !!icc]).toEqual([undefined, 6, true]);
    const seen = async (file: Buffer) => (await openImage(file)).raw().toBuffer();
    expect((await seen(noted)).equals(await seen(plain))).toBe(true);
    await expect(openImage(noted.subarray(0, 60))).rejects.toThrow();
  });

  it("isn't opened when it's a JPEG that draws itself again thousands of times", async () => {
    const file = await small().jpeg({ progressive: true }).toBuffer();
    const again = (times: number) => Buffer.concat([file, Buffer.alloc(times * 2, Buffer.from([0xff, 0xda]))]);
    await expect(openImage(again(480))).resolves.toBeDefined();
    await expect(openImage(again(501))).rejects.toThrow("too long");
  });

  it("is a PNG, a JPEG or a WebP and nothing else", async () => {
    await expect(openImage(await small().gif().toBuffer())).rejects.toThrow("isn't a picture");
    await expect(openImage(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>`))).rejects.toThrow("isn't a picture");
    await expect(openImage(await small().tiff().toBuffer())).rejects.toThrow("isn't a picture");
    await expect(openImage(Buffer.from("just some words"))).rejects.toThrow();
  });
});

describe("how sharp a screen was", () => {
  const dots = async (density: number) => densityIn(await small().withMetadata({ density }).png().toBuffer());
  it("is what a Mac's screenshot says, and not what any program writes", async () => {
    expect([await dots(144), await dots(216)]).toEqual([2, 3]);
    expect([await dots(72), await dots(96), await dots(300)]).toEqual([undefined, undefined, undefined]);
  });

  it("isn't known from a file that says nothing, or not in metres, or isn't a PNG", async () => {
    const plain = await small().png().toBuffer();
    const says = Buffer.alloc(9);
    says.writeUInt32BE(5669, 0);
    says.writeUInt32BE(5669, 4);
    expect([densityIn(withPart(plain, "pHYs", says)), densityIn(plain)]).toEqual([undefined, undefined]);
    says[8] = 1;
    expect(densityIn(withPart(plain, "pHYs", says))).toBe(2);
    expect(densityIn(await small().withMetadata({ density: 144 }).jpeg().toBuffer())).toBeUndefined();
    expect(densityIn(withPart(plain, "pHYs", says).subarray(0, 40))).toBeUndefined();
  });
});
