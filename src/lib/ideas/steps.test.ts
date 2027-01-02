import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Campaign } from "@/lib/types/campaign";
import { loadIdeaProgress, type IdeaProgress } from "./steps";
import { earlierTimesLine, ELSEWHERE_UNREAD, firstToldLine, PROGRESS_WORDS, STOPPED_LINE } from "./signalWords";
import { stepShare, whyLine } from "./stepShare";
import { AFTER, BEFORE, BISCUITS, buys, joins, MADE, ORDERED, seedIdea, seedShop, SHOP, THIMBLE } from "./testing/thimble";
import { ideaDay } from "./words";

/** The bakery's own record, as far as counting reads it. */
const TENANT = { tenantName: "Thimble Dog Bakery", rootDomain: "thimble.test", region: "us", status: "active", allowedOrigins: [], ownerId: "usr_wren", createdAt: BEFORE, updatedAt: BEFORE };

// The steps of a made-up dog bakery's idea, counted by hand beside what the code says.
let db: FakeFirestore;
let idea: Campaign;
const load = async (c: Campaign = idea, from = db) => (await loadIdeaProgress(THIMBLE, c, { db: from }))!;
const numbers = (p: IdeaProgress) => p.steps.map((s) => [s.label, s.people, s.fromList, s.why]);
const withOffer = (over: Record<string, unknown>) => seedIdea(db, "dog-biscuits", { idea: { status: "testing", offer: { ...BISCUITS, ...over } } });

beforeEach(() => {
  for (const key of ["LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED", "IDEA_SIGNALS_ENABLED", "LIFECYCLE_ENABLED"]) vi.stubEnv(key, "true");
  db = new FakeFirestore();
  seedShop(db);
  idea = seedIdea(db);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("how far people have got", () => {
  it("counts the people on the waitlist at each step, and the yes counts everyone", async () => {
    // 5 joined, 4 confirmed. 3 of them ordered, one twice. 2 more ordered and never joined, one of them twice.
    for (const name of ["ash", "bea", "cal", "dev"]) joins(db, name);
    joins(db, "eli", { verified: false, status: "unverified" });
    buys(db, "ash", 1);
    buys(db, "bea", 3);
    buys(db, "eli", 1);
    buys(db, "fay", 1);
    buys(db, "gus", 2);
    buys(db, "dev", 0);
    const p = await load();
    expect(p.funnel).toMatchObject({ waitlisted: 5, verified: 4 });
    expect(numbers(p)).toEqual([["Ordered", 5, 3, null], ["Ordered again", 2, 1, null]]);
    expect(p.yes).toMatchObject({ wanted: 30, words: "people order a box", step: { label: "Ordered", people: 5, fromList: 3, isYes: true } });
    expect(p.steps[0]!.action).toEqual({ name: "Biscuits ordered", source: "Thimble shop" });
    expect(p.since).toBe(MADE);
    // 3 of the 5 who joined, and 1 of those 3.
    expect(p.steps.map((s) => stepShare(s, p))).toEqual(["60% of waitlisted", "33% of ordered"]);
  });

  it("counts one address once, however many accounts it has, and adds up what they did", async () => {
    joins(db, "ash", { email: "Ash@Example.com " });
    buys(db, "ash", 1);
    buys(db, "ash-phone", 1, { emailNormalized: "ash@example.com" });
    expect(numbers(await load())).toEqual([["Ordered", 1, 1, null], ["Ordered again", 1, 1, null]]);
    db.seed("signups", "sig_dog-biscuits_ash", { tenantId: "ten_gone" });
    buys(db, "counter-0", 1, { emailNormalized: null });
    // With nobody on the list, nobody is from it.
    expect(numbers(await load())[0]).toEqual(["Ordered", 2, 0, null]);
    joins(db, "ash", { email: "Ash@Example.com " });
    db.seed("product_users", "pu_counter-0", { tenantId: "ten_gone" });
    // No address at all: each account is its own person, and either may be somebody on the list.
    buys(db, "counter-1", 1, { emailNormalized: null });
    buys(db, "counter-2", 1, { emailNormalized: null });
    const p = await load();
    expect(numbers(p)).toEqual([["Ordered", 3, null, null], ["Ordered again", 1, 1, null]]);
    expect(p.steps.map((s) => s.listWhy)).toEqual(["no_email", null]);
  });

  it("can't say who is from the list once somebody joined by phone alone", async () => {
    joins(db, "ash");
    joins(db, "bea", { email: null });
    for (const name of ["ash", "bea"]) buys(db, name, 1);
    const p = await load();
    expect(numbers(p)).toEqual([["Ordered", 2, null, null], ["Ordered again", 0, 0, null]]);
    expect(p.steps[0]!.listWhy).toBe("no_email");
    expect(stepShare(p.steps[0]!, p)).toBeNull();
  });

  it("counts what somebody did on an account that has been quiet since before the idea", async () => {
    const quiet = (count: number) => ({ lastSeenAt: BEFORE, milestones: { "biscuits.ordered": { firstAt: BEFORE, lastAt: BEFORE, count } } });
    // Once on each: that's twice, and the last is since.
    buys(db, "ash", 1);
    buys(db, "ash-old", 1, { emailNormalized: "ash@example.com", ...quiet(1) });
    // Quiet on both: not since the idea was made.
    buys(db, "old", 3, quiet(3));
    // Staff there are staff here.
    buys(db, "staff", 5);
    buys(db, "staff-old", 1, { emailNormalized: "staff@example.com", ...quiet(1), excluded: { reason: "staff", at: BEFORE } });
    // The same address in another shop is somebody else's business.
    buys(db, "bea", 1);
    buys(db, "bea-elsewhere", 1, { emailNormalized: "bea@example.com", connectionId: "pcn_another", ...quiet(4) });
    expect(numbers(await load())).toEqual([["Ordered", 2, 0, null], ["Ordered again", 1, 0, null]]);
  });

  it("says so when twice or more counts a time from before the idea", async () => {
    buys(db, "ash", 2);
    expect((await load()).notes).toEqual([]);
    buys(db, "bea", 2, { milestones: { "biscuits.ordered": { firstAt: BEFORE, lastAt: AFTER, count: 2 } } });
    const p = await load();
    expect(numbers(p)).toEqual([["Ordered", 2, 0, null], ["Ordered again", 2, 0, null]]);
    expect(p.notes).toEqual([earlierTimesLine("Ordered again")]);
  });

  it("says what may be missing: an action first sent after the idea was made, and a time the brand was stopped", async () => {
    const TOLD = "2027-02-10T09:00:00.000Z";
    const told = (firstAt: string) => db.seed("connection_diagnostics", SHOP, { tenantId: THIMBLE.tenantId, connectionId: SHOP, observedEvents: { "biscuits.ordered": { firstAt, lastAt: AFTER, count: 1 } } });
    buys(db, "ash", 1);
    told(BEFORE);
    expect((await load()).notes).toEqual([]);
    told(TOLD);
    expect((await load()).notes).toEqual([firstToldLine({ name: "Biscuits ordered", source: "Thimble shop" }, ideaDay(TOLD))]);
    // It has told us of an older order since, so it is sending those too.
    buys(db, "old", 1, { milestones: { "biscuits.ordered": { firstAt: BEFORE, lastAt: BEFORE, count: 1 } } });
    expect((await load()).notes).toEqual([]);
    db.seed("product_users", "pu_old", { tenantId: "ten_gone" });
    // A shop connected later can't have told us before that.
    told(BEFORE);
    seedShop(db, { createdAt: TOLD });
    db.seed("tenants", THIMBLE.tenantId, { ...TENANT, stops: [{ from: BEFORE, to: "2027-01-20T12:00:00.000Z" }] });
    expect((await load()).notes).toEqual([firstToldLine({ name: "Biscuits ordered", source: "Thimble shop" }, ideaDay(TOLD))]);
    seedShop(db);
    db.seed("tenants", THIMBLE.tenantId, { ...TENANT, stops: [{ from: BEFORE, to: AFTER }] });
    expect((await load()).notes).toEqual([STOPPED_LINE]);
  });

  it("counts from the day the idea was made", async () => {
    const done = (firstAt: string, lastAt: string, count: number) => ({ milestones: { "biscuits.ordered": { firstAt, lastAt, count } } });
    // Ordered before the idea, and only looked around since.
    buys(db, "old", 4, done(BEFORE, BEFORE, 4));
    // Ordered before it, and again since: that's twice, and the last is since.
    buys(db, "back", 2, done(BEFORE, AFTER, 2));
    expect(numbers(await load())).toEqual([["Ordered", 1, 0, null], ["Ordered again", 1, 0, null]]);
  });

  it("leaves out staff on every account they have, anyone deleted, other shops and other brands", async () => {
    for (const name of ["ash", "staff", "gone"]) joins(db, name);
    joins(db, "left", { status: "deleted" });
    buys(db, "ash", 1);
    buys(db, "staff", 5, { excluded: { reason: "staff", at: AFTER } });
    buys(db, "staff-home", 2, { emailNormalized: "staff@example.com" });
    buys(db, "gone", 2, { status: "deleted", emailNormalized: null });
    buys(db, "left", 1);
    buys(db, "elsewhere", 1, { connectionId: "pcn_another" });
    buys(db, "stranger", 1, { tenantId: "ten_other" });
    buys(db, "groomed", 1, {}, "groom.booked");
    // ash, and the one who left the list and still ordered.
    expect(numbers(await load())).toEqual([["Ordered", 2, 1, null], ["Ordered again", 0, 0, null]]);
  });

  it("can have another step as its yes, and goes back to the first when that one is gone", async () => {
    buys(db, "ash", 1);
    buys(db, "bea", 2);
    expect((await load(withOffer({ yes: { ...BISCUITS.yes, step: "st_bbbbbbbb" } }))).yes).toMatchObject({ step: { label: "Ordered again", people: 1 } });
    expect((await load(withOffer({ yes: { ...BISCUITS.yes, step: "st_zzzzzzzz" } }))).yes).toMatchObject({ step: { label: "Ordered", people: 2 } });
    expect((await load(withOffer({ yes: null }))).yes).toBeNull();
  });

  it("names the brand's other open ideas that count the same thing, whoever made theirs first", async () => {
    buys(db, "ash", 1);
    const treats = seedIdea(db, "treats", { waitlistName: "Organic dog treats" });
    seedIdea(db, "parked", { waitlistName: "Cat biscuits", idea: { status: "parked", offer: BISCUITS } });
    seedIdea(db, "closed", { waitlistName: "Horse biscuits", archivedAt: AFTER });
    seedIdea(db, "grooming", { waitlistName: "Dog grooming", idea: { status: "testing", offer: { ...BISCUITS, then: [{ id: "st_cccccccc", label: "Booked", counts: { ...ORDERED, event: "groom.booked" } }] } } });
    expect((await load()).steps.map((s) => s.alsoIn)).toEqual([["Organic dog treats"], ["Organic dog treats"]]);
    expect((await load(treats)).steps[0]!.alsoIn).toEqual(["Vegan dog biscuits"]);
  });
});

describe("an app", () => {
  const app = { run: "app", yes: { count: 50, words: "people plan a second week" }, then: [{ id: "st_aaaaaaaa", label: "Signed up" }, { id: "st_bbbbbbbb", label: "Activated" }] };
  const invited = (name: string, over: Record<string, unknown>) => db.seed("invites", `inv_${name}`, { tenantId: THIMBLE.tenantId, campaignId: "dog-biscuits", invited: true, signedUp: false, activated: false, ...over });

  it("keeps the numbers it has: the people it invited who signed up and became active", async () => {
    joins(db, "ash");
    for (const name of ["ash", "bea"]) buys(db, name, 0);
    invited("ash", { signedUp: true, activated: true, productUserId: "pu_ash" });
    invited("bea", { signedUp: true, productUserId: "pu_bea" });
    invited("cal", {});
    const p = await load(withOffer(app));
    expect(p.funnel).toMatchObject({ invited: 3, signedUp: 2, activated: 1 });
    expect(numbers(p)).toEqual([["Signed up", 2, 2, null], ["Activated", 1, 1, null]]);
    expect(p.steps.every((s) => s.listOnly)).toBe(true);
    expect(p.steps.map((s) => stepShare(s, p))).toEqual(["67% of invited", "50% of signed up"]);
  });
  it("leaves out staff it invited, and anyone deleted since", async () => {
    buys(db, "ash", 0);
    buys(db, "staff", 0, { excluded: { reason: "staff", at: AFTER } });
    buys(db, "gone", 0, { status: "deleted", emailNormalized: null });
    invited("ash", { signedUp: true, productUserId: "pu_ash" });
    invited("staff", { signedUp: true, activated: true, productUserId: "pu_staff" });
    invited("gone", { signedUp: true, activated: true, productUserId: "pu_gone" });
    invited("erased", { signedUp: true, activated: true, productUserId: null });
    const p = await load(withOffer(app));
    expect(numbers(p)).toEqual([["Signed up", 1, 1, null], ["Activated", 0, 0, null]]);
    expect(p.yes!.step.people).toBe(1);
  });
  it("is a share of the people it shows, each once, without staff known by another account", async () => {
    // Ash joined twice and was invited twice. Staff are left out on the account they use at home.
    buys(db, "ash", 0);
    invited("ash", { signedUp: true, productUserId: "pu_ash" });
    invited("ash2", { signedUp: true, activated: true, productUserId: "pu_ash" });
    buys(db, "wren", 0);
    buys(db, "wren-home", 0, { emailNormalized: "wren@example.com", excluded: { reason: "staff", at: AFTER }, lastSeenAt: BEFORE });
    invited("wren", { signedUp: true, activated: true, productUserId: "pu_wren" });
    const p = await load(withOffer(app));
    expect(numbers(p)).toEqual([["Signed up", 1, 1, null], ["Activated", 1, 1, null]]);
    expect(p.steps.map((s) => stepShare(s, p))).toEqual(["33% of invited", "100% of signed up"]);
  });
  it("says it can't tell who finished onboarding in an app that never said what that is", async () => {
    const into = (over: Record<string, unknown>) => db.seed("invite_waves", "iwv_1", { tenantId: THIMBLE.tenantId, campaignId: "dog-biscuits", connectionId: SHOP, status: "sent", ...over });
    const said = async () => (await load(withOffer(app))).steps.map((s) => [s.people, s.why, whyLine(s)]);
    const cant = [null, "no_onboarding", "Your app hasn't told us what finishing onboarding is, so this can't be counted. Add its onboarding steps in Products."];
    into({ status: "draft" });
    // Nobody has been invited yet, so nobody it invited has done either.
    expect(await said()).toEqual([[0, null, null], [0, null, null]]);
    into({});
    invited("ash", {});
    const silent = [null, "no_signups", "Your app hasn't told us about anybody yet, so this can't be counted."];
    expect(await said()).toEqual([silent, silent]);
    buys(db, "ash", 0);
    expect(await said()).toEqual([[0, null, null], cant]);
    invited("ash", { signedUp: true, productUserId: "pu_ash" });
    expect(await said()).toEqual([[1, null, null], cant]);
    // It has told us that somebody finished, so none of these is a real nought.
    db.seed("connection_diagnostics", SHOP, { tenantId: THIMBLE.tenantId, connectionId: SHOP, observedEvents: { "onboarding.completed": { firstAt: BEFORE, lastAt: BEFORE, count: 1 } } });
    expect(await said()).toEqual([[1, null, null], [0, null, null]]);
    db.seed("connection_diagnostics", SHOP, { tenantId: "ten_gone" });
    expect((await said())[1]).toEqual(cant);
    // So has one with steps to finish.
    seedShop(db, { catalog: { events: [], traits: [], facts: [], onboardingSteps: [{ id: "first_walk", label: "Plan a walk" }] } });
    expect(await said()).toEqual([[1, null, null], [0, null, null]]);
    seedShop(db);
    invited("ash", { signedUp: true, activated: true, productUserId: "pu_ash" });
    expect(await said()).toEqual([[1, null, null], [1, null, null]]);
  });
  it("says when the app people were invited into isn't connected any more", async () => {
    buys(db, "ash", 0);
    invited("ash", { signedUp: true, activated: true, productUserId: "pu_ash" });
    db.seed("invite_waves", "iwv_1", { tenantId: THIMBLE.tenantId, campaignId: "dog-biscuits", connectionId: SHOP, status: "sent" });
    seedShop(db, {}, "pcn_another");
    expect(numbers(await load(withOffer(app))).map((n) => n[1])).toEqual([1, 1]);
    seedShop(db, { status: "revoked" });
    const p = await load(withOffer(app));
    expect(p.steps.map((s) => [s.people, whyLine(s)])).toEqual([[null, PROGRESS_WORDS.shopGone], [null, PROGRESS_WORDS.shopGone]]);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const broken of ["invite_waves", "product_connections"]) expect((await load(withOffer(app), failingFirestore(db, { collections: [broken] }))).steps.map((s) => s.why), broken).toEqual(["unread", "unread"]);
  });
  it("says it for those two words and for an app only", async () => {
    expect((await load(withOffer({ ...app, then: [{ id: "st_aaaaaaaa", label: "Planned a week" }] }))).steps[0]).toMatchObject({ people: null, why: "not_picked" });
    expect((await load(withOffer({ ...app, run: "shop" }))).steps[0]).toMatchObject({ people: null, why: "not_picked" });
  });
});

describe("a step that can't be counted says why, and is never nought", () => {
  const why = async (c: Campaign = idea, from = db) => (await load(c, from)).steps.map((s) => [s.people, s.fromList, s.why]);
  const both = (w: string) => [[null, null, w], [null, null, w]];

  it("with a shop that has never sent it, but a quiet one is nought", async () => {
    expect(await why()).toEqual(both("never_sent"));
    db.seed("connection_diagnostics", SHOP, { tenantId: THIMBLE.tenantId, connectionId: SHOP, observedEvents: { "biscuits.ordered": { firstAt: BEFORE, lastAt: BEFORE, count: 1 } } });
    expect(await why()).toEqual([[0, 0, null], [0, 0, null]]);
  });
  it("with a shop that is disconnected, gone or a test copy", async () => {
    buys(db, "ash", 1);
    seedShop(db, { status: "revoked" });
    expect(await why()).toEqual(both("gone"));
    seedShop(db, { environment: "staging" });
    expect(await why()).toEqual(both("test_copy"));
    expect(await why(withOffer({ then: [{ id: "st_aaaaaaaa", label: "Ordered", counts: { ...ORDERED, connectionId: "pcn_never" } }] }))).toEqual([[null, null, "gone"]]);
  });
  it("with more customers than we look through", async () => {
    for (let i = 0; i <= 10_000; i++) db.seed("product_users", `pu_${i}`, { tenantId: THIMBLE.tenantId, connectionId: SHOP, status: "active", lastSeenAt: AFTER, milestones: { "biscuits.ordered": { firstAt: AFTER, lastAt: AFTER, count: 2 } } });
    const p = await load();
    expect(p.steps.map((s) => [s.people, s.why])).toEqual([[null, "too_many"], [null, "too_many"]]);
    expect(p.yes!.step.people).toBeNull();
  });
  it.each(["product_events", "connection_diagnostics"])("while our own %s can't say whether it was ever sent", async (broken) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await why(idea, failingFirestore(db, { collections: [broken] }))).toEqual(both("unread"));
  });
  it("for the people it invited, while the invites can't be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = withOffer({ run: "app", then: [{ id: "st_aaaaaaaa", label: "Signed up" }] });
    db.seed("invites", "inv_ash", { tenantId: THIMBLE.tenantId, campaignId: "dog-biscuits", invited: true, signedUp: true, activated: false, productUserId: "pu_ash" });
    expect(await why(c, failingFirestore(db, { collections: ["product_users"] }))).toEqual([[null, null, "unread"]]);
  });
  it.each(["product_users", "product_connections", "tenants"])("while our own %s can't be read, and leaves the other steps alone", async (broken) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const c = withOffer({ then: [{ id: "st_aaaaaaaa", label: "Ordered", counts: ORDERED }, { id: "st_bbbbbbbb", label: "Invited and joined", counts: { kind: "app", stage: "signedUp" } }] });
    expect(await why(c, failingFirestore(db, { collections: [broken] }))).toEqual([[null, null, "unread"], [0, 0, null]]);
  });
  it("still counts when we can't look at the brand's other ideas, and says so", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    buys(db, "ash", 1);
    const p = await load(idea, failingFirestore(db, { collections: ["campaigns"] }));
    expect([p.steps[0]!.people, p.steps[0]!.alsoIn, p.notes]).toEqual([1, [], [ELSEWHERE_UNREAD]]);
  });
  it("counts everyone, and says nobody can be told apart, once more have joined than we look through", async () => {
    buys(db, "ash", 1);
    const p = (await loadIdeaProgress(THIMBLE, idea, { db, joined: { signups: [{ email: "ash@example.com" }], truncated: true } }))!;
    expect(numbers(p)).toEqual([["Ordered", 1, null, null], ["Ordered again", 0, 0, null]]);
    expect(p.steps[0]!.listWhy).toBe("too_many");
    expect(stepShare(p.steps[0]!, p)).toBeNull();
  });
});

it("is nothing for an idea with no steps, a plain list, or with the lines off", async () => {
  expect(await loadIdeaProgress(THIMBLE, withOffer({ then: null }), { db })).toBeNull();
  expect(await loadIdeaProgress(THIMBLE, seedIdea(db, "news", { idea: { justAList: true, offer: BISCUITS } }), { db })).toBeNull();
  vi.stubEnv("IDEA_OFFER_ENABLED", "false");
  expect(await loadIdeaProgress(THIMBLE, idea, { db })).toBeNull();
});
