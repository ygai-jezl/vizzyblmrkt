import { readFieldList } from "@/lib/audience/fieldList";
import { fieldTag } from "@/lib/audience/fieldTags";
import { LOOP_RULES } from "@/lib/loops/registry";
import { wilson } from "@/lib/loops/verdict";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { forTenant, type TenantContext } from "@/lib/tenant";
import { DECK_LOOKS, lookKeyOf, lookOf, offeredLooks, type DeckLook } from "@/lib/raise/docs/looks";
import { listDeckLinks, readRaiseDoc, type StoreDeps } from "@/lib/raise/docs/store";
import { RAISE_DOC_ID, type RaiseDoc } from "@/lib/raise/docs/types";
import { boardKind, raiseFieldsOf, type RaiseFields, type ReasonOption, type StageOption } from "@/lib/raise/pipeline/fields";
import type { RaiseKit, StageRole } from "@/lib/raise/pipeline/presets";
import { parseDeckSent } from "./deckSent";
import { isRaiseLookResultsEnabled } from "./flags";
import { LOOK_RESULTS_WORDS as W } from "./words";

/**
 * Which looks land (RAISE_LOOK_RESULTS_ENABLED, S2e PR 2, decisions 3 to 6): per deck look, where
 * the people sent it are now. Counted when asked from the board, for this brand only; nothing new
 * is kept except each person's first send, and nothing names anyone.
 *
 * - Each person counts under the deck version their FIRST I sent it named (`raiseFirstSent` on the
 *   person, written once by I sent it while this is on, never a field on the list): the send that
 *   opened the door. Deck sent itself stays the latest send, which Three alike reads. Someone sent
 *   before first sends were kept counts under their Deck sent now, and the card says how many
 *   (`beforeFirstSent`).
 * - The look is the one that version was drawn in, read from the deck itself (Deck sent keeps the
 *   look's label for people to read, and a label can change, so it is never used). A fund copy
 *   counts under its own version's look: that is what the fund saw.
 * - Not counted, each said on the card: a Deck sent typed some other way (`handTyped`), one naming a
 *   deck or version that is gone (`gone`), and one whose deck couldn't be read just now
 *   (`unreadable`).
 * - Where they are now (decision 3): replied or further, a first meeting or further (a loan or grant
 *   board: a decision, funds in), or passed with its reason. A team's own stage with no preset
 *   counts as sent only.
 * - The calls (decision 4): looks sent at least LOOP_RULES.looks[0] (10) times are compared by the
 *   first meeting rate's range (Wilson, at the loops' verdictZ). One is better when its range sits
 *   wholly above every other's; one is behind when its range sits wholly below another's; the rest
 *   are the same while ranges overlap. Nothing ever claims a cause.
 *
 * Reads: the People field list, one read per Stage option (at most LOOK_READ_CAP people each, the
 * board's own query and index), the brand's deck list (a projection) and each deck still there that
 * a send names, at once. The board read for Vizzy passes its own rows instead (peopleFromRows), so
 * it reads people once.
 */

/** People read per Stage option. */
export const LOOK_READ_CAP = 500;
/** Sent at least this many times before a look can be compared. */
export const LOOK_MIN_SENT = LOOP_RULES.looks[0]!;
/** The person's first send, kept by I sent it (an internal value, never a field on the list). */
export const FIRST_SENT_PATH = "raiseFirstSent";

/** Stage presets at which someone has replied, or further. A loan or grant board: a decision or funds in. */
const REPLIED = new Set(["replied", "first_meeting", "next_meeting", "diligence", "term_sheet", "committed", "money_in", "decision", "funds_in"]);
/** Stage presets at a first meeting, or further. A loan or grant board: funds in. */
const MEETING = new Set(["first_meeting", "next_meeting", "diligence", "term_sheet", "committed", "money_in", "funds_in"]);

const valuePath = (fieldId: string) => ["fields", fieldId].join(".");

export interface LookPerson {
  stagePreset: string | null;
  role: StageRole;
  reasonOptionId: unknown;
  /** Deck sent now: the latest send. */
  deckSent: unknown;
  /** The first send, when it was kept. */
  firstSent?: unknown;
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
  /** Another look's range sits wholly above this one's: that look's key. */
  | { kind: "behind"; than: string };

export interface LookRow extends LookTally {
  /** Meetings over sent, null before any was sent. */
  rate: number | null;
  /** The rate's range, once sent at least LOOK_MIN_SENT times. */
  range: readonly [number, number] | null;
  call: LookCall;
}

export interface NotCounted {
  /** Deck sent typed some other way. */
  handTyped: number;
  /** Naming a deck or version that is gone. */
  gone: number;
  /** Naming a deck that couldn't be read just now. */
  unreadable: number;
}

export interface LookResults extends NotCounted {
  /** False when the board has no Deck sent field yet (Set up for raising adds it): nothing to count. */
  setUp: boolean;
  /** Which board's words the columns take. */
  kind: RaiseKit;
  rows: LookRow[];
  /** Sends counted. */
  counted: number;
  /** Of those, sent before first sends were kept: counted under their Deck sent now. */
  beforeFirstSent: number;
  /** A stage held more people than one read, so only the first of each were counted. */
  capped: boolean;
  minSent: number;
}

/** A person's kept first send, or null. Pure. */
export function firstSentOf(v: unknown): { docId: string; n: number } | null {
  if (!v || typeof v !== "object") return null;
  const { docId, n } = v as { docId?: unknown; n?: unknown };
  return typeof docId === "string" && RAISE_DOC_ID.test(docId) && typeof n === "number" && Number.isInteger(n) && n >= 1 ? { docId, n } : null;
}

/** The send a person counts under: their first when it was kept, else their Deck sent now. Pure. */
export function sendOf(p: Pick<LookPerson, "deckSent" | "firstSent">): { docId: string; n: number; kept: boolean } | null {
  const first = firstSentOf(p.firstSent);
  if (first) return { ...first, kept: true };
  const now = parseDeckSent(p.deckSent);
  return now ? { docId: now.docId, n: now.n, kept: false } : null;
}

const isSet = (v: unknown) => (typeof v === "string" ? v.trim().length > 0 : v !== undefined && v !== null);

/** Each look's counts from the people sent a deck. Pure. */
export function tallyLooks(
  people: readonly LookPerson[],
  versionLooks: VersionLooks,
  reasons: readonly ReasonOption[],
  looks: readonly DeckLook[] = offeredLooks(),
  unreadable: ReadonlySet<string> = new Set(),
): { tallies: LookTally[]; counted: number; beforeFirstSent: number } & NotCounted {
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
  const out = { counted: 0, beforeFirstSent: 0, handTyped: 0, gone: 0, unreadable: 0 };
  for (const p of people) {
    const send = sendOf(p);
    if (!send) {
      if (isSet(p.deckSent)) out.handTyped += 1;
      continue;
    }
    const look = versionLooks.get(send.docId)?.get(send.n);
    if (!look) {
      if (unreadable.has(send.docId)) out.unreadable += 1;
      else out.gone += 1;
      continue;
    }
    out.counted += 1;
    if (!send.kept) out.beforeFirstSent += 1;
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
  return { tallies, ...out };
}

/**
 * Each look's call (decision 4). Only looks sent at least `min` times are compared. Better: its range
 * sits wholly above every other compared look's. Behind: its range sits wholly below another's (the
 * highest such look). Same: neither, as their ranges overlap. Pure.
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
  for (const r of ready) {
    const others = ready.filter((o) => o !== r);
    if (others.every((o) => r.range![0] > o.range![1])) {
      r.call = { kind: "better" };
      continue;
    }
    const above = others.filter((o) => o.range![0] > r.range![1]).sort((a, b) => b.rate! - a.rate!);
    r.call = above.length ? { kind: "behind", than: above[0]!.key } : { kind: "same" };
  }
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
  return `${counts} · ${callWords(row.call)}`;
}

export interface LookResultDeps extends StoreDeps {
  /** The brand's Raise kit grant (tests pass their own). */
  granted?: (ctx: TenantContext) => Promise<boolean>;
  /** Read one deck (tests pass their own). */
  readDeck?: (ctx: TenantContext, id: string) => Promise<RaiseDoc | null>;
}

/** The paths a read of people needs for the counts, besides the Stage tag it filters on. */
export function lookPaths(rf: RaiseFields): string[] {
  const deckSent = rf.byPreset["raise.deck_sent"];
  const reason = rf.passReason?.field.key;
  return [...(deckSent ? [valuePath(deckSent.key)] : []), ...(reason ? [valuePath(reason)] : []), FIRST_SENT_PATH];
}

/** The people of one Stage option's read, as the counts read them. */
export function peopleFromRows(o: Pick<StageOption, "preset" | "role">, rows: ReadonlyArray<Record<string, unknown>>, rf: RaiseFields): LookPerson[] {
  const deckSent = rf.byPreset["raise.deck_sent"]?.key;
  const reason = rf.passReason?.field.key;
  return rows.map((r) => {
    const fields = (r.fields ?? {}) as Record<string, unknown>;
    return { stagePreset: o.preset, role: o.role, reasonOptionId: reason ? fields[reason] : undefined, deckSent: deckSent ? fields[deckSent] : undefined, firstSent: r[FIRST_SENT_PATH] };
  });
}

const notSetUp = (kind: RaiseKit): LookResults => ({ setUp: false, kind, rows: [], counted: 0, beforeFirstSent: 0, handTyped: 0, gone: 0, unreadable: 0, capped: false, minSent: LOOK_MIN_SENT });

/** The counts from people already read: reads the brand's deck list and each deck still there that a send names, at once. */
export async function resultsFromPeople(ctx: TenantContext, rf: RaiseFields, people: readonly LookPerson[], capped: boolean, deps: LookResultDeps = {}): Promise<LookResults> {
  const kind = boardKind(rf.kinds);
  if (!rf.byPreset["raise.deck_sent"]) return notSetUp(kind);
  const named = new Set(people.map((p) => sendOf(p)?.docId).filter((d): d is string => Boolean(d)));
  const live = named.size ? await listDeckLinks(ctx, deps) : new Map<string, unknown>();
  const ids = [...named].filter((id) => live.has(id));
  const read = deps.readDeck ?? ((c: TenantContext, id: string) => readRaiseDoc(c, id, deps));
  const unreadable = new Set<string>();
  const docs = await Promise.all(
    ids.map((id) =>
      read(ctx, id).catch(() => {
        unreadable.add(id);
        return null;
      }),
    ),
  );
  const versionLooks = new Map<string, Map<number, string>>();
  for (const doc of docs) if (doc) versionLooks.set(doc.id, new Map(doc.versions.map((v) => [v.n, lookKeyOf(v.look)])));
  const { tallies, ...counts } = tallyLooks(people, versionLooks, rf.passReason?.options ?? [], offeredLooks(), unreadable);
  return { setUp: true, kind, rows: callLooks(tallies), ...counts, capped, minSent: LOOK_MIN_SENT };
}

/** The counts, read here. Null when the brand has no board; `setUp: false` when it has no Deck sent. No switch or grant check: see lookResultsFor. */
export async function readLookResults(ctx: TenantContext, deps: LookResultDeps = {}, opts: { cap?: number } = {}): Promise<LookResults | null> {
  const cap = opts.cap ?? LOOK_READ_CAP;
  const rf = raiseFieldsOf((await readFieldList(ctx, "person", deps.db)).items);
  if (!rf.stage) return null;
  if (!rf.byPreset["raise.deck_sent"]) return notSetUp(boardKind(rf.kinds));
  const stage = rf.stage;
  const contacts = forTenant(ctx, deps.db).contacts;
  const select = lookPaths(rf);
  // One read per Stage option, archived ones too (someone may still sit in one): the board's own query and index. One past the cap says it was capped.
  const reads = await Promise.all(
    stage.options.map(async (o) => ({ o, rows: (await contacts.find({ where: [["memberOf", "array-contains", fieldTag(stage.field.key, o.optionId)]], orderBy: [["sortKey", "desc"]], limit: cap + 1, select })) as unknown as Array<Record<string, unknown>> })),
  );
  const capped = reads.some((r) => r.rows.length > cap);
  const people = reads.flatMap(({ o, rows }) => peopleFromRows(o, rows.slice(0, cap), rf));
  return resultsFromPeople(ctx, rf, people, capped, deps);
}

/** Whether this brand gets the counts: the switch and the Raise kit. */
export async function lookResultsOn(ctx: TenantContext, deps: Pick<LookResultDeps, "granted"> = {}): Promise<boolean> {
  if (!isRaiseLookResultsEnabled()) return false;
  return (deps.granted ?? ((c: TenantContext) => brandCanUse(c, "raise_kit")))(ctx).catch(() => false);
}

/** The counts for a brand with the switch on and the Raise kit; null otherwise, or when they can't be read. */
export async function lookResultsFor(ctx: TenantContext, deps: LookResultDeps = {}): Promise<LookResults | null> {
  if (!(await lookResultsOn(ctx, deps))) return null;
  return readLookResults(ctx, deps).catch((err) => {
    console.warn(`[raise] look results for ${ctx.tenantId} failed:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return null;
  });
}

/** The counts for Vizzy: numbers and fixed words only, never who. Null when the board has no Deck sent yet. */
export function looksForVizzy(r: LookResults) {
  if (!r.setUp) return null;
  return {
    board: r.kind,
    minSent: r.minSent,
    counted: r.counted,
    notCounted: { handTyped: r.handTyped, gone: r.gone, unreadable: r.unreadable },
    beforeFirstSent: r.beforeFirstSent,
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
