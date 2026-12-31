import { randomBytes } from "node:crypto";
import { z } from "zod";
import { forTenant, getTenantById, type TenantContext } from "@/lib/tenant";
import { TenantIsolationError } from "@/lib/tenant/errors";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isRateLimited } from "@/lib/tenant/rateLimit";
import { validateIngestUrl } from "@/lib/knowledge/url";
import { BUILT_WITH_PLATFORMS, ConnectionCatalogSchema, type BuiltWithPlatform, type ConnectionCatalog, type ProductConnection } from "@/lib/types/productConnection";
import { isProposal, type AnalysisRepo, type RepoAnalysis } from "@/lib/types/repoAnalysis";
import { ProductMapSchema, toCatalogId, type ProductMap } from "./productMapSchema";
import { zodReason } from "./protocol";
import { recordCatalogRevision } from "./catalogHistory";
import { invalidateConnectionCaches } from "./connectionAuth";
import { isDateFactsEnabled } from "./v2/flags";
import { isAnyBuilderAiOn } from "./builders/on";
import { isAiCreditsEnabled, isUsageMeterEnabled } from "@/lib/plans/flags";
import { brandCanUseCostly } from "@/lib/plans/brandAccess";
import { prepareGitTokenForWorker } from "@/lib/integrations/tokenRefresh";
import { closeDraft, memberOf, recordDraft } from "@/lib/agentRecord/record";

/**
 * "Learn from your repo": propose a connection's catalog (onboarding steps and
 * how each completes, events, traits, facts, glossary) from the customer's own
 * code. Repos are READ ONLY — we clone, read and discard; we never write to them.
 * The analysis runs in the knowledge-scraper Job (JOB_KIND=product_map); here we
 * start runs, re-validate what the Job wrote, and turn the items a person
 * accepts into catalog entries.
 */

export type Result<T> = { ok: true; value: T } | { ok: false; status: number; error: string; detail?: unknown };
const fail = (status: number, error: string, detail?: unknown): Result<never> => ({ ok: false, status, error, detail });

export const MAX_REPOS = 3;
/** Beta cap per account per UTC day (each run is a few hundred thousand model tokens). */
export const ANALYSES_PER_DAY = 10;
/** Maps a builder's AI may propose for a brand in a day, all builders together, apart from ANALYSES_PER_DAY (Work task 34). */
export const PROPOSALS_PER_DAY = 5;
/** How long a map learned from code waits for review before a proposal may take its place on the tab. */
export const CODE_MAP_REVIEW_DAYS = 14;
/** Today's runs Learn from repo's cap reads: every run and proposal a day can hold, with room to spare. */
const TODAY_WINDOW = ANALYSES_PER_DAY + 4 * PROPOSALS_PER_DAY;

/** A run learning from code: queued or running, for a day at most (a Job that died leaves its run "running"). */
const isLearning = (a: RepoAnalysis, nowMs: number) => !isProposal(a) && (a.status === "queued" || a.status === "running") && nowMs - Date.parse(a.createdAt) < 86_400_000;

/** A product's newest 10 proposals, whichever builder's AI made them, read on their own (equality filters only, so no composite index). */
const productProposals = (repo: ReturnType<typeof forTenant>, connectionId: string) =>
  repo.repoAnalyses.find({ where: [["connectionId", "==", connectionId], ["source", "in", [...BUILT_WITH_PLATFORMS]]], limit: 10 });

/**
 * A product's runs: up to 20 by connection, and one more to tell whether that is all of them. Past 20 it is any 21, as
 * Learn from repo's ids are random, so the proposals are read on their own, and the brand's last day through its
 * (tenantId, createdAt) index, like the daily cap: a run still learning is under a day old, so it is never missed.
 * "check" always reads the last day; "list" only when the product has proposals, as only they could sit above a run
 * still learning; "off" reads nothing more. A map waiting for review older than a day can still be missed past 20 runs,
 * until an index by product exists.
 */
async function connectionRuns(repo: ReturnType<typeof forTenant>, connectionId: string, nowMs: number, mode: "off" | "list" | "check"): Promise<RepoAnalysis[]> {
  const runs = await repo.repoAnalyses.find({ where: [["connectionId", "==", connectionId]], limit: 21 });
  if (mode === "off" || runs.length <= 20) return runs;
  const readLastDay = () => repo.repoAnalyses.find({ where: [["createdAt", ">=", new Date(nowMs - 86_400_000).toISOString()]], limit: 2 * TODAY_WINDOW });
  const [proposed, lastDay] =
    mode === "check" ? await Promise.all([productProposals(repo, connectionId), readLastDay()]) : await productProposals(repo, connectionId).then(async (p) => [p, p.length ? await readLastDay() : []] as const);
  const byId = new Map(runs.map((a) => [a.id, a]));
  for (const a of [...proposed, ...lastDay.filter((r) => r.connectionId === connectionId)]) if (!byId.has(a.id)) byId.set(a.id, a);
  return [...byId.values()];
}

/**
 * A proposal's id: one of the brand's PROPOSALS_PER_DAY for the UTC day, so the cap holds however many calls arrive
 * at once. Reads by connection have no order (no composite index), and Firestore returns them by id: "z" sorts after
 * every Learn from repo id (ra_ and hex), so those fill a read first, as before proposals; and the day and slot count
 * down, so among proposals the newest comes first. Fixed width while PROPOSALS_PER_DAY stays at most 10.
 */
export const proposalId = (tenantId: string, dayStart: string, slot: number) =>
  `ra_zb44_${tenantId}_${99_999_999 - Number(dayStart.slice(0, 10).replace(/-/g, ""))}_${9 - slot}`;

export function newAnalysisId(): string {
  return `ra_${randomBytes(12).toString("hex")}`;
}

const RepoInput = z.object({
  url: z.string().trim().min(1).max(2048),
  ref: z
    .string()
    .trim()
    .max(255)
    .regex(/^(?!-)[A-Za-z0-9._/-]+$/, "invalid branch")
    .optional()
    .nullable(),
});
const StartInput = z.object({ repos: z.array(RepoInput).min(1).max(MAX_REPOS) });

/** github.com/acme/web(.git) → { provider, url, label: "web" }. */
export function parseRepoUrl(raw: string): { provider: "github" | "gitlab"; url: string; label: string } | null {
  const withScheme = /^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`;
  let host: string;
  try {
    host = new URL(withScheme).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
  const provider = host === "github.com" ? "github" : host === "gitlab.com" ? "gitlab" : null;
  if (!provider) return null;
  const v = validateIngestUrl(withScheme, provider);
  if (!v.ok) return null;
  const u = new URL(v.url);
  const parts = u.pathname.replace(/\.git$/, "").split("/").filter(Boolean);
  if (parts.length < 2 || parts.some((p) => !/^[A-Za-z0-9._-]+$/.test(p))) return null;
  u.pathname = `/${parts.join("/")}`;
  u.search = "";
  u.hash = "";
  return { provider, url: u.toString(), label: parts[parts.length - 1]!.toLowerCase().slice(0, 40) };
}

export interface StartDeps {
  db?: FirestoreLike;
  nowMs?: number;
  /** Dispatches the Job (tests inject a stub). */
  trigger?: (vars: { analysisId: string; tenantId: string; region: TenantContext["region"]; creditAction?: "repo_learn" }) => Promise<void>;
  /** Refreshes a GitLab token before the Job clones (tests inject a stub). It gets
   *  `db` too, so tests and the Vizzy path never reach the real database through it. */
  prepareGit?: (ctx: TenantContext, provider: "gitlab", opts: { db?: FirestoreLike }) => Promise<void>;
}

export async function startRepoAnalysis(
  ctx: TenantContext,
  connectionId: string,
  input: unknown,
  deps: StartDeps = {},
): Promise<Result<{ analysis: RepoAnalysis }>> {
  const parsed = StartInput.safeParse(input);
  if (!parsed.success) return fail(400, "invalid_input", zodReason(parsed.error));
  const repo = forTenant(ctx, deps.db);
  const conn = await repo.productConnections.getById(connectionId);
  if (!conn || conn.status === "revoked") return fail(404, "not_found");

  const repos: AnalysisRepo[] = [];
  const labels = new Set<string>();
  for (const r of parsed.data.repos) {
    const p = parseRepoUrl(r.url);
    if (!p) return fail(400, "invalid_repo_url", r.url.slice(0, 200));
    let label = p.label;
    for (let i = 2; labels.has(label); i += 1) label = `${p.label}-${i}`;
    labels.add(label);
    repos.push({ provider: p.provider, url: p.url, ref: r.ref ?? null, label });
  }

  // AI credits: each product's first learn from its repo is setup, and free. A run after one of
  // that product's finished learns the app again: refused before any limit is used when the plan
  // leaves it out, and counted as repo_learn once it finishes (the Job counts it). Equality filters
  // only, so no composite index.
  const again =
    isAiCreditsEnabled() &&
    // A map an AI proposed is no learn from the repo, so it never makes the next one cost. A replaced
    // proposal is no longer done, so only the ones a person accepted stay among these.
    (await repo.repoAnalyses.find({ where: [["connectionId", "==", connectionId], ["status", "==", "done"]], limit: 20 })).some((a) => !isProposal(a));
  // Learning again, per brand (AI_CREDITS_ENABLED only, decision 34): a product's first learn always runs.
  if (again && !(await brandCanUseCostly(ctx, "repo_rerun", (id) => getTenantById(id, deps.db)))) return fail(403, "repo_learn_not_included");

  const nowMs = deps.nowMs ?? Date.now();
  const now = new Date(nowMs).toISOString();
  const dayStart = new Date(Math.floor(nowMs / 86_400_000) * 86_400_000).toISOString();
  // Today's runs, past the maps an AI proposed (their own cap: at most PROPOSALS_PER_DAY, one id each), so the
  // window holds them all, with room to spare.
  const today = await repo.repoAnalyses.find({ where: [["createdAt", ">=", dayStart]], limit: TODAY_WINDOW });
  const recent = today.filter((a) => !isProposal(a));
  if (recent.length >= ANALYSES_PER_DAY) return fail(429, "analysis_daily_cap");
  if (recent.some((a) => a.connectionId === connectionId && (a.status === "queued" || a.status === "running"))) {
    return fail(409, "analysis_in_progress");
  }
  if (await isRateLimited(`${ctx.tenantId}`, { prefix: "repo_analysis", burstLimit: 2, hourlyLimit: 6 }, { db: deps.db, now: nowMs })) {
    return fail(429, "rate_limited");
  }

  const id = newAnalysisId();
  const analysis = await repo.repoAnalyses.create(id, {
    connectionId,
    productName: conn.name,
    repos,
    status: "queued",
    map: null,
    stats: null,
    error: null,
    // Stamped as it is written, so a proposal kept while this one was checked is never newer than it.
    createdAt: new Date(deps.nowMs ?? Date.now()).toISOString(),
    createdBy: ctx.email ?? ctx.userId ?? null,
  });
  // The Job can't refresh a GitLab token: make sure the stored one outlasts the run.
  if (repos.some((r) => r.provider === "gitlab")) {
    await (deps.prepareGit ?? prepareGitTokenForWorker)(ctx, "gitlab", { db: deps.db }).catch(() => {});
  }
  try {
    await (deps.trigger ?? defaultTrigger)({ analysisId: id, tenantId: ctx.tenantId, region: ctx.region, ...(again ? { creditAction: "repo_learn" as const } : {}) });
  } catch (err) {
    const error = err instanceof Error && err.message === "product_map_job_not_configured" ? "job_not_configured" : "job_dispatch_failed";
    await repo.repoAnalyses.update(id, { status: "failed", error, finishedAt: now });
    return fail(503, error);
  }
  // A proposal kept while this was checked would be newer than this run and hide it on the tab:
  // this run goes first, and that proposal is replaced, unless a person accepted from it. Soft: never fails the start.
  if (isAnyBuilderAiOn()) {
    try {
      for (const a of await productProposals(repo, connectionId)) {
        if (a.createdAt < analysis.createdAt) continue;
        await repo.repoAnalyses.claim(a.id, (cur) => (cur.status === "done" && !cur.acceptedAt ? { status: "failed", error: "superseded", finishedAt: analysis.createdAt } : null));
      }
    } catch (e) {
      console.warn(`[connect] replacing proposals newer than ${id} failed for ${ctx.tenantId}/${connectionId}:`, e instanceof Error ? e.message : e);
    }
  }
  // The agent record: research learning this product's map from its code, until a person accepts
  // it; a newer run of the same product supersedes it (soft, never fails the start).
  await recordDraft(
    ctx,
    { action: "product_map.learn", draft: { kind: "repo_map", ref: connectionId }, href: `/admin/products/${connectionId}?tab=learn`, label: conn.name, run: id },
    { db: deps.db, nowMs },
  );
  return { ok: true, value: { analysis } };
}

/** A step or a fact as a builder's AI proposes it (src/lib/sites/mcp/connect.ts, propose_catalog). */
export interface ProposedStep {
  id: string;
  label: string;
  completion?: string;
  path?: string;
}
export interface ProposedFact {
  id: string;
  label: string;
  type?: "number" | "string" | "boolean" | "date";
  unit?: string;
  description?: string;
  source?: string;
  appliesWhen?: string;
}

/**
 * A product map an app builder's AI proposed for a product built there (Work tasks 34 and 85): kept as a
 * finished `repo_analyses` run with the builder as its `source`, no repos and no evidence, so a person
 * reviews it on the product's Learn from repo tab and accepts what they keep with
 * acceptProductMap, exactly as a map learned from code. Nothing reaches the catalog here.
 *
 * The tab shows the newest map, so a proposal never takes the place of a learn from the repo that
 * is running, or whose map waits for review (for CODE_MAP_REVIEW_DAYS). A newer proposal replaces
 * one no one accepted: that one is marked failed with error "superseded", not deleted, so a person
 * accepting it at that moment still can; a proposal on a later day than it was replaced deletes it,
 * so a product keeps only the day's replaced proposals besides the ones people accepted. No other
 * feature uses a proposal's map (mapIsUsable), and it never enters the agent record.
 * PROPOSALS_PER_DAY a brand a UTC day, one id each (proposalId), apart from Learn from repo's cap.
 */
export async function proposeProductMap(
  ctx: TenantContext,
  connectionId: string,
  input: { source: BuiltWithPlatform; summary?: string; steps: readonly ProposedStep[]; facts: readonly ProposedFact[] },
  deps: { db?: FirestoreLike; nowMs?: number } = {},
): Promise<Result<{ analysis: RepoAnalysis; replaced: number }>> {
  const repo = forTenant(ctx, deps.db);
  const conn = await repo.productConnections.getById(connectionId);
  if (!conn || conn.status === "revoked" || conn.kind !== "custom") return fail(404, "not_found");
  if (!input.steps.length && !input.facts.length) return fail(400, "nothing_proposed");

  // Ids are ours to tidy, as the Job does: "Create project" or "createProject" becomes create_project.
  const steps = input.steps.map((s) => ({ ...s, id: toCatalogId(s.id, "step") || toCatalogId(s.label, "step"), completion: s.completion ?? "", path: s.path ?? null, detection: "reconcile", evidence: [] }));
  const facts = input.facts.map((f) => ({ ...f, id: toCatalogId(f.id, "fact") || toCatalogId(f.label, "fact"), unit: f.unit ?? null, evidence: [] }));
  for (const list of [steps, facts]) {
    const ids = list.map((x) => x.id);
    const twice = ids.find((id, i) => ids.indexOf(id) !== i);
    if (twice) return fail(400, "duplicate_id", twice);
  }
  const parsed = ProductMapSchema.safeParse({ summary: input.summary ?? "", onboardingSteps: steps, facts });
  if (!parsed.success) return fail(400, "invalid_input", zodReason(parsed.error));

  const nowMs = deps.nowMs ?? Date.now();
  const now = new Date(nowMs).toISOString();
  const rows = (await connectionRuns(repo, connectionId, nowMs, "check")).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // Any run learning holds a proposal back, not only the newest row, and the newest learned from code is the one
  // that may wait for review.
  const learning = (a: RepoAnalysis) => isLearning(a, nowMs);
  if (rows.some(learning)) return fail(409, "analysis_in_progress");
  const newestCode = rows.find((a) => !isProposal(a));
  if (newestCode) {
    // A map with something to review waits for a person; one that found nothing never holds a proposal back.
    const found = (map: ProductMap | null) => (map ? map.onboardingSteps.length + map.events.length + map.traits.length + map.facts.length + map.glossary.length : 0);
    const waits = !newestCode.acceptedAt && (newestCode.status === "done" || newestCode.status === "incomplete") && found(readMap(newestCode)) > 0;
    if (waits && nowMs - Date.parse(newestCode.createdAt) < CODE_MAP_REVIEW_DAYS * 86_400_000) return fail(409, "code_map_waiting");
  }
  const dayStart = new Date(Math.floor(nowMs / 86_400_000) * 86_400_000).toISOString();

  // The day's cap is its ids: each create takes the next free one atomically, and a sixth finds none.
  let id = "";
  let analysis: RepoAnalysis | null = null;
  for (let slot = 0; slot < PROPOSALS_PER_DAY && !analysis; slot += 1) {
    id = proposalId(ctx.tenantId, dayStart, slot);
    try {
      analysis = await repo.repoAnalyses.create(id, {
        connectionId,
        productName: conn.name,
        repos: [],
        source: input.source,
        status: "done",
        map: parsed.data,
        stats: null,
        error: null,
        createdAt: now,
        finishedAt: now,
        createdBy: ctx.email ?? ctx.userId ?? null,
      });
    } catch (e) {
      if (!(e instanceof TenantIsolationError)) throw e;
    }
  }
  if (!analysis) return fail(429, "proposals_daily_cap");
  // A learn from the repo started while this was checked goes first: this one, kept a moment ago, is replaced, unless
  // a person already accepted from it. A read that fails here keeps it, and a claim that fails still answers that a
  // learn runs.
  const seen = new Set(rows.map((a) => a.id));
  const started = await connectionRuns(repo, connectionId, nowMs, "check")
    .then((after) => after.some((a) => !seen.has(a.id) && learning(a)))
    .catch(() => false);
  if (started) {
    // Marked replaced, never deleted: its id stays taken for the day, so no later proposal reuses it under a page that showed it.
    await repo.repoAnalyses
      .claim(id, (cur) => (cur.acceptedAt ? null : { status: "failed", error: "superseded", finishedAt: now }))
      .catch((e) => console.warn(`[connect] replacing proposal ${id} failed for ${ctx.tenantId}/${connectionId}:`, e instanceof Error ? e.message : e));
    return fail(409, "analysis_in_progress");
  }
  // The one waiting before is marked replaced, and can still be accepted from a page open on it. Ones replaced on an
  // earlier day go, so a product keeps only today's few (they count toward the cap). One a person accepted stays, as
  // the record of what they kept: each is read again where it is written, so one accepted in the meantime is never
  // replaced or deleted. The proposal is already kept, so tidying never turns into a failure the AI would retry.
  const waits = (a: RepoAnalysis) => isProposal(a) && a.status === "done" && !a.acceptedAt;
  const replacedOn = (a: RepoAnalysis) => isProposal(a) && a.status === "failed" && a.error === "superseded" && !a.acceptedAt && (a.finishedAt ?? a.createdAt) < dayStart;
  let replaced = 0;
  try {
    for (const a of rows.filter(waits)) {
      if (await repo.repoAnalyses.claim(a.id, (cur) => (waits(cur) ? { status: "failed", error: "superseded", finishedAt: now } : null))) replaced += 1;
    }
    for (const a of rows.filter(replacedOn)) await repo.repoAnalyses.deleteUnless(a.id, (cur) => !replacedOn(cur));
  } catch (e) {
    console.warn(`[connect] tidying proposals before ${id} failed for ${ctx.tenantId}/${connectionId}:`, e instanceof Error ? e.message : e);
  }
  // Not Vizzy's research: a proposal never enters the agent record, and Review lists it from the run itself.
  return { ok: true, value: { analysis, replaced } };
}

async function defaultTrigger(vars: { analysisId: string; tenantId: string; region: TenantContext["region"]; creditAction?: "repo_learn" }): Promise<void> {
  const { triggerProductMapJob } = await import("@/lib/knowledge/runJob");
  // The analysis proposes date facts only where this app takes them.
  await triggerProductMapJob({ ...vars, dateFacts: isDateFactsEnabled(), usageMeter: isUsageMeterEnabled() });
}

/** The Job's output re-validated; a map that doesn't parse is treated as missing. */
export function readMap(a: Pick<RepoAnalysis, "map">): ProductMap | null {
  if (!a.map) return null;
  const r = ProductMapSchema.safeParse(a.map);
  return r.success ? r.data : null;
}

export async function listRepoAnalyses(
  ctx: TenantContext,
  connectionId: string,
  db?: FirestoreLike,
  nowMs: number = Date.now(),
): Promise<RepoAnalysis[]> {
  // A replaced proposal is left out: the one that replaced it is newer, and a page still open on it keeps what it shows.
  // Past 20 runs, proposals (and, when there are some, the last day) are read on their own only while a
  // builder's AI may propose here, so nothing more is read otherwise.
  const rows = (await connectionRuns(forTenant(ctx, db), connectionId, nowMs, isAnyBuilderAiOn() ? "list" : "off"))
    .filter((a) => !(isProposal(a) && a.status === "failed" && a.error === "superseded" && !a.acceptedAt))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // The newest learn from the repo, while it still runs, comes before any proposal, whatever its time says, so the
  // tab follows it. Only the newest: an older one never rises above a newer run learned from code.
  const newestCode = rows.find((a) => !isProposal(a));
  if (newestCode && isLearning(newestCode, nowMs)) {
    rows.splice(rows.indexOf(newestCode), 1);
    rows.unshift(newestCode);
  }
  const shown = rows.slice(0, 5);
  // A day of proposals never hides the repos the last learn read, which a run again starts from.
  const lastRepoRun = rows.find((a) => a.repos.length > 0);
  if (lastRepoRun && !shown.includes(lastRepoRun)) shown.push(lastRepoRun);
  return shown.map((a) => ({ ...a, map: readMap(a) }));
}

/**
 * Whether other features may use a run's map (search, strategy, the Raise pack, the integration
 * guide, Vizzy): only one learned from code. A proposal from a builder's AI is only for the person
 * reviewing it on Learn from repo; what they keep reaches the others through the catalog, so text
 * from a builder's workspace never does.
 */
export const mapIsUsable = (a: Pick<RepoAnalysis, "source">): boolean => !isProposal(a);

/** The newest finished run whose map other features may use (mapIsUsable), with its map read; null when there is none. */
export async function latestUsableMap(ctx: TenantContext, connectionId: string, db?: FirestoreLike): Promise<RepoAnalysis | null> {
  const rows = (await forTenant(ctx, db).repoAnalyses.find({ where: [["connectionId", "==", connectionId]], limit: 20 }))
    .filter((a) => (a.status === "done" || a.status === "incomplete") && mapIsUsable(a))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const a of rows) {
    const map = readMap(a);
    if (map) return { ...a, map };
  }
  return null;
}

// ---- Accepting items into the catalog ----------------------------------------

const AcceptInput = z.object({
  steps: z.array(z.string().max(64)).max(20).default([]),
  events: z.array(z.string().max(80)).max(40).default([]),
  traits: z.array(z.string().max(64)).max(40).default([]),
  facts: z.array(z.string().max(64)).max(30).default([]),
  glossary: z.array(z.string().max(80)).max(40).default([]),
  /** Kinds of thing people have several of (workspaces, brands…). */
  entityKinds: z.array(z.string().max(40)).max(10).default([]),
  /** The product's web origin, e.g. https://app.acme.com — turns step paths into deep links. */
  appOrigin: z.string().trim().max(200).nullable().optional(),
});

/** Merge `incoming` into `list`, replacing items with the same key and appending the rest. */
function upsert<T>(list: T[], incoming: T[], key: (t: T) => string): T[] {
  const byKey = new Map(incoming.map((t) => [key(t), t]));
  const out = list.map((t) => byKey.get(key(t)) ?? t);
  const have = new Set(list.map(key));
  for (const t of incoming) if (!have.has(key(t))) out.push(t);
  return out;
}

function deepLink(origin: URL | null, path: string | null | undefined): string | null {
  if (!path) return null;
  if (/^https:\/\//i.test(path)) return path.slice(0, 2000);
  if (!origin || !path.startsWith("/")) return null;
  return new URL(path, origin).toString().slice(0, 2000);
}

export async function acceptProductMap(
  ctx: TenantContext,
  connectionId: string,
  analysisId: string,
  input: unknown,
  deps: { db?: FirestoreLike; nowMs?: number } = {},
): Promise<Result<{ catalog: ConnectionCatalog; linkDomains: string[]; accepted: NonNullable<RepoAnalysis["accepted"]> }>> {
  const parsed = AcceptInput.safeParse(input ?? {});
  if (!parsed.success) return fail(400, "invalid_input", zodReason(parsed.error));
  const repo = forTenant(ctx, deps.db);
  const [conn, analysis] = await Promise.all([
    repo.productConnections.getById(connectionId),
    repo.repoAnalyses.getById(analysisId),
  ]);
  if (!conn || conn.status === "revoked" || !analysis || analysis.connectionId !== connectionId) return fail(404, "not_found");
  const map = readMap(analysis);
  if (!map) return fail(409, "no_map");

  let origin: URL | null = null;
  if (parsed.data.appOrigin) {
    try {
      origin = new URL(parsed.data.appOrigin);
    } catch {
      return fail(400, "invalid_app_origin");
    }
    if (origin.protocol !== "https:") return fail(400, "invalid_app_origin");
  }

  const pick = <T>(items: T[], keys: string[], key: (t: T) => string) => items.filter((i) => keys.includes(key(i)));
  const steps = pick(map.onboardingSteps, parsed.data.steps, (s) => s.id);
  const events = pick(map.events, parsed.data.events, (e) => e.name);
  const traits = pick(map.traits, parsed.data.traits, (t) => t.key);
  const facts = pick(map.facts, parsed.data.facts, (f) => f.id);
  const glossary = pick(map.glossary, parsed.data.glossary, (g) => g.term);
  const entityKinds = pick(map.entityKinds ?? [], parsed.data.entityKinds, (k) => k.kind);

  const dateFacts = isDateFactsEnabled();
  /** The chosen items merged into `catalog` — re-run on the freshest copy inside the write's transaction. */
  const merge = (catalog: ConnectionCatalog | undefined) => {
    const current = ConnectionCatalogSchema.parse(catalog ?? {});
    const mergedKinds = upsert(
      current.entityKinds,
      entityKinds.map((k) => ({ kind: k.kind, label: k.label, plural: k.plural, parent: k.parent ?? null, multiple: k.multiple, description: k.description })),
      (k) => k.kind,
    );
    // A step, fact or event is per entity only when the catalog knows that kind; else it's the person's.
    const known = new Set(mergedKinds.map((k) => k.kind));
    const kindOf = (k: string | null | undefined) => (k && known.has(k) ? { kind: k } : {});
    const sortedSteps = [...current.onboardingSteps].sort((a, b) => a.order - b.order);
    const mergedSteps = upsert(
      sortedSteps,
      steps.map((s) => ({ id: s.id, label: s.label, url: deepLink(origin, s.path), order: 0, completion: s.completion || undefined, ...kindOf(s.entityKind) })),
      (s) => s.id,
    ).map((s, i) => ({ ...s, order: i }));

    return ConnectionCatalogSchema.safeParse({
      ...current,
      onboardingSteps: mergedSteps,
      entityKinds: mergedKinds,
      events: upsert(current.events, events.map((e) => ({ name: e.name, label: e.label, description: [e.description, e.when].filter(Boolean).join(" — ").slice(0, 500), ...kindOf(e.entityKind) })), (e) => e.name),
      traits: upsert(current.traits, traits.map((t) => ({ key: t.key, type: t.type, label: t.label, description: t.description })), (t) => t.key),
      facts: upsert(
        current.facts,
        // A date found while date facts were on, accepted after they went off: text, like any other date then.
        facts.map((f) => ({ id: f.id, label: f.label, type: f.type === "date" && !dateFacts ? "string" : f.type, unit: f.unit ?? null, description: f.description, source: f.source, ...(f.appliesWhen ? { appliesWhen: f.appliesWhen } : {}), ...kindOf(f.entityKind) })),
        (f) => f.id,
      ),
      glossary: upsert(current.glossary, glossary.map((g) => ({ term: g.term, definition: g.definition })), (g) => g.term.toLowerCase()),
    });
  };

  // Merged and written in one transaction, bumping catalogRev: a catalog saved
  // meanwhile isn't lost, and a Catalog tab still open on the old copy can't save over this.
  const nowIso = new Date(deps.nowMs ?? Date.now()).toISOString();
  const seen: { before?: ProductConnection; invalid?: string } = {};
  const saved = await repo.productConnections.claim(connectionId, (cur) => {
    seen.before = cur;
    seen.invalid = undefined;
    if (cur.status === "revoked") return null;
    const next = merge(cur.catalog);
    if (!next.success) {
      seen.invalid = zodReason(next.error);
      return null;
    }
    // Deep links into the product are allowed only on its link domains: add the app's.
    const linkDomains = origin && !cur.linkDomains.includes(origin.hostname) ? [...cur.linkDomains, origin.hostname].slice(0, 20) : cur.linkDomains;
    return { catalog: next.data, catalogRev: (cur.catalogRev ?? 0) + 1, linkDomains, updatedAt: nowIso } as Partial<ProductConnection>;
  });
  if (seen.invalid) return fail(422, "catalog_invalid", seen.invalid);
  if (!saved || !seen.before) return fail(404, "not_found");
  invalidateConnectionCaches(saved.keyId, ctx.tenantId, connectionId);
  const before = seen.before;
  await recordCatalogRevision(
    ctx,
    {
      connectionId,
      before: { catalog: before.catalog, rev: before.catalogRev ?? 0, savedAt: before.updatedAt },
      after: { catalog: saved.catalog, rev: saved.catalogRev ?? 0 },
      source: "learn",
      nowIso,
    },
    deps.db,
  );
  const accepted = { steps: steps.length, events: events.length, traits: traits.length, facts: facts.length, glossary: glossary.length, entityKinds: entityKinds.length };
  // Read again in the write: a replaced proposal a person accepts from is a kept record again, listed on the tab,
  // even one replaced while they pressed Add. One tidied away meanwhile needs nothing: the catalog has what they kept.
  const proposal = isProposal(analysis);
  await repo.repoAnalyses.claim(analysisId, (cur) => ({
    acceptedAt: nowIso,
    acceptedBy: ctx.email ?? ctx.userId ?? null,
    accepted,
    ...(isProposal(cur) && cur.status === "failed" ? { status: "done" as const, error: null } : {}),
  }));
  // Accepted into the catalog by this person, with how many items (agent record). A proposal from
  // a builder's AI was never Vizzy's research, so it closes no draft of a run learned from code.
  const kept = Object.values(accepted).reduce((n, v) => n + v, 0);
  if (!proposal) await closeDraft(ctx, { kind: "repo_map", ref: connectionId }, { to: "acted", by: memberOf(ctx), result: { kept } }, { db: deps.db, nowMs: deps.nowMs });
  return { ok: true, value: { catalog: saved.catalog, linkDomains: saved.linkDomains, accepted } };
}
