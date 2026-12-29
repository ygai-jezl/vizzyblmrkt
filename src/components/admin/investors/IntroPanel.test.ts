// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IntroContext } from "@/lib/raise/said/introContext";
import { INTRO_WORDS } from "@/lib/raise/said/words";
import { PersonRefreshContext } from "@/components/admin/audience/personRefresh";
import { IntroPanel } from "./IntroPanel";

// The Intro panel on someone whose Firm names another firm than the company they're linked to.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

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
  deckNow: null,
  sent: [],
  followUps: false,
};
const MOVED: IntroContext = { ...JO, firm: "Northlight Partners", company: null, otherCompany: { shown: "Teal Ventures", named: "Teal Ventures" } };
const MAIN = JO.decks[0]!;
const THEIRS = { id: "rd_teal00000001", title: "Acme seed deck for Teal", version: 1, fund: "Teal Ventures" };
const kept = (body: string) => ({ id: "rid_1", channel: "email" as const, subject: "Acme", body, privacyLine: null, offered: null, drafted: true, warm: null as string | null | undefined, rev: 1, at: "2026-12-20T10:00:00.000Z", by: null });
const LINE = INTRO_WORDS.otherCompany("Northlight Partners", "Teal Ventures");

let host: HTMLDivElement;
let root: Root;
let sent: Array<{ to: string; body: Record<string, unknown> }>;
/** Who the server drafts to: null for them, or whoever Route in names there. */
let warm: string | null;
const refresh = vi.fn();
beforeEach(() => {
  sent = [];
  warm = null;
  refresh.mockClear();
  router.refresh.mockClear();
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    const to = path.split("/").pop()!;
    sent.push({ to: to === "copy" ? path.split("/").slice(-2).join("/") : to, body: JSON.parse(String(init.body)) });
    const answer = {
      copy: { doc: { id: "rd_fund00000001", title: "Acme seed deck for them", version: 1 } },
      intro: { subject: "Acme", body: "Hi Jo, 188 clinics use Acme.", privacyLine: null, to: warm ? null : "jo@example.com", profile: null, warm, drafted: true },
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
const show = (initial: IntroContext) => act(async () => root.render(createElement(PersonRefreshContext.Provider, { value: refresh }, createElement(IntroPanel, { initial }))));
/** The page opened afresh, not read again. */
const open = async (initial: IntroContext) => {
  await act(async () => root.unmount());
  root = createRoot(host);
  await show(initial);
};
const button = (words: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === words)!;
const press = (words: string) => act(async () => button(words).click());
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

describe("who a draft on screen is written to", () => {
  const PASTED: IntroContext = { ...JO, keep: true, fromPaste: true };
  const TO_SAM = { ...kept("Hi Sam, would you introduce me to Jo?"), warm: "Sam Rivera" };
  const TO_JO = { ...kept("Hi Jo, 188 clinics use Acme."), privacyLine: "I found your details in a list of investors." };
  const mail = () => decodeURIComponent([...host.querySelectorAll("a")].find((a) => a.textContent === INTRO_WORDS.mailApp)!.href);
  const line = () => host.querySelector<HTMLInputElement>('input[type="checkbox"]');
  const asks = (who: string) => host.textContent!.split(INTRO_WORDS.warm(who)).length - 1;

  it("is the introducer after Route in is emptied: not the investor's address, and the next draft gets its privacy line", async () => {
    await show({ ...PASTED, draft: TO_SAM });
    expect(host.textContent).toContain("This draft asks for an intro, because Route in named Sam Rivera. Route in is empty now, so draft it again to write to Jo.");
    expect(mail()).not.toContain("jo@example.com");
    expect(line()!.checked).toBe(true);
    await press(INTRO_WORDS.redraft);
    expect(sent.at(-1)).toMatchObject({ to: "intro", body: { privacy: true } });
    expect(host.textContent).not.toContain("Route in named");
    expect(mail()).toContain("jo@example.com");
  });

  it("is the investor after Route in names someone, on the page or before it opened", async () => {
    const said = "This draft is written to Jo. Route in names Sam Rivera now, so draft it again to ask them for the intro.";
    await show({ ...PASTED, draft: TO_JO });
    expect(host.textContent).not.toContain("Route in names");
    for (const how of [show, open]) {
      await how({ ...PASTED, draft: TO_JO, routeIn: "Sam Rivera" });
      expect(host.textContent).toContain(said);
      expect(asks("Sam Rivera")).toBe(0);
      expect(mail()).toContain("jo@example.com");
    }
    await open({ ...PASTED, firstName: null, draft: TO_JO, routeIn: "Sam Rivera" });
    expect(host.textContent).toContain("This draft is written to this person.");
  });

  it("is the one it asked, once Route in names another", async () => {
    await show({ ...PASTED, draft: TO_SAM, routeIn: "Dee Moss" });
    expect(host.textContent).toContain("because Route in named Sam Rivera. Route in names Dee Moss now: draft it again if that's someone else.");
    expect(asks("Dee Moss")).toBe(0);
  });

  it("says nothing new while Route in is as it was, however long, or for a draft kept before this was recorded", async () => {
    const long = `Sam Rivera, ${"met at a dinner, ".repeat(6)}`;
    await show({ ...PASTED, draft: { ...TO_SAM, warm: long.slice(0, 80) }, routeIn: long });
    expect(asks(long)).toBe(1);
    await open({ ...PASTED, draft: { ...TO_SAM, warm: undefined }, routeIn: "Sam Rivera" });
    expect(asks("Sam Rivera")).toBe(2);
    expect(host.textContent).not.toContain("draft it again");
    // Only a note to them has the privacy line, so an old one with it says who it was to.
    await open({ ...PASTED, draft: { ...TO_JO, warm: undefined }, routeIn: "Sam Rivera" });
    expect(host.textContent).toContain("This draft is written to Jo.");
  });

  it("opens their profile only from a note to them", async () => {
    const profile = "https://www.linkedin.com/in/jo-example";
    const opens = () => [...host.querySelectorAll("a")].some((a) => a.href === profile);
    await show({ ...PASTED, profile, draft: { ...TO_JO, channel: "linkedin" }, routeIn: "Sam Rivera" });
    expect(opens()).toBe(true);
    await open({ ...PASTED, profile, draft: { ...TO_SAM, channel: "linkedin" } });
    expect(opens()).toBe(false);
  });

  it("is still shown when it asks an introducer and they can't be reached that way, with how to write to them", async () => {
    for (const [channel, reach, choose] of [["linkedin", { email: "jo@example.com", profile: null }, INTRO_WORDS.email], ["email", { email: null, profile: "https://www.linkedin.com/in/jo-example" }, INTRO_WORDS.linkedin]] as const) {
      await open({ ...PASTED, ...reach, draft: { ...TO_SAM, channel } });
      expect(host.querySelector("textarea")!.value).toBe(TO_SAM.body);
      expect(host.textContent).toContain(`Route in is empty now, so choose ${choose} and draft one to Jo.`);
      expect(button(INTRO_WORDS.redraft).disabled).toBe(true);
      await press(choose);
      expect(button(INTRO_WORDS.draft).disabled).toBe(false);
      // One written to them goes when that way of reaching them does, as before.
      await open({ ...PASTED, ...reach, draft: { ...TO_JO, channel } });
      expect(host.querySelector("textarea")).toBeNull();
    }
  });

  it("reads the page again when a new draft went by a Route in this page hadn't seen", async () => {
    warm = "Dee Moss";
    await show({ ...PASTED, routeIn: "Dee Moss" });
    await press(INTRO_WORDS.draft);
    expect(router.refresh).not.toHaveBeenCalled();
    await open({ ...PASTED, routeIn: "Sam Rivera" });
    await press(INTRO_WORDS.draft);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    // What the page then reads: the line says who the note asks.
    await show({ ...PASTED, routeIn: "Dee Moss" });
    expect(asks("Dee Moss")).toBe(2);
    expect(host.textContent).not.toContain("Route in named");
  });

  it("starts the privacy line as their last draft had it, and on when that draft can't say", async () => {
    const starts = async (more: Partial<IntroContext>) => (await open({ ...PASTED, ...more }), line()!.checked);
    expect(await starts({ draft: TO_JO })).toBe(true);
    expect(await starts({ draft: { ...TO_JO, privacyLine: null } })).toBe(false);
    expect(await starts({ draft: { ...TO_SAM, warm: undefined } })).toBe(true);
    expect(await starts({ draft: { ...TO_JO, warm: undefined }, fromPaste: false })).toBe(true);
    expect(await starts({ draft: TO_SAM, fromPaste: false })).toBe(false);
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

describe("a draft written before the deck's numbers changed", () => {
  const OTHER = { id: "rd_angels000001", title: "Acme angels deck", version: 2, fund: null };
  const WAITLIST = { id: "mb_waitlist", name: "People on the waitlist", display: "1,100" };
  const from = { docId: MAIN.id, n: 1, numbers: [WAITLIST] };
  const old = INTRO_WORDS.oldNumber("People on the waitlist", "1,100", "1,240");
  const STALE: IntroContext = { ...JO, keep: true, draft: { ...kept("Hi Jo, 1,100 people are waiting."), numbersFrom: from }, deckNow: { from: [{ ...WAITLIST, display: "1,240" }], beside: null } };
  const type = (value: string) =>
    act(async () => {
      const box = host.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, value);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("says which number is old and what the deck says now, until the words change", async () => {
    await open(STALE);
    expect(host.textContent).toContain(old);
    expect(host.textContent).toContain(INTRO_WORDS.oldNumbersFix);
    await type("Hi Jo, 1,240 people are waiting.");
    expect(host.textContent).not.toContain(old);
    expect(host.textContent).not.toContain(INTRO_WORDS.oldNumbersFix);
    await type("Hi Jo, 1,100 people are waiting.");
    expect(host.textContent).toContain(old);
  });

  it("goes once it is drafted again, before the page is read again", async () => {
    await open(STALE);
    await press(INTRO_WORDS.redraft);
    expect(host.querySelector("textarea")!.value).toBe("Hi Jo, 188 clinics use Acme.");
    expect(host.textContent).not.toContain(old);
  });

  it("says nothing while the deck is as it was, and that the numbers weren't checked when it can't be read", async () => {
    await open({ ...STALE, deckNow: { from: [WAITLIST], beside: null } });
    expect(host.textContent).not.toContain(INTRO_WORDS.oldNumbersFix);
    expect(host.textContent).not.toContain(INTRO_WORDS.numbersUnchecked);
    await open({ ...STALE, deckNow: { from: null, beside: null } });
    expect(host.textContent).toContain(INTRO_WORDS.numbersUnchecked);
    // One kept before its numbers were has nothing to check.
    await open({ ...STALE, draft: kept("Hi Jo, 1,100 people are waiting."), deckNow: null });
    expect(host.textContent).not.toContain(INTRO_WORDS.numbersUnchecked);
  });

  it("opens beside the deck it was written from, and I sent it records that one", async () => {
    await open({ ...STALE, decks: [OTHER, MAIN] });
    expect(host.querySelector("select")!.value).toBe(MAIN.id);
    await press(INTRO_WORDS.sentIt);
    expect(sent.at(-1)).toMatchObject({ to: "sent", body: { docId: MAIN.id } });
  });

  it("opens beside their fund's own copy once there is one, checked on that copy", async () => {
    const both = { ...STALE, decks: [THEIRS, MAIN], deckNow: { from: [WAITLIST], beside: { id: THEIRS.id, numbers: [{ ...WAITLIST, display: "1,240" }] } } };
    await open(both);
    expect(host.querySelector("select")!.value).toBe(THEIRS.id);
    expect(host.textContent).toContain(old);
    await press(INTRO_WORDS.sentIt);
    expect(sent.at(-1)).toMatchObject({ to: "sent", body: { docId: THEIRS.id } });
  });

  it("says the numbers weren't checked when that copy can't be read", async () => {
    await open({ ...STALE, decks: [THEIRS, MAIN], deckNow: { from: [WAITLIST], beside: { id: THEIRS.id, numbers: null } } });
    expect(host.textContent).toContain(INTRO_WORDS.numbersUnchecked);
    expect(host.textContent).not.toContain(INTRO_WORDS.oldNumbersFix);
  });

  it("names the deck when it isn't the one on screen", async () => {
    await open({ ...STALE, decks: [MAIN, OTHER] });
    await act(async () => {
      const box = host.querySelector("select")!;
      box.value = OTHER.id;
      box.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.textContent).toContain(INTRO_WORDS.oldNumber("People on the waitlist", "1,100", "1,240", MAIN.title));
  });
});

describe("a follow-up", () => {
  const went = (channel: "email" | "linkedin" | null, privacyLine: string | null = null) => ({ id: `pm_${channel}`, channel, subject: "", body: "Hi Jo, a first note.", privacyLine, drafted: false, edited: null, at: "2026-12-01T10:00:00.000Z", first: true });
  const WROTE: IntroContext = { ...JO, profile: "https://www.linkedin.com/in/jo-example", keep: true, history: true, complete: true, followUps: true, sent: [went("email")] };
  const drafted = (more: Partial<IntroContext["draft"] & object> = {}) => ({ ...kept("Hi Jo, I wrote on 1 December about Acme."), followUp: true as const, ...more });
  const news = () => [...host.querySelectorAll("textarea")].find((t) => t.closest("label")!.textContent === INTRO_WORDS.news);
  const type = (words: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(news()!, words);
      news()!.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const links = () => [...host.querySelectorAll("a, button")].map((a) => a.textContent);

  it("is offered once a message to them is kept, with a box for any news, and the intro is one press away", async () => {
    await open({ ...WROTE, sent: [] });
    expect(button(INTRO_WORDS.draft)).toBeTruthy();
    expect(news()).toBeUndefined();
    await open(WROTE);
    expect(button(INTRO_WORDS.draft)).toBeUndefined();
    await type(" Two shops started a trial. ");
    await press(INTRO_WORDS.draftFollowUp);
    expect(sent.at(-1)).toMatchObject({ to: "intro", body: { followUp: true, news: "Two shops started a trial.", channel: "email" } });
    await press(INTRO_WORDS.newIntro);
    expect(news()).toBeUndefined();
    expect(button(INTRO_WORDS.backToFollowUp)).toBeTruthy();
    await press(INTRO_WORDS.redraft);
    expect(sent.at(-1)!.body).not.toHaveProperty("followUp");
    expect(sent.at(-1)!.body).not.toHaveProperty("news");
  });

  it("starts where the last message to them went", async () => {
    const asked = async (c: IntroContext) => {
      await open(c);
      await press(c.followUps ? INTRO_WORDS.draftFollowUp : INTRO_WORDS.draft);
      return (sent.at(-1)!.body as { channel: string }).channel;
    };
    const later = { ...went("linkedin"), first: false, at: "2026-12-08T10:00:00.000Z" };
    expect(await asked({ ...WROTE, sent: [later, went("email")] })).toBe("linkedin");
    expect(await asked({ ...WROTE, sent: [{ ...later, channel: "email" as const }, went("linkedin")] })).toBe("email");
    // Not one that asked somebody else, not without a profile to open, and never with follow-ups off.
    expect(await asked({ ...WROTE, sent: [{ ...later, toIntroducer: true as const }, went("email")] })).toBe("email");
    expect(await asked({ ...WROTE, profile: null, sent: [later] })).toBe("email");
    expect(await asked({ ...WROTE, followUps: false, sent: [later] })).toBe("email");
  });

  it("isn't offered when the page says no follow-ups (switch off, passed, money in), or while Route in names someone", async () => {
    for (const c of [{ ...WROTE, followUps: false }, { ...WROTE, routeIn: "Sam Rivera" }]) {
      await open(c);
      expect(button(INTRO_WORDS.draftFollowUp)).toBeUndefined();
      expect(button(INTRO_WORDS.draft)).toBeTruthy();
      expect(news()).toBeUndefined();
    }
  });

  it("doesn't count a message that asked someone else to introduce you, and says who it went to", async () => {
    const asked = { ...went("email"), toIntroducer: true as const };
    await open({ ...WROTE, sent: [asked] });
    expect(button(INTRO_WORDS.draftFollowUp)).toBeUndefined();
    expect(button(INTRO_WORDS.draft)).toBeTruthy();
    expect(host.textContent).toContain(INTRO_WORDS.toIntroducer);
    // One to them as well: a follow-up, and only the first says who it went to.
    await open({ ...WROTE, sent: [{ ...went("linkedin"), first: false }, asked] });
    expect(button(INTRO_WORDS.draftFollowUp)).toBeTruthy();
    expect(host.textContent!.split(INTRO_WORDS.toIntroducer)).toHaveLength(2);
    // The list calls the one that went to them their first message, and the other neither.
    const rows = [...host.querySelectorAll("li summary")].map((x) => x.textContent!);
    expect(rows.map((t) => [t.startsWith(`${INTRO_WORDS.firstMessage}: `), t.startsWith(`${INTRO_WORDS.followUp}: `)])).toEqual([[true, false], [false, false]]);
    // One kept before messages said who they went to is told by its words.
    await open({ ...WROTE, sent: [{ ...went("email"), body: "Hi Dee, could you introduce me to Jo?" }] });
    expect(button(INTRO_WORDS.draftFollowUp)).toBeUndefined();
    expect(host.textContent).toContain(INTRO_WORDS.toIntroducer);
    // Off, the list reads as it did.
    await open({ ...WROTE, followUps: false, sent: [asked] });
    expect(host.textContent).not.toContain(INTRO_WORDS.toIntroducer);
  });

  it("by email is a reply: it copies the words alone, and helps find the last email", async () => {
    const copied: string[] = [];
    vi.stubGlobal("navigator", { clipboard: { writeText: async (t: string) => void copied.push(t) } });
    await open({ ...WROTE, draft: drafted() });
    expect(host.textContent).toContain(INTRO_WORDS.sameThread);
    const find = [...host.querySelectorAll("a")].find((a) => a.textContent === INTRO_WORDS.findEmail)!;
    expect(find.href).toBe("https://mail.google.com/mail/#search/to%3Ajo%40example.com");
    expect(links().filter((t) => t === INTRO_WORDS.copy)).toHaveLength(1);
    await press(INTRO_WORDS.copy);
    expect(copied).toEqual(["Hi Jo, I wrote on 1 December about Acme."]);
    // Only written to on LinkedIn so far: a new email, with its subject.
    await open({ ...WROTE, sent: [went("linkedin")], draft: drafted() });
    expect(host.textContent).not.toContain(INTRO_WORDS.sameThread);
    expect(links()).not.toContain(INTRO_WORDS.findEmail);
    await press(INTRO_WORDS.copy);
    expect(copied[1]).toBe("Acme\n\nHi Jo, I wrote on 1 December about Acme.");
  });

  it("on LinkedIn has no 300 limit once something went to them there, and has it before", async () => {
    const draft = drafted({ channel: "linkedin", subject: "", body: "x".repeat(420) });
    await open({ ...WROTE, sent: [went("linkedin")], draft });
    expect(host.textContent).toContain(INTRO_WORDS.linkedinMessage);
    expect(host.textContent).not.toContain("420 of 300");
    await open({ ...WROTE, draft });
    expect(host.textContent).not.toContain(INTRO_WORDS.linkedinMessage);
    expect(host.textContent).toContain(INTRO_WORDS.tooLong(420));
    // An intro keeps its limit, whatever went before.
    await open({ ...WROTE, sent: [went("linkedin")], draft: { ...draft, followUp: undefined } });
    expect(host.textContent).toContain(INTRO_WORDS.tooLong(420));
  });

  it("leaves out the privacy line they have already had", async () => {
    const ticked = async (c: Partial<IntroContext>) => (await open({ ...WROTE, fromPaste: true, ...c }), host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked);
    expect(await ticked({ sent: [went("email", "I found your details in a list of investors.")] })).toBe(false);
    expect(await ticked({})).toBe(true);
    expect(await ticked({ followUps: false, sent: [went("email", "I found your details in a list of investors.")] })).toBe(true);
  });
});

describe("the skills an intro followed (BRAND_SKILLS_WRITERS_ENABLED)", () => {
  const skills = { used: [{ skillId: "bs_1", version: 1, name: "Investor intro", useId: null }], leftOut: null, files: [], unread: false, from: "", not: [] };
  const withDraft: IntroContext = { ...JO, keep: true, draft: { ...kept("Hi Jo, could I send you 6 weeks of updates?"), skills } };

  it("are named under it after a reload, and one that isn't for them is left out of the next draft", async () => {
    await show(withDraft);
    expect(host.textContent).toContain("Used:Investor intro");
    await press("Not for this");
    expect(host.textContent).toContain(`Noted. Press ${INTRO_WORDS.redraft} to write it without this skill.`);
    // Its use wasn't kept, so nothing is sent until the next draft is asked for.
    expect(sent).toEqual([]);
    await press(INTRO_WORDS.redraft);
    expect(sent.at(-1)).toMatchObject({ to: "intro", body: { notSkills: ["bs_1"] } });
    // The new draft followed none, so there is no line.
    expect(host.textContent).not.toContain("Used:");
  });

  it("are named when the draft written with one failed a check, before and after a reload, and can be left out of the next", async () => {
    const stopped = { ...skills, used: [], stopped: [{ skillId: "bs_1", name: "Investor intro" }] };
    const plain = { subject: "Acme", body: "Hi Jo, could I send you our deck?", privacyLine: null, to: "jo@example.com", profile: null, warm: null, drafted: false, skills: stopped };
    vi.stubGlobal("fetch", async (_path: string, init: RequestInit = {}) => {
      sent.push({ to: "intro", body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify(plain), { status: 200 });
    });
    const said = () => {
      expect(host.textContent).toContain(INTRO_WORDS.skillStopped("Investor intro"));
      expect(host.textContent).not.toContain(INTRO_WORDS.outline);
      expect(host.textContent).toContain("Tried:Investor intro");
      expect(host.textContent).not.toContain("Used:");
    };
    await show(JO);
    await press(INTRO_WORDS.draft);
    said();
    await press("Not for this");
    await press(INTRO_WORDS.redraft);
    expect(sent.at(-1)!.body).toMatchObject({ notSkills: ["bs_1"] });

    await open({ ...JO, keep: true, draft: { ...kept(plain.body), offered: { subject: plain.subject, body: plain.body }, drafted: false, skills: stopped } });
    said();
  });

  it("send no list when nobody said so", async () => {
    await show(JO);
    await press(INTRO_WORDS.draft);
    expect(sent.at(-1)!.body).not.toHaveProperty("notSkills");
  });
});
