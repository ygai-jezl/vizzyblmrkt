import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { logoOn as onGround, openLogo } from "./logo";

const dark = { ground: "#0b0b0c", ink: "#ffffff" };
const light = { ground: "#f3ead9", ink: "#101014" };
const logoOn = async (file: Uint8Array, look: { ground: string; ink: string }) => {
  const logo = await openLogo(file);
  return logo && onGround(logo, look);
};
/** Shapes in a 400 by 200 file. */
const svg = (shapes: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">${shapes}</svg>`);
const png = (shapes: string) => sharp(svg(shapes)).png().toBuffer();
const jpeg = (shapes: string, background: string) => sharp(svg(shapes)).flatten({ background }).jpeg({ quality: 95 }).toBuffer();
/** A square with a hole and a bar beside it, away from the edges. */
const mark = (color: string, second = color) =>
  `<path d="M100 50h80v80h-80z M120 70v40h40v-40z" fill-rule="evenodd" fill="${color}"/><rect x="200" y="50" width="100" height="80" fill="${second}"/>`;

/** The colour in the middle of the mark's second part, and how solid the hole beside it is. */
async function look(logo: { image: Uint8Array; width: number; height: number }) {
  const { data, info } = await sharp(logo.image).raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [...data.subarray((Math.round(y * info.height) * info.width + Math.round(x * info.width)) * 4).subarray(0, 4)];
  return { part: at(0.75, 0.5), hole: at(0.2, 0.5)[3] };
}

describe("a logo on a slide", () => {
  it("is used as it is when it shows up, without its empty margins", async () => {
    const logo = (await logoOn(await png(mark("#f5b945")), dark))!;
    expect([logo.width, logo.height, logo.plate]).toEqual([200, 80, undefined]);
    expect(await look(logo)).toEqual({ part: [0xf5, 0xb9, 0x45, 255], hole: 0 });
    expect((await logoOn(await png(mark("#1f3b2d", "#c4532d")), light))!.plate).toBeUndefined();
  });

  it("is drawn in the colour of the words when it's one colour that wouldn't show", async () => {
    const black = await png(mark("#101014"));
    expect(await look((await logoOn(black, dark))!)).toEqual({ part: [255, 255, 255, 255], hole: 0 });
    expect(await look((await logoOn(black, light))!)).toEqual({ part: [0x10, 0x10, 0x14, 255], hole: 0 });
    expect(await look((await logoOn(await png(mark("#ffffff")), light))!)).toEqual({ part: [0x10, 0x10, 0x14, 255], hole: 0 });
  });

  it("stands on a plate when it has more colours and some wouldn't show", async () => {
    const logo = (await logoOn(await png(mark("#101014", "#e4572e")), dark))!;
    expect(logo.plate).toBe("#ffffff");
    expect((await look(logo)).part).toEqual([0xe4, 0x57, 0x2e, 255]);
    expect((await logoOn(await png(mark("#ffffff", "#ffd400")), light))!.plate).toBe("#17171a");
  });

  it("keeps the background its file has as its plate, unless the slide is that colour already", async () => {
    const boxed = await jpeg(mark("#101014"), "#ffffff");
    const logo = (await logoOn(boxed, dark))!;
    expect(logo.plate).toBe("#ffffff");
    expect(Math.abs(logo.width - 200)).toBeLessThan(6); // trimmed
    expect((await logoOn(boxed, { ground: "#ffffff", ink: "#000000" }))!.plate).toBeUndefined();
    // An app's icon: white on a square of the brand's colour.
    expect((await logoOn(await png(`<rect width="400" height="200" fill="#e4572e"/>${mark("#ffffff")}`), dark))!.plate).toBe("#e4572e");
  });

  it("isn't trimmed when it fills its file, as a flag does", async () => {
    const stripes = ["#0055a4", "#ffffff", "#ef4135"].map((c, i) => `<rect x="${i * 134}" width="134" height="200" fill="${c}"/>`).join("");
    const logo = (await logoOn(await png(stripes), dark))!;
    expect([logo.width, logo.height, logo.plate]).toEqual([400, 200, undefined]);
    const { data } = await sharp(logo.image).raw().toBuffer({ resolveWithObject: true });
    expect([...data.subarray(0, 4)]).toEqual([0x00, 0x55, 0xa4, 255]);
  });

  it("stands on a plate when a small part of it wouldn't show, such as the name beside a large shape", async () => {
    const disc = `<circle cx="100" cy="100" r="90" fill="#e4572e"/>`;
    expect((await logoOn(await png(`${disc}<rect x="220" y="90" width="150" height="14" fill="#101014"/>`), dark))!.plate).toBe("#ffffff");
    expect((await logoOn(await png(`${disc}<rect x="220" y="90" width="75" height="14" fill="#101014"/>`), dark))!.plate).toBe("#ffffff");
    // A speck of black in it is no name.
    expect((await logoOn(await png(`${disc}<rect x="220" y="90" width="30" height="14" fill="#101014"/>`), dark))!.plate).toBeUndefined();
  });

  it("isn't redrawn in one colour when that would lose a thin letter in it", async () => {
    const tile = `<rect x="100" width="200" height="200" rx="40" fill="#101014"/><rect x="190" y="40" width="10" height="120" fill="#ffffff"/>`;
    const logo = (await logoOn(await png(tile), dark))!;
    expect(logo.plate).toBe("#ffffff");
    const { data, info } = await sharp(logo.image).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number) => data[(Math.round(info.height / 2) * info.width + Math.round(x * info.width)) * 4]!;
    expect([at(0.475), at(0.25)]).toEqual([255, 0x10]);
  });

  it("has no plate when its own shape is a tile with round corners", async () => {
    const logo = (await logoOn(await png(`<rect x="100" width="200" height="200" rx="40" fill="#e4572e"/>${mark("#ffffff")}`), dark))!;
    expect([logo.width, logo.height, logo.plate]).toEqual([200, 200, undefined]);
    // Its corners can be so slightly round that they are only faint.
    expect((await logoOn(await png(`<rect width="400" height="200" rx="3" fill="#e4572e"/>${mark("#ffffff")}`), dark))!.plate).toBeUndefined();
  });

  it("comes out no larger than a slide needs, and never stretched", async () => {
    const huge = await sharp(await png(mark("#f5b945"))).resize(4000, 2000).png().toBuffer();
    const logo = (await logoOn(huge, dark))!;
    expect(logo.width).toBe(900);
    expect(logo.width / logo.height).toBeCloseTo(2.5, 1);
  });

  it("is left out when the file can't be opened or has nothing in it", async () => {
    expect(await logoOn(Buffer.from("not a picture"), dark)).toBeNull();
    expect(await logoOn(await png(""), dark)).toBeNull();
  });
});
