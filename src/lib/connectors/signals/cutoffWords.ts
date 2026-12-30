import type { CutoffOffer } from "@/lib/loops/picks/cutoff";
import { LOOP_RULES } from "@/lib/loops/registry";
import type { DataSignalRule } from "@/lib/types/dataSignal";
import { OWN_CUTOFF } from "./rules";

/**
 * The words of Review's offer to change how big a number a suggestion from Search Console needs, and
 * of the changed number on Connected (SIGNAL_CUTOFF_LEARNING_ENABLED, Work task 53). The help pages
 * quote them too. Counts of the team's own answers only: no search, no page and no person. Plain
 * words, no dashes (writingRules). Pure and client safe.
 */

const n = (v: number) => v.toLocaleString("en-GB");
const THING: Record<DataSignalRule, string> = { rising_search: "rising searches", losing_page: "pages losing clicks", within_reach: "questions within reach" };
const UNIT: Record<DataSignalRule, string> = { rising_search: "impressions", losing_page: "clicks lost", within_reach: "impressions" };
const Thing = (rule: DataSignalRule) => THING[rule][0]!.toUpperCase() + THING[rule].slice(1);

export const CUTOFF_WORDS = {
  take: (to: number) => `Use ${n(to)}`,
  keep: (from: number) => `Keep ${n(from)}`,
  using: "Saving…",
  /** Connected lists the numbers that aren't YouGrow's own, so it has nothing to put back for one that is. */
  used: (rule: DataSignalRule, to: number) => `Done. YouGrow suggests ${THING[rule]} from ${n(to)} ${UNIT[rule]} now.${to === OWN_CUTOFF[rule] ? "" : " Connected has it, if you change your mind."}`,
  kept: `Kept as it is. YouGrow won't ask again until your team has answered ${LOOP_RULES.offerRest} more.`,
  /** The heading on Connected, and its button. */
  heading: "Numbers you changed",
  back: "Put back",
  putBack: (rule: DataSignalRule, own: number) => `${Thing(rule)} are suggested from ${n(own)} ${UNIT[rule]} again.`,
  /** The offer changed or went while the page was open. */
  changed: "That offer isn't there any more. Refresh the page to see what is waiting.",
  /** The same for Put back, where there is no offer. */
  changedBack: "That number changed since this page was opened. Refresh the page to see it.",
  failed: "Couldn't save that. Try again.",
} as const;

/** The question Review asks. */
export function offerTitle(rule: DataSignalRule, o: Pick<CutoffOffer, "from" | "to">): string {
  return o.to > o.from ? `Only suggest ${THING[rule]} with ${n(o.to)} ${UNIT[rule]} or more?` : `Suggest ${THING[rule]} from ${n(o.to)} ${UNIT[rule]} again?`;
}

/**
 * Why, and what follows, each its own line. `refresh` says articles are watched for losing clicks
 * (BLOG_FRESHNESS_ENABLED), which goes by the same suggestions.
 */
export function offerLines(rule: DataSignalRule, o: CutoffOffer, opts: { refresh?: boolean } = {}): string[] {
  const articles = rule === "losing_page" && opts.refresh;
  if (!o.above) {
    const used = o.below.of - o.below.dismissed;
    return [
      `Your team used ${used} of the ${o.below.of} smaller ones it was still shown. YouGrow suggests them from ${n(o.from)} now.`,
      ...(articles ? ["More of your articles will be due a refresh for losing clicks too."] : []),
    ];
  }
  return [
    `Your team dismissed ${o.below.dismissed} of ${o.below.of} below ${n(o.to)}, and used ${o.above.used} of ${o.above.of} above it. YouGrow suggests them from ${n(o.from)} now. 1 in ${LOOP_RULES.cutoffStillShown} of the smaller ones will still show, so this can change back.`,
    ...(articles ? ["Fewer of your articles will be due a refresh for losing clicks too."] : []),
  ];
}

/** The number in use, and YouGrow's own when it is another. */
export function cutoffLine(c: { rule: DataSignalRule; own: number; now: number }): string {
  return `${Thing(c.rule)} are suggested from ${n(c.now)} ${UNIT[c.rule]}.${c.now === c.own ? "" : ` YouGrow starts from ${n(c.own)}.`}`;
}
