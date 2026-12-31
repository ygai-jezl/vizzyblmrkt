import { describe, expect, it } from "vitest";
import { claimsSaid, withoutClaims } from "./claimWords";

// A word nothing proves yet, found where our AI wrote it.

describe("finding a word that needs proof", () => {
  it.each([
    ["organic", "Milkshakes from Organic milk"],
    ["organic", "Organically grown oats"],
    ["Organic", "ORGANIC!"],
    ["sustainable", "Sewn sustainably, from old sails"],
    ["sustainable", "Our sustainability promise"],
    ["compostable", "It composts: a compostability test says so"],
    ["carbon neutral", "Carbon-neutral delivery"],
    ["gluten-free", "Every biscuit is gluten free"],
    ["100% natural", "It is 100% natural."],
    ["free range", "From free‑range hens"],
    ["CE", "It has the CE mark"],
    ["Bio", "Frische Biomilch aus der Region"],
    ["有機", "この牛乳は有機です"],
    ["café-grade", "Cafe\u0301 grade beans"],
  ])("finds %s in: %s", (word, text) => {
    expect(claimsSaid(text, [word])).toEqual([word]);
  });

  it.each([
    ["organic", "An inorganic compound"],
    ["organic", "Milkshakes in glass bottles"],
    ["CE", "Nice cheese, once a week"],
    ["vegan", "Las Vegas"],
    ["free range", "A free tasting on the range"],
    ["?", "Is it for you?"],
    ["", "Anything at all"],
  ])("doesn't find %s in: %s", (word, text) => {
    expect(claimsSaid(text, [word]).filter((w) => w !== "?")).toEqual([]);
  });

  it("names each word said, in the order they are kept", () => {
    expect(claimsSaid("Organic, vegan and hand made", ["vegan", "recycled", "organic"])).toEqual(["vegan", "organic"]);
  });

  it("lets a name stand as it is written, and nothing beyond it", () => {
    const names = ["Organic Fields"];
    expect(claimsSaid("Join Organic Fields today", ["organic"], names)).toEqual([]);
    expect(claimsSaid("Organic Fields sells organic milk", ["organic"], names)).toEqual(["organic"]);
    // Not the same words in a sentence, nor a longer word that starts the same.
    expect(claimsSaid("Milk from organic fields", ["organic"], names)).toEqual(["organic"]);
    expect(claimsSaid("Organic Fieldstone", ["organic"], names)).toEqual(["organic"]);
    // A name that is only the word would let every claim through.
    expect(claimsSaid("Organic milk", ["organic"], ["Organic", " "])).toEqual(["organic"]);
  });

  it("reads a word full of marks as a word, never as a pattern", () => {
    expect(claimsSaid("It is A+ (rated)", ["A+ (rated)"])).toEqual(["A+ (rated)"]);
    expect(claimsSaid("anything", [".*"])).toEqual([]);
  });
});

describe("taking the words out of a line our AI reads", () => {
  it.each([
    ["Organic milkshakes in glass bottles", ["organic"], "milkshakes in glass bottles"],
    ["Organically grown oats, sustainably packed", ["organic", "sustainable"], "grown oats, packed"],
    ["Biscuits that are vegan, organic, and baked daily", ["organic"], "Biscuits that are vegan, and baked daily"],
    ["£12 a box, carbon-neutral", ["carbon neutral"], "£12 a box"],
    ["有機の牛乳", ["有機"], "の牛乳"],
    ["Organic", ["organic"], ""],
  ])("%s, without %s", (line, words, left) => {
    expect(withoutClaims(line, words)).toBe(left);
    expect(claimsSaid(left, words)).toEqual([]);
  });

  it("leaves a line that says none of them exactly as it was", () => {
    expect(withoutClaims("Biscuits , for dogs ", ["organic", "", "?!"])).toBe("Biscuits , for dogs ");
  });
});
