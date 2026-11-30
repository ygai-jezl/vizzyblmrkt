import type { ResourceCount, UsageMeterDoc } from "@/lib/types/usageMeter";
import { CREDIT_ACTIONS, creditsOf, FREE_PURPOSES, type MonthCredits } from "./credits";
import {
  DEFAULT_TEXT_MODEL,
  EMBEDDING_PER_TOKEN,
  IMAGE_UNKNOWN_MODEL,
  isImageModel,
  LOOKUP_PER_TASK,
  pricesFor,
  SEARCH_PER_QUERY,
  VOICE_PER_SECOND,
  type TokenPrices,
} from "./modelPrices";
import type { ResourcePurpose } from "./resources";

/**
 * AI credit calibration (scripts/credit-calibration.ts, read only): what a brand's month cost
 * Google (src/lib/plans/modelPrices.ts), set against the credits its actions earned
 * (src/lib/plans/credits.ts), so each action's price can be checked against the anchor of about one
 * US cent a credit. Pure: the script reads the meters and prints.
 *
 * How a month is costed:
 * - AI model use: each model's tokens at its prices in force on the month's 1st, split by kind
 *   (input, cached, output with thinking) in the brand's own mix for the month, or 80% read and 20%
 *   written for a month counted before the split. An image model's tokens are costed by image instead.
 * - Each purpose gets its share of that cost by its tokens; web searches, images, search vectors,
 *   voice seconds and Google lookups are costed by their own units.
 * - Each paid purpose's cost goes to the actions that cover it, in proportion to the credits each
 *   earned that month. A paid purpose with no action counted is left unattributed (an action not
 *   counted at its success yet, or a month before credits). Free purposes are overhead.
 */

/** The anchor: what a credit should cost Google, with the band an action may sit in before it is flagged. */
export const CENTS_PER_CREDIT = { low: 0.008, target: 0.01, high: 0.012 } as const;

/** The kind mix assumed for a month counted before tokens were split by kind. */
const FALLBACK_MIX = { input: 0.8, cached: 0, output: 0.2 };

export interface BrandMonthCost {
  tenantId: string;
  month: string;
  /** US dollars by purpose, across every resource. */
  byPurpose: Record<string, number>;
  /** US dollars in all. */
  total: number;
  /** The credits its actions earned. */
  credits: MonthCredits;
  /** US dollars each action's purposes cost, shared by the credits each action earned. */
  byAction: Record<string, number>;
  /** US dollars spent under free purposes. */
  overhead: number;
  /** US dollars spent under paid purposes with no action counted. */
  unattributed: number;
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const add = (m: Record<string, number>, k: string, v: number) => {
  if (v > 0) m[k] = (m[k] ?? 0) + v;
};

/** One token's cost at these prices, in this kind mix. */
function perToken(p: TokenPrices, mix: { input: number; cached: number; output: number }): number {
  return (mix.input * p.input + mix.cached * p.cached + mix.output * p.output) / 1_000_000;
}

/** The month's kind mix: shares of fresh input, cached input and output (thinking counts as output). */
function kindMix(count: ResourceCount | undefined): { input: number; cached: number; output: number } {
  const k = count?.byKind;
  const input = n(k?.input);
  const cached = Math.min(n(k?.cached), input);
  const output = n(k?.output) + n(k?.thinking);
  const all = input + output;
  if (!all) return FALLBACK_MIX;
  return { input: (input - cached) / all, cached: cached / all, output: output / all };
}

/** What AI model use cost: by purpose, from the brand's blended rate across its text models. */
function modelCost(count: ResourceCount | undefined, day: string, out: Record<string, number>): void {
  if (!count || !n(count.total)) return;
  const mix = kindMix(count);
  const byModel = count.byModel ?? {};
  let text = 0;
  let cost = 0;
  let known = 0;
  for (const [model, tokens] of Object.entries(byModel)) {
    known += n(tokens);
    if (isImageModel(model)) continue;
    text += n(tokens);
    cost += n(tokens) * perToken(pricesFor(model, day).tokens, mix);
  }
  // Tokens counted with no model (a month before models were kept): the default text model.
  const unknown = Math.max(0, n(count.total) - known);
  text += unknown;
  cost += unknown * perToken(pricesFor(DEFAULT_TEXT_MODEL, day).tokens, mix);
  if (!text) return;
  const rate = cost / text;
  const purposes = Object.entries(count.byPurpose ?? {});
  const purposeTokens = purposes.reduce((s, [, v]) => s + n(v), 0);
  // An image model's tokens are costed with its images: take them out of the purposes in proportion.
  const scale = purposeTokens ? Math.min(1, text / purposeTokens) : 0;
  for (const [p, tokens] of purposes) add(out, p, n(tokens) * scale * rate);
}

/** What images cost: by model where kept, else at the detailed price, shared by purpose. */
function imageCost(count: ResourceCount | undefined, day: string, out: Record<string, number>): void {
  if (!count || !n(count.total)) return;
  let cost = 0;
  let known = 0;
  for (const [model, images] of Object.entries(count.byModel ?? {})) {
    known += n(images);
    cost += n(images) * (pricesFor(model, day).perImage ?? IMAGE_UNKNOWN_MODEL);
  }
  cost += Math.max(0, n(count.total) - known) * IMAGE_UNKNOWN_MODEL;
  const each = cost / n(count.total);
  for (const [p, images] of Object.entries(count.byPurpose ?? {})) add(out, p, n(images) * each);
}

/** One resource costed by its unit, by purpose. */
function unitCost(count: ResourceCount | undefined, each: number, out: Record<string, number>): void {
  for (const [p, units] of Object.entries(count?.byPurpose ?? {})) add(out, p, n(units) * each);
}

/** What one brand's month cost, and how it splits across the actions it counted. */
export function brandMonthCost(doc: Pick<UsageMeterDoc, "tenantId" | "month" | "meters" | "actions">): BrandMonthCost {
  const day = `${doc.month}-01`;
  const meters = (doc.meters ?? {}) as Record<string, ResourceCount | undefined>;
  const byPurpose: Record<string, number> = {};
  modelCost(meters.model_tokens, day, byPurpose);
  imageCost(meters.images, day, byPurpose);
  unitCost(meters.web_searches, SEARCH_PER_QUERY, byPurpose);
  unitCost(meters.embedding_tokens, EMBEDDING_PER_TOKEN, byPurpose);
  unitCost(meters.voice_seconds, VOICE_PER_SECOND, byPurpose);
  unitCost(meters.google_lookups, LOOKUP_PER_TASK, byPurpose);

  const credits = creditsOf(doc, doc.month);
  const earned = Object.fromEntries(credits.byAction.map((a) => [a.action, a.credits]));
  const byAction: Record<string, number> = {};
  let overhead = 0;
  let unattributed = 0;
  for (const [purpose, cost] of Object.entries(byPurpose)) {
    if (FREE_PURPOSES[purpose as ResourcePurpose]) {
      overhead += cost;
      continue;
    }
    const covering = CREDIT_ACTIONS.filter((a) => (a.purposes as readonly string[]).includes(purpose) && n(earned[a.id]) > 0);
    const weight = covering.reduce((s, a) => s + n(earned[a.id]), 0);
    if (!weight) {
      unattributed += cost;
      continue;
    }
    for (const a of covering) add(byAction, a.id, (cost * n(earned[a.id])) / weight);
  }
  const total = Object.values(byPurpose).reduce((s, v) => s + v, 0);
  return { tenantId: doc.tenantId, month: doc.month, byPurpose, total, credits, byAction, overhead, unattributed };
}

export interface ActionCalibration {
  action: string;
  label: string;
  /** Times it finished, across the brands read. */
  count: number;
  /** Credits it earned. */
  credits: number;
  /** US dollars its purposes cost. */
  cost: number;
  /** US dollars a credit, null with no credits. */
  perCredit: number | null;
  /** Outside the band around a cent a credit. */
  flagged: boolean;
}

/** Each action across many brand months: what a credit of it cost, flagged outside $0.008 to $0.012. */
export function calibrateActions(months: readonly BrandMonthCost[]): ActionCalibration[] {
  const out = new Map<string, ActionCalibration>();
  for (const m of months) {
    for (const a of m.credits.byAction) {
      const row = out.get(a.action) ?? { action: a.action, label: a.label, count: 0, credits: 0, cost: 0, perCredit: null, flagged: false };
      row.count += a.count;
      row.credits += a.credits;
      row.cost += m.byAction[a.action] ?? 0;
      out.set(a.action, row);
    }
  }
  return [...out.values()]
    .map((r) => {
      const perCredit = r.credits ? r.cost / r.credits : null;
      return { ...r, perCredit, flagged: perCredit !== null && (perCredit < CENTS_PER_CREDIT.low || perCredit > CENTS_PER_CREDIT.high) };
    })
    .sort((a, b) => b.cost - a.cost);
}

/** How full an allowance got: credits used of the allowance, as a share (null with no limit). */
export function allowanceFullness(used: number, allowance: number | null): number | null {
  return allowance && allowance > 0 ? used / allowance : null;
}
