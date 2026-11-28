/**
 * Work (ADR-0020): one list of tasks across the organisation's brands and regions, and a daily
 * log. Off = nothing changes: no Work in the sidebar or ⌘K, no Work sections in Review, and the
 * Work pages and routes answer 404. Server only: the admin layout reads it and passes the answer
 * down, so changing it needs no new build.
 *
 * What Work keeps on its own (a take up of an empty organisation id erasing its leftover Work, and
 * a brand move taking its tasks along) runs whatever this says, as connectors' housekeeping does.
 */
export function isWorkEnabled(): boolean {
  return process.env.WORK_ENABLED === "true";
}

/**
 * Vizzy's Work tools (get_work, suggest_work_task, draft_work_log, draft_work_decision) and the Ask
 * Vizzy starters on Work. Needs WORK_ENABLED, and a Vizzy deploy with the tools. Off, the agent
 * route answers that Work isn't switched on.
 */
export function isWorkVizzyEnabled(): boolean {
  return isWorkEnabled() && process.env.WORK_VIZZY_ENABLED === "true";
}

/**
 * Work keys (K's Work slice): a person's key for their coding agent or a script, the keys page, and
 * later the Work MCP server and REST reads that take one. Needs WORK_ENABLED. Server only. Off, the
 * keys routes answer 404 and no key is accepted; keys already made are kept and work again when it
 * is turned back on, unless revoked or expired.
 */
export function isWorkKeysEnabled(): boolean {
  return isWorkEnabled() && process.env.WORK_KEYS_ENABLED === "true";
}
