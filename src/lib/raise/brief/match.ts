import type { Verdict } from "./phrases";

/**
 * Which of a brand's own investors fit what it is raising (RAISE_BRIEF_ENABLED), from what each
 * firm's list says beside each answer (judge.ts). Its round or its sector has to fit, and nothing may
 * rule it out. There is no score and nobody is best: firms whose list answers more of the filters come
 * first, then the newest. A founder can leave a filter out, so the panel sorts the firms again here.
 * Pure and client safe.
 */

export const FILTERS = ["round", "sector", "country", "cheque", "idea"] as const;
export type FilterKey = (typeof FILTERS)[number];

/** What a firm's list says beside one answer. */
export interface Check {
  verdict: Verdict;
  /** The words to show for it, or null when the list says nothing. */
  says: string | null;
}
/** A filter the brand's answers don't ask about isn't there. */
export type Checks = Readonly<Partial<Record<FilterKey, Check>>>;

export interface Judged {
  name: string;
  checks: Checks;
  /** Someone there has been written to. */
  written: boolean;
  /** When the firm was added, ISO, or null when nobody kept it. */
  addedAt: string | null;
}

export interface Sorted<T> {
  /** The filters at least one firm's list answers. The others would do nothing, so they aren't shown. */
  shown: FilterKey[];
  /** No firm's list says which rounds or sectors it backs, so none can match. */
  silent: boolean;
  /** Every firm, once: those that fit and nobody has written to, those that fit and somebody has, those whose list doesn't say, and those ruled out. */
  matches: T[];
  written: T[];
  unsaid: T[];
  out: T[];
  /** When nothing fits: the one filter to leave out that lets the most fit, and how many. */
  without: { filter: FilterKey; fit: number } | null;
}

/** The two one of which has to fit. */
export const HAS_TO: readonly FilterKey[] = ["round", "sector"];

const verdict = (checks: Checks, k: FilterKey): Verdict => checks[k]?.verdict ?? "unknown";

/** Of the filters in use, those one of which has to fit. With round and sector both left out, any of the rest will do. */
export function deciding(on: readonly FilterKey[]): readonly FilterKey[] {
  const must = on.filter((k) => HAS_TO.includes(k));
  return must.length ? must : on;
}

/** Whether a firm fits the filters in use. With none in use every firm does. */
function fitOf(checks: Checks, on: readonly FilterKey[]): Verdict {
  if (on.some((k) => verdict(checks, k) === "out")) return "out";
  return !on.length || deciding(on).some((k) => verdict(checks, k) === "fits") ? "fits" : "unknown";
}

/** The filters tried without one, the least telling first, so it is the one named when two let as many fit. */
const LEAVE_OUT: readonly FilterKey[] = ["idea", "cheque", "country", "sector", "round"];

/** A brand's firms, sorted by the filters in use: those it shows, less the ones the founder left out. */
export function sortFirms<T extends Judged>(firms: readonly T[], left: ReadonlySet<FilterKey> = new Set()): Sorted<T> {
  const shown = FILTERS.filter((k) => firms.some((f) => verdict(f.checks, k) !== "unknown"));
  const out: Sorted<T> = { shown, silent: firms.length > 0 && !shown.some((k) => HAS_TO.includes(k)), matches: [], written: [], unsaid: [], out: [], without: null };
  const on = shown.filter((k) => !left.has(k));
  const answers = (f: T) => on.filter((k) => verdict(f.checks, k) !== "unknown").length;
  const inOrder = [...firms].sort((a, b) => answers(b) - answers(a) || (b.addedAt ?? "").localeCompare(a.addedAt ?? "") || a.name.localeCompare(b.name, "en"));
  for (const f of inOrder) {
    const fit = out.silent ? "unknown" : fitOf(f.checks, on);
    (fit === "out" ? out.out : fit === "unknown" ? out.unsaid : f.written ? out.written : out.matches).push(f);
  }
  if (!out.silent && firms.length && !out.matches.length && !out.written.length && on.length > 1) {
    for (const filter of LEAVE_OUT.filter((k) => on.includes(k))) {
      const rest = on.filter((k) => k !== filter);
      const fit = firms.filter((f) => !f.written && fitOf(f.checks, rest) === "fits").length;
      if (fit > (out.without?.fit ?? 0)) out.without = { filter, fit };
    }
  }
  return out;
}
