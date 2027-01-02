import { describe, expect, it } from "vitest";
import { newRelease } from "./brand";
import { isReady, whatIsMissing } from "./missing";
import { wrenfold } from "./testing/wrenfold";
import type { Release } from "./types";

const says = (release: Release) => whatIsMissing(release).map((m) => m.say);
const [quote, paragraph] = wrenfold().blocks;

describe("what a release still needs", () => {
  it("is nothing for a finished one", () => {
    expect(says(wrenfold())).toEqual([]);
    expect(isReady(wrenfold())).toBe(true);
  });

  it("is every part nobody has written, in the order it reads", () => {
    const blank = newRelease({ company: "Wrenfold Cycles", language: "en" });
    expect(says(blank)).toEqual(["Add a headline.", "Add the place.", "Add the date.", "Write the first paragraph."]);
    expect(isReady(blank)).toBe(false);
  });

  it("is a quote with no words, nobody who said it, or nobody's yes", () => {
    const with_ = (over: object) => whatIsMissing(wrenfold({ blocks: [{ ...quote!, ...over } as never, paragraph!] }));
    expect(with_({ words: "", agreed: null })).toEqual([{ part: "block", id: "q1", say: "Write this quote, or take it out." }]);
    expect(with_({ person: "", agreed: null })).toEqual([{ part: "block", id: "q1", in: "person", say: "Add who said this." }]);
    expect(with_({ agreed: null })).toEqual([{ part: "block", id: "q1", in: "agreed", say: "Ida Marsh hasn't agreed to this quote yet." }]);
    expect(with_({ words: "It costs [Add the price].", role: "[Add what]", agreed: null }).map((m) => m.in)).toEqual([undefined, "role"]);
    expect(with_({ person: "[Add a name]", agreed: null }).map((m) => m.in)).toEqual(["person"]);
    // What they do isn't needed.
    expect(with_({ role: "" })).toEqual([]);
  });

  it("is anything left in square brackets, wherever it is, and never a link", () => {
    expect(says(wrenfold({ headline: "A van for [Add how many] villages" }))).toEqual(["Fill in “[Add how many]”, or take out its square brackets."]);
    expect(says(wrenfold({ opening: "It costs [Add the price] and takes [Add how long]." }))).toHaveLength(2);
    expect(whatIsMissing(wrenfold({ blocks: [{ kind: "words", id: "w9", text: "Call [Name]." }], about: "Since [Add the year]." })).map(({ part, id }) => [part, id])).toEqual([["block", "w9"], ["about", undefined]]);
    expect(says(wrenfold({ opening: "See [Wrenfold Cycles](https://wrenfold.example/van_(new)) or https://wrenfold.example." }))).toEqual([]);
    expect(says(wrenfold({ opening: "See [Wrenfold Cycles](wrenfold.example)." }))).toHaveLength(1);
    // Nobody can agree to a quote that has a gap in it.
    expect(says(wrenfold({ blocks: [{ kind: "quote", id: "q1", words: "We have [Add how many] vans.", person: "Ida Marsh", role: "", agreed: null }] }))).toEqual(["Fill in “[Add how many]”, or take out its square brackets."]);
  });

  it("isn't an About, a role or an empty paragraph, which are for the brand to decide", () => {
    expect(says(wrenfold({ about: "", blocks: [{ kind: "words", id: "a", text: "" }] }))).toEqual([]);
  });
});
