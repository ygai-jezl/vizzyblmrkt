import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildKit, KIT_SOURCE } from "../../../../scripts/lib/sitesKit";
import { SITES_KIT_JS } from "./generated";

// /sites.js serves generated.ts. It must be built from the kit as it is now.

describe("the served waitlist parts", () => {
  it("are built from kit.ts as it is now (run npm run sites:kit after changing it)", () => {
    expect(SITES_KIT_JS === buildKit(readFileSync(KIT_SOURCE, "utf8")), "generated.ts is stale: run npm run sites:kit").toBe(true);
  });

  it("parse and define all five parts", () => {
    expect(() => new Function(SITES_KIT_JS)).not.toThrow();
    for (const tag of ["yg-waitlist", "yg-count", "yg-leaderboard", "yg-status", "yg-share"]) expect(SITES_KIT_JS).toContain(`customElements.define("${tag}"`);
  });

  it("run without a browser and leave nothing behind", () => {
    const before = Object.keys(globalThis).length;
    new Function(SITES_KIT_JS)();
    expect(Object.keys(globalThis).length).toBe(before);
  });

  it("never set server text as markup", () => {
    expect(SITES_KIT_JS).not.toContain("innerHTML");
    expect(SITES_KIT_JS).not.toContain("insertAdjacentHTML");
    expect(SITES_KIT_JS).not.toMatch(/document\.write/);
  });
});
