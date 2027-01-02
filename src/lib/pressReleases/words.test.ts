import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import * as words from "./words";

/** The words made from something, each said with what it is made from. */
const MADE = new Map<unknown, readonly string[]>([
  [words.RELEASE_KIND_WORDS.hubHint, [true, false].map(words.RELEASE_KIND_WORDS.hubHint)],
  [words.RELEASE_MISSING_WORDS.agreed, [words.RELEASE_MISSING_WORDS.agreed("Ida Marsh")]],
  [words.RELEASE_MISSING_WORDS.fill, [words.RELEASE_MISSING_WORDS.fill("Add the price")]],
  [words.RELEASE_PAGE_WORDS.characters, [words.RELEASE_PAGE_WORDS.characters(64)]],
  [words.RELEASE_PAGE_WORDS.hasAgreed, ["Ida Marsh", ""].map(words.RELEASE_PAGE_WORDS.hasAgreed)],
  [words.RELEASE_PAGE_WORDS.at, [words.RELEASE_PAGE_WORDS.at("Paragraph", 2, 5)]],
  [words.RELEASE_PAGE_WORDS.about, [words.RELEASE_PAGE_WORDS.about("Wrenfold Cycles")]],
  [words.RELEASE_CHAT_WORDS.drafted, [words.RELEASE_CHAT_WORDS.drafted("Repair van", "News")]],
  [words.RELEASE_CHAT_WORDS.notWritten, [words.RELEASE_CHAT_WORDS.notWritten("Repair van", "News")]],
  [words.RELEASE_CHAT_WORDS.paragraphs, [1, 2].map(words.RELEASE_CHAT_WORDS.paragraphs)],
  [words.RELEASE_CHAT_WORDS.quotes, [1, 2].map(words.RELEASE_CHAT_WORDS.quotes)],
  [words.RELEASE_CHAT_WORDS.changed, [words.RELEASE_CHAT_WORDS.changed("the headline and 1 quote")]],
  [words.RELEASE_CHAT_WORDS.added, [words.RELEASE_CHAT_WORDS.added("1 paragraph")]],
  [words.RELEASE_CHAT_WORDS.removed, [words.RELEASE_CHAT_WORDS.removed("2 paragraphs")]],
  [words.RELEASE_CHAT_WORDS.toDo, [words.RELEASE_CHAT_WORDS.toDo(["Add the date.", "Add the place."])]],
  [words.RELEASE_CHAT_WORDS.look, [words.RELEASE_CHAT_WORDS.look(["News has no exclamation marks. Take them out."])]],
  [words.RELEASE_COPY_WORDS.withContact, [words.RELEASE_COPY_WORDS.withContact("Ida Marsh, 01632 960145")]],
  [words.RELEASE_CHECK_WORDS.number, [words.RELEASE_CHECK_WORDS.number("£35")]],
  [words.RELEASE_CHECK_WORDS.advert, [words.RELEASE_CHECK_WORDS.advert("the best")]],
  [words.RELEASE_CHECK_WORDS.link, [words.RELEASE_CHECK_WORDS.link("bike repair near you")]],
  [words.RELEASE_CHECK_WORDS.passed, [words.RELEASE_CHECK_WORDS.passed("1 February")]],
  [words.RELEASE_CHECK_WORDS.long, [words.RELEASE_CHECK_WORDS.long(82)]],
  [words.RELEASE_CHECK_WORDS.about, [words.RELEASE_CHECK_WORDS.about("Wrenfold Cycles")]],
  [words.RELEASE_CHECK_WORDS.unread, [words.RELEASE_CHECK_WORDS.unread("German")]],
]);

/** Every word in the file, however deep it sits. One made from something has to be in MADE. */
function* said(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (typeof value === "function") {
    const made = MADE.get(value);
    if (!made) throw new Error("say these words in MADE, so their style is checked");
    yield* made;
  } else if (value && typeof value === "object") for (const v of Object.values(value)) yield* said(v);
}

describe("the words people read about press releases", () => {
  it("keep the house style", () => {
    const all = [...said(words)];
    expect(all.length).toBeGreaterThan(5);
    for (const w of all) expect([...dashesIn(w), ...aiTellsIn(w)], w).toEqual([]);
  });

  it("name only what a brand can choose on its own", () => {
    expect(words.RELEASE_KIND_WORDS.hubHint(false)).toBe("The comprehensive centerpiece, or one press release on its own.");
    expect(words.RELEASE_KIND_WORDS.hubHint(true)).toBe("The comprehensive centerpiece, or one LinkedIn post or press release on its own.");
  });
});
