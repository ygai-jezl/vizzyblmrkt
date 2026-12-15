import { describe, expect, it } from "vitest";
import { BLOCK_KINDS, BLOCK_LIMITS, blockOf, cleanLine, cleanText, contactHref, isBlockShown, isSafeLink, PageDraftSchema, type PageDraft } from "./schema";

// A page's blocks: plain text with limits, one safe link, six blocks in their order.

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
    expect(parsed.blocks.map((b) => b.kind)).toEqual([...BLOCK_KINDS]);
    expect(blockOf(parsed, "footer").line).toBe("Fernhill Plants");
  });

  it("refuses blocks out of order, missing or repeated", () => {
    const d = draft();
    const blocks = d.blocks as unknown[];
    expect(PageDraftSchema.safeParse({ ...d, blocks: [blocks[1], blocks[0], ...blocks.slice(2)] }).success).toBe(false);
    expect(PageDraftSchema.safeParse({ ...d, blocks: blocks.slice(0, 5) }).success).toBe(false);
    expect(PageDraftSchema.safeParse(withBlock("waitlist", { id: "hero" })).success).toBe(false);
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
    expect(isBlockShown(blockOf(d, "proof"))).toBe(false);
    expect(isBlockShown(blockOf(d, "faq"))).toBe(false);
    expect(isBlockShown(blockOf(d, "count"))).toBe(true);
    expect(isBlockShown(blockOf(parsed(withBlock("count", { hidden: true })), "count"))).toBe(false);
    expect(isBlockShown(blockOf(parsed(withBlock("proof", { quotes: [{ quote: "Lovely", name: "Sam", from: "" }] })), "proof"))).toBe(true);
    expect(isBlockShown(blockOf(parsed(withBlock("proof", { hidden: true, quotes: [{ quote: "Lovely", name: "Sam", from: "" }] })), "proof"))).toBe(false);
    expect(isBlockShown(blockOf(parsed(withBlock("faq", { items: [{ question: "When?", answer: "" }] })), "faq"))).toBe(false);
  });
});

describe("cleanLine and cleanText", () => {
  it("trim and fold spaces", () => {
    expect(cleanLine("  a   b \t c  ")).toBe("a b c");
    expect(cleanText(" a  b \r\n c ")).toBe("a b\nc");
  });
});
