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

  it("take the page key as key, or as page-key where React keeps key for itself", () => {
    expect(SITES_KIT_JS).toContain('this.getAttribute("key")');
    expect(SITES_KIT_JS).toContain('this.getAttribute("page-key")');
  });

  it("run without a browser and leave nothing behind", () => {
    const before = Object.keys(globalThis).length;
    new Function(SITES_KIT_JS)();
    expect(Object.keys(globalThis).length).toBe(before);
  });

  it("put the page's own variables above the brand's look", () => {
    expect(SITES_KIT_JS).toContain("var(--yg-accent, var(--yg-look-accent, #111827))");
    expect(SITES_KIT_JS).toContain("var(--yg-accent-text, var(--yg-look-accent-text, #fff))");
    expect(SITES_KIT_JS).toContain("var(--yg-button-radius, var(--yg-radius, var(--yg-look-button-radius, 8px)))");
    expect(SITES_KIT_JS).toContain("var(--yg-radius, var(--yg-look-radius, 8px))");
  });

  it("never set server text as markup", () => {
    expect(SITES_KIT_JS).not.toContain("innerHTML");
    expect(SITES_KIT_JS).not.toContain("insertAdjacentHTML");
    expect(SITES_KIT_JS).not.toMatch(/document\.write/);
  });
});
