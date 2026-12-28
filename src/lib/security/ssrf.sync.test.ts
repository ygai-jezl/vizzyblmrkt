import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Which addresses are private is decided in ./ssrf.ts, and copied into the site reader
 * (workers/knowledge-scraper/src/ssrf.ts), a package of its own that can't import the app. Both open
 * addresses that a brand typed, so a range that only one of them refuses is a way in through the
 * other. Change the functions here and copy them there.
 */
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

/** From the first of the address functions to the end of the last. */
function addressRules(source: string): string {
  const from = source.indexOf("function isPrivateV4(");
  const last = source.indexOf("export function isPrivateIp(");
  const to = source.indexOf("\n}\n", last);
  expect(Math.min(from, last, to)).toBeGreaterThan(-1);
  return source.slice(from, to);
}

describe("private addresses ⟷ the site reader's copy", () => {
  it("are the same", () => {
    const app = addressRules(read("./ssrf.ts"));
    expect(app.length).toBeGreaterThan(1000);
    expect(addressRules(read("../../../workers/knowledge-scraper/src/ssrf.ts"))).toBe(app);
  });
});
