import type { ProfileKey } from "@/lib/types/businessProfile";

/**
 * How a Talk with Vizzy call keeps moving (ONBOARDING_VOICE_ENABLED). The native audio model can
 * end a turn on "Got it." right after a silent note, then wait for the founder to speak. Two small
 * rules in the browser (useVoiceCall.ts) carry it on to the next topic to ask. Pure and client safe.
 *
 * 1. A note's answer waits for the end of Vizzy's turn. A turn that asked something (a question,
 *    or a request such as "Tell me about it") answers it SILENT, which only adds it to what Vizzy
 *    knows. Any other turn waits until its voice has played out and the call stayed quiet for
 *    SETTLE_MS, and is judged again with any late words. A short acknowledgement then answers
 *    WHEN_IDLE with the topics to ask, which asks Vizzy to speak again; anything else SILENT.
 *    A sound from the founder in that time answers SILENT: they have the floor.
 * 2. After a turn that asked nothing, quiet on both sides sends one [Continue] message with the
 *    topics to ask: after NUDGE_SECONDS for an acknowledgement, LONG_NUDGE_SECONDS for a longer
 *    turn (it may be a request the rule can't see), at most MAX_NUDGES times a call.
 *
 * Neither runs once Vizzy is wrapping up ([Time], or its finish_call).
 */

/** Quiet this long after an acknowledgement, and Vizzy is asked to carry on. */
export const NUDGE_SECONDS = 4;
/** Quiet this long after a longer turn with no question, and Vizzy is asked to carry on. */
export const LONG_NUDGE_SECONDS = 8;
/** The most [Continue] messages in one call. */
export const MAX_NUDGES = 3;
/** Quiet this long after Vizzy's voice stops before its turn is judged and its notes go back. */
export const SETTLE_MS = 1_200;
/** A turn this many words or fewer, with no question, is an acknowledgement ("Got it, a small team."). */
export const ACK_WORDS = 8;
/** The microphone's level (RMS, 0 to 1) that counts as the founder making a sound. */
export const FOUNDER_SOUND_LEVEL = 0.02;
/** Starts the message that asks Vizzy to carry on (its instruction says what it means). Never in the transcript. */
export const CONTINUE_PREFIX = "[Continue]";

/** "[Continue] Open topics: stage, want". */
export function continueMessage(topics: readonly ProfileKey[]): string {
  return `${CONTINUE_PREFIX} Open topics: ${topics.join(", ")}`;
}

/** Whether a microphone level is the founder making a sound. */
export function isFounderSound(level: number): boolean {
  return Number.isFinite(level) && level >= FOUNDER_SOUND_LEVEL;
}

/**
 * Question marks as the transcription writes them: Latin, full width (Chinese, Japanese), Arabic,
 * Greek, Armenian, Ethiopic, the small and vertical forms, the reversed one and the interrobangs.
 */
const QUESTION_MARK = /[?\uff1f\u061f\u037e\u055e\u1367\ufe56\ufe16\u2e2e\u203d\u2047\u2048\u2049]/u;
/** What follows the last word and says nothing about it: spaces, punctuation, symbols and emoji ("?!", "?…", "?" and a smiley). */
const TAIL = /[\s\p{P}\p{S}\u200d\ufe0f\u20e3]+$/u;
/** Greek writes its question mark as a semicolon, which normalising text turns into ";". */
const GREEK = /\p{Script=Greek}/u;
/** Words that make a question with a full stop or none: Japanese か, Chinese 吗, Korean 까. */
const QUESTION_ENDINGS = new Set(["\u304b", "\u5417", "\u55ce", "\uae4c"]);
/** Armenian puts its question mark inside the word it asks about. */
const ARMENIAN_QUESTION = "\u055e";
/** Where a sentence ends, to find the last one. */
const SENTENCE_END = /[.!?;\u3002\uff01\uff1f\u061f\u0589\u06d4\u0964\u1362\u1367\u2026]/gu;
/** Scripts that write no question mark at all, so a question can't be told from a statement. */
const NO_QUESTION_MARK = /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}]/u;
/** Asking without a question mark, in English: "Tell me a bit about it.", "Take your time." */
const INVITES = /\b(tell me|talk me through|walk me through|say more|go on|go ahead|take your time|keep going|no rush|love to hear)\b/iu;

function lastSentence(body: string): string {
  let from = 0;
  for (const m of body.matchAll(SENTENCE_END)) from = m.index + m[0].length;
  return body.slice(from);
}

/** Whether what Vizzy said ends on a question, in any script that marks one. */
export function endsWithQuestion(text: string): boolean {
  const tail = TAIL.exec(text)?.[0] ?? "";
  const body = text.slice(0, text.length - tail.length);
  if (QUESTION_MARK.test(tail)) return true;
  if (tail.includes(";") && GREEK.test(body)) return true;
  const last = Array.from(body).at(-1);
  if (last && QUESTION_ENDINGS.has(last)) return true;
  return lastSentence(body).includes(ARMENIAN_QUESTION);
}

const words = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;

/** Words in what Vizzy said, in any script (Chinese and Thai have no spaces). */
export function wordCount(text: string): number {
  if (!words) return text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  let n = 0;
  for (const s of words.segment(text)) if (s.isWordLike) n += 1;
  return n;
}

/**
 * What a turn of Vizzy's did: `asks` (a question, or a request in words), `ack` (a short
 * acknowledgement that leaves the call waiting), or `other` (a longer turn with no question: it may
 * be a request the rule can't see, as in scripts that write no question mark).
 */
export type TurnKind = "asks" | "ack" | "other";

export function turnKind(text: string): TurnKind {
  if (endsWithQuestion(text)) return "asks";
  const body = text.replace(TAIL, "");
  const sentence = lastSentence(body);
  if (INVITES.test(sentence)) return "asks";
  if (NO_QUESTION_MARK.test(sentence)) return "other";
  return wordCount(text) <= ACK_WORDS ? "ack" : "other";
}

export interface TurnEnd {
  /** What Vizzy said in the turn that just ended (its output transcription). */
  transcript: string;
  /** The topics still to ask about, in question order (./topics.ts topicsToAsk). */
  openTopics: readonly ProfileKey[];
  /** Vizzy is wrapping up: after [Time], or once it called finish_call. */
  wrappingUp: boolean;
}

/**
 * How long the call may stay quiet after this turn before [Continue], in ms, or null when nothing
 * waits on Vizzy: it asked something, every topic was asked, or it is wrapping up.
 */
export function quietLimit({ transcript, openTopics, wrappingUp }: TurnEnd): number | null {
  if (wrappingUp || !openTopics.length) return null;
  const kind = turnKind(transcript);
  if (kind === "asks") return null;
  return (kind === "ack" ? NUDGE_SECONDS : LONG_NUDGE_SECONDS) * 1000;
}

export type ToolScheduling = "SILENT" | "WHEN_IDLE";

export interface ToolTiming {
  scheduling: ToolScheduling;
  response: { ok: true; open?: ProfileKey[] };
}

export const SILENT_TIMING: ToolTiming = { scheduling: "SILENT", response: { ok: true } };

/**
 * How a note's answer goes back for a turn that ended: WHEN_IDLE with the topics to ask when the
 * turn was only an acknowledgement (Vizzy speaks again, on the next topic), else SILENT.
 */
export function nextToolScheduling(turn: TurnEnd): ToolTiming {
  if (quietLimit(turn) === null || turnKind(turn.transcript) !== "ack") return SILENT_TIMING;
  return { scheduling: "WHEN_IDLE", response: { ok: true, open: [...turn.openTopics] } };
}

export interface QuietCall {
  now: number;
  /** When the call last had a sound after a turn that left it waiting, or null when nothing waits. */
  quietSince: number | null;
  /** How long the quiet may last (quietLimit). */
  limitMs: number;
  /** Vizzy's voice is still playing. */
  playing: boolean;
  /** The topics still to ask about. */
  openTopics: readonly ProfileKey[];
  /** Vizzy is wrapping up: after [Time], or once it called finish_call. */
  wrappingUp: boolean;
  /** The founder muted their microphone: they asked for a pause. */
  muted: boolean;
  /** [Continue] messages sent in this call so far. */
  nudges: number;
}

/**
 * Whether to send [Continue] now: the call is waiting on Vizzy, nobody has made a sound for its
 * limit, topics are open, Vizzy isn't wrapping up, the founder isn't muted, and fewer than
 * MAX_NUDGES went this call.
 */
export function shouldNudge(c: QuietCall): boolean {
  if (c.quietSince === null || c.playing || c.muted || c.wrappingUp) return false;
  if (!c.openTopics.length || c.nudges >= MAX_NUDGES) return false;
  return c.now - c.quietSince >= c.limitMs;
}
