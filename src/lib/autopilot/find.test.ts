import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { DataForSeoFetch } from "@/lib/signals/dataforseo";
import { envelope, SERP_RESULT } from "@/lib/signals/testing/serpFixture";
import type { SearchOutcome } from "@/lib/search/query";
import { advanceRun, type AdvanceDeps } from "./advance";
import { moveItem, readRunApi, startFind, suggestOthers } from "./adminApi";
import { listLearned } from "./learned";
import { claimRun, createRun, finishStep, getRun, RUN_LEASE_MS } from "./runs";
import { forTenant } from "@/lib/tenant";
import { nextUpDocId, type AutopilotRun } from "@/lib/types/autopilot";
import { countMade, loopWeekOf } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { readNextUp } from "@/lib/nextUp/pick";
import { countEmbedding } from "@/lib/agents/embeddingTally";
import { embeddingBatch, usageThisMonth } from "@/lib/plans/meter";
import { TenantCollection } from "@/lib/tenant/repository";
import { foundItems, sortStep } from "./find";

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "admin" };
const B: TenantContext = { ...A, tenantId: "ten_B" };
const ENV = { DATAFORSEO_USERNAME: "api-user@example.com", DATAFORSEO_PASSWORD: "not-a-real-password" };
const Q = { questionId: "q_aaaaaaa1", question: "How do I get cited by AI answers?", subjectId: "sub_aaaaaaaa", subjectName: "Getting cited" };
const answer = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

const own: SearchOutcome = { ok: true, result: { hits: [{ sourceKey: "post:p", kind: "post", ref: "p", title: "Our LinkedIn post", url: "/x", snippet: "", matched: "both", score: 1 }], reranked: false, meaning: true } };

function setup() {
  const clock = { t: Date.parse("2026-11-18T12:00:00.000Z") };
  const deps: AdvanceDeps & { db: FakeFirestore; rateLimited: () => Promise<boolean>; canUse: () => Promise<boolean> } = {
    db: new FakeFirestore(),
    now: () => new Date(clock.t),
    env: ENV,
    fetch: vi.fn<DataForSeoFetch>(async (url) =>
      String(url).includes("task_post")
        ? answer(envelope({ id: "aaaaaaaa-0001", status_code: 20100, cost: 0.0012 }))
        : answer(envelope({ id: "aaaaaaaa-0001", status_code: 20000, cost: 0, result: [SERP_RESULT] })),
    ),
    loadTenant: async () => ({ id: "ten_A", grantedFeatures: ["next_up"], allowedOrigins: [] }) as never,
    ownHosts: ["brand.example.com"],
    search: async () => own,
    subjectsNear: async () => ["Getting cited", "Measuring AI visibility"],
    judge: vi.fn(async (_ctx, ask) =>
      ask.items.map((it: { text: string; kind: "paa" | "also" | "theirs" }, i: number) => ({
        ...it,
        verdict: i === 0 ? ("use" as const) : i === 1 ? ("other" as const) : ("drop" as const),
        reason: i === 0 ? "the article's own topic" : "off topic",
        ...(i === 1 ? { subject: "Measuring AI visibility" } : {}),
      })),
    ),
    rateLimited: async () => false,
    canUse: async () => true,
  };
  return { deps, clock };
}

beforeEach(() => {
  vi.stubEnv("BRAND_MAP_NEXT_UP_ENABLED", "true");
  vi.stubEnv("BRAND_SIGNALS_ENABLED", "true");
  vi.stubEnv("SIGNALS_DATAFORSEO_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a run's lease", () => {
  it("lets one step run at a time, and never lets a late step write over a newer one", async () => {
    const { deps, clock } = setup();
    const run = await createRun(A, { id: "run_aaaaaaaaaaaaaaaaaaaaaaaa", mode: "find", trigger: "person", step: "find", question: { questionId: Q.questionId, text: Q.question, subjectId: Q.subjectId, subjectName: Q.subjectName } }, deps);
    const first = await claimRun(A, run.id, deps);
    expect(first).not.toBeNull();
    expect(await claimRun(A, run.id, deps)).toBeNull();
    clock.t += RUN_LEASE_MS + 1;
    const second = await claimRun(A, run.id, deps);
    expect(await finishStep(A, first!, { step: "sort" }, deps)).toBeNull();
    expect(await finishStep(A, second!, { step: "sort" }, deps)).toMatchObject({ step: "sort", attempts: 0, leaseId: null });
    expect(await getRun(B, run.id, deps)).toBeNull();
  });
});

describe("finding and sorting", () => {
  it("asks Google, waits, then sorts into three trays with the brand's closest page", async () => {
    const { deps, clock } = setup();
    const started = await startFind(A, Q, deps);
    expect(started).toMatchObject({ status: 200, body: { run: { step: "waiting" } } });
    const id = (started.body as { run: { id: string } }).run.id;
    clock.t += 20_000;
    const read = await readRunApi(A, id, deps);
    expect(read).toMatchObject({ status: 200, body: { run: { step: "sort" } } });
    const sorted = await readRunApi(A, id, deps);
    const trays = (sorted.body as { run: { step: string; trays: { use: Array<{ text: string; you: string | null }>; other: Array<{ subject: string }>; drop: unknown[] } } }).run;
    expect(trays.step).toBe("sorted");
    expect(trays.trays.use).toEqual([expect.objectContaining({ text: "How does ChatGPT choose which sources to cite?", you: "Our LinkedIn post" })]);
    expect(trays.trays.other[0]!.subject).toBe("Measuring AI visibility");
    expect(trays.trays.drop.length).toBeGreaterThan(0);
  });

  it("takes every competitor question as asked, numbers and names in them included", async () => {
    const { deps, clock } = setup();
    deps.db.seed("competitors", "cmp_rival001", { tenantId: "ten_A", name: "37signals", website: "https://rival.test", site: "rival.test", createdAt: "2026-11-01T00:00:00.000Z" } as never);
    const theirs = (id: string, question: string, publishedAt: string) =>
      ({ tenantId: "ten_A", competitorId: "cmp_rival001", url: `https://rival.test/blog/${id}`, title: id, publishedAt, queuedAt: `${publishedAt}T00:00:00.000Z`, status: "read", question, angle: "", subjectIds: [Q.subjectId], stats: [] }) as never;
    deps.db.seed("competitor_articles", "art_1", theirs("art_1", "How does GA4 attribute ChatGPT traffic?", "2026-11-12"));
    deps.db.seed("competitor_articles", "art_2", theirs("art_2", "Why do 73% of pages never get cited?", "2026-11-11"));
    const started = await startFind(A, Q, deps);
    const id = (started.body as { run: { id: string } }).run.id;
    clock.t += 20_000;
    await readRunApi(A, id, deps);
    await readRunApi(A, id, deps);
    const items = await foundItems(A, (await getRun(A, id, deps))!, deps);
    expect(items.filter((i) => i.kind === "theirs")).toEqual([
      { text: "How does GA4 attribute ChatGPT traffic?", kind: "theirs", them: "37signals" },
      { text: "Why do 73% of pages never get cited?", kind: "theirs", them: "37signals" },
    ]);
    expect(items.some((i) => i.kind === "paa")).toBe(true);
  });

  it("sorts without Google when the brand can't look it up, and says why", async () => {
    const { deps } = setup();
    deps.env = {};
    const started = await startFind(A, Q, deps);
    expect(started).toMatchObject({ body: { run: { step: "sort", googleSkipped: "not_set_up" } } });
  });

  it("tries sorting again when the judge doesn't answer, and fails after its tries", async () => {
    const { deps, clock } = setup();
    deps.env = {};
    deps.judge = vi.fn(async () => null);
    const started = await startFind(A, Q, deps);
    const id = (started.body as { run: { id: string } }).run.id;
    for (let i = 0; i < 3; i += 1) {
      clock.t += 3 * 60_000;
      await advanceRun(A, id, { deadlineMs: Date.now() + 60_000 }, deps);
    }
    expect(await getRun(A, id, deps)).toMatchObject({ step: "failed", error: "judge_failed", active: false });
  });
});

describe("finding what buyers ask on one of Next up's picks (learning loops step 5)", () => {
  /** Hearth Bakery's stored pick with its next_up stamp, counted made once as pickNextUp does. */
  async function storedPick(deps: { db: FakeFirestore }) {
    const { stamp } = await learnedFor(A, "next_up", { promptId: "next_up.pick" });
    const pick = { questionId: Q.questionId, question: Q.question, subjectId: Q.subjectId, subjectName: Q.subjectName, because: "Asked often.", chips: [], from: "gemini" as const, made: stamp };
    await forTenant(A, deps.db).nextUp.create(nextUpDocId(A.tenantId), { picks: [pick], notOnMap: [], missing: [], candidates: 1, at: "2026-11-18T09:00:00.000Z", by: "schedule" } as never);
    await countMade(A, "next_up", stamp, { type: "next_up", db: deps.db });
  }
  const cell = (db: FakeFirestore) => (sumWeek(db, A.tenantId, loopWeekOf(new Date())) as { c?: Record<string, Record<string, unknown>> }).c?.next_up?.next_up;

  it("counts the pick kept once, however often it is started, and keeps it on the list", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const { deps } = setup();
    deps.env = {};
    await storedPick(deps);
    expect((await startFind(A, Q, deps)).status).toBe(200);
    expect(await startFind(A, Q, deps)).toMatchObject({ status: 200 });
    expect(cell(deps.db)).toEqual({ v0: { none: { made: 1, kept: 1 } } });
    const picks = (await readNextUp(A, deps))!.picks;
    expect(picks.map((p) => p.questionId)).toEqual([Q.questionId]);
    expect(picks[0]).not.toHaveProperty("made");
  });

  it("with LOOPS_ENABLED off counts nothing and leaves the pick as it was", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    const { deps } = setup();
    deps.env = {};
    await storedPick(deps);
    const before = (await readNextUp(A, deps))!.picks;
    vi.stubEnv("LOOPS_ENABLED", "");
    expect((await startFind(A, Q, deps)).status).toBe(200);
    expect(cell(deps.db)).toEqual({ v0: { none: { made: 1 } } });
    expect((await readNextUp(A, deps))!.picks).toEqual(before);
  });
});

describe("moving and filing", () => {
  async function sortedRun() {
    const { deps } = setup();
    deps.env = {};
    // Competitors' questions only (no Google): two of them.
    deps.judge = vi.fn(async () => [
      { text: "Which pages do AI answers cite?", kind: "theirs" as const, verdict: "use" as const, reason: "fits" },
      { text: "How is AI visibility measured?", kind: "theirs" as const, verdict: "other" as const, reason: "another article", subject: "new: Measuring AI visibility" },
    ]);
    const started = await startFind(A, Q, deps);
    const id = (started.body as { run: { id: string } }).run.id;
    await readRunApi(A, id, deps);
    return { deps, id };
  }

  it("moves an item between trays and keeps it on the Learned list", async () => {
    const { deps, id } = await sortedRun();
    const r = await moveItem(A, id, { text: "Which pages do AI answers cite?", to: "drop" }, deps);
    expect((r.body as { run: { trays: { drop: Array<{ text: string }> } } }).run.trays.drop.map((i) => i.text)).toContain("Which pages do AI answers cite?");
    expect((await listLearned(A, deps))[0]).toMatchObject({ kind: "moved", text: "Which pages do AI answers cite?" });
    expect(await moveItem(B, id, { text: "x", to: "use" }, deps)).toEqual({ status: 404, body: { error: "not_found" } });
  });

  it("marks a moved competitor question as theirs on the Learned list, only with CONTENT_THEIR_FIGURES_ENABLED", async () => {
    const { deps, id } = await sortedRun();
    await moveItem(A, id, { text: "Which pages do AI answers cite?", to: "drop" }, deps);
    expect((await listLearned(A, deps))[0]).not.toHaveProperty("theirs");
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "true");
    await moveItem(A, id, { text: "How is AI visibility measured?", to: "use" }, deps);
    expect((await listLearned(A, deps)).find((e) => e.text === "How is AI visibility measured?")).toMatchObject({ theirs: true });
  });

  it("lets admins file only this run's Another subject items for the brand map", async () => {
    const { deps, id } = await sortedRun();
    expect(await suggestOthers({ ...A, role: "member" }, id, { texts: ["How is AI visibility measured?"] }, deps)).toEqual({ status: 403, body: { error: "forbidden" } });
    expect(await suggestOthers(A, id, { texts: ["Something made up"] }, deps)).toEqual({ status: 400, body: { error: "invalid_input" } });
  });
});

describe("the sort step on the meter", () => {
  it("counts its brand searches for the brand's own pages as one lookup batch: one write, not one a search", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const { deps } = setup();
    // The step's own meter writes read the clock, so the whole test runs on 18 November: with only
    // `now` fixed, they went to the real month and the test failed from 1 December.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-18T12:00:00.000Z"));
    const now = () => new Date();
    // Eight items for the article, as many as get the brand's own page.
    deps.judge = vi.fn(async () => Array.from({ length: 8 }, (_, i) => ({ text: `Question ${i + 1}?`, kind: "paa" as const, verdict: "use" as const, reason: "the article's own topic" })));
    // As searchBrand does: each search opens a batch around its one embedding request.
    deps.search = (ctx) => embeddingBatch(ctx, "search_lookup", async () => (countEmbedding("gemini-embedding-001", 5), own), { db: deps.db, now });
    const run = { id: "run_1", tenantId: "ten_A", mode: "find", question: { questionId: Q.questionId, text: Q.question, subjectId: Q.subjectId, subjectName: Q.subjectName }, signalId: null } as unknown as AutopilotRun;
    const writes = vi.spyOn(TenantCollection.prototype, "increment");
    try {
      const patch = await sortStep(A, run, deps);
      expect(patch.trays?.use.map((i) => i.you)).toEqual(Array.from({ length: 8 }, () => "Our LinkedIn post"));
      const embeddingWrites = writes.mock.calls.filter(([, deltas]) => "embedding_tokens" in ((deltas as { meters?: object }).meters ?? {}));
      expect(embeddingWrites).toHaveLength(1);
      expect((await usageThisMonth(A, { db: deps.db, now })).embedding_tokens).toMatchObject({ total: 40, calls: 8, byPurpose: { search_lookup: 40 } });
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });
});
