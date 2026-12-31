import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { loadPersonTimeline } from "@/lib/audience/personTimelineView";
import { keepQuietAnswer, readQuietAnswers } from "@/lib/loops/picks/keep";
import { listOpenAgentActions } from "@/lib/ontology/agentActions";
import { getTenantById, type TenantContext } from "@/lib/tenant";
import type { AgentAction } from "@/lib/types/agentAction";
import type { Tenant } from "@/lib/types/tenant";
import { QUIET_AFTER_CHOICES } from "@/lib/types/ruleNumbers";
import { agentRaisePipeline } from "./agentApi";
import { boardRequest, moveRequest, type BoardCard } from "./board";
import { decideFollowUp, followUpReviewItems, openFollowUpPeople, RAISE_FOLLOWUP_ACTION } from "./followups";
import { followUpBrand } from "./followupsTick";
import { keepQuietAfter, setQuietAfter, type QuietOffer } from "./quietAfter";
import { boardWorld, type BoardWorld } from "./testing/world";

// A brand's own Quiet after: every place that used to say 14 goes by it, and a longer one clears
// what came up too soon. Made-up investors at example.com, on 26 Nov 2026 in the morning.
const NOW = new Date("2026-11-26T07:00:00.000Z");
const LAST_TOUCH = { 7: "2026-11-19", 14: "2026-11-12", 21: "2026-11-05", 30: "2026-10-27" } as const;
const ON = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED", "RAISE_PIPELINE_ENABLED", "RAISE_FOLLOWUPS_ENABLED", "PICKS_KEPT_ENABLED", "RULE_RESULTS_KEPT_ENABLED", "INVESTOR_QUIET_LEARNING_ENABLED"];

let person = 0;
let db: FakeFirestore;
let w: BoardWorld;
/** Who last heard from us how many days ago. */
let who: Record<7 | 14 | 21 | 30, string>;
const loadTenant = (id: string) => getTenantById(id, db);
const deps = () => ({ db, controlDb: db, loadTenant, now: () => NOW, forget: () => {} });
const set = (from: number, to: number, ctx: TenantContext = w.ctx) => setQuietAfter(ctx, { from, to }, deps());
const tick = async (at = NOW, brand?: Tenant) => followUpBrand(w.ctx, brand ?? (await loadTenant("ten_a"))!, { nowMs: at.getTime(), stop: () => false, loadTenant }, db);
const openNow = async () => [...(await openFollowUpPeople(w.ctx, db, NOW))].sort();
const followUps = () => db.dump("agent_actions").filter((a) => a.action === RAISE_FOLLOWUP_ACTION) as unknown as AgentAction[];
const board = async (ctx: TenantContext = w.ctx) => (await boardRequest(ctx, deps())).body as { quietAfterDays: number; quietChoices?: number[]; quietOffer?: QuietOffer | null; totals: { quiet: number }; columns: Array<{ cards: BoardCard[] }> };
const seed = (id: string) =>
  db.seed("tenants", id, { tenantName: `Example ${id}`, rootDomain: "example.com", status: "active", region: "us", timeZone: "Europe/London", allowedOrigins: ["https://example.com"], billingTier: "mvp_free", ownerId: "u_owner", createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z" });

beforeEach(async () => {
  for (const k of ON) vi.stubEnv(k, "true");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  db = new FakeFirestore();
  seed("ten_a");
  seed("ten_b");
  // Someone new each time: the limit on how often one person loads the board outlives a test's database.
  w = await boardWorld(db, { ctx: { tenantId: "ten_a", region: "us", source: "idtoken", userId: `u_admin${++person}`, role: "admin" } });
  const add = (days: keyof typeof LAST_TOUCH) => w.add({ email: `after${days}@example.com`, stage: "contacted", lastTouch: LAST_TOUCH[days] });
  who = { 7: await add(7), 14: await add(14), 21: await add(21), 30: await add(30) };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Quiet follow-ups the team answered, in turn: `dismissed` of them after the ones it followed up. */
const answers = async (dismissed: number, followed = 0, ctx: TenantContext = w.ctx) => {
  for (let i = 0; i < followed + dismissed; i++) await keepQuietAnswer(ctx, { days: 15, pick: i < followed ? "followed_up" : "dismissed" }, { db, now: NOW });
};
const keep = (from: number, to: number, ctx: TenantContext = w.ctx) => keepQuietAfter(ctx, { from, to }, deps());

describe("the offer to wait longer", () => {
  it("comes once 8 of the last 10 were dismissed, never for 7 or before there are 10", async () => {
    await answers(9);
    expect((await board()).quietOffer).toBeNull();
    await answers(0, 3);
    expect((await board()).quietOffer).toBeNull();
    // The last 10 are now 3 followed up and 7 dismissed, then 2 and 8.
    await answers(7);
    expect((await board()).quietOffer).toBeNull();
    await answers(1);
    expect((await board()).quietOffer).toEqual({ dismissed: 8, of: 10, to: 21 });
  });

  it("goes up one step at a time, on answers given since the last change, and stops at 30", async () => {
    await answers(10);
    expect((await set(14, 21)).status).toBe(200);
    expect(await board()).toMatchObject({ quietAfterDays: 21, quietOffer: null });
    await answers(9);
    expect((await board()).quietOffer).toBeNull();
    await answers(1);
    expect((await board()).quietOffer).toEqual({ dismissed: 10, of: 10, to: 30 });
    await set(21, 30);
    await answers(10);
    expect(await board()).toMatchObject({ quietAfterDays: 30, quietOffer: null });
    // Back down by hand: the count starts again from there too.
    await set(30, 7);
    expect((await board()).quietOffer).toBeNull();
    await answers(10);
    expect((await board()).quietOffer).toMatchObject({ to: 14 });
  });

  it("rests when kept, until 10 new answers", async () => {
    await answers(10);
    expect((await keep(14, 21)).status).toBe(200);
    expect(await board()).toMatchObject({ quietAfterDays: 14, quietOffer: null });
    await answers(9);
    expect((await board()).quietOffer).toBeNull();
    await answers(1);
    expect((await board()).quietOffer).toEqual({ dismissed: 10, of: 10, to: 21 });
  });

  it("is only kept while it is what is offered", async () => {
    expect(await keep(14, 21)).toMatchObject({ status: 409, body: { error: "changed" } });
    await answers(10);
    expect((await keep(14, 30)).status).toBe(409);
    expect((await keep(21, 30)).status).toBe(409);
    expect((await board()).quietOffer).not.toBeNull();
  });

  it("is for that brand's admins alone, and gone with follow-ups or the switch off", async () => {
    await answers(10);
    const member: TenantContext = { ...w.ctx, userId: "u_member", role: "member" };
    expect(await board(member)).not.toHaveProperty("quietOffer");
    expect((await keep(14, 21, member)).status).toBe(403);
    const other: TenantContext = { ...w.ctx, tenantId: "ten_b" };
    expect((await keep(14, 21, other)).status).toBe(409);
    vi.stubEnv("RAISE_FOLLOWUPS_ENABLED", "false");
    expect(await board()).toMatchObject({ quietChoices: [7, 14, 21, 30], quietOffer: null });
    vi.stubEnv("INVESTOR_QUIET_LEARNING_ENABLED", "false");
    expect(await board()).not.toHaveProperty("quietOffer");
    expect((await keep(14, 21)).status).toBe(404);
  });

  it("leaves the board as it is when its answers can't be read", async () => {
    await answers(10);
    const r = await boardRequest(w.ctx, { ...deps(), db: failingFirestore(db, { collections: ["loop_days"] }) });
    expect(r).toMatchObject({ status: 200, body: { quietAfterDays: 14, quietOffer: null, totals: { quiet: 3 } } });
  });
});

describe("a brand's own Quiet after", () => {
  it.each(QUIET_AFTER_CHOICES)("%i days is what the board, a moved card, Vizzy, Review and the follow-ups all go by", async (days) => {
    if (days !== 14) expect((await set(14, days)).status).toBe(200);
    const quiet = ([7, 14, 21, 30] as const).filter((d) => d >= days).map((d) => who[d]).sort();

    const b = await board();
    expect(b.quietAfterDays).toBe(days);
    expect(b.totals.quiet).toBe(quiet.length);
    expect(b.columns.flatMap((c) => c.cards).filter((c) => c.due.includes("quiet")).map((c) => c.id).sort()).toEqual(quiet);

    const move = (await moveRequest(w.ctx, { personId: who[14], from: w.stage("contacted"), to: w.stage("replied") }, deps())).body as { card: BoardCard };
    expect(move.card.due).toEqual(days <= 14 ? ["quiet"] : []);

    const vizzy = (await agentRaisePipeline(w.ctx, deps())).body as { followUps: { quietAfterDays: number; quietPeople: number }; note: string };
    expect(vizzy.followUps).toMatchObject({ quietAfterDays: days, quietPeople: quiet.length });
    expect(vizzy.note).toContain(`quiet for ${days} days`);

    await tick();
    expect(await openNow()).toEqual(quiet);
    expect(new Set(followUps().map((a) => a.proposal?.quietAfterDays))).toEqual(new Set([days]));
    const review = await followUpReviewItems(w.ctx, db, deps());
    expect(new Set(review.map((i) => i.about))).toEqual(new Set([days === 14 ? undefined : `People on your board who have been quiet for ${days} days, or whose next step date has passed. YouGrow checks each morning. Following up, or moving them on the board, clears one.`]));
    const page = await loadPersonTimeline(w.ctx, who[30], { db, nowMs: NOW.getTime() });
    expect(page!.entries.map((e) => e.text)).toContain(`A follow-up came up: they were quiet for ${days} days`);
  }, 20_000);

  it("clears open follow-ups that came up sooner the moment it gets longer, counts them as nobody's answer, and raises them again when they are due", async () => {
    await tick();
    expect(await openNow()).toEqual([who[14], who[21], who[30]].sort());
    expect((await set(14, 21)).body).toEqual({ ok: true, quietAfterDays: 21, cleared: 1 });
    expect(await openNow()).toEqual([who[21], who[30]].sort());
    expect(followUps().find((a) => a.personId === who[14])).toMatchObject({ state: "declined", declined: { reason: "stale" } });
    expect((await readQuietAnswers(w.ctx, db)).answers).toBe(0);
    const page = await loadPersonTimeline(w.ctx, who[14], { db, nowMs: NOW.getTime() });
    expect(page!.entries.filter((e) => e.kind === "agent").map((e) => [e.text, e.detail])).toEqual([["A follow-up came up: they had gone quiet", "Cleared, as their stage, their dates or Quiet after changed"]]);

    // The next morning they still aren't due, and seven days on they are.
    await tick(new Date("2026-11-27T07:00:00.000Z"));
    expect(await openNow()).not.toContain(who[14]);
    await tick(new Date("2026-12-03T07:00:00.000Z"));
    expect(followUps().filter((a) => a.personId === who[14]).map((a) => a.state).sort()).toEqual(["declined", "proposed"]);
  });

  it("isn't undone by an hourly run that read the brand just before", async () => {
    await tick();
    const before = (await loadTenant("ten_a"))!;
    await set(14, 21);
    expect(await tick(NOW, before)).toMatchObject({ proposed: 0 });
    expect(await openNow()).toEqual([who[21], who[30]].sort());
    // With the number as it is, the same morning goes on raising.
    await set(21, 7);
    expect(await tick()).toMatchObject({ proposed: 2 });
  });

  it("clears them on the next hourly run when that didn't happen on saving", async () => {
    await tick();
    const r = await setQuietAfter(w.ctx, { from: 14, to: 30 }, { ...deps(), db: failingFirestore(db, { collections: ["agent_actions"] }) });
    expect(r).toMatchObject({ status: 200, body: { quietAfterDays: 30, cleared: 0 } });
    expect(await openNow()).toHaveLength(3);
    expect(await tick(new Date("2026-11-26T12:00:00.000Z"))).toMatchObject({ cleared: 2, proposed: 0 });
    expect(await openNow()).toEqual([who[30]]);
  });

  it("never raises again for a quiet spell the team dismissed, whichever way it moves", async () => {
    await tick();
    const a = (await listOpenAgentActions(w.ctx, { action: RAISE_FOLLOWUP_ACTION, limit: 50, now: NOW.toISOString(), db })).find((x) => x.personId === who[14])!;
    expect((await decideFollowUp(w.ctx, a.id, { op: "dismiss", rev: a.rev }, deps())).status).toBe(200);
    await set(14, 7);
    await tick();
    expect(await openNow()).toEqual([who[7], who[21], who[30]].sort());
    expect(followUps().filter((x) => x.personId === who[14])).toHaveLength(1);
  });

  it("is one brand's own, and keeps YouGrow's 14 as none", async () => {
    await set(14, 21);
    expect((await loadTenant("ten_a"))?.ruleNumbers).toEqual({ quietAfterDays: 21 });
    expect((await loadTenant("ten_b"))?.ruleNumbers).toBeUndefined();
    expect((await set(21, 14)).status).toBe(200);
    expect((await loadTenant("ten_a"))?.ruleNumbers).toEqual({});
  });

  it("answers changed when someone else set it first, and saves nothing", async () => {
    await set(14, 21);
    expect(await set(14, 30)).toMatchObject({ status: 409, body: { error: "changed" } });
    expect((await board()).quietAfterDays).toBe(21);
  });

  it("is offered to admins only", async () => {
    expect((await board()).quietChoices).toEqual([7, 14, 21, 30]);
    const member: TenantContext = { ...w.ctx, userId: "u_member", role: "member" };
    expect(await board(member)).not.toHaveProperty("quietChoices");
    expect((await set(14, 21, member)).status).toBe(403);
  });

  it("is 14 for every brand with the switch off, whatever was picked, and follow-ups raised sooner go", async () => {
    await set(14, 7);
    await tick();
    expect(await openNow()).toHaveLength(4);
    vi.stubEnv("INVESTOR_QUIET_LEARNING_ENABLED", "false");
    const b = await board();
    expect(b).toMatchObject({ quietAfterDays: 14, totals: { quiet: 3 } });
    expect(b).not.toHaveProperty("quietChoices");
    expect((await set(7, 21)).status).toBe(404);
    await tick();
    expect(await openNow()).toEqual([who[14], who[21], who[30]].sort());
    expect((await loadTenant("ten_a"))?.ruleNumbers).toEqual({ quietAfterDays: 7 });
  });

  it("reads a damaged number as YouGrow's own", async () => {
    db.seed("tenants", "ten_a", { ...db.raw("tenants", "ten_a"), ruleNumbers: { quietAfterDays: 15, refreshSoon: ["old_figure"] } });
    expect((await board()).quietAfterDays).toBe(14);
    expect((await loadTenant("ten_a"))?.ruleNumbers).toMatchObject({ refreshSoon: ["old_figure"] });
  });
});
