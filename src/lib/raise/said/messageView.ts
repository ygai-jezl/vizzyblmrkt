/**
 * Messages to a person as the Intro panel, the timeline and Vizzy show them (pure and client safe).
 * The list is newest first. With RAISE_MESSAGE_HISTORY_ENABLED the oldest is their first message and
 * the rest are follow-ups; without it only the newest 10 intros with words were kept, so none is
 * called the first.
 */

export type MessageChannel = "email" | "linkedin";

/** What a stored message or a kept intro holds that a view needs. */
export interface MessageLike {
  id?: string;
  channel: MessageChannel | null;
  subject: string;
  body: string;
  privacyLine: string | null;
  drafted: boolean;
  edited: boolean | null;
  at: string;
}

/** One message as the panel lists it. */
export interface SentMessageView {
  id: string;
  channel: MessageChannel | null;
  subject: string;
  body: string;
  privacyLine: string | null;
  drafted: boolean;
  /** Changed from the words offered; null when no words were kept. */
  edited: boolean | null;
  at: string;
  /** Their first message: the oldest kept, with the history on. */
  first: boolean;
}

/** Whether a message kept its words. */
export const hasWords = (m: Pick<MessageLike, "body">): boolean => m.body.trim().length > 0;

/** The list as the panel shows it, newest first, the oldest marked first when the history is on. Pure. */
export function sentViews(newestFirst: readonly MessageLike[], history: boolean): SentMessageView[] {
  const last = newestFirst.length - 1;
  return newestFirst.map((m, i) => ({
    id: m.id ?? `at:${m.at}:${i}`,
    channel: m.channel,
    subject: m.subject,
    body: m.body,
    privacyLine: m.privacyLine,
    drafted: m.drafted,
    edited: m.edited,
    at: m.at,
    first: history && i === last,
  }));
}

/** Their first message and how many follow-ups came after it, or null with none. Needs the whole list, newest first. Pure. */
export function messageSummary(newestFirst: readonly Pick<MessageLike, "channel" | "at">[]): { first: { at: string; channel: MessageChannel | null }; followUps: number; last: { at: string; channel: MessageChannel | null } } | null {
  if (!newestFirst.length) return null;
  const first = newestFirst[newestFirst.length - 1]!;
  const last = newestFirst[0]!;
  return { first: { at: first.at, channel: first.channel }, followUps: newestFirst.length - 1, last: { at: last.at, channel: last.channel } };
}
