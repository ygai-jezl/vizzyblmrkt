import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { SCREEN_DENSITY, SCREEN_SIZES } from "@/lib/tenant/waitingScreens";

/**
 * The knowledge worker takes the pictures (workers/knowledge-scraper/src/screens.ts), a package of its
 * own that can't import the app. The app tells a slide how sharp each one is, so the two must agree.
 */
it("takes the sizes the app reads, as sharp as the app says", () => {
  const source = readFileSync(fileURLToPath(new URL("../../../workers/knowledge-scraper/src/screens.ts", import.meta.url)), "utf8");
  const taken = [...source.matchAll(/^ {2}(\w+): \{ viewport: .*deviceScaleFactor: (\d)/gm)].map(([, size, density]) => [size, Number(density)]);
  expect(taken).toEqual(SCREEN_SIZES.map((size) => [size, SCREEN_DENSITY[size]]));
});
