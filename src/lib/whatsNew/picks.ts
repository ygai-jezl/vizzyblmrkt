import type { WhatsNewDraft, WhatsNewDraftPull, WhatsNewKind } from "@/lib/types/whatsNew";

/**
 * Which pull requests a What's new draft writes about: what YouGrow does with no one's tick, and
 * what a person chose instead (Work task 54). The writer (./write.ts) and the draft (./draft.ts) use
 * the first; the ticks a person changed are what the next draft's sorting learns from
 * (src/lib/loops/editLoops/whatsNewPicks.ts), and what approving a draft counts. Pure.
 */

/** Whether a pull request's kind alone has it written about: a feature or an improvement. */
export const writtenByKind = (kind: WhatsNewKind): boolean => kind === "feature" || kind === "improvement";

/**
 * Whether a pull request is written about by default: never one that ships turned off, then what
 * was learned from the team's ticks where it goes the other way (`pick`, set by ./analyse.ts), then
 * its kind.
 */
export function writtenByDefault(v: { kind: WhatsNewKind; off: boolean; pick?: "in" | "out" }): boolean {
  if (v.off) return false;
  return v.pick ? v.pick === "in" : writtenByKind(v.kind);
}

/** Whether the sorter gave no answer for a pull request, by its reason, so what it is isn't known. */
export const isUnanswered = (reason: string | null | undefined): boolean => reason === "no_answer" || reason === "ai_unavailable";

/** The pull requests that wait by a fixed rule on a draft, by key: the ones that ship turned off, and the ones grouped with them. */
export function waitingOn(draft: Partial<Pick<WhatsNewDraft, "pulls" | "groups">>): Set<string> {
  const off = new Set((draft.pulls ?? []).filter((p) => p.off).map((p) => p.key));
  return new Set([...off, ...(draft.groups ?? []).flatMap((g) => (g.keys.some((k) => off.has(k)) ? g.keys : []))]);
}

/** One pull request on a draft, in or out before a person touched it and in the draft as it is. */
export interface PickRow {
  pull: WhatsNewDraftPull;
  /** Written about with no tick: the default it had, learned or not, or the rule for the kind a person gave it. */
  before: boolean;
  /** Written about in this draft. */
  after: boolean;
  /** A person's tick made the difference. */
  changed: boolean;
}

/**
 * The pull requests on a draft whose being in or out is a choice someone could learn from, in the
 * draft's order. Left out:
 *
 * - one with no default kept (PICKS_KEPT_ENABLED), or that fixed rules sorted or left past the
 *   sorter's limit: the sorter never reads those, so nothing learned could reach them. Nor one it
 *   gave no answer for, as what it is isn't known;
 * - one that says it ships turned off, and the ones grouped with it: they wait by a fixed rule,
 *   and a tick there says it's on now;
 * - one whose line a person took out of the section: what a line says is another loop's to learn.
 *
 * A kind a person set is a fact, so the default beside their tick is the rule for that kind.
 */
export function pickRows(draft: Picked): PickRow[] {
  return sorted(draft).flatMap((pull) => {
    if (pull.byDefault === undefined) return [];
    const before = pull.sortedBy === "person" ? writtenByDefault(pull) : pull.byDefault;
    const after = pull.written;
    return [{ pull, before, after, changed: before !== after && pull.ticked === (after ? "in" : "out") }];
  });
}

type Picked = Pick<WhatsNewDraft, "pulls" | "groups" | "ai" | "lines">;

/** The pull requests the sorter put in or out itself, whose line, if they have one, nobody took out. */
function sorted(draft: Picked): WhatsNewDraftPull[] {
  const waits = waitingOn(draft);
  const inLines = new Set((draft.lines ?? []).flatMap((l) => l.pulls ?? []));
  const takenOut = new Set((draft.ai ?? []).flatMap((l) => l.pulls ?? []).filter((k) => !inLines.has(k)));
  return (draft.pulls ?? []).filter((p) => p.sortedBy !== "code" && !isUnanswered(p.reason) && !waits.has(p.key) && !takenOut.has(p.key));
}

/**
 * How many of a draft's ticks go against the sorting, for what approving it counts: none means it was
 * taken as offered. One that goes against this draft's own sorting alone (`overruled`) is one too,
 * though what it was chosen over isn't known, so it teaches nothing.
 */
export function changedTicks(draft: Picked): number {
  return pickRows(draft).filter((r) => r.changed).length + sorted(draft).filter((p) => p.byDefault === undefined && p.overruled).length;
}
