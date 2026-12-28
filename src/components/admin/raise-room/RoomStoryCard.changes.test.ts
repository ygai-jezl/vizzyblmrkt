// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomStoryRead, StoryDraft } from "@/lib/raise/room/story/api";
import { STORY_MESSAGES as M, STORY_WORDS as W } from "@/lib/raise/room/story/words";
import type { RoomKit } from "@/lib/raise/room/types";
import { RoomStoryCard } from "./RoomStoryCard";

// The Your story card as it is pressed: what it sends, and what it says when the deck, the story or the
// room's list changed under it. Made-up brand, decks and numbers.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const AT = "2026-12-20T10:00:00.000Z";
const NUMBER = { id: "mb_mrraaaaa", display: "£31,400", words: "Monthly recurring revenue, Nov 2026", from: "From Stripe, 2 Dec" };
const VALUATION = { id: "mb_valueaaa", display: "£4m", words: "Pre-money valuation", from: "Acme's own figure, 1 Dec" };
const DECKS = [
  { id: "rd_aaaaaaaaaaaa", title: "Acme seed", n: 4 },
  { id: "rd_bbbbbbbbbbbb", title: "Acme, longer", n: 1 },
];
const story = (over: Partial<NonNullable<RoomStoryRead["story"]>> = {}): RoomStoryRead["story"] => ({
  kit: "investor",
  on: false,
  at: AT,
  parts: { what: "Acme fills empty slots" },
  ticked: [],
  deck: { id: DECKS[0]!.id, n: 4, title: "Acme seed", newest: 4, gone: false },
  language: null,
  ...over,
});
const read = (over: Partial<RoomStoryRead> = {}): RoomStoryRead => ({ included: true, brand: "Acme", kit: "investor", story: story(), offered: [NUMBER, VALUATION], decks: DECKS, links: 2, ...over });

type Answer = { status: number; body: unknown };
let sent: Array<Record<string, unknown>> = [];
/** What each POST gets, by its op, and what the card reads when the list changes. */
let answers: Record<string, () => Promise<Answer>> = {};
let onRead: () => Promise<Answer>;
let root: Root;

const ok = (body: unknown) => async () => ({ status: 200, body });
beforeEach(() => {
  sent = [];
  answers = {};
  onRead = ok(read());
  vi.stubGlobal("fetch", async (_path: string, init: RequestInit = {}) => {
    const body = init.method === "POST" ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    if (body) sent.push(body);
    const a = await (body ? answers[String(body.op)]! : onRead)();
    return new Response(JSON.stringify(a.body), { status: a.status });
  });
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const draw = async (initial: RoomStoryRead, kit: RoomKit = initial.kit) => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(RoomStoryCard, { initial, isAdmin: true, kit })));
};
/** The list above the card is changed to this one. */
const list = (initial: RoomStoryRead, kit: RoomKit) => act(async () => root.render(createElement(RoomStoryCard, { initial, isAdmin: true, kit })));
const text = () => (document.body.textContent ?? "").replace(/\s+/g, " ");
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name)!;
const press = (name: string) => act(async () => button(name).click());
const type = (at: number, words: string) =>
  act(async () => {
    const box = document.querySelectorAll("textarea")[at]!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, words);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
/** An answer that waits until it is let go. */
function held(a: Answer) {
  let go = () => {};
  const wait = new Promise<void>((r) => (go = r));
  return { answer: async () => (await wait, a), go: () => act(async () => go()) };
}

describe("filling it", () => {
  const draft: StoryDraft = { parts: { what: "From the deck" }, missing: [], offered: [NUMBER], ticked: [NUMBER.id], deck: { id: DECKS[0]!.id, n: 4, title: "Acme seed" }, language: null };

  it("reads the first deck when the one it was filled from has gone", async () => {
    answers.fill = ok({ draft });
    await draw(read({ story: story({ deck: { id: "rd_goneaaaaaaaa", n: 2, title: null, newest: null, gone: true } }) }));
    await press(W.change);
    expect(document.querySelector("select")!.value).toBe(DECKS[0]!.id);
    expect(button(W.fill).disabled).toBe(false);
    await press(W.fill);
    expect(sent).toEqual([{ op: "fill", kit: "investor", docId: DECKS[0]!.id }]);
    expect(document.querySelector("textarea")!.value).toBe("From the deck");
  });

  it("says it replaces the boxes while they hold words", async () => {
    await draw(read());
    await press(W.change);
    expect(text()).toContain(W.fillReplaces);
    act(() => root.unmount());
    document.body.innerHTML = "";
    await draw(read({ story: null, offered: [] }));
    await press(W.write);
    expect(text()).not.toContain(W.fillReplaces);
  });
});

describe("saving it and turning it on", () => {
  it("names the story the page showed, and keeps what was typed when someone changed it since", async () => {
    answers.save = async () => ({ status: 409, body: { error: "changed" } });
    answers.on = async () => ({ status: 409, body: { error: "changed" } });
    await draw(read());
    await press(W.turnOn);
    await press(W.confirm);
    expect(sent.pop()).toEqual({ op: "on", kit: "investor", on: true, seen: { at: AT, on: false } });
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(M.changed);
    await press(W.change);
    await type(0, "Words I want to keep");
    await press(W.save);
    expect(sent.pop()).toMatchObject({ op: "save", seen: { at: AT, on: false }, parts: { what: "Words I want to keep" } });
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(M.changed);
    expect(document.querySelector("textarea")!.value).toBe("Words I want to keep");
  });

  it("then names the one it just saved", async () => {
    const later = "2026-12-20T10:05:00.000Z";
    answers.save = ok(read({ story: story({ at: later, parts: { what: "New words" } }) }));
    answers.on = ok(read({ story: story({ at: later, on: true }) }));
    await draw(read({ story: null, offered: [] }));
    await press(W.write);
    await type(0, "New words");
    await press(W.save);
    expect(sent.pop()).toMatchObject({ op: "save", seen: null });
    await press(W.turnOn);
    await press(W.confirm);
    expect(sent.pop()).toMatchObject({ op: "on", seen: { at: later, on: false } });
  });
});

describe("a look at the page", () => {
  it("closes when a word or a tick changes, as it would show the old ones", async () => {
    answers.preview = ok({ html: "<p>As it was</p>" });
    await draw(read());
    await press(W.change);
    await press(W.preview);
    expect(document.querySelector("iframe")).not.toBeNull();
    await type(0, "Changed since");
    expect(document.querySelector("iframe")).toBeNull();
    await press(W.preview);
    await act(async () => document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    expect(document.querySelector("iframe")).toBeNull();
  });
});

describe("the reminder about a valuation", () => {
  it("reads a ticked number's name too", async () => {
    await draw(read({ story: story({ ticked: [NUMBER.id] }) }));
    await press(W.change);
    expect(text()).not.toContain(W.terms);
    await act(async () => document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]!.click());
    expect(text()).toContain(W.terms);
  });

  it("says so when it can't read the story's language", async () => {
    await draw(read({ story: story({ language: "fr", parts: { what: "Acme remplit les créneaux vides" } }) }));
    await press(W.change);
    expect(text()).toContain(W.termsUnread);
  });
});

describe("the room's list changing under it", () => {
  const live = read({ story: story({ on: true, parts: { what: "For investors" } }) });

  it("never leaves the other list's story on the card when the new one can't be read", async () => {
    onRead = async () => ({ status: 500, body: {} });
    await draw(live);
    expect(text()).toContain("For investors");
    await list(live, "funding");
    expect(text()).not.toContain("For investors");
    expect(text()).not.toContain(W.turnOff);
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(M.wrong_kit);
  });

  it("says when open boxes closed, and shows the new list's story", async () => {
    onRead = ok(read({ kit: "funding", story: story(), offered: [] }));
    await draw(read());
    await press(W.change);
    await type(0, "Not saved yet");
    await list(read(), "funding");
    expect(document.querySelector("textarea")).toBeNull();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(W.boxesClosed);
    expect(text()).toContain(W.otherKit.investor);
    expect(text()).not.toContain("Not saved yet");
  });

  it("drops an answer that was on its way for the other list", async () => {
    const saving = held({ status: 200, body: live });
    answers.save = saving.answer;
    onRead = ok(read({ kit: "funding", story: null, offered: [], decks: [] }));
    await draw(read());
    await press(W.change);
    await press(W.save);
    await list(read(), "funding");
    await saving.go();
    expect(text()).not.toContain("For investors");
    expect(text()).toContain(W.empty);
    expect(button(W.write).disabled).toBe(false);
  });
});
