import { readByUse, type UseResult } from "@/lib/connectors/byUse";
import { MANIFESTS } from "@/lib/connectors/manifests";
import { CAP_MEANINGS_MATCHED, capPlaceMatches, capValuesOf, type CapPlace, type CapValue } from "@/lib/raise/capFigures";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";

export type { CapPlace } from "@/lib/raise/capFigures";

/**
 * Keeps a brand's cap table figures out of what Vizzy writes to decks, investor updates, FAQ
 * answers and room answers, by matching the brand's own current figures from its cap table tool
 * (the owner's choice: numbers, never words, so ordinary words never block a write). It is the one
 * place raise code reads a cap table, and it gives back only where a figure matched, never the
 * figure or which one it was (src/lib/raise/capTableStaysOut.test.ts holds both). The matching
 * itself is capFigures.ts.
 *
 * - It reads through readByUse, all of a connection's cap table streams at once, as the
 *   cap_table_check job: every connected connection that gives `equity.cap_table`, whatever the
 *   brand let members and Vizzy read, so taking those grants away never turns the check off. That
 *   is safe because nothing read leaves here: the words are the same whichever figure matched.
 *   With no such connection there is nothing to match. One write reads at most once (kept for a
 *   minute per request).
 * - A read that fails or is busy matches nothing, so the write goes through unchecked (the owner
 *   accepted that), with one log line of the tool's host and the code.
 * - Only figures new in the write are matched: one already there before it (a figure the founder
 *   typed) never blocks a change that keeps it.
 */

/** The use a cap table tool gives. */
export const CAP_TABLE_USE = "equity.cap_table";

/** How long one request keeps its read. */
const KEEP_MS = 60_000;

export interface CapMatchDeps {
  db?: FirestoreLike;
  /** The read (tests pass their own): readByUse as the cap_table_check job by default. */
  read?: (ctx: TenantContext) => Promise<UseResult>;
  log?: (line: string, detail: { host: string; code: string }) => void;
  now?: () => number;
}

/** Where a cap figure matched, in the same words whichever figure it was. Never the figure. */
export interface CapTableIssue {
  where: string;
  /** In words, for the person and Vizzy: "That number matches a figure in your cap table from Carta. ..." */
  words: string;
}

const kept = new WeakMap<TenantContext, Map<unknown, { at: number; values: Promise<CapValue[]> }>>();
const DEFAULT_READ = Symbol("readByUse");

/** The brand's cap figures, read once a request: none when no connection gives them or the read fails. */
function capValues(ctx: TenantContext, deps: CapMatchDeps): Promise<CapValue[]> {
  const now = deps.now?.() ?? Date.now();
  const key = deps.read ?? deps.db ?? DEFAULT_READ;
  const byCtx = kept.get(ctx) ?? new Map<unknown, { at: number; values: Promise<CapValue[]> }>();
  kept.set(ctx, byCtx);
  const had = byCtx.get(key);
  if (had && now - had.at < KEEP_MS) return had.values;
  const values = readValues(ctx, deps);
  byCtx.set(key, { at: now, values });
  return values;
}

const hostOf = (connectorId: string): string => {
  const url = MANIFESTS.find((m) => m.id === connectorId)?.connect.map((c) => ("url" in c && typeof c.url === "string" ? c.url : null)).find(Boolean);
  try {
    return url ? new URL(url).host : connectorId;
  } catch {
    return connectorId;
  }
};

async function readValues(ctx: TenantContext, deps: CapMatchDeps): Promise<CapValue[]> {
  const log = deps.log ?? ((line, detail) => console.warn(line, detail));
  let r: UseResult;
  try {
    r = await (deps.read ?? ((c: TenantContext) => readByUse(c, CAP_TABLE_USE, { measures: CAP_MEANINGS_MATCHED, by: "day", period: "last_7_days", across: true }, { db: deps.db, job: "cap_table_check" })))(ctx);
  } catch {
    log("[raise] cap table match read nothing, so the write goes unchecked", { host: "unknown", code: "failed" });
    return [];
  }
  for (const f of r.failed) log("[raise] cap table match read nothing, so the write goes unchecked", { host: f.connectorId ? hostOf(f.connectorId) : "unknown", code: f.code });
  return capValuesOf(r.reads);
}

/** The words for a matched figure, the same whichever figure it was. No dashes, never the figure. */
export function capTableWords(connector: string): string {
  return `That number matches a figure in your cap table from ${connector}. Cap table figures stay out of decks, updates, FAQ answers and room answers.`;
}

/**
 * Where a write would put one of the brand's cap figures, if anywhere: one issue for each place.
 * `before` is what was there before the write, whose figures never block. Empty when nothing
 * matches, no connection gives a cap table, or it couldn't be read.
 */
export async function capTableIssues(ctx: TenantContext, write: { places: readonly CapPlace[]; before?: readonly CapPlace[] }, deps: CapMatchDeps = {}): Promise<CapTableIssue[]> {
  const places = write.places.filter((p) => p.text?.trim() || p.values?.some((v) => typeof v.value === "number"));
  if (!places.length) return [];
  const caps = await capValues(ctx, deps);
  return capPlaceMatches(places, write.before ?? [], caps).map((m) => ({ where: m.where, words: capTableWords(m.connector) }));
}

/** Issues as lines for a refusal: "slides.3.headline: That number matches ...". */
export const capTableIssueLines = (issues: readonly CapTableIssue[]): string[] => issues.map((i) => `${i.where}: ${i.words}`);
