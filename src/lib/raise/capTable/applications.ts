import type { ConnectorActor } from "@/lib/connectors/grants";
import type { TenantContext } from "@/lib/tenant";
import { asksAboutMoney } from "./asks";
import { isApplicationsCapTableEnabled } from "./flags";
import { readCapTable, type CapTable, type CapTableDeps } from "./read";
import { capTableFigureLines } from "./words";

/**
 * The cap table in application drafts (isApplicationsCapTableEnabled): what an application's money
 * questions are offered. Read live only when a question asks about rounds, money raised or valuation
 * (asksAboutMoney), and never kept by the read.
 *
 * - The page never waits for it: it opens with the answers checked without the cap table, and asks
 *   for the figures after it shows, as the Room tab does.
 * - A save waits a short while only (CAP_TABLE_SAVE_WAIT_MS), so it always finishes well inside the
 *   hosting timeout and its version is saved. When the tool is busy, or doesn't answer in time, the
 *   answers' figures in sentences about the cap table or money raised aren't flagged as made up
 *   (`later`), and the page asks again.
 */

/** How long a save waits for the cap table before it checks the answers without it. */
export const CAP_TABLE_SAVE_WAIT_MS = 3_000;

/**
 * What the money questions are offered: the cap table's figures, read; `later`, the tool was busy or
 * slow, so figures that may be the cap table's aren't flagged; null, nothing to offer (no money
 * question, the switch off, no cap table, or one that needs a person to fix it).
 */
export type CapOffer = { state: "read"; figures: string[] } | { state: "later" } | null;

export interface CapOfferDeps {
  db?: CapTableDeps["db"];
  now?: () => Date;
  /** The offer (tests pass their own). */
  capTable?: (ctx: TenantContext, actor: ConnectorActor) => Promise<CapOffer>;
  /** The cap table read's own settings (tests pass a fake read). */
  capTableDeps?: CapTableDeps;
  /** How long a save waits, in place of CAP_TABLE_SAVE_WAIT_MS (tests pass a shorter one). */
  capTableWaitMs?: number;
}

/** A cap table read as an offer to the money questions. Pure. */
export function capOfferOf(t: CapTable): CapOffer {
  if (t.state === "read") return { state: "read", figures: capTableFigureLines(t) };
  if (t.state === "busy" || (t.state === "unread" && (t.why === "busy" || t.why === "failed"))) return { state: "later" };
  return null;
}

/** What an application's money questions are offered, read as `actor`, waiting at most `waitMs` when given (a save). */
export async function applicationCapOffer(ctx: TenantContext, actor: ConnectorActor, questions: readonly { q: string }[], deps: CapOfferDeps = {}, waitMs?: number): Promise<CapOffer> {
  if (!isApplicationsCapTableEnabled() || !questions.some((q) => asksAboutMoney(q.q))) return null;
  const read = (deps.capTable ? deps.capTable(ctx, actor) : readCapTable(ctx, actor, { db: deps.db, now: deps.now, ...deps.capTableDeps }).then(capOfferOf)).catch((): CapOffer => ({ state: "later" }));
  if (waitMs === undefined) return read;
  const wait = deps.capTableWaitMs ?? waitMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<CapOffer>((resolve) => {
    timer = setTimeout(() => resolve({ state: "later" }), wait);
  });
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}
