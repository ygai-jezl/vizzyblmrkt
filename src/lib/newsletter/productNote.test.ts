import { describe, expect, it } from "vitest";
import { productNote, whatsNewSaveBody } from "./productNote";
import { PRODUCT_WORDS } from "./words";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

describe("productNote", () => {
  it("is nothing with the switch off", () => {
    expect(productNote(null)).toBeNull();
    expect(productNote(undefined)).toBeNull();
  });

  it("says where the section goes and under which heading, or that it isn't ticked yet", () => {
    const nl = { id: "ws_nl", name: "Acme weekly", ticked: true, heading: "Shipped this week" };
    expect(productNote({ newsletter: nl })).toEqual({
      text: "Goes into Acme weekly under “Shipped this week”. Change the heading in its Settings.",
      link: { label: PRODUCT_WORDS.settings, href: "/admin/workspace/ws_nl/settings" },
    });
    expect(productNote({ newsletter: { ...nl, ticked: false } })?.text).toBe(PRODUCT_WORDS.notTicked("Acme weekly"));
  });

  it("with no newsletter yet, points to Content", () => {
    expect(productNote({ newsletter: null })).toEqual({ text: PRODUCT_WORDS.noNewsletter, link: { label: PRODUCT_WORDS.goToContent, href: "/admin/workspace" } });
  });

  it("keeps the house style", () => {
    for (const w of [PRODUCT_WORDS.goesInto("Acme weekly", "What's new"), PRODUCT_WORDS.notTicked("Acme weekly"), PRODUCT_WORDS.noNewsletter]) {
      expect(dashesIn(w)).toEqual([]);
      expect(aiTellsIn(w)).toEqual([]);
    }
  });
});

describe("whatsNewSaveBody", () => {
  const form = { picked: ["acme/app"], branch: " main ", labels: "internal, ops, internal", heading: " Shipped " };

  it("sends the heading while the product holds it (switch off)", () => {
    expect(whatsNewSaveBody(form, { skipLabels: 10 }, true)).toEqual({ repos: ["acme/app"], branch: "main", skipLabels: ["internal", "ops"], heading: "Shipped" });
  });

  it("leaves the heading out while the newsletter holds it, so the kept one stays", () => {
    const body = whatsNewSaveBody(form, { skipLabels: 10 }, false);
    expect(body).toEqual({ repos: ["acme/app"], branch: "main", skipLabels: ["internal", "ops"] });
    expect("heading" in body).toBe(false);
  });
});
