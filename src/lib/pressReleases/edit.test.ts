import { describe, expect, it } from "vitest";
import { addBlock, asItStands, changeBlock, emptyBlock, isKept, moveBlock, removeBlock, withoutOldTicks, type WordsQuote } from "./edit";
import { whatIsMissing } from "./missing";
import { wrenfold } from "./testing/wrenfold";
import { RELEASE_LIMITS, releaseWordsOf, type Release, type ReleaseWords } from "./types";

const words = releaseWordsOf(wrenfold());
const order = (w: ReleaseWords) => w.blocks.map((b) => b.id).join();
const quoteIn = (w: ReleaseWords) => w.blocks.find((b): b is WordsQuote => b.kind === "quote")!;

describe("a quote's tick", () => {
  const after = (to: Parameters<typeof changeBlock>[2]) => quoteIn(changeBlock(words, "q1", to)).agreed;
  it("comes off when its words, its person or what they do change, and not for a space", () => {
    expect([after({ words: "We're coming." }), after({ person: "Tom Reyes" }), after({ role: "owner" })]).toEqual([false, false, false]);
    expect([after({ words: ` ${quoteIn(words).words}\n` }), after({ person: "Ida Marsh " }), after({ role: " founder" })]).toEqual([true, true, true]);
  });
  it("is only ever put on by hand", () => {
    const off = changeBlock(words, "q1", { agreed: false });
    expect(quoteIn(off).agreed).toBe(false);
    expect(quoteIn(changeBlock(off, "q1", { role: "owner" })).agreed).toBe(false);
    expect(quoteIn(changeBlock(off, "q1", { agreed: true })).agreed).toBe(true);
  });
});

describe("a tick, when somebody else has saved meanwhile", () => {
  const was = wrenfold();
  const theirs = (to: Parameters<typeof changeBlock>[2] | null): Release => {
    const now = to ? changeBlock(words, "q1", to) : removeBlock(words, "q1");
    return asItStands({ ...was, version: 2 }, now);
  };
  const mine = { ...words, headline: "Mine" };
  const kept = (version: Release, from = mine, before: Parameters<typeof withoutOldTicks>[1] = [was]) => quoteIn(withoutOldTicks(from, before, version));

  it("stays while theirs has it, and is gone with theirs when they took it off", () => {
    expect(withoutOldTicks(mine, [was], theirs({}))).toEqual(mine);
    for (const change of [{ agreed: false }, { words: "We're coming.", agreed: true }, { role: "owner", agreed: true }, null]) expect(kept(theirs(change))).toEqual({ ...quoteIn(mine), agreed: false });
  });
  it("is mine to keep when I gave it since", () => {
    const suggested = asItStands(was, changeBlock(words, "q1", { agreed: false }));
    expect(kept(theirs({ agreed: false }), mine, [suggested]).agreed).toBe(true);
    const mineToo = changeBlock(changeBlock(mine, "q1", { words: "We're on our way." }), "q1", { agreed: true });
    expect(kept(theirs({ agreed: false }), mineToo).agreed).toBe(true);
  });
  it("is an old one too when I sent it and no answer came: they may have taken it off since", () => {
    const suggested = asItStands(was, changeBlock(words, "q1", { agreed: false }));
    expect(kept(theirs({ agreed: false }), mine, [suggested, words]).agreed).toBe(false);
    expect(kept(theirs({}), mine, [suggested, words]).agreed).toBe(true);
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
    expect(asItStands(kept, releaseWordsOf(kept))).toEqual(kept);
    expect(isKept({ ...words, headline: `${words.headline} `, unsure: ["12"] }, kept)).toBe(true);
    expect(isKept({ ...words, headline: "Shorter" }, kept)).toBe(false);
  });
  it("has no space round its words, as it will be kept, so one space alone is nothing", () => {
    const typed = changeBlock(changeBlock({ ...words, place: " Hexley ", opening: " " }, "q1", { person: " " }), "w1", { text: "Soon.\n" });
    const release = asItStands(kept, typed);
    expect(release).toMatchObject({ place: "Hexley", opening: "", blocks: [{ person: "" }, { text: "Soon." }] });
    expect(whatIsMissing(release).map((m) => m.say)).toEqual(["Write the first paragraph.", "Add who said this."]);
  });
  it("is there all the same with more in it than can be kept", () => {
    const long = "x".repeat(RELEASE_LIMITS.place + 1);
    expect(asItStands(kept, { ...words, place: long })).toMatchObject({ place: long, approved: null });
  });
  it("isn't approved with one word changed, and is with only a number looked at", () => {
    expect(asItStands(kept, { ...releaseWordsOf(kept), headline: "Shorter" })).toMatchObject({ headline: "Shorter", approved: null, unsure: ["12", "35"] });
    expect(asItStands(kept, { ...words, unsure: ["35"] })).toMatchObject({ approved, unsure: ["35"] });
    expect(asItStands(kept, { ...words, unsure: undefined })).toMatchObject({ approved, unsure: ["12", "35"] });
  });
  it("has a new tick as agreed before it is saved", () => {
    const suggested = wrenfold({ blocks: [{ ...kept.blocks[0]!, agreed: null } as never] });
    const ticked = changeBlock(releaseWordsOf(suggested), "q1", { agreed: true });
    expect(asItStands(suggested, ticked).blocks[0]).toMatchObject({ agreed: { by: null } });
    expect(asItStands(suggested, releaseWordsOf(suggested)).blocks[0]).toMatchObject({ agreed: null });
  });
});
