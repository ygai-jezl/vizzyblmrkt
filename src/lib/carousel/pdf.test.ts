import { describe, expect, it } from "vitest";
import type { SlideFont } from "./draw/fonts";
import type { Slide } from "./draw/paint";
import { carouselPdf, linesOn, type PageLine } from "./pdf";

/**
 * Reads a PDF the way a program that knows nothing about how it was made does: through its table
 * of places, then from the first object to the next one it names.
 */
function read(pdf: Buffer) {
  const all = pdf.toString("latin1");
  const table = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(all)![1]);
  expect(all.slice(table, table + 4)).toBe("xref");
  const starts = [...all.slice(table).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  const object = (number: number) => {
    const start = starts[number - 1]!;
    expect(all.slice(start, start + `${number} 0 obj`.length)).toBe(`${number} 0 obj`);
    const body = all.slice(start, all.indexOf("endobj", start));
    const stream = body.indexOf("stream\n");
    if (stream < 0) return { entries: body, data: "" };
    const entries = body.slice(0, stream);
    const at = start + stream + "stream\n".length;
    const length = Number(/\/Length (\d+)/.exec(entries)![1]);
    expect(all.slice(at + length, at + length + 10)).toBe("\nendstream");
    return { entries, data: all.slice(at, at + length) };
  };
  const named = (entries: string, name: string) => object(Number(new RegExp(`/${name} \\[?(\\d+) 0 R`).exec(entries)![1]));
  const utf16 = (hex: string) => Buffer.from(hex, "hex").swap16().toString("utf16le");
  const root = named(all.slice(all.lastIndexOf("trailer")), "Root").entries;
  const info = named(all.slice(all.lastIndexOf("trailer")), "Info").entries;
  const kids = [...named(root, "Pages").entries.split("/Kids")[1]!.matchAll(/(\d+) 0 R/g)].map((m) => object(Number(m[1])).entries);
  return {
    root,
    title: utf16(/\/Title <FEFF([0-9A-F]*)>/.exec(info)![1]!),
    pages: kids.map((page) => {
      const font = named(page, "F").entries;
      const map = named(font, "ToUnicode").data;
      expect(Math.max(...[...map.matchAll(/(\d+) beginbfchar/g)].map((m) => Number(m[1])))).toBeLessThanOrEqual(100);
      const characters = new Map([...map.matchAll(/^<([0-9A-F]{4})> <([0-9A-F]+)>$/gm)].map((m) => [m[1]!, utf16(m[2]!)]));
      // Half an emoji means nothing, though two halves in a row read right here.
      expect([...characters.values()].filter((c) => /^\p{Surrogate}$/u.test(c))).toEqual([]);
      const content = named(page, "Contents").data;
      return {
        box: /\/MediaBox \[([^\]]*)\]/.exec(page)![1],
        picture: named(page, "P"),
        unseen: content.includes("BT 3 Tr"),
        lines: [...content.matchAll(/^\/F (\S+) Tf (\S+) Tz 1 0 0 1 (\S+) (\S+) Tm <([0-9A-F]*)> Tj$/gm)].map((m) => ({
          size: Number(m[1]),
          x: Number(m[3]),
          y: Number(m[4]),
          text: m[5]!.match(/.{4}/g)!.map((code) => characters.get(code)).join(""),
          stretch: Number(m[2]),
        })),
      };
    }),
  };
}

const jpeg = { data: Buffer.from([0xff, 0xd8, 0x0a, 0x65, 0x6e, 0x64, 0xff, 0xd9]), width: 2160, height: 2700 };
const page = (...lines: PageLine[]) => ({ width: 1080, height: 1350, jpeg, lines });
const line = (text: string, more: Partial<PageLine> = {}): PageLine => ({ text, x: 72, baseline: 200, size: 40, width: 300, ...more });

describe("a carousel's PDF", () => {
  it("holds every slide's words in order, in any language, where a reader can find them", () => {
    const said = [["Bake fresh daily", "From six."], ["Łódź ≥ 10 km", "日本語 🥐 ok", "(brackets) \\ and <more>"], []];
    const { pages, title } = read(carouselPdf("Wie Bäckereien öffnen 🥐", said.map((lines) => page(...lines.map((text) => line(text))))));
    expect(pages.map((p) => p.lines.map((l) => l.text.trim()))).toEqual(said);
    expect(title).toBe("Wie Bäckereien öffnen 🥐");
    expect(pages.every((p) => p.unseen)).toBe(true);
  });

  it("can hold any number of different characters", () => {
    const text = String.fromCodePoint(...Array.from({ length: 450 }, (_, i) => 0x4e00 + i));
    expect(read(carouselPdf("Hi", [page(line(text))])).pages[0]!.lines[0]!.text.trim()).toBe(text);
  });

  it("puts words where they are drawn, as wide as they are drawn", () => {
    const [drawn] = read(carouselPdf("Hi", [page(line("Bake", { x: 100, baseline: 350, size: 50, width: 160 }))])).pages[0]!.lines;
    // Four letters half as wide as the size come to 100, so they are stretched to 160. A PDF counts from the bottom.
    expect(drawn).toMatchObject({ x: 100, y: 1000, size: 50, stretch: 160 });
  });

  it("shows each slide's picture as it was made, on a page of the slide's shape", () => {
    const [first] = read(carouselPdf("Hi", [page()])).pages;
    expect(first!.box).toBe("0 0 810 1012.5");
    expect(Buffer.from(first!.picture.data, "latin1")).toEqual(jpeg.data);
    expect(first!.picture.entries).toMatch(/\/Width 2160 \/Height 2700 /);
  });

  it("says its language, and nothing that isn't one", () => {
    expect(read(carouselPdf("Hi", [page()])).root).toContain("/Lang (en)");
    expect(read(carouselPdf("Hi", [page()], "pt-BR")).root).toContain("/Lang (pt-BR)");
    expect(read(carouselPdf("Hi", [page()], "en) /OpenAction 1 0 R (")).root).toContain("/Lang (enOpenAction10R)");
  });

  it("is the same file every time for the same slides", () => {
    const make = () => carouselPdf("Hi", [page(line("Bake")), page(line("Bread"))]);
    expect(make().equals(make())).toBe(true);
  });
});

describe("the words on a drawn slide", () => {
  const font: SlideFont = { ascent: 1, descent: 0, width: (text, size) => text.length * size * 0.5, paths: () => [], missing: () => [] };
  const words = (text: string[], x: number, anchor?: "start" | "middle" | "end") => ({
    kind: "words" as const, font: "body", size: 20, x, baseline: 100, anchor, pieces: text.map((t) => ({ text: t, color: "#000000" })),
  });
  const slide = (...marks: Slide["marks"]): Slide => ({ width: 1080, height: 1350, ground: "#ffffff", marks });

  it("start where their line does, whichever way it is lined up", () => {
    const lines = linesOn(slide(words(["Bake ", "it"], 100), words(["Bake it"], 500, "middle"), words(["Bake it"], 900, "end")), { body: font });
    expect(lines.map((l) => [l.text, l.x, l.width])).toEqual([["Bake it", 100, 70], ["Bake it", 465, 70], ["Bake it", 830, 70]]);
  });

  it("say what the pictures show, over the first of them and not over the logo", () => {
    const picture = (x: number, y: number, cut?: object) => ({ kind: "picture" as const, image: new Uint8Array(), x, y, width: 2000, height: 500, radius: 0, ...cut });
    const shown = picture(300, 600, { cut: { left: 0, top: 0, width: 10, height: 10 } });
    const lines = linesOn(slide(picture(72, 50), shown, words(["Hi"], 72)), { body: font }, "The order\nlist");
    expect(lines.map((l) => l.text)).toEqual(["Hi", "The order list"]);
    expect(lines[1]).toMatchObject({ x: 300, baseline: 640, width: 780 });
    expect(linesOn(slide(words(["Hi"], 72)), { body: font }, "Nothing to show")).toHaveLength(1);
  });
});
