import { membersReadUse, readByUse, type UseResult } from "@/lib/connectors/byUse";
import { MANIFESTS } from "@/lib/connectors/manifests";
import { CAP_MEANINGS_MATCHED, capCouldMatch, capPlaceMatches, capValuesOf, type CapPlace, type CapValue } from "@/lib/raise/capFigures";
import { changeDataConnection } from "@/lib/tenant";
import { isAtRateLimit, isRateLimited, type RateLimitConfig } from "@/lib/tenant/rateLimit";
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
 * - It reads only when a place holds a figure new to it that could match (capCouldMatch), so most
 *   writes, a layout change among them, never read. It reads through readByUse, all of a
 *   connection's cap table streams at once, as the cap_table_check job: every connected connection
 *   that gives `equity.cap_table`, whatever members and Vizzy may read, so taking those grants away
 *   never turns the check off. The figures read are kept in this server's memory for a minute per
 *   brand, never written anywhere.
 * - Carta itself failing (an error, an outage, its own rate limit) matches nothing, so the write
 *   goes through unchecked (the owner accepted that), with one log line of the tool's host and the
 *   code. YouGrow's own limit saying busy, or our own read failing, fails closed: the write is
 *   refused with words to try again in a minute.
 * - A person who can read the cap table themselves (an admin, or a member with the members grant)
 *   is told each place that holds a match. Anyone else (a member, or Vizzy writing for one) gets
 *   one line for the whole write, naming no place; each such refusal is counted, and after 3 in an
 *   hour their raise writes with a new figure are refused for the rest of the hour without reading
 *   the cap table. Each one is an activity row on the connection (who and when, never the figure),
 *   so admins can see it.
 */

/** The use a cap table tool gives. */
export const CAP_TABLE_USE = "equity.cap_table";

/** How long a brand's figures are kept in memory. */
const KEEP_MS = 60_000;
/** The most brands kept at once. */
const KEEP_BRANDS = 1_000;
/** Refusals of a person who can't read the cap table, before their writes with new figures wait out the hour. */
export const CAP_REFUSALS: RateLimitConfig = { prefix: "raise-cap-match", burstLimit: 3, hourlyLimit: 3 };

/** The words for a check that couldn't run, as YouGrow's own limit or read stopped it. */
export const CAP_UNCHECKED_WORDS = "Cap table figures couldn't be checked just now. Try again in a minute.";
/** The words for a person whose writes wait out the hour. */
export const CAP_HELD_WORDS = "These numbers can't be checked just now. Try again later, or ask an admin.";

export interface CapMatchDeps {
  db?: FirestoreLike;
  /** The read (tests pass their own): readByUse as the cap_table_check job by default. */
  read?: (ctx: TenantContext) => Promise<UseResult>;
  /** Whether a person who isn't an admin can read the cap table themselves (tests pass their own). */
  canRead?: (ctx: TenantContext) => Promise<boolean>;
  /** The count of refusals for one person (tests pass their own): the shared rate limit counter by default. */
  refusals?: { used: (subject: string) => Promise<boolean>; add: (subject: string) => Promise<void> };
  /** The activity row on the connection for a refusal (tests pass their own). */
  record?: (ctx: TenantContext, connectionId: string) => Promise<void>;
  log?: (line: string, detail: { host: string; code: string }) => void;
  now?: () => number;
}

/** Where a cap figure matched, in the same words whichever figure it was, or null for the whole write. Never the figure. */
export interface CapTableIssue {
  where: string | null;
  /** In words, for the person and Vizzy: "That number matches a figure in your cap table from Carta. ..." */
  words: string;
}

type Got = { values: CapValue[] } | { closed: true };
const memo = new WeakMap<object, Map<string, { at: number; values: CapValue[] }>>();
const DEFAULT_KEY = {};

const hostOf = (connectorId: string): string => {
  const url = MANIFESTS.find((m) => m.id === connectorId)?.connect.map((c) => ("url" in c && typeof c.url === "string" ? c.url : null)).find(Boolean);
  try {
    return url ? new URL(url).host : connectorId;
  } catch {
    return connectorId;
  }
};

/** Codes that are YouGrow's own, not the tool's: the write can't be checked, so it waits. */
const OURS: ReadonlySet<string> = new Set(["busy", "failed"]);

/** The brand's cap figures: from memory for a minute, else read. Closed when our own limit or read stopped it. */
async function capValues(ctx: TenantContext, deps: CapMatchDeps): Promise<Got> {
  const now = deps.now?.() ?? Date.now();
  const byBrand = memo.get(deps.read ?? deps.db ?? DEFAULT_KEY) ?? new Map<string, { at: number; values: CapValue[] }>();
  memo.set(deps.read ?? deps.db ?? DEFAULT_KEY, byBrand);
  const had = byBrand.get(ctx.tenantId);
  if (had && now - had.at < KEEP_MS) return { values: had.values };
  const log = deps.log ?? ((line, detail) => console.warn(line, detail));
  let r: UseResult;
  try {
    r = await (deps.read ?? ((c: TenantContext) => readByUse(c, CAP_TABLE_USE, { measures: CAP_MEANINGS_MATCHED, by: "day", period: "last_7_days", across: true }, { db: deps.db, job: "cap_table_check" })))(ctx);
  } catch {
    log("[raise] cap table check couldn't read, so the write waits", { host: "unknown", code: "failed" });
    return { closed: true };
  }
  const ours = r.failed.filter((f) => OURS.has(f.code));
  for (const f of r.failed) log(OURS.has(f.code) ? "[raise] cap table check couldn't read, so the write waits" : "[raise] cap table check read nothing from the tool, so the write goes unchecked", { host: f.connectorId ? hostOf(f.connectorId) : "unknown", code: f.code });
  if (ours.length) return { closed: true };
  const values = capValuesOf(r.reads);
  // Only a whole read is kept: a tool that failed is asked again on the next write.
  if (!r.failed.length) {
    for (const [brand, kept] of byBrand) if (now - kept.at >= KEEP_MS || byBrand.size >= KEEP_BRANDS) byBrand.delete(brand);
    byBrand.set(ctx.tenantId, { at: now, values });
  }
  return { values };
}

/** The words for a matched figure, the same whichever figure it was. No dashes, never the figure. */
export function capTableWords(connector: string): string {
  return `That number matches a figure in your cap table from ${connector}. Cap table figures stay out of decks, updates, FAQ answers and room answers.`;
}

/** The one line for a person who can't read the cap table: no place, no figure. */
export function capTableHiddenWords(connector: string): string {
  return `A number here matches a figure in your cap table from ${connector}. Cap table figures stay out of decks, updates, FAQ answers and room answers.`;
}

const defaultRefusals = (db: FirestoreLike | undefined) => ({
  used: (subject: string) => isAtRateLimit(subject, CAP_REFUSALS, { db }),
  add: async (subject: string) => void (await isRateLimited(subject, CAP_REFUSALS, { db })),
});

const defaultRecord = (db: FirestoreLike | undefined, now: () => number) => async (ctx: TenantContext, connectionId: string) => {
  const at = new Date(now()).toISOString();
  await changeDataConnection(ctx, connectionId, (cur) => ({ patch: { updatedAt: cur.updatedAt }, activity: [{ kind: "read", by: ctx.userId ?? "unknown", code: "cap_match", at }] }), db);
};

/**
 * Where a write would put one of the brand's cap figures, if anywhere. `before` is what each place
 * held before the write (CapPlace.key), whose figures never block. Empty when nothing could match,
 * nothing matches, no connection gives a cap table, or the tool itself couldn't be read. One issue
 * with no place when the check couldn't run, the person's writes wait out the hour, or the person
 * can't read the cap table themselves.
 */
export async function capTableIssues(ctx: TenantContext, write: { places: readonly CapPlace[]; before?: readonly CapPlace[] }, deps: CapMatchDeps = {}): Promise<CapTableIssue[]> {
  const before = write.before ?? [];
  if (!capCouldMatch(write.places, before)) return [];
  const reads = ctx.role === "admin" || (await (deps.canRead ?? ((c: TenantContext) => membersReadUse(c, CAP_TABLE_USE, { db: deps.db })))(ctx).catch(() => false));
  const refusals = deps.refusals ?? defaultRefusals(deps.db);
  const who = `${ctx.tenantId}:${ctx.userId ?? "unknown"}`;
  if (!reads && (await refusals.used(who).catch(() => false))) return [{ where: null, words: CAP_HELD_WORDS }];
  const got = await capValues(ctx, deps);
  if ("closed" in got) return [{ where: null, words: CAP_UNCHECKED_WORDS }];
  const matches = capPlaceMatches(write.places, before, got.values);
  if (!matches.length) return [];
  if (reads) return matches.map((m) => ({ where: m.where, words: capTableWords(m.connector) }));
  await refusals.add(who).catch(() => undefined);
  await (deps.record ?? defaultRecord(deps.db, deps.now ?? Date.now))(ctx, matches[0]!.connectionId).catch(() => undefined);
  return [{ where: null, words: capTableHiddenWords(matches[0]!.connector) }];
}

/** Issues as lines for a refusal: "slides.3.headline: That number matches ...", or the words alone for the whole write. */
export const capTableIssueLines = (issues: readonly CapTableIssue[]): string[] => issues.map((i) => (i.where ? `${i.where}: ${i.words}` : i.words));
