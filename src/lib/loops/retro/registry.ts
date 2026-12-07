import { kindLabel } from "../reasonWords";
import { decisionKind, LOOPS, type Decision, type DecisionKind, type LoopKind } from "../registry";
import { RETRO_LIMITS, type RetroRef, type RetroRegistry, type RetroSignal } from "./types";
import { dayWords, fitLine, listWords } from "./words";

/**
 * The weekly retro's reading of the learning registry (learning loops step 6, section 5 of the
 * plan), pure: LOOPS in src/lib/loops/registry.ts, as the code this copy runs has it. The standalone
 * build ships no source, so the retro compares the registry with last week's entry (its gap keys)
 * rather than with the code.
 *
 * - `gaps_due`, a line until a read gives file paths with no code (6c): every gap past its revisit
 *   date, for whoever maintains the code this copy runs, the 5 oldest named. The registry test
 *   leaves past dates to the retro ("a past date is fine (the retro lists it)").
 * - `registry_changed`: lines that became a gap, or stopped being one, since last week's entry.
 */

const KEY = /^[a-z][a-z0-9_.]{0,63}$/;
const DECIDES: Record<DecisionKind, string> = { learns: "learns", fleet: "is counted only", own: "learns its own way", none: "never learns", gap: "is a gap" };

const lines = (): Array<[LoopKind, Decision]> => Object.entries(LOOPS) as Array<[LoopKind, Decision]>;
const lineRef = (k: string): RetroRef => ({ kind: "loop_line", ref: k });

/** The registry's week: counts by decision, gaps past their date and every gap's key; and its two lines. `today` is YYYY-MM-DD. */
export function registryWeek(today: string, lastGapKeys: readonly string[] | null): { registry: RetroRegistry; signals: RetroSignal[] } {
  const byDecision = { learns: 0, fleet: 0, own: 0, none: 0, gap: 0 };
  const gaps: Array<{ key: LoopKind; revisit: string }> = [];
  for (const [key, d] of lines()) {
    byDecision[decisionKind(d)] += 1;
    if ("gap" in d) gaps.push({ key, revisit: d.revisit });
  }
  const gapKeys = gaps
    .map((g) => g.key)
    .filter((k) => KEY.test(k))
    .sort()
    .slice(0, RETRO_LIMITS.gapKeys);
  const due = gaps.filter((g) => g.revisit < today).sort((a, b) => a.revisit.localeCompare(b.revisit) || a.key.localeCompare(b.key));
  const signals: RetroSignal[] = [];
  if (due.length) {
    const oldest = due.slice(0, 5);
    // Named by date: "Image style suggestion and Image style used (31 Jan), Your next action order (26 Feb)".
    const byDay = new Map<string, string[]>();
    for (const g of oldest) byDay.set(g.revisit, [...(byDay.get(g.revisit) ?? []), kindLabel(g.key)]);
    const named = [...byDay.entries()].map(([day, labels]) => `${listWords(labels)} (${dayWords(day)})`);
    const more = due.length - oldest.length;
    signals.push({
      signal: "gaps_due",
      family: "registry",
      key: "gaps_due",
      words: fitLine(
        `${due.length} learning ${due.length === 1 ? "gap" : "gaps"} in the code this copy runs ${due.length === 1 ? "is" : "are"} past ${due.length === 1 ? "its" : "their"} date, for whoever maintains that code: ${more ? `${named.join(", ")}, and ${more} more` : listWords(named)}.`,
      ),
      refs: oldest.map((g) => lineRef(g.key)),
      who: [],
      value: due.length,
      cells: [],
      fires: false,
    });
  }
  if (lastGapKeys) {
    const was = new Set<string>(lastGapKeys);
    const now = new Set<string>(gapKeys);
    const changes: Array<{ key: string; words: string }> = [];
    for (const k of gapKeys) if (!was.has(k)) changes.push({ key: k, words: `${kindLabel(k)} became a gap` });
    for (const k of lastGapKeys) {
      if (now.has(k)) continue;
      const d = (LOOPS as Record<string, Decision | undefined>)[k];
      changes.push({ key: k, words: d ? `${kindLabel(k)} now ${DECIDES[decisionKind(d)]}` : `a line that was a gap is no longer in the registry` });
    }
    const shown = changes.slice(0, 5);
    const more = changes.length - shown.length;
    signals.push({
      signal: "registry_changed",
      family: "registry",
      key: "registry_changed",
      words: fitLine(`Lines that changed since last week: ${changes.length ? `${listWords(shown.map((c) => c.words))}${more ? `, and ${more} more` : ""}` : "none"}.`),
      refs: shown.filter((c) => KEY.test(c.key)).map((c) => lineRef(c.key)),
      who: [],
      value: changes.length,
      cells: [],
      fires: false,
    });
  }
  return { registry: { byDecision, gapsDue: due.length, gapKeys }, signals };
}
