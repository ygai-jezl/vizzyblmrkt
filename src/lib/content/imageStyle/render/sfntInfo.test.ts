import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { fontInfo, glyphLookup, missingCharacters, readTables } from "./sfntInfo";
import { woff2ToSfnt } from "./fonts";

// The OFL fonts we already ship for emails are the fixtures.
const font = (name: string) => readFileSync(join(process.cwd(), "public/email-fonts", name));

describe("sfntInfo", () => {
  it("reads family, weight and italic from a WOFF", () => {
    expect(fontInfo(font("inter-700.v1.woff"))).toEqual({ family: "Inter", weight: 700, italic: false });
    expect(fontInfo(font("lora-400.v1.woff"))).toMatchObject({ family: "Lora", weight: 400 });
  });

  it("reads a WOFF2 once it's unpacked to TTF, and the same facts come back", async () => {
    const woff2 = font("inter-700.v1.woff2");
    expect(fontInfo(woff2)).toBeNull();
    const ttf = await woff2ToSfnt(woff2);
    expect(ttf).not.toBeNull();
    expect(fontInfo(ttf!)).toEqual(fontInfo(font("inter-700.v1.woff")));
    // A file cut from a variable font keeps that font's name: we report what the file says.
    expect(fontInfo((await woff2ToSfnt(font("montserrat-700.v1.woff2")))!)).toEqual({
      family: "Montserrat Thin",
      weight: 700,
      italic: false,
    });
  });

  it("says which characters a font can't draw", async () => {
    const inter = font("inter-400.v1.woff");
    expect(missingCharacters(inter, "Your brand, in every answer: 42% more!")).toEqual([]);
    expect(missingCharacters(inter, "Hello 日本")).toEqual(["日", "本"]);
    const ttf = (await woff2ToSfnt(font("nunito-400.v1.woff2")))!;
    expect(missingCharacters(ttf, "Café")).toEqual([]);
  });

  const u16 = (...n: number[]) => Buffer.from(n.flatMap((x) => [(x >> 8) & 0xff, x & 0xff]));
  const table = (body: Buffer) => {
    const all = Buffer.concat([u16(0, 1, 3, 1, 0, 12), body]);
    return new DataView(all.buffer, all.byteOffset, all.byteLength);
  };

  it("finds a character's glyph the three ways a file can say it", () => {
    // Format 4. A to C are 65 lower; a to c are listed, each 10 more than its number says, and b has none.
    const listed = glyphLookup(
      table(Buffer.concat([u16(4, 46, 0, 6, 0, 0, 0), u16(67, 99, 0xffff), u16(0), u16(65, 97, 0xffff), u16(-60, 10, 1), u16(0, 4, 0), u16(20, 0, 22)])),
    )!;
    expect([..."@ABCD`abcd🚀"].map((c) => listed(c.codePointAt(0)!))).toEqual([0, 5, 6, 7, 0, 0, 30, 0, 32, 0, 0]);
    // One that stops before the last group every table should have.
    const short = glyphLookup(table(Buffer.concat([u16(4, 24, 0, 2, 0, 0, 0), u16(67), u16(0), u16(65), u16(10), u16(0)])))!;
    expect([..."@ACD"].map((c) => short(c.codePointAt(0)!))).toEqual([0, 75, 77, 0]);
    // Format 12, which also holds the characters past the first 65,536.
    const ranges = glyphLookup(table(u16(12, 0, 0, 40, 0, 0, 0, 2, 0, 65, 0, 67, 0, 5, 1, 0xf680, 1, 0xf682, 0, 90)))!;
    expect(["@", "A", "C", "D", "🚀", "🚂", "🚃"].map((c) => ranges(c.codePointAt(0)!))).toEqual([0, 5, 7, 0, 90, 92, 0]);
    expect(glyphLookup(table(u16(12, 0, 0, 16, 0, 0, 0, 0)))!(65)).toBe(0); // no groups at all
  });

  it("finds one as fast in a table of a million groups", () => {
    // Each character is a group of its own.
    const groups = Buffer.alloc(12_000_000);
    for (let i = 0; i < 1_000_000; i++) for (const [k, n] of [i, i, i + 7].entries()) groups.writeUInt32BE(n, i * 12 + k * 4);
    const glyph = glyphLookup(table(Buffer.concat([u16(12, 0, 183, 6928, 0, 0, 15, 16960), groups])))!;
    const last = Array.from({ length: 2000 }, (_, i) => 998_001 + i);
    const started = process.cpuUsage();
    expect(last.map(glyph)).toEqual([...last.slice(0, -1).map((cp) => cp + 7), 0]);
    expect(process.cpuUsage(started).user).toBeLessThan(1_000_000);
  });

  it("won't unpack a small WOFF that holds a great deal", () => {
    const size = 8 * 1024 * 1024;
    const packed = deflateSync(Buffer.alloc(size));
    const woff = (tables: number) => {
      const head = Buffer.alloc(44);
      head.write("wOFF", 0, "latin1");
      head.writeUInt16BE(tables, 12);
      const records = Array.from({ length: tables }, (_, i) => {
        const record = Buffer.alloc(20);
        record.write(`tab${i}`, 0, "latin1");
        [44 + tables * 20, packed.length, size].forEach((n, k) => record.writeUInt32BE(n, 4 + k * 4)); // all of them the same bytes
        return record;
      });
      return Buffer.concat([head, ...records, packed]);
    };
    expect([2, 3].map((tables) => readTables(woff(tables))?.size)).toEqual([2, undefined]); // the second is 24 MB, in 8 KB
  });

  it("gives null for anything that isn't a readable font", async () => {
    expect(fontInfo(Buffer.from("not a font at all, just some text"))).toBeNull();
    expect(missingCharacters(Buffer.alloc(8), "a")).toBeNull();
    const truncated = font("inter-400.v1.woff").subarray(0, 300);
    expect(fontInfo(truncated)).toBeNull();
    expect(await woff2ToSfnt(Buffer.from("wOF2 but nothing else"))).toBeNull();
    expect(await woff2ToSfnt(font("inter-400.v1.woff"))).toBeNull();
  });
});
