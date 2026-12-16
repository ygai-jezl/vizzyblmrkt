import { RELEASE_SWITCH_SOFT_LIMIT, SWITCH_LIST, type ListedSwitch } from "@/lib/switches/names";
import type { RetroSignal } from "./types";
import { dayWords, fitLine, listWords } from "./words";

/**
 * The weekly retro's reading of the switch list (ADR-0048), pure: src/lib/switches/switches.json as
 * the code this copy runs has it, so only public code and no data.
 *
 * - `switches_due`, a line for whoever maintains that code: every release switch past its review
 *   date, the 5 oldest named by day, and, past the soft limit, how many release switches the list
 *   holds. No line when neither.
 */
export function switchesWeek(today: string, list: readonly ListedSwitch[] = SWITCH_LIST): RetroSignal[] {
  const release = list.filter((s) => s.kind === "release");
  const due = release
    .filter((s): s is ListedSwitch & { review: string } => typeof s.review === "string" && s.review < today)
    .sort((a, b) => a.review.localeCompare(b.review) || a.name.localeCompare(b.name));
  const over = release.length > RELEASE_SWITCH_SOFT_LIMIT;
  if (!due.length && !over) return [];

  const parts: string[] = [];
  if (due.length) {
    const oldest = due.slice(0, 5);
    // Named by day: "LISTS_ENABLED and LISTS_VIZZY_ENABLED (15 Jan), WORK_ENABLED (17 Jan)".
    const byDay = new Map<string, string[]>();
    for (const s of oldest) byDay.set(s.review, [...(byDay.get(s.review) ?? []), s.name]);
    const named = [...byDay.entries()].map(([day, names]) => `${listWords(names)} (${dayWords(day)})`);
    const more = due.length - oldest.length;
    const one = due.length === 1;
    parts.push(
      `${due.length} release ${one ? "switch" : "switches"} in the code this copy runs ${one ? "is" : "are"} past ${one ? "its" : "their"} review date, for whoever maintains that code: ${more ? `${named.join(", ")}, and ${more} more` : listWords(named)}.`,
    );
  }
  if (over) parts.push(`The code has ${release.length} release switches, over the soft limit of ${RELEASE_SWITCH_SOFT_LIMIT}: retire the ones that are on wherever they should be.`);

  return [
    {
      signal: "switches_due",
      family: "registry",
      key: "switches_due",
      words: fitLine(parts.join(" ")),
      refs: [],
      who: [],
      value: due.length,
      cells: [],
      fires: false,
    },
  ];
}
