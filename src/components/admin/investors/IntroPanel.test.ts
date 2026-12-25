// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntroContext } from "@/lib/raise/said/introContext";
import { INTRO_WORDS } from "@/lib/raise/said/words";
import { IntroPanel } from "./IntroPanel";

// The Intro panel on someone whose Firm names another firm than the company they're linked to.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const JO: IntroContext = {
  personId: "ct_jo",
  firstName: "Jo",
  email: "jo@example.com",
  profile: null,
  fromPaste: false,
  firm: "Teal Ventures",
  routeIn: null,
  company: { id: "co_teal", name: "Teal Ventures" },
  otherCompany: null,
  decks: [{ id: "rd_seed00000001", title: "Acme seed deck", version: 1, fund: null }],
  deckSent: null,
  setUp: true,
  onBoard: true,
  canMakeDeck: true,
  keep: false,
  history: false,
  complete: false,
  draft: null,
  sent: [],
};
const MOVED: IntroContext = { ...JO, firm: "Northlight Partners", company: null, otherCompany: { shown: "Teal Ventures", named: "Teal Ventures" } };
const MAIN = JO.decks[0]!;
const THEIRS = { id: "rd_teal00000001", title: "Acme seed deck for Teal", version: 1, fund: "Teal Ventures" };
const kept = (body: string) => ({ id: "rid_1", channel: "email" as const, subject: "Acme", body, privacyLine: null, offered: null, drafted: true, rev: 1, at: "2026-12-20T10:00:00.000Z", by: null });
const LINE = INTRO_WORDS.otherCompany("Northlight Partners", "Teal Ventures");

let host: HTMLDivElement;
let root: Root;
let sent: Array<{ to: string; body: Record<string, unknown> }>;
beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    const to = path.split("/").pop()!;
    sent.push({ to: to === "copy" ? path.split("/").slice(-2).join("/") : to, body: JSON.parse(String(init.body)) });
    const answer = {
      copy: { doc: { id: "rd_fund00000001", title: "Acme seed deck for them", version: 1 } },
      intro: { subject: "Acme", body: "Hi Jo, 188 clinics use Acme.", privacyLine: null, to: "jo@example.com", profile: null, warm: null, drafted: true },
      sent: { stage: null, deckSent: null },
    }[to];
    return new Response(JSON.stringify(answer), { status: 200 });
  });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
const show = (initial: IntroContext) => act(async () => root.render(createElement(IntroPanel, { initial })));
/** The page opened afresh, not read again. */
const open = async (initial: IntroContext) => {
  await act(async () => root.unmount());
  root = createRoot(host);
  await show(initial);
};
const press = (words: string) => act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === words)!.click());
const deck = () => host.querySelector("select")!;
const pick = (id: string) =>
  act(async () => {
    deck().value = id;
    deck().dispatchEvent(new Event("change", { bubbles: true }));
  });
/** The deck each request named, in order: a draft, a copy or I sent it. */
const named = () => sent.map((s) => [s.to, s.body.docId]);

describe("the Intro panel's firm", () => {
  it("says a new draft goes by their Firm, only when Companies has them at another", async () => {
    await show(JO);
    expect(host.textContent).not.toContain("Companies has them at");
    await open(MOVED);
    expect(host.textContent).toContain(LINE);
  });

  it("makes a deck for the firm they're at, never under the one they left", async () => {
    await show(MOVED);
    await press(INTRO_WORDS.makeForFund);
    expect(sent).toEqual([{ to: `${MAIN.id}/copy`, body: { fund: "Northlight Partners" } }]);
    expect(deck().value).toBe("rd_fund00000001");
    await open(JO);
    await press(INTRO_WORDS.makeForFund);
    expect(sent[1]!.body).toEqual({ fund: "Teal Ventures", companyId: "co_teal" });
  });

  it("follows a Firm changed on the page, with no reload and no words lost", async () => {
    const draft = kept("Hi Jo, a line I typed.");
    await show({ ...JO, keep: true, draft, decks: [THEIRS, MAIN] });
    await show({ ...MOVED, keep: true, draft, decks: [MAIN, THEIRS] });
    expect(host.textContent).toContain(LINE);
    expect(host.querySelector("textarea")!.value).toBe(draft.body);
    // A deck for the new firm starts from the main deck, not from the one made for the firm they left.
    await press(INTRO_WORDS.makeForFund);
    expect(sent).toEqual([{ to: `${MAIN.id}/copy`, body: { fund: "Northlight Partners" } }]);
    expect(deck().value).toBe("rd_fund00000001");
    // Read again with the deck just made in it: listed once.
    await show({ ...MOVED, keep: true, draft, decks: [{ id: "rd_fund00000001", title: "Acme seed deck for them", version: 1, fund: "Northlight Partners" }, MAIN, THEIRS] });
    expect([...deck().options].map((o) => o.value)).toEqual(["rd_fund00000001", MAIN.id, THEIRS.id]);
  });

  it("goes back to the best deck for their Firm when they move after one was made for them", async () => {
    await show(JO);
    await press(INTRO_WORDS.makeForFund);
    await show({ ...MOVED, decks: [MAIN, { ...THEIRS, id: "rd_fund00000001" }] });
    expect(deck().value).toBe(MAIN.id);
  });

  it("says when the draft on screen still names the firm they left", async () => {
    const moved = (shown: string, named: string, body: string): IntroContext => ({ ...MOVED, otherCompany: { shown, named }, keep: true, draft: kept(body) });
    await show(moved("Teal Ventures LLP", "Teal Ventures LLP", "Hi Jo, Teal Ventures backs clinics."));
    expect(host.textContent).toContain(INTRO_WORDS.namesOther("Teal Ventures LLP"));
    await open(moved("tealventures.example", "tealventures", "Hi Jo, Teal Ventures backs clinics."));
    expect(host.textContent).toContain(INTRO_WORDS.namesOther("tealventures.example"));
    await open(moved("Teal Ventures", "Teal Ventures", "Hi Jo, 188 clinics use Acme."));
    expect(host.textContent).not.toContain("This draft names");
    await open({ ...JO, keep: true, draft: kept("Hi Jo, Teal Ventures backs clinics.") });
    expect(host.textContent).not.toContain("This draft names");
  });
});

describe("the deck I sent it records", () => {
  const OTHER = { id: "rd_angels000001", title: "Acme angels deck", version: 2, fund: null };

  it("is the one the draft was written with, when a saved field puts another first", async () => {
    await show({ ...JO, decks: [MAIN, OTHER] });
    await press(INTRO_WORDS.draft);
    await show({ ...JO, decks: [OTHER, MAIN] });
    expect(deck().value).toBe(MAIN.id);
    await press(INTRO_WORDS.redraft);
    await press(INTRO_WORDS.sentIt);
    expect(named()).toEqual([["intro", MAIN.id], ["intro", MAIN.id], ["sent", MAIN.id]]);
  });

  it("is the one a kept draft opened beside, until another is picked", async () => {
    const draft = kept("Hi Jo, a line I typed.");
    await show({ ...JO, keep: true, draft, decks: [MAIN, OTHER] });
    await show({ ...JO, keep: true, draft, decks: [OTHER, MAIN] });
    await press(INTRO_WORDS.sentIt);
    expect(named()).toEqual([["sent", MAIN.id]]);
  });

  it("stays the old firm's for a draft written with it, though a new draft starts from the main deck", async () => {
    await show({ ...JO, decks: [THEIRS, MAIN] });
    await press(INTRO_WORDS.draft);
    await show({ ...MOVED, decks: [MAIN, THEIRS] });
    await press(INTRO_WORDS.sentIt);
    await press(INTRO_WORDS.redraft);
    await press(INTRO_WORDS.sentIt);
    expect(named()).toEqual([["intro", THEIRS.id], ["sent", THEIRS.id], ["intro", MAIN.id], ["sent", MAIN.id]]);
  });

  it("is the one picked by hand, before a draft or after it, whatever is read again", async () => {
    await show({ ...JO, decks: [MAIN, OTHER, THEIRS] });
    await pick(OTHER.id);
    await show({ ...JO, decks: [THEIRS, MAIN, OTHER] });
    expect(deck().value).toBe(OTHER.id);
    await press(INTRO_WORDS.draft);
    await pick(THEIRS.id);
    await press(INTRO_WORDS.sentIt);
    await press(INTRO_WORDS.redraft);
    expect(named()).toEqual([["intro", OTHER.id], ["sent", THEIRS.id], ["intro", THEIRS.id]]);
  });
});
