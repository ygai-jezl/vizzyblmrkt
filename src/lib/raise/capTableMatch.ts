import { readByUse, whoReadsUse, type UseResult } from "@/lib/connectors/byUse";
import { MANIFESTS } from "@/lib/connectors/manifests";
import { CAP_MEANINGS_MATCHED, capPlaceMatches, capPlacesThatCouldMatch, capValuesOf, type CapPlace, type CapValue } from "@/lib/raise/capFigures";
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
 * - It reads only when a place holds a figure new to it that could match (capPlacesThatCouldMatch),
 *   so most writes, a layout change among them, never read. It reads through readByUse, all of a
 *   connection's cap table streams at once, as the cap_table_check job: every connected connection
 *   that gives `equity.cap_table`, whatever members and Vizzy may read, so taking those grants away
 *   never turns the check off. The figures read are kept in this server's memory for a minute per
 *   brand, never written anywhere.
 * - Only someone who can read the cap table themselves (an admin, or a member when every cap table
 *   connection has the members grant) is ever checked against it. Anyone else (a member, or Vizzy
 *   writing for one) never reaches the tool: each place holding a new figure that could match is
 *   refused as it is, with nothing compared, so nothing about the figures can be learned by trying.
 * - Carta itself failing (an error, an outage, its own rate limit) matches nothing, so the write
 *   goes through unchecked (the owner accepted that), with one log line of the tool's host and the
 *   code. YouGrow's own limit saying busy, or our own read failing, fails closed: the write is
 *   refused with words to try again in a minute.
 */

/** The use a cap table tool gives. */
export const CAP_TABLE_USE = "equity.cap_table";

/** How long a brand's figures are kept in memory. */
const KEEP_MS = 60_000;
/** The most brands kept at once. */
const KEEP_BRANDS = 1_000;

/** The words for a check that couldn't run, as YouGrow's own limit or read stopped it. */
export const CAP_UNCHECKED_WORDS = "Cap table figures couldn't be checked just now. Try again in a minute.";

/** Who may read the brand's cap table: the tools that give one (none: nothing to check), and whether members may read each. */
export interface CapAccess {
  connectors: string[];
  members: boolean;
}

export interface CapMatchDeps {
  db?: FirestoreLike;
  /** The read (tests pass their own): readByUse as the cap_table_check job by default. */
  read?: (ctx: TenantContext) => Promise<UseResult>;
  /** Who may read the cap table, for a person who isn't an admin (tests pass their own): whoReadsUse by default. */
  access?: (ctx: TenantContext) => Promise<CapAccess>;
  log?: (line: string, detail: { host: string; code: string }) => void;
  now?: () => number;
}

/**
 * Why a write can't take a number, by its code: `cap_table`, it matches a cap figure; `cap_unchecked`,
 * the check couldn't run; `cap_readers_only`, the person can't read the cap table, so nothing was
 * compared.
 */
export type CapIssueCode = "cap_table" | "cap_unchecked" | "cap_readers_only";

/** Where a write can't take a number, in the same words whichever figure it was, or null for the whole write. Never the figure. */
export interface CapTableIssue {
  where: string | null;
  code: CapIssueCode;
  /** In words, for the person and Vizzy: "That number matches a figure in your cap table from Carta. ..." */
  words: string;
}

type Got = { values: CapValue[] } | { closed: true };
const memo = new WeakMap<object, Map<string, { at: number; values: CapValue[] }>>();
/** The read under way for each brand, so writes at once on a cold memory share one read. */
const reading = new WeakMap<object, Map<string, Promise<Got>>>();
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

/** The brand's cap figures: from memory for a minute, else from the read under way, else read. Closed when our own limit or read stopped it. */
async function capValues(ctx: TenantContext, deps: CapMatchDeps): Promise<Got> {
  const key = deps.read ?? deps.db ?? DEFAULT_KEY;
  const now = deps.now?.() ?? Date.now();
  const byBrand = memo.get(key) ?? new Map<string, { at: number; values: CapValue[] }>();
  memo.set(key, byBrand);
  const had = byBrand.get(ctx.tenantId);
  if (had && now - had.at < KEEP_MS) return { values: had.values };
  const under = reading.get(key) ?? new Map<string, Promise<Got>>();
  reading.set(key, under);
  const shared = under.get(ctx.tenantId);
  if (shared) return shared;
  const read = readCapValues(ctx, deps, byBrand, now).finally(() => under.delete(ctx.tenantId));
  under.set(ctx.tenantId, read);
  return read;
}

/** One read of the brand's cap figures, kept in memory when it is whole. */
async function readCapValues(ctx: TenantContext, deps: CapMatchDeps, byBrand: Map<string, { at: number; values: CapValue[] }>, now: number): Promise<Got> {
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

/** The words for a place a person who can't read the cap table asked for a number in: nothing was compared. */
export function capReadersOnlyWords(connector: string): string {
  return `Vizzy can't write numbers like this here for you, as only someone who can read the ${connector} connection can check them against the cap table. Take the number out, or ask an admin.`;
}

/**
 * Where a write can't take a number. `before` is what each place held before the write
 * (CapPlace.key), whose figures never block. Empty when nothing could match, nothing matches, no
 * connection gives a cap table, or the tool itself couldn't be read. For a person who can't read
 * the cap table, each place holding a new figure that could match, with nothing read. One issue with
 * no place when the check couldn't run.
 */
export async function capTableIssues(ctx: TenantContext, write: { places: readonly CapPlace[]; before?: readonly CapPlace[] }, deps: CapMatchDeps = {}): Promise<CapTableIssue[]> {
  const before = write.before ?? [];
  const could = capPlacesThatCouldMatch(write.places, before);
  if (!could.length) return [];
  if (ctx.role !== "admin") {
    let access: CapAccess;
    try {
      access = await (deps.access ?? ((c: TenantContext) => whoReadsUse(c, CAP_TABLE_USE, { db: deps.db })))(ctx);
    } catch {
      return [{ where: null, code: "cap_unchecked", words: CAP_UNCHECKED_WORDS }];
    }
    if (!access.connectors.length) return [];
    // Someone who can't read the cap table never reaches it: the place is refused with nothing compared.
    if (!access.members) return could.map((p) => ({ where: p.where, code: "cap_readers_only", words: capReadersOnlyWords(access.connectors[0]!) }));
  }
  const got = await capValues(ctx, deps);
  if ("closed" in got) return [{ where: null, code: "cap_unchecked", words: CAP_UNCHECKED_WORDS }];
  return capPlaceMatches(write.places, before, got.values).map((m) => ({ where: m.where, code: "cap_table", words: capTableWords(m.connector) }));
}

/** Issues as lines for a refusal: "slides.3.headline: That number matches ...", or the words alone for the whole write. */
export const capTableIssueLines = (issues: readonly CapTableIssue[]): string[] => issues.map((i) => (i.where ? `${i.where}: ${i.words}` : i.words));
