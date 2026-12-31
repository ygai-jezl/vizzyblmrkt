import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agents/gemini", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agents/gemini")>()),
  generateTextWithDeadline: vi.fn(),
}));
vi.mock("@/lib/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant")>()),
  listScoredForChannel: vi.fn(),
  setTenantLearnedChannelPatterns: vi.fn(async () => true),
}));
vi.mock("@/lib/tenant/registry", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/registry")>()),
  getTenantById: vi.fn(),
}));

import { generateTextWithDeadline } from "@/lib/agents/gemini";
import { listScoredForChannel, setTenantLearnedChannelPatterns } from "@/lib/tenant";
import { getTenantById } from "@/lib/tenant/registry";
import { LEARNED_PATTERN_VERSIONS } from "@/lib/tenant/patternVersions";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { LearnLogEntry } from "@/lib/loops/learnLog";
import type { LearnedPatternVersion } from "@/lib/types/learnedPatternVersion";
import type { PostPerformance } from "@/lib/types/postPerformance";
import type { Tenant } from "@/lib/types/tenant";
import { refreshLearnedPostPatterns, revertToVersion, type PostPatternsDeps } from "./patterns";
import { logOutcome, rewardFor } from "./reward";

/**
 * The judge defers (learning loops step 5, 4.9): no verdict, or a verdict of unsafe, adopts
 * nothing, a brand's first directive included, and writes a loop_learn line saying why. A safe
 * verdict still adopts, so the next pass after a deferral can.
 */

const ctx: TenantContext = { tenantId: "ten_hearth", region: "us", source: "system" };

const DIRECTIVE = "Open with a question your reader asks at the counter, then answer it in two lines.";
const SYNTHESIS = JSON.stringify({ directive: DIRECTIVE, labels: ["Question hook"], avoid: ["Long lists of offers"] });
const SAFE = JSON.stringify({ safe: true, score: 72, rationale: "Three question openers averaged well above the usual." });
const UNSAFE = JSON.stringify({ safe: false, score: 10, rationale: "It promises results the posts never showed." });

/** A scored post of `kind`; the brand usually gets 2 in 100 views to do something. */
function post(id: string, day: string, kind = "c1", rate = 0.08): PostPerformance {
  const at = `${day}T00:00:00.000Z`;
  const reward = rewardFor({ u: logOutcome(rate), baseline: { m: logOutcome(0.02), mad: 0.5, n: 20 }, novelty: 1, before: [] });
  return {
    id,
    tenantId: ctx.tenantId,
    channel: "linkedin",
    sourcePostId: id,
    workspaceId: "w",
    contentPlanId: "p",
    nodeId: id,
    body: `Fresh sourdough question ${id}`,
    hashtags: [],
    snapshots: [],
    rewardStatus: "scored",
    publishedAt: at,
    createdAt: at,
    updatedAt: at,
    clusterId: kind,
    measurement: { windowClosedAt: at, ageHoursAtMeasure: 168, metrics: { impressions: 1000, likes: rate * 1000, comments: 0, shares: 0 }, actions: rate * 1000, ER: rate, composite: rate },
    reward: { ...reward, computedAt: at },
  };
}
/** Five of one kind over three weeks, and a dozen others from those weeks that got what the brand usually gets. */
const OTHERS = Array.from({ length: 12 }, (_, i) => post(`other${i}`, `2026-11-${String(5 + i).padStart(2, "0")}`, `other${i}`, 0.02));
const KIND = ["a", "b", "c", "d", "e"];
const PROMOTED = [...["2026-11-02", "2026-11-04", "2026-11-06", "2026-11-12", "2026-11-20"].map((day, i) => post(KIND[i]!, day)), ...OTHERS];

function brand(existing?: string): Tenant {
  const fragments = existing
    ? { linkedin: { directive: existing, perform: [], avoid: [], sampleCount: 3, championScore: 60, activeVersion: 1, latestVersion: 1, pinnedVersion: null, frozen: false } }
    : {};
  return { id: ctx.tenantId, learnedPostPatterns: { channelFragments: fragments } } as unknown as Tenant;
}

/** The synthesis answers first, then the judge with `verdict`. */
function judgeSays(verdict: string | null) {
  vi.mocked(generateTextWithDeadline).mockReset();
  vi.mocked(generateTextWithDeadline).mockResolvedValueOnce(SYNTHESIS).mockResolvedValueOnce(verdict);
}

async function pass(db: FakeFirestore, existing?: string, deps: PostPatternsDeps = {}) {
  const lines: LearnLogEntry[] = [];
  vi.mocked(getTenantById).mockResolvedValue(brand(existing));
  await refreshLearnedPostPatterns(ctx, "linkedin", db, { log: (e) => lines.push(e), ...deps });
  return lines;
}
/** What the model was asked, the synthesis first. */
const asked = () => vi.mocked(generateTextWithDeadline).mock.calls.map(([prompt]) => prompt);
const versions = (db: FakeFirestore) => (db.dump(LEARNED_PATTERN_VERSIONS) as unknown as LearnedPatternVersion[]).sort((a, b) => a.version - b.version);

const deferral = (code: string) =>
  expect.objectContaining({
    event: "loop_learn",
    kind: "post_feedback",
    outcome: "skipped",
    reason: "error",
    code,
    scope: "linkedin",
    severity: "WARNING",
    tenantId: ctx.tenantId,
    region: "us",
  });

beforeEach(() => {
  vi.stubEnv("POST_PATTERNS_LEARN_ENABLED", "true");
  vi.mocked(listScoredForChannel).mockResolvedValue(PROMOTED);
  vi.mocked(setTenantLearnedChannelPatterns).mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the judge defers", () => {
  it("adopts nothing when the judge gives no answer, a first directive included", async () => {
    const db = new FakeFirestore();
    judgeSays(null);
    const lines = await pass(db);
    expect(db.dump(LEARNED_PATTERN_VERSIONS)).toEqual([]);
    expect(setTenantLearnedChannelPatterns).not.toHaveBeenCalled();
    expect(lines).toEqual([deferral("judge_unavailable")]);
  });

  it("adopts nothing when the judge answers in prose with no JSON", async () => {
    const db = new FakeFirestore();
    judgeSays("This looks like a sensible change and I would adopt it.");
    const lines = await pass(db, "Lead with the loaf of the day.");
    expect(db.dump(LEARNED_PATTERN_VERSIONS)).toEqual([]);
    expect(setTenantLearnedChannelPatterns).not.toHaveBeenCalled();
    expect(lines).toEqual([deferral("judge_unavailable")]);
  });

  it("never adopts an unsafe first directive", async () => {
    const db = new FakeFirestore();
    judgeSays(UNSAFE);
    const lines = await pass(db);
    expect(db.dump(LEARNED_PATTERN_VERSIONS)).toEqual([]);
    expect(setTenantLearnedChannelPatterns).not.toHaveBeenCalled();
    expect(lines).toEqual([deferral("judge_unsafe")]);
  });

  it("keeps the directive in use over an unsafe proposal, and says so", async () => {
    const db = new FakeFirestore();
    judgeSays(UNSAFE);
    const lines = await pass(db, "Lead with the loaf of the day.");
    expect(setTenantLearnedChannelPatterns).not.toHaveBeenCalled();
    expect(lines).toEqual([deferral("judge_unsafe")]);
  });

  it("reads a verdict with no clear safe as unsafe", async () => {
    for (const verdict of [JSON.stringify({ score: 90, rationale: "Fine." }), JSON.stringify({ safe: "yes", score: 90 })]) {
      const db = new FakeFirestore();
      judgeSays(verdict);
      expect(await pass(db)).toEqual([deferral("judge_unsafe")]);
      expect(db.dump(LEARNED_PATTERN_VERSIONS)).toEqual([]);
    }
  });

  it("puts no words from the posts, the proposal or the verdict in the line", async () => {
    const db = new FakeFirestore();
    judgeSays(UNSAFE);
    const [line] = await pass(db);
    const text = JSON.stringify(line);
    for (const words of ["sourdough", "counter", "promises", "Question hook"]) expect(text).not.toContain(words);
  });

  it("writes the line to the log by default", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    judgeSays(null);
    vi.mocked(getTenantById).mockResolvedValue(brand());
    await refreshLearnedPostPatterns(ctx, "linkedin", new FakeFirestore());
    const logged = warn.mock.calls.map(([first]) => (typeof first === "string" && first.startsWith("{") ? JSON.parse(first) : null)).filter(Boolean);
    expect(logged).toEqual([deferral("judge_unavailable")]);
  });
});

describe("a safe verdict", () => {
  it("adopts the first directive and writes no line", async () => {
    const db = new FakeFirestore();
    judgeSays(SAFE);
    const lines = await pass(db);
    expect(lines).toEqual([]);
    // Both questions to the model end by themselves: this runs inside the drain that publishes posts.
    const limits = vi.mocked(generateTextWithDeadline).mock.calls.map(([, { timeoutMs }]) => timeoutMs);
    expect(limits).toHaveLength(2);
    expect(Math.max(...limits)).toBeLessThanOrEqual(60_000);
    expect(db.dump(LEARNED_PATTERN_VERSIONS)).toEqual([expect.objectContaining({ channel: "linkedin", version: 1, directive: DIRECTIVE, createdBy: "auto" })]);
    expect(setTenantLearnedChannelPatterns).toHaveBeenCalledWith(ctx.tenantId, "linkedin", expect.objectContaining({ directive: DIRECTIVE, activeVersion: 1 }), 0, db);
  });

  it("adopts on the next pass after a deferral", async () => {
    const db = new FakeFirestore();
    judgeSays(null);
    expect(await pass(db)).toEqual([deferral("judge_unavailable")]);
    judgeSays(SAFE);
    expect(await pass(db)).toEqual([]);
    expect(db.dump(LEARNED_PATTERN_VERSIONS)).toHaveLength(1);
  });
});

describe("what the model is told", () => {
  it("is every post of a kind, what they typically got and how many did better, with the best and the worst of them shown", async () => {
    const more = (month: number, from: number, n: number) => Array.from({ length: n }, (_, i) => `2026-${month}-${from + i}`).map((day) => post(`more ${day}`, day, `more ${day}`, 0.02));
    vi.mocked(listScoredForChannel).mockResolvedValue([
      ...[0.05, 0.09, 0.02, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05].map((rate, i) => post(`mixed${i}`, `2026-11-${String(i * 3 + 1).padStart(2, "0")}`, "mixed", rate)),
      ...[0.2, 0.22, 0.2, 0.2, 0.2].map((rate, i) => post(`strong${i}`, `2026-1${i % 3}-1${i}`, "strong", rate)),
      ...[0.005, 0.002, 0.004, 0.004, 0.005].map((rate, i) => post(`flop${i}`, `2026-1${i % 3}-2${i}`, "flop", rate)),
      ...OTHERS,
      ...more(10, 20, 6),
      ...more(11, 17, 12),
      ...more(12, 17, 6),
    ]);
    judgeSays(SAFE);
    const db = new FakeFirestore();
    await pass(db);
    const [synthesis, verdict] = asked();
    const strong = "#1 [5 posts, typically with 900% more engagement per view than the brand's other posts from around the same time, 5 of them clearly above the brand's usual]\nFresh sourdough question strong1";
    const mixed = "#2 [10 posts, typically with 150% more engagement per view than the brand's other posts from around the same time, 9 of them clearly above the brand's usual]\nFresh sourdough question mixed1";
    expect(synthesis).toContain(`${strong}\n\n${mixed}`);
    expect(synthesis).toContain("- [5 posts, typically with 80% less engagement per view than the brand's other posts from around the same time, 5 of them clearly below the brand's usual] Fresh sourdough question flop1");
    expect(verdict).toContain("#1 5 posts, typically with 900% more engagement per view than the brand's other posts from around the same time, 5 of them clearly above the brand's usual\n#2 10 posts, typically with 150% more");
    // The panel counts every post of the kinds it learned from.
    expect(setTenantLearnedChannelPatterns).toHaveBeenCalledWith(ctx.tenantId, "linkedin", expect.objectContaining({ sampleCount: 15 }), 0, db);
  });

  it("is nothing at all when none of the kinds that just did better is proven", async () => {
    judgeSays(SAFE);
    const db = new FakeFirestore();
    await pass(db, undefined, { better: new Set(["other3"]) });
    expect(asked()).toEqual([]);
    await pass(db, undefined, { better: new Set(["other3", "c1"]) });
    expect(asked()).toHaveLength(2);
  });

  it("is nothing on a channel a person pinned", async () => {
    judgeSays(SAFE);
    const pinned = brand("Lead with the loaf of the day.");
    pinned.learnedPostPatterns!.channelFragments.linkedin!.frozen = true;
    vi.mocked(getTenantById).mockResolvedValue(pinned);
    await refreshLearnedPostPatterns(ctx, "linkedin", new FakeFirestore(), {});
    expect(asked()).toEqual([]);
  });

  it("is asked for in what is left of the pass", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-11-08T12:00:00.000Z") });
    try {
      judgeSays(SAFE);
      vi.mocked(generateTextWithDeadline).mockReset().mockImplementationOnce(async () => {
        vi.advanceTimersByTime(12_000);
        return SYNTHESIS;
      }).mockResolvedValueOnce(SAFE);
      await pass(new FakeFirestore(), undefined, { until: Date.now() + 30_000 });
      expect(vi.mocked(generateTextWithDeadline).mock.calls.map(([, { timeoutMs }]) => timeoutMs)).toEqual([30_000, 18_000]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("what is kept", () => {
  it("leaves the figure out when the brand's usual post gets nothing, never as null: an older build can't read a brand with one", async () => {
    vi.mocked(listScoredForChannel).mockResolvedValue(PROMOTED.map((p) => ({ ...p, reward: { ...p.reward!, usual: 0 } })));
    judgeSays(SAFE);
    const db = new FakeFirestore();
    await pass(db);
    const [version] = versions(db);
    expect(version!.perform).toEqual([{ text: "Question hook", support: 5 }]);
    expect(version!.evidence).toEqual([{ clusterId: "c1", support: 5, samplePostIds: KIND }]);
    expect(version!.avoid).toEqual([{ text: "Long lists of offers", support: 0 }]);
    const [, , fragment] = vi.mocked(setTenantLearnedChannelPatterns).mock.calls[0]!;
    expect(fragment.perform.map((r) => "meanLift" in r)).toEqual([false]);
  });

  it("isn't written over a person's revert that lands while the model is thinking", async () => {
    const db = new FakeFirestore();
    judgeSays(SAFE);
    const frozen = brand("Lead with the loaf of the day.");
    frozen.learnedPostPatterns!.channelFragments.linkedin!.frozen = true;
    vi.mocked(getTenantById).mockReset().mockResolvedValueOnce(brand("Lead with the loaf of the day.")).mockResolvedValue(frozen);
    await refreshLearnedPostPatterns(ctx, "linkedin", db, {});
    expect(asked()).toHaveLength(2);
    expect(versions(db)).toEqual([]);
    expect(setTenantLearnedChannelPatterns).not.toHaveBeenCalled();
  });

  it("is numbered after the brand's record when the store shows no such version", async () => {
    const db = new FakeFirestore();
    judgeSays(SAFE);
    await pass(db, "Lead with the loaf of the day.");
    expect(versions(db).map((v) => v.version)).toEqual([2]);
  });

  it("goes on after a version was stored and the brand's record wasn't: the next one takes the next number", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const db = new FakeFirestore();
    vi.mocked(setTenantLearnedChannelPatterns).mockRejectedValueOnce(new Error("unavailable"));
    judgeSays(SAFE);
    await pass(db);
    expect(versions(db).map((v) => v.version)).toEqual([1]);

    judgeSays(SAFE);
    await pass(db);
    expect(versions(db).map((v) => v.version)).toEqual([1, 2]);
    expect(setTenantLearnedChannelPatterns).toHaveBeenLastCalledWith(ctx.tenantId, "linkedin", expect.objectContaining({ activeVersion: 2, latestVersion: 2 }), 0, db);
  });

  it("never puts a new version in use over a revert that lands between its two writes", async () => {
    const real = await vi.importActual<typeof import("@/lib/tenant")>("@/lib/tenant");
    const db = new FakeFirestore();
    const { id, ...stored } = brand("Lead with the loaf of the day.");
    db.seed("tenants", id, { ...stored, tenantName: "Hearth Bakery" });
    const earlier = { channel: "linkedin" as const, perform: [], avoid: [], judgeRationale: "First.", evidence: [], championScore: null, createdBy: "auto" as const, createdAt: "2026-11-01T10:00:00.000Z" };
    await real.appendPatternVersion(ctx, { ...earlier, version: 1, directive: "Lead with the loaf of the day." }, db);
    vi.mocked(getTenantById).mockImplementation(async () => ({ id, ...db.raw("tenants", id) }) as unknown as Tenant);
    // A person goes back to the first version once the new one is stored, before the brand's record names it.
    vi.mocked(setTenantLearnedChannelPatterns).mockImplementationOnce(async (...args) => {
      expect(versions(db).map((v) => v.version)).toEqual([1, 2]);
      vi.mocked(setTenantLearnedChannelPatterns).mockImplementationOnce(real.setTenantLearnedChannelPatterns);
      expect(await revertToVersion(ctx, "linkedin", 1, db)).toEqual({ ok: true });
      return real.setTenantLearnedChannelPatterns(...args);
    });
    judgeSays(SAFE);
    await refreshLearnedPostPatterns(ctx, "linkedin", db, {});
    expect(versions(db).map((v) => [v.version, v.createdBy])).toEqual([[1, "auto"], [2, "auto"], [3, "revert"]]);
    const kept = (db.raw("tenants", id) as unknown as Tenant).learnedPostPatterns!.channelFragments.linkedin;
    expect(kept).toMatchObject({ directive: "Lead with the loaf of the day.", activeVersion: 3, frozen: true });
  });
});
