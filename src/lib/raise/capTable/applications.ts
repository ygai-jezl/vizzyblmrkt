import type { ConnectorActor } from "@/lib/connectors/grants";
import type { CapValue } from "@/lib/raise/capFigures";
import type { TenantContext } from "@/lib/tenant";
import { isApplicationsCapTableEnabled } from "./flags";
import { capSpansIn, couldHoldCapFigure } from "./match";
import { readCapTable, type CapTable, type CapTableDeps } from "./read";
import { CAP_TABLE_COPY, capTableFigureLines, capTableStateWords } from "./words";

/**
 * The cap table in application drafts (isApplicationsCapTableEnabled): its figures, offered once
 * for the whole application. Whoever writes an answer chooses where a figure goes; Vizzy is told to
 * use one only where a question asks about rounds, money raised or valuation. Read live, never kept.
 *
 * - A figure in an answer that is exactly one of the cap table's (match.ts, the shared matcher) is
 *   never flagged as made up, on any question. When the cap table couldn't be read, the check stays
 *   strict, and the flag says it couldn't be checked just now.
 * - A new or changed answer that holds one of its figures is held out of brand search (capHoldOf),
 *   decided when it is saved and kept on the answer as a flag, never the figure.
 * - The page never waits for it: it opens with the answers checked without the cap table, and asks
 *   for the figures after it shows, as the Room tab does.
 * - A save waits for it at most CAP_TABLE_SAVE_WAIT_MS, so it always finishes well inside the
 *   hosting timeout and its version is saved.
 */

/** How long a save waits for the cap table before it checks the answers without it. */
export const CAP_TABLE_SAVE_WAIT_MS = 8_000;

/**
 * What an application is offered: the cap table's figures and the values they match, read; unread,
 * the brand has a cap table that couldn't be read, with the line that says why and whether asking
 * again may help (`again`); null, nothing to offer (the switch off, no cap table, or its company not
 * chosen yet).
 */
export type CapOffer =
  | { state: "read"; connector: string; figures: string[]; values: CapValue[] }
  | { state: "unread"; connector: string; line: string; again: boolean }
  | null;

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

/** A cap table read as an offer to an application. Pure. */
export function capOfferOf(t: CapTable): CapOffer {
  if (t.state === "read") return { state: "read", connector: t.connector, figures: capTableFigureLines(t), values: t.values };
  // No cap table, or one whose company isn't chosen yet: no figure of it can be in an answer.
  if (t.state === "off" || t.state === "none" || t.state === "unpicked") return null;
  const said = capTableStateWords(t);
  return said ? { state: "unread", connector: t.state === "unread" ? t.connector : "", line: said.line, again: said.again } : null;
}

/**
 * Whether a new or changed answer is held out of brand search, from the save's offer: it holds one
 * of the cap table's figures; or the brand has a cap table that couldn't be read to tell, and the
 * answer holds a figure that could be one (D1's test: two significant digits, money with a currency
 * or a count of 10,000 or more), so it is held until a save that can tell. Without a cap table, never. Pure.
 */
export function capHoldOf(cap: CapOffer): (answer: string) => boolean {
  if (cap?.state === "read") return (answer) => capSpansIn(answer, cap.values).length > 0;
  if (cap?.state === "unread") return couldHoldCapFigure;
  return () => false;
}

/** Waited too long: the cap table wasn't checked, and asking again may find it read. */
const LATE: CapOffer = { state: "unread", connector: "", line: CAP_TABLE_COPY.late, again: true };

/** What an application is offered, read as `actor`, waiting at most `waitMs` when given (a save). */
export async function applicationCapOffer(ctx: TenantContext, actor: ConnectorActor, deps: CapOfferDeps = {}, waitMs?: number): Promise<CapOffer> {
  if (!isApplicationsCapTableEnabled()) return null;
  const read = (deps.capTable ? deps.capTable(ctx, actor) : readCapTable(ctx, actor, { db: deps.db, now: deps.now, ...deps.capTableDeps }).then(capOfferOf)).catch((): CapOffer => LATE);
  if (waitMs === undefined) return read;
  const wait = deps.capTableWaitMs ?? waitMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<CapOffer>((resolve) => {
    timer = setTimeout(() => resolve(LATE), wait);
  });
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}
