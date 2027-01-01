import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import { oneNumberOn } from "@/lib/results/testing/on";

// The scheduler's tick: journeys, then Competitors' checks with what is left of the request's time.
// Each job's code loads only when its branch runs (await import()); `loaded` records which loaded.
const loaded = vi.hoisted(() => new Set<string>());
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const runner = vi.hoisted(() => ({ runLifecycleTick: vi.fn(async () => ({ tenants: 2 })), drainLifecycleTenant: vi.fn(async () => ({})) }));
vi.mock("@/lib/lifecycle/runner", () => (loaded.add("journeys"), runner));
const waitlist = vi.hoisted(() => ({ runWaitlistTick: vi.fn(async () => null) }));
vi.mock("@/lib/lifecycle/waitlist/tick", () => (loaded.add("waitlist"), waitlist));
const competitors = vi.hoisted(() => ({ runCompetitorChecks: vi.fn(async () => ({ tenants: 1, advanced: 1, failed: 0, scanned: true })) }));
vi.mock("@/lib/competitors/tick", () => (loaded.add("competitors"), competitors));
const articles = vi.hoisted(() => ({ runArticleReads: vi.fn(async () => ({ tenants: 1, queued: 2, read: 1, failed: 0, skipped: 0 })) }));
vi.mock("@/lib/competitors/articleTick", () => (loaded.add("competitor-articles"), articles));
const publishers = vi.hoisted(() => ({
  runPublisherChecks: vi.fn(async () => ({ brands: 2, read: 1, due: 5, setups: 1, checks: 3, drained: 1, failed: 2, cleaned: 4, suggested: 1, suggestFailed: 1, scanned: true, heapDeltaMiB: 1.5 })),
}));
vi.mock("@/lib/publishers/tick", () => (loaded.add("publishers"), publishers));
const strategyCheck = vi.hoisted(() => ({ runStrategyChecks: vi.fn(async () => ({ brands: 2, open: 1, failed: 0 })) }));
vi.mock("@/lib/brandStrategy/check", () => (loaded.add("strategy-check"), strategyCheck));
const strategyMonth = vi.hoisted(() => ({ runStrategyMonths: vi.fn(async () => ({ brands: 1, kept: 1, held: 0, failed: 0 })) }));
vi.mock("@/lib/brandStrategy/month", () => (loaded.add("strategy-month"), strategyMonth));
const search = vi.hoisted(() => ({ runSearchSweeps: vi.fn(async () => ({ scanned: 1, indexed: 2 })) }));
vi.mock("@/lib/search/sweep", () => (loaded.add("search"), search));
const signals = vi.hoisted(() => ({ runSignals: vi.fn(async () => ({ tenants: 1, ready: 2, failed: 0, waiting: 1 })) }));
vi.mock("@/lib/signals/tick", () => (loaded.add("signals"), signals));
const autopilot = vi.hoisted(() => ({ runAutopilot: vi.fn(async () => ({ tenants: 1, started: 1, advanced: 2 })) }));
vi.mock("@/lib/autopilot/tick", () => (loaded.add("autopilot"), autopilot));
const liveWatch = vi.hoisted(() => ({ runLiveWatch: vi.fn(async () => ({ brands: 1, opened: 1, found: 0, approved: 0 })) }));
vi.mock("@/lib/content/blog/liveWatch", () => (loaded.add("live-watch"), liveWatch));
const freshness = vi.hoisted(() => ({ runFreshness: vi.fn(async () => ({ brands: 1, articles: 3, due: 1 })) }));
vi.mock("@/lib/content/blog/freshnessWatch", () => (loaded.add("freshness"), freshness));
const refresh = vi.hoisted(() => ({ runRefreshReviews: vi.fn(async () => ({ brands: 1, advanced: 2 })) }));
vi.mock("@/lib/content/blog/refreshReview", () => (loaded.add("refresh"), refresh));
const lane = vi.hoisted(() => ({ runConnectorsLane: vi.fn(async () => ({ brands: 2, connections: 1, days: 3, failed: 0, erased: 0, behindMin: 4 })) }));
vi.mock("@/lib/connectors/collect/tick", () => (loaded.add("connectors"), lane));
const loopsLane = vi.hoisted(() => ({ runLoopsLane: vi.fn(async () => ({ brands: 3, idle: 1, rows: 120, learned: 1, verdicts: 1, visited: [], reported: 0, late: 0, cells: 0, heapDeltaMiB: 2.5 })) }));
vi.mock("@/lib/loops/tick", () => (loaded.add("loops"), loopsLane));
const fieldErase = vi.hoisted(() => ({ runFieldErase: vi.fn(async () => ({ brands: 2, jobs: 1, pages: 3 })) }));
vi.mock("@/lib/settings/eraseArchived", () => (loaded.add("field-erase"), fieldErase));
const agentRecord = vi.hoisted(() => ({ runAgentRecordCatchUp: vi.fn(async () => ({ brands: 1, read: 4, closed: 2 })) }));
vi.mock("@/lib/agentRecord/catchUp", () => (loaded.add("agent-record"), agentRecord));
const raiseFollowups = vi.hoisted(() => ({ runRaiseFollowups: vi.fn(async () => ({ brands: 1, proposed: 2, acted: 0, cleared: 1, expired: 0 })) }));
vi.mock("@/lib/raise/pipeline/followupsTick", () => (loaded.add("raise-followups"), raiseFollowups));
const translations = vi.hoisted(() => ({ runTranslations: vi.fn(async () => ({ brands: 1, planned: 1, queued: 2, made: 2, failed: 0, capped: 0 })) }));
vi.mock("@/lib/i18n/translationsTick", () => (loaded.add("translations"), translations));
const bqAnonymise = vi.hoisted(() => ({
  runBqAnonymiseLane: vi.fn(async (_opts: { startedMs: number; deadlineMs: number }): Promise<unknown> => ({
    window: "2026-12-01T03",
    closing: false,
    tables: [{ region: "us", collection: "signups", state: "done", docs: 3, rows: 9, left: 0 }],
    docs: 3,
    rows: 9,
    left: 0,
  })),
}));
vi.mock("@/lib/analytics/anonymise", () => (loaded.add("bq-anonymise"), bqAnonymise));
const delivery = vi.hoisted(() => ({
  runDeliveryLane: vi.fn(async (_opts: { deadlineMs: number }): Promise<Record<string, unknown>> => ({
    regions: 3,
    tasks: 4,
    prs: 5,
    calls: 17,
    notModified: 6,
    slowedDown: 0,
    failedReads: 1,
    open: 3,
    deferred: 0,
    seeded: 0,
    regionsSkipped: [],
  })),
}));
vi.mock("@/lib/work/delivery/lane", () => (loaded.add("delivery"), delivery));
const shipPath = vi.hoisted(() => ({
  runShipPathLane: vi.fn(async (_opts: { deadlineMs: number }): Promise<Record<string, unknown>> => ({ regions: 2, repos: 1, tasks: 6, failedReads: 1, left: 0, regionsSkipped: [] })),
}));
vi.mock("@/lib/work/shipPath/run", () => (loaded.add("ship-path"), shipPath));
const resultWeeks = vi.hoisted(() => ({ RESULT_WEEKS_BUDGET_MS: 40_000, runResultWeeks: vi.fn(async () => ({ brands: 2, kept: 1, waiting: 1, failed: 0 })) }));
vi.mock("@/lib/results/tick", () => (loaded.add("result-weeks"), resultWeeks));
const workMoves = vi.hoisted(() => ({ finishWorkMoves: vi.fn(async (_opts: { deadlineMs: number }) => ({ brands: 0, tasks: 0, left: 0 })) }));
vi.mock("@/lib/work/moves", () => (loaded.add("work-moves"), workMoves));
const waitingScreens = vi.hoisted(() => ({ sweepWaitingScreens: vi.fn(async (_opts: { deadlineMs: number }) => 0) }));
vi.mock("@/lib/tenant/waitingScreens", () => (loaded.add("waiting-screens"), waitingScreens));
const sourceRepo = vi.hoisted(() => ({ readSourceRepo: vi.fn() }));
vi.mock("@/lib/work/delivery/sourceRepo", () => (loaded.add("source-repo"), sourceRepo));
// The clean-up runs for real over a fake account list; only its hourly gate and Auth are stubbed.
const rateLimit = vi.hoisted(() => ({ isRateLimited: vi.fn(async () => false) }));
vi.mock("@/lib/tenant/rateLimit", () => rateLimit);
const DAY = 86_400_000;
const accounts = vi.hoisted(() => ({
  listUsers: vi.fn(async (): Promise<{ users: unknown[]; pageToken?: string }> => ({ users: [] })),
  deleteUser: vi.fn(async () => {}),
}));
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => accounts }));
vi.mock("@/lib/auth/cleanup", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/cleanup")>();
  return { ...real, runAuthCleanup: vi.fn(real.runAuthCleanup) };
});
const cleanup = await import("@/lib/auth/cleanup");
const runAuthCleanup = vi.mocked(cleanup.runAuthCleanup);
const unconfirmed = (uid: string) => ({
  uid,
  email: `${uid}@example.com`,
  emailVerified: false,
  providerData: [{ providerId: "password" }],
  metadata: { creationTime: new Date(Date.now() - 8 * DAY).toUTCString() },
});

const { POST } = await import("./route");
/** What loading the route itself loaded: none of the jobs. */
const loadedWithTheRoute = [...loaded];

const machine = () => new Request("http://localhost/api/admin/lifecycle/tick", { method: "POST", headers: { "x-worker-secret": "s3cret-value-for-tests" } });

let log: MockInstance<typeof console.log>;
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("LIFECYCLE_WORKER_SECRET", "s3cret-value-for-tests");
  accounts.listUsers.mockResolvedValue({ users: [unconfirmed("u1")] });
  vi.spyOn(console, "info").mockImplementation(() => {});
  log = vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  log.mockRestore();
  vi.restoreAllMocks();
});

const tickLines = () => log.mock.calls.map(([line]) => String(line)).filter((line) => line.startsWith("[tick] "));
const jobLines = () => tickLines().filter((line) => /^\[tick\] [a-z-]+ \d+ms$/.test(line));
const memoryLines = () => tickLines().filter((line) => line.startsWith("[tick] memory MiB "));

describe("the lifecycle tick with Competitors", () => {
  it("is a no-op for the scheduler with everything off", async () => {
    const res = await POST(machine());
    expect(await res.json()).toEqual({ ok: true, skipped: "lifecycle_disabled" });
    expect(competitors.runCompetitorChecks).not.toHaveBeenCalled();
  });

  it("runs only Competitors' checks when only they are on, within the time left", async () => {
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    const before = Date.now();
    const res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, mode: "all_tenants", competitors: { advanced: 1 } });
    expect(runner.runLifecycleTick).not.toHaveBeenCalled();
    const [{ deadlineMs }] = competitors.runCompetitorChecks.mock.calls[0] as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(25_000 + 50);
  });

  it("runs the journeys first, and a failed check never fails the scheduler's call", async () => {
    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    competitors.runCompetitorChecks.mockRejectedValueOnce(new Error("boom"));
    const res = await POST(machine());
    expect(await res.json()).toMatchObject({ ok: true, tenants: 2, competitors: null });
  });

  it("never runs Competitors' checks for a signed-in admin", async () => {
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    session.getAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", role: "admin" });
    const res = await POST(new Request("http://localhost/api/admin/lifecycle/tick", { method: "POST" }));
    expect(res.status).toBe(404);
    expect(competitors.runCompetitorChecks).not.toHaveBeenCalled();
    expect(articles.runArticleReads).not.toHaveBeenCalled();
  });

  it("reads competitor articles beside the checks only with their switch on, within their own time", async () => {
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    await POST(machine());
    expect(articles.runArticleReads).not.toHaveBeenCalled();

    vi.stubEnv("COMPETITOR_ARTICLES_ENABLED", "true");
    const before = Date.now();
    const res = await POST(machine());
    expect(await res.json()).toMatchObject({ competitors: { advanced: 1 }, competitorArticles: { read: 1 } });
    const [{ deadlineMs }] = articles.runArticleReads.mock.calls[0] as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(40_000 + 50);
  });

  it("runs the weekly strategy check beside them only with its switch on, within its own time", async () => {
    for (const k of ["COMPETITORS_ENABLED", "COMPETITOR_ARTICLES_ENABLED", "BRAND_MAP_ENABLED", "BRAND_STRATEGY_ENABLED", "STRATEGY_COMPETITORS_ENABLED"]) vi.stubEnv(k, "true");
    expect(await (await POST(machine())).json()).not.toHaveProperty("strategyCheck");
    expect(strategyCheck.runStrategyChecks).not.toHaveBeenCalled();

    vi.stubEnv("STRATEGY_CHECK_ENABLED", "true");
    const before = Date.now();
    const res = await POST(machine());
    expect(await res.json()).toMatchObject({ competitors: { advanced: 1 }, strategyCheck: { brands: 2, open: 1 } });
    const [{ deadlineMs }] = strategyCheck.runStrategyChecks.mock.calls[0] as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(10_000 + 50);

    // A run that looked at no brand adds nothing to the answer, and one that fails never fails the call.
    strategyCheck.runStrategyChecks.mockResolvedValueOnce({ brands: 0, open: 0, failed: 0 });
    expect(await (await POST(machine())).json()).not.toHaveProperty("strategyCheck");
    strategyCheck.runStrategyChecks.mockRejectedValueOnce(new Error("boom"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const failed = await POST(machine());
      expect(failed.status).toBe(200);
      expect(await failed.json()).toMatchObject({ ok: true, competitors: { advanced: 1 } });
    } finally {
      warn.mockRestore();
    }
  });

  it("never fails the scheduler's call when the article reads fail", async () => {
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    vi.stubEnv("COMPETITOR_ARTICLES_ENABLED", "true");
    articles.runArticleReads.mockRejectedValueOnce(new Error("boom"));
    const res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, competitors: { advanced: 1 } });
  });

  it("collects finished Google lookups only with their switches on, within their own time, and never fails the call", async () => {
    vi.stubEnv("BRAND_SIGNALS_ENABLED", "true");
    let res = await POST(machine());
    expect(await res.json()).toEqual({ ok: true, skipped: "lifecycle_disabled" });
    expect(signals.runSignals).not.toHaveBeenCalled();

    vi.stubEnv("SIGNALS_DATAFORSEO_ENABLED", "true");
    const before = Date.now();
    res = await POST(machine());
    expect(await res.json()).toMatchObject({ ok: true, mode: "all_tenants", signals: { ready: 2 } });
    const [{ deadlineMs }] = signals.runSignals.mock.calls[0] as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(25_000 + 50);

    signals.runSignals.mockRejectedValueOnce(new Error("down"));
    res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).not.toHaveProperty("signals");
  });

  it("runs the article autopilot only with its switches on, within its own time", async () => {
    vi.stubEnv("BRAND_MAP_NEXT_UP_ENABLED", "true");
    let res = await POST(machine());
    expect(autopilot.runAutopilot).not.toHaveBeenCalled();
    vi.stubEnv("CREATE_ARTICLE_AUTOPILOT_ENABLED", "true");
    const before = Date.now();
    res = await POST(machine());
    expect(await res.json()).toMatchObject({ ok: true, autopilot: { advanced: 2 } });
    const [{ deadlineMs }] = autopilot.runAutopilot.mock.calls[0] as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(90_000 + 50);
  });

  it("runs connected data's lane with CONNECTORS_ENABLED alone, within its own time, and never fails the call", async () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    const before = Date.now();
    let res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, mode: "all_tenants", connectors: { brands: 2, days: 3 } });
    const [{ deadlineMs }] = lane.runConnectorsLane.mock.calls[0] as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(25_000 + 50);

    lane.runConnectorsLane.mockRejectedValueOnce(new Error("down"));
    res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).not.toHaveProperty("connectors");
  });

  it("still answers 200 with every switch off, and never runs the lane", async () => {
    vi.stubEnv("CONNECTORS_COLLECT_ENABLED", "true");
    const res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, skipped: "lifecycle_disabled" });
    expect(lane.runConnectorsLane).not.toHaveBeenCalled();
  });
});

describe("the tick's log lines", () => {
  it("logs one line per job that ran and one memory line, with no brand ids", async () => {
    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    vi.stubEnv("COMPETITOR_ARTICLES_ENABLED", "true");
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    const res = await POST(machine());
    expect(res.status).toBe(200);
    expect(jobLines().map((line) => line.split(" ")[1]).sort()).toEqual(["competitor-articles", "competitors", "connectors", "journeys"]);
    expect(memoryLines()).toHaveLength(1);
    expect(memoryLines()[0]).toMatch(/rss=[\d.]+ heapUsed=[\d.]+ heapTotal=[\d.]+ external=[\d.]+ arrayBuffers=[\d.]+$/);
    expect(tickLines()).toHaveLength(5);
    expect(tickLines().join("\n")).not.toMatch(/ten_|@/);
  });

  it("logs a job that failed too", async () => {
    vi.stubEnv("BRAND_SIGNALS_ENABLED", "true");
    vi.stubEnv("SIGNALS_DATAFORSEO_ENABLED", "true");
    signals.runSignals.mockRejectedValueOnce(new Error("down"));
    const res = await POST(machine());
    expect(res.status).toBe(200);
    expect(jobLines().map((line) => line.split(" ")[1])).toEqual(["signals"]);
    expect(memoryLines()).toHaveLength(1);
  });

  it("still logs the memory line when the journeys throw", async () => {
    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    runner.runLifecycleTick.mockRejectedValueOnce(new Error("boom"));
    await expect(POST(machine())).rejects.toThrow("boom");
    expect(jobLines().map((line) => line.split(" ")[1])).toEqual(["journeys"]);
    expect(memoryLines()).toHaveLength(1);
  });

  it("still answers 200 when the memory can't be read, and a journeys error still comes through", async () => {
    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    const memory = vi.spyOn(process, "memoryUsage").mockImplementation(() => {
      throw new Error("EMFILE: too many open files");
    });
    try {
      const res = await POST(machine());
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, tenants: 2 });
      expect(jobLines().map((line) => line.split(" ")[1])).toEqual(["journeys"]);
      expect(memoryLines()).toEqual([]);

      runner.runLifecycleTick.mockRejectedValueOnce(new Error("boom"));
      await expect(POST(machine())).rejects.toThrow("boom");
    } finally {
      memory.mockRestore();
    }
  });

  it("logs nothing when the scheduler's call has nothing to run, or for a signed-in admin", async () => {
    await POST(machine());
    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    session.getAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", role: "admin" });
    const res = await POST(new Request("http://localhost/api/admin/lifecycle/tick", { method: "POST" }));
    expect(res.status).toBe(200);
    expect(tickLines()).toEqual([]);
  });
});

describe("each job's code loads only when its switch is on", () => {
  /** Each job's module and its mock. */
  const JOB_MODULES: Array<[name: string, path: string, mock: object]> = [
    ["journeys", "@/lib/lifecycle/runner", runner],
    ["waitlist", "@/lib/lifecycle/waitlist/tick", waitlist],
    ["competitors", "@/lib/competitors/tick", competitors],
    ["competitor-articles", "@/lib/competitors/articleTick", articles],
    ["publishers", "@/lib/publishers/tick", publishers],
    ["strategy-check", "@/lib/brandStrategy/check", strategyCheck],
    ["strategy-month", "@/lib/brandStrategy/month", strategyMonth],
    ["search", "@/lib/search/sweep", search],
    ["signals", "@/lib/signals/tick", signals],
    ["autopilot", "@/lib/autopilot/tick", autopilot],
    ["live-watch", "@/lib/content/blog/liveWatch", liveWatch],
    ["freshness", "@/lib/content/blog/freshnessWatch", freshness],
    ["refresh", "@/lib/content/blog/refreshReview", refresh],
    ["connectors", "@/lib/connectors/collect/tick", lane],
    ["auth-cleanup", "@/lib/auth/cleanup", cleanup],
    ["loops", "@/lib/loops/tick", loopsLane],
    ["field-erase", "@/lib/settings/eraseArchived", fieldErase],
    ["agent-record", "@/lib/agentRecord/catchUp", agentRecord],
    ["raise-followups", "@/lib/raise/pipeline/followupsTick", raiseFollowups],
    ["translations", "@/lib/i18n/translationsTick", translations],
    ["bq-anonymise", "@/lib/analytics/anonymise", bqAnonymise],
    ["delivery", "@/lib/work/delivery/lane", delivery],
    ["ship-path", "@/lib/work/shipPath/run", shipPath],
    ["result-weeks", "@/lib/results/tick", resultWeeks],
    ["work-moves", "@/lib/work/moves", workMoves],
    ["waiting-screens", "@/lib/tenant/waitingScreens", waitingScreens],
  ];

  /**
   * A fresh copy of the route, with no job loaded yet. resetModules alone keeps a mocked module
   * once it has loaded, so each mock is registered again and records when it next loads.
   */
  async function freshRoute() {
    vi.resetModules();
    loaded.clear();
    for (const [name, path, mock] of JOB_MODULES) vi.doMock(path, () => (loaded.add(name), mock));
    return (await import("./route")).POST;
  }

  it("loads no job with the route itself", () => {
    expect(loadedWithTheRoute).toEqual([]);
  });

  it("still answers 200 with every switch off, and loads no job", async () => {
    const post = await freshRoute();
    const res = await post(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, skipped: "lifecycle_disabled" });
    expect([...loaded]).toEqual([]);
  });

  it("loads only the journeys with only the journeys on", async () => {
    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    const post = await freshRoute();
    const res = await post(machine());
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants", tenants: 2 });
    expect([...loaded]).toEqual(["journeys"]);
  });

  it("loads the publishers job only with PUBLISHERS_ENABLED and Competitors on, within its own 40 seconds, and logs its heap", async () => {
    vi.stubEnv("PUBLISHERS_ENABLED", "true");
    let post = await freshRoute();
    expect(await (await post(machine())).json()).toEqual({ ok: true, skipped: "lifecycle_disabled" });
    expect([...loaded]).not.toContain("publishers");
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    post = await freshRoute();
    const before = Date.now();
    const res = await post(machine());
    expect(await res.json()).toMatchObject({ ok: true, competitors: { advanced: 1 }, publishers: { brands: 2, checks: 3, cleaned: 4 } });
    expect([...loaded].sort()).toEqual(["competitors", "publishers"]);
    const [{ deadlineMs }] = publishers.runPublisherChecks.mock.calls.at(-1) as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(40_000 + 1000);
    const line = log.mock.calls.map(([l]) => String(l)).find((l) => l.startsWith("[tick] publishers "));
    expect(line).toMatch(/^\[tick\] publishers \d+ms brands=2 read=1 due=5 setups=1 checks=3 drained=1 cleaned=4 heapDeltaMiB=1.5$/);
    // With Suggested publishers on, their counts too, apart from the checks' failures.
    vi.stubEnv("PUBLISHER_SUGGEST_ENABLED", "true");
    log.mockClear();
    await (await freshRoute())(machine());
    const suggesting = log.mock.calls.map(([l]) => String(l)).find((l) => l.startsWith("[tick] publishers "));
    expect(suggesting).toMatch(/^\[tick\] publishers \d+ms brands=2 read=1 due=5 setups=1 checks=3 drained=1 cleaned=4 suggested=1 suggestFailed=1 heapDeltaMiB=1.5$/);
    vi.stubEnv("PUBLISHER_SUGGEST_ENABLED", "");
    // Off again: never loaded, and Competitors runs as before.
    vi.stubEnv("PUBLISHERS_ENABLED", "");
    post = await freshRoute();
    expect(await (await post(machine())).json()).not.toHaveProperty("publishers");
    expect([...loaded]).toEqual(["competitors"]);
  });

  it("never fails the scheduler's call when the publishers job fails", async () => {
    vi.stubEnv("COMPETITORS_ENABLED", "true");
    vi.stubEnv("PUBLISHERS_ENABLED", "true");
    publishers.runPublisherChecks.mockRejectedValueOnce(new Error("boom"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const post = await freshRoute();
      const res = await post(machine());
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, competitors: { advanced: 1 } });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("[publishers] tick failed: boom"));
    } finally {
      warn.mockRestore();
    }
  });

  it("loads the password account clean-up only with PASSWORD_SIGNIN_ENABLED on", async () => {
    vi.stubEnv("PASSWORD_SIGNIN_ENABLED", "true");
    const post = await freshRoute();
    const res = await post(machine());
    expect(await res.json()).toMatchObject({ ok: true, authCleanup: { mode: "log_only" } });
    expect([...loaded]).toEqual(["auth-cleanup"]);
  });

  it("loads the erase lane only with SETTINGS_ERASE_ENABLED and what it needs on, and moves jobs on within its budget", async () => {
    for (const n of ["SETTINGS_HISTORY_ENABLED", "AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED", "PLANS_ENABLED"]) vi.stubEnv(n, "true");
    let post = await freshRoute();
    await post(machine());
    expect([...loaded]).not.toContain("field-erase");
    vi.stubEnv("SETTINGS_ERASE_ENABLED", "true");
    post = await freshRoute();
    const before = Date.now();
    const res = await post(machine());
    expect(await res.json()).toMatchObject({ ok: true, fieldErase: { jobs: 1, pages: 3 } });
    expect([...loaded]).toContain("field-erase");
    const [{ deadlineMs }] = fieldErase.runFieldErase.mock.calls.at(-1) as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(20_000 + 1000);
  });

  it("loads only the agent record's catch-up with only AGENT_RECORD_ENABLED on, within its own budget", async () => {
    vi.stubEnv("AGENT_RECORD_ENABLED", "true");
    const post = await freshRoute();
    const before = Date.now();
    const res = await post(machine());
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants", agentRecord: { brands: 1, read: 4, closed: 2 } });
    expect([...loaded]).toEqual(["agent-record"]);
    const [{ deadlineMs }] = agentRecord.runAgentRecordCatchUp.mock.calls.at(-1) as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(15_000 + 1000);
  });

  it("runs the loops lane, the field erase, the strategy check and the agent record's catch-up side by side, each within its own budget", async () => {
    for (const n of [
      "LOOPS_ENABLED",
      "SETTINGS_HISTORY_ENABLED",
      "AUDIENCE_PERSON_LINKS_ENABLED",
      "AUDIENCE_ONE_VIEW_ENABLED",
      "ONTOLOGY_PERSON_IDS_ENABLED",
      "AUDIENCE_FIELDS_ENABLED",
      "PLANS_ENABLED",
      "SETTINGS_ERASE_ENABLED",
      "COMPETITORS_ENABLED",
      "COMPETITOR_ARTICLES_ENABLED",
      "BRAND_MAP_ENABLED",
      "BRAND_STRATEGY_ENABLED",
      "STRATEGY_COMPETITORS_ENABLED",
      "STRATEGY_CHECK_ENABLED",
      "AGENT_RECORD_ENABLED",
    ]) {
      vi.stubEnv(n, "true");
    }
    const post = await freshRoute();
    const before = Date.now();
    const res = await post(machine());
    expect(await res.json()).toMatchObject({
      ok: true,
      loops: { brands: 3, idle: 1, learned: 1, verdicts: 1 },
      fieldErase: { jobs: 1, pages: 3 },
      strategyCheck: { brands: 2, open: 1 },
      agentRecord: { brands: 1, read: 4, closed: 2 },
    });
    expect([...loaded]).toEqual(expect.arrayContaining(["loops", "field-erase", "strategy-check", "agent-record"]));
    const deadline = (fn: { mock: { calls: unknown[][] } }) => (fn.mock.calls.at(-1) as [{ deadlineMs: number }])[0].deadlineMs - before;
    expect(deadline(loopsLane.runLoopsLane)).toBeLessThanOrEqual(20_000 + 1000);
    expect(deadline(fieldErase.runFieldErase)).toBeLessThanOrEqual(20_000 + 1000);
    expect(deadline(strategyCheck.runStrategyChecks)).toBeLessThanOrEqual(10_000 + 1000);
    expect(deadline(agentRecord.runAgentRecordCatchUp)).toBeLessThanOrEqual(15_000 + 1000);
  });

  it("with LOOPS_ENABLED and image style versions off, never loads the loops lane while the others run", async () => {
    for (const n of ["SETTINGS_HISTORY_ENABLED", "AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED", "PLANS_ENABLED", "SETTINGS_ERASE_ENABLED", "AGENT_RECORD_ENABLED"]) {
      vi.stubEnv(n, "true");
    }
    const post = await freshRoute();
    const body = await (await post(machine())).json();
    expect(body).toMatchObject({ ok: true, fieldErase: { jobs: 1 }, agentRecord: { brands: 1 } });
    expect(body).not.toHaveProperty("loops");
    expect([...loaded]).toEqual(expect.arrayContaining(["agent-record", "field-erase"]));
    expect([...loaded]).not.toContain("loops");
    expect(loopsLane.runLoopsLane).not.toHaveBeenCalled();
  });

  it("loads the board's follow-ups lane only with RAISE_FOLLOWUPS_ENABLED and what it needs on, within its budget, never on an admin's own call", async () => {
    for (const n of ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED", "RAISE_PIPELINE_ENABLED"]) vi.stubEnv(n, "true");
    let post = await freshRoute();
    await post(machine());
    expect([...loaded]).not.toContain("raise-followups");
    vi.stubEnv("RAISE_FOLLOWUPS_ENABLED", "true");
    post = await freshRoute();
    const before = Date.now();
    const res = await post(machine());
    expect(await res.json()).toMatchObject({ ok: true, raiseFollowups: { brands: 1, proposed: 2 } });
    expect([...loaded]).toContain("raise-followups");
    expect(jobLines().some((l) => /^\[tick\] raise-followups \d+ms$/.test(l))).toBe(true);
    const [{ deadlineMs }] = raiseFollowups.runRaiseFollowups.mock.calls.at(-1) as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(15_000 + 1000);
    // A signed-in admin's call runs their own journeys only.
    raiseFollowups.runRaiseFollowups.mockClear();
    session.getAdminContext.mockResolvedValue({ tenantId: "ten_a", region: "us", source: "idtoken", userId: "u_admin", role: "admin" });
    post = await freshRoute();
    const own = await post(new Request("http://localhost/api/admin/lifecycle/tick", { method: "POST" }));
    expect(await own.json()).toMatchObject({ ok: true, mode: "tenant" });
    expect(raiseFollowups.runRaiseFollowups).not.toHaveBeenCalled();
  });

  it("loads the translations lane only with ASSET_TRANSLATIONS_ENABLED and what it needs on, within its budget, never on an admin's own call", async () => {
    for (const n of ["LANGUAGE_READERS_ENABLED", "CONTENT_LANGUAGE_ENABLED"]) vi.stubEnv(n, "true");
    vi.stubEnv("ASSET_TRANSLATIONS_ENABLED", "true");
    // The readers per language need the person records too: without them, no lane.
    let post = await freshRoute();
    await post(machine());
    expect([...loaded]).not.toContain("translations");
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    post = await freshRoute();
    const before = Date.now();
    const res = await post(machine());
    expect(await res.json()).toMatchObject({ ok: true, translations: { brands: 1, made: 2 } });
    expect(jobLines().some((l) => /^\[tick\] translations \d+ms$/.test(l))).toBe(true);
    const [{ deadlineMs }] = translations.runTranslations.mock.calls.at(-1) as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(95_000 + 1000);
    translations.runTranslations.mockClear();
    session.getAdminContext.mockResolvedValue({ tenantId: "ten_a", region: "us", source: "idtoken", userId: "u_admin", role: "admin" });
    post = await freshRoute();
    const own = await post(new Request("http://localhost/api/admin/lifecycle/tick", { method: "POST" }));
    expect(await own.json()).toMatchObject({ ok: true, mode: "tenant" });
    expect(translations.runTranslations).not.toHaveBeenCalled();
  });

  it("loads the BigQuery mirror's anonymising lane only with BQ_ANONYMISE_DELETED_ENABLED on, with the tick's start and its own budget, whatever ANALYTICS_BQ_ENABLED says, never on an admin's own call", async () => {
    vi.stubEnv("ANALYTICS_BQ_ENABLED", "true");
    let post = await freshRoute();
    expect(await (await post(machine())).json()).toEqual({ ok: true, skipped: "lifecycle_disabled" });
    expect([...loaded]).toEqual([]);
    vi.stubEnv("ANALYTICS_BQ_ENABLED", "false");
    vi.stubEnv("BQ_ANONYMISE_DELETED_ENABLED", "true");
    post = await freshRoute();
    const before = Date.now();
    const res = await post(machine());
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants", bqAnonymise: { window: "2026-12-01T03", docs: 3, rows: 9, left: 0 } });
    expect([...loaded]).toEqual(["bq-anonymise"]);
    expect(jobLines().some((l) => /^\[tick\] bq-anonymise \d+ms$/.test(l))).toBe(true);
    const [{ deadlineMs, startedMs }] = bqAnonymise.runBqAnonymiseLane.mock.calls.at(-1) as unknown as [{ deadlineMs: number; startedMs: number }];
    expect(startedMs).toBeGreaterThanOrEqual(before);
    expect(startedMs).toBeLessThanOrEqual(Date.now());
    expect(deadlineMs - startedMs).toBeLessThanOrEqual(100_000 + 1000);
    expect(deadlineMs - startedMs).toBeGreaterThan(95_000);
    // Outside its slot it adds nothing, and a failure never fails the call.
    bqAnonymise.runBqAnonymiseLane.mockResolvedValueOnce(null);
    expect(await (await post(machine())).json()).toEqual({ ok: true, mode: "all_tenants" });
    bqAnonymise.runBqAnonymiseLane.mockRejectedValueOnce(new Error("boom"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const failed = await post(machine());
      expect(failed.status).toBe(200);
      expect(await failed.json()).toEqual({ ok: true, mode: "all_tenants" });
    } finally {
      warn.mockRestore();
    }
    bqAnonymise.runBqAnonymiseLane.mockClear();
    session.getAdminContext.mockResolvedValue({ tenantId: "ten_a", region: "us", source: "idtoken", userId: "u_admin", role: "admin" });
    post = await freshRoute();
    const own = await post(new Request("http://localhost/api/admin/lifecycle/tick", { method: "POST" }));
    expect(own.status).toBe(404);
    expect(bqAnonymise.runBqAnonymiseLane).not.toHaveBeenCalled();
  });

  it("loads the week of a brand's one number only with BRAND_RESULT_ENABLED, within its own 40 s, told when the tick began", async () => {
    let post = await freshRoute();
    expect(await (await post(machine())).json()).toEqual({ ok: true, skipped: "lifecycle_disabled" });
    expect([...loaded]).toEqual([]);
    oneNumberOn();
    post = await freshRoute();
    const before = Date.now();
    const res = await post(machine());
    const after = Date.now();
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants", resultWeeks: { brands: 2, kept: 1, waiting: 1, failed: 0 } });
    expect([...loaded]).toEqual(["result-weeks"]);
    expect(jobLines().some((l) => /^\[tick\] result-weeks \d+ms$/.test(l))).toBe(true);
    const [{ deadlineMs, startedMs }] = resultWeeks.runResultWeeks.mock.calls.at(-1) as unknown as [{ deadlineMs: number; startedMs: number }];
    expect(startedMs).toBeGreaterThanOrEqual(before);
    expect(startedMs).toBeLessThanOrEqual(after);
    expect(deadlineMs - before).toBeLessThanOrEqual(40_000 + 1000);
    expect(deadlineMs - before).toBeGreaterThan(35_000);
    // After journeys that took 80 s it has what is left of the tick's 105, not 40 s more.
    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    runner.runLifecycleTick.mockImplementationOnce(async () => {
      const late = Date.now() + 80_000;
      vi.spyOn(Date, "now").mockImplementation(() => late);
      return { tenants: 2 };
    });
    await post(machine());
    const last = resultWeeks.runResultWeeks.mock.calls.at(-1) as unknown as [{ deadlineMs: number; startedMs: number }];
    expect(last[0].deadlineMs - last[0].startedMs).toBe(105_000);
    vi.mocked(Date.now).mockRestore();
    vi.stubEnv("LIFECYCLE_ENABLED", "");
    // A run that looked at no brand adds nothing, one that fails never fails the call, and a person's call never runs it.
    resultWeeks.runResultWeeks.mockResolvedValueOnce({ brands: 0, kept: 0, waiting: 0, failed: 0 });
    expect(await (await post(machine())).json()).toEqual({ ok: true, mode: "all_tenants" });
    resultWeeks.runResultWeeks.mockRejectedValueOnce(new Error("boom"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect((await post(machine())).status).toBe(200);
      expect(warn.mock.calls.some(([line]) => String(line).startsWith("[result-weeks] tick failed: "))).toBe(true);
    } finally {
      warn.mockRestore();
    }
    const runs = resultWeeks.runResultWeeks.mock.calls.length;
    session.getAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", role: "admin" });
    expect((await post(new Request("http://localhost/api/admin/lifecycle/tick", { method: "POST" }))).status).toBe(404);
    expect(resultWeeks.runResultWeeks.mock.calls.length).toBe(runs);
  });

  it("loads How it went's monthly look only with STRATEGY_RESULTS_ENABLED and the strategy on, within its own 25 s budget, whatever Competitors says", async () => {
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    vi.stubEnv("BRAND_STRATEGY_ENABLED", "true");
    let post = await freshRoute();
    expect(await (await post(machine())).json()).toEqual({ ok: true, skipped: "lifecycle_disabled" });
    expect([...loaded]).toEqual([]);
    vi.stubEnv("STRATEGY_RESULTS_ENABLED", "true");
    post = await freshRoute();
    const before = Date.now();
    const res = await post(machine());
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants", strategyMonth: { brands: 1, kept: 1, held: 0, failed: 0 } });
    expect([...loaded]).toEqual(["strategy-month"]);
    expect(jobLines().some((l) => /^\[tick\] strategy-month \d+ms$/.test(l))).toBe(true);
    const [{ deadlineMs }] = strategyMonth.runStrategyMonths.mock.calls.at(-1) as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(25_000 + 1000);
    expect(deadlineMs - before).toBeGreaterThan(20_000);
    // A run that looked at no brand adds nothing, and one that fails never fails the call.
    strategyMonth.runStrategyMonths.mockResolvedValueOnce({ brands: 0, kept: 0, held: 0, failed: 0 });
    expect(await (await post(machine())).json()).toEqual({ ok: true, mode: "all_tenants" });
    strategyMonth.runStrategyMonths.mockRejectedValueOnce(new Error("boom"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const failed = await post(machine());
      expect(failed.status).toBe(200);
    } finally {
      warn.mockRestore();
    }
    // Off with the strategy off, whatever its own switch says.
    vi.stubEnv("BRAND_STRATEGY_ENABLED", "false");
    post = await freshRoute();
    await post(machine());
    expect([...loaded]).toEqual([]);
  });

  it("loads Work's delivery lane only with WORK_DELIVERY_ENABLED and Work on, never on an admin's own call", async () => {
    vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
    let post = await freshRoute();
    expect(await (await post(machine())).json()).toEqual({ ok: true, skipped: "lifecycle_disabled" });
    expect([...loaded]).toEqual([]);

    vi.stubEnv("WORK_ENABLED", "true");
    post = await freshRoute();
    await post(machine());
    expect([...loaded]).toEqual(["delivery"]);

    session.getAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", role: "admin" });
    post = await freshRoute();
    const admin = await post(new Request("http://localhost/api/admin/lifecycle/tick", { method: "POST" }));
    expect(admin.status).toBe(404);
    expect([...loaded]).toEqual([]);
  });

  it("loads How you ship's daily run only with WORK_SHIP_PATH_ENABLED and Work on", async () => {
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "true");
    let post = await freshRoute();
    expect(await (await post(machine())).json()).toEqual({ ok: true, skipped: "lifecycle_disabled" });
    expect([...loaded]).toEqual([]);
    vi.stubEnv("WORK_ENABLED", "true");
    post = await freshRoute();
    await post(machine());
    expect([...loaded]).toEqual(["ship-path"]);
  });

  it("finishes brand moves with only PLANS_ENABLED on, Work's switch or not, and never on an admin's own call", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    let post = await freshRoute();
    const before = Date.now();
    expect(await (await post(machine())).json()).toEqual({ ok: true, mode: "all_tenants" });
    expect([...loaded]).toEqual(["work-moves"]);
    const [{ deadlineMs }] = workMoves.finishWorkMoves.mock.calls[0]!;
    expect(deadlineMs - before).toBeLessThanOrEqual(20_000 + 50);

    // Its counts, once a brand had something left behind; a failure never fails the call.
    workMoves.finishWorkMoves.mockResolvedValueOnce({ brands: 1, tasks: 3, left: 0 });
    expect(await (await post(machine())).json()).toEqual({ ok: true, mode: "all_tenants", workMoves: { brands: 1, tasks: 3, left: 0 } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    workMoves.finishWorkMoves.mockRejectedValueOnce(new Error("boom"));
    expect((await post(machine())).status).toBe(200);
    expect(warn.mock.calls.map(([line]) => String(line))).toEqual(["[work-moves] tick failed: boom"]);

    session.getAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", role: "admin" });
    post = await freshRoute();
    expect((await post(new Request("http://localhost/api/admin/lifecycle/tick", { method: "POST" }))).status).toBe(404);
    expect([...loaded]).toEqual([]);
  });

  it("keeps brand moves inside the tick's own time, however late in it they start", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    const post = await freshRoute();
    // The clock is read as the tick begins, and 95 seconds have gone by the next time.
    const began = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValueOnce(began).mockReturnValue(began + 95_000);
    try {
      expect((await post(machine())).status).toBe(200);
    } finally {
      clock.mockRestore();
    }
    expect(workMoves.finishWorkMoves).toHaveBeenLastCalledWith({ deadlineMs: began + 105_000 });
  });

  it("deletes the pictures nobody kept about hourly, with every switch off, and never on an admin's own call", async () => {
    const TICK_MS = 120_000;
    const from = Math.ceil(Date.now() / (30 * TICK_MS)) * 30 * TICK_MS;
    const post = await freshRoute();
    vi.useFakeTimers({ toFake: ["Date"] });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const ticks = async () => {
        const ran: number[] = [];
        for (let tick = 0; tick < 60; tick++) {
          vi.setSystemTime(from + tick * TICK_MS);
          waitingScreens.sweepWaitingScreens.mockClear();
          expect((await post(machine())).status).toBe(200);
          if (waitingScreens.sweepWaitingScreens.mock.calls.length) ran.push(tick);
        }
        return ran;
      };
      // A copy with nowhere to keep files has none of them.
      expect(await ticks()).toEqual([]);
      expect([...loaded]).toEqual([]);
      vi.stubEnv("EMAIL_ASSET_BUCKET", "example-assets");
      expect(await ticks()).toEqual([17, 47]);
      expect([...loaded]).toEqual(["waiting-screens"]);

      vi.setSystemTime(from + 17 * TICK_MS);
      waitingScreens.sweepWaitingScreens.mockResolvedValueOnce(3);
      expect(await (await post(machine())).json()).toEqual({ ok: true, mode: "all_tenants", waitingScreens: 3 });
      expect(waitingScreens.sweepWaitingScreens).toHaveBeenLastCalledWith({ deadlineMs: from + 17 * TICK_MS + 15_000 });
      waitingScreens.sweepWaitingScreens.mockRejectedValueOnce(new Error("boom"));
      expect((await post(machine())).status).toBe(200);
      expect(warn.mock.calls.map(([line]) => String(line))).toContain("[waiting-screens] tick failed: boom");

      waitingScreens.sweepWaitingScreens.mockClear();
      session.getAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", role: "admin" });
      expect((await post(new Request("http://localhost/api/admin/lifecycle/tick", { method: "POST" }))).status).toBe(404);
      expect(waitingScreens.sweepWaitingScreens).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it("loads only the connected data lane with only CONNECTORS_ENABLED on", async () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    const post = await freshRoute();
    await post(machine());
    expect([...loaded]).toEqual(["connectors"]);
  });

  it("runs brand search's check and Found live from their own code when on", async () => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_PAGES_ENABLED", "true");
    vi.stubEnv("BLOG_LIVE_WATCH_ENABLED", "true");
    const post = await freshRoute();
    const before = Date.now();
    const res = await post(machine());
    expect(await res.json()).toMatchObject({ ok: true, search: { scanned: 1 }, liveWatch: { brands: 1 } });
    expect(new Set(loaded)).toEqual(new Set(["search", "live-watch"]));
    const [{ deadlineMs: searchDeadline, startedMs }] = search.runSearchSweeps.mock.calls[0] as unknown as [{ deadlineMs: number; startedMs: number }];
    expect(searchDeadline - before).toBeLessThanOrEqual(30_000 + 50);
    // Its check and family turns are judged when the tick began, not when its job starts.
    expect(startedMs).toBeGreaterThanOrEqual(before);
    expect(startedMs).toBeLessThanOrEqual(searchDeadline - 30_000);
    const [{ deadlineMs: watchDeadline }] = liveWatch.runLiveWatch.mock.calls[0] as unknown as [{ deadlineMs: number }];
    expect(watchDeadline - before).toBeLessThanOrEqual(25_000 + 50);
  });

  it("runs article freshness from its own code only with its switches on, within its own time", async () => {
    vi.stubEnv("BLOG_DATES_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_PAGES_ENABLED", "true");
    vi.stubEnv("BLOG_FRESHNESS_ENABLED", "true");
    const post = await freshRoute();
    const before = Date.now();
    const res = await post(machine());
    expect(await res.json()).toMatchObject({ ok: true, freshness: { brands: 1, due: 1 } });
    expect([...loaded]).toEqual(["freshness"]);
    const [{ deadlineMs }] = freshness.runFreshness.mock.calls[0] as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(20_000 + 50);
    expect(jobLines().map((line) => line.split(" ")[1])).toEqual(["freshness"]);
  });

  it("moves refresh reviews from their own code only with their switch on, within their own time", async () => {
    for (const k of ["BLOG_DATES_ENABLED", "BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BLOG_FRESHNESS_ENABLED", "BLOG_REFRESH_ENABLED"]) vi.stubEnv(k, "true");
    const post = await freshRoute();
    const before = Date.now();
    const res = await post(machine());
    expect(await res.json()).toMatchObject({ ok: true, refresh: { brands: 1, advanced: 2 } });
    expect([...loaded].sort()).toEqual(["freshness", "refresh"]);
    const [{ deadlineMs }] = refresh.runRefreshReviews.mock.calls[0] as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(90_000 + 50);
  });

  it("never fails the scheduler's call when article freshness fails", async () => {
    vi.stubEnv("BLOG_DATES_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_ENABLED", "true");
    vi.stubEnv("BRAND_MAP_PAGES_ENABLED", "true");
    vi.stubEnv("BLOG_FRESHNESS_ENABLED", "true");
    freshness.runFreshness.mockRejectedValueOnce(new Error("boom"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const post = await freshRoute();
      const res = await post(machine());
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, mode: "all_tenants" });
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("[freshness] tick failed: boom"));
    } finally {
      warn.mockRestore();
    }
  });

  it("loads every job that is on, and starts the others only once the journeys are done", async () => {
    for (const name of [
      "LIFECYCLE_ENABLED",
      "COMPETITORS_ENABLED",
      "COMPETITOR_ARTICLES_ENABLED",
      "SEARCH_INDEX_ENABLED",
      "BRAND_SIGNALS_ENABLED",
      "SIGNALS_DATAFORSEO_ENABLED",
      "BRAND_MAP_NEXT_UP_ENABLED",
      "CREATE_ARTICLE_AUTOPILOT_ENABLED",
      "BRAND_MAP_ENABLED",
      "BRAND_MAP_PAGES_ENABLED",
      "BLOG_LIVE_WATCH_ENABLED",
      "CONNECTORS_ENABLED",
    ]) {
      vi.stubEnv(name, "true");
    }
    const order: string[] = [];
    runner.runLifecycleTick.mockImplementationOnce(async () => {
      order.push("journeys started");
      await new Promise((r) => setTimeout(r, 5));
      order.push("journeys done");
      return { tenants: 2 };
    });
    search.runSearchSweeps.mockImplementationOnce(async () => (order.push("search"), { scanned: 1, indexed: 2 }));
    lane.runConnectorsLane.mockImplementationOnce(async () => (order.push("connectors"), { brands: 2, connections: 1, days: 3, failed: 0, erased: 0, behindMin: 4 }));
    const post = await freshRoute();
    const res = await post(machine());
    expect(await res.json()).toMatchObject({
      ok: true,
      tenants: 2,
      competitors: { advanced: 1 },
      competitorArticles: { read: 1 },
      search: { scanned: 1 },
      signals: { ready: 2 },
      autopilot: { advanced: 2 },
      liveWatch: { brands: 1 },
      connectors: { brands: 2 },
    });
    expect(new Set(loaded)).toEqual(
      new Set(["journeys", "competitors", "competitor-articles", "search", "signals", "autopilot", "live-watch", "connectors"]),
    );
    expect(order.slice(0, 2)).toEqual(["journeys started", "journeys done"]);
    expect(order).toContain("search");
    expect(order).toContain("connectors");
  });

  it("starts the BigQuery anonymising lane beside the journeys, not after them", async () => {
    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    vi.stubEnv("BQ_ANONYMISE_DELETED_ENABLED", "true");
    const order: string[] = [];
    runner.runLifecycleTick.mockImplementationOnce(async () => {
      order.push("journeys started");
      await new Promise((r) => setTimeout(r, 5));
      order.push("journeys done");
      return { tenants: 2 };
    });
    bqAnonymise.runBqAnonymiseLane.mockImplementationOnce(async () => (order.push("bq-anonymise"), null));
    const post = await freshRoute();
    const res = await post(machine());
    expect(await res.json()).toMatchObject({ ok: true, tenants: 2 });
    expect(order.indexOf("bq-anonymise")).toBeLessThan(order.indexOf("journeys done"));
  });

  it("never fails the scheduler's call when a job's code fails to load", async () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const post = await freshRoute();
    vi.doMock("@/lib/connectors/collect/tick", () => {
      throw new Error("load failed");
    });
    try {
      const res = await post(machine());
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, mode: "all_tenants" });
      expect(warn.mock.calls.map(([line]) => String(line)).some((line) => line.startsWith("[connectors] tick failed: "))).toBe(true);
      expect(lane.runConnectorsLane).not.toHaveBeenCalled();
    } finally {
      vi.doMock("@/lib/connectors/collect/tick", () => (loaded.add("connectors"), lane));
      warn.mockRestore();
    }
  });

  it("loads a signed-in admin's journeys only when they are on", async () => {
    vi.stubEnv("WAITLIST_ENGINE_ENABLED", "true");
    session.getAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", role: "admin" });
    const post = await freshRoute();
    const res = await post(new Request("http://localhost/api/admin/lifecycle/tick", { method: "POST" }));
    expect(await res.json()).toEqual({ ok: true, mode: "tenant" });
    expect([...loaded]).toEqual(["waitlist"]);
    expect(waitlist.runWaitlistTick).toHaveBeenCalledTimes(1);
    expect(runner.drainLifecycleTenant).not.toHaveBeenCalled();
  });
});

describe("the lifecycle tick with the password account clean-up", () => {
  const admin = () => new Request("http://localhost/api/admin/lifecycle/tick", { method: "POST" });

  it("with PASSWORD_SIGNIN_ENABLED off, behaves exactly as before: no gate, no account read", async () => {
    vi.stubEnv("PASSWORD_CLEANUP_DELETE_ENABLED", "true");
    let res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, skipped: "lifecycle_disabled" });

    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    res = await POST(machine());
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants", tenants: 2 });

    vi.stubEnv("LIFECYCLE_ENABLED", "false");
    res = await POST(admin());
    expect(res.status).toBe(404);

    expect(runAuthCleanup).not.toHaveBeenCalled();
    expect(rateLimit.isRateLimited).not.toHaveBeenCalled();
    expect(accounts.listUsers).not.toHaveBeenCalled();
    expect(accounts.deleteUser).not.toHaveBeenCalled();
  });

  it("runs the clean-up for the scheduler with only PASSWORD_SIGNIN_ENABLED on, within its own time", async () => {
    vi.stubEnv("PASSWORD_SIGNIN_ENABLED", "true");
    const before = Date.now();
    const res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, mode: "all_tenants", authCleanup: { mode: "log_only", wouldDelete: 1, deleted: 0 } });
    expect(runner.runLifecycleTick).not.toHaveBeenCalled();
    expect(rateLimit.isRateLimited).toHaveBeenCalledWith("auth-cleanup", { prefix: "auth-cleanup-run", burstLimit: 1, hourlyLimit: 1 });
    expect(accounts.deleteUser).not.toHaveBeenCalled();
    const [{ deadlineMs }] = runAuthCleanup.mock.calls[0]!;
    expect(deadlineMs - before).toBeLessThanOrEqual(10_000 + 50);
  });

  it("deletes only with the deletion switch on too", async () => {
    vi.stubEnv("PASSWORD_SIGNIN_ENABLED", "true");
    vi.stubEnv("PASSWORD_CLEANUP_DELETE_ENABLED", "true");
    const res = await POST(machine());
    expect(await res.json()).toMatchObject({ authCleanup: { mode: "delete", deleted: 1 } });
    expect(accounts.deleteUser).toHaveBeenCalledWith("u1");
  });

  it("runs at most once an hour: another instance's run this hour skips it", async () => {
    vi.stubEnv("PASSWORD_SIGNIN_ENABLED", "true");
    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    rateLimit.isRateLimited.mockResolvedValueOnce(true);
    const res = await POST(machine());
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants", tenants: 2 });
    expect(accounts.listUsers).not.toHaveBeenCalled();
  });

  it("runs beside the journeys and never fails them", async () => {
    vi.stubEnv("PASSWORD_SIGNIN_ENABLED", "true");
    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    runAuthCleanup.mockRejectedValueOnce(new Error("boom"));
    let res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants", tenants: 2 });

    accounts.listUsers.mockRejectedValueOnce(Object.assign(new Error("down"), { code: "auth/internal-error" }));
    res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, tenants: 2, authCleanup: { error: "auth/internal-error" } });
  });

  it("never runs for a signed-in admin", async () => {
    vi.stubEnv("PASSWORD_SIGNIN_ENABLED", "true");
    let res = await POST(admin());
    expect(res.status).toBe(404);

    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    session.getAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", role: "admin" });
    res = await POST(admin());
    expect(await res.json()).toMatchObject({ ok: true, mode: "tenant" });
    expect(runAuthCleanup).not.toHaveBeenCalled();
    expect(accounts.listUsers).not.toHaveBeenCalled();
  });
});

describe("the lifecycle tick with the learning loops lane", () => {
  /** Image style versions on (isImageStyleVersionsOn). */
  const versionsOn = () => {
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "true");
  };

  it("runs the lane for the scheduler with only image style versions on, within its own time", async () => {
    versionsOn();
    const before = Date.now();
    const res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants", loops: { brands: 3, idle: 1, learned: 1, verdicts: 1 } });
    expect(runner.runLifecycleTick).not.toHaveBeenCalled();
    const [{ deadlineMs }] = loopsLane.runLoopsLane.mock.calls[0] as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(20_000 + 50);
    expect(tickLines().some((line) => /^\[tick\] loops \d+ms brands=3 rows=120 heapDeltaMiB=2\.5$/.test(line))).toBe(true);
  });

  it("runs the lane for the scheduler with only LOOPS_ENABLED on, and says how many brand weeks it reported", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    loopsLane.runLoopsLane.mockResolvedValueOnce({ brands: 5, idle: 0, rows: 0, learned: 0, verdicts: 0, visited: [], reported: 5, late: 0, cells: 12, heapDeltaMiB: 1 });
    const res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants", loops: { brands: 5, idle: 0, learned: 0, verdicts: 0, reported: 5 } });
    expect(runner.runLifecycleTick).not.toHaveBeenCalled();
    expect(loopsLane.runLoopsLane).toHaveBeenCalledTimes(1);
  });

  it("runs the lane with only the weekly retro and Work on, passing the tick's end and this copy's repo reader, and says the retro's week", async () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("LOOPS_RETRO_ENABLED", "true");
    loopsLane.runLoopsLane.mockResolvedValueOnce({ brands: 0, idle: 0, rows: 0, learned: 0, verdicts: 0, visited: [], reported: 0, late: 0, cells: 0, heapDeltaMiB: 0.4, retro: "2026-W47" } as never);
    const before = Date.now();
    const res = await POST(machine());
    expect(res.status).toBe(200);
    expect(loopsLane.runLoopsLane).toHaveBeenCalledTimes(1);
    const [opts, deps] = loopsLane.runLoopsLane.mock.calls[0] as unknown as [{ deadlineMs: number; tickEndMs: number; budgetMs: number }, { readSourceRepo: unknown }];
    expect(opts.tickEndMs - before).toBeLessThanOrEqual(105_000 + 50);
    expect(opts.tickEndMs - before).toBeGreaterThan(100_000);
    expect(opts.budgetMs).toBe(20_000);
    expect(deps.readSourceRepo).toBe(sourceRepo.readSourceRepo);
    expect(tickLines().some((line) => /^\[tick\] loops \d+ms brands=0 rows=0 heapDeltaMiB=0\.4 retro=2026-W47$/.test(line))).toBe(true);
  });

  it("says retro=none when the retro wrote nothing, and passes no repo reader with the retro off", async () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("LOOPS_RETRO_ENABLED", "true");
    loopsLane.runLoopsLane.mockResolvedValueOnce({ brands: 0, idle: 0, rows: 0, learned: 0, verdicts: 0, visited: [], reported: 0, late: 0, cells: 0, heapDeltaMiB: 0, retro: null } as never);
    await POST(machine());
    expect(tickLines().some((line) => / retro=none$/.test(line))).toBe(true);
    vi.stubEnv("LOOPS_RETRO_ENABLED", "");
    vi.stubEnv("LOOPS_ENABLED", "true");
    await POST(machine());
    const [, deps] = loopsLane.runLoopsLane.mock.calls[1] as unknown as [unknown, { readSourceRepo: unknown }];
    expect(deps.readSourceRepo).toBeUndefined();
  });

  it("never fails the scheduler's call when the lane fails, and never runs for a signed-in admin", async () => {
    versionsOn();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    loopsLane.runLoopsLane.mockRejectedValueOnce(new Error("boom"));
    const res = await POST(machine());
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants" });
    expect(warn.mock.calls.some(([line]) => String(line).startsWith("[loops] tick failed: "))).toBe(true);

    session.getAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", role: "admin" });
    const admin = await POST(new Request("http://localhost/api/admin/lifecycle/tick", { method: "POST" }));
    expect(admin.status).toBe(404);
    expect(loopsLane.runLoopsLane).toHaveBeenCalledTimes(1);
  });
});

describe("the lifecycle tick with Work's delivery lane", () => {
  it("runs the lane for the scheduler with only WORK_ENABLED and WORK_DELIVERY_ENABLED on, within its own 15 seconds", async () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
    const before = Date.now();
    const res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants", delivery: { regions: 3, tasks: 4, prs: 5, calls: 17, failed: 1, open: 3 } });
    expect(runner.runLifecycleTick).not.toHaveBeenCalled();
    const [{ deadlineMs }] = delivery.runDeliveryLane.mock.calls[0] as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(15_000 + 50);
    expect(tickLines().some((line) => /^\[tick\] delivery \d+ms prs=5 calls=17 notModified=6 failed=1 open=3$/.test(line))).toBe(true);
  });

  it("adds nothing to the answer or the line off its tick, and never fails the call when the lane fails", async () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
    delivery.runDeliveryLane.mockResolvedValueOnce({ regions: 0, tasks: 0, prs: 0, calls: 0, notModified: 0, slowedDown: 0, failedReads: 0, open: 0, deferred: 0, seeded: 0, regionsSkipped: [], skipped: "tick" });
    expect(await (await POST(machine())).json()).toEqual({ ok: true, mode: "all_tenants" });
    expect(jobLines()).toEqual([expect.stringMatching(/^\[tick\] delivery \d+ms$/)]);

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    delivery.runDeliveryLane.mockRejectedValueOnce(new Error("boom"));
    const res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants" });
    expect(warn.mock.calls.some(([line]) => String(line).startsWith("[delivery] tick failed: "))).toBe(true);
  });

  it("stays dark with WORK_DELIVERY_ENABLED on but Work off", async () => {
    vi.stubEnv("WORK_DELIVERY_ENABLED", "true");
    expect(await (await POST(machine())).json()).toEqual({ ok: true, skipped: "lifecycle_disabled" });
    expect(delivery.runDeliveryLane).not.toHaveBeenCalled();
  });
});

describe("the lifecycle tick with How you ship's daily run", () => {
  const on = () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "true");
  };

  it("runs for the scheduler with only WORK_ENABLED and WORK_SHIP_PATH_ENABLED on, within its own 30 seconds", async () => {
    on();
    const before = Date.now();
    const res = await POST(machine());
    expect(res.status).toBe(200);
    // It needs no delivery lane, which stays off with its own switch.
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants", shipPath: { regions: 2, repos: 1, tasks: 6, failed: 1, left: 0 } });
    expect(delivery.runDeliveryLane).not.toHaveBeenCalled();
    const [{ deadlineMs }] = shipPath.runShipPathLane.mock.calls[0] as unknown as [{ deadlineMs: number }];
    expect(deadlineMs - before).toBeLessThanOrEqual(30_000 + 50);
    expect(tickLines().some((line) => /^\[tick\] ship-path \d+ms repos=1 tasks=6 failed=1 left=0$/.test(line))).toBe(true);
  });

  it("adds nothing to the answer or the line when there is nothing to do, and never fails the call when the run fails", async () => {
    on();
    for (const skipped of ["tick", "done"]) {
      log.mockClear();
      shipPath.runShipPathLane.mockResolvedValueOnce({ regions: 0, repos: 0, tasks: 0, failedReads: 0, left: 0, regionsSkipped: [], skipped });
      expect(await (await POST(machine())).json()).toEqual({ ok: true, mode: "all_tenants" });
      expect(jobLines()).toEqual([expect.stringMatching(/^\[tick\] ship-path \d+ms$/)]);
    }
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    shipPath.runShipPathLane.mockRejectedValueOnce(new Error("boom"));
    const res = await POST(machine());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, mode: "all_tenants" });
    expect(warn.mock.calls.some(([line]) => String(line).startsWith("[ship-path] tick failed: "))).toBe(true);
  });

  it("stays dark with its switch off or Work off, and never runs for a signed-in admin", async () => {
    vi.stubEnv("WORK_ENABLED", "true");
    expect(await (await POST(machine())).json()).toEqual({ ok: true, skipped: "lifecycle_disabled" });
    vi.stubEnv("WORK_ENABLED", "");
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "true");
    expect(await (await POST(machine())).json()).toEqual({ ok: true, skipped: "lifecycle_disabled" });
    on();
    session.getAdminContext.mockResolvedValue({ tenantId: "ten_A", region: "us", role: "admin" });
    expect((await POST(new Request("http://localhost/api/admin/lifecycle/tick", { method: "POST" }))).status).toBe(404);
    expect(shipPath.runShipPathLane).not.toHaveBeenCalled();
  });
});
