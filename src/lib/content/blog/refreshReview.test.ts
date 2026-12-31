import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { NO_USAGE } from "@/lib/agents/gemini";
import { BlogArticleMetaSchema, BlogBriefSchema, BlogPressSchema, type ContentPlan, type PressSource } from "@/lib/types/contentPlan";
import type { ArticleReviewDoc, RefreshRecord } from "@/lib/types/articleRefresh";
import { advanceReview, readReview, REVIEW_NOTES, runRefreshReviews, startReview, stopReview, type ReviewDeps } from "./refreshReview";
import { clearSearchConsoleDue, clearSearchConsoleRefreshes } from "./freshnessErase";
import { reviewHolds } from "./refreshHold";
import { applyReview, checkProposal, dismissReview, fingerprintOf, insertSection, PRESS_SOURCES_ASK } from "./refreshPropose";
import { evidenceLine } from "./refreshWords";
import { listVersions, saveVersion } from "./versions";
import { KEEP_APPLIED_MS, keepAppliedCopy } from "./refreshKeep";
import { reviewsThisMonth } from "./refreshRecords";
import { sampleHub, samplePlan } from "./testing/samplePlan";

/** A refresh review, step by step, then Apply: everything outside is a stub; the data is a FakeFirestore. */

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "member" };
const OTHER: TenantContext = { ...ctx, tenantId: "ten_B" };
const PLANS = "workspaces/ws1/content_plans";
const NOW = new Date("2026-11-25T10:00:00.000Z");

const OLD_LINE = "In 2024, 38% of software buyers asked an AI assistant first [Old Survey, 2024](https://old.example.org/survey).";
const BODY = [
  "# What is AI search visibility monitoring?",
  "",
  OLD_LINE,
  "",
  "## How does it work?",
  "",
  "It works by asking engines the questions buyers ask. See [the guide](https://gone.example.com/guide).",
  "",
  // Enough copy that a 40-word section fits the growth cap (a quarter of the article).
  Array.from({ length: 220 }, (_, i) => `detail${i % 11}`).join(" ") + ".",
  "",
  "## Sources",
  "",
  "- [Old Survey, 2024](https://old.example.org/survey)",
].join("\n");

const live = { url: "https://acme.example/blog/visibility", at: "2026-10-03T09:00:00.000Z", by: "check" as const, titleMatched: true, checkedAt: "2026-10-03T09:00:00.000Z" };
const dates = { published: { at: "2026-10-03", source: "page" as const } };
const freshness = {
  clockDays: 30 as const,
  arm: "test" as const,
  assignedAt: "2026-10-04T00:00:00.000Z",
  checkedAt: null,
  state: "due" as const,
  reasons: [{ kind: "age" as const, detail: "53 days since its last update or check, on a 30-day clock", hard: true }],
  dueAt: "2026-11-02T00:00:00.000Z",
  sweptAt: "2026-11-25T00:00:00.000Z",
  deadLinks: [],
  linksCheckedAt: null,
  openAtStart: null,
  events: [],
};

function seed(db: FakeFirestore): ContentPlan {
  const plan = samplePlan(
    {
      blog: BlogBriefSchema.parse({
        primaryQuestion: "What is AI search visibility monitoring?",
        publisherName: "Acme",
        sources: [{ url: "https://old.example.org/survey", title: "Old Survey", publisher: "Old Survey", year: 2024, fact: "In 2024, 38% of software buyers asked an AI assistant first.", status: "verified" }],
      }),
    },
    sampleHub({ status: "approved", body: BODY, blog: { ...BlogArticleMetaSchema.parse({ metaTitle: "Visibility" }), live, dates, freshness } }),
  );
  db.seed(PLANS, plan.id, plan);
  db.seed("workspaces", "ws1", { id: "ws1", tenantId: "ten_A", name: "Acme", audience: "B2B marketers" });
  return plan;
}

/** An em dash, built from its code so this file holds none. */
const EM_DASH = String.fromCharCode(0x2014);
const NEW_FACT = "In 2026, 52% of software buyers asked an AI assistant before a vendor call.";
const SECTION = `## Can I see which prompts cite my competitors?\n\n${Array.from({ length: 40 }, (_, i) => `word${i % 9}`).join(" ")}.`;

const changes = (extra: object[] = []) =>
  JSON.stringify({
    changes: [
      { kind: "newer_figure", old: OLD_LINE, new: `${NEW_FACT.replace(/\.$/, "")} [New Survey, 2026](https://new.example.org/2026).`, after: null, evidence: ["e3"], why: "Newer survey" },
      // A figure no evidence gives: dropped.
      { kind: "newer_figure", old: OLD_LINE, new: "In 2026, 70% of buyers asked first.", after: null, evidence: ["e3"], why: "x" },
      { kind: "answer_search", old: null, new: SECTION, after: "How does it work?", evidence: ["e5"], why: "A search that lands here" },
      // A dash used as punctuation: dropped.
      { kind: "answer_search", old: null, new: `## Is it worth it?\n\nYes ${EM_DASH} ${Array.from({ length: 40 }, () => "word").join(" ")}.`, after: null, evidence: ["e4"], why: "x" },
      ...extra,
    ],
  });

function deps(db: FakeFirestore, over: Partial<ReviewDeps> = {}): ReviewDeps {
  return {
    db,
    now: () => NOW,
    usage: NO_USAGE,
    brand: async () => ({ name: "Acme", sites: ["acme.example"] }),
    checkLink: async (url) => (url.includes("gone.example.com") ? "dead" : "ok"),
    fetchPage: async (url) => ({ url, title: "Old Survey", siteName: "", year: 2024, text: "A page that no longer shows the figure." }),
    research: async (input) => ({
      brief: BlogBriefSchema.parse({
        ...input.plan.blog,
        sources: [{ url: "https://new.example.org/2026", title: "New Survey", publisher: "New Survey", year: 2026, fact: NEW_FACT, status: "verified" }],
        questions: [{ question: "Is it worth it for a small team?", intent: "other", by: "research" }],
      }),
      searched: true,
      found: { questions: 1, links: 0, facts: 1, sources: 1, verifiedSources: 1 },
    }) as never,
    openQuestions: async () => [],
    retrieve: async () => null,
    pageSearches: async () => ({ rows: [{ query: "can i see which prompts cite my competitors", impressions: 410, clicks: 3, position: 8.2 }], note: null }),
    generate: async () => changes(),
    ...over,
  };
}

async function runAll(d: ReviewDeps): Promise<ArticleReviewDoc | null> {
  let r: ArticleReviewDoc | null = null;
  for (let i = 0; i < 6; i++) r = (await advanceReview(ctx, "plan_1", { deadlineMs: Date.now() + 60_000 }, d)) ?? r;
  return r;
}

const stored = (db: FakeFirestore) => (db.raw(PLANS, "plan_1") as ContentPlan).graph.nodes[0]!;

beforeEach(() => {
  for (const s of ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BLOG_DATES_ENABLED", "BLOG_FRESHNESS_ENABLED", "BLOG_REFRESH_ENABLED", "CREATE_BLOG_CITABLE_ENABLED"]) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("starting a review", () => {
  it("is off with the switch off, and only for a live article with copy", async () => {
    const db = new FakeFirestore();
    const plan = seed(db);
    vi.stubEnv("BLOG_REFRESH_ENABLED", "false");
    expect(await startReview(ctx, { plan, by: "person" }, deps(db))).toMatchObject({ ok: false, status: 503 });
    vi.stubEnv("BLOG_REFRESH_ENABLED", "true");
    const notLive = samplePlan({}, sampleHub({ body: BODY }));
    expect(await startReview(ctx, { plan: notLive, by: "person" }, deps(db))).toMatchObject({ ok: false, status: 409, error: "not_live" });
  });

  it("starts one review at a time, with why it ran, a record, and holds Regenerate meanwhile", async () => {
    const db = new FakeFirestore();
    const plan = seed(db);
    const first = await startReview(ctx, { plan, by: "person" }, deps(db));
    expect(first.ok && first.started).toBe(true);
    expect(first.ok && first.review).toMatchObject({ step: "read", state: "running", by: "person", byUid: "u1", month: "2026-11", why: { state: "due", clockDays: 30, waitedDays: 23 } });
    const again = await startReview(ctx, { plan, by: "autopilot" }, deps(db));
    expect(again.ok && again.started).toBe(false);
    expect(await reviewsThisMonth(ctx, { db, now: () => NOW })).toBe(1);
    expect(await reviewHolds(ctx, "plan_1", { db })).toBe(true);
    // Another brand sees none of it.
    expect(await readReview(OTHER, "plan_1", { db })).toBeNull();
    expect(await reviewHolds(OTHER, "plan_1", { db })).toBe(false);
    await stopReview(ctx, "plan_1", { db, now: () => NOW });
    expect(await reviewHolds(ctx, "plan_1", { db })).toBe(false);
    expect((db.raw("refresh_records", `rr_${first.ok ? first.review.reviewId : ""}`) as unknown as RefreshRecord).decision).toMatchObject({ outcome: "stopped" });
  });
});

describe("the review's steps", () => {
  it("reads, opens its sources, researches, reads the brand and proposes checked changes", async () => {
    const db = new FakeFirestore();
    const plan = seed(db);
    await startReview(ctx, { plan, by: "person" }, deps(db));
    const r = await runAll(deps(db));
    expect(r).toMatchObject({ state: "ready", active: false, step: null });
    expect(r!.reading).toMatchObject({ headings: ["How does it work?"], links: ["https://old.example.org/survey", "https://gone.example.com/guide"] });
    expect(r!.evidence.map((e) => [e.id, e.kind])).toEqual([
      ["e1", "dead_link"],
      ["e2", "source_changed"],
      ["e3", "new_fact"],
      ["e4", "new_question"],
      ["e5", "page_search"],
    ]);
    expect(r!.evidence[4]!.detail).toBe("410 impressions, 3 clicks, position 8.2 in 28 days, and the page doesn't answer it");
    // Research's question holds no competitor's number: nothing is marked.
    expect(r!.evidence[3]).not.toHaveProperty("theirFigures");
    // Code's link change first, then the model's that passed: the invented figure and the dash are gone.
    expect(r!.proposals.map((p) => [p.id, p.kind, p.real, p.ticked])).toEqual([
      ["p1", "dead_source", false, true],
      ["p2", "newer_figure", true, true],
      ["p3", "answer_search", true, true],
    ]);
    expect(r!.proposals[0]).toMatchObject({ old: "[the guide](https://gone.example.com/guide)", new: "the guide" });
    expect(r!.proposals[1]!.source).toMatchObject({ url: "https://new.example.org/2026", year: 2026, fact: NEW_FACT });
    const record = db.raw("refresh_records", `rr_${r!.reviewId}`) as unknown as RefreshRecord;
    expect(record.proposal).toMatchObject({ count: 3, kinds: { dead_source: 1, newer_figure: 1, answer_search: 1 } });
    expect(record.observation.liveUrl).toBe(live.url);
  });

  it("marks the competitors' numbers in a question research wrote, never in one that reads as Google's", async () => {
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "true");
    const db = new FakeFirestore();
    const plan = seed(db);
    // Google's question came in through What buyers ask; a competitor's "Top 10" put 10 among their numbers too.
    const google = "Is 10 minutes enough for a first visit?";
    const research: ReviewDeps["research"] = async (input) =>
      ({
        brief: BlogBriefSchema.parse({
          ...input.plan.blog,
          buyerQuestions: google,
          questions: [
            { question: "Why do 73% of teams switch in 2 years?", intent: "other", by: "research" },
            { question: google, intent: "other", by: "research" },
          ],
          theirFigures: ["73", "10"],
        }),
        searched: true,
        found: { questions: 2, links: 0, facts: 0, sources: 0, verifiedSources: 0 },
      }) as never;
    await startReview(ctx, { plan, by: "person" }, deps(db, { research }));
    const r = await runAll(deps(db, { research }));
    const asked = r!.evidence.filter((e) => e.kind === "new_question");
    expect(asked.find((e) => e.text.startsWith("Why do 73%"))).toMatchObject({ theirFigures: ["73"] });
    expect(asked.find((e) => e.text === google)).not.toHaveProperty("theirFigures");
  });

  it("gives the model a whole article's time, with its thinking capped", async () => {
    const db = new FakeFirestore();
    const plan = seed(db);
    await startReview(ctx, { plan, by: "person" }, deps(db));
    const generate = vi.fn(async () => changes());
    await runAll(deps(db, { generate }));
    const [, opts] = generate.mock.calls[0] as unknown as [string, { timeoutMs: number; thinkingBudget: number; json: boolean }];
    expect(opts).toMatchObject({ thinkingBudget: 2048, json: true });
    expect(opts.timeoutMs).toBeGreaterThan(40_000);
    expect(opts.timeoutMs).toBeLessThanOrEqual(70_000);
  });

  it("keeps no search when Disconnect erases Search Console's numbers while a step runs", async () => {
    const erase = async (db: FakeFirestore) => {
      await clearSearchConsoleDue(ctx, { db, now: NOW });
      await clearSearchConsoleRefreshes(ctx, "dcn_1", "all", { db });
    };
    const SEARCH = "can i see which prompts cite my competitors";
    const review = (db: FakeFirestore) => db.raw("article_reviews", "ar_plan_1") as unknown as ArticleReviewDoc;
    const watched = () => {
      const db = new FakeFirestore();
      db.seed("freshness_watch", "fw_ten_A", { tenantId: "ten_A", pages: [], due: [], nextAt: NOW.toISOString() });
      return db;
    };
    // While it reads the brand, which is when it finds the searches.
    const db = watched();
    let seen = "";
    const d = deps(db, {
      pageSearches: async () => {
        await erase(db);
        return { rows: [{ query: SEARCH, impressions: 410, clicks: 3, position: 8.2 }], note: null };
      },
      generate: async (prompt: string) => ((seen = prompt), changes()),
    });
    await startReview(ctx, { plan: seed(db), by: "person" }, d);
    await runAll(d);
    expect(review(db).evidence.find((e) => e.kind === "page_search")).toMatchObject({ text: "", detail: "" });
    expect(JSON.stringify(review(db))).not.toContain("410 impressions");
    // Nor is the blank line shown to the model.
    expect(seen).not.toContain("[page_search]");
    // While it writes the changes, one of which stands on a search.
    const late = watched();
    const e = deps(late, { generate: async () => (await erase(late), changes()) });
    await startReview(ctx, { plan: seed(late), by: "person" }, e);
    await runAll(e);
    const onSearch = review(late).evidence.find((x) => x.kind === "page_search")!;
    expect(onSearch).toMatchObject({ text: "", detail: "" });
    expect(review(late).proposals.filter((p) => p.evidenceIds.includes(onSearch.id)).map((p) => p.why)).toEqual([""]);
    expect(review(late).proposals.find((p) => p.kind === "newer_figure")!.why).toBe("Newer survey");
    // An erase whose count moved on before the step began, and that reached the review while it ran.
    const early = watched();
    const f = deps(early, { generate: async () => (await clearSearchConsoleRefreshes(ctx, "dcn_1", "all", { db: early }), changes()) });
    await startReview(ctx, { plan: seed(early), by: "person" }, f);
    for (let i = 0; i < 4; i += 1) await advanceReview(ctx, "plan_1", { deadlineMs: Date.now() + 60_000 }, f);
    expect(review(early).step).toBe("propose");
    await clearSearchConsoleDue(ctx, { db: early, now: NOW });
    expect(await advanceReview(ctx, "plan_1", { deadlineMs: Date.now() + 60_000 }, f)).toMatchObject({ state: "ready" });
    expect(review(early).proposals.filter((p) => p.evidenceIds.includes(onSearch.id)).map((p) => p.why)).toEqual([""]);
  });

  it("keeps what it proposed on its record though taking a search back out fails", async () => {
    const db = new FakeFirestore();
    db.seed("freshness_watch", "fw_ten_A", { tenantId: "ten_A", pages: [], due: [], nextAt: NOW.toISOString() });
    const d = deps(db);
    await startReview(ctx, { plan: seed(db), by: "person" }, d);
    for (let i = 0; i < 4; i += 1) await advanceReview(ctx, "plan_1", { deadlineMs: Date.now() + 60_000 }, d);
    // The step's own claim, its save and the record go through; the next write doesn't.
    let writes = 0;
    const flaky = new Proxy(db, {
      get(target, key) {
        if (key === "runTransaction") return async (fn: unknown) => {
          if ((writes += 1) > 3) throw new Error("UNAVAILABLE");
          return (target.runTransaction as (f: unknown) => Promise<unknown>).call(target, fn);
        };
        const v = Reflect.get(target, key, target) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
    const erasing = deps(flaky, { generate: async () => (await clearSearchConsoleDue(ctx, { db, now: NOW }), changes()) });
    await expect(advanceReview(ctx, "plan_1", { deadlineMs: Date.now() + 60_000 }, erasing)).rejects.toThrow("UNAVAILABLE");
    const review = db.raw("article_reviews", "ar_plan_1") as unknown as ArticleReviewDoc;
    expect(review.state).toBe("ready");
    expect(db.raw("refresh_records", `rr_${review.reviewId}`)).toMatchObject({ proposal: { count: review.proposals.length }, observation: { liveUrl: live.url } });
  });

  it("says what it couldn't read, and tries a failed step again before giving up", async () => {
    const db = new FakeFirestore();
    const plan = seed(db);
    await startReview(ctx, { plan, by: "person" }, deps(db));
    const d = deps(db, { pageSearches: async () => ({ rows: [], note: REVIEW_NOTES.noSearchConsole }), generate: async () => null });
    let now = NOW.getTime();
    d.now = () => new Date(now);
    let r: ArticleReviewDoc | null = null;
    for (let i = 0; i < 10; i++) {
      r = (await advanceReview(ctx, "plan_1", { deadlineMs: Date.now() + 60_000 }, d)) ?? r;
      now += 3 * 60_000;
    }
    expect(r).toMatchObject({ state: "failed", error: "propose_failed", notes: [REVIEW_NOTES.noSearchConsole] });
  });

  it("finds nothing worth changing: the clock starts again and Updated stays", async () => {
    const db = new FakeFirestore();
    const plan = seed(db);
    await startReview(ctx, { plan, by: "person" }, deps(db));
    const r = await runAll(deps(db, { checkLink: async () => "ok", generate: async () => JSON.stringify({ changes: [] }) }));
    expect(r).toMatchObject({ state: "nothing", proposals: [] });
    const node = stored(db);
    expect(node.blog?.freshness?.events.map((e) => e.kind)).toEqual(["checked"]);
    expect(node.blog?.dates?.updated).toBeUndefined();
    expect((db.raw("refresh_records", `rr_${r!.reviewId}`) as unknown as RefreshRecord).decision).toMatchObject({ outcome: "nothing", accepted: 0 });
  });

  it("moves running reviews on from the tick, a few a tick", async () => {
    const db = new FakeFirestore();
    const plan = seed(db);
    await startReview(ctx, { plan, by: "autopilot" }, deps(db));
    const d = deps(db, { listTenants: async () => [{ id: "ten_A", region: "us", status: "active" }] as never });
    expect(await runRefreshReviews({ deadlineMs: Date.now() + 90_000 }, d)).toEqual({ brands: 1, advanced: 1 });
    expect((await readReview(ctx, "plan_1", d))!.step).toBe("sources");
  });
});

describe("checking a proposed change", () => {
  const ev = new Map([
    ["e1", { id: "e1", kind: "new_fact" as const, text: NEW_FACT, url: "https://new.example.org/2026", year: 2026, detail: "New Survey" }],
    ["e2", { id: "e2", kind: "page_search" as const, text: "track competitor citations", url: null, year: null, detail: "" }],
  ]);
  const ok = { kind: "newer_figure", old: OLD_LINE, new: `${NEW_FACT} [New Survey, 2026](https://new.example.org/2026)`, after: null, evidence: ["e1"], why: "" };

  it("keeps a change whose text, figures and links hold", () => {
    expect(checkProposal(BODY, ok, ev, new Set(), "p1")).toMatchObject({ real: true, ticked: true });
  });

  it("drops one that doesn't", () => {
    const no = (over: object) => checkProposal(BODY, { ...ok, ...over }, ev, new Set(), "p1");
    expect(no({ old: "Not in the article." })).toBeNull();
    expect(no({ old: "# What is AI search visibility monitoring?" })).toBeNull();
    expect(no({ new: "In 2026, 99% asked first." })).toBeNull();
    expect(no({ new: `${NEW_FACT} [Elsewhere](https://elsewhere.example.com)` })).toBeNull();
    expect(no({ kind: "rewrite_everything" })).toBeNull();
    expect(no({ evidence: ["e9"] })).toBeNull();
    expect(no({ evidence: ["e2"] })).toBeNull();
    expect(no({ new: `${NEW_FACT} It's a game-changer.` })).toBeNull();
    // A new section needs its own heading, a short answer, and a heading of the article to follow.
    const section = { kind: "answer_search", old: null, evidence: ["e2"], after: "How does it work?" };
    expect(no({ ...section, new: "No heading here." })).toBeNull();
    expect(no({ ...section, new: "## Too short\n\nJust a few words." })).toBeNull();
    expect(no({ ...section, new: SECTION, after: "No such heading" })).toBeNull();
    expect(no({ ...section, new: SECTION })).toMatchObject({ kind: "answer_search", after: "How does it work?" });
    // One a person dismissed before.
    expect(checkProposal(BODY, ok, ev, new Set([fingerprintOf("newer_figure", [ev.get("e1")!])]), "p1")).toBeNull();
  });

  it("never lets a competitor's number in a question research found back a change (CONTENT_THEIR_FIGURES_ENABLED)", () => {
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "true");
    const asked = "Why do 73% of teams switch tracking tools?";
    const section = `## Why do teams switch tracking tools?\n\n73% of teams switch within a year. ${Array.from({ length: 36 }, (_, i) => `word${i % 9}`).join(" ")}.`;
    const theirs = new Map([["e3", { id: "e3", kind: "new_question" as const, text: asked, url: null, year: null, detail: "Asked now, found by research", theirFigures: ["73"] }]]);
    const proposal = { kind: "new_question", old: null, new: section, after: "How does it work?", evidence: ["e3"], why: "" };
    expect(checkProposal(BODY, proposal, theirs, new Set(), "p1")).toBeNull();
    // The same question with no competitor behind its number, or the switch off: as before.
    const mine = new Map([["e3", { ...theirs.get("e3")!, theirFigures: undefined }]]);
    expect(checkProposal(BODY, proposal, mine, new Set(), "p1")).toMatchObject({ kind: "new_question" });
    vi.stubEnv("CONTENT_THEIR_FIGURES_ENABLED", "false");
    expect(checkProposal(BODY, proposal, theirs, new Set(), "p1")).toMatchObject({ kind: "new_question" });
  });

  it("puts a new section after the heading it names, else before the closing sections", () => {
    expect(insertSection(BODY, SECTION, "How does it work?")).toMatch(/detail\d+\.\n\n## Can I see which prompts[\s\S]*\n\n## Sources/);
    expect(insertSection(BODY, SECTION, null)).toMatch(/## Can I see which prompts[\s\S]*\n\n## Sources/);
  });
});

describe("Apply", () => {
  async function ready(db: FakeFirestore) {
    const plan = seed(db);
    await startReview(ctx, { plan, by: "person" }, deps(db));
    return runAll(deps(db));
  }

  it("makes the ticked changes in code, keeps a version, moves Updated and sends the article back for approval", async () => {
    const db = new FakeFirestore();
    const r = await ready(db);
    const out = await applyReview(ctx, { workspace: { id: "ws1", name: "Acme" }, planId: "plan_1", ids: ["p1", "p2"] }, { db, now: () => NOW });
    expect(out).toMatchObject({ ok: true, applied: 2, skipped: 0, real: true });
    // It answers with the saved copy: the open article runs the fact check next, as its own request.
    expect(out.ok && out.node.body).toContain("See the guide.");
    // The brief it saved comes back, so the canvas's next save keeps the new source.
    expect(out.ok && out.brief?.sources.map((s) => s.url)).toEqual(["https://new.example.org/2026", "https://old.example.org/survey"]);
    const node = stored(db);
    expect(node.status).toBe("generated");
    expect(node.body).toContain("See the guide.");
    expect(node.body).toContain(`${NEW_FACT.replace(/\.$/, "")} [New Survey, 2026](https://new.example.org/2026).`);
    expect(node.body).not.toContain("Can I see which prompts");
    expect(node.blog?.dates).toEqual({ ...dates, updated: { at: NOW.toISOString(), source: "change" } });
    expect(node.blog?.freshness).toMatchObject({ state: "fresh", events: [{ kind: "updated", clockDays: 30 }] });
    expect(node.blog?.live).toEqual(live);
    // The copy it replaced is a version; the new source is on the brief, so the fact check keeps its link.
    expect((await listVersions(ctx, "plan_1", { db })).map((v) => v.reason)).toEqual(["apply"]);
    expect((db.raw(PLANS, "plan_1") as ContentPlan).blog?.sources.map((s) => s.url)).toEqual(["https://new.example.org/2026", "https://old.example.org/survey"]);
    // The one left is dismissed for good, and the record says what was decided.
    const after = await readReview(ctx, "plan_1", { db });
    expect(after).toMatchObject({ state: "applied" });
    expect(after!.dismissed).toEqual([r!.proposals[2]!.fingerprint]);
    expect((db.raw("refresh_records", `rr_${r!.reviewId}`) as unknown as RefreshRecord).decision).toMatchObject({ outcome: "applied", accepted: 2, real: true, byUid: "u1" });
    // Applying twice does nothing.
    expect(await applyReview(ctx, { workspace: { id: "ws1", name: "Acme" }, planId: "plan_1", ids: ["p1"] }, { db, now: () => NOW })).toMatchObject({ ok: false, error: "not_ready" });
  });

  it("counts link fixes alone as a check: Updated stays", async () => {
    const db = new FakeFirestore();
    await ready(db);
    const out = await applyReview(ctx, { workspace: { id: "ws1", name: "Acme" }, planId: "plan_1", ids: ["p1"] }, { db, now: () => NOW });
    expect(out).toMatchObject({ ok: true, real: false });
    expect(stored(db).blog?.dates?.updated).toBeUndefined();
    expect(stored(db).blog?.freshness?.events.map((e) => e.kind)).toEqual(["checked"]);
  });

  it("skips a change whose text the team has edited since, and refuses another brand", async () => {
    const db = new FakeFirestore();
    await ready(db);
    const plan = db.raw(PLANS, "plan_1") as ContentPlan;
    plan.graph.nodes[0]!.body = BODY.replace(OLD_LINE, "Edited by hand.");
    db.seed(PLANS, "plan_1", plan);
    expect(await applyReview(OTHER, { workspace: { id: "ws1", name: "Acme" }, planId: "plan_1", ids: ["p1"] }, { db, now: () => NOW })).toMatchObject({ ok: false, status: 404 });
    const out = await applyReview(ctx, { workspace: { id: "ws1", name: "Acme" }, planId: "plan_1", ids: ["p1", "p2"] }, { db, now: () => NOW });
    expect(out).toMatchObject({ ok: true, applied: 1, skipped: 1 });
  });

  it("a save from a page behind Apply keeps the applied copy; a person's own edit, a later version and another brand don't", async () => {
    const db = new FakeFirestore();
    await ready(db);
    const stale = (db.raw(PLANS, "plan_1") as ContentPlan).graph;
    expect(await applyReview(ctx, { workspace: { id: "ws1", name: "Acme" }, planId: "plan_1", ids: ["p1", "p2"] }, { db, now: () => NOW })).toMatchObject({ ok: true });
    const after = db.raw(PLANS, "plan_1") as ContentPlan;
    const applied = after.graph.nodes[0]!;
    const soon = { db, now: () => new Date(NOW.getTime() + 60_000) };
    // The page still holds the copy Apply replaced, and a person pressed Approve on it.
    const sent = { ...stale, nodes: stale.nodes.map((n) => (n.id === applied.id ? { ...n, status: "approved" as const } : n)) };
    const out = await keepAppliedCopy(ctx, after, sent, soon);
    expect(out.kept).toEqual([applied.id]);
    expect(out.graph.nodes[0]).toMatchObject({ body: applied.body, status: "generated" });
    expect(out.graph.nodes[0]!.made).toEqual(applied.made);
    // Another brand's save never reads this brand's review.
    expect((await keepAppliedCopy(OTHER, after, sent, soon)).kept).toEqual([]);
    // A person's own edit goes through as sent.
    const edited = { ...sent, nodes: sent.nodes.map((n) => ({ ...n, body: `${n.body}\n\nOne more line.` })) };
    expect(await keepAppliedCopy(ctx, after, edited, soon)).toEqual({ graph: edited, kept: [] });
    // Half an hour on, the save is a person's to make.
    expect((await keepAppliedCopy(ctx, after, sent, { db, now: () => new Date(NOW.getTime() + KEEP_APPLIED_MS + 1) })).kept).toEqual([]);
    // Switched off, a save is as before.
    vi.stubEnv("BLOG_REFRESH_ENABLED", "false");
    expect((await keepAppliedCopy(ctx, after, sent, soon)).kept).toEqual([]);
    vi.stubEnv("BLOG_REFRESH_ENABLED", "true");
    // Once something else replaced the applied copy (Regenerate, Restore), the old copy is a person's choice.
    await saveVersion(ctx, { plan: after, node: applied, reason: "regenerate" }, soon);
    expect((await keepAppliedCopy(ctx, after, sent, soon)).kept).toEqual([]);
  });

  it("settles what the article was due for, so the next day's look doesn't raise the link Apply replaced or the drop in clicks again", async () => {
    const db = new FakeFirestore();
    await ready(db);
    const plan = db.raw(PLANS, "plan_1") as ContentPlan;
    const hub = plan.graph.nodes[0]!;
    // What the last look found: a dead link, and fewer clicks.
    hub.blog!.freshness = {
      ...hub.blog!.freshness!,
      deadLinks: ["https://gone.example.com/guide"],
      linksCheckedAt: NOW.toISOString(),
      reasons: [
        { kind: "losing_clicks", detail: "Search Console: 120 clicks, down from 260.", hard: true },
        { kind: "dead_link", detail: "1 link no longer opens", hard: true },
      ],
    };
    db.seed(PLANS, "plan_1", plan);
    expect(await applyReview(ctx, { workspace: { id: "ws1", name: "Acme" }, planId: "plan_1", ids: ["p1", "p2"] }, { db, now: () => NOW })).toMatchObject({ ok: true, real: true });
    const { sweepBrand } = await import("./freshnessWatch");
    const next = new Date(NOW.getTime() + 86_400_000);
    await sweepBrand(ctx, {} as never, {
      db,
      now: () => next,
      losingPages: async () => new Map([["acme.example/blog/visibility", "Search Console: 120 clicks, down from 260."]]),
      reachPages: async () => new Map(),
      openQuestions: async () => new Map(),
      checkLink: async () => "ok",
      pageDates: async () => null,
    });
    expect(stored(db).blog?.freshness).toMatchObject({ state: "fresh", reasons: [] });
  });

  it("keeps the copy it replaces at the moment it was applied, so the daily look can tell the two apart", async () => {
    const db = new FakeFirestore();
    await ready(db);
    let tick = NOW.getTime();
    const now = () => new Date((tick += 40));
    expect((await applyReview(ctx, { workspace: { id: "ws1", name: "Acme" }, planId: "plan_1", ids: ["p2"] }, { db, now })).ok).toBe(true);
    const [version] = (db.raw("article_versions", "av_plan_1") as { versions: Array<{ at: string; body: string }> }).versions;
    expect(version!.body).toBe(BODY);
    expect(version!.at).toBe(stored(db).blog!.dates!.updated!.at);
  });

  it("Dismiss the rest: none comes back, and it counts as a check", async () => {
    const db = new FakeFirestore();
    const r = await ready(db);
    expect(await dismissReview(ctx, { workspaceId: "ws1", planId: "plan_1" }, { db, now: () => NOW })).toMatchObject({ ok: true, review: { state: "dismissed" } });
    expect(stored(db).blog?.freshness?.events.map((e) => e.kind)).toEqual(["checked"]);
    // The next review proposes none of them again.
    const plan = db.raw(PLANS, "plan_1") as ContentPlan;
    await startReview(ctx, { plan, by: "person" }, deps(db));
    const next = await runAll(deps(db));
    expect(next!.reviewId).not.toBe(r!.reviewId);
    expect(next).toMatchObject({ state: "nothing", proposals: [] });
  });
});

describe("what a person did about why an article was due (RULE_RESULTS_KEPT_ENABLED)", () => {
  const FIGURE = "Its figure is from 2024, and a newer one is out";
  const reasons = [
    { kind: "losing_clicks" as const, detail: "41 clicks in the 28 days to 20 Nov, down from 96 in the 28 days before.", hard: true },
    { kind: "old_figure" as const, detail: FIGURE, hard: true },
    { kind: "dead_link" as const, detail: "1 link no longer opens", hard: true },
  ];
  beforeEach(() => {
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "true");
  });
  async function due(db: FakeFirestore, over: Partial<ReviewDeps> = {}) {
    seed(db);
    const plan = db.raw(PLANS, "plan_1") as ContentPlan;
    const hub = plan.graph.nodes[0]!;
    hub.blog = { ...hub.blog!, freshness: { ...freshness, reasons } };
    db.seed(PLANS, "plan_1", plan as unknown as Record<string, unknown>);
    await startReview(ctx, { plan, by: "person" }, { ...deps(db), ...over });
    return runAll({ ...deps(db), ...over });
  }
  const answered = async (db: FakeFirestore) => (await forTenant(ctx, db).loopDays.find()).filter((d) => d.id.includes(":refresh_due:"));
  const answers = async (db: FakeFirestore) => (await answered(db)).map((d) => [d.id.split(":").at(-1), (d.d as { picks: Array<{ picked: string }> }).picks.map((p) => p.picked)]).sort();

  it("keeps changed under each reason it was due for, once a person applies something", async () => {
    const db = new FakeFirestore();
    const r = await due(db);
    expect(r!.why.due).toEqual(["losing_clicks", "old_figure"]);
    expect((db.raw("refresh_records", `rr_${r!.reviewId}`) as unknown as RefreshRecord).observation.due).toEqual(["losing_clicks", "old_figure"]);
    expect(await answers(db)).toEqual([]);
    expect(await applyReview(ctx, { workspace: { id: "ws1", name: "Acme" }, planId: "plan_1", ids: ["p1", "p2"] }, { db, now: () => NOW })).toMatchObject({ ok: true, real: true });
    expect(await answers(db)).toEqual([["losing_clicks", ["changed"]], ["old_figure", ["changed"]]]);
    // Names from a fixed list, a hash and a day: no address, no words, and nobody.
    const kept = JSON.stringify(await answered(db));
    for (const w of ["plan_1", "acme.example", "41", "2024", "u1", r!.reviewId]) expect(kept).not.toContain(w);
  });

  it("keeps nothing needed when a person takes only a link's fix and leaves every real change", async () => {
    const db = new FakeFirestore();
    await due(db);
    expect(await applyReview(ctx, { workspace: { id: "ws1", name: "Acme" }, planId: "plan_1", ids: ["p1"] }, { db, now: () => NOW })).toMatchObject({ ok: true, real: false });
    expect(await answers(db)).toEqual([["losing_clicks", ["nothing"]], ["old_figure", ["nothing"]]]);

    // With only links to fix, nobody was asked about anything else.
    const links = new FakeFirestore();
    const r = await due(links, { generate: async () => JSON.stringify({ changes: [] }) });
    expect(r!.proposals.map((p) => p.real)).toEqual([false]);
    await applyReview(ctx, { workspace: { id: "ws1", name: "Acme" }, planId: "plan_1", ids: ["p1"] }, { db: links, now: () => NOW });
    expect(await answers(links)).toEqual([]);
  });

  it("keeps no answer when a person presses Done on figures to change by hand: they may well have changed them", async () => {
    const db = new FakeFirestore();
    const r = await due(db);
    db.seed("article_reviews", r!.id, { ...(db.raw("article_reviews", r!.id) as object), proposals: [], byHand: ["fig_1"] });
    expect(await dismissReview(ctx, { workspaceId: "ws1", planId: "plan_1" }, { db, now: () => NOW })).toMatchObject({ ok: true });
    expect(await answers(db)).toEqual([]);
    // Nor when they take only a link's fix beside one.
    const links = new FakeFirestore();
    const with_ = await due(links);
    links.seed("article_reviews", with_!.id, { ...(links.raw("article_reviews", with_!.id) as object), byHand: ["fig_1"] });
    expect(await applyReview(ctx, { workspace: { id: "ws1", name: "Acme" }, planId: "plan_1", ids: ["p1"] }, { db: links, now: () => NOW })).toMatchObject({ ok: true, real: false });
    expect(await answers(links)).toEqual([]);
  });

  it("keeps nothing needed when a person dismisses every change, and no answer when YouGrow found nothing", async () => {
    const db = new FakeFirestore();
    await due(db);
    await dismissReview(ctx, { workspaceId: "ws1", planId: "plan_1" }, { db, now: () => NOW });
    expect(await answers(db)).toEqual([["losing_clicks", ["nothing"]], ["old_figure", ["nothing"]]]);

    const quiet = new FakeFirestore();
    const none = await due(quiet, { steps: { propose: async () => ({ proposals: [], finish: "nothing" as const }) } });
    expect(none!.active).toBe(false);
    expect(await answers(quiet)).toEqual([]);
  });

  it("keeps none of it with the switch off", async () => {
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "");
    const db = new FakeFirestore();
    const r = await due(db);
    expect(r!.why).not.toHaveProperty("due");
    await dismissReview(ctx, { workspaceId: "ws1", planId: "plan_1" }, { db, now: () => NOW });
    expect(await answers(db)).toEqual([]);
  });
});

describe("a review started for a brand map question (Next up's Add to that article)", () => {
  const ASKED = { id: "q_askedqst1", text: "Can I see which prompts cite my competitors?" };

  it("leads with the question, and applying a change for it marks it answered in the brief", async () => {
    const db = new FakeFirestore();
    const plan = seed(db);
    await startReview(ctx, { plan, by: "person", question: ASKED }, deps(db));
    let seen = "";
    const generate = async (prompt: string) => {
      seen = prompt;
      const id = new RegExp(`(e\\d+) \\[open_question\\] ${ASKED.text.replace(/[?]/g, "\\?")}`).exec(prompt)?.[1] ?? "e0";
      return JSON.stringify({ changes: [{ kind: "new_question", old: null, new: SECTION, after: "How does it work?", evidence: [id], why: "You chose to add it here" }] });
    };
    const r = await runAll(deps(db, { generate, pageSearches: async () => ({ rows: [], note: null }) }));
    expect(seen).toContain(`[open_question] ${ASKED.text}`);
    expect(r!.evidence.find((e) => e.kind === "open_question")).toMatchObject({ text: ASKED.text, detail: "On your brand map: you chose to add it to this article" });
    const p = r!.proposals.find((x) => x.kind === "new_question");
    expect(p).toBeTruthy();
    const out = await applyReview(ctx, { workspace: { id: "ws1", name: "Acme" }, planId: "plan_1", ids: [p!.id] }, { db, now: () => NOW });
    expect(out.ok).toBe(true);
    expect((db.raw(PLANS, "plan_1") as ContentPlan).blog?.questions).toEqual(expect.arrayContaining([expect.objectContaining({ question: ASKED.text, ref: ASKED.id })]));
  });
});

describe("their points in a review (REFRESH_THEIR_POINTS_ENABLED)", () => {
  const ON = ["COMPETITORS_ENABLED", "COMPETITOR_ARTICLES_ENABLED", "COMPETITOR_ARTICLES_PLANNING_ENABLED", "COMPETITOR_COVERAGE_ENABLED", "REFRESH_THEIR_POINTS_ENABLED"];
  const PRICING = "Show what a tracking tool costs for a small team";
  const PROMPTS = "Track the prompts buyers ask, not only keywords";
  const COVERED_ONE = "Explain how engines are asked";

  /** The article as the watch left it: raised by a made-up competitor's article, and a brief that keeps what they cover. */
  async function seedRaised(db: FakeFirestore): Promise<ContentPlan> {
    const plan = seed(db);
    const raised = { articleId: "p_rival", competitor: "Rivalco", title: "", url: "", publishedAt: "2026-11-20", missing: [PRICING, PROMPTS], at: "2026-11-21T08:00:00.000Z" };
    const hub = { ...plan.graph.nodes[0]!, blog: { ...plan.graph.nodes[0]!.blog!, freshness: { ...freshness, theirPoints: { seen: ["p_rival"], raised } } } };
    const next = { ...plan, graph: { ...plan.graph, nodes: [hub] }, blog: BlogBriefSchema.parse({ ...plan.blog, theirCoverage: { points: [{ text: COVERED_ONE, by: ["Rivalco", "Other Co"] }], pages: [], at: "2026-11-19T00:00:00.000Z" } }) };
    db.seed(PLANS, plan.id, next as never);
    db.seed("competitor_articles", "p_rival", { tenantId: "ten_A", competitorId: "cmp_rival", status: "read", version: 4, points: [PRICING, PROMPTS, "Costs 40% less than an agency"] } as never);
    return next as ContentPlan;
  }

  it("works out the points the article doesn't cover itself, adds no model call, and never shows the model who makes them", async () => {
    for (const s of ON) vi.stubEnv(s, "true");
    const db = new FakeFirestore();
    const plan = await seedRaised(db);
    const covered = vi.fn(async () => ({ covered: [COVERED_ONE], missing: [PRICING, PROMPTS] }));
    const prompts: string[] = [];
    const generate = vi.fn(async (prompt: string) => {
      prompts.push(prompt);
      return changes();
    });
    await startReview(ctx, { plan, by: "person" }, deps(db));
    const r = await runAll(deps(db, { coveredIn: covered as never, canUseTheirs: async () => true, generate }));
    // The competitor article's points read afresh (the one with a number left out) and the brief's, against the copy.
    expect(covered).toHaveBeenCalledWith(ctx, [PRICING, PROMPTS, COVERED_ONE], BODY, { db });
    expect(r!.evidence.filter((e) => e.kind === "their_point")).toEqual([
      expect.objectContaining({ text: PRICING, url: null, year: null, detail: "Rivalco", names: ["Rivalco"] }),
      expect.objectContaining({ text: PROMPTS, url: null, year: null, detail: "Rivalco", names: ["Rivalco"] }),
    ]);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(prompts[0]).toContain("a point competitors' articles on this question make that the article doesn't (a their_point item)");
    expect(prompts[0]).toMatch(/e\d+ \[their_point\] Show what a tracking tool costs for a small team\n/);
    expect(prompts[0]).not.toContain("Rivalco");
    expect(r!.why.reasons.at(-1)).toContain("Rivalco published on this on 20 Nov and covers 2 points yours doesn't");
    // Still one review of the month's 20.
    expect(await reviewsThisMonth(ctx, { db, now: () => NOW })).toBe(1);
  });

  it("finds none when meaning can't be read, with the switch off, or without competitor articles; off, the prompt is as before", async () => {
    for (const s of ON) vi.stubEnv(s, "true");
    for (const [over, label] of [
      [{ coveredIn: (async () => null) as never, canUseTheirs: async () => true }, "unknown"],
      [{ coveredIn: (async () => ({ covered: [], missing: [PRICING, PROMPTS] })) as never, canUseTheirs: async () => false }, "not granted"],
    ] as const) {
      const db = new FakeFirestore();
      const plan = await seedRaised(db);
      await startReview(ctx, { plan, by: "person" }, deps(db));
      const r = await runAll(deps(db, over));
      expect(r!.evidence.filter((e) => e.kind === "their_point"), label).toEqual([]);
    }
    vi.stubEnv("REFRESH_THEIR_POINTS_ENABLED", "false");
    const db = new FakeFirestore();
    const plan = await seedRaised(db);
    const prompts: string[] = [];
    await startReview(ctx, { plan, by: "person" }, deps(db));
    const r = await runAll(deps(db, { coveredIn: (async () => ({ covered: [], missing: [PRICING] })) as never, canUseTheirs: async () => true, generate: async (p: string) => (prompts.push(p), changes()) }));
    expect(r!.evidence.filter((e) => e.kind === "their_point")).toEqual([]);
    expect(prompts[0]).not.toContain("their_point");
    // Nor does a raise left on the record show in why it ran.
    expect(r!.why.reasons.join(" ")).not.toContain("Rivalco");
    // The prompt as rendered before this change, byte for byte, with no point of theirs to weigh.
    const { renderPrompt } = await import("@/lib/agents/prompts/registry");
    const { createHash } = await import("node:crypto");
    const fixed = renderPrompt("content.blog_refresh_propose", { brand_name: "Acme Physio", today: "2026-11-30", max: 6, evidence: "e1 [page_search] knee clicking (40 impressions)", article: "# Why does my knee click?\n\nBecause." });
    expect(createHash("sha256").update(fixed).digest("hex").slice(0, 16)).toBe("62a0ff4cef25c984");
  });

  it("never lets their point back a figure, a link or their name", () => {
    const point = { id: "e7", kind: "their_point" as const, text: PRICING, url: null, year: null, detail: "Rivalco, Other Co, Third Co and 1 more", names: ["Rivalco", "Other Co", "Third Co", "Fourth, Ltd"] };
    const ev = new Map([["e7", point]]);
    const section = (text: string) => ({ kind: "answer_search", old: null, new: `## What does tracking cost a small team?\n\n${text} ${Array.from({ length: 36 }, (_, i) => `word${i % 9}`).join(" ")}.`, after: "How does it work?", evidence: ["e7"], why: "" });
    expect(checkProposal(BODY, section("Plans differ by how many prompts you track."), ev, new Set(), "p1")).toMatchObject({ kind: "answer_search" });
    // A number only their point could give.
    expect(checkProposal(BODY, section("Most teams pay 40% less."), new Map([["e7", { ...point, text: `${PRICING}, 40% less` }]]), new Set(), "p1")).toBeNull();
    // A link to their page, or any page the evidence doesn't name.
    expect(checkProposal(BODY, section("See [their prices](https://rivalco.example/pricing)."), ev, new Set(), "p1")).toBeNull();
    // Their name: any of them, also one past the first three, and one with a comma in it.
    expect(checkProposal(BODY, section("Unlike Rivalco, plans differ by prompts."), ev, new Set(), "p1")).toBeNull();
    expect(checkProposal(BODY, section("Unlike Fourth, Ltd, plans differ by prompts."), ev, new Set(), "p1")).toBeNull();
  });
});

describe("newer sources the press led to, in a review (PUBLISHER_REFRESH_ENABLED)", () => {
  const ON = ["COMPETITORS_ENABLED", "PUBLISHERS_ENABLED", "PUBLISHER_ARTICLES_ENABLED", "PUBLISHER_SOURCES_ENABLED", "PUBLISHER_REFRESH_ENABLED"];
  const VIA = { publisher: "Runners' Weekly", title: "What buyers ask first", url: "https://www.runners-weekly.example/buyers" };
  const RAISED_FACT = "In 2026, 61% of software buyers asked an AI assistant before a vendor call.";
  const press = (over: Partial<PressSource> = {}): PressSource => ({ url: "https://press-study.example.org/2026", title: "Buyer study 2026", publisher: "Example Research", year: 2026, fact: RAISED_FACT, figure: "61%", kind: "named", via: VIA, ...over });
  const TWO = press({ url: "https://press-two.example.org/report", title: "Report", publisher: "Example Labs", fact: "Of the buyers, 57% read an AI answer first.", figure: "57%" });
  const OWN = press({ url: VIA.url, title: VIA.title, publisher: "Runners' Weekly", fact: "In our reader survey, 44% of buyers asked an AI tool first.", figure: "44%", kind: "their_own" });
  const RIVALS = [{ site: "rivalco.example", name: "Rivalco" }];

  /** The article as the watch left it, raised by a newer source; research's fresh look at the press finds more. */
  function seedRaised(db: FakeFirestore): ContentPlan {
    const plan = seed(db);
    const hub = { ...plan.graph.nodes[0]!, blog: { ...plan.graph.nodes[0]!.blog!, freshness: { ...freshness, newerSource: { raised: { articleId: "pa_pub_aaaaaaaaaaaa_0123456789abcdef", source: press(), figureYear: 2026, than: "sources" as const, at: "2026-11-21T08:00:00.000Z" } } } } };
    const next = { ...plan, graph: { ...plan.graph, nodes: [hub] } };
    db.seed(PLANS, plan.id, next as never);
    return next as ContentPlan;
  }
  /** Research's fresh look at the press: the publisher articles it read (their pages, with their dates) and the sources they led to. */
  const researchWith = (sources: PressSource[], pages: Array<{ url: string; publishedAt: string | null }>): ReviewDeps["research"] => async (input) =>
    ({
      brief: BlogBriefSchema.parse({
        ...input.plan.blog,
        sources: [{ url: "https://new.example.org/2026", title: "New Survey", publisher: "New Survey", year: 2026, fact: NEW_FACT, status: "verified" }],
        press: BlogPressSchema.parse({ sources, pages: pages.map((p) => ({ ...p, title: "What buyers ask first", publisher: "Runners' Weekly" })), at: "2026-11-25T09:00:00.000Z" }),
      }),
      searched: true,
      found: { questions: 0, links: 0, facts: 1, sources: 1, verifiedSources: 1 },
    }) as never;
  const research: ReviewDeps["research"] = async (input) =>
    ({
      brief: BlogBriefSchema.parse({
        ...input.plan.blog,
        sources: [{ url: "https://new.example.org/2026", title: "New Survey", publisher: "New Survey", year: 2026, fact: NEW_FACT, status: "verified" }],
        press: BlogPressSchema.parse({
          pages: [{ title: VIA.title, publisher: VIA.publisher, publishedAt: "2026-11-20", url: VIA.url }],
          sources: [
            TWO,
            // Already cited by the article, older than its own, at a competitor's site, or reported by one: never.
            press({ url: "https://old.example.org/survey", fact: "In 2026, 50% of buyers asked first." }),
            press({ url: "https://older.example.org/2023", year: 2023, fact: "In 2023, 20% of buyers asked first." }),
            press({ url: "https://rivalco.example/study", fact: "In 2026, 70% of buyers asked first." }),
            press({ url: "https://neutral.example.org/x", fact: "In 2026, 33% of buyers asked first.", via: { ...VIA, url: "https://www.rivalco.example/news" } }),
            OWN,
          ],
          at: "2026-11-25T09:00:00.000Z",
        }),
      }),
      searched: true,
      found: { questions: 0, links: 0, facts: 1, sources: 1, verifiedSources: 1 },
    }) as never;
  const newer = `In 2026, 61% of software buyers asked an AI assistant before a vendor call [Example Research, 2026](${press().url}).`;
  const pressDeps = (db: FakeFirestore, over: Partial<ReviewDeps> = {}) => deps(db, { research, canUsePress: async () => true, competitors: async () => RIVALS, ...over });

  it("weighs the raised source and research's newer ones, cites the original on Apply, and refuses a figure its fact doesn't hold", async () => {
    for (const s of ON) vi.stubEnv(s, "true");
    const db = new FakeFirestore();
    const plan = seedRaised(db);
    const prompts: string[] = [];
    const generate = vi.fn(async (prompt: string) => {
      prompts.push(prompt);
      const id = /(e\d+) \[press_source\] In 2026, 61%/.exec(prompt)?.[1] ?? "e0";
      return JSON.stringify({
        changes: [
          { kind: "newer_figure", old: OLD_LINE, new: newer, after: null, evidence: [id], why: "Newer study" },
          // A figure its fact doesn't hold: refused.
          { kind: "newer_figure", old: OLD_LINE, new: `In 2026, 75% of software buyers asked first [Example Research, 2026](${press().url}).`, after: null, evidence: [id], why: "x" },
        ],
      });
    });
    const started = await startReview(ctx, { plan, by: "person" }, pressDeps(db));
    // Why it ran says the newer source too.
    expect(started.ok && started.review.why.reasons.at(-1)).toBe(`Runners' Weekly reported a 2026 figure from Example Research, newer than your sources: "${RAISED_FACT}"`);
    const r = await runAll(pressDeps(db, { generate }));
    const found = r!.evidence.filter((e) => e.kind === "press_source");
    expect(found.map((e) => [e.url, e.year, e.detail])).toEqual([
      [press().url, 2026, "Example Research, via Runners' Weekly, figure found on the page"],
      [TWO.url, 2026, "Example Labs, via Runners' Weekly, figure found on the page"],
      [OWN.url, 2026, "Runners' Weekly's own research"],
    ]);
    expect(found.map(evidenceLine)).toEqual([
      `Example Research, via Runners' Weekly, 2026: "${RAISED_FACT}"`,
      `Example Labs, via Runners' Weekly, 2026: "${TWO.fact}"`,
      `Runners' Weekly's own research, 2026: "${OWN.fact}"`,
    ]);
    // Listed for the model like a new fact, with its address and year, and the ask that goes with it.
    expect(prompts[0]).toContain(PRESS_SOURCES_ASK.trim());
    expect(prompts[0]).toMatch(/e\d+ \[press_source\] In 2026, 61% of software buyers asked an AI assistant before a vendor call\. \(URL: https:\/\/press-study\.example\.org\/2026\) \(year: 2026\) \(Example Research, via Runners' Weekly, figure found on the page\)\n/);
    expect(prompts[0]).not.toContain("rivalco.example");
    const p = r!.proposals.filter((x) => x.kind === "newer_figure");
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ new: newer, source: { url: press().url, title: "Buyer study 2026", publisher: "Example Research", year: 2026, fact: RAISED_FACT } });
    const out = await applyReview(ctx, { workspace: { id: "ws1", name: "Acme" }, planId: "plan_1", ids: [p[0]!.id] }, { db, now: () => NOW });
    expect(out.ok).toBe(true);
    const brief = (db.raw(PLANS, "plan_1") as ContentPlan).blog!;
    expect(brief.sources[0]).toEqual({ url: press().url, title: "Buyer study 2026", publisher: "Example Research", year: 2026, fact: RAISED_FACT, status: "verified", origin: "web" });
    // Applied, the raise is let go.
    expect(stored(db).blog?.freshness?.newerSource).toEqual({ raised: null });
  });

  it("keeps a newer_figure standing on one only when every figure is in its fact, and links only to its original", () => {
    const e = { id: "e4", kind: "press_source" as const, text: RAISED_FACT, url: press().url, year: 2026, detail: "Example 360 Research, via Runners' Weekly, figure found on the page", cite: { title: "Buyer study 2026", publisher: "Example 360 Research", via: "Runners' Weekly", own: false } };
    const ev = new Map([["e4", e]]);
    const ok = { kind: "newer_figure", old: OLD_LINE, new: newer, after: null, evidence: ["e4"], why: "" };
    expect(checkProposal(BODY, ok, ev, new Set(), "p1")).toMatchObject({ kind: "newer_figure", source: { url: press().url, publisher: "Example 360 Research", title: "Buyer study 2026" } });
    // A number from the names beside it is no support.
    expect(checkProposal(BODY, { ...ok, new: `In 2026, 360 buyers asked first [Example Research, 2026](${press().url}).` }, ev, new Set(), "p1")).toBeNull();
    expect(checkProposal(BODY, { ...ok, new: `In 2026, 61% of software buyers asked first [Runners' Weekly](${VIA.url}).` }, ev, new Set(), "p1")).toBeNull();
    // Only a newer figure stands on it.
    expect(checkProposal(BODY, { ...ok, kind: "product_fact" }, ev, new Set(), "p1")).toBeNull();
  });

  it("never names the publication that reported it, unless the words it replaces did, or it is that publication's own research", () => {
    const e = { id: "e4", kind: "press_source" as const, text: RAISED_FACT, url: press().url, year: 2026, detail: "Example Research, via Runners' Weekly, figure found on the page", cite: { title: "Buyer study 2026", publisher: "Example Research", via: "Runners' Weekly", own: false } };
    const naming = `Runners' Weekly reported that in 2026, 61% of software buyers asked an AI assistant before a vendor call [Example Research, 2026](${press().url}).`;
    const ok = { kind: "newer_figure", old: OLD_LINE, new: naming, after: null, evidence: ["e4"], why: "" };
    expect(checkProposal(BODY, ok, new Map([["e4", e]]), new Set(), "p1")).toBeNull();
    expect(checkProposal(BODY, { ...ok, new: naming.replace("Runners' Weekly", "runners' weekly") }, new Map([["e4", e]]), new Set(), "p1")).toBeNull();
    // The words it replaces named it already.
    const before = "Runners' Weekly said that in 2024, 38% of software buyers asked an AI assistant first [Old Survey, 2024](https://old.example.org/survey).";
    expect(checkProposal(BODY.replace(OLD_LINE, before), { ...ok, old: before }, new Map([["e4", e]]), new Set(), "p1")).toMatchObject({ kind: "newer_figure" });
    // Its own research: the publication is the original, cited by name.
    const own = { ...e, url: VIA.url, cite: { title: VIA.title, publisher: "Runners' Weekly", via: "Runners' Weekly", own: true } };
    const ownNew = `In 2026, 61% of software buyers asked an AI assistant before a vendor call [Runners' Weekly, 2026](${VIA.url}).`;
    expect(checkProposal(BODY, { ...ok, new: ownNew }, new Map([["e4", own]]), new Set(), "p1")).toMatchObject({ kind: "newer_figure", source: { url: VIA.url, publisher: "Runners' Weekly" } });
  });

  it("finds none with the switch off, without publisher articles, or when the competitors can't be read; off, the prompt is as before", async () => {
    for (const s of ON) vi.stubEnv(s, "true");
    for (const [over, label] of [
      [{ canUsePress: async () => false }, "not granted"],
      [{ competitors: async () => null }, "competitors unknown"],
    ] as const) {
      const db = new FakeFirestore();
      const plan = seedRaised(db);
      await startReview(ctx, { plan, by: "person" }, pressDeps(db, over));
      const r = await runAll(pressDeps(db, over));
      expect(r!.evidence.filter((e) => e.kind === "press_source"), label).toEqual([]);
    }
    vi.stubEnv("PUBLISHER_REFRESH_ENABLED", "false");
    const db = new FakeFirestore();
    const plan = seedRaised(db);
    const prompts: string[] = [];
    const started = await startReview(ctx, { plan, by: "person" }, pressDeps(db));
    const r = await runAll(pressDeps(db, { generate: async (p: string) => (prompts.push(p), changes()) }));
    expect(r!.evidence.filter((e) => e.kind === "press_source")).toEqual([]);
    expect(prompts[0]).not.toContain("press_source");
    expect(started.ok && started.review.why.reasons.join(" ")).not.toContain("Runners' Weekly");
    // The newer figure stands on research's new fact, as in a review without it.
    expect(r!.proposals.find((p) => p.kind === "newer_figure")?.source?.url).toBe("https://new.example.org/2026");
  });

  it("never weighs a publication's own research dated only by the day we found it, nor a figure whose fact names only older years", async () => {
    for (const s of ON) vi.stubEnv(s, "true");
    const UNDATED = press({ url: "https://www.weekly.example/undated", title: "Undated", publisher: "Weekly", fact: "In our reader survey, 45% of buyers asked an AI tool first.", figure: "45%", kind: "their_own", via: { publisher: "Weekly", title: "Undated", url: "https://www.weekly.example/undated" } });
    const OLDER = press({ url: "https://older-fact.example.org/report", fact: "In our 2024 survey, 52% of buyers asked an AI tool first.", figure: "52%" });
    const NAMED = press({ url: "https://named-fact.example.org/report", fact: "From 2024 to 2026, the share rose to 58% of buyers.", figure: "58%" });
    const db = new FakeFirestore();
    const plan = seed(db);
    const r0 = researchWith([UNDATED, OLDER, NAMED], [{ url: UNDATED.via.url, publishedAt: null }]);
    await startReview(ctx, { plan, by: "person" }, pressDeps(db, { research: r0 }));
    const r = await runAll(pressDeps(db, { research: r0 }));
    // The article's own sources reach 2024: the undated research and the 2024 figure are out; the one naming 2026 is in.
    expect(r!.evidence.filter((e) => e.kind === "press_source").map((e) => e.url)).toEqual([NAMED.url]);
  });
});
