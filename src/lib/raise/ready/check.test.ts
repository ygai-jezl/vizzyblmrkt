import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SendCheckCard } from "@/components/admin/raise-deck/SendCheckCard";
import { RoomSendPanel } from "@/components/admin/raise-room/RoomSendPanel";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { copyRaiseDoc, createRaiseDoc, deleteRaiseDoc } from "@/lib/raise/docs/store";
import type { Slide } from "@/lib/raise/docs/types";
import { CHECK_WORDS } from "@/lib/raise/docs/words";
import { boardWorld, type BoardWorld } from "@/lib/raise/pipeline/testing/world";
import { roomAdminChange } from "@/lib/raise/room/api";
import { isSendCheckEnabled } from "@/lib/raise/room/flags";
import { roomLinkRequest, roomSendContext } from "@/lib/raise/room/sendApi";
import { investorSlides, lenderSlides } from "@/lib/raise/room/story/testing/deck";
import { roomView } from "@/lib/raise/room/types";
import { roomAgentRead, type RoomForVizzy } from "@/lib/raise/room/vizzy";
import { faqDocId, type FaqQuestion } from "@/lib/raise/said/faq";
import { reasonsOn } from "@/lib/raise/said/testing/env";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { deckCheck, questionsCheck, roomCheck, SEND_CHECK_SHOWN, type DeckCheck, type SendCheck } from "./check";
import { SEND_CHECK_WORDS as W, sendCheckLine, sendCheckRows } from "./checkWords";
import { readRoomPath } from "./read";

/** Before you send (RAISE_SEND_CHECK_ENABLED): what is left to look at, in made-up brands. */

const NOW = new Date("2026-12-27T10:00:00.000Z");
const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const ON = ["RAISE_ROOM_ENABLED", "RAISE_ROOM_LINKS_ENABLED", "RAISE_ROOM_PATH_ENABLED", "RAISE_SEND_CHECK_ENABLED", "RAISE_ROOM_VIZZY_ENABLED", "VIZZY_RAISE_ENABLED"];
const yes = async () => true;
const loadTenant = async (id: string) => ({ id, tenantName: "Fernhill" }) as unknown as Tenant;

let db: FakeFirestore;
let w: BoardWorld;
let jo: string;

beforeEach(async () => {
  reasonsOn(ON);
  db = new FakeFirestore();
  w = await boardWorld(db, { ctx: ACME });
  jo = await w.add({ email: "jo@example.com", first: "Jo", stage: "contacted" });
});
afterEach(() => vi.unstubAllEnvs());

const newDeck = async (title: string, slides: Slide[], o: { audience?: "investor" | "lender"; ctx?: TenantContext; at?: Date } = {}) => {
  const lender = o.audience === "lender";
  const r = await createRaiseDoc(o.ctx ?? ACME, { audience: o.audience ?? "investor", stage: lender ? "loan" : "seed", title, slides, note: "First draft", by: "vizzy", sources: [], outline: lender ? "lender_loan" : "investor_seed" }, { db, now: () => o.at ?? NOW });
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
const link = async (op: "make" | "off" = "make") => expect((await roomLinkRequest(ACME, { op, personId: jo }, { db, now: () => NOW, granted: yes, origin: "https://app.example.test", loadTenant })).status).toBe(200);
const faq = (questions: Partial<FaqQuestion>[]) =>
  db.seed("raise_docs", faqDocId("ten_acme"), { tenantId: "ten_acme", kind: "faq", updatedAt: NOW.toISOString(), questions: questions.map((q, i) => ({ id: `fq_question${i}`.slice(0, 11), q: "How do you win customers?", count: 1, at: NOW.toISOString(), ...q })) });
const check = async (): Promise<SendCheck> => {
  const r = await readRoomPath(ACME, { db });
  if (r?.state !== "check") throw new Error(`no check: ${r?.state}`);
  return r.check;
};
const send = () => roomSendContext(ACME, jo, { db, now: () => NOW, granted: yes, origin: "https://app.example.test", loadTenant });
const needing = (slides: Slide[], needs: string[]) => slides.map((s, i) => (i === 1 ? { ...s, needs: needs.map((text, n) => ({ id: `nd_need000${n}`, text })) } : s));

describe("the switch", () => {
  it("takes over from Get your room ready once a private link exists, and gives it back when every link is off", async () => {
    expect((await readRoomPath(ACME, { db }))?.state).toBe("path");
    await link();
    expect((await readRoomPath(ACME, { db }))?.state).toBe("check");
    await link("off");
    expect((await readRoomPath(ACME, { db }))?.state).toBe("path");
  });

  it("off, or without the card it takes over, nothing is said anywhere", async () => {
    await link();
    for (const k of ["RAISE_SEND_CHECK_ENABLED", "RAISE_ROOM_PATH_ENABLED"]) {
      vi.stubEnv(k, "false");
      expect(isSendCheckEnabled(), k).toBe(false);
      expect(await readRoomPath(ACME, { db }), k).toBeNull();
      expect((await send())!.check, k).toBeNull();
      vi.stubEnv(k, "true");
    }
  });
});

describe("the deck", () => {
  const of = (slides: Slide[], more: { audience?: "investor" | "lender"; language?: string } = {}) => deckCheck({ id: "rd_one", title: "Fernhill seed", version: 6, audience: "investor", slides, ...more }) as Extract<DeckCheck, { state: "read" }>;

  it("says what it still needs first, then the slides it is missing, then the rest, a few at a time", () => {
    const slides = needing(investorSlides(), ["your churn"]).filter((s) => s.section !== "ask");
    const c = of(slides);
    expect(c.lines[0]).toEqual({ slide: 2, text: "Needs: your churn" });
    expect(c.lines.slice(1).map((l) => l.text)).toContain(CHECK_WORDS.missing_ask);
    expect(c.lines).toHaveLength(SEND_CHECK_SHOWN);
    expect(c.count).toBeGreaterThan(SEND_CHECK_SHOWN);
    expect(sendCheckRows({ kit: "investor", deck: c, room: { ready: 0, counted: 0, waiting: [] }, questions: null })[0]!.lines.at(-1)!.text).toBe(W.more(c.count - SEND_CHECK_SHOWN));
    // As many as the deck's own page counts, each Need among them.
    expect(of(needing(investorSlides(), ["one", "two"])).count).toBe(of(investorSlides()).count + 2);
  });

  it("never reads as fine when some checks didn't run on its language", () => {
    const c = of(investorSlides(), { language: "fr" });
    expect(c.partly).toBe(true);
    const [row] = sendCheckRows({ kit: "investor", deck: { ...c, count: 0, lines: [] }, room: { ready: 0, counted: 0, waiting: [] }, questions: null });
    expect(row).toMatchObject({ look: true, count: W.deck.clearSoFar, note: W.deck.partly });
    expect(sendCheckLine({ deck: { ...c, count: 0, lines: [] }, questions: null })).toBe("Some checks didn't run on your newest deck, Fernhill seed, version 6.");
    expect(of(investorSlides()).partly).toBe(false);
  });

  it("is the newest for this kind of raise that isn't a fund's copy, read as it is now", async () => {
    await link();
    expect((await check()).deck).toEqual({ state: "none", copies: false });
    // Nothing to open, and no link back to the page it is on.
    expect(sendCheckRows(await check())[0]).toMatchObject({ count: W.deck.none.investor, note: null, href: null, action: null });
    await newDeck("Older", investorSlides(), { at: new Date("2026-12-01T10:00:00.000Z") });
    const newest = await newDeck("Fernhill seed", needing(investorSlides(), ["your churn"]), { at: new Date("2026-12-20T10:00:00.000Z") });
    await newDeck("Loan pack", lenderSlides(), { audience: "lender" });
    await copyRaiseDoc(ACME, newest.id, { by: "usr_admin", fund: "Meadow Seed Fund", look: "clean" }, { db, now: () => NOW });
    await newDeck("Someone else's", investorSlides(), { ctx: { ...ACME, tenantId: "ten_other" } });
    expect((await check()).deck).toMatchObject({ state: "read", id: newest.id, title: "Fernhill seed", version: 1, lines: [{ slide: 2, text: "Needs: your churn" }, expect.anything(), expect.anything()] });
  });

  it("says when only a fund's copy is left, which it doesn't read", async () => {
    await link();
    const d = await newDeck("Fernhill seed", investorSlides());
    await copyRaiseDoc(ACME, d.id, { by: "usr_admin", fund: "Meadow Seed Fund", look: "clean" }, { db, now: () => NOW });
    await deleteRaiseDoc(ACME, d.id, { db });
    const c = await check();
    expect(c.deck).toEqual({ state: "none", copies: true });
    expect(sendCheckRows(c)[0]!.note).toBe(W.deck.onlyCopies);
    expect(JSON.stringify(sendCheckRows(c))).not.toContain("Meadow");
  });

  it("that can't be read says so, and the other parts are still read", async () => {
    await link();
    const d = await newDeck("Fernhill seed", investorSlides());
    const r = await readRoomPath(ACME, { db, decks: null });
    expect(r).toMatchObject({ state: "check", check: { deck: { state: "unread" }, room: { ready: 0 }, questions: { state: "read" } } });
    db.seed("raise_docs", d.id, { ...(db.raw("raise_docs", d.id) as object), current: "broken" });
    expect((await check()).deck).toEqual({ state: "unread" });
    expect(sendCheckRows(await check())[0]).toMatchObject({ count: W.unread, look: true, href: null });
    expect((await send())!.check).toBe(W.send.deckUnread);
  });
});

describe("the room", () => {
  it("counts as an investor's page does: Not needed never, and a file in the trash isn't ready", () => {
    const base = roomView(null).items;
    const items = base.slice(0, 4).map((i, n) => ({ ...i, status: n === 0 ? ("not_needed" as const) : n === 3 ? ("missing" as const) : ("ready" as const), ...(n === 2 ? { file: { name: "Accounts", mimeType: "application/pdf", editedAt: null, check: { state: "trashed" as const, at: NOW.toISOString(), anyone: "people" as const } } } : {}) }));
    const c = roomCheck({ items });
    expect(c).toEqual({ ready: 1, counted: 3, waiting: [items[2]!.name, items[3]!.name] });
  });

  it("names the first few that aren't ready, and matches what Send the room says", async () => {
    await link();
    const items = roomView(null).items;
    for (const i of items.slice(0, 5)) expect((await roomAdminChange(ACME, { op: "item", id: i.id, status: "ready", link: "https://drive.example.test/one" }, { db, now: () => NOW, granted: yes, log: () => {} })).status).toBe(200);
    const c = await check();
    const s = (await send())!;
    expect([c.room.ready, c.room.counted, c.room.waiting]).toEqual([s.ready, s.counted, s.gaps]);
    const row = sendCheckRows(c).find((r) => r.key === "room")!;
    expect(row.count).toBe(`5 of ${items.length} ready`);
    expect(row.lines[0]!.text).toBe(`Not ready: ${items.slice(5, 8).map((i) => i.name).join(", ")} and ${items.length - 8} more.`);
  });
});

describe("the questions", () => {
  it("are the ones nobody on the team has answered, most asked first; a draft of Vizzy's isn't an answer yet", async () => {
    await link();
    faq([
      { q: "Who else does this?", count: 1 },
      { q: "How do you win customers?", count: 3, answer: "Word of mouth.", answerBy: "vizzy" },
      { q: "What is your churn?", count: 5, answer: "2% a month.", answerBy: "usr_admin" },
      { q: "What was last year's revenue?", count: 2, answer: "We made [Add: revenue for 2025].", answerBy: "usr_admin" },
    ]);
    const c = await check();
    expect(c.questions).toEqual({ state: "read", kept: 4, count: 3, lines: [{ question: "How do you win customers?", asked: 3 }, { question: "What was last year's revenue?", asked: 2 }, { question: "Who else does this?", asked: 1 }] });
    expect(sendCheckRows(c).find((r) => r.key === "questions")!.lines.map((l) => l.text)).toEqual(['"How do you win customers?" Asked 3 times.', '"What was last year\'s revenue?" Asked 2 times.', '"Who else does this?" Asked once.']);
    expect((await send())!.check).toBe("3 questions in your FAQ still need your answer.");
  });

  it("say when there are none, when all are answered, when they can't be read, and nothing on a copy without the FAQ", async () => {
    await link();
    const row = async () => sendCheckRows(await check()).find((r) => r.key === "questions");
    expect(await row()).toMatchObject({ count: W.questions.none, look: false });
    faq([{ answer: "Word of mouth.", answerBy: "usr_admin" }]);
    expect(await row()).toMatchObject({ count: W.questions.clear, look: false });
    db.seed("raise_docs", faqDocId("ten_acme"), { tenantId: "ten_acme", kind: "faq", questions: "broken", updatedAt: NOW.toISOString() });
    expect(await row()).toMatchObject({ count: W.unread, look: true });
    expect((await send())!.check).toBe(W.send.questionsUnread);
    expect(questionsCheck(null)).toEqual({ state: "unread" });
    vi.stubEnv("RAISE_REASONS_ENABLED", "false");
    expect(await row()).toBeUndefined();
  });
});

describe("where it shows", () => {
  const at: SendCheck = {
    kit: "investor",
    deck: { state: "read", id: "rd_one", title: "Fernhill seed", version: 6, count: 3, lines: [{ slide: 4, text: "Needs: your churn" }, { slide: null, text: CHECK_WORDS.missing_why_now }, { slide: 6, text: CHECK_WORDS.number_no_source("3,000") }], partly: false },
    room: { ready: 9, counted: 14, waiting: ["Cap table", "Forecast or model"] },
    questions: { state: "read", kept: 2, count: 1, lines: [{ question: "Who else does this?", asked: 1 }] },
  };

  it("the card names the deck, and each thing opens where it is", () => {
    const h = renderToStaticMarkup(createElement(SendCheckCard, { check: at }));
    for (const t of ["Fernhill seed, version 6", "3 to look at", "Slide 4: Needs: your churn", "9 of 14 ready", "Not ready: Cap table, Forecast or model."]) expect(h).toContain(t);
    for (const href of ["/admin/raise/rd_one", "/admin/raise/rd_one?slide=4", "/admin/raise/rd_one?slide=6", "/admin/raise?tab=room", "/admin/raise#faq-h"]) expect(h).toContain(`href="${href}"`);
    expect(h).not.toMatch(/\d+ out of 100|score/i);
  });

  it("Send the room says it in one line, and nothing when nothing is left", async () => {
    expect(sendCheckLine(at)).toBe("Your newest deck, Fernhill seed, version 6, has 3 things to look at. 1 question in your FAQ still needs your answer.");
    expect(sendCheckLine({ deck: { state: "none", copies: false }, questions: { state: "read", kept: 1, count: 0, lines: [] } })).toBeNull();
    faq([{}]);
    // Nothing to send without their link, and before the first one Raise kit has no such card.
    const none = (await send())!;
    expect(none.link).toBeNull();
    expect(renderToStaticMarkup(createElement(RoomSendPanel, { initial: none }))).not.toContain(W.send.see);
    await link();
    const initial = (await send())!;
    const h = renderToStaticMarkup(createElement(RoomSendPanel, { initial }));
    expect(h).toContain("1 question in your FAQ still needs your answer.");
    expect(h).toContain(W.send.see);
    expect(renderToStaticMarkup(createElement(RoomSendPanel, { initial: { ...initial, check: null } }))).not.toContain(W.send.see);
  });

  it("Vizzy reads the same parts with no link, and only those it may read", async () => {
    const vizzy = async () => (await roomAgentRead(ACME, { db, now: () => NOW, granted: yes, loadTenant })).body as RoomForVizzy;
    expect((await vizzy()).check).toBeNull();
    await link();
    await newDeck("Fernhill seed", needing(investorSlides(), ["your churn"]));
    faq([{}]);
    const { check: read, path } = await vizzy();
    expect(path).toBeNull();
    expect(read!.parts.map((p) => p.part)).toEqual(["Deck", "Data room", "Questions"]);
    expect(read!.parts[0]).toMatchObject({ reads: "Fernhill seed, version 1", lines: expect.arrayContaining(["Slide 2: Needs: your churn"]) });
    expect(JSON.stringify(read)).not.toMatch(/\/admin|https?:|rd_/);
    vi.stubEnv("VIZZY_RAISE_ENABLED", "false");
    expect((await vizzy()).check!.parts.map((p) => p.part)).toEqual(["Data room"]);
    vi.stubEnv("RAISE_SEND_CHECK_ENABLED", "false");
    expect(await vizzy()).not.toHaveProperty("check");
  });

  it("keeps to house style, and speaks of a pack on a loan or a grant", () => {
    const said = (["investor", "funding"] as const).flatMap((kit) =>
      ([at, { ...at, deck: { state: "none", copies: true }, questions: { state: "read", kept: 0, count: 0, lines: [] } }, { ...at, deck: { state: "unread" }, questions: { state: "unread" } }] as SendCheck[]).flatMap((c) => [
        sendCheckLine(c) ?? "",
        ...sendCheckRows({ ...c, kit }).flatMap((r) => [r.label, r.detail ?? "", r.count, r.note ?? "", r.action ?? "", ...r.lines.map((l) => l.text)]),
      ]),
    );
    expect(sendCheckRows({ ...at, kit: "funding", deck: { state: "none", copies: false } })[0]!.count).toBe("You have no lender pack.");
    for (const t of [...said, W.title, W.line, W.more(2), W.deck.partly, W.deck.clearSoFar, W.send.deckPartly("Fernhill seed", 6), W.send.see]) {
      expect(dashesIn(t), t).toEqual([]);
      expect(aiTellsIn(t), t).toEqual([]);
    }
  });
});
