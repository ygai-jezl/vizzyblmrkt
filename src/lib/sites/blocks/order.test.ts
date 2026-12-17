import { describe, expect, it } from "vitest";
import { firstDraft } from "./firstDraft";
import { addBlock, canMove, freeBlockId, moveBlock, moveBy, movableRange, orderChange, removeBlock, setHidden } from "./order";
import { findBlock, PageDraftSchema, type Block, type PageDraft } from "./schema";

// Arranging a page: every change keeps the Hero first, the Footer last and one Waitlist, returns
// the same draft when nothing changes, and leaves the draft it was given as it was.

const idea = { waitlistName: "Plants that tell you when they're thirsty", productName: "Fernhill Sensor", hideCounts: false, configurationStyleJson: {} };
const page = (): PageDraft => firstDraft(idea, { tenantName: "Fernhill Plants", look: { key: "clean" } }, "en");
const ids = (d: PageDraft) => d.blocks.map((b) => b.id);
const valid = (d: PageDraft) => PageDraftSchema.safeParse(d).success;

describe("moving a block", () => {
  it("moves a block to a place, and keeps it between the Hero and the Footer", () => {
    const d = page();
    expect(ids(moveBlock(d, "faq", 1))).toEqual(["hero", "faq", "waitlist", "count", "proof", "footer"]);
    expect(ids(moveBlock(d, "waitlist", 4))).toEqual(["hero", "count", "proof", "faq", "waitlist", "footer"]);
    expect(ids(moveBlock(d, "count", 0))).toEqual(["hero", "count", "waitlist", "proof", "faq", "footer"]);
    expect(ids(moveBlock(d, "count", 99))).toEqual(["hero", "waitlist", "proof", "faq", "count", "footer"]);
    for (const to of [0, 1, 2, 3, 4, 5]) expect(valid(moveBlock(d, "proof", to))).toBe(true);
  });

  it("never moves the Hero or the Footer", () => {
    const d = page();
    expect(moveBlock(d, "hero", 3)).toBe(d);
    expect(moveBlock(d, "footer", 2)).toBe(d);
    expect(canMove(findBlock(d, "count")!)).toBe(true);
    expect(canMove(d.blocks[0]!)).toBe(false);
  });

  it("moves one place up or down, and stops at either end", () => {
    const d = page();
    expect(ids(moveBy(d, "count", -1))).toEqual(["hero", "count", "waitlist", "proof", "faq", "footer"]);
    expect(ids(moveBy(d, "count", 1))).toEqual(["hero", "waitlist", "proof", "count", "faq", "footer"]);
    expect(moveBy(d, "waitlist", -1)).toBe(d);
    expect(moveBy(d, "faq", 1)).toBe(d);
    expect(moveBy(d, "nothing", 1)).toBe(d);
  });

  it("returns the same draft when the block stays, and leaves the one it was given alone", () => {
    const d = page();
    const before = ids(d);
    expect(moveBlock(d, "count", 2)).toBe(d);
    moveBlock(d, "count", 4);
    expect(ids(d)).toEqual(before);
    expect(movableRange(d)).toEqual({ first: 1, last: 4 });
  });
});

describe("adding, removing and hiding", () => {
  const removed = (d: PageDraft, ...gone: string[]) => gone.reduce(removeBlock, d);
  const countBlock: Block = { id: "count", kind: "count", hidden: false, line: "Join {count} others" };

  it("adds a block below the selected one, else just above the Footer", () => {
    const d = removed(page(), "count");
    expect(ids(addBlock(d, countBlock, "hero"))).toEqual(["hero", "count", "waitlist", "proof", "faq", "footer"]);
    expect(ids(addBlock(d, countBlock, "faq"))).toEqual(["hero", "waitlist", "proof", "faq", "count", "footer"]);
    expect(ids(addBlock(d, countBlock))).toEqual(["hero", "waitlist", "proof", "faq", "count", "footer"]);
    expect(ids(addBlock(d, countBlock, "footer"))).toEqual(["hero", "waitlist", "proof", "faq", "count", "footer"]);
    expect(ids(addBlock(d, countBlock, "gone"))).toEqual(["hero", "waitlist", "proof", "faq", "count", "footer"]);
    expect(valid(addBlock(d, countBlock, "hero"))).toBe(true);
  });

  it("never adds a second of one kind, a repeated id, or a block every page has", () => {
    const d = page();
    expect(addBlock(d, countBlock)).toBe(d);
    expect(addBlock(removed(d, "count"), { ...countBlock, id: "faq" })).toEqual(removed(d, "count"));
    expect(addBlock(d, { id: "waitlist-2", kind: "waitlist", heading: "Again", line: "" })).toBe(d);
  });

  it("gives a new block an id no block has", () => {
    const d = page();
    expect(freeBlockId(removed(d, "count"), "count")).toBe("count");
    expect(freeBlockId(d, "count")).toBe("count-2");
    expect(freeBlockId({ ...d, blocks: [...d.blocks.slice(0, 5), { ...countBlock, id: "count-2", kind: "count" }, d.blocks[5]!] }, "count")).toBe("count-3");
  });

  it("removes any block but the Hero, the Waitlist and the Footer", () => {
    const d = page();
    expect(ids(removeBlock(d, "proof"))).toEqual(["hero", "waitlist", "count", "faq", "footer"]);
    expect(valid(removed(d, "count", "proof", "faq"))).toBe(true);
    for (const id of ["hero", "waitlist", "footer", "nothing"]) expect(removeBlock(d, id)).toBe(d);
  });

  it("hides and shows a block, keeping its words, and never the ones every page has", () => {
    const d = page();
    const hidden = setHidden(d, "count", true);
    expect(findBlock(hidden, "count")).toEqual({ ...findBlock(d, "count")!, hidden: true });
    expect(setHidden(hidden, "count", false)).toEqual(d);
    expect(setHidden(d, "count", false)).toBe(d);
    expect(setHidden(d, "hero", true)).toBe(d);
    expect(setHidden(d, "nothing", true)).toBe(d);
  });
});

describe("what a save changes", () => {
  it("tells words from moves, adds and removes", () => {
    const d = page();
    const worded: PageDraft = { ...d, look: "paper", blocks: d.blocks.map((b) => (b.kind === "hero" ? { ...b, heading: "New" } : b)) };
    expect(orderChange(d, worded)).toBe("words");
    expect(orderChange(d, setHidden(d, "faq", true))).toBe("words");
    expect(orderChange(d, moveBlock(d, "faq", 1))).toBe("arranged");
    expect(orderChange(d, removeBlock(d, "faq"))).toBe("arranged");
    expect(orderChange(removeBlock(d, "faq"), d)).toBe("arranged");
  });

  it("counts a block that kept its id but changed kind as arranged", () => {
    const d = page();
    const swapped: PageDraft = { ...d, blocks: d.blocks.map((b) => (b.kind === "proof" ? { id: "proof", kind: "faq", hidden: false, items: [] } : b.kind === "faq" ? { id: "faq", kind: "proof", hidden: false, quotes: [] } : b)) };
    expect(orderChange(d, swapped)).toBe("arranged");
  });
});
