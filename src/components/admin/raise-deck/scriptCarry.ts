import type { DeckView } from "@/lib/raise/docs/adminApi";
import type { ScriptView } from "@/lib/raise/docs/scriptView";

const keyOf = (list: readonly ScriptView[] | null): string => (list ?? []).map((s) => `${s.minutes}:${s.at}:${s.fromVersion}`).join("|");

/**
 * Pitch scripts (RAISE_SCRIPTS_ENABLED) from a read of the same deck version: a script never
 * changes the deck's version, so a script Vizzy writes in the chat arrives as the same version with
 * new scripts. Take only those, which leaves the slides and any unsaved changes on the page alone.
 * The same view back when nothing changed, so the page doesn't draw again. Pure and client safe.
 */
export function withScriptsFrom(prev: DeckView, next: DeckView): DeckView {
  if (next.version !== prev.version) return prev;
  if (keyOf(prev.scripts) === keyOf(next.scripts) && (prev.scripts === null) === (next.scripts === null) && prev.canScript === next.canScript) return prev;
  return { ...prev, scripts: next.scripts, canScript: next.canScript };
}
