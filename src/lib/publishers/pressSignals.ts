import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import {
  dismissedOf,
  isStoredSite,
  parsePressSignals,
  PRESS_SIGNAL_LIMITS as LIMITS,
  pressSignalsId,
  suggestionsOf,
  type PressSignals,
  type PublisherSuggestion,
  type SuggestionView,
} from "@/lib/types/pressSignals";
import { listPublishers } from "./store";

/**
 * The brand's press signals record (`press_signals/ps_<tenantId>`), all through forTenant(ctx): its
 * suggested publishers and the sites it dismissed (PUBLISHER_SUGGEST_ENABLED). Each write is one
 * transaction that sets only the fields it names, so fields a later piece adds are never wiped, and a
 * site dismissed while the week's suggestions were being worked out stays out of them.
 */

export interface PressSignalDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

/** A short run is tried again this much later (its first 3 in a row), and one that failed waits as long. */
export const RETRY_MS = 24 * 60 * 60 * 1000;

const repoOf = (ctx: TenantContext, deps: PressSignalDeps) => forTenant(ctx, deps.db).pressSignals;
const nowIso = (deps: PressSignalDeps) => (deps.now ?? (() => new Date()))().toISOString();

/** The brand's record, or null when it has none yet. */
export async function readPressSignals(ctx: TenantContext, deps: PressSignalDeps = {}): Promise<PressSignals | null> {
  return parsePressSignals(await repoOf(ctx, deps).getById(pressSignalsId(ctx.tenantId)));
}

/** The schedule fields a run writes: a full run, or a short one tried again `retryInMs` later (counted in a row). */
function scheduleOf(now: Date, retryInMs: number | undefined, stored: Record<string, unknown> | null) {
  if (retryInMs === undefined) return { computedAt: now.toISOString(), retryAt: null, retries: 0, attemptedAt: null };
  const before = typeof stored?.retries === "number" && Number.isFinite(stored.retries) && stored.retries > 0 ? Math.floor(stored.retries) : 0;
  return { retryAt: new Date(now.getTime() + retryInMs).toISOString(), retries: before + 1, attemptedAt: null };
}

/**
 * Keep the week's suggestions, replacing the last week's: highest score first, at most 10, never a
 * site dismissed (read again inside the write). A full run sets computedAt; a short one (`retryInMs`,
 * AI answers couldn't be read) leaves computedAt as it was, sets retryAt that much later and counts
 * one more retry in a row. Either keeps `sourcesKey` when given (the sources as this run read them);
 * without it the stored key is left as it was. Returns what was kept.
 */
export async function saveSuggestions(
  ctx: TenantContext,
  suggestions: readonly PublisherSuggestion[],
  deps: PressSignalDeps = {},
  opts: { retryInMs?: number; sourcesKey?: string } = {},
): Promise<PublisherSuggestion[]> {
  const now = (deps.now ?? (() => new Date()))();
  const at = now.toISOString();
  const keep = (dismissed: unknown) => {
    const gone = new Set(dismissedOf(dismissed).map((d) => d.site));
    return suggestionsOf(suggestions).filter((s) => !gone.has(s.site));
  };
  const key = opts.sourcesKey ? { sourcesKey: opts.sourcesKey.slice(0, LIMITS.SOURCES_KEY) } : {};
  const { doc } = await repoOf(ctx, deps).upsert(
    pressSignalsId(ctx.tenantId),
    () => ({ suggestions: keep([]), dismissed: [], computedAt: null, ...scheduleOf(now, opts.retryInMs, null), ...key, updatedAt: at }) as never,
    (cur) => {
      const raw = cur as unknown as Record<string, unknown>;
      return { suggestions: keep(raw.dismissed), ...scheduleOf(now, opts.retryInMs, raw), ...key, updatedAt: at } as never;
    },
  );
  return suggestionsOf((doc as unknown as Record<string, unknown>).suggestions);
}

/**
 * A short run that keeps last week's suggestions as they are (the brand strategy couldn't be read,
 * so which competitors to leave out isn't known): only tried again `retryInMs` later, counted in a row.
 */
export async function noteRetry(ctx: TenantContext, retryInMs: number, deps: PressSignalDeps = {}): Promise<void> {
  const now = (deps.now ?? (() => new Date()))();
  await repoOf(ctx, deps).upsert(
    pressSignalsId(ctx.tenantId),
    () => ({ suggestions: [], dismissed: [], computedAt: null, ...scheduleOf(now, retryInMs, null), updatedAt: now.toISOString() }) as never,
    (cur) => ({ ...scheduleOf(now, retryInMs, cur as unknown as Record<string, unknown>), updatedAt: now.toISOString() }) as never,
  );
}

/** Note a run that failed before saving, so the next waits a day (suggest.ts suggestionsDue). Changes nothing else. */
export async function noteFailedRun(ctx: TenantContext, deps: PressSignalDeps = {}): Promise<void> {
  const at = nowIso(deps);
  await repoOf(ctx, deps).upsert(
    pressSignalsId(ctx.tenantId),
    () => ({ suggestions: [], dismissed: [], computedAt: null, attemptedAt: at, updatedAt: at }) as never,
    () => ({ attemptedAt: at, updatedAt: at }) as never,
  );
}

/**
 * Dismiss a site: it leaves the suggestions and goes first on the dismissed list (its newest 50), so
 * it is never suggested again. `site` is a registrable domain ("example.com"). The stored lists are
 * changed as they are, item for item, never rewritten through the lenient reader, so fields and
 * kinds of evidence a later copy wrote on other items are kept. Returns the record.
 */
export async function dismissSuggestion(ctx: TenantContext, site: string, deps: PressSignalDeps = {}): Promise<PressSignals> {
  if (!isStoredSite(site)) throw new Error("site_invalid");
  const at = nowIso(deps);
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  const isThisSite = (item: unknown) => Boolean(item) && typeof item === "object" && (item as { site?: unknown }).site === site;
  const { doc } = await repoOf(ctx, deps).upsert(
    pressSignalsId(ctx.tenantId),
    () => ({ suggestions: [], dismissed: [{ site, at }], computedAt: null, updatedAt: at }) as never,
    (cur) => {
      const raw = cur as unknown as Record<string, unknown>;
      return {
        suggestions: list(raw.suggestions).filter((x) => !isThisSite(x)),
        dismissed: [{ site, at }, ...list(raw.dismissed).filter((x) => !isThisSite(x))].slice(0, LIMITS.DISMISSED),
        updatedAt: at,
      } as never;
    },
  );
  return parsePressSignals(doc)!;
}

/**
 * The suggestions as shown: none dismissed, and none the brand watches now (a suggestion it pressed
 * Watch on leaves at once, before the next week's are worked out). Pure.
 */
export function visibleSuggestions(record: Pick<PressSignals, "suggestions" | "dismissed"> | null, watchedSites: Iterable<string>): SuggestionView[] {
  if (!record) return [];
  const out = new Set([...record.dismissed.map((d) => d.site), ...watchedSites]);
  return record.suggestions
    .filter((s) => !out.has(s.site))
    .map((s) => ({ site: s.site, name: s.name, address: s.address, evidence: s.evidence, notCompetitor: s.evidence.some((e) => e.kind === "not_competitor") }));
}

/** The suggestions the Publishers tab shows: the record and the publishers watched now (a few small fields each). */
export async function suggestionsForScreen(ctx: TenantContext, deps: PressSignalDeps = {}): Promise<SuggestionView[]> {
  const [record, watched] = await Promise.all([readPressSignals(ctx, deps), listPublishers(ctx, deps)]);
  return visibleSuggestions(record, watched.map((p) => p.site));
}
