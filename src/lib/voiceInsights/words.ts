/**
 * What people read about voice chat insights (ADR-0032), in one place so the help pages can quote
 * the screens. Client safe.
 */

/** The box in a launch's AI Conversation settings. */
export const READ_WITH_AI = {
  label: "Read voice chats with AI",
  hint: "AI sums up each finished chat, notes which of your topics came up and suggests fields for the person. Before they start, people are told AI reads the chat.",
  plan: "Off by default. Uses Voice chat insights from your plan.",
} as const;

/** The plan feature and the meter's purpose. */
export const VOICE_INSIGHTS_LABEL = "Voice chat insights";

/** The notice version the widget shows, kept with each chat held under it (decision 40). */
export const VOICE_NOTICE_VERSION = "v1";

/** Under a chat's summary on a person's page. */
export const SUMMED_UP_NOTE = "Summed up by AI from what they said.";

/** The admin's button on a chat the tick passed over or gave up on. */
export const SUM_UP_LABEL = "Sum up this chat";

/** Where a suggestion from a chat came from, on the person's page and in Review. A launch with no name, or gone: "a sign-up page". */
export function fromVoiceChat(launchName: string | null): string {
  return launchName?.trim() ? `From their voice chat on the ${launchName.trim()} sign-up page` : "From their voice chat on a sign-up page";
}

/** What Sum up this chat says when it can't, by the route's error. */
export const SUM_UP_MESSAGES = {
  not_under_notice: "This chat was saved before people were told AI reads it, so AI doesn't read it.",
  not_waiting: "This chat already has its summary.",
  not_reading: "AI doesn't read the voice chats on this sign-up page. Tick Read voice chats with AI in its settings first.",
  not_included: "Voice chat insights aren't in this brand's plan.",
  nothing_found: "AI couldn't find anything in the chat that rests on their own words. Nothing was saved.",
  failed: "AI couldn't sum up the chat just now. Try again in a minute.",
} as const;

/** The launch's What people said card. */
export const THEMES_WORDS = {
  title: "What people said",
  note: "Themes in AI's words, from each chat's summary. A person counts once a theme. Admins can open a theme to see who said it.",
  /** Before the first themes, by how many more summaries they wait for (0: due now). */
  empty: (toNext: number) =>
    toNext <= 0
      ? "No themes yet. AI is grouping these chats now, and they show here soon."
      : `No themes yet. They appear after AI sums up ${toNext} more voice ${toNext === 1 ? "chat" : "chats"} on this launch.`,
  /** After a build that found none. */
  none: (toNext: number) =>
    toNext <= 0
      ? "AI found nothing several people said alike yet. It looks again soon."
      : `AI found nothing several people said alike yet. It looks again after ${toNext} more ${toNext === 1 ? "chat" : "chats"}.`,
  from: (chats: number) => `From ${chats} voice ${chats === 1 ? "chat" : "chats"}`,
  showAll: (count: number) => `Show all ${count}`,
  openFailed: "Couldn't load who is in this theme. Try again in a minute.",
} as const;

/** The search kind's name, for admins. */
export const VOICE_CHAT_KIND_LABEL = "Voice chat";
