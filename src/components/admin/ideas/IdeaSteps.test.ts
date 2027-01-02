import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import * as words from "@/lib/ideas/signalWords";
import { ideaProgress, loadIdeaProgress } from "@/lib/ideas/steps";
import { AFTER, BISCUITS, buys, joins, MADE, seedIdea, seedShop, SHOP, THIMBLE } from "@/lib/ideas/testing/thimble";
import { ideaDay } from "@/lib/ideas/words";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { IdeaSteps, IdeaStepsCard } from "./IdeaSteps";

let db: FakeFirestore;
const textOf = (el: ReactElement) => renderToStaticMarkup(el).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");
const card = async (offer: object = BISCUITS) => textOf(createElement(IdeaStepsCard, { progress: (await loadIdeaProgress(THIMBLE, seedIdea(db, "dog-biscuits", { idea: { status: "testing", offer } }), { db }))!, below: "12 referrals." }));

beforeEach(() => {
  for (const key of ["LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED", "IDEA_SIGNALS_ENABLED"]) vi.stubEnv(key, "true");
  db = new FakeFirestore();
  seedShop(db);
});
afterEach(() => vi.unstubAllEnvs());

describe("how far people have got, on the page", () => {
  it("shows the waitlist, each step and the yes", async () => {
    for (const n of ["ash", "bea", "cal", "dev"]) joins(db, n);
    buys(db, "ash", 2);
    buys(db, "fay", 1);
    const text = await card();
    expect(text).toContain("Waitlisted 4");
    expect(text).toContain("Ordered 1 25% of waitlisted");
    expect(text).toContain("Biscuits ordered, from Thimble shop");
    expect(text).toContain("Ordered again 1 100% of ordered");
    expect(text).toContain("Biscuits ordered twice or more, from Thimble shop");
    expect(text).toContain("A yes is 30 people order a box");
    expect(text).toContain("Ordered: 2 so far: 1 from your waitlist and 1 who found you another way.");
    expect(text).toContain("when you made this idea. 12 referrals.");
    expect(text).not.toContain("Invited");
  });
  it("counts everyone where people join by phone, as nobody can be told apart", async () => {
    for (const n of ["ash", "bea", "cal"]) joins(db, n, { email: null });
    for (const n of ["ash", "bea", "cal"]) buys(db, n, 1);
    const text = await card();
    expect(text).toContain("Ordered 3 Biscuits ordered, from Thimble shop. Some people gave no email address, so we can't tell who is from your waitlist.");
    expect(text).not.toContain("found you another way");
    expect(text).not.toContain("0% of waitlisted Biscuits ordered, from");
  });
  it("says what the count may be missing", async () => {
    buys(db, "ash", 1);
    db.seed("connection_diagnostics", SHOP, { tenantId: THIMBLE.tenantId, connectionId: SHOP, observedEvents: { "biscuits.ordered": { firstAt: AFTER, lastAt: AFTER, count: 1 } } });
    expect(await card()).toContain(words.firstToldLine({ name: "Biscuits ordered", source: "Thimble shop" }, ideaDay(AFTER)));
  });
  it("never leaves a shop that already sells looking at a bare nought", async () => {
    joins(db, "ash");
    for (const n of ["bea", "cal", "dev"]) buys(db, n, n === "dev" ? 2 : 1);
    const text = await card({ ...BISCUITS, yes: null });
    expect(text).toContain("Ordered 0 0% of waitlisted 0% of waitlisted Biscuits ordered, from Thimble shop. 3 more found you another way.");
    expect(text).toContain("Biscuits ordered twice or more, from Thimble shop. 1 more found you another way.");
  });
  it("never says a yes is reached at a step nobody picked", async () => {
    for (let i = 0; i < 30; i++) buys(db, `p${i}`, 1);
    expect(await card()).toContain("You have your yes.");
    const { step: _picked, ...yes } = BISCUITS.yes;
    const text = await card({ ...BISCUITS, yes });
    expect(text).toContain(`Ordered: 30 so far, all of them people who found you another way. ${words.YES_NOT_PICKED}`);
    expect(text).not.toContain("You have your yes.");
    // With one step there is nothing to pick.
    expect(await card({ ...BISCUITS, yes, then: BISCUITS.then.slice(0, 1) })).toContain("You have your yes.");
  });
  it("says a step isn't counted, and never shows a nought for it", async () => {
    joins(db, "ash");
    const text = await card();
    expect(text).toContain("Ordered Not counted Thimble shop hasn't sent “Biscuits ordered” yet.");
    expect(text).toContain("Ordered: not counted");
    expect(await card({ ...BISCUITS, then: [{ id: "st_aaaaaaaa", label: "Ordered" }] })).toContain(words.PROGRESS_WORDS.notPicked);
  });
  it("shows the tiles instead when it can't be worked out at all", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const campaign = seedIdea(db);
    const broken = { ...THIMBLE, tenantId: "" };
    const tiles = createElement("p", null, "the tiles");
    expect(textOf(await IdeaSteps({ ctx: broken, campaign, joined: { signups: [], truncated: false }, below: "", otherwise: tiles }))).toBe(` the tiles  ${words.PROGRESS_WORDS.stepsUnread} `.replace(/\s+/g, " "));
    const plain = seedIdea(db, "older", { idea: { status: "testing" } });
    expect(await IdeaSteps({ ctx: THIMBLE, campaign: plain, joined: { signups: [], truncated: false }, below: "", otherwise: tiles })).toBe(tiles);
    vi.restoreAllMocks();
  });
});

it("says how a yes is going, whoever they are", () => {
  const so = (people: number, fromList: number | null, listOnly = false, listWhy: "too_many" | "no_email" | null = null, picked = true) => words.yesSoFar({ wanted: 30, people, fromList, listOnly, listWhy, picked });
  expect([so(25, 19), so(19, 19), so(6, 0), so(31, 20), so(0, 0), so(12, 12, true), so(40, null, false, "too_many"), so(3, null, false, "no_email"), so(0, 0, true), so(40, 40, true, null, false), so(0, 0, false, null, false)]).toEqual([
    "25 so far: 19 from your waitlist and 6 who found you another way.",
    "19 so far, all from your waitlist.",
    "6 so far, all of them people who found you another way.",
    "31 so far: 20 from your waitlist and 11 who found you another way. You have your yes.",
    "Nobody yet.",
    "12 so far, all people you invited.",
    "40 so far. You have your yes. More than 10,000 people have joined, so we can't tell who is from your waitlist.",
    "3 so far. Some people gave no email address, so we can't tell who is from your waitlist.",
    "Nobody you invited yet.",
    `40 so far, all people you invited. ${words.YES_NOT_PICKED}`,
    `Nobody yet. ${words.YES_NOT_PICKED}`,
  ]);
});

it("keeps to the house writing rules, every line", () => {
  const a = { name: "Biscuits ordered", source: "Thimble shop" };
  const lines = [
    ...Object.values(words.ANSWERS_WORDS),
    ...Object.values(words.PROGRESS_WORDS),
    ...Object.values(words.STEP_WORDS).map((w) => (typeof w === "function" ? w("biscuits.ordered") : w)),
    ...Object.values(words.WHY_LINES).map((w) => w(a)),
    ...Object.values(words.LIST_UNKNOWN),
    words.firstToldLine(a, "20 March"),
    words.othersLine(40),
    words.STOPPED_LINE,
    words.alsoCountsLine(["Treats", "Chews"], a.name),
    words.alsoCountsLine(["Treats"], a.name),
    words.noEventsLine(a.source),
    words.countedLine(a, 2),
    words.referralsLine(1, "3h ago"),
    words.pickedPriceLine({ price: "£12", picked: 25, gavePrice: 52, changed: true }),
    words.earlierTimesLine("Ordered again"),
    words.OWN_WORDS_WHERE,
    words.YES_NOT_PICKED,
    words.ELSEWHERE_UNREAD,
    ...Object.values(words.COUNT_WORDS).filter((w) => typeof w === "string"),
    words.countLine({ what: "Saturday market", n: 1400, of: "boxes", on: "2027-02-13" }),
  ];
  for (const line of lines) {
    expect(dashesIn(line), line).toEqual([]);
    expect(aiTellsIn(line), line).toEqual([]);
  }
});

it("counts once a minute for the same list, and afresh when somebody joins or it couldn't be read", async () => {
  const campaign = seedIdea(db);
  const ask = (joined: number, at: number, from = db) => ideaProgress(THIMBLE, campaign, { db: from, joined: { signups: Array.from({ length: joined }, (_, i) => ({ email: `p${i}@example.com` })), truncated: false } }, at);
  const start = Date.parse(AFTER);
  buys(db, "ash", 1);
  expect((await ask(1, start))!.steps[0]!.people).toBe(1);
  buys(db, "bea", 1);
  expect((await ask(1, start + 59_000))!.steps[0]!.people).toBe(1);
  expect((await ask(1, start + 60_000))!.steps[0]!.people).toBe(2);
  buys(db, "cal", 1);
  expect((await ask(2, start + 61_000))!.steps[0]!.people).toBe(3);
  expect(MADE < AFTER).toBe(true);
});
