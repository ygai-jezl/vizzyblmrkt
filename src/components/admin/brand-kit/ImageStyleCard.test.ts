import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const { ImageStyleCard, resetFailedLine } = await import("./ImageStyleCard");

function render(props: Partial<Parameters<typeof ImageStyleCard>[0]> = {}): string {
  return renderToStaticMarkup(
    createElement(ImageStyleCard, { initial: null, suggestion: null, palette: ["#5b4fe6"], canEdit: true, ...props }),
  );
}

describe("ImageStyleCard", () => {
  it("lists the 13 styles, all built, so none is marked Coming", () => {
    const html = render();
    expect((html.match(/aria-pressed="(true|false)"/g) ?? []).length).toBeGreaterThanOrEqual(13);
    expect((html.match(/>Coming</g) ?? []).length).toBe(0);
    expect(html).toContain("Product noir");
    expect(html).toContain("Default (Today&#x27;s presets)");
  });

  it("marks the saved default and names it in the per-channel menus", () => {
    const html = render({ initial: { defaultStyleId: "natural_photo" } });
    expect(html).toContain(">Default<");
    expect(html).toContain("Default (Natural photo)");
  });

  it("shows Vizzy's suggestion with Review and Dismiss for an admin, and read-only for a member", () => {
    const suggestion = { defaultStyleId: "product_noir" as const, reason: "Your site shows product screens.", suggestedAt: "2026-10-19T10:00:00Z" };
    const admin = render({ suggestion });
    expect(admin).toContain("Vizzy suggests Product noir.");
    expect(admin).toContain(">Review<");
    const member = render({ suggestion, canEdit: false });
    expect(member).not.toContain(">Review<");
    expect(member).toContain("Only an admin can change the image style.");
  });

  it("names the channels a suggestion changes when the brand's default stays", () => {
    const suggestion = { defaultStyleId: "line_art" as const, channels: { linkedin: "soft_3d" as const, x: "soft_3d" as const }, reason: "Your team keeps picking it there.", suggestedAt: "2026-12-24T10:00:00Z" };
    const html = render({ initial: { defaultStyleId: "line_art" }, suggestion });
    expect(html).toContain("<b>Vizzy suggests Soft 3D for LinkedIn and X.</b> Your team keeps picking it there.");
    // A new default is what it suggests, as before.
    expect(render({ initial: { defaultStyleId: "natural_photo" }, suggestion })).toContain("<b>Vizzy suggests Line art.</b>");
  });

  it("says why a Reset failed in the route's own words, falling back to the admin and retry lines", () => {
    const seed = "Couldn't keep what YouGrow learned before resetting, so nothing changed. Try again.";
    expect(resetFailedLine(503, { error: "seed_failed", message: seed })).toBe(seed);
    expect(resetFailedLine(403, { error: "forbidden" })).toBe("Only an admin can change the image style.");
    expect(resetFailedLine(500, null)).toBe("Couldn't reset. Try again.");
    expect(resetFailedLine(500, { message: "  " })).toBe("Couldn't reset. Try again.");
  });
});
