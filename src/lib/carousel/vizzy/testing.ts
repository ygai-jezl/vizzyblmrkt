import type { Area } from "../types";
import type { Screen } from "./crops";
import type { ScreenPart } from "./parts";

/**
 * A made-up screen for tests: a light page, 1440 by 900 at twice its size, with boxes of "words" on
 * it. Each part is drawn as a bordered card with rows of ink, so crops have real gaps to land in.
 */
export const DENSITY = 2;
export const px = (x: number, y: number, width: number, height: number): Area => ({ x: x * DENSITY, y: y * DENSITY, width: width * DENSITY, height: height * DENSITY });

export function testScreen(parts: (Omit<ScreenPart, "id" | "words"> & { words?: string })[], more: Partial<Screen> = {}): Screen {
  const [width, height] = [1440 * DENSITY, 900 * DENSITY];
  const data = new Uint8Array(width * height).fill(255);
  const fill = ({ x, y, width: w, height: h }: Area, grey: number) => {
    for (let row = y; row < y + h; row++) data.fill(grey, row * width + x, row * width + x + w);
  };
  for (const { area, kind } of parts) {
    if (kind === "thing") continue;
    const { x, y, width: w, height: h } = area;
    for (const edge of [{ ...area, height: 2 }, { x, y: y + h - 2, width: w, height: 2 }, { ...area, width: 2 }, { x: x + w - 2, y, width: 2, height: h }]) fill(edge, 225);
    // Rows 40 apart, each of short words with gaps between them, and a wide gap after 400.
    for (let row = y + 30; row + 20 < y + h - 20; row += 80) for (let word = x + 20; word + 60 < x + w - 10; word += 90) if (word < x + 780 || word > x + 860) for (let letter = word; letter < word + 60; letter += 8) fill({ x: letter, y: row, width: 4, height: 20 }, 40);
  }
  return {
    id: "pic",
    width,
    height,
    density: DENSITY,
    greys: { data, width, height },
    madeUp: false,
    map: { version: 1, ...(parts.length && parts.every(({ kind }) => kind === "thing") ? { photo: true } : {}), about: "The People page.", parts: parts.map((part, i) => ({ words: "", ...part, id: `p${i + 1}` })) },
    seen: { image: new Uint8Array([1]), mimeType: "image/jpeg" },
    ...more,
  };
}
