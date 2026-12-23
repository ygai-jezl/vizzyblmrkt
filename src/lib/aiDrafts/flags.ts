/**
 * Keep each AI draft beside the version the team finally used, with what changed, and count it
 * kept or edited (Work task 56). Off = nothing is kept, and every path works exactly as before.
 */
export function isAiDraftsKeptEnabled(): boolean {
  return process.env.AI_DRAFTS_KEPT_ENABLED === "true";
}
