/**
 * What a stage means on a board (piece E): not started yet (open), in play (active), won, or out
 * (passed). Lists and the investor and funding board share these four, so a board reads its columns
 * the same way whichever it is. The investor board works its role out from a stage's preset
 * (stageRole in src/lib/raise/pipeline/presets.ts); a list keeps the role on each stage, as the team
 * set it in List settings.
 *
 * Pure: no imports, so client components and the raise kit can read it.
 */

export const STAGE_ROLES = ["open", "active", "won", "passed"] as const;
export type StageRole = (typeof STAGE_ROLES)[number];

export function isStageRole(v: unknown): v is StageRole {
  return typeof v === "string" && (STAGE_ROLES as readonly string[]).includes(v);
}

/** Each role in the words List settings and the board show. */
export const STAGE_ROLE_LABEL: Record<StageRole, string> = {
  open: "Not started",
  active: "In play",
  won: "Won",
  passed: "Out",
};

/** Days in a stage after which a card counts as sitting there a while (the index's stale count). */
export const STALE_DAYS = 14;

/** Whether a role is still in play: a card there can sit too long. Won and out are where cards end. */
export function staysOpen(role: StageRole): boolean {
  return role === "open" || role === "active";
}
