import type { ProfileKey } from "@/lib/types/businessProfile";

/**
 * How a Talk with Vizzy call keeps moving (ONBOARDING_VOICE_ENABLED). The native audio model can
 * end a turn on "Got it." right after a silent note, then wait for the founder to speak. Two small
 * rules in the browser (useVoiceCall.ts) carry it on to the next open topic. Pure and client safe.
 *
 * 1. A note's answer waits for the end of Vizzy's turn. When that turn didn't end on a question
 *    and topics are still open, the answer goes WHEN_IDLE with the open topics, which asks Vizzy
 *    to speak again; otherwise SILENT, which only adds it to what Vizzy knows.
 * 2. After a turn like that, quiet on both sides for NUDGE_SECONDS sends one [Continue] message
 *    with the open topics, at most MAX_NUDGES times a call.
 *
 * Neither runs once Vizzy is wrapping up ([Time], or its finish_call).
 */

/** Quiet this long after a turn that didn't end on a question, and Vizzy is asked to carry on. */
export const NUDGE_SECONDS = 4;
/** The most [Continue] messages in one call. */
export const MAX_NUDGES = 3;
/** Starts the message that asks Vizzy to carry on (its instruction says what it means). Never in the transcript. */
export const CONTINUE_PREFIX = "[Continue]";

/** "[Continue] Open topics: stage, want". */
export function continueMessage(openTopics: readonly ProfileKey[]): string {
  return `${CONTINUE_PREFIX} Open topics: ${openTopics.join(", ")}`;
}

/**
 * Question marks as the transcription writes them: Latin, full width (Chinese, Japanese), Arabic,
 * Greek, Ethiopic, the small and vertical forms, the reversed one and the interrobangs.
 */
const QUESTION_MARKS = new Set(["?", "\uff1f", "\u061f", "\u037e", "\u1367", "\ufe56", "\ufe16", "\u2e2e", "\u203d", "\u2047", "\u2048", "\u2049"]);
/** Spaces, quotes and closing brackets after the last word: "Who's it for?" still ends on a question. */
const TRAILING = /[\s\p{Pi}\p{Pf}\p{Pe}"'`\uff02\uff07]+$/u;
/** Greek writes its question mark as a semicolon, which normalising text turns into ";". */
const GREEK = /\p{Script=Greek}/u;

/** Whether what Vizzy said ends on a question, in any script. */
export function endsWithQuestion(text: string): boolean {
  const t = text.replace(TRAILING, "");
  const last = Array.from(t).at(-1);
  if (!last) return false;
  return QUESTION_MARKS.has(last) || (last === ";" && GREEK.test(t));
}

export interface TurnEnd {
  /** What Vizzy said in the turn that just ended (its output transcription). */
  transcript: string;
  /** The topics with no noted choice yet, in question order. */
  openTopics: readonly ProfileKey[];
  /** Vizzy is wrapping up: after [Time], or once it called finish_call. */
  wrappingUp: boolean;
}

/** Whether Vizzy's turn left the call waiting: topics still open, no wrap up, and no question at its end. */
export function needsNextTopic({ transcript, openTopics, wrappingUp }: TurnEnd): boolean {
  return !wrappingUp && openTopics.length > 0 && !endsWithQuestion(transcript);
}

export type ToolScheduling = "SILENT" | "WHEN_IDLE";

export interface ToolTiming {
  scheduling: ToolScheduling;
  response: { ok: true; open?: ProfileKey[] };
}

export const SILENT_TIMING: ToolTiming = { scheduling: "SILENT", response: { ok: true } };

/**
 * How a note's answer goes back at the end of Vizzy's turn: WHEN_IDLE with the open topics when
 * the turn left the call waiting (Vizzy speaks again, on the next topic), else SILENT.
 */
export function nextToolScheduling(turn: TurnEnd): ToolTiming {
  return needsNextTopic(turn) ? { scheduling: "WHEN_IDLE", response: { ok: true, open: [...turn.openTopics] } } : SILENT_TIMING;
}
