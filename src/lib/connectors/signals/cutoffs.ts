import { isBlogFreshnessEnabled } from "@/lib/brandMap/flags";
import { cutoffOffer, type CutoffOffer } from "@/lib/loops/picks/cutoff";
import { readKept, sayNo, startAgain, type PickDeps } from "@/lib/loops/picks/keep";
import { reviewRowHref } from "@/lib/review/ids";
import { forgetReviewCount, type ReviewItem } from "@/lib/review/summary";
import { getTenantById, type TenantContext } from "@/lib/tenant";
import { changeTenantRuleNumbers } from "@/lib/tenant/control";
import type { FirestoreLike } from "@/lib/tenant/types";
import { DATA_SIGNAL_RULES, type DataSignalRule } from "@/lib/types/dataSignal";
import type { RuleNumbers } from "@/lib/types/ruleNumbers";
import { isSignalCutoffLearningEnabled } from "../flags";
import { offerLines, offerTitle } from "./cutoffWords";
import { comparedNumber, cutoffNow, OWN_CUTOFF } from "./rules";

/**
 * How big a number each suggestion from Search Console needs, for this brand: the number in use, and
 * the one its team's own answers point to (SIGNAL_CUTOFF_LEARNING_ENABLED, Work task 53, ADR-0060).
 * Worked out each time from what ./picks.ts keeps, never kept itself.
 *
 * A number changes only when an admin takes an offer that is still there, and goes back when one
 * presses Put back. Either way the count starts again, so nothing is offered until enough new
 * answers came. Server only.
 */

export interface SignalCutoff {
  rule: DataSignalRule;
  /** YouGrow's own number, and the one in use. */
  own: number;
  now: number;
  offer: CutoffOffer | null;
}

export interface CutoffDeps extends PickDeps {
  controlDb?: FirestoreLike;
}

/** Each rule's number and offer; none while it is off, or for a brand that isn't there. */
export async function signalCutoffs(ctx: TenantContext, deps: CutoffDeps = {}): Promise<SignalCutoff[]> {
  if (!isSignalCutoffLearningEnabled()) return [];
  const [tenant, kept] = await Promise.all([getTenantById(ctx.tenantId, deps.controlDb ?? deps.db), readKept(ctx, "data_signals", DATA_SIGNAL_RULES, deps.db)]);
  if (!tenant) return [];
  return DATA_SIGNAL_RULES.map((rule, i) => {
    const own = OWN_CUTOFF[rule];
    const now = cutoffNow(rule, tenant.ruleNumbers?.signals);
    // One with no number to compare keeps its place in the count, and says nothing about any number.
    const answers = kept[i]!.picks.map((p) => ({ at: comparedNumber({ rule, numbers: p.numbers, before: p.before }) ?? Number.NaN, used: p.picked !== "dismissed" }));
    return { rule, own, now, offer: cutoffOffer(answers, kept[i]!, own, now) };
  });
}

/** Review's offers, in "What your numbers suggest". */
export async function cutoffReviewItems(ctx: TenantContext, deps: CutoffDeps = {}): Promise<ReviewItem[]> {
  const refresh = isBlogFreshnessEnabled();
  return (await signalCutoffs(ctx, deps)).flatMap(({ rule, offer }) => {
    if (!offer) return [];
    const details = offerLines(rule, offer, { refresh });
    // Home links to it too, and only its row in Review can answer it.
    const id = `cutoff:${rule}`;
    return [{ id, kind: "data_signal" as const, title: offerTitle(rule, offer), detail: details.join(" "), details, href: reviewRowHref(id), action: "Open", cutoff: { rule, from: offer.from, to: offer.to } }];
  });
}

/** Whether it was done, or the offer or the number had moved since the page was drawn. */
export type CutoffAnswered = { ok: true } | { ok: false; error: "changed" };

/** The offer as the person saw it, if it still stands: worked out again here, never taken from the page. */
async function standing(ctx: TenantContext, seen: { rule: DataSignalRule; from: number; to: number }, deps: CutoffDeps): Promise<SignalCutoff | null> {
  const c = (await signalCutoffs(ctx, deps)).find((x) => x.rule === seen.rule);
  return c?.offer && c.offer.from === seen.from && c.offer.to === seen.to ? c : null;
}

/** The brand's numbers with one rule's set, or left out when it is YouGrow's own again. */
function withCutoff(was: RuleNumbers, rule: DataSignalRule, to: number | null): RuleNumbers {
  const { [rule]: _gone, ...rest } = was.signals ?? {};
  const { signals: _signals, ...others } = was;
  const signals = to === null ? rest : { ...rest, [rule]: to };
  return Object.keys(signals).length ? { ...others, signals } : others;
}

/** Save a rule's number while it is still `from`, and start its count again. */
async function change(ctx: TenantContext, rule: DataSignalRule, from: number, to: number, deps: CutoffDeps): Promise<CutoffAnswered> {
  const saved = await changeTenantRuleNumbers(ctx.tenantId, (was) => (cutoffNow(rule, was.signals) === from ? withCutoff(was, rule, to === OWN_CUTOFF[rule] ? null : to) : null), deps.controlDb ?? deps.db);
  if (!saved) return { ok: false, error: "changed" };
  // The number is saved. If the count can't start again, the worst is an offer that comes back early.
  await startAgain(ctx, "data_signals", rule, deps).catch((err) => console.warn("[connectors] starting a cut off's count again failed:", err instanceof Error ? err.name : "error"));
  forgetReviewCount(ctx.tenantId);
  return { ok: true };
}

/** An admin took the offer. */
export async function takeCutoff(ctx: TenantContext, seen: { rule: DataSignalRule; from: number; to: number }, deps: CutoffDeps = {}): Promise<CutoffAnswered> {
  const c = await standing(ctx, seen, deps);
  return c ? change(ctx, c.rule, c.now, seen.to, deps) : { ok: false, error: "changed" };
}

/** An admin kept the number as it is: nothing is offered until enough new answers came. Throws when it can't be saved. */
export async function keepCutoff(ctx: TenantContext, seen: { rule: DataSignalRule; from: number; to: number }, deps: CutoffDeps = {}): Promise<CutoffAnswered> {
  const c = await standing(ctx, seen, deps);
  if (!c) return { ok: false, error: "changed" };
  await sayNo(ctx, "data_signals", c.rule, deps);
  forgetReviewCount(ctx.tenantId);
  return { ok: true };
}

/** An admin put a number back to YouGrow's own, from Connected. */
export async function putCutoffBack(ctx: TenantContext, seen: { rule: DataSignalRule; now: number }, deps: CutoffDeps = {}): Promise<CutoffAnswered> {
  return seen.now === OWN_CUTOFF[seen.rule] ? { ok: false, error: "changed" } : change(ctx, seen.rule, seen.now, OWN_CUTOFF[seen.rule], deps);
}

/** The rules whose number an admin changed, for Connected. */
export async function changedCutoffs(ctx: TenantContext, deps: CutoffDeps = {}): Promise<Array<Pick<SignalCutoff, "rule" | "own" | "now">>> {
  return (await signalCutoffs(ctx, deps)).filter((c) => c.now !== c.own).map(({ rule, own, now }) => ({ rule, own, now }));
}
