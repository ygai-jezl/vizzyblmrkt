import type { SignalRef } from "@/lib/types/agentAction";
import type { Region } from "@/lib/types/tenant";
import { SuggestedTaskSchema, type SuggestedTask } from "@/lib/work/suggestion";
import { WORK_LIMITS, type Measure } from "@/lib/work/types";
import { planLabel } from "../loopsSection";
import { kindLabel } from "../reasonWords";
import { LOOP_RULES } from "../registry";
import type { StuckStep } from "../stages";
import { retroMeasure } from "./measure";
import { checkRung } from "./repo";
import { RETRO_CARD_SIGNALS, RETRO_LIMITS, RetroProposalSchema, type RetroCardSignal, type RetroProposal, type RetroRef, type RetroRung, type RetroSignal, type RetroValue } from "./types";
import { fitLine, RETRO_DESCRIPTIONS, RETRO_STEP_WORDS, RETRO_TITLES, retroFromWords, weekOfWords } from "./words";

/**
 * The weekly retro's one task builder (learning loops step 6, decision 9 of the plan): everything a
 * card can put on a task, its title, description, measure and its words, where it came from and
 * the refs that reach its origin, is made here and nowhere else.
 *
 * - The control is the type. retroTask's input, RetroCardFacts, has no field for a count across
 *   brands: a learning card carries the kind, the plan, the step and whether its cell was under 10
 *   organisations, never how many. The home organisation's own numbers (its merges) may pass.
 * - A second net, noFleetNumbers, looks for the raw counts the signal read from cells (10 or more
 *   included) as whole numbers in count phrases ("N organisations", "N of M", "N brands"). Task
 *   refs, dates and rule constants never trip it. A card that fails becomes a line, logged as
 *   `[loops] retro card held: <signal>` with no words, and the run goes on.
 * - Under 10 organisations the title, description and measure words name neither the kind nor the
 *   plan: "Check a learning stall in the Loops section". The kind and plan stay in the evidence,
 *   which only the people who run the copy see.
 * - Only work_task, work_log and repo_pull refs reach the task; fleet_cell and loop_line refs stay
 *   on the action, ids only.
 * - A repo card's evidence goes in its description, with the branch and no repo name, so everyone
 *   who sees the task reads it.
 *
 * Pure: no store, no clock and no network.
 */

/** A Work task a card names: its id and ref, its title (copied only from the home brand's region), its brand and region. */
export interface RetroTaskRef {
  id: string;
  ref: number;
  title: string;
  brandId: string | null;
  region: Region;
}

/**
 * What a card's task is built from, per signal: ids, refs, labels and the home organisation's own
 * numbers only. There is no field for a count across brands: `few` says a learning cell was under 10
 * organisations, which the task's words then leave the kind and the plan out for.
 */
export type RetroCardFacts =
  | { signal: "read_worse"; task: RetroTaskRef; /** The day it was read Worse, YYYY-MM-DD. */ day: string; /** The original's measure, as kept. */ measure: Measure | null }
  | { signal: "held_off"; task: RetroTaskRef; how: "switch" | "not_here"; /** Since when, an instant or a day. */ since: string; /** The switches it names that are off here. */ switches: readonly string[] }
  | { signal: "plan_stall"; kind: string; plan: string; step: StuckStep; few: boolean }
  | { signal: "learner_failing"; kind: string; few: boolean }
  | { signal: "stamps_lost"; kind: string }
  | { signal: "lane_behind" }
  | {
      signal: "checks_failing";
      /** The check's name, as this copy's own CI names it: data, quoted wherever it isn't plain. */
      name: string;
      branch: string;
      /** This copy's own pull requests it failed on, the newest 5. */
      prs: readonly number[];
      /** Merges it failed on in the last 2 closed weeks: the home organisation's own count. */
      merges: number;
    };

/** What retroTask needs besides the facts: the week, the delivery switch and, for some cards, a word on their past. */
export interface RetroTaskInput {
  facts: RetroCardFacts;
  /** The retro's ISO week, which the card says as "from the weekly retro of 3 May". */
  week: string;
  /** The Sunday the week closed on, YYYY-MM-DD. */
  weekEnds: string;
  /** WORK_DELIVERY_ENABLED: a measure by days adds the line about linking a pull request. */
  deliveryOn: boolean;
  /** checks_failing: how many of the last 8 weeks' entries the same check fired in before this one. */
  firedBefore?: number;
  /** read_worse: Work's own check refused the original's measure for the follow up, so Done is the win. */
  originalRefused?: boolean;
  /** The signal's refs, ids only. */
  refs: readonly RetroRef[];
}

/** A card's task as Add to Work would keep it, with How we'll know it worked in words and its refs. */
export interface RetroTask {
  /** In Work's SuggestedTaskSchema: what Add to Work keeps. */
  task: SuggestedTask;
  /** How we'll know it worked, as the card says it. */
  measureWords: string;
  /** The refs that reach the task's origin: work_task, work_log and repo_pull only, at most WORK_LIMITS.evidence. */
  evidence: SignalRef[];
  /** Every ref the card keeps on its action, ids only, at most RETRO_LIMITS.signals. */
  signals: SignalRef[];
  /** checks_failing: the step it suggests. */
  rung: RetroRung | null;
}

/** The ref kinds that may reach a task. */
export const RETRO_TASK_REF_KINDS: ReadonlySet<RetroRef["kind"]> = new Set(["work_task", "work_log", "repo_pull"]);

const toSignal = (r: RetroRef): SignalRef => ({ kind: r.kind, ref: r.ref });

function titleAndDescription(i: RetroTaskInput): { title: string; description: string; brandId: string | null; rung: RetroRung | null } {
  const f = i.facts;
  switch (f.signal) {
    case "read_worse": {
      const m = retroMeasure(f, { deliveryOn: i.deliveryOn, originalRefused: i.originalRefused });
      return { title: RETRO_TITLES.readWorse(f.task.ref, f.task.title, f.day), description: RETRO_DESCRIPTIONS.readWorse(f.task.ref, f.day, m.what), brandId: f.task.brandId, rung: null };
    }
    case "held_off":
      return f.how === "switch"
        ? { title: RETRO_TITLES.heldOffSwitch(f.task.ref, f.task.title), description: RETRO_DESCRIPTIONS.heldOffSwitch(f.task.ref, f.since, f.switches), brandId: null, rung: null }
        : { title: RETRO_TITLES.heldOffNotHere(f.task.ref, f.task.title), description: RETRO_DESCRIPTIONS.heldOffNotHere(f.task.ref, f.since), brandId: null, rung: null };
    case "plan_stall":
      return f.few
        ? { title: RETRO_TITLES.stallFew, description: RETRO_DESCRIPTIONS.stallFew, brandId: null, rung: null }
        : { title: RETRO_TITLES.stall(kindLabel(f.kind), planLabel(f.plan)), description: RETRO_DESCRIPTIONS.stall(kindLabel(f.kind), planLabel(f.plan), RETRO_STEP_WORDS[f.step]!), brandId: null, rung: null };
    case "learner_failing":
      return f.few
        ? { title: RETRO_TITLES.failingFew, description: RETRO_DESCRIPTIONS.failingFew, brandId: null, rung: null }
        : { title: RETRO_TITLES.failing(kindLabel(f.kind)), description: RETRO_DESCRIPTIONS.failing(kindLabel(f.kind)), brandId: null, rung: null };
    case "stamps_lost":
      return { title: RETRO_TITLES.stamps(kindLabel(f.kind)), description: RETRO_DESCRIPTIONS.stamps(kindLabel(f.kind)), brandId: null, rung: null };
    case "lane_behind":
      return { title: RETRO_TITLES.lane, description: RETRO_DESCRIPTIONS.lane, brandId: null, rung: null };
    case "checks_failing": {
      const before = Math.max(0, Math.floor(i.firedBefore ?? 0));
      const rung = checkRung(before);
      return {
        title: RETRO_TITLES.checks(f.name, f.branch),
        description: RETRO_DESCRIPTIONS.checks(rung, before + 1, f.name, f.prs, f.merges > f.prs.length, f.branch, i.weekEnds),
        brandId: null,
        rung,
      };
    }
  }
}

/**
 * A card's task, from its facts. Throws when what it builds isn't a task Work can keep, which the
 * run reads as a card held back.
 */
export function retroTask(i: RetroTaskInput): RetroTask {
  const m = retroMeasure(i.facts, { deliveryOn: i.deliveryOn, originalRefused: i.originalRefused });
  const t = titleAndDescription(i);
  const parsed = SuggestedTaskSchema.safeParse({
    title: fitLine(t.title, WORK_LIMITS.title),
    description: t.description,
    stage: null,
    brandId: t.brandId,
    typedLinks: [],
    measure: m.measure,
    proposed: m.proposed,
    from: retroFromWords(i.week),
    // The retro's evidence is for the people who run the copy: it stays on the action, never on the task.
    why: "",
  });
  if (!parsed.success) throw new Error(`retro_task: ${parsed.error.issues[0]?.path.join(".") ?? "invalid"}`);
  return {
    task: parsed.data,
    measureWords: m.words,
    evidence: i.refs.filter((r) => RETRO_TASK_REF_KINDS.has(r.kind)).slice(0, WORK_LIMITS.evidence).map(toSignal),
    signals: i.refs.slice(0, RETRO_LIMITS.signals).map(toSignal),
    rung: t.rung,
  };
}

// --- The second net ----------------------------------------------------------------------------

const NUMBER = String.raw`(\d{1,3}(?:,\d{3})+|\d+)`;
/** Not a ref (#14), a day (14 May is no count phrase anyway), a time or a version. */
const NOT_A_REF = String.raw`(?<![#\d.,:/])`;
const COUNT_PHRASES: readonly RegExp[] = [
  new RegExp(String.raw`${NOT_A_REF}${NUMBER}\s+(?:(?:more|other|of\s+the)\s+)?(?:organisations?|organizations?|orgs?|brands?|businesses|business|companies|company|teams?|customers?|copies)\b`, "gi"),
  new RegExp(String.raw`${NOT_A_REF}${NUMBER}\s+(?:out\s+)?of\s+(?:the\s+)?${NUMBER}\b`, "gi"),
];
const asNumber = (s: string): number => Number(s.replace(/,/g, ""));

/**
 * The raw counts across brands this signal read from cells that appear in a count phrase anywhere
 * in what a card would put on a task: its title, description, measure words, where it came from and
 * its why. Empty means the task holds none. Only the signal's own cell counts are looked for, so a
 * ref (#14), a date (14 May) or a rule constant (28 days) equal to one never trips it.
 */
export function noFleetNumbers(built: Pick<RetroTask, "task" | "measureWords">, signal: Pick<RetroSignal, "cells">): number[] {
  const raw = new Set(signal.cells.map((c) => c.n).filter((n) => Number.isInteger(n) && n >= 0));
  if (!raw.size) return [];
  const text = [built.task.title, built.task.description, built.task.from, built.task.why, built.task.proposed?.reason ?? "", built.measureWords].join("\n");
  const found = new Set<number>();
  for (const re of COUNT_PHRASES) {
    for (const m of text.matchAll(re)) {
      for (const g of m.slice(1)) if (g !== undefined && raw.has(asNumber(g))) found.add(asNumber(g));
    }
  }
  return [...found].sort((a, b) => a - b);
}

// --- The card's own proposal -------------------------------------------------------------------

/** A count across brands as a card keeps it: from 10 organisations a number, under 10 "fewer_than_10". */
const floored = (n: number): RetroValue => (n >= LOOP_RULES.cellOrgs ? { n } : "fewer_than_10");

/** What a card keeps as its number when the retro suggested it, floored as the entry's counts are. */
export function wasOf(signal: Pick<RetroSignal, "signal" | "value">): RetroValue | null {
  switch (signal.signal) {
    case "plan_stall":
    case "learner_failing":
      return floored(signal.value);
    case "stamps_lost":
      // A coverage reads only from 10 organisations that saved the kind (the reader's own floor).
      return { share: Math.round(Math.min(1, Math.max(0, signal.value)) * 10_000) / 10_000 };
    case "lane_behind":
      // Its share is of brands, whose organisations the signal doesn't carry: kept in words only.
      return null;
    case "read_worse":
    case "held_off":
    case "checks_failing":
      // The home organisation's own counts.
      return { n: Math.max(0, Math.floor(signal.value)) };
    default:
      return null;
  }
}

/**
 * `proposal.retro` for a card: its signal, key, family and intent, the week, the rung, the number it
 * began at (floored) and its evidence in words for the people who run the copy, with people as ids.
 */
export function retroProposal(signal: RetroSignal, o: { week: string; rung: RetroRung | null }): RetroProposal {
  const card = signal.signal as RetroCardSignal;
  const fleet = signal.cells.length > 0;
  const why = fitLine(`${signal.words}${fleet ? ` ${weekOfWords(o.week).replace(/^w/, "W")}.` : ""}`, RETRO_LIMITS.why);
  return RetroProposalSchema.parse({
    signal: card,
    key: signal.key,
    family: RETRO_CARD_SIGNALS[card].family,
    intent: RETRO_CARD_SIGNALS[card].intent,
    week: o.week,
    ...(o.rung !== null ? { rung: o.rung } : {}),
    was: wasOf(signal),
    why,
    who: signal.who.slice(0, RETRO_LIMITS.who),
  });
}

/** A built card, or why it was held back and became a line. */
export type BuiltCard = { ok: true; task: RetroTask; proposal: RetroProposal } | { ok: false; why: "no_facts" | "invalid" | "fleet_numbers" };

/**
 * A pick's card: its task through retroTask, checked by noFleetNumbers, and its proposal. A card
 * that fails is held back, logged with its signal and no words; the caller lists it instead.
 */
export function buildCard(signal: RetroSignal, o: Omit<RetroTaskInput, "facts" | "refs">): BuiltCard {
  if (!signal.card || signal.card.signal !== signal.signal) return { ok: false, why: "no_facts" };
  let task: RetroTask;
  try {
    task = retroTask({ ...o, facts: signal.card, refs: signal.refs });
  } catch {
    console.warn(`[loops] retro card held: ${signal.signal}`);
    return { ok: false, why: "invalid" };
  }
  if (noFleetNumbers(task, signal).length) {
    console.warn(`[loops] retro card held: ${signal.signal}`);
    return { ok: false, why: "fleet_numbers" };
  }
  return { ok: true, task, proposal: retroProposal(signal, { week: o.week, rung: task.rung }) };
}
