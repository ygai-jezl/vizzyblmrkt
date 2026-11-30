import { isSearchIndexEnabled } from "@/lib/search/flags";

/**
 * Voice chat insights (ADR-0032): what AI reads from a sign-up voice chat, for a launch that ticked
 * Read voice chats with AI. Each switch is read here only. Off, everything is as before: no notice,
 * no reading, nothing shown.
 */

/** A summary of each chat saved under the notice, and the fields it suggests while Vizzy's field suggestions are on. */
export function isVoiceInsightsEnabled(): boolean {
  return process.env.VOICE_INSIGHTS_ENABLED === "true";
}

/** What people said across a launch: themes rebuilt from the summaries (needs VOICE_INSIGHTS_ENABLED). */
export function isVoiceInsightsThemesEnabled(): boolean {
  return isVoiceInsightsEnabled() && process.env.VOICE_INSIGHTS_THEMES_ENABLED === "true";
}

/** Voice chats as a brand search kind, for admins only (needs VOICE_INSIGHTS_ENABLED and SEARCH_INDEX_ENABLED). */
export function isSearchKindVoiceChatEnabled(): boolean {
  return isVoiceInsightsEnabled() && isSearchIndexEnabled() && process.env.SEARCH_KIND_VOICE_CHAT_ENABLED === "true";
}
