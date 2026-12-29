import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { formBody, formFrom, isDirty, moveSection, reachOf, sectionChips, toggleList, toggleProduct, toggleSection } from "./form";
import { normalizeNewsletterSettings } from "./settings";
import { CARD_WORDS, SECTION_WORDS, SETTINGS_WORDS, newsletterError } from "./words";

const fresh = () => formFrom({ name: "Acme weekly", settings: normalizeNewsletterSettings({}) });

describe("the newsletter Settings form", () => {
  it("starts from the saved Settings, with no list ticked for a new newsletter", () => {
    const f = fresh();
    expect(f.lists).toEqual([]);
    expect(f.sections.map((s) => s.kind)).toEqual(["opening", "whats_new", "from_blog"]);
    expect(f.heading).toBe("What's new");
  });

  it("ticks and unticks lists and products", () => {
    let f = toggleList(fresh(), "camp_a");
    f = toggleList(f, "camp_b");
    f = toggleList(f, "camp_a");
    expect(f.lists).toEqual(["camp_b"]);
    expect(toggleProduct(f, "pc_1").productIds).toEqual(["pc_1"]);
  });

  it("keeps the opening on, and switches other sections", () => {
    const f = fresh();
    expect(toggleSection(f, "opening")).toBe(f);
    expect(toggleSection(f, "from_blog").sections.find((s) => s.kind === "from_blog")!.on).toBe(false);
  });

  it("moves a section up or down, and not past either end", () => {
    const f = fresh();
    expect(moveSection(f, "from_blog", -1).sections.map((s) => s.kind)).toEqual(["opening", "from_blog", "whats_new"]);
    expect(moveSection(f, "opening", -1)).toBe(f);
    expect(moveSection(f, "from_blog", 1)).toBe(f);
  });

  it("sends the body the settings route takes, leaving out the default heading", () => {
    const f = toggleList({ ...fresh(), name: "  Acme news  " }, "camp_a");
    expect(formBody("ws_1", f)).toEqual({
      workspaceId: "ws_1",
      name: "Acme news",
      lists: ["camp_a"],
      sections: [
        { kind: "opening", on: true },
        { kind: "whats_new", on: true },
        { kind: "from_blog", on: true },
      ],
      whatsNew: { productIds: [] },
    });
    expect(formBody("ws_1", { ...f, heading: "Shipped this week" }).whatsNew).toEqual({ productIds: [], heading: "Shipped this week" });
  });

  it("knows when something changed", () => {
    const f = fresh();
    expect(isDirty(f, { ...f, name: " Acme weekly " })).toBe(false);
    expect(isDirty(f, { ...f, heading: "" })).toBe(false);
    expect(isDirty(f, toggleList(f, "camp_a"))).toBe(true);
    expect(isDirty(f, moveSection(f, "from_blog", -1))).toBe(true);
  });
});

describe("the newsletter card", () => {
  const launches = [
    { id: "camp_a", count: 120 },
    { id: "camp_b", count: 30 },
    { id: "camp_c", count: null },
  ];

  it("adds up the ticked lists that still exist", () => {
    expect(reachOf(["camp_a", "camp_b", "camp_gone"], launches)).toEqual({ listCount: 2, people: 150 });
    expect(reachOf(["camp_a", "camp_c"], launches)).toEqual({ listCount: 2, people: null });
    expect(reachOf([], launches)).toEqual({ listCount: 0, people: 0 });
  });

  it("says who it reaches in plain words", () => {
    expect(CARD_WORDS.reach(0, 0)).toBe("No sign-up lists get it yet. Tick the ones that should in Settings.");
    expect(CARD_WORDS.reach(2, 150)).toBe("Goes to up to 150 people from 2 sign-up lists.");
    expect(CARD_WORDS.reach(1, null)).toBe("Goes to 1 sign-up list.");
  });

  it("names the sections that are on, What's new only with products ticked", () => {
    const products = [{ id: "pc_1", name: "Acme App" }];
    const none = normalizeNewsletterSettings({});
    expect(sectionChips(none, products)).toEqual(["Opening", "From the blog"]);
    const some = normalizeNewsletterSettings({
      whatsNew: { productIds: ["pc_1"] },
      sections: [
        { kind: "opening", on: true },
        { kind: "from_blog", on: false },
        { kind: "whats_new", on: true },
      ],
    });
    expect(sectionChips(some, products)).toEqual(["Opening", "What's new: Acme App"]);
  });
});

describe("the newsletter's words", () => {
  it("keep to the writing rules", () => {
    const plain = (words: Record<string, unknown>) => Object.values(words).filter((v): v is string => typeof v === "string");
    const texts: string[] = [
      ...plain(CARD_WORDS),
      ...plain(SETTINGS_WORDS),
      ...Object.values(SETTINGS_WORDS.notFilling),
      ...Object.values(SECTION_WORDS).flatMap((w) => [w.label, w.line]),
      CARD_WORDS.reach(2, 3),
      CARD_WORDS.pickLine("Acme weekly"),
      SETTINGS_WORDS.listRow("Spring launch"),
      SETTINGS_WORDS.sendsAs("Acme", "hello@example.com"),
      ...["newsletter_exists", "newsletter_changed", "programme_not_found", "not_newsletter", "unknown_list", "unknown_product", "forbidden", "no_newsletter", undefined].map(newsletterError),
    ];
    for (const t of texts) {
      expect(dashesIn(t), t).toEqual([]);
      expect(aiTellsIn(t), t).toEqual([]);
    }
  });
});
