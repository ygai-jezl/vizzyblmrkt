import { readFileSync } from "node:fs";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { fontInfo } from "@/lib/content/imageStyle/render/sfntInfo";
import { openFont, type SlideFont } from "./fonts";
import { paintSlide, type Mark, type Slide } from "./paint";

const file = (name: string) => readFileSync(join(process.cwd(), "public/email-fonts", `${name}.v1.woff`));
const open = (name: string) => openFont(file(name))!;

async function look(png: Buffer) {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [0, 1, 2].map((c) => data[(y * info.width + x) * 3 + c]!);
  return {
    width: info.width,
    height: info.height,
    at,
    /** How far across the dark marks reach. */
    inkWidth: () => {
      let [left, right] = [info.width, -1];
      for (let y = 0; y < info.height; y++) {
        for (let x = 0; x < info.width; x++) if (at(x, y)[0]! < 128) [left, right] = [Math.min(left, x), Math.max(right, x)];
      }
      return right - left + 1;
    },
  };
}

const paper = (marks: Mark[], more: Partial<Slide> = {}): Slide => ({ width: 200, height: 100, ground: "#ffffff", marks, ...more });
const near = (seen: number[], wanted: number[], within = 3) =>
  expect(Math.max(...seen.map((v, i) => Math.abs(v - wanted[i]!))), `${seen} is not ${wanted}`).toBeLessThanOrEqual(within);

describe("words on a slide", () => {
  // H and l have straight sides, so what is drawn and what the font says can be compared to the pixel.
  const line = "Hill Mill Will l";
  const slide: Slide = paper([{ kind: "words", font: "title", size: 60, x: 10, baseline: 80, pieces: [{ text: line, color: "#000000" }] }], { width: 700 });
  const drawn = async (font: SlideFont) => (await look(await paintSlide(slide, { title: font }, 1))).inkWidth();
  const expected = (font: SlideFont) => {
    const xs = (font.paths([line], 60, 10, 80)[0]!.match(/-?[\d.]+/g) ?? []).map(Number).filter((_, i) => i % 2 === 0);
    return Math.max(...xs) - Math.min(...xs);
  };

  it("uses a font that arrives after other slides were drawn", async () => {
    const first = open("inter-400");
    // Several at once, so every thread that draws has already drawn in the first font.
    const before = await Promise.all(Array.from({ length: 8 }, () => drawn(first)));
    for (const width of before) expect(Math.abs(width - expected(first))).toBeLessThanOrEqual(2);

    const late = open("playfair-display-700");
    expect(Math.abs(expected(late) - expected(first))).toBeGreaterThan(20);
    const after = await Promise.all(Array.from({ length: 8 }, () => drawn(late)));
    for (const width of after) expect(Math.abs(width - expected(late))).toBeLessThanOrEqual(2);
  });

  it("never mixes two brands whose fonts share a name", async () => {
    const [one, two] = ["inter-400", "inter-700"];
    expect(fontInfo(file(one!))!.family).toBe(fontInfo(file(two!))!.family);
    const fonts = [open(one!), open(two!)];
    expect(Math.abs(expected(fonts[0]!) - expected(fonts[1]!))).toBeGreaterThan(5);
    const widths = await Promise.all(Array.from({ length: 12 }, (_, i) => drawn(fonts[i % 2]!)));
    widths.forEach((width, i) => expect(Math.abs(width - expected(fonts[i % 2]!))).toBeLessThanOrEqual(2));
  });

  it("starts, centres or ends a line at its place", async () => {
    const font = open("inter-700");
    const edges = async (anchor: "start" | "middle" | "end") => {
      const picture = await look(
        await paintSlide(paper([{ kind: "words", font: "t", size: 40, x: 100, baseline: 60, anchor, tracking: 0.1, pieces: [{ text: "HH", color: "#000000" }] }]), { t: font }, 1),
      );
      const row = Array.from({ length: 200 }, (_, x) => picture.at(x, 50)[0]! < 128);
      return [row.indexOf(true), row.lastIndexOf(true) + 1];
    };
    const [start, middle, end] = await Promise.all([edges("start"), edges("middle"), edges("end")]);
    const side = 100 - end![1]!; // the small space the font leaves beside an H
    expect(start![0]! - 100).toBeCloseTo(side, -0.5);
    expect(middle![0]! + middle![1]!).toBeGreaterThan(198);
    expect(middle![0]! + middle![1]!).toBeLessThan(202);
  });

  it("won't draw a slide with a letter missing, a font it wasn't given, or a colour that isn't one", async () => {
    const font = open("inter-400");
    const words = (text: string, color = "#000000", name = "t") =>
      paintSlide(paper([{ kind: "words", font: name, size: 20, x: 0, baseline: 50, pieces: [{ text, color }] }]), { t: font }, 1);
    await expect(words("Ship it 🚀")).rejects.toThrow("can't draw 🚀");
    await expect(words("Hello", "#000000", "caption")).rejects.toThrow("no caption font");
    // An accent in the next piece can't join its letter, though the two would read as one word.
    const split = ["cafe", "\u0301"].map((text) => ({ text, color: "#000000" }));
    await expect(paintSlide(paper([{ kind: "words", font: "t", size: 20, x: 0, baseline: 50, pieces: split }]), { t: font }, 1)).rejects.toThrow("can't draw");
    await expect(words("Hello", `#fff"/><image href="x`)).rejects.toThrow("colours");
  });

  it("won't draw one whose letters are so detailed that they would fill the server's memory", async () => {
    const font = (length: number): SlideFont => ({ ascent: 1, descent: 0, width: () => 10, missing: () => [], paths: () => ["M0 0".padEnd(length, "Z")] });
    const line: Mark = { kind: "words", font: "t", size: 20, x: 0, baseline: 50, pieces: [{ text: "a", color: "#000000" }] };
    const drawn = (length: number, lines: number) => paintSlide(paper(Array.from({ length: lines }, () => line)), { t: font(length) }, 1);
    await expect(drawn(2_100_000, 4)).rejects.toThrow("too detailed"); // all of its lines together
    expect((await sharp(await drawn(1000, 4)).metadata()).width).toBe(200);
  });
});

describe("a screen on a slide", () => {
  // Four squares of colour, 100 pixels each way: red and green above blue and yellow.
  const [red, green, blue, yellow]: [number[], number[], number[], number[]] = [[220, 30, 30], [30, 180, 60], [30, 60, 220], [240, 200, 40]];
  const screen = (format: "png" | "jpeg" = "png") => {
    const square = (c: number[]) => ({ create: { width: 100, height: 100, channels: 3 as const, background: { r: c[0]!, g: c[1]!, b: c[2]! } } });
    return sharp({ create: { width: 200, height: 200, channels: 3, background: "#fff" } })
      .composite([red, green, blue, yellow].map((c, i) => ({ input: square(c!), left: (i % 2) * 100, top: (i >> 1) * 100 })))
      .toFormat(format, { quality: 100 })
      .toBuffer();
  };

  it.each(["png", "jpeg"] as const)("shows the part it was given, in its place, with round corners (%s)", async (format) => {
    const image = await screen(format);
    const picture = await look(
      await paintSlide(paper([{ kind: "picture", image, cut: { left: 100, top: 0, width: 100, height: 100 }, x: 50, y: 20, width: 60, height: 60, radius: 12 }]), {}, 2),
    );
    expect([picture.width, picture.height]).toEqual([400, 200]);
    near(picture.at(160, 100), green, 6); // the middle of it
    near(picture.at(102, 100), green, 6); // its left edge, which shows none of the red beside it
    for (const inset of [0, 5]) near(picture.at(100 + inset, 40 + inset), [255, 255, 255]); // its corner is the ground
    near(picture.at(110, 50), green, 6); // as far as the curve goes
    near(picture.at(97, 100), [255, 255, 255]);
    near(picture.at(222, 100), [255, 255, 255]);
  });

  it("cuts off what runs past the edge, and fades it when asked", async () => {
    const image = await screen();
    const shown = (fade: boolean) =>
      paintSlide(paper([{ kind: "picture", image, cut: { left: 0, top: 0, width: 100, height: 100 }, x: 120, y: 40, width: 100, height: 100, radius: 0, fade }], { ground: "#000000" }), {}, 1).then(look);
    const [plain, faded] = await Promise.all([shown(false), shown(true)]);
    expect([plain.width, plain.height]).toEqual([200, 100]);
    near(plain.at(199, 99), red, 6);
    near(faded.at(160, 45), red, 12);
    expect(faded.at(160, 95)[0]).toBeLessThan(140);
    // Wholly past the edge: nothing of it shows, and the slide is still drawn.
    const none = await look(await paintSlide(paper([{ kind: "picture", image, x: 300, y: 0, width: 50, height: 50, radius: 0 }]), {}, 1));
    near(none.at(199, 10), [255, 255, 255]);
  });

  it("cuts off what starts before the slide does", async () => {
    const image = await screen();
    // Its round corners are off the slide with the rest of its edges.
    const picture = await look(await paintSlide(paper([{ kind: "picture", image, x: -20, y: -10, width: 240, height: 120, radius: 15 }]), {}, 2));
    expect([picture.width, picture.height]).toEqual([400, 200]);
    // Its middle, where the four colours meet, is at 100 across and 50 down.
    for (const [x, y, wanted] of [[190, 90, red], [210, 90, green], [190, 110, blue], [210, 110, yellow]] as const) near(picture.at(x, y), wanted, 6);
    near(picture.at(0, 0), red, 6);
    near(picture.at(399, 199), yellow, 6);
  });

  it("is square where it meets the slide's edge, as if it went on behind it", async () => {
    const image = await screen();
    const corners = async (runsOff?: { right: boolean; bottom: boolean }) => {
      const picture = await look(await paintSlide(paper([{ kind: "picture", image, x: 100, y: 20, width: 100, height: 80, radius: 20, ...(runsOff ? { runsOff } : {}) }], { ground: "#000000" }), {}, 1));
      return [[101, 21], [198, 21], [101, 98], [198, 98]].map(([x, y]) => picture.at(x!, y!).some((v) => v > 40));
    };
    expect(await corners()).toEqual([false, false, false, false]);
    expect(await corners({ right: true, bottom: false })).toEqual([false, true, false, true]);
    expect(await corners({ right: false, bottom: true })).toEqual([false, false, true, true]);
    expect(await corners({ right: true, bottom: true })).toEqual([false, true, true, true]);
  });

  it("shows a phone's photo the right way up", async () => {
    // The top half red, kept on its side with a note that says which way up it goes.
    const upright = await sharp({ create: { width: 100, height: 200, channels: 3, background: "#1e3cdc" } })
      .composite([{ input: { create: { width: 100, height: 100, channels: 3, background: "#dc1e1e" } }, left: 0, top: 0 }])
      .png()
      .toBuffer();
    const image = await sharp(upright).rotate(270).withMetadata({ orientation: 6 }).jpeg({ quality: 100 }).toBuffer();
    expect(await sharp(image).metadata()).toMatchObject({ width: 200, height: 100, orientation: 6 });
    const half = (top: number, x: number): Mark => ({ kind: "picture", image, cut: { left: 0, top, width: 100, height: 100 }, x, y: 0, width: 100, height: 100, radius: 0 });
    const picture = await look(await paintSlide(paper([half(0, 0), half(100, 100)]), {}, 1));
    for (const y of [5, 95]) {
      near(picture.at(50, y), red, 8);
      near(picture.at(150, y), blue, 8);
    }
  });

  it("won't open a picture big enough to fill the server's memory", async () => {
    const image = Buffer.from(await screen());
    image.writeUInt32BE(20_000, 16); // it says it is 20,000 pixels each way
    image.writeUInt32BE(20_000, 20);
    image.writeUInt32BE(crc32(image.subarray(12, 29)), 29);
    const slide = paper([{ kind: "picture", image, x: 0, y: 0, width: 50, height: 50, radius: 0 }]);
    await expect(paintSlide(slide, {}, 1)).rejects.toThrow("pixel limit");
  });

  it("paints in order, with shadows under everything", async () => {
    const image = await screen();
    const whole = { kind: "picture", image, x: 50, y: 10, width: 60, height: 60, radius: 0, shadow: 0.55 } as const;
    const box = (x: number): Mark => ({ kind: "box", x, y: 0, width: 20, height: 100, fill: "#00ffff" });
    const picture = await look(await paintSlide(paper([box(60), whole, box(80)]), {}, 1));
    near(picture.at(65, 20), red, 6); // the box that came first is behind
    near(picture.at(90, 20), [0, 255, 255]); // the one that came after is in front
    near(picture.at(65, 90), [0, 255, 255]); // and so is any box over the shadow
    expect(picture.at(55, 90)[0]).toBeLessThan(245); // which falls below the picture
    const lighter = await look(await paintSlide(paper([{ ...whole, shadow: 0.2 }]), {}, 1));
    expect(lighter.at(55, 90)[0]).toBeGreaterThan(picture.at(55, 90)[0]! + 5);
  });

  it("rings a part without touching what is inside", async () => {
    const ring: Mark = { kind: "ring", x: 70, y: 30, width: 60, height: 40, color: "#f5b945" };
    const picture = await look(await paintSlide(paper([{ kind: "box", x: 0, y: 0, width: 200, height: 100, fill: "#336699" }, ring]), {}, 2));
    const [under, amber] = [[0x33, 0x66, 0x99], [0xf5, 0xb9, 0x45]];
    near(picture.at(140, 100), amber, 4); // the line
    for (const [x, y] of [[148, 100], [252, 100], [200, 68], [200, 132], [200, 100]]) near(picture.at(x!, y!), under, 3);
    const outside = picture.at(120, 100);
    expect(outside[0]! - under[0]!).toBeGreaterThan(40); // the glow
    near(picture.at(4, 4), under, 3); // which has gone by the corner
  });
});

describe("soft edges", () => {
  /** The biggest jump between two pixels side by side, down a line of them. */
  const jump = (line: number[]) => Math.max(...line.slice(1).map((v, i) => Math.abs(v - line[i]!)));

  it("lets the glow of a small ring fade right out, and leaves out a ring that isn't on the slide", async () => {
    const ring = (x: number, y: number): Mark => ({ kind: "ring", x, y, width: 24, height: 24, color: "#ffffff" });
    const picture = await look(await paintSlide(paper([ring(88, 38), ring(400, 38), ring(88, 300), ring(-200, 38)], { ground: "#000000" }), {}, 1));
    const out = Array.from({ length: 78 }, (_, i) => picture.at(78 - i, 50)[0]!); // from beside the ring to the edge
    expect(out[0]).toBeGreaterThan(60);
    expect(out[out.length - 1]).toBeLessThan(3);
    expect(jump(out)).toBeLessThan(8);
  });

  it("lets the shadow of a small picture fade right out", async () => {
    const image = await sharp({ create: { width: 10, height: 10, channels: 3, background: "#ff0000" } }).png().toBuffer();
    const slide = paper([{ kind: "picture", image, x: 150, y: 100, width: 100, height: 20, radius: 0, shadow: 0.55 }], { width: 400, height: 400 });
    const picture = await look(await paintSlide(slide, {}, 1));
    const out = Array.from({ length: 270 }, (_, i) => picture.at(200, 125 + i)[1]!);
    expect(Math.min(...out)).toBeLessThan(240);
    expect(out[out.length - 1]).toBeGreaterThan(252);
    expect(jump(out)).toBeLessThan(3);
  });
});

describe("the ground and its boxes", () => {
  it("has a glow that fades out, and a faint grid of dots", async () => {
    const glow: Mark = { kind: "glow", x: 100, y: 50, radius: 100, color: "#ff0000", opacity: 0.5 };
    const picture = await look(await paintSlide(paper([glow], { ground: "#000000", dots: { color: "#ffffff", opacity: 0.4 } }), {}, 2));
    near(picture.at(200, 100), [127, 0, 0], 6);
    near(picture.at(20, 160), [0, 0, 0]); // out of its reach
    near(picture.at(36, 180), [102, 102, 102], 8); // a dot, 18 in and then every 36
    near(picture.at(36, 160), [0, 0, 0]);
  });

  it("draws a bar round at the top, and striped while it is still being counted", async () => {
    const bars: Mark[] = [
      { kind: "bar", x: 20, y: 20, width: 40, height: 80, fill: "#0000ff" },
      { kind: "bar", x: 80, y: 20, width: 40, height: 80, fill: "#0000ff", stripe: "#ff0000" },
      { kind: "bar", x: 140, y: 98, width: 40, height: 2, fill: "#0000ff" }, // hardly there, and still whole
    ];
    const picture = await look(await paintSlide(paper(bars), {}, 2));
    near(picture.at(80, 120), [0, 0, 255]);
    near(picture.at(41, 41), [255, 255, 255]); // its top corner is round
    near(picture.at(41, 198), [0, 0, 255]); // and its foot isn't
    const row = Array.from({ length: 76 }, (_, i) => picture.at(162 + i, 120));
    const share = (color: number[]) => row.filter((p) => p.every((v, i) => Math.abs(v - color[i]!) < 60)).length / row.length;
    expect(share([255, 0, 0])).toBeGreaterThan(0.3);
    expect(share([0, 0, 255])).toBeGreaterThan(0.3);
    near(picture.at(320, 198), [0, 0, 255], 40);
  });

  it("draws a box with its line and round corners", async () => {
    const box: Mark = { kind: "box", x: 20, y: 20, width: 100, height: 60, radius: 20, fill: "#ffffff", line: { color: "#ff0000", width: 4 } };
    const picture = await look(await paintSlide(paper([box], { ground: "#000000" }), {}, 1));
    near(picture.at(70, 50), [255, 255, 255]);
    near(picture.at(20, 50), [255, 0, 0]);
    near(picture.at(22, 22), [0, 0, 0]); // outside the curve
  });
});
