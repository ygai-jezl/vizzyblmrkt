import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import * as words from "./words";

/** Every word in the file, however deep it sits. One made from a number or a name is said with one of each. */
function* said(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (value === words.FILE_WORDS.picturesGone) yield words.FILE_WORDS.picturesGone([2, 4, 5]);
  else if (value === words.CHECK_WORDS.slides) yield words.CHECK_WORDS.slides([2, 4, 5]);
  else if (value === words.saysLeft) yield words.saysLeft({ name: true, slides: [2] });
  else if (value === words.CHECK_WORDS.good) for (const cut of ["nothing", "past", "through"] as const) yield words.CHECK_WORDS.good({ cut, guessed: cut === "past", madeUp: cut === "through" });
  else if (value === words.VIZZY_WORDS.guessed) for (const on of [[2], [2, 4]]) yield words.VIZZY_WORDS.guessed(on);
  else if (value === words.VIZZY_WORDS.bare) for (const on of [[2], [2, 4]]) yield words.VIZZY_WORDS.bare(on);
  else if (value === words.VIZZY_WORDS.whole) for (const on of [[2], [2, 4]]) yield words.VIZZY_WORDS.whole(on);
  else if (value === words.VIZZY_WORDS.unseen) for (const on of [[2], [2, 4]]) yield words.VIZZY_WORDS.unseen(on);
  else if (value === words.VIZZY_WORDS.leftOut) for (const figures of [["£3"], ["40%", "£3"]]) yield words.VIZZY_WORDS.leftOut(figures);
  else if (value === words.VIZZY_WORDS.off) for (const things of [["Orders"], ["Orders", "“Flour”"]]) yield words.VIZZY_WORDS.off(things);
  else if (value === words.VIZZY_WORDS.follows) for (const names of [["Bakery voice"], ["Bakery voice", "Carousels"]]) yield* [words.VIZZY_WORDS.follows(names), words.VIZZY_WORDS.follows(names, 3)];
  else if (value === words.ASK_WORDS.made) for (const all of [false, true]) yield words.ASK_WORDS.made({ guessed: all, unseen: all, off: all ? ["Orders", "“Flour”"] : undefined, skills: { names: all ? ["Bakery voice"] : [], unread: !all } });
  else if (typeof value === "function") yield (value as (...given: unknown[]) => string)(2, 3, "People");
  else if (value && typeof value === "object") for (const v of Object.values(value)) yield* said(v);
}

describe("the words people read about LinkedIn posts and carousels", () => {
  it("keep the house style", () => {
    const all = [...said(words)];
    expect(all.length).toBeGreaterThan(5);
    for (const w of all) expect([...dashesIn(w), ...aiTellsIn(w)], w).toEqual([]);
  });

  it("count and list things as people say them", () => {
    const { EDITOR_WORDS: editor, FIELD_WORDS: field, FILE_WORDS: file } = words;
    expect([1, 7].map(editor.cardHas)).toEqual(["This post has a carousel of 1 slide.", "This post has a carousel of 7 slides."]);
    expect([[3], [2, 5], [1, 2, 4]].map((n) => /on (.*)\. Choose/.exec(file.picturesGone(n))![1])).toEqual(["slide 3", "slides 2 and 5", "slides 1, 2 and 4"]);
    expect(words.saysLeft({ name: true, slides: [2] })).toBe(`${words.CHECK_WORDS.name} Slide 2 isn't finished yet. It says what's left under Checks.`);
    expect([words.saysLeft({ name: false, slides: [1, 3] }).split(".")[0], words.saysLeft({ name: true, slides: [] })]).toEqual(["Slides 1 and 3 aren't finished yet", words.CHECK_WORDS.name]);
    expect([field.picture(1, 1, ""), field.picture(2, 3, "People")]).toEqual(["Picture", "Picture 2 of 3: People"]);
  });
});
