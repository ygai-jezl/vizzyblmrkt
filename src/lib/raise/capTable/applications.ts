import type { ConnectorActor } from "@/lib/connectors/grants";
import type { CapValue } from "@/lib/raise/capFigures";
import type { TenantContext } from "@/lib/tenant";
import { isApplicationsCapTableEnabled } from "./flags";
import type { CapCheck } from "@/lib/raise/applications/checks";
import type { CapHold } from "@/lib/raise/applications/types";
import { capCountForms, capHoldsIn, capSafeCountIn, couldHoldCapFigure } from "./match";
import { CAP_TABLE_WHY_FIRST, capTableConnected, readCapTable, type CapTable, type CapTableDeps, type CapTableWhy } from "./read";
import { CAP_TABLE_COPY, capTableOffered, capTableStateWords, capUnpickedWords, capWhyWords } from "./words";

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
 *   brand search, by the hold's own lenient match (capHoldsIn: the number at the precision shown,
 *   with any currency or none, and counts at any size); and when the brand has a cap table
 *   connection that this save couldn't read whole, for any reason, so is one with a figure that
 *   could be one (couldHoldCapFigure). Only a brand with no cap table connection is never held.
 *   Decided when it is saved and kept on the answer as a flag, never the figure (capHoldOf). A
 *   hold is never lifted by itself: only a change to the answer's words decides it again (on a save
 *   that reads the cap table whole, by the new words alone), and a later save that reads a figure in
 *   an unchanged answer can add one.
 * - The page never waits for it: it opens with the answers checked without the cap table, and asks
 *   for the figures after it shows, as the Room tab does.
 * - A save waits for it at most CAP_TABLE_SAVE_WAIT_MS, so it always finishes well inside the
 *   hosting timeout and its version is saved.
 */

/** How long a save waits for the cap table before it checks the answers without it. */
export const CAP_TABLE_SAVE_WAIT_MS = 8_000;

/**
 * What an application is offered: read, the cap table's figures, the values they match, each figure
 * as printed, and every number the hold matches (`holds`), with `whole` false and a line when some of
 * it couldn't be read; unread, the brand has a cap table connection that couldn't be read, with the
 * line that says why and whether asking again may help (`again`); null, nothing to offer: the switch
 * off, or no cap table connection.
 */
export type CapOffer =
  | { state: "read"; connector: string; figures: string[]; values: CapValue[]; shown: string[]; holds: number[]; counts?: number[]; whole: boolean; line?: string; lasting?: true; safesUnread?: true }
  | { state: "unread"; connector: string; line: string; again: boolean; lasting?: true }
  | null;

export interface CapOfferDeps {
  db?: CapTableDeps["db"];
  now?: () => Date;
  /** The offer (tests pass their own). */
  capTable?: (ctx: TenantContext, actor: ConnectorActor) => Promise<CapOffer>;
  /** The cap table read's own settings (tests pass a fake read). */
  capTableDeps?: CapTableDeps;
  /** Whether the brand has a cap table connection (tests pass their own). */
  capConnected?: (ctx: TenantContext) => Promise<boolean>;
  /** How long a save waits, in place of CAP_TABLE_SAVE_WAIT_MS (tests pass a shorter one). */
  capTableWaitMs?: number;
}

/** Reasons a list gave nothing that pass by themselves: the tool slowing YouGrow down, a limit, or a failure that may not happen again. */
const PASSING: ReadonlySet<CapTableWhy> = new Set(["slowed", "busy", "failed"]);

/**
 * Why a read isn't whole, in words: a reason that lasts until someone acts on it, in its own words
 * (a role that can't see a list, a pause), first; then money the tool gave with no currency; then a
 * round with its cash in more than one entry; then figures in a form the connector can't read; then
 * more rows than one read takes; else some of it couldn't be read just now.
 */
function partialLine(t: Extract<CapTable, { state: "read" }>): { line: string; lasting: boolean } {
  const whys = Object.values(t.refused);
  const lasting = CAP_TABLE_WHY_FIRST.find((w) => !PASSING.has(w) && whys.includes(w));
  if (lasting) return { line: CAP_TABLE_COPY.partialUntil(t.connector, capWhyWords(lasting, t.connector)), lasting: true };
  if (t.unpriced) return { line: CAP_TABLE_COPY.unpriced(t.connector), lasting: true };
  if (t.split) return { line: CAP_TABLE_COPY.split(t.connector), lasting: true };
  const missing = Object.values(t.missing ?? {});
  if (missing.includes("shape")) return { line: CAP_TABLE_COPY.shape(t.connector), lasting: true };
  if (missing.includes("cut")) return { line: CAP_TABLE_COPY.cut(t.connector), lasting: true };
  return { line: CAP_TABLE_COPY.partial(t.connector), lasting: false };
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
      shown: offered.map((o) => o.shown),
      holds: [...new Set([...t.numbers, ...offered.map((o) => o.value)])],
      ...(t.counts?.length ? { counts: t.counts } : {}),
      whole: t.whole,
      ...(t.safesUnread ? { safesUnread: true as const } : {}),
      ...(t.whole ? {} : partOf(partialLine(t))),
    };
  }
  // Nothing to offer: the switch is off, or the brand has no cap table connection.
  if (t.state === "off" || t.state === "none") return null;
  // A connection whose company isn't chosen yet can't be read: it says so, and saves hold as unread.
  if (t.state === "unpicked") return { state: "unread", connector: t.connector, line: capUnpickedWords(t.connector, t.noun), again: false, lasting: true };
  const said = capTableStateWords(t);
  const lasting = t.state === "unread" && !PASSING.has(t.why);
  return said ? { state: "unread", connector: t.state === "unread" ? t.connector : "", line: said.line, again: said.again, ...(lasting ? { lasting } : {}) } : null;
}

/** A read in part's line, and whether its cause lasts until someone acts on it. */
const partOf = (p: { line: string; lasting: boolean }): { line: string; lasting?: true } => (p.lasting ? { line: p.line, lasting: true } : { line: p.line });

/**
 * The line that says why the cap table couldn't be read whole and what to do, when the cause lasts
 * until someone acts on it: Vizzy says it with the notice. Null when it passes by itself. Pure.
 */
export function capLastingLine(cap: CapOffer): string | null {
  if (!cap || (cap.state === "read" && cap.whole) || !cap.lasting) return null;
  return cap.line ?? null;
}

/**
 * What an application's offer adds to each answer's figure check: the cap table's values, its
 * figures as the list printed them and each count read at face value, at any size (such as one share
 * class's 7,450 shares), and, when it couldn't be read whole, the tool that couldn't be.
 */
export const capCheckOf = (cap: CapOffer): CapCheck =>
  cap?.state === "read"
    ? { values: cap.values, shown: [...cap.shown, ...capCountForms(cap.counts ?? [])], unchecked: cap.whole ? null : cap.connector }
    : cap?.state === "unread"
      ? { values: [], shown: [], unchecked: cap.connector }
      : null;

/** Whether some words hold one of the offer's figures, by the hold's lenient match. */
/** A figure of the cap table in some words, and while its count of SAFEs couldn't be read, any number of two or more digits before a SAFE word. */
const matchedIn = (cap: Extract<CapOffer, { state: "read" }>, answer: string) => capHoldsIn(answer, cap.holds) || (cap.safesUnread === true && capSafeCountIn(answer));

/**
 * The save's hold, from its offer (one rule): a new or changed answer that holds one of the cap
 * table's figures is held; when the brand has a cap table connection this save couldn't read whole,
 * one with a figure that could be one (two significant digits at any size, other than a percentage,
 * a multiple or a year) is held too. An unchanged answer is held when it holds a figure this save
 * read (`matches`), and a hold is lifted only by a change to the answer's words (capFlagsOf): on a
 * save that read the cap table whole (`whole`), the new words decide alone. With no cap table
 * connection, nothing new is held, and a held answer whose words change stays held while it holds a
 * figure that could be one (`keeps`), as it does with the switch off or a read in part. Pure.
 */
export function capHoldOf(cap: CapOffer): CapHold {
  // Each text weighed once, so deciding an answer and asking whether it matches never read it twice.
  const keeps = once(couldHoldCapFigure);
  if (!cap) return { decide: () => false, matches: () => false, whole: false, keeps, idle: true };
  if (cap.state === "read") {
    const matches = once((answer: string) => matchedIn(cap, answer));
    return { decide: (answer) => matches(answer) || (!cap.whole && keeps(answer)), matches, whole: cap.whole, keeps };
  }
  return { decide: keeps, matches: () => false, whole: false, keeps };
}

/** A function of some words that weighs each text once, then looks it up. */
function once<T>(f: (s: string) => T): (s: string) => T {
  const seen = new Map<string, T>();
  return (s) => {
    if (!seen.has(s)) seen.set(s, f(s));
    return seen.get(s) as T;
  };
}

/**
 * What a save tells the person when it couldn't read the cap table whole, for any reason (unread,
 * late, read in part): some of its numbers weren't checked, and an answer or a name with one
 * stays out of brand search. `name` for a new application's name. Null when it read the cap table
 * whole, or the brand has none, so nothing went unchecked. Pure.
 */
export function capSaveNotice(cap: CapOffer, what: "answers" | "name" = "answers"): string | null {
  if (!cap || (cap.state === "read" && cap.whole)) return null;
  if (cap.lasting) return what === "name" ? CAP_TABLE_COPY.nameLastingNotice(cap.connector) : CAP_TABLE_COPY.saveLastingNotice(cap.connector);
  return what === "name" ? CAP_TABLE_COPY.nameNotice(cap.connector) : CAP_TABLE_COPY.saveNotice(cap.connector);
}

/**
 * What Vizzy's read of an application tells the person when the cap table wasn't read whole (any
 * reason), or wasn't read at all for a member's read (`member`), so the answers' numbers went
 * unchecked: null when it was read whole, or the brand has none. Pure.
 */
export function capReadNotice(cap: CapOffer | "member"): string | null {
  if (cap === "member") return CAP_TABLE_COPY.memberReadNotice;
  if (!cap || (cap.state === "read" && cap.whole)) return null;
  return cap.lasting ? CAP_TABLE_COPY.readLastingNotice(cap.connector) : CAP_TABLE_COPY.readNotice(cap.connector);
}

/**
 * Whether the brand has a cap table connection, for a read that checks nothing against it (a member's
 * through Vizzy): looked up without reading the tool or spending a read. With the switch off, none.
 */
export async function applicationHasCapTable(ctx: TenantContext, deps: CapOfferDeps = {}): Promise<boolean> {
  if (!isApplicationsCapTableEnabled()) return false;
  return deps.capConnected ? deps.capConnected(ctx) : capTableConnected(ctx, { db: deps.db, ...deps.capTableDeps });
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
