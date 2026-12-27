import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RoomStoryRead, StoryDraft } from "@/lib/raise/room/story/api";
import { STORY_WORDS as W } from "@/lib/raise/room/story/words";
import { RoomStoryCard, deckToFill, formFromDraft, formOf, missingLine, seenOf, storyBody, toggled } from "./RoomStoryCard";

// The Your story card on the Room tab: what an admin and a member see before anything is pressed, and
// what its boxes hold and send. Made-up brand and deck.

const NUMBER = { id: "mb_mrraaaaa", display: "£31,400", words: "Monthly recurring revenue, Nov 2026", from: "From Stripe, 2 Dec" };
const OTHER_NUMBER = { id: "mb_typedaaa", display: "61", words: "Clinics on a yearly plan", from: "Acme's own figure, 1 Dec" };
const DECK = { id: "rd_aaaaaaaaaaaa", n: 4, title: "Acme seed", newest: 4, gone: false };
const AT = "2026-12-20T10:00:00.000Z";
const story = (over: Partial<NonNullable<RoomStoryRead["story"]>> = {}): RoomStoryRead["story"] => ({ kit: "investor", on: false, at: AT, parts: { what: "Acme fills empty slots", ask: "We're raising £400,000" }, ticked: [NUMBER.id], deck: DECK, language: null, ...over });
const read = (over: Partial<RoomStoryRead> = {}): RoomStoryRead => ({ included: true, brand: "Acme", kit: "investor", story: story(), offered: [NUMBER, OTHER_NUMBER], decks: [{ id: DECK.id, title: "Acme seed", n: 4 }], links: 2, ...over });
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const draw = (initial: RoomStoryRead, isAdmin = true) => {
  const html = renderToStaticMarkup(createElement(RoomStoryCard, { initial, isAdmin, kit: initial.kit }));
  return { html, text: textOf(html) };
};

describe("the card", () => {
  it("starts as one line and one button when nothing is written", () => {
    const { text, html } = draw(read({ story: null, offered: [] }));
    expect(text).toContain(`${W.title} ${W.off}`);
    expect(text).toContain(W.empty);
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(text).toContain(W.write);
    expect(html).not.toContain("<textarea");
  });

  it("shows its first line, with the rest closed under it, and offers an admin Change it, Turn on and a look", () => {
    const { text, html } = draw(read());
    // The opening line is out in the open; the ask and the numbers wait inside, closed.
    const [before, inside] = html.split("<details>") as [string, string];
    expect(before).toContain("Acme fills empty slots");
    expect(before).not.toContain("raising");
    expect(textOf(inside.split("</details>")[0]!)).toContain(`${W.readAll} ${W.numbers} £31,400`);
    expect(inside).toContain("We&#x27;re raising £400,000");
    // With only the opening line there is nothing to open.
    expect(draw(read({ story: story({ parts: { what: "Acme fills empty slots" }, ticked: [] }) })).html).not.toContain("<details");
    expect(text).toContain("£31,400 Monthly recurring revenue, Nov 2026 From Stripe, 2 Dec");
    // Offered and not ticked: only in the boxes.
    expect(text).not.toContain("Clinics on a yearly plan");
    expect(text).toContain(W.filledFrom("Acme seed", 4));
    for (const w of [W.change, W.turnOn, W.preview]) expect(text).toContain(w);
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("<iframe");
    expect(draw(read({ story: story({ on: true }) })).text).toContain(W.turnOff);
  });

  it("gives a member the words and no button", () => {
    const { text, html } = draw(read(), false);
    expect(text).toContain("Acme fills empty slots");
    expect(text).toContain(W.memberNote);
    expect(html).not.toContain("<button");
    // The same with the Raise kit gone.
    expect(draw(read({ included: false })).html).not.toContain("<button");
  });

  it("says when the deck has moved on, or has gone", () => {
    const moved = draw(read({ story: story({ deck: { ...DECK, newest: 6 } }) })).text;
    expect(moved).toContain(W.stale(4, 6));
    expect(moved).toContain(W.fillAgain);
    const gone = draw(read({ story: story({ deck: { ...DECK, title: null, newest: null, gone: true } }) })).text;
    expect(gone).toContain(W.deckGone);
    expect(gone).not.toContain(W.fillAgain);
    // Only not read this time: it says neither.
    const unread = draw(read({ story: story({ deck: { ...DECK, title: null, newest: null } }) })).text;
    expect(unread).not.toContain(W.deckGone);
    expect(unread).not.toContain("version 4");
    // A member hears the same with no button.
    expect(draw(read({ story: story({ deck: { ...DECK, newest: 6 } }) }), false).text).not.toContain(W.fillAgain);
  });

  it("never shows a story written for the other list as this one's, or as on", () => {
    const { text } = draw(read({ kit: "funding", story: story({ on: true }), offered: [NUMBER] }));
    expect(text).toContain(W.otherKit.investor);
    expect(text).toContain(`${W.title} ${W.off}`);
    expect(text).not.toContain("Acme fills empty slots");
    expect(text).not.toContain("£31,400");
    expect(text).toContain(W.write);
  });
});

describe("the boxes", () => {
  it("hold the saved story, or nothing when it is for the other list", () => {
    expect(formOf(read())).toEqual({ parts: { what: "Acme fills empty slots", ask: "We're raising £400,000" }, offered: [NUMBER, OTHER_NUMBER], ticked: [NUMBER.id], deck: { id: DECK.id, n: 4, title: "Acme seed" }, language: null });
    expect(formOf(read({ kit: "funding" }))).toEqual({ parts: {}, offered: [], ticked: [], deck: null, language: null });
  });

  it("take every part from the deck when filled, and say which it had nothing for", () => {
    const draft: StoryDraft = { parts: { what: "Acme fills slots" }, missing: ["problem", "solution"], offered: [NUMBER], ticked: [NUMBER.id], deck: { id: DECK.id, n: 5, title: "Acme seed" }, language: null };
    expect(formFromDraft(draft)).toMatchObject({ parts: { what: "Acme fills slots" }, deck: { n: 5 } });
    expect(missingLine(draft.missing)).toBe(W.emptyParts("The problem, What you do about it"));
    expect(missingLine([])).toBeNull();
  });

  it("fill from the deck picked, or the first when that one isn't offered any more", () => {
    const decks = [{ id: "rd_bbbbbbbbbbbb", title: "Acme, new", n: 1 }, { id: DECK.id, title: "Acme seed", n: 4 }];
    expect(deckToFill(decks, DECK.id)).toBe(DECK.id);
    expect(deckToFill(decks, "rd_goneaaaaaaaa")).toBe("rd_bbbbbbbbbbbb");
    expect(deckToFill([], DECK.id)).toBe("");
  });

  it("name the story the page showed", () => {
    expect(seenOf(story({ on: true }))).toEqual({ at: AT, on: true });
    expect(seenOf(null)).toBeNull();
  });

  it("tick up to three numbers", () => {
    expect(toggled(["a", "b"], "c")).toEqual(["a", "b", "c"]);
    expect(toggled(["a", "b", "c"], "d")).toEqual(["a", "b", "c"]);
    expect(toggled(["a", "b", "c"], "b")).toEqual(["a", "c"]);
  });

  it("send the words, the ticked ids and the deck version, never a figure", () => {
    const body = storyBody("investor", formOf(read()));
    expect(body).toEqual({ kit: "investor", parts: { what: "Acme fills empty slots", problem: "", solution: "", ask: "We're raising £400,000" }, numbers: [NUMBER.id], deck: { id: DECK.id, n: 4 } });
    expect(JSON.stringify(body)).not.toContain("31,400");
    expect(storyBody("funding", formOf(read({ story: null })))).toEqual({ kit: "funding", parts: { what: "", money_for: "", repays: "" }, numbers: [], deck: null });
  });
});
