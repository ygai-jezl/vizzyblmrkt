import { changedWords } from "@/lib/content/editMeasures";
import type { DraftMeasures, DraftPart, PartChange } from "@/lib/types/aiDraft";

/**
 * How the team's version of an AI draft differs from the AI's, part by part (Work task 56). Parts
 * are matched by key: one in both is kept, changed (new words) or moved (out of order with the
 * other parts both keep, words changed or not); one only in the AI's is removed; one only in the
 * team's is added. Pure.
 */

const wordsOf = (text: string): number => {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
};

/** The positions in `seq` that stay in order: one longest increasing run, as a set of indexes. */
function inOrder(seq: readonly number[]): Set<number> {
  const tails: number[] = [];
  const tailAt: number[] = [];
  const prev: number[] = new Array(seq.length).fill(-1);
  seq.forEach((v, i) => {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid]! < v) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = v;
    tailAt[lo] = i;
    prev[i] = lo > 0 ? tailAt[lo - 1]! : -1;
  });
  const out = new Set<number>();
  for (let i = tails.length ? tailAt[tails.length - 1]! : -1; i >= 0; i = prev[i]!) out.add(i);
  return out;
}

/** What happened to each part: the AI's parts in their order, then the parts the team added. */
export function partChanges(original: readonly DraftPart[], final: readonly DraftPart[]): PartChange[] {
  const finalAt = new Map(final.map((p, i) => [p.key, i] as const));
  const originalKeys = new Set(original.map((p) => p.key));
  const both = original.filter((p) => finalAt.has(p.key));
  const stays = inOrder(both.map((p) => finalAt.get(p.key)!));
  const placeInBoth = new Map(both.map((p, i) => [p.key, i] as const));
  const out: PartChange[] = [];
  for (const p of original) {
    const at = finalAt.get(p.key);
    if (at === undefined) {
      out.push({ key: p.key, kind: p.kind, state: "removed" });
      continue;
    }
    const words = changedWords(p.text, final[at]!.text);
    const moved = !stays.has(placeInBoth.get(p.key)!);
    out.push({ key: p.key, kind: p.kind, state: moved ? "moved" : words === 0 ? "kept" : "changed", ...(words > 0 ? { wordsChanged: words } : {}) });
  }
  for (const p of final) if (!originalKeys.has(p.key)) out.push({ key: p.key, kind: p.kind, state: "added" });
  return out;
}

/** The changes and their measures, from the AI's version to the team's. */
export function draftMeasures(
  original: readonly DraftPart[],
  final: readonly DraftPart[],
  o: { originalAt: string; finalAt: string; regenerations: number },
): { changes: PartChange[]; measures: DraftMeasures } {
  const changes = partChanges(original, final);
  const originalText = new Map(original.map((p) => [p.key, p.text] as const));
  const finalText = new Map(final.map((p) => [p.key, p.text] as const));
  const count = (s: PartChange["state"]) => changes.filter((c) => c.state === s).length;
  const words = original.reduce((n, p) => n + wordsOf(p.text), 0);
  const wordsChanged = changes.reduce((n, c) => {
    if (c.state === "removed") return n + wordsOf(originalText.get(c.key) ?? "");
    if (c.state === "added") return n + wordsOf(finalText.get(c.key) ?? "");
    return n + (c.wordsChanged ?? 0);
  }, 0);
  const from = Date.parse(o.originalAt);
  const to = Date.parse(o.finalAt);
  const minutesToFinal = Number.isFinite(from) && Number.isFinite(to) ? Math.max(0, Math.round((to - from) / 60_000)) : null;
  const kept = count("kept");
  return {
    changes,
    measures: {
      parts: original.length,
      kept,
      changed: count("changed"),
      moved: count("moved"),
      removed: count("removed"),
      added: count("added"),
      words,
      wordsChanged,
      wordsChangedShare: words ? Math.min(1, Math.round((wordsChanged / words) * 1000) / 1000) : wordsChanged ? 1 : 0,
      minutesToFinal,
      regenerations: o.regenerations,
      keptAsMade: kept === changes.length,
    },
  };
}
