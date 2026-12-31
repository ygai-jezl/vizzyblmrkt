import { describe, expect, it, vi } from "vitest";
import { getMessage } from "@/lib/i18n/messages";
import { firstDraft } from "./firstDraft";
import { fit, STARTING_WORD_KEYS, startingBlock } from "./starting";
import { BlockSchema, blockOf, findBlock, HIDEABLE_BLOCKS, isBlockShown, shownWhileEditing, type HideableKind } from "./schema";

// Make a page's first draft comes from the idea's own words, with no model call.

const idea = {
  waitlistName: "Plants that tell you when they're thirsty",
  productName: "Fernhill Sensor",
  hideCounts: false,
  configurationStyleJson: { joinButtonLabel: "Save my place" },
};
const brand = { tenantName: "Fernhill Plants", look: { key: "friendly" } };

describe("firstDraft", () => {
  it("fills the Hero from the idea and the footer from the brand, in the brand's look", () => {
    const d = firstDraft(idea, brand, "en");
    expect(d.look).toBe("friendly");
    expect(blockOf(d, "hero")).toMatchObject({ eyebrow: "Fernhill Sensor", heading: "Plants that tell you when they're thirsty", lede: "", button: "Save my place" });
    expect(blockOf(d, "footer")).toMatchObject({ line: "Fernhill Plants", contact: "" });
  });

  it("says what its founder typed under the name, on the idea their sentence started and no other", () => {
    const founded = { ...brand, signupLink: { id: "sul_abcdefghijklmnopqrst", making: "Home cooked suppers,  delivered every Friday." } };
    const lede = (over: object, tenant: Parameters<typeof firstDraft>[1] = founded) => blockOf(firstDraft({ ...idea, ...over }, tenant, "en"), "hero").lede;
    expect(lede({ fromSignup: true })).toBe("Home cooked suppers, delivered every Friday.");
    expect(lede({})).toBe("");
    expect(lede({ fromSignup: true }, brand)).toBe("");
    expect(lede({ fromSignup: true }, null)).toBe("");
  });

  it("says what the idea is under its name, once ideas say so, and never a claim nothing proves yet", () => {
    const founded = { ...brand, signupLink: { making: "Organic suppers, delivered every Friday." } };
    const claim = (proof: string | null) => ({ word: "organic", proof, by: null, at: "2026-12-31T10:00:00.000Z" });
    const lede = (offer: object, over: object = {}) => blockOf(firstDraft({ ...idea, ...over, idea: { status: "testing", offer } } as Parameters<typeof firstDraft>[0], founded, "en"), "hero").lede;
    expect(lede({ what: "A sensor for thirsty plants" })).toBe("");
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    vi.stubEnv("IDEA_OFFER_ENABLED", "true");
    try {
      expect(lede({ what: "A sensor for thirsty plants" })).toBe("A sensor for thirsty plants");
      expect(lede({ what: "Organic suppers", claims: [claim("Certified by our farm's own certifier.")] })).toBe("Organic suppers");
      expect(lede({ what: "Organic suppers", claims: [claim(null)] })).toBe("");
      // The sentence they joined with is held to the same rule.
      expect(lede({ price: "£12" }, { fromSignup: true })).toBe("Organic suppers, delivered every Friday.");
      expect(lede({ what: "Suppers from an organic farm", claims: [claim(null)] }, { fromSignup: true })).toBe("");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("takes the usual words for a button that makes a claim nothing proves yet, and keeps a name", () => {
    const offer = { what: "Weekly suppers", claims: [{ word: "organic", proof: null, by: null, at: "2026-12-31T10:00:00.000Z" }] };
    const button = (joinButtonLabel: string, tenantName = "Fernhill Plants") =>
      blockOf(firstDraft({ ...idea, configurationStyleJson: { joinButtonLabel }, idea: { status: "testing", offer } } as Parameters<typeof firstDraft>[0], { tenantName }, "en"), "hero").button;
    expect(button("Get organic suppers")).toBe("Get organic suppers");
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "true");
    vi.stubEnv("IDEA_OFFER_ENABLED", "true");
    try {
      expect(button("Get organic suppers")).toBe("Join the waitlist");
      expect(button("Get my suppers")).toBe("Get my suppers");
      expect(button("Join Organic Fields", "Organic Fields")).toBe("Join Organic Fields");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("takes the page language's default words for the Waitlist and Count", () => {
    const d = firstDraft(idea, brand, "en");
    expect(blockOf(d, "waitlist").heading).toBe("Be first in line");
    expect(findBlock(d, "count")!.line).toBe("Join {count} others");
  });

  it("starts Proof and FAQ empty, so they stay hidden until filled", () => {
    const d = firstDraft(idea, brand, "en");
    expect(isBlockShown(findBlock(d, "proof")!)).toBe(false);
    expect(isBlockShown(findBlock(d, "faq")!)).toBe(false);
  });

  it("uses Clean and the default join words when the brand and idea have none", () => {
    const d = firstDraft({ ...idea, productName: undefined, configurationStyleJson: {} }, { tenantName: "Fernhill Plants" }, "en");
    expect(d.look).toBe("clean");
    expect(blockOf(d, "hero").eyebrow).toBe("");
    expect(blockOf(d, "hero").button).toBe("Join the waitlist");
  });

  it("leaves the product name out when it repeats the heading", () => {
    const d = firstDraft({ ...idea, productName: "plants that tell you when they're thirsty" }, brand, "en");
    expect(blockOf(d, "hero").eyebrow).toBe("");
  });

  it("hides Count when the idea hides its counts, as today", () => {
    expect(findBlock(firstDraft({ ...idea, hideCounts: true }, brand, "en"), "count")!.hidden).toBe(true);
  });

  it("cuts a long heading at a word, within the limit", () => {
    const d = firstDraft({ ...idea, waitlistName: "word ".repeat(40) }, brand, "en");
    const heading = blockOf(d, "hero").heading;
    expect(heading.length).toBeLessThanOrEqual(90);
    expect(heading.endsWith("word")).toBe(true);
  });
});

describe("startingBlock", () => {
  const LANGUAGES = ["en", "de", "fr", "es", "ja", "ar"] as const;
  const t = (locale: string) => (key: string) => getMessage(locale, key);

  it("gives How it works and Benefits their heading and three empty steps or items", () => {
    expect(startingBlock("how_it_works", t("en"), "how_it_works")).toEqual({
      id: "how_it_works",
      kind: "how_it_works",
      hidden: false,
      heading: "How it works",
      steps: [
        { title: "", line: "" },
        { title: "", line: "" },
        { title: "", line: "" },
      ],
    });
    expect(startingBlock("benefits", t("en"), "benefits")).toMatchObject({ heading: "What you get", items: [{}, {}, {}] });
    expect(startingBlock("problem", t("en"), "problem")).toEqual({ id: "problem", kind: "problem", hidden: false, heading: "", body: "" });
    expect(startingBlock("count", t("en"), "count")).toMatchObject({ hidden: false, line: "Join {count} others" });
  });

  it("starts every block the editor can add, shown and valid, drawn for visitors once it has words", () => {
    for (const kind of HIDEABLE_BLOCKS as HideableKind[]) {
      const block = startingBlock(kind, t("en"), kind);
      expect(BlockSchema.safeParse(block).success, kind).toBe(true);
      expect(shownWhileEditing(block), kind).toBe(true);
      // Count, Leaderboard and Status check show their starting words; the rest wait for the person's.
      expect(isBlockShown(block), kind).toBe(kind === "count" || kind === "leaderboard" || kind === "status_check");
    }
  });

  it("takes its words in the page's language, in every language the catalogue carries", () => {
    for (const locale of LANGUAGES) {
      for (const key of STARTING_WORD_KEYS) expect(getMessage(locale, key), `${locale} ${key}`).not.toBe(key);
      const how = startingBlock("how_it_works", t(locale), "how_it_works");
      const benefits = startingBlock("benefits", t(locale), "benefits");
      expect(how.kind === "how_it_works" && how.heading, locale).toBe(getMessage(locale, "page.howItWorks.heading"));
      expect(benefits.kind === "benefits" && benefits.heading, locale).toBe(getMessage(locale, "page.benefits.heading"));
      if (locale !== "en") expect(getMessage(locale, "page.howItWorks.heading"), locale).not.toBe("How it works");
    }
  });
});

describe("fit", () => {
  it("keeps short text and cuts long text", () => {
    expect(fit("  short  ", 10)).toBe("short");
    expect(fit("abcdefghijklmnop", 5)).toBe("abcde");
  });
});
