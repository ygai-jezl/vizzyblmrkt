import { describe, expect, it } from "vitest";
import { BLOCK_LIMITS, blockOf, findBlock, cleanLine, cleanText, contactHref, isBlockShown, isSafeLink, PageDraftSchema, pictureIdsOf, shownWhileEditing, type PageDraft } from "./schema";

// A page's blocks: plain text with limits, one safe link, the Hero first and the Footer last.

function draft(over: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    look: "clean",
    blocks: [
      { id: "hero", kind: "hero", eyebrow: "", heading: "Plants that tell you when they're thirsty", lede: "", button: "Join the waitlist" },
      { id: "waitlist", kind: "waitlist", heading: "Be first in line", line: "" },
      { id: "count", kind: "count", hidden: false, line: "Join {count} others" },
      { id: "proof", kind: "proof", hidden: false, quotes: [] },
      { id: "faq", kind: "faq", hidden: false, items: [] },
      { id: "footer", kind: "footer", line: "Fernhill Plants", contact: "" },
    ],
    ...over,
  };
}

function withBlock(kind: string, patch: Record<string, unknown>): Record<string, unknown> {
  const d = draft();
  d.blocks = (d.blocks as Array<Record<string, unknown>>).map((b) => (b.kind === kind ? { ...b, ...patch } : b));
  return d;
}

describe("a page draft", () => {
  it("reads the six blocks in their order", () => {
    const parsed = PageDraftSchema.parse(draft());
    expect(parsed.blocks.map((b) => b.kind)).toEqual(["hero", "waitlist", "count", "proof", "faq", "footer"]);
    expect(blockOf(parsed, "footer").line).toBe("Fernhill Plants");
  });

  it("reads every draft saved before blocks could move exactly as it was", () => {
    const shapes = [
      draft(),
      withBlock("count", { hidden: true }),
      withBlock("proof", { hidden: true, quotes: [{ quote: "Lovely", name: "Sam", from: "Leeds" }] }),
      withBlock("faq", { items: [{ question: "When?", answer: "In spring." }] }),
      draft({ look: "paper" }),
    ];
    for (const shape of shapes) {
      const stored = JSON.parse(JSON.stringify(shape)) as unknown;
      expect(PageDraftSchema.parse(stored)).toEqual(shape);
    }
  });

  it("reads blocks in any order between the Hero and the Footer, and a page with blocks taken off", () => {
    const blocks = draft().blocks as Array<Record<string, unknown>>;
    const [hero, waitlist, count, proof, faq, footer] = blocks;
    const moved = PageDraftSchema.parse({ ...draft(), blocks: [hero, faq, count, waitlist, proof, footer] });
    expect(moved.blocks.map((b) => b.id)).toEqual(["hero", "faq", "count", "waitlist", "proof", "footer"]);
    expect(PageDraftSchema.safeParse({ ...draft(), blocks: [hero, waitlist, footer] }).success).toBe(true);
    expect(findBlock(PageDraftSchema.parse({ ...draft(), blocks: [hero, waitlist, footer] }), "count")).toBeUndefined();
  });

  it("refuses a page that breaks its rules, and says which", () => {
    const blocks = draft().blocks as Array<Record<string, unknown>>;
    const [hero, waitlist, count, proof, faq, footer] = blocks;
    const problems = (list: unknown[]) => {
      const parsed = PageDraftSchema.safeParse({ ...draft(), blocks: list });
      return parsed.success ? [] : parsed.error.issues.map((i) => i.message);
    };
    expect(problems([waitlist, hero, count, proof, faq, footer])).toContain("hero_not_first");
    expect(problems([hero, waitlist, count, proof, footer, faq])).toContain("footer_not_last");
    expect(problems([hero, count, proof, faq, footer])).toContain("waitlist_missing");
    expect(problems([hero, waitlist, count, { ...count, id: "count-2" }, footer])).toContain("block_kind_repeats");
    expect(problems([hero, { ...waitlist, id: "hero" }, footer])).toContain("block_ids_repeat");
    expect(problems([hero, footer]).length).toBeGreaterThan(0);
    expect(problems([hero, waitlist, count, proof, faq, footer, { ...faq, id: "faq-2" }]).length).toBeGreaterThan(0);
  });

  it("refuses a look this build doesn't know", () => {
    expect(PageDraftSchema.safeParse(draft({ look: "neon" })).success).toBe(false);
  });

  it("holds each field to its limit", () => {
    expect(PageDraftSchema.safeParse(withBlock("hero", { heading: "x".repeat(BLOCK_LIMITS.heading) })).success).toBe(true);
    expect(PageDraftSchema.safeParse(withBlock("hero", { heading: "x".repeat(BLOCK_LIMITS.heading + 1) })).success).toBe(false);
    expect(PageDraftSchema.safeParse(withBlock("hero", { lede: "x".repeat(BLOCK_LIMITS.lede + 1) })).success).toBe(false);
    const quote = { quote: "Lovely", name: "Sam", from: "Leeds" };
    expect(PageDraftSchema.safeParse(withBlock("proof", { quotes: Array(BLOCK_LIMITS.quotes).fill(quote) })).success).toBe(true);
    expect(PageDraftSchema.safeParse(withBlock("proof", { quotes: Array(BLOCK_LIMITS.quotes + 1).fill(quote) })).success).toBe(false);
    const qa = { question: "When?", answer: "Spring." };
    expect(PageDraftSchema.safeParse(withBlock("faq", { items: Array(BLOCK_LIMITS.questions + 1).fill(qa) })).success).toBe(false);
  });

  it("keeps the count's place in its line", () => {
    expect(PageDraftSchema.safeParse(withBlock("count", { line: "Join the others" })).success).toBe(false);
  });

  it("keeps markup as plain text, never as markup", () => {
    const parsed = PageDraftSchema.parse(withBlock("hero", { heading: "<script>alert(1)</script> Hi" }));
    expect(blockOf(parsed, "hero").heading).toBe("<script>alert(1)</script> Hi");
  });

  it("takes newlines and controls out of one line fields, and direction marks out of every field", () => {
    const parsed = PageDraftSchema.parse(withBlock("hero", { heading: "One\nTwo\u0007", lede: "First\n\n\n\nSecond‮" }));
    expect(blockOf(parsed, "hero").heading).toBe("One Two");
    expect(blockOf(parsed, "hero").lede).toBe("First\n\nSecond");
  });
});

describe("the footer's contact", () => {
  it("takes an email address or an https address, or nothing", () => {
    for (const ok of ["", "hello@fernhill.example", "https://fernhill.example/contact"]) {
      expect(PageDraftSchema.safeParse(withBlock("footer", { contact: ok })).success, ok).toBe(true);
    }
  });

  it("refuses http, javascript, data and addresses with a sign-in", () => {
    for (const bad of ["http://fernhill.example", "javascript:alert(1)", "data:text/html,hi", "https://user:pass@fernhill.example", "https://localhost", "fernhill.example", "mailto:hello@fernhill.example"]) {
      expect(PageDraftSchema.safeParse(withBlock("footer", { contact: bad })).success, bad).toBe(false);
      expect(isSafeLink(bad), bad).toBe(false);
    }
  });

  it("links an address with mailto and an https address as it is", () => {
    expect(contactHref("hello@fernhill.example")).toBe("mailto:hello@fernhill.example");
    expect(contactHref("https://fernhill.example/contact")).toBe("https://fernhill.example/contact");
  });
});

describe("which blocks show", () => {
  const parsed = (d: Record<string, unknown>): PageDraft => PageDraftSchema.parse(d);

  it("hides Proof and FAQ while they're empty, and any hidden block", () => {
    const d = parsed(draft());
    expect(isBlockShown(findBlock(d, "proof")!)).toBe(false);
    expect(isBlockShown(findBlock(d, "faq")!)).toBe(false);
    expect(isBlockShown(findBlock(d, "count")!)).toBe(true);
    expect(isBlockShown(findBlock(parsed(withBlock("count", { hidden: true })), "count")!)).toBe(false);
    expect(isBlockShown(findBlock(parsed(withBlock("proof", { quotes: [{ quote: "Lovely", name: "Sam", from: "" }] })), "proof")!)).toBe(true);
    expect(isBlockShown(findBlock(parsed(withBlock("proof", { hidden: true, quotes: [{ quote: "Lovely", name: "Sam", from: "" }] })), "proof")!)).toBe(false);
    expect(isBlockShown(findBlock(parsed(withBlock("faq", { items: [{ question: "When?", answer: "" }] })), "faq")!)).toBe(false);
  });
});

describe("cleanLine and cleanText", () => {
  it("trim and fold spaces", () => {
    expect(cleanLine("  a   b \t c  ")).toBe("a b c");
    expect(cleanText(" a  b \r\n c ")).toBe("a b\nc");
  });
});

describe("pictures on a page", () => {
  const PIC = "0b4e8a52-3f0e-4b8e-9d55-1c2f3a4b5c6d";
  const band = (patch: Record<string, unknown> = {}) => ({ id: "image_band", kind: "image_band", hidden: false, picture: { id: PIC, description: "A fern" }, caption: "Every pot, watched", ...patch });
  const withBand = (patch: Record<string, unknown> = {}) => {
    const d = draft();
    const blocks = d.blocks as Array<Record<string, unknown>>;
    d.blocks = [...blocks.slice(0, -1), band(patch), blocks[blocks.length - 1]!];
    return d;
  };

  it("keeps a picture as an id and a description, and leaves out anything else, so no address can be typed in", () => {
    const parsed = PageDraftSchema.parse(withBand({ picture: { id: PIC, description: " A fern\n on a sill ", src: "https://elsewhere.example/x.png", url: "javascript:alert(1)" } }));
    expect(findBlock(parsed, "image_band")!.picture).toEqual({ id: PIC, description: "A fern on a sill" });
    const hero = PageDraftSchema.parse(withBlock("hero", { picture: { id: PIC, description: "", href: "https://elsewhere.example" } }));
    expect(blockOf(hero, "hero").picture).toEqual({ id: PIC, description: "" });
  });

  it("refuses an address, a path or anything but a picture's id in the id", () => {
    for (const id of ["https://elsewhere.example/x.png", "/api/brand-asset/page/ten_B/x.png", "../x", "", PIC.toUpperCase(), `${PIC}x`]) {
      expect(PageDraftSchema.safeParse(withBand({ picture: { id, description: "" } })).success, id).toBe(false);
      expect(PageDraftSchema.safeParse(withBlock("hero", { picture: { id, description: "" } })).success, id).toBe(false);
    }
    expect(PageDraftSchema.safeParse(withBand({ picture: { id: PIC, description: "x".repeat(BLOCK_LIMITS.pictureDescription + 1) } })).success).toBe(false);
    expect(PageDraftSchema.safeParse(withBand({ caption: "x".repeat(BLOCK_LIMITS.caption + 1) })).success).toBe(false);
  });

  it("reads a Hero saved before pictures, with none", () => {
    expect(blockOf(PageDraftSchema.parse(draft()), "hero").picture).toBeUndefined();
  });

  it("shows an Image band to visitors only once it has a picture", () => {
    expect(isBlockShown(band() as never)).toBe(true);
    expect(isBlockShown(band({ picture: null }) as never)).toBe(false);
    expect(isBlockShown(band({ hidden: true }) as never)).toBe(false);
    expect(shownWhileEditing(band({ picture: null }) as never)).toBe(true);
  });

  it("lists the pictures a draft holds, each once", () => {
    expect(pictureIdsOf(PageDraftSchema.parse(draft()))).toEqual([]);
    const both = PageDraftSchema.parse({ ...withBand(), blocks: (withBand().blocks as Array<Record<string, unknown>>).map((b) => (b.kind === "hero" ? { ...b, picture: { id: PIC, description: "" } } : b)) });
    expect(pictureIdsOf(both)).toEqual([PIC]);
    expect(pictureIdsOf(PageDraftSchema.parse(withBand({ picture: null })))).toEqual([]);
  });
});
