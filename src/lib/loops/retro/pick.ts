import { createHash } from "node:crypto";
import { deterministicAgentActionId } from "@/lib/crm/identifiers";
import { agentDedupeKey, DECLINE_WHY, type AgentAction, type AgentActionId, type DeclineWhy } from "@/lib/types/agentAction";
import { NOT_NOW_DAYS } from "@/lib/work/suggestion";
import { LOOP_RULES } from "../registry";
import {
  isCardSignal,
  RETRO_CARD_ORDER,
  RETRO_CARD_SIGNALS,
  RETRO_FAMILIES,
  RETRO_IDS,
  RETRO_LIMITS,
  RETRO_SUGGEST_ACTION,
  RetroLineSchema,
  RetroProposalSchema,
  RetroRestSchema,
  type RetroCardSignal,
  type RetroCell,
  type RetroFamily,
  type RetroLine,
  type RetroLineState,
  type RetroOutcomeRow,
  type RetroPick,
  type RetroRest,
  type RetroSignal,
  type RetroSignalName,
} from "./types";
import { addWeeks, weeksBetween, type RestTally } from "./words";

/**
 * How the weekly retro picks its cards (rule decision `retro_pick` in src/lib/loops/registry.ts,
 * learning loops step 6, decision 6 of the plan). Rules pick, never a model:
 * - families in order: a person's Work, then Vizzy (6b), then learning, then the repo, then the
 *   registry; within a family, the card signals in RETRO_CARD_ORDER, the biggest number first;
 * - at most 1 card per family a week, LOOP_RULES.retroSuggestions a week, and LOOP_RULES.openCards
 *   open at once: a week with 3 still open suggests nothing new;
 * - not again while it holds: a key open in Review, or added and its task's check not yet read, is
 *   listed, not suggested; Not now brings it back after NOT_NOW_DAYS days under the next round, and
 *   any other reason keeps it away while the key is the same; an expired card may come back at once;
 * - a kind whose cards were dismissed or expired more than half the time over 4 weeks (at least 2
 *   decided) rests 4 weeks (LOOP_RULES.noticeOnly), listed only, and wakes early in a week where its
 *   number reaches LOOP_RULES.restWakeFactor times its number when the rest began, or its firing
 *   line if that is larger. So a rest that began at 0 wakes only when the signal fires again, and a
 *   new key of a rested kind counts, since the number is the highest across its keys.
 * - A rest of a count across brands keeps the cells that gave its number, ids only; each run reads
 *   them again (passed in as rows) and compares the raw counts in memory. A rest of the home
 *   organisation's own count keeps the number.
 * - Picks are kept before any card is written (`pending`), so a try after a cut off run reuses its
 *   picks for the same organisation and week only. This week's own cards never count as earlier ones.
 *
 * Pure, but for the action ids, which hash.
 */

const DAY_MS = 86_400_000;

/** Where a family comes in the pick: Work first. */
export function familyRank(family: RetroFamily): number {
  return RETRO_FAMILIES.indexOf(family);
}

/** Card signals in the order they are picked: by family, then by their order within it. */
export function compareCardSignals(a: RetroCardSignal, b: RetroCardSignal): number {
  return familyRank(RETRO_CARD_SIGNALS[a].family) - familyRank(RETRO_CARD_SIGNALS[b].family) || RETRO_CARD_ORDER.indexOf(a) - RETRO_CARD_ORDER.indexOf(b);
}

// --- Rounds and action ids ---------------------------------------------------------------------

/** The most rounds one key can come back under. */
export const RETRO_MAX_ROUNDS = 12;

/** A signal key as its dedupe key holds it: 32 hex characters, since a key may hold `|`. */
export const retroKeyHash = (key: string): string => createHash("sha256").update(key).digest("hex").slice(0, 32);

/** The dedupe key of round `round` of a card: agentDedupeKey("work_task.retro", <hash of the key>, "r<round>"). */
export function retroDedupeKey(key: string, round: number): string {
  return agentDedupeKey(RETRO_SUGGEST_ACTION, retroKeyHash(key), `r${round}`);
}

/** The id of round `round` of a card, in the home brand's agent_actions. */
export function retroActionId(homeBrandId: string, key: string, round: number): AgentActionId {
  return deterministicAgentActionId(homeBrandId, retroDedupeKey(key, round));
}

/** The round a card's dedupe key names, or null for one that isn't a retro card's. */
export function roundOf(dedupeKey: string): number | null {
  const m = /^work_task\.retro\|[0-9a-f]{32}\|r(\d{1,3})$/.exec(dedupeKey);
  return m ? Number(m[1]) : null;
}

/** The round a kept pick's action id is, found again by id (a pick keeps no round); null for none. */
export function roundForAction(homeBrandId: string, key: string, actionId: AgentActionId): number | null {
  for (let r = 0; r < RETRO_MAX_ROUNDS; r++) if (retroActionId(homeBrandId, key, r) === actionId) return r;
  return null;
}

// --- The retro's earlier cards -----------------------------------------------------------------

/** One of the retro's own cards, as the pick reads it. */
export interface RetroCard {
  id: AgentActionId;
  key: string;
  signal: RetroCardSignal;
  /** The week it was suggested in. */
  week: string;
  round: number;
  outcome: RetroOutcomeRow["outcome"];
  why?: DeclineWhy;
  taskId?: string;
  edited?: string[];
  decidedAt: string | null;
}

/**
 * A card from its agent action, or null for an action that isn't one of the retro's: what became of
 * it, read at read time, so a card past its date is expired whether or not a sweep declined it.
 */
export function retroCardOf(a: AgentAction, now: Date): RetroCard | null {
  if (a.action !== RETRO_SUGGEST_ACTION || a.agent !== "retro") return null;
  const p = RetroProposalSchema.safeParse((a.proposal as { retro?: unknown } | null)?.retro);
  const round = roundOf(a.dedupeKey);
  if (!p.success || round === null) return null;
  const base = { id: a.id, key: p.data.key, signal: p.data.signal, week: p.data.week, round, decidedAt: a.decidedAt };
  if (a.state === "proposed" || a.state === "approved") return { ...base, outcome: a.expiresAt > now.toISOString() ? "open" : "expired" };
  if (a.state === "acted" || a.state === "undone") {
    const edited = Array.isArray(a.result?.edited) ? (a.result.edited as unknown[]).filter((x): x is string => typeof x === "string" && /^[a-z][A-Za-z]{0,23}$/.test(x)).slice(0, 10) : [];
    const taskId = RETRO_IDS.task.test(a.target.id) ? a.target.id : undefined;
    if (!taskId) return { ...base, outcome: "expired" };
    return { ...base, outcome: edited.length ? "edited" : "added", taskId, ...(edited.length ? { edited } : {}) };
  }
  if (a.declined?.reason === "dismissed") return { ...base, outcome: "dismissed", ...(a.declined.why && (DECLINE_WHY as readonly string[]).includes(a.declined.why) ? { why: a.declined.why } : {}) };
  return { ...base, outcome: "expired" };
}

/** A card as the entry keeps its outcome. */
export const outcomeRow = (c: RetroCard): RetroOutcomeRow => ({
  agentActionId: c.id,
  week: c.week,
  key: c.key,
  outcome: c.outcome,
  ...(c.why ? { why: c.why } : {}),
  ...(c.taskId ? { taskId: c.taskId } : {}),
  ...(c.edited ? { edited: c.edited } : {}),
});

const decided = (c: Pick<RetroCard, "outcome">) => c.outcome !== "open";
const declined = (c: Pick<RetroCard, "outcome">) => c.outcome === "dismissed" || c.outcome === "expired";

/** The retro's own declined share over the last 8 weeks before this one: dismissed or expired, of those decided. Null with no card at all. */
export function declineShareOf(cards: readonly RetroCard[], week: string): { declined: number; of: number } | null {
  const earlier = cards.filter((c) => c.week < week);
  if (!earlier.length) return null;
  const window = earlier.filter((c) => weeksBetween(c.week, week) <= 8 && decided(c));
  return { declined: window.filter(declined).length, of: window.length };
}

/** What holds a key back: open in Review, added with its check unread, Not now for 30 days, or dismissed for good. */
export type RetroHold = "open" | "added" | "later" | "never";

/**
 * What the newest round of each key means now: a hold, or the round a new card would take. `settled`
 * holds the tasks added from a card whose check was read (or that need no check and are done, or
 * were dropped): their key may come back.
 */
export function keyHolds(cards: readonly RetroCard[], settled: ReadonlySet<string>, now: Date): Map<string, { hold: RetroHold | null; next: number }> {
  const newest = new Map<string, RetroCard>();
  for (const c of cards) {
    const was = newest.get(c.key);
    if (!was || c.round > was.round || (c.round === was.round && c.week > was.week)) newest.set(c.key, c);
  }
  const out = new Map<string, { hold: RetroHold | null; next: number }>();
  for (const [key, c] of newest) {
    let hold: RetroHold | null = null;
    if (c.outcome === "open") hold = "open";
    else if (c.outcome === "added" || c.outcome === "edited") hold = c.taskId && settled.has(c.taskId) ? null : "added";
    else if (c.outcome === "dismissed") {
      if (c.why !== "not_now") hold = "never";
      else hold = Date.parse(c.decidedAt ?? now.toISOString()) + NOT_NOW_DAYS * DAY_MS > now.getTime() ? "later" : null;
    }
    out.set(key, { hold, next: c.round + 1 });
  }
  return out;
}

// --- Rests -------------------------------------------------------------------------------------

/** The kinds whose number is the home organisation's own: a rest keeps the number. The rest are counts across brands, kept as cells. */
export const HOME_KINDS: ReadonlySet<RetroCardSignal> = new Set(["read_worse", "held_off", "checks_failing"]);

/** A line signal whose number is its card kind's too: a stall under the card's line, a check under it, a kind's coverage. */
const LINE_KIND: Partial<Record<RetroSignalName, RetroCardSignal>> = { stall_under: "plan_stall", checks_under: "checks_failing", kind_week: "stamps_lost" };

/** The card kind a signal's number counts toward, or null. */
export function kindOf(signal: RetroSignalName): RetroCardSignal | null {
  return isCardSignal(signal) ? signal : (LINE_KIND[signal] ?? null);
}

/**
 * Each kind's firing line on its own number: one Worse read, one task held off, the stall's fewest
 * organisations, the failing learner's, lost stamps past 5%, unvisited brands past 10%, and the
 * merges a check must fail on. A rest wakes no sooner than its kind would fire again.
 */
export const RETRO_FIRING_LINE: Record<RetroCardSignal, number> = {
  read_worse: 1,
  held_off: 1,
  plan_stall: LOOP_RULES.stallAllStuck,
  learner_failing: LOOP_RULES.learnerFailing.orgs,
  stamps_lost: Math.round((1 - LOOP_RULES.stampsLost.coverage) * 1e9) / 1e9,
  lane_behind: Math.round((1 - LOOP_RULES.laneBehind.visited) * 1e9) / 1e9,
  checks_failing: LOOP_RULES.checksFailingMerges,
};

/** A kind's number this week, the highest across its keys (and its under lines), with the signal that gave it. */
export function kindNumber(kind: RetroCardSignal, signals: readonly RetroSignal[]): { value: number; from: RetroSignal | null } {
  let best: { value: number; from: RetroSignal | null } = { value: 0, from: null };
  for (const s of signals) if (kindOf(s.signal) === kind && s.value > best.value) best = { value: s.value, from: s };
  return best;
}

type Tree = Record<string, unknown>;
const isObj = (v: unknown): v is Tree => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** A raw count at a cell's path in a row's counts, 0 when missing. */
export function cellCount(rows: ReadonlyMap<string, unknown>, c: RetroCell): number {
  const v = c.cell.split(".").reduce<unknown>((node, k) => (isObj(node) ? node[k] : undefined), rows.get(c.id));
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0;
}

/** A kind's number from the raw counts of the cells a rest kept, in the order the reader gave them. */
export function numberFromCells(kind: RetroCardSignal, counts: readonly number[]): number {
  if (kind === "stamps_lost") {
    const [stamped = 0, unstamped = 0, lost = 0] = counts;
    const all = stamped + unstamped + lost;
    return all > 0 ? 1 - stamped / all : 0;
  }
  if (kind === "lane_behind") {
    const [visited = 0, listed = 0] = counts;
    return listed > 0 ? Math.max(0, 1 - visited / listed) : 0;
  }
  return counts[0] ?? 0;
}

/** The number a rest began at: its own (the home organisation's), or its cells read again. */
export function restStart(rest: RetroRest, rows: ReadonlyMap<string, unknown>): number {
  if (rest.n !== undefined) return rest.n;
  return numberFromCells(rest.signal, (rest.cells ?? []).map((c) => cellCount(rows, c)));
}

/** Whether a rest wakes this week: its number reached the larger of twice the start and its firing line. */
export function wakes(kind: RetroCardSignal, start: number, now: number): boolean {
  const line = Math.max(LOOP_RULES.restWakeFactor * start, RETRO_FIRING_LINE[kind]);
  return now >= line - 1e-9;
}

/** A new rest for a kind: from this week for LOOP_RULES.noticeOnly.weeks, keeping its number as cells or as its own count. */
export function newRest(kind: RetroCardSignal, week: string, signals: readonly RetroSignal[]): RetroRest {
  const { value, from } = kindNumber(kind, signals);
  const base = { signal: kind, since: week, until: addWeeks(week, LOOP_RULES.noticeOnly.weeks) };
  if (HOME_KINDS.has(kind)) return RetroRestSchema.parse({ ...base, n: Math.max(0, Math.floor(value)) });
  const kept = RetroRestSchema.safeParse({ ...base, cells: (from?.cells ?? []).slice(0, RETRO_LIMITS.restCells).map((c) => ({ id: c.id, cell: c.cell })) });
  // A cell the entry can't keep starts the rest at 0: it then wakes only when the kind fires again.
  return kept.success ? kept.data : RetroRestSchema.parse({ ...base, cells: [] });
}

/** Whether a kind's decided cards over the last 4 weeks set a rest: more than half dismissed or expired, of at least 2. */
export function restTally(kind: RetroCardSignal, cards: readonly RetroCard[], week: string, after: string | null): RestTally | null {
  const window = cards.filter((c) => c.signal === kind && c.week < week && weeksBetween(c.week, week) <= LOOP_RULES.noticeOnly.weeks && (after === null || c.week > after) && decided(c));
  const off = window.filter(declined);
  if (window.length < 2 || off.length / window.length <= LOOP_RULES.noticeOnly.ignoredShare) return null;
  const dismissed: RestTally["dismissed"] = {};
  for (const c of off) if (c.outcome === "dismissed") dismissed[c.why ?? "none"] = (dismissed[c.why ?? "none"] ?? 0) + 1;
  return { decided: window.length, dismissed, expired: off.filter((c) => c.outcome === "expired").length };
}

// --- The pick ----------------------------------------------------------------------------------

export interface PickInput {
  /** The closed week the run is for. */
  week: string;
  now: Date;
  organisationId: string;
  /** The home brand, whose agent_actions hold the cards. */
  homeBrandId: string;
  /** Every signal and line the readers gave for the week. */
  signals: readonly RetroSignal[];
  /** The retro's own cards of the last 12 weeks, as read. */
  cards: readonly AgentAction[];
  /** Tasks added from a card whose follow up is over: its check read, done with no check, or dropped. */
  settled: ReadonlySet<string>;
  /** Last week's entry's rests. */
  rests: readonly RetroRest[];
  /** The rows the rests' cells name, read again by id: row id to its counts. */
  restRows: ReadonlyMap<string, unknown>;
  /** The newest week each kind rested in an earlier entry, so the cards that set a rest never set another. */
  lastRested?: ReadonlyMap<RetroCardSignal, string>;
  /** Picks kept before a cut off run wrote its cards: reused only for the same organisation and week. */
  pending?: { organisationId: string; week: string; picks: readonly RetroPick[] } | null;
  /**
   * The round each key's next card takes at least: past the ids another organisation's cards hold
   * in the home brand (made before the brand moved), which are never this organisation's cards.
   */
  floors?: ReadonlyMap<string, number>;
}

/** A signal and its line's state this week. */
export interface PickedLine {
  signal: RetroSignal;
  state: RetroLineState;
}

export interface PickResult {
  /** At most LOOP_RULES.retroSuggestions, one per family: no count, no title. */
  picks: RetroPick[];
  /** Every signal with its state, in the order given. */
  lines: PickedLine[];
  /** Rests after this week: those that hold on, and those that began, each new one with how its cards went. */
  resting: Array<{ rest: RetroRest; tally: RestTally | null }>;
  /** Kinds whose rest ended early this week, their number having doubled. */
  woke: RetroCardSignal[];
  /** Cards from earlier weeks still open in Review, and whether all are from last week. */
  stillOpen: { n: number; allFromLastWeek: boolean };
  /** The earlier cards' outcomes, newest first, at most RETRO_LIMITS.outcomes. */
  outcomes: RetroOutcomeRow[];
  declineShare: { declined: number; of: number } | null;
}

const HOLD_STATE: Record<RetroHold, RetroLineState> = { open: "open", added: "listed", later: "dismissed", never: "dismissed" };

/** The card signals that fire this week with the facts to build a card, in pick order: by family, by order within it, the biggest number first. */
export function candidates(signals: readonly RetroSignal[]): RetroSignal[] {
  return signals
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.fires && isCardSignal(s.signal) && s.card !== undefined)
    .sort((a, b) => compareCardSignals(a.s.signal as RetroCardSignal, b.s.signal as RetroCardSignal) || b.s.value - a.s.value || a.i - b.i)
    .map(({ s }) => s);
}

/** The week's picks, every line's state, the rests and the earlier cards' outcomes. */
export function pickWeek(input: PickInput): PickResult {
  const { week, now } = input;
  const all = input.cards.map((a) => retroCardOf(a, now)).filter((c): c is RetroCard => c !== null);
  // This week's own cards come from a cut off try of this same run: they are its pending picks.
  const cards = all.filter((c) => c.week < week);

  // Rests: those that hold on, those that woke, then those that begin.
  const lastRested = new Map(input.lastRested ?? []);
  const lastWeek = addWeeks(week, -1);
  const resting: PickResult["resting"] = [];
  const woke: RetroCardSignal[] = [];
  for (const r of input.rests) {
    if (r.since >= week) continue;
    if (!lastRested.has(r.signal) || lastRested.get(r.signal)! < lastWeek) lastRested.set(r.signal, lastWeek);
    if (r.until <= week) continue;
    if (wakes(r.signal, restStart(r, input.restRows), kindNumber(r.signal, input.signals).value)) woke.push(r.signal);
    else resting.push({ rest: r, tally: null });
  }
  const rested = new Set(resting.map((r) => r.rest.signal));
  for (const kind of RETRO_CARD_ORDER) {
    if (rested.has(kind) || woke.includes(kind)) continue;
    const tally = restTally(kind, cards, week, lastRested.get(kind) ?? null);
    if (tally) {
      resting.push({ rest: newRest(kind, week, input.signals), tally });
      rested.add(kind);
    }
  }

  // What holds each key back, and how many cards are still open.
  const holds = keyHolds(cards, input.settled, now);
  const open = cards.filter((c) => c.outcome === "open");
  const slots = Math.min(LOOP_RULES.retroSuggestions, Math.max(0, LOOP_RULES.openCards - open.length));

  const pending = input.pending && input.pending.organisationId === input.organisationId && input.pending.week === week ? input.pending.picks : null;
  const picks: RetroPick[] = pending ? pending.slice(0, LOOP_RULES.retroSuggestions).map((p) => ({ ...p })) : [];
  const picked = new Set(picks.map((p) => p.key));
  const families = new Set(picks.map((p) => RETRO_CARD_SIGNALS[p.signal].family));
  const states = new Map<RetroSignal, RetroLineState>();
  for (const s of candidates(input.signals)) {
    const kind = s.signal as RetroCardSignal;
    if (picked.has(s.key)) {
      states.set(s, "suggested");
      continue;
    }
    const h = holds.get(s.key);
    if (h?.hold) states.set(s, HOLD_STATE[h.hold]);
    else if (rested.has(kind)) states.set(s, "resting");
    else if (!pending && picks.length < slots && !families.has(RETRO_CARD_SIGNALS[kind].family)) {
      const round = Math.max(h?.next ?? 0, input.floors?.get(s.key) ?? 0);
      if (round >= RETRO_MAX_ROUNDS) {
        states.set(s, "dismissed");
        continue;
      }
      picks.push({ signal: kind, key: s.key, actionId: retroActionId(input.homeBrandId, s.key, round) });
      picked.add(s.key);
      families.add(RETRO_CARD_SIGNALS[kind].family);
      states.set(s, "suggested");
    } else states.set(s, "waiting");
  }

  const outcomes = [...cards]
    .sort((a, b) => b.week.localeCompare(a.week) || a.key.localeCompare(b.key))
    .slice(0, RETRO_LIMITS.outcomes)
    .map(outcomeRow);
  return {
    picks,
    lines: input.signals.map((s) => ({ signal: s, state: states.get(s) ?? "listed" })),
    resting,
    woke,
    stillOpen: { n: open.length, allFromLastWeek: open.length > 0 && open.every((c) => c.week === lastWeek) },
    outcomes,
    declineShare: declineShareOf(cards, week),
  };
}

/** The order lines show in the entry: what the retro suggests first, then what waits, what holds, what rests, and the rest. */
const STATE_ORDER: Record<RetroLineState, number> = { suggested: 0, waiting: 1, open: 2, dismissed: 3, resting: 4, listed: 5 };

/**
 * The entry's lines from the week's states, in the order the Log shows them and within
 * RETRO_LIMITS.lines: each validated, so a line that isn't one the entry can keep is left out.
 * `held` names keys whose card was held back (noFleetNumbers or an invalid task): they are listed.
 */
export function entryLines(lines: readonly PickedLine[], held: ReadonlySet<string> = new Set()): RetroLine[] {
  const out: RetroLine[] = [];
  const ordered = lines
    .map((l, i) => ({ l: held.has(l.signal.key) && l.state === "suggested" ? { ...l, state: "listed" as const } : l, i }))
    .sort((a, b) => STATE_ORDER[a.l.state] - STATE_ORDER[b.l.state] || familyRank(a.l.signal.family) - familyRank(b.l.signal.family) || a.i - b.i);
  for (const { l } of ordered) {
    if (out.length >= RETRO_LIMITS.lines) break;
    const parsed = RetroLineSchema.safeParse({
      signal: l.signal.signal,
      family: l.signal.family,
      key: l.signal.key,
      words: l.signal.words,
      who: l.signal.who.slice(0, RETRO_LIMITS.who),
      state: l.state,
      refs: l.signal.refs.slice(0, RETRO_LIMITS.refs),
    });
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}
