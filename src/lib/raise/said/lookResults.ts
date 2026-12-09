import { readFieldList } from "@/lib/audience/fieldList";
import { fieldTag } from "@/lib/audience/fieldTags";
import { LOOP_RULES } from "@/lib/loops/registry";
import { wilson } from "@/lib/loops/verdict";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { forTenant, type TenantContext } from "@/lib/tenant";
import { DECK_LOOKS, lookKeyOf, lookOf, offeredLooks, type DeckLook } from "@/lib/raise/docs/looks";
import { readRaiseDoc, type StoreDeps } from "@/lib/raise/docs/store";
import { RAISE_DOC_LIMITS } from "@/lib/raise/docs/types";
import { boardKind, raiseFieldsOf, type ReasonOption } from "@/lib/raise/pipeline/fields";
import type { RaiseKit, StageRole } from "@/lib/raise/pipeline/presets";
import { parseDeckSent } from "./deckSent";
import { isRaiseLookResultsEnabled } from "./flags";
import { LOOK_RESULTS_WORDS as W } from "./words";

/**
 * Which looks land (RAISE_LOOK_RESULTS_ENABLED, S2e PR 2, decisions 3 to 6): per deck look, where
 * the people sent it are now. Counted when asked from each person's Deck sent (written by I sent
 * it) and their Stage and Pass reason on the board, for this brand only; nothing new is stored, and
 * nothing names anyone.
 *
 * - The look is the one the named version was drawn in, read from the deck itself (Deck sent keeps
 *   the look's label for people to read, and a label can change, so it is never used). A fund
 *   copy counts under its own version's look: that is what the fund saw. Copies are never followed
 *   back to the main deck, unlike Three alike.
 * - A value that doesn't parse (typed some other way) is not counted, nor one naming a deck or a
 *   version that is gone (`notCounted`).
 * - Where they are now (decision 3): replied or further, a first meeting or further (a loan or grant
 *   board: a decision, funds in), or passed with its reason. A team's own stage with no preset
 *   counts as sent only.
 * - The claim rule (decision 4): a look is called better only when every look it is compared with
 *   and it were sent at least LOOP_RULES.looks[0] (10) times and its range of the first meeting
 *   rate (Wilson, at the loops' verdictZ) sits wholly above each of theirs. Below that, "too few to
 *   tell"; nothing ever claims a cause.
 *
 * Reads: the People field list, one read per Stage option (at most 500 people each, the same shape
 * and index as Three alike) and each deck named in a Deck sent once (at most the brand's decks).
 */

/** People read per Stage option. */
export const LOOK_READ_CAP = 500;
/** Decks read at most, one per deck a Deck sent names. */
const DECK_READS = RAISE_DOC_LIMITS.decks + 10;
/** Sent at least this many times before a look can be compared. */
export const LOOK_MIN_SENT = LOOP_RULES.looks[0]!;

/** Stage presets at which someone has replied, or further. A loan or grant board: a decision or funds in. */
const REPLIED = new Set(["replied", "first_meeting", "next_meeting", "diligence", "term_sheet", "committed", "money_in", "decision", "funds_in"]);
/** Stage presets at a first meeting, or further. A loan or grant board: funds in. */
const MEETING = new Set(["first_meeting", "next_meeting", "diligence", "term_sheet", "committed", "money_in", "funds_in"]);

const valuePath = (fieldId: string) => ["fields", fieldId].join(".");

export interface LookPerson {
  stagePreset: string | null;
  role: StageRole;
  reasonOptionId: unknown;
  deckSent: unknown;
}

/** The look each kept version of each deck was drawn in, by deck id then version. */
export type VersionLooks = ReadonlyMap<string, ReadonlyMap<number, string>>;

export interface LookReason {
  /** The fixed reason key, or null for the team's own reason. */
  reason: string | null;
  label: string;
  passes: number;
}

export interface LookTally {
  key: string;
  label: string;
  sent: number;
  replied: number;
  meetings: number;
  passed: number;
  /** Why the ones who passed passed, most first. */
  reasons: LookReason[];
}

export type LookCall =
  | { kind: "not_sent" }
  | { kind: "too_few"; need: number }
  | { kind: "alone" }
  | { kind: "same" }
  | { kind: "better" }
  /** Another look did better: its key. */
  | { kind: "behind"; than: string };

export interface LookRow extends LookTally {
  /** Meetings over sent, null before any was sent. */
  rate: number | null;
  /** The rate's range, once sent at least LOOK_MIN_SENT times. */
  range: readonly [number, number] | null;
  call: LookCall;
}

export interface LookResults {
  /** Which board's words the columns take. */
  kind: RaiseKit;
  rows: LookRow[];
  /** Deck sent values counted, and ones naming a deck or version that is gone. */
  counted: number;
  notCounted: number;
  /** A stage held more than LOOK_READ_CAP people, so only the first of each were read. */
  capped: boolean;
  minSent: number;
}

/** Each look's counts from the people sent a deck. Pure. */
export function tallyLooks(
  people: readonly LookPerson[],
  versionLooks: VersionLooks,
  reasons: readonly ReasonOption[],
  looks: readonly DeckLook[] = offeredLooks(),
): { tallies: LookTally[]; counted: number; notCounted: number } {
  const byKey = new Map<string, LookTally & { byReason: Map<string, LookReason> }>();
  const rowFor = (key: string) => {
    let t = byKey.get(key);
    if (!t) {
      t = { key, label: lookOf(key).label, sent: 0, replied: 0, meetings: 0, passed: 0, reasons: [], byReason: new Map() };
      byKey.set(key, t);
    }
    return t;
  };
  for (const l of looks) rowFor(l.key);
  const reasonOf = new Map(reasons.map((o) => [o.optionId, o]));
  let counted = 0;
  let notCounted = 0;
  for (const p of people) {
    const named = parseDeckSent(p.deckSent);
    if (!named) continue;
    const look = versionLooks.get(named.docId)?.get(named.n);
    if (!look) {
      notCounted += 1;
      continue;
    }
    counted += 1;
    const t = rowFor(look);
    t.sent += 1;
    if (p.stagePreset && REPLIED.has(p.stagePreset)) t.replied += 1;
    if (p.stagePreset && MEETING.has(p.stagePreset)) t.meetings += 1;
    if (p.role === "passed") {
      t.passed += 1;
      const o = typeof p.reasonOptionId === "string" ? reasonOf.get(p.reasonOptionId) : undefined;
      if (o) {
        const r = t.byReason.get(o.optionId) ?? { reason: o.key, label: o.label, passes: 0 };
        r.passes += 1;
        t.byReason.set(o.optionId, r);
      }
    }
  }
  const order = new Map(DECK_LOOKS.map((l, i) => [l.key, i]));
  const tallies = [...byKey.values()]
    .sort((a, b) => (order.get(a.key) ?? 99) - (order.get(b.key) ?? 99) || a.key.localeCompare(b.key))
    .map(({ byReason, ...t }) => ({ ...t, reasons: [...byReason.values()].sort((a, b) => b.passes - a.passes || a.label.localeCompare(b.label)) }));
  return { tallies, counted, notCounted };
}

/**
 * Each look's call (decision 4). Only looks sent at least `min` times are compared; one is better
 * only when its range sits wholly above every other such look's, and the others are then behind
 * it. Pure.
 */
export function callLooks(tallies: readonly LookTally[], opts: { min?: number; z?: number } = {}): LookRow[] {
  const min = opts.min ?? LOOK_MIN_SENT;
  const z = opts.z ?? LOOP_RULES.verdictZ;
  const rows: LookRow[] = tallies.map((t) => ({
    ...t,
    rate: t.sent ? t.meetings / t.sent : null,
    range: t.sent >= min ? wilson({ hits: t.meetings, n: t.sent }, z) : null,
    call: t.sent === 0 ? { kind: "not_sent" } : { kind: "too_few", need: Math.max(0, min - t.sent) },
  }));
  const ready = rows.filter((r) => r.range);
  if (ready.length < 2) {
    for (const r of ready) r.call = { kind: "alone" };
    return rows;
  }
  const best = ready.find((r) => ready.every((o) => o === r || r.range![0] > o.range![1])) ?? null;
  for (const r of ready) r.call = !best ? { kind: "same" } : r === best ? { kind: "better" } : { kind: "behind", than: best.key };
  return rows;
}

/** A call in words, for the card and the Look panel. */
export function callWords(call: LookCall): string {
  switch (call.kind) {
    case "not_sent":
      return W.calls.notSent;
    case "too_few":
      return W.calls.tooFew(call.need);
    case "alone":
      return W.calls.alone;
    case "same":
      return W.calls.same;
    case "better":
      return W.calls.better;
    case "behind":
      return W.calls.behind(lookOf(call.than).label);
  }
}

/** A look's line under it in the Look panel. */
export function panelLine(row: LookRow, kind: RaiseKit): string {
  if (!row.sent) return W.panel.notSent;
  const counts = kind === "funding" ? W.panel.funding(row.sent, row.meetings) : W.panel.raising(row.sent, row.meetings);
  return row.call.kind === "too_few" ? `${counts} · ${W.calls.tooFew(row.call.need)}` : `${counts} · ${callWords(row.call)}`;
}

export interface LookResultDeps extends StoreDeps {
  /** The brand's Raise kit grant (tests pass their own). */
  granted?: (ctx: TenantContext) => Promise<boolean>;
}

/** The counts, or null when the board has no Stage or no Deck sent field. No switch or grant check: see lookResultsFor. */
export async function readLookResults(ctx: TenantContext, deps: StoreDeps = {}): Promise<LookResults | null> {
  const db = deps.db;
  const rf = raiseFieldsOf((await readFieldList(ctx, "person", db)).items);
  const deckSent = rf.byPreset["raise.deck_sent"];
  if (!rf.stage || !deckSent) return null;
  const stage = rf.stage;
  const reasonKey = rf.passReason?.field.key ?? null;
  const select = [valuePath(deckSent.key), ...(reasonKey ? [valuePath(reasonKey)] : [])];
  const contacts = forTenant(ctx, db).contacts;
  let capped = false;
  const people: LookPerson[] = [];
  // One read per Stage option, archived ones too (someone may still sit in one): the board's own query and index.
  const reads = await Promise.all(
    stage.options.map(async (o) => {
      const rows = (await contacts.find({ where: [["memberOf", "array-contains", fieldTag(stage.field.key, o.optionId)]], orderBy: [["sortKey", "desc"]], limit: LOOK_READ_CAP, select })) as unknown as Array<{ fields?: Record<string, unknown> }>;
      return { o, rows };
    }),
  );
  for (const { o, rows } of reads) {
    if (rows.length >= LOOK_READ_CAP) capped = true;
    for (const r of rows) people.push({ stagePreset: o.preset, role: o.role, reasonOptionId: reasonKey ? r.fields?.[reasonKey] : undefined, deckSent: r.fields?.[deckSent.key] });
  }
  // Each deck a Deck sent names, read once for the look each of its kept versions was drawn in.
  const docIds = [...new Set(people.map((p) => parseDeckSent(p.deckSent)?.docId).filter((d): d is string => Boolean(d)))].slice(0, DECK_READS);
  const versionLooks = new Map<string, Map<number, string>>();
  for (const id of docIds) {
    const doc = await readRaiseDoc(ctx, id, deps).catch(() => null);
    if (doc) versionLooks.set(id, new Map(doc.versions.map((v) => [v.n, lookKeyOf(v.look)])));
  }
  const { tallies, counted, notCounted } = tallyLooks(people, versionLooks, rf.passReason?.options ?? []);
  return { kind: boardKind(rf.kinds), rows: callLooks(tallies), counted, notCounted, capped, minSent: LOOK_MIN_SENT };
}

/** The counts for a brand with the switch on and the Raise kit; null otherwise, or when they can't be read. */
export async function lookResultsFor(ctx: TenantContext, deps: LookResultDeps = {}): Promise<LookResults | null> {
  if (!isRaiseLookResultsEnabled()) return null;
  const granted = await (deps.granted ?? ((c: TenantContext) => brandCanUse(c, "raise_kit")))(ctx).catch(() => false);
  if (!granted) return null;
  return readLookResults(ctx, deps).catch((err) => {
    console.warn(`[raise] look results for ${ctx.tenantId} failed:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return null;
  });
}

/** The counts for Vizzy: numbers and fixed words only, never who. */
export function looksForVizzy(r: LookResults) {
  return {
    board: r.kind,
    minSent: r.minSent,
    counted: r.counted,
    notCounted: r.notCounted,
    capped: r.capped,
    looks: r.rows.map((row) => ({
      look: row.key,
      sent: row.sent,
      repliedOrFurther: row.replied,
      [r.kind === "funding" ? "fundsIn" : "firstMeetingOrFurther"]: row.meetings,
      passed: row.passed,
      passReasons: row.reasons.filter((x) => x.reason).map((x) => ({ reason: x.reason, passes: x.passes })),
      ownReasonPasses: row.reasons.filter((x) => !x.reason).reduce((n, x) => n + x.passes, 0),
      call: row.call.kind,
      ...(row.call.kind === "too_few" ? { needMore: row.call.need } : {}),
      ...(row.call.kind === "behind" ? { behind: row.call.than } : {}),
    })),
    note: W.vizzyNote,
  };
}
