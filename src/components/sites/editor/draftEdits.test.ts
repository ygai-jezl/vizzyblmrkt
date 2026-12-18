import { describe, expect, it } from "vitest";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import { BLOCK_LIMITS, blockOf, findBlock } from "@/lib/sites/blocks/schema";
import { addQuestion, addQuote, draftProblems, fieldValue, removeQuestion, removeQuote, setField, setHidden, setLook, setPicture } from "./draftEdits";

// The editor's changes: each a new draft, the one before left as it was, only real text fields set.

const idea = { waitlistName: "Plants that tell you when they're thirsty", productName: "Fernhill Sensor", hideCounts: false, configurationStyleJson: {} };
const start = () => firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "clean" } }, "en");

describe("setField", () => {
  it("sets one field's words as typed and leaves the draft before it alone", () => {
    const before = start();
    const after = setField(before, "hero", "heading", "Know when to water ");
    expect(blockOf(after, "hero").heading).toBe("Know when to water ");
    expect(blockOf(before, "hero").heading).toBe("Plants that tell you when they're thirsty");
    expect(after.blocks[1]).toBe(before.blocks[1]);
  });

  it("sets a quote's or a question's field by its place", () => {
    const d = setField(setField(addQuestion(addQuote(start())), "proof", "quotes.0.name", "Ana"), "faq", "items.0.answer", "Yes.");
    expect(findBlock(d, "proof")!.quotes[0]).toEqual({ quote: "", name: "Ana", from: "" });
    expect(findBlock(d, "faq")!.items[0]).toEqual({ question: "", answer: "Yes." });
    expect(fieldValue(d, "proof", "quotes.0.name")).toBe("Ana");
  });

  it("changes nothing for a path that isn't a text field: the id, the kind, hidden, a missing quote, an unknown block", () => {
    const d = start();
    expect(setField(d, "hero", "id", "x")).toBe(d);
    expect(setField(d, "hero", "kind", "faq")).toBe(d);
    expect(findBlock(setField(d, "count", "hidden", "yes"), "count")!.hidden).toBe(false);
    expect(findBlock(setField(d, "proof", "quotes.4.quote", "x"), "proof")!.quotes).toEqual([]);
    expect(setField(d, "nowhere", "heading", "x")).toBe(d);
    expect(blockOf(setField(d, "hero", "__proto__", "x"), "hero")).toEqual(blockOf(d, "hero"));
    expect(fieldValue(d, "hero", "constructor")).toBe("");
  });
});

describe("show, hide and the look", () => {
  it("hides and shows Count, Proof and FAQ", () => {
    const hidden = setHidden(setHidden(start(), "proof", true), "count", true);
    expect(findBlock(hidden, "proof")!.hidden).toBe(true);
    expect(findBlock(hidden, "count")!.hidden).toBe(true);
    expect(findBlock(setHidden(hidden, "proof", false), "proof")!.hidden).toBe(false);
  });

  it("changes the look, and keeps the same draft when it is already that look", () => {
    const d = start();
    expect(setLook(d, "paper").look).toBe("paper");
    expect(setLook(d, "clean")).toBe(d);
  });
});

describe("quotes and questions", () => {
  it("adds up to the limits and no more", () => {
    let d = start();
    for (let i = 0; i < BLOCK_LIMITS.quotes + 2; i++) d = addQuote(d);
    for (let i = 0; i < BLOCK_LIMITS.questions + 2; i++) d = addQuestion(d);
    expect(findBlock(d, "proof")!.quotes).toHaveLength(BLOCK_LIMITS.quotes);
    expect(findBlock(d, "faq")!.items).toHaveLength(BLOCK_LIMITS.questions);
  });

  it("removes the one asked for", () => {
    let d = addQuote(addQuote(start()));
    d = setField(setField(d, "proof", "quotes.0.quote", "First"), "proof", "quotes.1.quote", "Second");
    expect(findBlock(removeQuote(d, 0), "proof")!.quotes.map((q) => q.quote)).toEqual(["Second"]);
    let f = addQuestion(addQuestion(start()));
    f = setField(f, "faq", "items.1.question", "Two?");
    expect(findBlock(removeQuestion(f, 0), "faq")!.items).toEqual([{ question: "Two?", answer: "" }]);
  });
});

describe("draftProblems", () => {
  it("finds nothing in a draft that saves, spaces and all", () => {
    expect(draftProblems(setField(start(), "hero", "heading", "  Typing  "))).toEqual([]);
  });

  it("names the field and what is wrong, as the server would", () => {
    let d = setField(start(), "footer", "contact", "http://fernhill.example");
    d = setField(d, "count", "line", "Join the others");
    expect(draftProblems(d)).toEqual([
      { blockId: "count", path: "line", problem: "count_missing" },
      { blockId: "footer", path: "contact", problem: "link_not_safe" },
    ]);
  });
});

describe("a picture's id", () => {
  it("is never set by typing: only its description is", async () => {
    const { PageDraftSchema } = await import("@/lib/sites/blocks/schema");
    const ID = "0b4e8a52-3f0e-4b8e-9d55-1c2f3a4b5c6d";
    const draft = PageDraftSchema.parse({
      look: "clean",
      blocks: [
        { id: "hero", kind: "hero", eyebrow: "", heading: "Plants", lede: "", button: "Join", picture: { id: ID, description: "" } },
        { id: "waitlist", kind: "waitlist", heading: "Join", line: "" },
        { id: "footer", kind: "footer", line: "", contact: "" },
      ],
    });
    const other = "7d6c5b4a-3f2e-4d1c-8b0a-9e8f7d6c5b4a";
    expect(setField(draft, "hero", "picture.id", other)).toBe(draft);
    const described = setField(draft, "hero", "picture.description", "A fern on a sill");
    expect(described.blocks[0]).toMatchObject({ picture: { id: ID, description: "A fern on a sill" } });
  });
});

describe("setPicture", () => {
  const ID = "0b4e8a52-3f0e-4b8e-9d55-1c2f3a4b5c6d";
  const page = async () => {
    const { PageDraftSchema } = await import("@/lib/sites/blocks/schema");
    return PageDraftSchema.parse({
      look: "clean",
      blocks: [
        { id: "hero", kind: "hero", eyebrow: "", heading: "Plants", lede: "", button: "Join" },
        { id: "image_band", kind: "image_band", hidden: false, picture: null, caption: "" },
        { id: "waitlist", kind: "waitlist", heading: "Join", line: "" },
        { id: "footer", kind: "footer", line: "", contact: "" },
      ],
    });
  };

  it("puts a picture on the Hero and takes it off again, leaving no key behind", async () => {
    const draft = await page();
    const on = setPicture(draft, "hero", { id: ID, description: "A fern on a sill" });
    expect(on.blocks[0]).toMatchObject({ picture: { id: ID, description: "A fern on a sill" } });
    const off = setPicture(on, "hero", null);
    expect("picture" in off.blocks[0]!).toBe(false);
    // Nothing to take off, or the same picture and words again: the same draft, so no empty Undo step.
    expect(setPicture(draft, "hero", null)).toBe(draft);
    expect(setPicture(on, "hero", { id: ID, description: "A fern on a sill" })).toBe(on);
  });

  it("puts a picture in an Image band, and taking it off leaves the band empty", async () => {
    const draft = await page();
    const on = setPicture(draft, "image_band", { id: ID, description: "" });
    expect(on.blocks[1]).toMatchObject({ picture: { id: ID, description: "" } });
    expect(setPicture(on, "image_band", null).blocks[1]).toMatchObject({ picture: null });
  });

  it("leaves the draft alone for another block, a missing block, or an id that isn't a page picture's", async () => {
    const draft = await page();
    expect(setPicture(draft, "waitlist", { id: ID, description: "" })).toBe(draft);
    expect(setPicture(draft, "gone", { id: ID, description: "" })).toBe(draft);
    expect(setPicture(draft, "hero", { id: "../../secret", description: "" })).toBe(draft);
    expect(setPicture(draft, "hero", { id: ID, description: "x".repeat(BLOCK_LIMITS.pictureDescription + 1) })).toBe(draft);
  });
});
