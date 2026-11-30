import type { AiConversationData, Signup } from "@/lib/types/signup";
import { voiceChatDone } from "@/lib/waitlist/voiceChat";

/**
 * How a voice chat's AI reading shows (ADR-0032). Pure and client safe: the person view and the
 * timeline use it on the server for admins only.
 */

/** A chat waiting this long with its marker on was passed over by the lane (its daily cap, or a backlog). */
export const PASSED_OVER_MS = 30 * 60_000;

/**
 * Whether an admin may press Sum up this chat: a chat held under the notice with no summary yet,
 * that the lane gave up on, or passed over (no longer marked, or marked for over PASSED_OVER_MS).
 * Pure.
 */
export function canSumUp(signup: Pick<Signup, "aiConversation" | "voiceInsightDue">, nowMs: number): boolean {
  const chat = signup.aiConversation;
  if (!chat || !voiceChatDone(chat) || !chat.notice || chat.insight?.state === "done") return false;
  if (chat.insight?.state === "failed" || !signup.voiceInsightDue) return true;
  const at = Date.parse(chat.capturedAt);
  return Number.isFinite(at) && nowMs - at >= PASSED_OVER_MS;
}

/** The chat's summary and topics when AI has read it, else null. Pure. */
export function doneInsight(chat: Pick<AiConversationData, "insight"> | null | undefined): { summary: string; topics: string[] } | null {
  const i = chat?.insight;
  return i?.state === "done" ? { summary: i.summary, topics: [...i.topics] } : null;
}
