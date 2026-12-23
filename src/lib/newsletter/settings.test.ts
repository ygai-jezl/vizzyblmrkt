import { describe, expect, it } from "vitest";
import { DEFAULT_WHATS_NEW_HEADING, defaultNewsletterName, normalizeNewsletterSettings, normalizeSections } from "./settings";
import { NewsletterSettingsSchema, WorkspaceSchema } from "@/lib/types/workspace";

describe("a newsletter's Settings with the defaults filled in", () => {
  it("starts with nothing ticked and every section on, in order", () => {
    expect(normalizeNewsletterSettings(undefined)).toEqual({
      lists: [],
      sections: [
        { kind: "opening", on: true },
        { kind: "whats_new", on: true },
        { kind: "from_blog", on: true },
      ],
      whatsNew: { productIds: [], heading: DEFAULT_WHATS_NEW_HEADING },
    });
  });

  it("keeps the saved order, each section once, and never turns the opening off", () => {
    expect(
      normalizeSections([
        { kind: "from_blog", on: false },
        { kind: "opening", on: false },
        { kind: "from_blog", on: true },
      ]),
    ).toEqual([
      { kind: "from_blog", on: false },
      { kind: "opening", on: true },
      { kind: "whats_new", on: true },
    ]);
  });

  it("names each list and product once, and a blank heading reads as the default", () => {
    const view = normalizeNewsletterSettings({ lists: ["cmp_1", " cmp_1 ", "cmp_2"], whatsNew: { productIds: ["pcn_1", "pcn_1"], heading: "  " } });
    expect(view.lists).toEqual(["cmp_1", "cmp_2"]);
    expect(view.whatsNew).toEqual({ productIds: ["pcn_1"], heading: DEFAULT_WHATS_NEW_HEADING });
  });

  it("reads a programme saved before the newsletter existed, and a damaged kind or Settings as none", () => {
    const base = { id: "w1", tenantId: "ten_A", name: "Blog", createdAt: "x", updatedAt: "x" };
    expect(WorkspaceSchema.parse(base)).toMatchObject({ topics: [] });
    const damaged = WorkspaceSchema.parse({ ...base, kind: "magazine", newsletter: { lists: "all" } });
    expect(damaged.kind).toBeUndefined();
    expect(damaged.newsletter).toBeUndefined();
    expect(NewsletterSettingsSchema.safeParse({ sections: [{ kind: "ads", on: true }] }).success).toBe(false);
  });

  it("names a new newsletter after the brand", () => {
    expect(defaultNewsletterName("Fern & Pot")).toBe("Fern & Pot weekly");
    expect(defaultNewsletterName("  ")).toBe("Newsletter");
    expect(defaultNewsletterName("x".repeat(200)).length).toBeLessThanOrEqual(120);
  });
});
