import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { openFont } from "@/lib/carousel/draw/fonts";
import { paintSlide, type Mark, type Slide } from "@/lib/carousel/draw/paint";
import { viewOf, type ViewImage } from "@/lib/carousel/view";
import { DrawnSlide } from "./DrawnSlide";

const body = openFont(readFileSync(join(process.cwd(), "public/email-fonts/inter-700.v1.woff")))!;
const [W, H] = [540, 675];
const slide = (...marks: Mark[]): Slide => ({ width: W, height: H, ground: "#7d8794", dots: { color: "#ffffff", opacity: 0.3 }, marks });

/** Four plain quarters, so a part that is off, turned or missing shows. */
const quarters = await sharp({ create: { width: 200, height: 120, channels: 3, background: "#e05050" } })
  .composite(([["#50b060", 100, 0], ["#4070e0", 0, 60], ["#e0c040", 100, 60]] as const).map(([background, left, top]) => ({ input: { create: { width: 100, height: 60, channels: 3 as const, background } }, left, top })))
  .png()
  .toBuffer();
const image = new Uint8Array(quarters);
const uri = `data:image/png;base64,${quarters.toString("base64")}`;
const drawn = (marks: Mark[], label?: string, what: ViewImage = { picture: "p 1", width: 200, height: 120 }) =>
  renderToStaticMarkup(createElement(DrawnSlide, { view: viewOf(slide(...marks), { body }, new Map([[image, what]])), logos: { light: uri }, label, pictureUrl: (id) => (id === "p 1" ? uri : "") }));

/** How far apart two pictures are, from 0 to 255: on average, and in the block of 5 by 5 where they differ most. */
async function apart(a: Buffer, b: Buffer): Promise<{ mean: number; most: number }> {
  const [one, two] = await Promise.all([a, b].map((file) => sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
  for (const { info } of [one!, two!]) expect(info).toMatchObject({ width: W, height: H, channels: 3 });
  const blocks = new Float64Array((W / 5) * (H / 5));
  let sum = 0;
  for (let i = 0; i < one!.data.length; i++) {
    const off = Math.abs(one!.data[i]! - two!.data[i]!);
    const at = Math.floor(i / 3);
    sum += off;
    blocks[Math.floor((at % W) / 5) + (W / 5) * Math.floor(Math.floor(at / W) / 5)]! += off / 75;
  }
  return { mean: sum / one!.data.length, most: Math.max(...blocks) };
}

const place = { kind: "picture" as const, image, x: 60, y: 90, width: 300, height: 180, radius: 20 };
/** Each with how far a block may be off: the server draws a ring's glow small and enlarges it, and the two make pictures smaller in ways that differ along their edges. */
const cases: [string, number, Mark[]][] = [
  ["glows and boxes", 2, [{ kind: "glow", x: 270, y: 500, radius: 260, color: "#4070e0", opacity: 0.5 }, { kind: "box", x: 40, y: 40, width: 300, height: 200, radius: 30, fill: "#f3efe6", line: { color: "#e05050", width: 8 } }]],
  ["words in two colours", 2, [{ kind: "words", font: "body", size: 60, x: 40, baseline: 200, tracking: 0.02, pieces: [{ text: "Sold out ", color: "#ffffff" }, { text: "by ten", color: "#f5b945" }] }]],
  ["bars, and one still being counted", 2, [{ kind: "bar", x: 60, y: 300, width: 80, height: 250, fill: "#50b060" }, { kind: "bar", x: 200, y: 400, width: 80, height: 150, fill: "#50b060", stripe: "#f3efe6" }]],
  ["a part of a picture, with its shadow", 16, [{ ...place, cut: { left: 80, top: 10, width: 100, height: 60 }, shadow: 0.9 }]],
  ["a picture that fades and runs off the slide", 16, [{ kind: "box", x: 200, y: 400, width: 340, height: 275, fill: "#ffffff" }, { ...place, x: 200, y: 420, width: 340, height: 255, radius: 60, fade: true, runsOff: { right: true, bottom: true } }]],
  ["what's covered on a picture, kept inside its round corners", 16, [{ ...place, covers: [{ x: 50, y: 80, width: 60, height: 40, color: "#202020" }, { x: 200, y: 150, width: 90, height: 30, color: "#a9afbb" }] }]],
  ["a ring", 7, [{ kind: "ring", x: 120, y: 130, width: 120, height: 70, color: "#ff2020" }]],
];

describe("a slide in the browser", () => {
  it.each(cases)("looks as the server paints it: %s", async (_what, limit, marks) => {
    const [browser, server] = await Promise.all([sharp(Buffer.from(drawn(marks))).png().toBuffer(), paintSlide(slide(...marks), { body }, 1)]);
    const { mean, most } = await apart(browser, server);
    expect(mean).toBeLessThan(0.25);
    expect(most).toBeLessThan(limit);
  });

  it("shows the logo, leaves out a picture it can't find, and only speaks when it has something to say", () => {
    expect(drawn([place], undefined, { logo: "light", width: 200, height: 120 })).toContain(uri);
    for (const nowhere of [{ logo: "dark" as const, width: 1, height: 1 }, { picture: "gone", width: 1, height: 1 }]) expect(drawn([place], undefined, nowhere)).not.toContain("<image");
    expect(drawn([], "Slide 1")).toMatch(/^<svg [^>]*role="img" aria-label="Slide 1"/);
    expect(drawn([])).toMatch(/^<svg [^>]*aria-hidden="true"/);
  });

  it("asks for a picture at the brand's own signed in address, and never mixes up two slides on a page", () => {
    const view = viewOf(slide(place), {}, new Map([[image, { picture: "a/b", width: 200, height: 120 }]]));
    const two = renderToStaticMarkup(createElement("div", null, ...[1, 2].map((key) => createElement(DrawnSlide, { key, view, logos: {} }))));
    expect(two.match(/href="[^"]*"/g)).toEqual(Array(2).fill('href="/api/admin/brand-kit/assets/a%2Fb/file"'));
    const ids = [...two.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]!);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+$/i);
    for (const [, used] of two.matchAll(/url\(#([^)]*)\)/g)) expect(ids).toContain(used);
  });
});
