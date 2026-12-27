import type { WhatsNewDraftPull, WhatsNewKind } from "@/lib/types/whatsNew";

/**
 * A person's ticks and kinds on the What's new card before Draft again uses them (Work task 54):
 * only what differs from what the draft shows, so putting one back leaves nothing waiting. While
 * any wait, Approve is held back, because the section it would approve was written without them.
 * Pure and client safe.
 */

export type Ticks = Record<string, "in" | "out">;
export type Kinds = Record<string, WhatsNewKind>;

function without<T>(all: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(all).filter(([k]) => k !== key));
}

/** The waiting ticks once a person ticks one pull request on or off. */
export function withTick(ticks: Ticks, pull: Pick<WhatsNewDraftPull, "key" | "written">, on: boolean): Ticks {
  const rest = without(ticks, pull.key);
  return on === pull.written ? rest : { ...rest, [pull.key]: on ? "in" : "out" };
}

/** The waiting kinds once a person picks a kind for one pull request. */
export function withKind(kinds: Kinds, pull: Pick<WhatsNewDraftPull, "key" | "kind">, kind: WhatsNewKind): Kinds {
  const rest = without(kinds, pull.key);
  return kind === pull.kind ? rest : { ...rest, [pull.key]: kind };
}

/** Whether any tick or kind waits for Draft again. */
export function choicesWait(ticks: Ticks, kinds: Kinds): boolean {
  return Object.keys(ticks).length + Object.keys(kinds).length > 0;
}
