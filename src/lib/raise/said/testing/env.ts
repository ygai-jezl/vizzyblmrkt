import { vi } from "vitest";

/** Every switch What investors said needs (RAISE_REASONS_ENABLED and the board's and the kit's), for tests. */
export const REASONS_SWITCHES = [
  "AUDIENCE_PERSON_LINKS_ENABLED",
  "AUDIENCE_ONE_VIEW_ENABLED",
  "ONTOLOGY_PERSON_IDS_ENABLED",
  "AUDIENCE_FIELDS_ENABLED",
  "RAISE_PIPELINE_ENABLED",
  "RAISE_KIT_ENABLED",
  "RAISE_REASONS_ENABLED",
] as const;

export function reasonsOn(extra: readonly string[] = []): void {
  for (const k of [...REASONS_SWITCHES, ...extra]) vi.stubEnv(k, "true");
}

/** Every switch intro learning needs (RAISE_INTRO_LEARNING_ENABLED, Work task 32 piece 2), for tests. */
export const INTRO_LEARNING_SWITCHES = ["RAISE_INTRO_KEEP_ENABLED", "RAISE_MESSAGE_HISTORY_ENABLED", "LOOPS_ENABLED", "RAISE_INTRO_LEARNING_ENABLED"] as const;

export function introLearningOn(extra: readonly string[] = []): void {
  reasonsOn([...INTRO_LEARNING_SWITCHES, ...extra]);
}
