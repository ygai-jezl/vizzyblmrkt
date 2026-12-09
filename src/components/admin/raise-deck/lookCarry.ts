import type { DeckView } from "@/lib/raise/docs/adminApi";

/**
 * Which looks land (RAISE_LOOK_RESULTS_ENABLED): each look's line is counted on opening the deck's
 * page only, so a save, a look change or a refresh answers without it. Keep each choice's line from
 * the view on screen, by look key, unless the next view brings its own. Pure and client safe.
 */
export function carryLookResults(prev: DeckView, next: DeckView): DeckView {
  if (!next.look || !prev.look) return next;
  const before = new Map(prev.look.choices.flatMap((c) => (c.result ? [[c.key, c.result] as const] : [])));
  if (!before.size || next.look.choices.some((c) => c.result)) return next;
  return { ...next, look: { ...next.look, choices: next.look.choices.map((c) => (before.has(c.key) ? { ...c, result: before.get(c.key) } : c)) } };
}
