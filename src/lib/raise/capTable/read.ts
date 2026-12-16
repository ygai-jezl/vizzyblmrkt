import { givesUse, readByUse, type UseDeps, type UseRead, type UseResult } from "@/lib/connectors/byUse";
import type { ConnectorManifest } from "@/lib/connectors/manifest";
import { getConnector } from "@/lib/connectors/registry";
import type { ServiceDeps } from "@/lib/connectors/service";
import type { MeaningKey } from "@/lib/metrics/meanings";
import { forTenant, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isRaiseCapTableEnabled } from "./flags";

/**
 * The brand's cap table totals for the Raise kit (RAISE_CAP_TABLE_ENABLED), read live through the
 * equity.cap_table use (readByUse, ADR-0019) when the Room tab or an application opens, and never
 * kept: nothing here writes to the room, an item, an application or anywhere else. The Raise kit
 * never names the tool: every number is asked for by meaning, and the tool's name comes from the
 * connection (the connector's own name), for "From Carta" lines.
 *
 * - One read is six reads by use at once, one for each part (CAP_TABLE_PARTS), from the brand's
 *   connections that give the cap table and feed planning (members and Vizzy may both read them).
 *   With several, the first that answered is used, the same one for every part.
 * - Our own limit (CAP_TABLE_LIMIT) stops a brand opening the tab over and over from reading its
 *   tool each time: a read over it says busy and reads nothing.
 * - A part the tool's role refused says so on its own (the tool's roles can hide one list but not
 *   another); a sign in that ended stops the whole read, since nothing else can be read until a
 *   person signs in again.
 * - Rows are read by the keys the stream joins on (day) and its own key names (round, currency).
 */

export const CAP_TABLE_USE = "equity.cap_table" as const;

/** Our own limit on a brand's cap table reads: each one is six calls to its tool. */
export const CAP_TABLE_LIMIT: RateLimitConfig = { prefix: "raise_cap_table", burstLimit: 6, hourlyLimit: 60 };

/** The parts read, each by the meanings it needs: every part is one read by use. */
export const CAP_TABLE_PARTS = {
  totals: ["capFullyDiluted"],
  classes: ["capAuthorizedShares"],
  pool: ["capPoolReserved", "capPoolAvailable"],
  rounds: ["capCashRaised"],
  values: ["capPostMoney"],
  convertibles: ["capConvertiblesInvested", "capSafeCount", "capNotesOutstanding"],
} as const satisfies Record<string, readonly MeaningKey[]>;
export type CapTablePart = keyof typeof CAP_TABLE_PARTS;
const PARTS = Object.keys(CAP_TABLE_PARTS) as CapTablePart[];

/** The most rows asked of each part: share classes, plans and rounds are each a short list. */
const ROWS = 100;

/** The latest round the tool lists: its name, the day it closed, the cash it raised and its post money valuation, each in its own currency. */
export interface CapRound {
  name: string | null;
  closed: string | null;
  cashRaised: number | null;
  currency: string | null;
  postMoney: number | null;
  postMoneyCurrency: string | null;
}

export interface CapTableFigures {
  fullyDiluted: number | null;
  /** How many share classes the tool lists. */
  shareClasses: number | null;
  /** The option pool across every equity plan. */
  pool: { reserved: number | null; available: number | null } | null;
  latestRound: CapRound | null;
  /** How many rounds and blocks the tool lists. */
  rounds: number | null;
  convertibles: { invested: number | null; currency: string | null; safes: number | null; notesOutstanding: number | null } | null;
}

/** Why a read, or one part of it, gave nothing: the tool's role can't see it, the sign in ended, or anything else. */
export type CapTableWhy = "role_refused" | "signin_again" | "failed";

export type CapTable =
  | { state: "off" }
  | { state: "busy" }
  /** No connection gives the cap table and feeds planning. */
  | { state: "none" }
  | {
      state: "read";
      connector: string;
      connectionId: string;
      /** The day the totals are as of: the tool's own, else today (UTC). */
      asOf: string;
      figures: CapTableFigures;
      /** Parts the tool gave nothing for, and why. */
      refused: Partial<Record<CapTablePart, CapTableWhy>>;
    }
  | { state: "unread"; connector: string; why: CapTableWhy };

export interface CapTableDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** The connectors' transport, limits and log (tests pass a fake server's). */
  connectors?: Pick<ServiceDeps, "transport" | "limit" | "log">;
  /** The read by use (tests pass their own). */
  read?: typeof readByUse;
  /** The manifest for a connector id (tests pass their own). */
  manifestOf?: (connectorId: string) => ConnectorManifest | null;
  /** Our own limit (tests pass their own). */
  limited?: (ctx: TenantContext) => Promise<boolean>;
}

const SIGN_IN_CODES: ReadonlySet<string> = new Set(["signin_again", "token_refused", "signin_refused", "disconnected", "secret_unopenable"]);

/** A failure's code in the Raise kit's words. Pure. */
export function capTableWhy(code: string): CapTableWhy {
  if (code === "role_refused") return "role_refused";
  return SIGN_IN_CODES.has(code) ? "signin_again" : "failed";
}

const num = (v: number | null | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: string | null | undefined): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const sumOf = (vals: Array<number | null>): number | null => {
  const seen = vals.filter((v): v is number => v !== null);
  return seen.length ? seen.reduce((a, b) => a + b, 0) : null;
};
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (v: string | null | undefined): string | null => (typeof v === "string" && DAY.test(v.slice(0, 10)) ? v.slice(0, 10) : null);

/** The figures from each part's read of one connection. Pure. */
export function capTableFigures(reads: Partial<Record<CapTablePart, UseRead>>): CapTableFigures {
  const totals = reads.totals?.rows ?? [];
  const fullyDiluted = num([...totals].reverse().find((r) => num(r.m.capFullyDiluted) !== null)?.m.capFullyDiluted);
  const pool = reads.pool ? { reserved: sumOf(reads.pool.rows.map((r) => num(r.m.capPoolReserved))), available: sumOf(reads.pool.rows.map((r) => num(r.m.capPoolAvailable))) } : null;
  // Rounds come oldest first, rows with no day after: the latest is the last with a day.
  const rounds = reads.rounds?.rows ?? [];
  const dated = rounds.filter((r) => dayOf(r.keys.day));
  const last = dated[dated.length - 1] ?? null;
  const value = last ? (reads.values?.rows ?? []).find((v) => dayOf(v.keys.day) === dayOf(last.keys.day) && (v.keys.round ?? null) === (last.keys.round ?? null)) : undefined;
  const latestRound: CapRound | null = last
    ? {
        name: text(last.keys.round),
        closed: dayOf(last.keys.day),
        cashRaised: num(last.m.capCashRaised),
        currency: text(last.keys.currency),
        postMoney: num(value?.m.capPostMoney),
        postMoneyCurrency: text(value?.keys.currency),
      }
    : null;
  const conv = reads.convertibles?.rows[0];
  return {
    fullyDiluted,
    shareClasses: reads.classes ? reads.classes.rows.length : null,
    pool,
    latestRound,
    rounds: reads.rounds ? rounds.length : null,
    convertibles: conv
      ? { invested: num(conv.m.capConvertiblesInvested), currency: text(conv.keys.currency), safes: num(conv.m.capSafeCount), notesOutstanding: num(conv.m.capNotesOutstanding) }
      : null,
  };
}

/** The names of the brand's connections that give the cap table, by id: only to say which tool refused, never read otherwise. */
async function namesOf(ctx: TenantContext, deps: CapTableDeps): Promise<Map<string, string>> {
  const manifestOf = deps.manifestOf ?? getConnector;
  const rows = await forTenant(ctx, deps.db).dataConnections.find({ where: [["status", "==", "connected"]], limit: 50, select: ["tenantId", "connectorId", "account", "grants"] });
  return new Map(rows.filter((c) => givesUse(c, CAP_TABLE_USE, manifestOf)).map((c) => [c.id, manifestOf(c.connectorId)?.name ?? ""] as const));
}

/** The brand's cap table now, for the Room tab or an application. Never kept. */
export async function readCapTable(ctx: TenantContext, deps: CapTableDeps = {}): Promise<CapTable> {
  if (!isRaiseCapTableEnabled()) return { state: "off" };
  const limited = deps.limited ?? ((c: TenantContext) => isRateLimited(`tenant:${c.tenantId}`, CAP_TABLE_LIMIT, { db: deps.db }));
  if (await limited(ctx).catch(() => true)) return { state: "busy" };
  const read = deps.read ?? readByUse;
  const useDeps: UseDeps = { ...deps.connectors, db: deps.db, job: "raise_cap_table", ...(deps.manifestOf ? { manifestOf: deps.manifestOf } : {}), ...(deps.now ? { now: deps.now() } : {}) };
  const results = await Promise.all(
    PARTS.map((part) =>
      read(ctx, CAP_TABLE_USE, { measures: CAP_TABLE_PARTS[part], by: "day", period: "last_90_days", limit: ROWS }, useDeps).catch((): UseResult => ({ reads: [], failed: [] })),
    ),
  );
  const byPart = new Map(PARTS.map((p, i) => [p, results[i]!] as const));
  // The connection used: the first that answered any part, in the parts' order.
  const answered = results.flatMap((r) => r.reads.map((x) => x.connectionId))[0];
  if (!answered) {
    const failures = results.flatMap((r) => r.failed);
    if (!failures.length) return { state: "none" };
    const names = await namesOf(ctx, deps).catch(() => new Map<string, string>());
    const whys = failures.map((f) => capTableWhy(f.code));
    const why: CapTableWhy = whys.includes("signin_again") ? "signin_again" : whys.every((w) => w === "role_refused") ? "role_refused" : "failed";
    return { state: "unread", connector: names.get(failures[0]!.connectionId) ?? "", why };
  }
  const reads: Partial<Record<CapTablePart, UseRead>> = {};
  const refused: Partial<Record<CapTablePart, CapTableWhy>> = {};
  let connector = "";
  for (const part of PARTS) {
    const r = byPart.get(part)!;
    const got = r.reads.find((x) => x.connectionId === answered);
    if (got) {
      reads[part] = got;
      connector ||= got.connector;
      continue;
    }
    const failed = r.failed.find((f) => f.connectionId === answered);
    if (failed) refused[part] = capTableWhy(failed.code);
  }
  // A sign in that ended mid read: nothing more can be read until a person signs in again.
  if (Object.values(refused).includes("signin_again")) return { state: "unread", connector, why: "signin_again" };
  const today = (deps.now?.() ?? new Date()).toISOString().slice(0, 10);
  const totalsDay = [...(reads.totals?.rows ?? [])].reverse().map((r) => dayOf(r.keys.day)).find(Boolean);
  return { state: "read", connector, connectionId: answered, asOf: totalsDay ?? today, figures: capTableFigures(reads), refused };
}
