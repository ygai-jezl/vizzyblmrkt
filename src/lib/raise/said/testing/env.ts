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
