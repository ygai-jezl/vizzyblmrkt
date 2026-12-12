/**
 * Switches and settings for Vizzy's chats. Pure and client safe (no server imports): the help pages
 * read them on the server, and the How to drawer is told them by the admin shell.
 */

/** How long a chat is kept when VIZZY_CHAT_DAYS is unset or unreadable. */
export const DEFAULT_VIZZY_CHAT_DAYS = 180;

/**
 * The most VIZZY_CHAT_DAYS can be: Google's own default. Longer would keep a chat past what it
 * keeps without the switch, which defeats it.
 */
export const MAX_VIZZY_CHAT_DAYS = 365;

/**
 * Vizzy's chats are deleted VIZZY_CHAT_DAYS days after they start (ADR-0035): each new chat is made
 * with its expiry, and a turn never runs without a chat of our own. Off = chats keep Google's
 * default of 365 days, as before.
 */
export function isVizzyChatExpiryEnabled(): boolean {
  return process.env.VIZZY_CHAT_EXPIRY_ENABLED === "true";
}

/**
 * Each Vizzy chat turn is counted for its brand by the version of Vizzy that answered it, in the
 * brand's own `vw:` week in loop_days (src/lib/agents/vizzyTrace.ts): its outcome, the hashes of
 * Vizzy's prompt and code, the models, helpers and tools it used and the tokens, with no words and
 * no person. Off = the chat counts nothing of this, as before.
 */
export function isVizzyTraceEnabled(): boolean {
  return process.env.VIZZY_TRACE_ENABLED === "true";
}

/**
 * The inputs (src/lib/agents/inputs.ts): which brand facts, notes, learned items and other ids each
 * Vizzy answer and each article draft used, kept in the brand's region by id, never words, and gone
 * 400 days after last use. Vizzy's turns also need VIZZY_TRACE_ENABLED on, to read the stamps.
 * Off = nothing is kept and no reply, envelope or stamp changes, as before.
 */
export function isStampInputsEnabled(): boolean {
  return process.env.STAMP_INPUTS_ENABLED === "true";
}

/** VIZZY_CHAT_DAYS as whole days from 1 to 365: 180 when unset or not a number, and 365 above that. */
export function vizzyChatDays(raw: string | undefined = process.env.VIZZY_CHAT_DAYS): number {
  const n = Number(raw?.trim());
  if (!raw?.trim() || !Number.isFinite(n)) return DEFAULT_VIZZY_CHAT_DAYS;
  return Math.min(MAX_VIZZY_CHAT_DAYS, Math.max(1, Math.floor(n)));
}

/** "180 days", "1 day": the days a chat is kept, as the help pages say them. */
export function chatDaysWords(days: number): string {
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** The days a chat is kept while the switch is on; null while it is off. */
export function vizzyChatExpiryDays(): number | null {
  return isVizzyChatExpiryEnabled() ? vizzyChatDays() : null;
}
