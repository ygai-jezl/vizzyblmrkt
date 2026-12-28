/**
 * Messages to a person as the Intro panel, the timeline and Vizzy show them (pure and client safe).
 * The list is newest first. With RAISE_MESSAGE_HISTORY_ENABLED and a whole history (nothing went to
 * them before the oldest, as far as their record shows) the oldest is their first message and the
 * rest are follow-ups; otherwise none is called the first, and the list says when it starts.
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
  /** Sent to whoever Route in named, asking for an intro, never to this person. Absent when nothing says (one kept before this was). */
  toIntroducer?: boolean;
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
  /** Their first message: the oldest, when their history is whole. */
  first: boolean;
  toIntroducer?: boolean;
}

/** Whether a message kept its words. */
export const hasWords = (m: Pick<MessageLike, "body">): boolean => m.body.trim().length > 0;

/** The words ask someone for this person: "introduce me to Jo", "pass this on to Jo". A message to Jo has no "to Jo" in it. */
function asksForThem(body: string, firstName: string | null | undefined): boolean {
  if (/\b(?:introduce (?:me|us)|intro(?:duction)?) to (?!your\b|any|some|who|the right\b)/i.test(body)) return true;
  const name = firstName?.trim();
  return !!name && new RegExp(`\\b(?:to|with|reach|know|knows) ${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(body);
}

/**
 * The messages this person got themselves, which are the ones a follow-up is about: not a note asking
 * someone else for the intro. One kept before messages said who they went to is taken to be theirs,
 * unless its own words ask someone for them. A privacy line only ever goes to the investor.
 */
export const toThem = <T extends Pick<MessageLike, "toIntroducer" | "body" | "privacyLine">>(messages: readonly T[], firstName: string | null | undefined): T[] =>
  messages.filter((m) => !(m.toIntroducer ?? (!m.privacyLine && asksForThem(m.body, firstName))));

/** Whether a message kept went this way: an email to reply to, or a LinkedIn request they may have accepted. */
export const wentBy = (messages: readonly Pick<MessageLike, "channel">[], channel: MessageChannel): boolean => messages.some((m) => m.channel === channel);

/** The list as the panel shows it, newest first, the oldest marked first when the history is whole. Pure. */
export function sentViews(newestFirst: readonly MessageLike[], complete: boolean): SentMessageView[] {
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
    first: complete && i === last,
    ...(m.toIntroducer === undefined ? {} : { toIntroducer: m.toIntroducer }),
  }));
}

/** One end of the list: when, and how it went. */
export interface MessageEnd {
  at: string;
  channel: MessageChannel | null;
}

/**
 * The list in a line's worth: with a whole history, their first message and the follow-ups after
 * it; otherwise how many were kept and since when. Null with none. Needs the whole list, newest
 * first. Pure.
 */
export function messageSummary(
  newestFirst: readonly Pick<MessageLike, "channel" | "at">[],
  complete: boolean,
): ({ complete: true; first: MessageEnd; followUps: number } | { complete: false; since: string; count: number }) & { last: MessageEnd } | null {
  if (!newestFirst.length) return null;
  const oldest = newestFirst[newestFirst.length - 1]!;
  const last = { at: newestFirst[0]!.at, channel: newestFirst[0]!.channel };
  return complete
    ? { complete: true, first: { at: oldest.at, channel: oldest.channel }, followUps: newestFirst.length - 1, last }
    : { complete: false, since: oldest.at, count: newestFirst.length, last };
}
