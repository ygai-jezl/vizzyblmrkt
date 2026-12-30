import { createHash } from "node:crypto";
import { readBrandStrategyDoc } from "@/lib/brandStrategy/store";
import { connectionIdsForUse, readByUse, type UseDeps, type UseRead } from "@/lib/connectors/byUse";
import { LIVE_LIMITS } from "@/lib/connectors/manifest";
import { siteOf, tenantDomains } from "@/lib/knowledge/site";
import type { MeaningKey } from "@/lib/metrics/meanings";
import { ownHostsOf } from "@/lib/signals/collect";
import { queryKey, readyFindings } from "@/lib/signals/store";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { BrandSignal } from "@/lib/types/brandSignal";
import { isKeptCompetitor, type BrandStrategyDoc } from "@/lib/types/brandStrategy";
import type { Tenant } from "@/lib/types/tenant";
import { isStoredSite, PRESS_SIGNAL_LIMITS as LIMITS, type PressSignals, type PublisherSuggestion, type SuggestionEvidence } from "@/lib/types/pressSignals";
import { isPlatform } from "./platforms";
import { noteFailedRun, noteRetry, readPressSignals, RETRY_MS, saveSuggestions, type PressSignalDeps } from "./pressSignals";
import { listPublishers, nameFromAddress } from "./store";
import { aiAnswersText, googleOverviewText, googleTopText, NOT_COMPETITOR_TEXT } from "./suggestWords";

/**
 * Suggested publishers (PUBLISHER_SUGGEST_ENABLED): once a week per brand, the independent sites it
 * could watch, from three sources, all read only. Sooner when the brand's sources change (it connects
 * AI answers, gives a connection the grants that feed planning, or marks a site Not a competitor:
 * sourcesKeyOf), and a day after a full run that found none (EMPTY_RETRY_MS):
 *
 * 1. AI answers: the pages AI answers cite for the brand's monitored prompts, read through
 *    readByUse("signals.ai_answers", by page) as the `publisher_suggest` job, so only connections
 *    both members and Vizzy may read are read (none connected: nothing from here, a full week).
 *    Citations are added up per site, the connection's own pages left out. When a connection fails
 *    or the time runs out, the run is short (shortRunPlan): last week's AI answers evidence is kept
 *    while the last full run is under 3 weeks old, and it is tried again a day later, then weekly
 *    after 3 short runs in a row; past 3 weeks the AI answers evidence is dropped and the week saved
 *    in full from the other sources.
 * 2. Google: the brand's ready lookups (`brand_signals`), the sites in each question's top 10 and in
 *    its AI Overview's citations, kept when seen for at least 3 of its questions.
 * 3. Not a competitor: the sites the brand marked Not a competitor on its strategy, read from the
 *    record and never written (its writes bump its revision and drop fields it doesn't know).
 *
 * Left out: the brand's own sites (its brand map site, its origins and domains), the competitors it
 * watches (their sites only, read from the competitors list and never written; no other competitor
 * list is read), the competitors a person kept on its strategy though it doesn't watch them (never a
 * finder suggestion nobody kept, and never one marked Not a competitor), the publishers it watches, the sites it dismissed and big platforms
 * (platforms.ts). Sites are compared by registrable domain, so www and subdomains count as the site.
 * Ranked by AI answers citations, then Google questions, then Not a competitor; the top 10 are kept
 * in `press_signals`, never on the brand strategy or the brand map. No model is called.
 */

/** A site must show up for this many of the brand's questions on Google to be suggested from Google. */
export const MIN_GOOGLE_QUESTIONS = 3;
/** Ready lookups read at most: their questions and results only. */
export const GOOGLE_LOOKUPS = 300;
/** Suggestions are worked out again this long after the last time. */
export const SUGGEST_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
/** A full run that found none is worked out again this long after, not a week. */
export const EMPTY_RETRY_MS = 24 * 60 * 60 * 1000;
/** The kind of data AI answers are read as. */
const AI_USE = "signals.ai_answers" as const;
/** The numbers asked of AI answers, by page. */
export const AI_MEASURES: readonly MeaningKey[] = ["aiCitations", "aiCitationShare"];
/** Competitors a brand watches at most, read for their sites. */
const COMPETITOR_SITES = 50;

export interface SuggestDeps extends PressSignalDeps {
  clock?: () => number;
  /** The AI answers read's own deps (tests pass their manifests and live read); its job is always publisher_suggest. */
  use?: Partial<Omit<UseDeps, "job" | "db">>;
  /** The brand's own site hosts; read from its brand map and origins when left out. */
  ownHosts?: string[];
  /** When the work must be done: the AI answers read is given up past it (counted as none). */
  deadlineMs?: number;
}

/** A host as cited ("www.health-desk.example"), from an address or a bare host, or "". */
function hostOfRef(ref: string): string {
  const raw = ref.trim();
  if (!raw || raw.startsWith("/")) return "";
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    return url.protocol === "https:" || url.protocol === "http:" ? url.hostname.toLowerCase().replace(/\.+$/, "") : "";
  } catch {
    return "";
  }
}

const bump = (hosts: Map<string, number>, host: string, by = 1) => {
  if (host) hosts.set(host, (hosts.get(host) ?? 0) + by);
};

export interface GoogleSite {
  /** Questions it showed up for, in the top 10 or the AI Overview. */
  questions: number;
  /** Questions it was in the top 10 for. */
  top: number;
  /** Questions whose AI Overview cited it. */
  overview: number;
  hosts: Map<string, number>;
}

/**
 * The sites in Google's top 10 and AI Overview citations across the brand's ready lookups, each
 * counted once per question (a question looked up in two markets is one question), kept when seen
 * for at least MIN_GOOGLE_QUESTIONS. Pure.
 */
export function googleSites(lookups: ReadonlyArray<Pick<BrandSignal, "about" | "results">>): Map<string, GoogleSite> {
  const tally = new Map<string, { questions: Set<string>; top: Set<string>; overview: Set<string>; hosts: Map<string, number> }>();
  for (const l of lookups) {
    const question = l.about?.questionId || queryKey(l.about?.query ?? "");
    if (!question || !l.results) continue;
    const add = (items: ReadonlyArray<{ url?: string; domain?: string }> | undefined, where: "top" | "overview") => {
      for (const item of Array.isArray(items) ? items : []) {
        const host = hostOfRef(item?.url ?? "") || hostOfRef(item?.domain ?? "");
        const site = host ? siteOf(host) : "";
        if (!site) continue;
        const t = tally.get(site) ?? { questions: new Set<string>(), top: new Set<string>(), overview: new Set<string>(), hosts: new Map<string, number>() };
        t.questions.add(question);
        t[where].add(question);
        bump(t.hosts, host);
        tally.set(site, t);
      }
    };
    add(l.results.top, "top");
    add(l.results.aiOverview?.cites, "overview");
  }
  const out = new Map<string, GoogleSite>();
  for (const [site, t] of tally) {
    if (t.questions.size >= MIN_GOOGLE_QUESTIONS) out.set(site, { questions: t.questions.size, top: t.top.size, overview: t.overview.size, hosts: t.hosts });
  }
  return out;
}

export interface AiSite {
  citations: number;
  hosts: Map<string, number>;
}

/**
 * The sites AI answers cite, with their citations added up across pages and connections. In a live
 * read a row whose `page` is set is one of the connection's own pages (the connector keeps a page
 * key only for those, src/lib/connectors/mcp/result.ts ownPage), so it is skipped. A collected row
 * always carries its page and host (byUse collectedRows), so it is read by its host, and the brand's
 * own sites are left out later with the rest. Pure.
 */
export function aiAnswerSites(reads: readonly Pick<UseRead, "rows" | "from">[]): Map<string, AiSite> {
  const out = new Map<string, AiSite>();
  for (const read of reads) {
    for (const row of read.rows) {
      const n = row.m.aiCitations;
      if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) continue;
      if (read.from === "live" && row.keys.page) continue;
      // The page's full address, else its domain, else the host a collected row carries.
      const host = [row.keys.url, row.keys.domain, row.keys.host].map((v) => (typeof v === "string" ? hostOfRef(v) : "")).find(Boolean) ?? "";
      const site = host ? siteOf(host) : "";
      if (!site) continue;
      const s = out.get(site) ?? { citations: 0, hosts: new Map<string, number>() };
      s.citations += Math.round(n);
      bump(s.hosts, host, Math.round(n));
      out.set(site, s);
    }
  }
  return out;
}

export interface NotCompetitorSite {
  name: string;
  hosts: Map<string, number>;
}

/** The sites the brand marked Not a competitor (those with no site can't be watched, so are left out). Pure. */
export function notCompetitorSites(list: ReadonlyArray<{ name: string; site: string | null }>): Map<string, NotCompetitorSite> {
  const out = new Map<string, NotCompetitorSite>();
  for (const n of list) {
    const host = n.site ? hostOfRef(n.site) : "";
    const site = host ? siteOf(host) : "";
    if (!site || out.has(site)) continue;
    const hosts = new Map<string, number>();
    bump(hosts, host);
    out.set(site, { name: n.name.replace(/\s+/g, " ").trim().slice(0, LIMITS.NAME), hosts });
  }
  return out;
}

/** The https origin to watch: the site itself or its www host when seen, else the host seen most. */
export function homeAddress(site: string, hosts: ReadonlyMap<string, number>): string {
  const seen = [...hosts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const home = seen.find(([h]) => h === site || h === `www.${site}`) ?? seen[0];
  return `https://${home?.[0] ?? site}`;
}

/** Its rank: AI answers citations first, then Google questions, then Not a competitor. Pure. */
export function scoreOf(citations: number, questions: number, notCompetitor: boolean): number {
  return Math.min(citations, 999_999) * 1_000_000 + Math.min(questions, 999) * 1_000 + (notCompetitor ? 1 : 0);
}

export interface SuggestSources {
  ai: ReadonlyMap<string, AiSite>;
  google: ReadonlyMap<string, GoogleSite>;
  notCompetitors: ReadonlyMap<string, NotCompetitorSite>;
  /** Sites left out: the brand's own, its competitors', its publishers' and those it dismissed. */
  leftOut: ReadonlySet<string>;
}

/** The three sources merged per site, the left out and platforms dropped, best first, the top 10. Pure. */
export function rankSuggestions(s: SuggestSources): PublisherSuggestion[] {
  const sites = new Set([...s.ai.keys(), ...s.google.keys(), ...s.notCompetitors.keys()]);
  const out: PublisherSuggestion[] = [];
  for (const site of sites) {
    if (!isStoredSite(site) || s.leftOut.has(site) || isPlatform(site)) continue;
    const ai = s.ai.get(site);
    const google = s.google.get(site);
    const nc = s.notCompetitors.get(site);
    const hosts = new Map<string, number>();
    for (const from of [ai?.hosts, google?.hosts, nc?.hosts]) for (const [h, n] of from ?? []) bump(hosts, h, n);
    const evidence: SuggestionEvidence[] = [];
    if (ai) evidence.push({ kind: "ai_answers", count: ai.citations, text: aiAnswersText(ai.citations) });
    if (google?.top) evidence.push({ kind: "google", count: google.top, text: googleTopText(google.top) });
    if (google?.overview) evidence.push({ kind: "google", count: google.overview, text: googleOverviewText(google.overview) });
    if (nc) evidence.push({ kind: "not_competitor", count: 1, text: NOT_COMPETITOR_TEXT });
    const address = homeAddress(site, hosts);
    out.push({ site, name: nc?.name || nameFromAddress(address), address, evidence, score: scoreOf(ai?.citations ?? 0, google?.questions ?? 0, Boolean(nc)) });
  }
  return out.sort((a, b) => b.score - a.score || a.site.localeCompare(b.site)).slice(0, LIMITS.SUGGESTIONS);
}

/** Kept back from the deadline for saving after the AI answers read. */
const AI_MARGIN_MS = 2_000;

export interface AiRead {
  reads: UseRead[];
  /** A connection that feeds planning was read and failed (or the read threw). */
  failed: boolean;
  /** The time ran out before, or while, it was read. */
  timedOut: boolean;
}

/**
 * The pages AI answers cite, as the publisher_suggest job. With no connection it is simply empty;
 * a failed read or too little time says so, so last week's evidence is kept and the run retried.
 */
export async function readAiCited(ctx: TenantContext, deps: SuggestDeps): Promise<AiRead> {
  const clock = deps.clock ?? Date.now;
  const left = deps.deadlineMs === undefined ? Infinity : deps.deadlineMs - clock() - AI_MARGIN_MS;
  // Not started with no time left for it.
  if (left <= 0) return { reads: [], failed: false, timedOut: true };
  const read = readByUse(ctx, AI_USE, { measures: AI_MEASURES, by: "page", period: "last_28_days", limit: LIVE_LIMITS.maxRows }, { ...deps.use, db: deps.db, job: "publisher_suggest" }).then(
    (r): AiRead => ({ reads: r.reads, failed: r.failed.length > 0, timedOut: false }),
    (): AiRead => ({ reads: [], failed: true, timedOut: false }),
  );
  if (!Number.isFinite(left)) return read;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<AiRead>((resolve) => {
    timer = setTimeout(() => resolve({ reads: [], failed: false, timedOut: true }), left);
  });
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Last week's AI answers evidence, by site, from the suggestions kept: carried while AI answers can't be read. Pure. */
export function carriedAiSites(record: Pick<PressSignals, "suggestions"> | null): Map<string, AiSite> {
  const out = new Map<string, AiSite>();
  for (const s of record?.suggestions ?? []) {
    const e = s.evidence.find((x) => x.kind === "ai_answers");
    const host = hostOfRef(s.address);
    if (e && e.count > 0) out.set(s.site, { citations: e.count, hosts: new Map(host ? [[host, e.count]] : []) });
  }
  return out;
}

/** The sites of the competitors the brand watches, by their websites (see competitorNames.ts): read only, never written. */
async function competitorSites(ctx: TenantContext, deps: SuggestDeps): Promise<string[]> {
  const rows = await forTenant(ctx, deps.db).competitors.findFields(["site", "website"], { limit: COMPETITOR_SITES });
  return rows.map((r) => siteOf(r.website || r.site || ""));
}

/**
 * The sites of the competitors a person kept on the brand strategy, watched or not: in its draft and
 * its approved copy, those ticked, added by a person or already watched (isKeptCompetitor), and those
 * a person pressed Monitor on; never a finder suggestion nobody kept (the finder may list a big
 * publisher), and never one marked Not a competitor. Pure.
 */
export function strategyCompetitorSites(doc: Pick<BrandStrategyDoc, "draft" | "approved" | "finder"> | null): string[] {
  if (!doc) return [];
  const siteOfEntry = (c: { site: string | null }) => (c.site ? siteOf(c.site) : "");
  const notCompetitors = new Set(doc.finder.notCompetitors.map(siteOfEntry).filter(Boolean));
  const kept = [doc.draft, doc.approved].flatMap((s) => (s ? [...s.competitorGroups.flatMap((g) => g.competitors), ...s.ungrouped] : [])).filter(isKeptCompetitor);
  return [...new Set([...kept, ...doc.finder.monitoredFinds].map(siteOfEntry))].filter((site) => site && !notCompetitors.has(site));
}

/** The brand's own sites: its brand map site and origins (ownHostsOf), and the domains its record vouches for. */
async function ownSites(ctx: TenantContext, tenant: Tenant | null, deps: SuggestDeps): Promise<string[]> {
  const hosts = await ownHostsOf(ctx, tenant, { db: deps.db, ownHosts: deps.ownHosts }).catch(() => [] as string[]);
  return [...hosts, ...tenantDomains(tenant)].map((h) => siteOf(h));
}

/** Last week's AI answers evidence is carried for at most this long after the last full run. */
export const CARRY_MS = 21 * 24 * 60 * 60 * 1000;
/** Short runs in a row tried again a day later; after these, a week later. */
export const DAILY_RETRIES = 3;

/**
 * How a short run (AI answers or the brand strategy couldn't be read) is kept, from the record as it
 * stands. While the last full run is under 3 weeks old, last week's AI answers evidence is carried
 * and the run tried again a day on, or a week on after 3 short runs in a row. With no full run yet
 * there is nothing to carry, and it is tried again the same way. Once the last full run is 3 weeks
 * old (or has a time in the future), nothing is carried and `retryInMs` is null: the week is saved
 * in full from the other sources, so nothing stale is shown. Pure.
 */
export function shortRunPlan(record: (Pick<PressSignals, "computedAt"> & Partial<Pick<PressSignals, "retries">>) | null, nowMs: number): { carry: boolean; retryInMs: number | null } {
  const at = record?.computedAt ? Date.parse(record.computedAt) : NaN;
  const fresh = Number.isFinite(at) && at <= nowMs && nowMs - at < CARRY_MS;
  if (Number.isFinite(at) && !fresh) return { carry: false, retryInMs: null };
  return { carry: fresh, retryInMs: (record?.retries ?? 0) < DAILY_RETRIES ? RETRY_MS : SUGGEST_EVERY_MS };
}

/**
 * A short key of the brand's sources that can change mid-week: the connections AI answers are read
 * from (connectionIdsForUse, as readByUse finds them) and the sites it marked Not a competitor, each
 * sorted, so the order they were read or marked in never matters. Pure.
 */
export function sourcesKeyOf(connectionIds: readonly string[], notCompetitors: ReadonlyArray<{ name: string; site: string | null }>): string {
  const ids = [...new Set(connectionIds)].sort();
  const sites = [...notCompetitorSites(notCompetitors).keys()].sort();
  return createHash("sha256").update(JSON.stringify({ ids, sites })).digest("hex").slice(0, 16);
}

/** The ids of the connections AI answers are read from, as readByUse finds them. Reads only. */
function aiConnectionIds(ctx: TenantContext, deps: SuggestDeps): Promise<string[]> {
  return connectionIdsForUse(ctx, AI_USE, { db: deps.db, manifestOf: deps.use?.manifestOf });
}

/**
 * The brand's sources key as things stand: one small read of its connections and one of its brand
 * strategy, neither ever written. Throws when either read fails.
 */
export async function readSourcesKey(ctx: TenantContext, deps: SuggestDeps = {}): Promise<string> {
  const [ids, strategy] = await Promise.all([aiConnectionIds(ctx, deps), readBrandStrategyDoc(ctx, { db: deps.db })]);
  return sourcesKeyOf(ids, strategy?.finder.notCompetitors ?? []);
}

/**
 * Work out the brand's suggestions now and keep them, replacing last week's. `record` is the brand's
 * press signals as just read (its dismissed sites and last week's suggestions), when the caller has
 * it. When AI answers couldn't be read (a connection that feeds planning failed, or the time ran
 * out), the run is short (shortRunPlan). When the brand strategy couldn't be read, which competitors
 * to leave out isn't known, so last week's suggestions stay as they are and the run is short too.
 * Whenever suggestions are saved, full or short, the sources key as this run read them is kept with
 * them (sourcesKeyOf); when the connections couldn't be read for it, the stored key is left alone.
 */
export async function computeSuggestions(ctx: TenantContext, tenant: Tenant | null, deps: SuggestDeps = {}, record?: PressSignals | null): Promise<PublisherSuggestion[]> {
  const nowMs = (deps.now ?? (() => new Date()))().getTime();
  const [lookups, ai, strategyRead, publishers, competitors, own, stored, aiIds] = await Promise.all([
    readyFindings(ctx, GOOGLE_LOOKUPS, deps),
    readAiCited(ctx, deps),
    readBrandStrategyDoc(ctx, { db: deps.db }).then(
      (doc) => ({ ok: true as const, doc }),
      () => ({ ok: false as const }),
    ),
    listPublishers(ctx, { db: deps.db }),
    competitorSites(ctx, deps),
    ownSites(ctx, tenant, deps),
    record === undefined ? readPressSignals(ctx, deps) : Promise.resolve(record),
    aiConnectionIds(ctx, deps).catch(() => null),
  ]);
  const plan = shortRunPlan(stored, nowMs);
  if (!strategyRead.ok) {
    await noteRetry(ctx, plan.retryInMs ?? RETRY_MS, deps);
    return stored?.suggestions ?? [];
  }
  const strategy = strategyRead.doc;
  const leftOut = new Set([...own, ...competitors, ...strategyCompetitorSites(strategy), ...publishers.map((p) => p.site), ...(stored?.dismissed ?? []).map((d) => d.site)].filter(Boolean));
  const aiSites = aiAnswerSites(ai.reads);
  const aiShort = ai.failed || ai.timedOut;
  if (aiShort && plan.carry) for (const [site, carried] of carriedAiSites(stored)) if (!aiSites.has(site)) aiSites.set(site, carried);
  const ranked = rankSuggestions({
    ai: aiSites,
    google: googleSites(lookups),
    notCompetitors: notCompetitorSites(strategy?.finder.notCompetitors ?? []),
    leftOut,
  });
  return saveSuggestions(ctx, ranked, deps, {
    ...(aiShort && plan.retryInMs !== null ? { retryInMs: plan.retryInMs } : {}),
    ...(aiIds ? { sourcesKey: sourcesKeyOf(aiIds, strategy?.finder.notCompetitors ?? []) } : {}),
  });
}

/** The record's fields that say when its suggestions are due. */
export type DueRecord = (Pick<PressSignals, "computedAt"> & Partial<Pick<PressSignals, "retryAt" | "attemptedAt" | "suggestions" | "sourcesKey">>) | null;

/**
 * What the record's own times say. Due (`timely`) when never worked out in full, last worked out a
 * week ago or more, or with a time in the future (a clock that was wrong); a day after a full run
 * that found none; or once a short run's retry time has come (a short run started mid-week keeps
 * its retry). Held (`held`) before a retry's time comes (one more than a week away is ignored as
 * wrong), and within a day of a run that failed (one in the future is ignored too). Pure.
 */
function dueByTimes(record: DueRecord, nowMs: number): { timely: boolean; held: boolean } {
  const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);
  const at = ms(record?.computedAt);
  const known = Number.isFinite(at) && at <= nowMs;
  const weekly = !known || nowMs - at >= SUGGEST_EVERY_MS;
  const empty = known && Array.isArray(record?.suggestions) && record.suggestions.length === 0 && nowMs - at >= EMPTY_RETRY_MS;
  const retry = ms(record?.retryAt);
  const retryCame = Number.isFinite(retry) && retry <= nowMs;
  const waiting = Number.isFinite(retry) && retry > nowMs && retry - nowMs <= SUGGEST_EVERY_MS;
  const failed = ms(record?.attemptedAt);
  const backingOff = Number.isFinite(failed) && failed <= nowMs && nowMs - failed < RETRY_MS;
  return { timely: weekly || empty || retryCame, held: waiting || backingOff };
}

/**
 * The brand's sources changed since its suggestions were last saved: the key stored then differs
 * from `sourcesKey`, as read now. A record with no key stored is never taken as changed. Pure.
 */
export function sourcesChanged(record: Partial<Pick<PressSignals, "sourcesKey">> | null, sourcesKey: string | undefined): boolean {
  const stored = record?.sourcesKey;
  return Boolean(stored) && sourcesKey !== undefined && sourcesKey !== stored;
}

/**
 * Due when the record's times say so (dueByTimes), or when `sourcesKey` is given and differs from the
 * stored one; never while a retry waits for its time or within a day of a run that failed. Pure.
 */
export function suggestionsDue(record: DueRecord, nowMs: number, sourcesKey?: string): boolean {
  const t = dueByTimes(record, nowMs);
  return !t.held && (t.timely || sourcesChanged(record, sourcesKey));
}

/**
 * Whether the brand's sources are worth reading in its turn: only a record with a key stored, that
 * nothing holds and that its times alone don't make due. Pure.
 */
export function sourcesWorthReading(record: DueRecord, nowMs: number): boolean {
  const t = dueByTimes(record, nowMs);
  return Boolean(record?.sourcesKey) && !t.held && !t.timely;
}

/** The job's tick, and how many ticks pass before a brand's turn comes again: about every 30 minutes, as the scan ticks (tick.ts). */
const TICK_MS = 120_000;
const TURNS = 15;

/**
 * True on the brand's own tick of every 15 (its turn), so each brand's record is read about every 30
 * minutes, spread across ticks. Turns are 1 to 14, never 0, the scan tick (tick.ts isScanTick), which
 * already reads every brand's publishers and matches what waits, so suggestions never wait on it.
 */
export function inSuggestTurn(tenantId: string, nowMs: number): boolean {
  const turn = 1 + (parseInt(createHash("sha256").update(`publisher_suggest\n${tenantId}`).digest("hex").slice(0, 8), 16) % (TURNS - 1));
  return Math.floor(nowMs / TICK_MS) % TURNS === turn;
}

/** Below this, no brand's suggestions are started. */
export const SUGGEST_MIN_LEFT_MS = 15_000;

export interface SuggestRun {
  /** Brands whose record was read to see whether they were due (and, when worth it, their sources). */
  looked: number;
  /** Brands whose suggestions were worked out (one at most). */
  suggested: number;
  failed: number;
}

/**
 * The publishers job's spare time (PUBLISHER_SUGGEST_ENABLED, checked by the caller): the brands in
 * their turn, in the order given, each costing one small read, until one is due; that one's
 * suggestions are worked out, and no other brand's this tick. A brand that isn't due by its times
 * but has a sources key stored costs two more small reads (its connections and its brand strategy,
 * readSourcesKey), and is due when they changed. When those reads fail, the brand is skipped this
 * turn with a warning, never noted as failed. A run that fails is noted, so that brand waits a day,
 * and the next brand in the turn is tried while time allows. Nothing starts with too little time
 * left.
 */
export async function suggestInSpareTime(tenants: readonly Tenant[], deadlineMs: number, deps: SuggestDeps = {}): Promise<SuggestRun> {
  const clock = deps.clock ?? Date.now;
  const run: SuggestRun = { looked: 0, suggested: 0, failed: 0 };
  const nowMs = clock();
  for (const t of tenants) {
    if (!inSuggestTurn(t.id, nowMs)) continue;
    if (deadlineMs - clock() < SUGGEST_MIN_LEFT_MS) break;
    const ctx: TenantContext = { tenantId: t.id, region: t.region, source: "system" };
    try {
      run.looked += 1;
      const record = await readPressSignals(ctx, deps);
      let due = suggestionsDue(record, clock());
      if (!due && sourcesWorthReading(record, clock())) {
        const key = await readSourcesKey(ctx, deps).catch((err: unknown) => {
          console.warn(`[publishers] ${t.id} suggestion sources not read: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
          return null;
        });
        if (key === null) continue;
        due = suggestionsDue(record, clock(), key);
        // The look took time: nothing starts with too little left, and it is still due next turn.
        if (due && deadlineMs - clock() < SUGGEST_MIN_LEFT_MS) break;
      }
      if (!due) continue;
      await computeSuggestions(ctx, t, { ...deps, deadlineMs }, record);
      run.suggested += 1;
      // One brand's suggestions a tick at most.
      return run;
    } catch (err) {
      run.failed += 1;
      console.warn(`[publishers] ${t.id} suggestions failed: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
      await noteFailedRun(ctx, deps).catch(() => undefined);
    }
  }
  return run;
}
