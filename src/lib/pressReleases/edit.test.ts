import { describe, expect, it } from "vitest";
import { addBlock, asItStands, changeBlock, emptyBlock, isKept, moveBlock, removeBlock, type WordsQuote } from "./edit";
import { wrenfold } from "./testing/wrenfold";
import { RELEASE_LIMITS, releaseWordsOf, type ReleaseWords } from "./types";

const words = releaseWordsOf(wrenfold());
const order = (w: ReleaseWords) => w.blocks.map((b) => b.id).join();
const quoteIn = (w: ReleaseWords) => w.blocks.find((b): b is WordsQuote => b.kind === "quote")!;

describe("a quote's tick", () => {
  const after = (to: Parameters<typeof changeBlock>[2]) => quoteIn(changeBlock(words, "q1", to)).agreed;
  it("comes off when its words or its person change, and not for anything else", () => {
    expect([after({ words: "We're coming." }), after({ person: "Tom Reyes" })]).toEqual([false, false]);
    expect([after({ role: "owner" }), after({ words: ` ${quoteIn(words).words}\n` }), after({ person: "Ida Marsh " })]).toEqual([true, true, true]);
  });
  it("is only ever put on by hand", () => {
    const off = changeBlock(words, "q1", { agreed: false });
    expect(quoteIn(off).agreed).toBe(false);
    expect(quoteIn(changeBlock(off, "q1", { role: "owner" })).agreed).toBe(false);
    expect(quoteIn(changeBlock(off, "q1", { agreed: true })).agreed).toBe(true);
  });
});

describe("paragraphs and quotes", () => {
  it("are changed, moved and taken out one at a time", () => {
    expect(changeBlock(words, "w1", { text: "New" }).blocks[1]).toEqual({ kind: "words", id: "w1", text: "New" });
    expect([order(moveBlock(words, "w1", -1)), order(moveBlock(words, "q1", -1)), order(moveBlock(words, "w1", 1)), order(moveBlock(words, "none", 1))]).toEqual(["w1,q1", "q1,w1", "q1,w1", "q1,w1"]);
    expect(order(removeBlock(words, "q1"))).toBe("w1");
  });
  it("go at the end, up to as many as a release can have", () => {
    const more = addBlock(addBlock(words, emptyBlock("words", "w2")), emptyBlock("quote", "q2"));
    expect(more.blocks.slice(2)).toEqual([{ kind: "words", id: "w2", text: "" }, { kind: "quote", id: "q2", words: "", person: "", role: "", agreed: false }]);
    let full = words;
    for (let i = 0; i < RELEASE_LIMITS.blocks + 5; i++) full = addBlock(full, emptyBlock("words", `n${i}`));
    expect(full.blocks).toHaveLength(RELEASE_LIMITS.blocks);
  });
});

describe("the release as it is on the page", () => {
  const approved = { by: "usr_owner", at: "2027-02-01T10:00:00.000Z" };
  const kept = wrenfold({ approved, unsure: ["12", "35"] });

  it("is what is kept, until somebody changes it", () => {
    expect(asItStands(kept, words)).toEqual(kept);
    expect(isKept({ ...words, headline: `${words.headline} `, sure: ["12"] }, kept)).toBe(true);
    expect(isKept({ ...words, headline: "Shorter" }, kept)).toBe(false);
  });
  it("isn't approved with one word changed, and is with only a number looked at", () => {
    expect(asItStands(kept, { ...words, headline: "Shorter" })).toMatchObject({ headline: "Shorter", approved: null, unsure: ["12", "35"] });
    expect(asItStands(kept, { ...words, sure: ["12"] })).toMatchObject({ approved, unsure: ["35"] });
  });
  it("has a new tick as agreed before it is saved", () => {
    const suggested = wrenfold({ blocks: [{ ...kept.blocks[0]!, agreed: null } as never] });
    const ticked = changeBlock(releaseWordsOf(suggested), "q1", { agreed: true });
    expect(asItStands(suggested, ticked).blocks[0]).toMatchObject({ agreed: { by: null } });
    expect(asItStands(suggested, releaseWordsOf(suggested)).blocks[0]).toMatchObject({ agreed: null });
  });
});
