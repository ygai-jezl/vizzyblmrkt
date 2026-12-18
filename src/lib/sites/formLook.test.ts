import { describe, expect, it } from "vitest";
import { PAGE_LOOK_KEYS } from "@/lib/looks/keys";
import { pageTokens, TEXT_CONTRAST, BORDER_CONTRAST } from "@/lib/looks/tokens";
import { contrastBetween } from "@/lib/raise/docs/theme";
import { blockPageCss } from "./blocks/layouts";
import { FORM_LOOK_CLASS, formColourRules, formLookOf, hasOwnColours, usesOwnColours } from "./formLook";

// One design for the form: an embed takes the colours the page's Waitlist block has, from the same
// variables and rules, unless the idea uses colours a person chose.

const THEME = { tenantId: "ten_fern", brandKit: { palette: [{ hex: "#2E7D32", role: "primary" }] } } as Parameters<typeof pageTokens>[0];

describe("whose colours the embeds use", () => {
  it("counts a background, a font colour or a changed button as a person's own colours", () => {
    expect(hasOwnColours({})).toBe(false);
    expect(hasOwnColours({ widgetButtonColor: "#111827" })).toBe(false);
    expect(hasOwnColours({ widgetButtonColor: " #111827 ".toUpperCase() })).toBe(false);
    expect(hasOwnColours({ widgetButtonColor: "   " })).toBe(false);
    expect(hasOwnColours({ widgetButtonColor: "#4937E7" })).toBe(true);
    expect(hasOwnColours({ widgetBackgroundColor: "#FFF8E1" })).toBe(true);
    expect(hasOwnColours({ widgetFontColor: "#222222" })).toBe(true);
  });

  it("keeps an embed styled before this as it was, until someone sets the choice", () => {
    expect(usesOwnColours({ widgetButtonColor: "#4937E7" })).toBe(true);
    expect(usesOwnColours({ widgetButtonColor: "#111827" })).toBe(false);
  });

  it("follows the choice once it is set, whatever the colours", () => {
    expect(usesOwnColours({ widgetButtonColor: "#4937E7", embedOwnColours: false })).toBe(false);
    expect(usesOwnColours({ embedOwnColours: true })).toBe(true);
  });
});

describe("the form's look from the page's look", () => {
  it("sits on the look's card, or straight on the page for Paper, as the page draws it", () => {
    for (const key of PAGE_LOOK_KEYS) {
      const t = pageTokens(THEME, key)!;
      const look = formLookOf(t);
      expect(look.ground, key).toBe(key === "paper" ? t.ground : t.surface);
      expect(look.button, key).toBe(t.button.fill);
      expect(look.ink, key).toBe(t.ink);
    }
  });

  it("reads in every look: text and quiet text on its ground, fields' borders on the field", () => {
    for (const key of PAGE_LOOK_KEYS) {
      const t = pageTokens(THEME, key)!;
      const look = formLookOf(t);
      expect(contrastBetween(t.ink, look.ground), key).toBeGreaterThanOrEqual(TEXT_CONTRAST);
      expect(contrastBetween(t.muted, look.ground), key).toBeGreaterThanOrEqual(TEXT_CONTRAST);
      expect(contrastBetween(t.ink, t.ground), key).toBeGreaterThanOrEqual(TEXT_CONTRAST);
      expect(contrastBetween(t.button.ink, t.button.fill), key).toBeGreaterThanOrEqual(TEXT_CONTRAST);
      expect(contrastBetween(t.border, t.ground), key).toBeGreaterThanOrEqual(BORDER_CONTRAST);
    }
  });

  it("carries only colours, each six digit hex: no fonts or sizes reach the host page", () => {
    const look = formLookOf(pageTokens(THEME, "friendly")!);
    expect(Object.keys(look.style).sort()).toEqual(["--yg-accent", "--yg-accent-text", "--yg-border", "--yg-ground", "--yg-ink", "--yg-muted"]);
    for (const v of Object.values(look.style)) expect(v).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe("the form's colour rules", () => {
  it("scope every rule to the form", () => {
    const rules = formColourRules(`.${FORM_LOOK_CLASS}`);
    for (const line of rules.split("\n")) {
      const selectors = line.slice(0, line.indexOf("{")).split(",");
      for (const s of selectors) expect(s.startsWith(`.${FORM_LOOK_CLASS} `), s).toBe(true);
    }
  });

  it("are the rules the page's Waitlist block draws with, so the two can't drift apart", () => {
    const css = blockPageCss(pageTokens(THEME, "clean")!);
    expect(css).toContain(formColourRules(".ygp-waitlist"));
  });
});
