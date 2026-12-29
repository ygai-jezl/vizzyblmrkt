import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { brandMapRecords } from "@/lib/tenant/brandMapRecords";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { questionKey, situationKey } from "@/lib/brandMap/keys";
import { saveBrandMap } from "@/lib/brandMap/store";
import { forTenant } from "@/lib/tenant";
import type { OutcomeRead } from "@/lib/connectors/outcomes";
import { brandStrategyDocId } from "@/lib/types/brandStrategy";
import { BlogArticleMetaSchema } from "@/lib/types/contentPlan";
import { sampleHub, samplePlan } from "@/lib/content/blog/testing/samplePlan";
import { isMonthTick, lookAtMonth, lookNeedsMs, runStrategyMonths, type MonthDeps } from "./month";
import { allConnectors } from "@/lib/connectors/catalog";
import { BOOKINGS } from "@/lib/results/testing/kiln";
import { oneNumberOn } from "@/lib/results/testing/on";
import { liveArticles } from "@/lib/content/blog/freshnessPages";
import { approveStrategy, deleteBrandStrategy, readBrandStrategyDoc, saveProposal, type ProposedStrategy } from "./store";

// How it went's monthly look on the tick. Made-up brands, situations and articles; the connector
// read is stubbed (src/lib/connectors/outcomes.test.ts covers it), so no provider is called.
const ADMIN = (tenantId: string): TenantContext => ({ tenantId, region: "us", source: "idtoken", userId: `usr_${tenantId}`, email: `admin@${tenantId}.example.com`, role: "admin" });
const FOCUS = ["sit_aaaaaa01", "sit_aaaaaa02", "sit_aaaaaa04"];
const PROPOSAL: ProposedStrategy = {
  focusSituationIds: FOCUS,
  audiences: [],
  claims: [],
  isNotProposals: [],
  goal: null,
  watched: [],
  sources: ["identity"],
  made: { promptId: "brand.strategy_propose", version: 2, model: "test-model" },
};
const APPROVED_AT = new Date("2026-10-20T09:00:00.000Z");

/** The first look tick at or after a moment. */
function monthTickFrom(iso: string): Date {
  let ms = Math.floor(Date.parse(iso) / 120_000) * 120_000;
  while (!isMonthTick(ms)) ms += 120_000;
  return new Date(ms + 1_000);
}
const T1 = monthTickFrom("2026-12-02T00:00:00.000Z");
const tenantRow = (id: string) => ({ id, region: "us", status: "active", name: id }) as unknown as Tenant;

const SEARCH_ONLY = (connectionId = "dcn_aaaaaaaaaaaaaaaaaaaa"): OutcomeRead => ({
  coverage: [
    { kind: "search", state: "measured", connectionId, connectorId: "search-console", connector: "Google Search Console", measure: "searchClicks", siteOnly: false, alsoConnected: [] },
    { kind: "visits", state: "not_connected", could: [] },
    { kind: "key_actions", state: "not_connected", could: [] },
    { kind: "ai_answers", state: "not_connected", could: [] },
  ],
  byPage: { "acme.example/blog/desk": { searchClicks: 38, searchImpressions: 400 }, "acme.example/blog/heel": { searchClicks: 7, searchImpressions: 90 } },
  site: {},
  more: [],
  periods: {},
  failed: [],
});

/** A brand with three focus situations and one other, and two live articles; approved when asked. */
async function brand(tenantId: string, db: FakeFirestore, opts: { approve: boolean }) {
  const ctx = ADMIN(tenantId);
  await saveBrandMap(ctx, { baseRev: 0, decided: { identity: { name: "Acme Physio", statement: "Physiotherapy for people who sit all day" }, names: [] } }, { db, nowMs: APPROVED_AT.getTime() });
  const store = brandMapRecords(ctx, db);
  const sits: Array<[string, string, number, number]> = [
    ["sit_aaaaaa01", "Back pain after desk work", 15, 9],
    ["sit_aaaaaa02", "Running knee in your 40s", 11, 2],
    ["sit_bbbbbb03", "Heel pain when you stand all day", 20, 4],
    ["sit_aaaaaa04", "Shoulder pain after the gym", 6, 0],
  ];
  for (const [i, [id, text, questions, answered]] of sits.entries()) {
    await store.create("sit", id, { status: "decided", from: "person", text, textKey: situationKey(text), rev: 0, order: i, counts: { questions, answered }, createdAt: "", updatedAt: "" });
  }
  // The focus situations' questions, read whole by the look: their counts are worked out again from them.
  await store.create("sub", "sub_aaaaaaaa", { status: "decided", from: "person", name: "Pain at work", nameKey: "pain at work", rev: 0, answeredIds: ["q_aaaaaaa1", "q_aaaaaaa2"], createdAt: "", updatedAt: "" });
  for (const [id, text, sit] of [
    ["q_aaaaaaa1", "Why does my back hurt after sitting?", "sit_aaaaaa01"],
    ["q_aaaaaaa2", "What desk height stops back pain?", "sit_aaaaaa01"],
    ["q_aaaaaaa3", "Is a standing desk worth it?", "sit_aaaaaa01"],
    ["q_aaaaaaa4", "Can I run with knee pain at 45?", "sit_aaaaaa02"],
  ] as const) {
    await store.create("q", id, { status: "decided", from: "person", subjectId: "sub_aaaaaaaa", text, textKey: questionKey(text), situationIds: [sit], rev: 0, createdAt: "", updatedAt: "" });
  }
  const ws = `ws_${tenantId}`;
  db.seed("workspaces", ws, { tenantId, name: "Blog", archivedAt: null } as never);
  // Two articles say their situation; the third is placed by its question, which is on a focus situation.
  for (const [id, url, at, situationId, primaryRef] of [
    ["plan_desk", "https://acme.example/blog/desk", "2026-11-05T09:00:00.000Z", "sit_aaaaaa01", "q_aaaaaaa1"],
    ["plan_heel", "https://acme.example/blog/heel", "2026-10-02T09:00:00.000Z", "sit_bbbbbb03", "q_zzzzzzz9"],
    ["plan_knee", "https://acme.example/blog/knee", "2026-11-20T09:00:00.000Z", undefined, "q_aaaaaaa4"],
  ] as const) {
    const hub = sampleHub({ status: "approved", blog: { ...BlogArticleMetaSchema.parse({}), live: { url, at, by: "check", titleMatched: true }, dates: { published: { at, source: "found" } } } });
    const plan = samplePlan({ id, tenantId, workspaceId: ws, createdAt: at, updatedAt: at }, hub);
    db.seed(`workspaces/${ws}/content_plans`, id, { ...plan, blog: { ...plan.blog!, primaryRef, ...(situationId ? { situationId } : {}) } } as never);
  }
  if (opts.approve) {
    const made = await saveProposal(ctx, PROPOSAL, { db, now: () => APPROVED_AT });
    if (!made.ok) throw new Error(made.error);
    const done = await approveStrategy(ctx, { baseRev: made.value.rev }, { db, now: () => APPROVED_AT });
    if (!done.ok) throw new Error(done.error);
  }
  return ctx;
}

function deps(db: FakeFirestore, ids: string[], now: Date, over: Partial<MonthDeps> = {}): MonthDeps {
  return { db, now: () => now, listTenants: async () => ids.map(tenantRow), outcomes: vi.fn(async () => SEARCH_ONLY()), ...over };
}
const run = (d: MonthDeps) => runStrategyMonths({ deadlineMs: Date.now() + 60_000 }, d);

beforeEach(() => {
  for (const k of ["BRAND_MAP_ENABLED", "BRAND_STRATEGY_ENABLED", "STRATEGY_RESULTS_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("How it went's monthly look", () => {
  it("does nothing with its switch off, between its ticks, or on the 1st", async () => {
    const db = new FakeFirestore();
    await brand("ten_A", db, { approve: true });
    vi.stubEnv("STRATEGY_RESULTS_ENABLED", "false");
    expect(await run(deps(db, ["ten_A"], T1))).toEqual({ brands: 0, kept: 0, held: 0, failed: 0 });
    vi.stubEnv("STRATEGY_RESULTS_ENABLED", "true");
    expect(await run(deps(db, ["ten_A"], new Date(T1.getTime() + 120_000)))).toEqual({ brands: 0, kept: 0, held: 0, failed: 0 });
    expect(await run(deps(db, ["ten_A"], monthTickFrom("2026-12-01T00:00:00.000Z")))).toEqual({ brands: 0, kept: 0, held: 0, failed: 0 });
    expect((await readBrandStrategyDoc(ADMIN("ten_A"), { db }))!.months).toEqual([]);
  });

  it("keeps last month on the record without moving its revision, once", async () => {
    const db = new FakeFirestore();
    const ctx = await brand("ten_A", db, { approve: true });
    const rev = (await readBrandStrategyDoc(ctx, { db }))!.rev;
    const d = deps(db, ["ten_A"], T1);
    expect(await run(d)).toEqual({ brands: 1, kept: 1, held: 0, failed: 0 });
    const doc = (await readBrandStrategyDoc(ctx, { db }))!;
    expect(doc.rev).toBe(rev);
    expect(doc.months).toHaveLength(1);
    expect(doc.months[0]).toMatchObject({ month: "2026-11", strategyAt: APPROVED_AT.toISOString(), partway: false, sources: { search: { connector: "Google Search Console" } } });
    // Focus counts as worked out from their questions now; the rest as stored on the map.
    expect(doc.months[0]!.rows).toEqual([
      { id: "sit_aaaaaa01", questions: 3, answered: 2, live: 1, newLive: 1, theirs: null, m: { searchClicks: 38, searchImpressions: 400 } },
      { id: "sit_aaaaaa02", questions: 1, answered: 0, live: 1, newLive: 1, theirs: null, m: { searchClicks: 0, searchImpressions: 0 } },
      { id: "sit_aaaaaa04", questions: 0, answered: 0, live: 0, newLive: 0, theirs: null, m: { searchClicks: 0, searchImpressions: 0 } },
      { id: "rest", questions: 20, answered: 4, live: 1, newLive: 0, theirs: null, m: { searchClicks: 7, searchImpressions: 90 } },
    ]);
    // The brand's live articles were what it read numbers for.
    expect((d.outcomes as ReturnType<typeof vi.fn>).mock.calls[0]![1]).toEqual(
      expect.arrayContaining([
        { key: "acme.example/blog/desk", url: "https://acme.example/blog/desk" },
        { key: "acme.example/blog/heel", url: "https://acme.example/blog/heel" },
        { key: "acme.example/blog/knee", url: "https://acme.example/blog/knee" },
      ]),
    );
    // The month is kept: later ticks this month leave it alone.
    expect(await run(deps(db, ["ten_A"], monthTickFrom(new Date(T1.getTime() + 60_000).toISOString())))).toEqual({ brands: 0, kept: 0, held: 0, failed: 0 });
    // And next month adds the next one, newest first.
    expect(await run(deps(db, ["ten_A"], monthTickFrom("2027-01-02T00:00:00.000Z")))).toMatchObject({ kept: 1 });
    expect((await readBrandStrategyDoc(ctx, { db }))!.months.map((m) => m.month)).toEqual(["2026-12", "2026-11"]);
  });

  it("looks only at brands with an approved strategy, and leaves another brand's record alone", async () => {
    const db = new FakeFirestore();
    await brand("ten_A", db, { approve: true });
    const draft = await brand("ten_B", db, { approve: false });
    await saveProposal(draft, PROPOSAL, { db, now: () => APPROVED_AT });
    expect(await run(deps(db, ["ten_A", "ten_B", "ten_C"], T1))).toEqual({ brands: 1, kept: 1, held: 0, failed: 0 });
    expect((await readBrandStrategyDoc(draft, { db }))!.months).toEqual([]);
    // Approved after the month ended: nothing to say about it.
    const late = ADMIN("ten_D");
    await brand("ten_D", db, { approve: false });
    const made = await saveProposal(late, PROPOSAL, { db, now: () => new Date("2026-12-01T10:00:00.000Z") });
    await approveStrategy(late, { baseRev: made.ok ? made.value.rev : 0 }, { db, now: () => new Date("2026-12-01T10:00:00.000Z") });
    expect(await run(deps(db, ["ten_D"], T1))).toEqual({ brands: 0, kept: 0, held: 0, failed: 0 });
  });

  it("looks at 3 brands a run at most, and the rest on the next run", async () => {
    const db = new FakeFirestore();
    const ids = ["ten_A", "ten_B", "ten_C", "ten_D"];
    for (const id of ids) await brand(id, db, { approve: true });
    expect(await run(deps(db, ids, T1))).toMatchObject({ brands: 3, kept: 3 });
    expect(await run(deps(db, ids, monthTickFrom(new Date(T1.getTime() + 60_000).toISOString())))).toMatchObject({ brands: 1, kept: 1 });
    for (const id of ids) expect((await readBrandStrategyDoc(ADMIN(id), { db }))!.months.map((m) => m.month)).toEqual(["2026-11"]);
  });

  it("tries a brand whose look failed again a day later, not sooner", async () => {
    const db = new FakeFirestore();
    const ctx = await brand("ten_A", db, { approve: true });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const failing = deps(db, ["ten_A"], T1, { outcomes: vi.fn(async () => Promise.reject(new Error("boom"))) });
      expect(await run(failing)).toEqual({ brands: 1, kept: 0, held: 0, failed: 1 });
    } finally {
      warn.mockRestore();
    }
    const doc = (await readBrandStrategyDoc(ctx, { db }))!;
    expect(doc.months).toEqual([]);
    expect(doc.monthsRetryAt).toBe(new Date(T1.getTime() + 86_400_000).toISOString());
    expect(await run(deps(db, ["ten_A"], monthTickFrom(new Date(T1.getTime() + 60_000).toISOString())))).toEqual({ brands: 0, kept: 0, held: 0, failed: 0 });
    expect(await run(deps(db, ["ten_A"], monthTickFrom(new Date(T1.getTime() + 86_400_000).toISOString())))).toEqual({ brands: 1, kept: 1, held: 0, failed: 0 });
    expect((await readBrandStrategyDoc(ctx, { db }))!.monthsRetryAt).toBeNull();
  });

  it("never writes a kept month again, and Start over erases every month", async () => {
    const db = new FakeFirestore();
    const ctx = await brand("ten_A", db, { approve: true });
    await run(deps(db, ["ten_A"], T1));
    const later = new Date("2026-12-09T10:00:00.000Z");
    expect(await lookAtMonth(ctx, null, deps(db, ["ten_A"], later, { outcomes: vi.fn(async () => SEARCH_ONLY("dcn_bbbbbbbbbbbbbbbbbbbb")) }), { month: "2026-11" })).toBeNull();
    const doc = (await readBrandStrategyDoc(ctx, { db }))!;
    expect(doc.months.map((m) => [m.month, m.sources.search?.connectionId, m.at])).toEqual([["2026-11", "dcn_aaaaaaaaaaaaaaaaaaaa", T1.toISOString()]]);
    expect(await deleteBrandStrategy(ctx, { db })).toBe(true);
    expect(await forTenant(ctx, db).brandStrategy.getById(brandStrategyDocId("ten_A"))).toBeNull();
  });

  it("holds a month back a day when a shared tool couldn't be read, twice at most, then keeps it with that kind failed", async () => {
    const db = new FakeFirestore();
    const ctx = await brand("ten_A", db, { approve: true });
    const failing = (): OutcomeRead => ({
      ...SEARCH_ONLY(),
      coverage: [{ kind: "search", state: "failed", connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", connectorId: "search-console", connector: "Google Search Console", href: "/x" }, ...SEARCH_ONLY().coverage.slice(1)],
      byPage: {},
    });
    const tickOn = (ms: number) => monthTickFrom(new Date(ms).toISOString());
    const t2 = tickOn(T1.getTime() + 86_400_000);
    const t3 = tickOn(t2.getTime() + 86_400_000);
    expect(await run(deps(db, ["ten_A"], T1, { outcomes: vi.fn(async () => failing()) }))).toEqual({ brands: 1, kept: 0, held: 1, failed: 0 });
    let doc = (await readBrandStrategyDoc(ctx, { db }))!;
    expect(doc).toMatchObject({ months: [], monthsRetries: 1, monthsRetryAt: new Date(T1.getTime() + 86_400_000).toISOString() });
    // Not again the same day.
    expect(await run(deps(db, ["ten_A"], tickOn(T1.getTime() + 60_000), { outcomes: vi.fn(async () => failing()) }))).toMatchObject({ brands: 0 });
    expect(await run(deps(db, ["ten_A"], t2, { outcomes: vi.fn(async () => failing()) }))).toMatchObject({ held: 1 });
    expect((await readBrandStrategyDoc(ctx, { db }))!.monthsRetries).toBe(2);
    expect(await run(deps(db, ["ten_A"], t3, { outcomes: vi.fn(async () => failing()) }))).toMatchObject({ kept: 1, held: 0 });
    doc = (await readBrandStrategyDoc(ctx, { db }))!;
    expect(doc).toMatchObject({ monthsRetries: 0, monthsRetryAt: null });
    expect(doc.months[0]!.missing).toContainEqual({ kind: "search", why: "failed" });
  });

  it("starts with the first full month after the first approval, and a change approved later never loses a month", async () => {
    const db = new FakeFirestore();
    // Approved partway through November: November never counts.
    const mid = await brand("ten_A", db, { approve: false });
    const made = await saveProposal(mid, PROPOSAL, { db, now: () => new Date("2026-11-14T10:00:00.000Z") });
    await approveStrategy(mid, { baseRev: made.ok ? made.value.rev : 0 }, { db, now: () => new Date("2026-11-14T10:00:00.000Z") });
    expect(await run(deps(db, ["ten_A"], T1))).toMatchObject({ brands: 0 });
    expect(await lookAtMonth(mid, null, deps(db, ["ten_A"], T1), { month: "2026-11" })).toBeNull();
    // First approved in October, a change approved on 1 December: November is still added up.
    const changed = await brand("ten_B", db, { approve: true });
    const again = await saveProposal(changed, { ...PROPOSAL, audiences: ["Desk workers"] }, { db, now: () => new Date("2026-12-01T10:00:00.000Z") });
    const re = await approveStrategy(changed, { baseRev: again.ok ? again.value.rev : 0 }, { db, now: () => new Date("2026-12-01T10:00:00.000Z") });
    expect(re.ok && re.value.history.map((h) => h.at)).toEqual([APPROVED_AT.toISOString()]);
    expect(await run(deps(db, ["ten_B"], T1))).toMatchObject({ kept: 1 });
    expect((await readBrandStrategyDoc(changed, { db }))!.months.map((m) => [m.month, m.strategyAt])).toEqual([["2026-11", "2026-12-01T10:00:00.000Z"]]);
  });

  it("starts a brand's look only with time left for the slowest connector's read", async () => {
    const db = new FakeFirestore();
    await brand("ten_A", db, { approve: true });
    expect(lookNeedsMs(allConnectors())).toBe(Math.max(...allConnectors().map((m) => m.api.timeoutMs ?? 0)) + 1_000);
    expect(lookNeedsMs([])).toBe(21_000);
    const slow = [{ api: { timeoutMs: 15_000 } }] as never;
    expect(lookNeedsMs(slow)).toBe(16_000);
    expect(await runStrategyMonths({ deadlineMs: Date.now() + 12_000 }, deps(db, ["ten_A"], T1, { catalog: () => slow }))).toMatchObject({ brands: 0 });
    expect(await runStrategyMonths({ deadlineMs: Date.now() + 20_000 }, deps(db, ["ten_A"], T1, { catalog: () => slow }))).toMatchObject({ brands: 1, kept: 1 });
  });

  it("places an article by the situation a person chose on its brief before the pick's stamp", async () => {
    const db = new FakeFirestore();
    const ctx = await brand("ten_A", db, { approve: true });
    const at = "2026-11-21T09:00:00.000Z";
    const hub = sampleHub({ status: "approved", blog: { ...BlogArticleMetaSchema.parse({}), live: { url: "https://acme.example/blog/chosen", at, by: "check", titleMatched: true }, dates: { published: { at, source: "found" } } } });
    const plan = samplePlan({ id: "plan_chosen", tenantId: "ten_A", workspaceId: "ws_ten_A", createdAt: at, updatedAt: at }, hub);
    const basedOn = { strategyAt: APPROVED_AT.toISOString(), planAt: null, situationId: "sit_aaaaaa01", slotId: null };
    db.seed("workspaces/ws_ten_A/content_plans", "plan_chosen", { ...plan, blog: { ...plan.blog!, primaryRef: "q_aaaaaaa1", situationId: "sit_bbbbbb03", basedOn } } as never);
    await run(deps(db, ["ten_A"], T1));
    const rows = (await readBrandStrategyDoc(ctx, { db }))!.months[0]!.rows;
    expect(rows.find((r) => r.id === "sit_aaaaaa01")!.live).toBe(1);
    expect(rows.find((r) => r.id === "rest")!.live).toBe(2);
  });

  it("fails and retries, rather than keeping a short month, when a programme's articles can't be read", async () => {
    const db = new FakeFirestore();
    const ctx = await brand("ten_A", db, { approve: true });
    // The fake database, with every programme's plans failing to read.
    const broken = new Proxy(db, {
      get(target, prop, receiver) {
        const real = Reflect.get(target, prop, receiver);
        if (prop !== "collection") return real;
        return (path: string) => (path.endsWith("/content_plans") ? { orderBy: () => { throw new Error("unavailable"); } } : (real as (p: string) => unknown).call(target, path));
      },
    }) as unknown as FakeFirestore;
    // Other readers pass the programme over, as before.
    expect(await liveArticles(ctx, broken)).toEqual([]);
    await expect(liveArticles(ctx, broken, { strict: true })).rejects.toThrow("unavailable");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await run(deps(broken, ["ten_A"], T1))).toEqual({ brands: 1, kept: 0, held: 0, failed: 1 });
    } finally {
      warn.mockRestore();
    }
    expect((await readBrandStrategyDoc(ctx, { db }))!.months).toEqual([]);
  });
});

describe("the month's suggestion, kept with the month (STRATEGY_SUGGEST_ENABLED)", () => {
  const GA = { connectorId: "google-analytics", name: "Google Analytics 4", href: "/admin/account/connections/google-analytics", siteOnly: false };
  const AI = { connectorId: "answers", name: "Answer Tracker", href: "/admin/account/connections/answers", siteOnly: false };
  /** Search measured; visits and key actions could come from Google Analytics, AI answers from another tool. */
  const WITH_COULD = (): OutcomeRead => ({
    ...SEARCH_ONLY(),
    coverage: SEARCH_ONLY().coverage.map((c) => (c.state === "not_connected" ? { ...c, could: [c.kind === "ai_answers" ? AI : GA] } : c)),
  });
  const withCould = { outcomes: vi.fn(async () => WITH_COULD()) };

  it("is worked out when the month is kept, without moving the revision; off, nothing but the month is written", async () => {
    const db = new FakeFirestore();
    const off = await brand("ten_A", db, { approve: true });
    await run(deps(db, ["ten_A"], T1, withCould));
    const raw = await forTenant(off, db).brandStrategy.getById(brandStrategyDocId("ten_A"));
    expect(raw).not.toHaveProperty("suggestion");
    expect(raw).not.toHaveProperty("suggestHolds");
    const kept = (await readBrandStrategyDoc(off, { db }))!;
    expect(kept.suggestion).toBeNull();

    vi.stubEnv("STRATEGY_SUGGEST_ENABLED", "true");
    const on = await brand("ten_B", db, { approve: true });
    const rev = (await readBrandStrategyDoc(on, { db }))!.rev;
    await run(deps(db, ["ten_B"], T1, withCould));
    const doc = (await readBrandStrategyDoc(on, { db }))!;
    expect(doc.rev).toBe(rev);
    expect(doc.suggestion).toMatchObject({
      month: "2026-11",
      state: "open",
      about: "visits",
      raisedAt: T1.toISOString(),
      detail: { kind: "measure_more", outcome: "visits", why: "not_connected", connectors: [{ connectorId: "google-analytics", name: "Google Analytics 4" }] },
      basedOn: { builtIn: ["connections"], measured: [{ kind: "search", connector: "Google Search Console" }] },
      cantSee: [
        { kind: "visits", why: "not_connected", connector: "Google Analytics 4" },
        { kind: "key_actions", why: "not_connected", connector: "Google Analytics 4" },
        { kind: "ai_answers", why: "not_connected", connector: "Answer Tracker" },
      ],
    });
    expect(doc.suggestHolds).toEqual([]);
    // The month itself is the same with it on or off.
    expect(doc.months[0]!.rows).toEqual(kept.months[0]!.rows);
    // The other brand's record is left alone.
    expect((await readBrandStrategyDoc(off, { db }))!.suggestion).toBeNull();
  });

  it("names the plan's entries due by the month's end that no live article answers", async () => {
    vi.stubEnv("STRATEGY_SUGGEST_ENABLED", "true");
    vi.stubEnv("CONTENT_STRATEGY_ENABLED", "true");
    const db = new FakeFirestore();
    const ctx = await brand("ten_A", db, { approve: true });
    const slot = (id: string, title: string, q: string) => ({ id, title, questionIds: [q] });
    db.seed("content_strategy", "cst_ten_A", {
      tenantId: "ten_A",
      rev: 1,
      approved: {
        at: "2026-10-25T09:00:00.000Z",
        slots: [
          slot("slt_aaaaaa01", "Why does my back hurt after sitting?", "q_aaaaaaa1"),
          slot("slt_aaaaaa02", "Is a standing desk worth it?", "q_aaaaaaa3"),
          slot("slt_aaaaaa03", "Can I run with knee pain at 45?", "q_aaaaaaa4"),
          slot("slt_aaaaaa04", "Heel pain in the morning", "q_zzzzzzz8"),
          slot("slt_aaaaaa05", "Taping a knee for a 10k", "q_zzzzzzz9"),
        ],
        roadmap: [
          { week: "2026-W45", slotId: "slt_aaaaaa01", action: "write" },
          { week: "2026-W46", slotId: "slt_aaaaaa02", action: "write" },
          // Due in October and still not live: it counts too.
          { week: "2026-W43", slotId: "slt_aaaaaa03", action: "write" },
          { week: "2026-W48", slotId: "slt_aaaaaa04", action: "write" },
          // Due in December: not yet.
          { week: "2026-W50", slotId: "slt_aaaaaa05", action: "write" },
        ],
      },
    } as never);
    await run(deps(db, ["ten_A"], T1));
    const doc = (await readBrandStrategyDoc(ctx, { db }))!;
    // None is answered on this map, so every entry due by the end of November is behind, the earliest first.
    expect(doc.months[0]!.roadmap).toEqual({ due: 3, done: 0 });
    expect(doc.suggestion).toMatchObject({
      about: "plan:2026-10-25T09:00:00.000Z",
      detail: {
        kind: "behind_plan",
        behind: 4,
        entries: [
          { slotId: "slt_aaaaaa03", title: "Can I run with knee pain at 45?" },
          { slotId: "slt_aaaaaa01", title: "Why does my back hurt after sitting?" },
          { slotId: "slt_aaaaaa02", title: "Is a standing desk worth it?" },
        ],
      },
      basedOn: { builtIn: ["articles", "roadmap"], measured: [] },
    });
  });

  it("says what people do in the words of the brand's one number, once it has picked one (BRAND_RESULT_ENABLED)", async () => {
    vi.stubEnv("STRATEGY_SUGGEST_ENABLED", "true");
    const keyWord = async (picked: Partial<Tenant>) => {
      const db = new FakeFirestore();
      const ctx = await brand("ten_A", db, { approve: true });
      const { approved } = (await readBrandStrategyDoc(ctx, { db }))!;
      const goal = { text: "Fill the February classes", measure: "enquiries", measureKey: null, from: "person" as const, setAt: APPROVED_AT.toISOString() };
      await forTenant(ctx, db).brandStrategy.claim(brandStrategyDocId("ten_A"), () => ({ approved: { ...approved!, goal } }));
      await lookAtMonth(ctx, { ...tenantRow("ten_A"), ...picked }, { db, now: () => T1, ...withCould });
      return (await readBrandStrategyDoc(ctx, { db }))!.suggestion?.keyWord;
    };
    const picked = { resultPick: { ...BOOKINGS, at: "2026-11-01T09:00:00.000Z" } };
    expect(await keyWord(picked)).toBe("enquiries");
    oneNumberOn();
    expect([await keyWord(picked), await keyWord({})]).toEqual(["bookings", "enquiries"]);
  });

  it("skips what a person put off with Not now, and a new month's suggestion replaces the open one", async () => {
    vi.stubEnv("STRATEGY_SUGGEST_ENABLED", "true");
    const db = new FakeFirestore();
    const ctx = await brand("ten_A", db, { approve: true });
    const far = "2027-03-01T00:00:00.000Z";
    await forTenant(ctx, db).brandStrategy.claim(brandStrategyDocId("ten_A"), () => ({
      suggestHolds: [
        { kind: "measure_more", about: "visits", until: far, reason: "not_a_priority" },
        // Ended already: it goes at the next write.
        { kind: "measure_more", about: "search", until: "2026-11-30T00:00:00.000Z", reason: "other" },
      ],
    }));
    await run(deps(db, ["ten_A"], T1, withCould));
    let doc = (await readBrandStrategyDoc(ctx, { db }))!;
    expect(doc.suggestion?.detail).toMatchObject({ kind: "measure_more", outcome: "key_actions" });
    expect(doc.suggestHolds).toEqual([{ kind: "measure_more", about: "visits", until: far, reason: "not_a_priority" }]);
    // December: Google Analytics now measures both, so the open one is replaced by the next kind missing.
    const measured = (kind: "visits" | "key_actions", measure: "ga4Sessions" | "ga4KeyEvents") =>
      ({ kind, state: "measured" as const, connectionId: "dcn_cccccccccccccccccccc", connectorId: "google-analytics", connector: "Google Analytics 4", measure, siteOnly: false, alsoConnected: [] });
    const dec = (): OutcomeRead => ({ ...WITH_COULD(), coverage: [WITH_COULD().coverage[0]!, measured("visits", "ga4Sessions"), measured("key_actions", "ga4KeyEvents"), WITH_COULD().coverage[3]!] });
    await run(deps(db, ["ten_A"], monthTickFrom("2027-01-02T00:00:00.000Z"), { outcomes: vi.fn(async () => dec()) }));
    doc = (await readBrandStrategyDoc(ctx, { db }))!;
    expect(doc.months.map((m) => m.month)).toEqual(["2026-12", "2026-11"]);
    expect(doc.suggestion).toMatchObject({ month: "2026-12", state: "open", detail: { kind: "measure_more", outcome: "ai_answers" } });
  });
});
