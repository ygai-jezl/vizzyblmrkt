import type { ConnectorActor } from "@/lib/connectors/grants";
import type { CapValue } from "@/lib/raise/capFigures";
import type { TenantContext } from "@/lib/tenant";
import { isApplicationsCapTableEnabled } from "./flags";
import type { CapHold } from "@/lib/raise/applications/types";
import { capShownHolds, capShownSpansIn, capSpansIn, couldHoldCapFigure } from "./match";
import { readCapTable, type CapTable, type CapTableDeps } from "./read";
import { CAP_TABLE_COPY, capTableOffered, capTableStateWords, capUnpickedWords } from "./words";

/**
 * The cap table in application drafts (isApplicationsCapTableEnabled): its figures, offered once
 * for the whole application. Whoever writes an answer chooses where a figure goes; Vizzy is told to
 * use one only where a question asks about rounds, money raised or valuation. Read live, never kept.
 *
 * - A figure in an answer that is one of the cap table's (match.ts: the shared matcher, or the
 *   figure exactly as the list printed it) is never flagged as made up, on any question. When the
 *   cap table couldn't be read whole, the check stays strict, and the flag says it couldn't be
 *   checked just now.
 * - One rule for the hold: a new or changed answer that holds one of its figures is held out of
 *   brand search; and when the brand has a cap table connection that this save couldn't read whole,
 *   for any reason, so is one with a figure that could be one. Only a brand with no cap table
 *   connection is never held. Decided when it is saved and kept on the answer as flags, never the
 *   figure (capHoldOf).
 * - The page never waits for it: it opens with the answers checked without the cap table, and asks
 *   for the figures after it shows, as the Room tab does.
 * - A save waits for it at most CAP_TABLE_SAVE_WAIT_MS, so it always finishes well inside the
 *   hosting timeout and its version is saved.
 */

/** How long a save waits for the cap table before it checks the answers without it. */
export const CAP_TABLE_SAVE_WAIT_MS = 8_000;

/** A figure the list printed, as an answer may copy it, and whether a copy of it holds the answer. */
export interface CapShown {
  text: string;
  holds: boolean;
}

/**
 * What an application is offered: read, the cap table's figures, the values they match and each as
 * printed, with `whole` false and a line when some of it couldn't be read; unread, the brand has a
 * cap table connection that couldn't be read, with the line that says why and whether asking again
 * may help (`again`); null, nothing to offer: the switch off, or no cap table connection.
 */
export type CapOffer =
  | { state: "read"; connector: string; figures: string[]; values: CapValue[]; shown: CapShown[]; whole: boolean; line?: string }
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
  if (t.state === "read") {
    const offered = capTableOffered(t);
    return {
      state: "read",
      connector: t.connector,
      figures: offered.map((o) => o.line),
      values: t.values,
      shown: offered.map((o) => ({ text: o.shown, holds: capShownHolds(o) })),
      whole: t.whole,
      ...(t.whole ? {} : { line: CAP_TABLE_COPY.partial(t.connector) }),
    };
  }
  // Nothing to offer: the switch is off, or the brand has no cap table connection.
  if (t.state === "off" || t.state === "none") return null;
  // A connection whose company isn't chosen yet can't be read: it says so, and saves hold as unread.
  if (t.state === "unpicked") return { state: "unread", connector: t.connector, line: capUnpickedWords(t.connector, t.noun), again: false };
  const said = capTableStateWords(t);
  return said ? { state: "unread", connector: t.state === "unread" ? t.connector : "", line: said.line, again: said.again } : null;
}

/** Whether some words hold one of the offer's figures: by the shared matcher, or copied from the list where a copy holds. */
const matchedIn = (cap: Extract<CapOffer, { state: "read" }>, answer: string) =>
  capSpansIn(answer, cap.values).length > 0 || capShownSpansIn(answer, cap.shown.filter((s) => s.holds).map((s) => s.text)).length > 0;

/**
 * The save's hold, from its offer (one rule): an answer that holds one of the cap table's figures
 * is held; when the brand has a cap table connection this save couldn't read whole, an answer with
 * a figure that could be one (two significant digits, money with a currency, or a count of 10,000
 * or more) is held too, marked `unchecked` so a later save that reads it whole decides it again.
 * With no cap table connection, nothing is held. Pure.
 */
export function capHoldOf(cap: CapOffer): CapHold {
  if (!cap) return { whole: false, decide: () => ({ held: false, unchecked: false }) };
  if (cap.state === "read") {
    return {
      whole: cap.whole,
      decide: (answer) => {
        if (matchedIn(cap, answer)) return { held: true, unchecked: false };
        const could = !cap.whole && couldHoldCapFigure(answer);
        return { held: could, unchecked: could };
      },
    };
  }
  return {
    whole: false,
    decide: (answer) => {
      const could = couldHoldCapFigure(answer);
      return { held: could, unchecked: could };
    },
  };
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
