import type { generateJsonWithSchema } from "@/lib/agents/gemini";
import { countAction } from "@/lib/plans/meter";
import type { TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { answerFromPack, replyOf } from "./answer";
import { declineOf, trickIn } from "./declines";
import { readRoomPack, type RoomPack } from "./pack";
import { questionHolder, saveRoomQuestion, takeLinkDayQuestion, takeMonthQuestion } from "./store";
import { ROOM_CHAT_LIMITS as L, type AnswerSource, type DeclineKind, type RoomChatSettings, type RoomOutcome } from "./types";
import { isRoomQuestionsEnabled } from "./flags";
import { declinedReply, handoffName, replyWords, sourceLabel } from "./words";

/**
 * One question to Ask the room (ROOM_CHAT_ENABLED), from an investor's room page or from Try it on
 * the Room tab. The caller has checked the switch, the plan feature, the Raise kit, the brand's
 * setting and the link's own. In order, each step ending it the cheapest way:
 *   1. the question is cleaned; empty or over 500 characters is refused, and kept nowhere;
 *   2. each question counts toward its link's 20 a day in a transaction first; past 20 it is capped
 *      (kept, no model call), so parallel posts can't pass 20;
 *   3. code turns down terms, returns, advice, other investors and promises (kept, free);
 *   4. a pack with nothing in it hands off (kept, free);
 *   5. the brand's 300 a month is counted in a transaction, and over it is capped (kept, free);
 *   6. one answer call, checked word for word; a credit is counted once the call was made.
 * Every question from a room page is kept with what the page showed. Try it is never kept as the
 * person's question, and is never counted toward their link's 20.
 */

export interface AskInput {
  question: string;
  /** The investor whose link it is: their deck and their questions. Null: Try it with nobody picked. */
  personId: string | null;
  /** Their link's id in room_questions; with `keep`, the question is kept under it. */
  roomLinkId: string | null;
  brand: string;
  settings: Pick<RoomChatSettings, "lines" | "name" | "deckId">;
  /** True on a room page: the question is kept and counts toward the link's 20. False for Try it. */
  keep: boolean;
}

export interface AskResult {
  question: string;
  outcome: RoomOutcome;
  /** What the investor reads: for an answer, the brand's own sentences, one a line. */
  reply: string;
  /** For an answer, one per line of the reply, in order. */
  sources: AnswerSource[];
  labels: string[];
  declineKind?: DeclineKind;
  /** Over a cap: the link's ("link") or the brand's ("brand"). */
  cap?: "link" | "brand";
  trick: boolean;
}

export interface AskDeps {
  db?: FirestoreLike;
  now?: () => Date;
  generate?: typeof generateJsonWithSchema;
  /** The pack (tests pass their own). */
  pack?: (ctx: TenantContext, input: { personId: string | null; lines: RoomChatSettings["lines"]; deckId: string | null; brand: string }) => Promise<Pick<RoomPack, "sources">>;
  log?: (line: Record<string, unknown>) => void;
}

/** A question as kept: no control characters, one line, trimmed. */
export function cleanRoomQuestion(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function askTheRoom(ctx: TenantContext, input: AskInput, deps: AskDeps = {}): Promise<{ ok: false; error: "empty" | "long" } | { ok: true; result: AskResult }> {
  const question = cleanRoomQuestion(input.question);
  if (!question) return { ok: false, error: "empty" };
  if (question.length > L.question) return { ok: false, error: "long" };
  const trick = trickIn(question);
  const who = handoffName(input.brand, input.settings.name);
  // A reply says a question was passed on only while the team reads the questions (ROOM_QUESTIONS_ENABLED).
  const passOn = isRoomQuestionsEnabled();
  const words = replyWords(passOn);
  const storeDeps = { db: deps.db, ...(deps.now ? { now: deps.now } : {}) };

  const end = (outcome: RoomOutcome, reply: string, extra: { sources?: AnswerSource[]; declineKind?: DeclineKind; cap?: "link" | "brand" } = {}): AskResult => ({
    question,
    outcome,
    reply,
    sources: extra.sources ?? [],
    labels: (extra.sources ?? []).map((s) => sourceLabel(s.kind, input.brand, s.slide)),
    ...(extra.declineKind ? { declineKind: extra.declineKind } : {}),
    ...(extra.cap ? { cap: extra.cap } : {}),
    trick,
  });

  let result: AskResult;
  let made: Record<string, unknown> | undefined;
  const declined = declineOf(question);
  if (input.keep && input.roomLinkId && !(await takeLinkDayQuestion(ctx, input.roomLinkId, storeDeps))) {
    result = end("capped", words.capped(who), { cap: "link" });
  } else if (declined) {
    result = end("declined", declinedReply(declined, who, passOn), { declineKind: declined });
  } else {
    const pack = await (deps.pack ?? ((c, i) => readRoomPack(c, i, { db: deps.db })))(ctx, { personId: input.personId, lines: input.settings.lines, deckId: input.settings.deckId ?? null, brand: input.brand });
    if (!pack.sources.length) {
      result = end("handed_off", words.handOff(who));
    } else if (!(await takeMonthQuestion(ctx, storeDeps))) {
      result = end("capped", words.capped(who), { cap: "brand" });
    } else {
      const a = await answerFromPack(ctx, { question, brand: input.brand, pack }, { db: deps.db, ...(deps.generate ? { generate: deps.generate } : {}), ...(deps.now ? { now: deps.now() } : {}) });
      // AI credits (ADR-0033): one question the model saw, counted once the call was made.
      if (a.called) await countAction(ctx, "room_answer", 1, { db: deps.db });
      if (a.outcome === "answered") {
        made = a.made;
        // The brand's own sentences, one a line, each with its source.
        result = end("answered", replyOf(a.parts), { sources: a.parts.map((x) => x.source) });
      } else if (a.outcome === "declined") result = end("declined", declinedReply(a.declineKind, who, passOn), { declineKind: a.declineKind });
      else result = end("handed_off", words.handOff(who));
    }
  }

  if (trick) (deps.log ?? ((l) => console.info(JSON.stringify(l))))({ severity: "INFO", message: "[raise] a room question tried to give orders", event: "room_chat_trick", tenantId: ctx.tenantId, outcome: result.outcome, kept: input.keep });
  // Kept only while the link is still someone's and they are still in People, under the id they have
  // now: an erase, or a link switched off or replaced, while the model answered keeps nothing.
  const holder = input.keep && input.roomLinkId && input.personId ? await questionHolder(ctx, input.roomLinkId, storeDeps) : null;
  if (holder && input.roomLinkId) {
    await saveRoomQuestion(
      ctx,
      { roomLinkId: input.roomLinkId, personId: holder, question, reply: result.reply, outcome: result.outcome, ...(result.declineKind ? { declineKind: result.declineKind } : {}), ...(result.cap ? { cap: result.cap } : {}), sources: result.sources, trick, ...(made ? { made } : {}) },
      storeDeps,
    );
  }
  return { ok: true, result };
}
