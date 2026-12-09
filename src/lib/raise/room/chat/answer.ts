import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { quoteIn, quoteKey } from "@/lib/agents/grounding";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { aiTellsIn } from "@/lib/content/writingRules";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage } from "@/lib/plans/meter";
import { updateNumbersIn } from "@/lib/raise/updates/checks";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { declineOf } from "./declines";
import type { PackSource, RoomPack } from "./pack";
import { ROOM_CHAT_LIMITS as L, type AnswerSource, type DeclineKind } from "./types";

/**
 * Ask the room's one answer call (ROOM_CHAT_ENABLED): the prompt room_chat.answer on the pack, in the
 * brand's own region, with no tools, metered as room_chat. It fails closed: every sentence must name
 * a material in the pack and quote one of its lines word for word (grounding.ts, never stitched
 * across two lines), and every number in the sentence must be in its quote. One sentence that fails,
 * an AI tell, nothing answerable or no reply at all, and the whole answer becomes the hand off. The
 * answer then goes through the same rules as the question (declines.ts): one that strays into terms,
 * returns, advice or other investors is turned down. Links and email addresses are taken out.
 *
 * The question and the materials are fenced as data in the prompt and never logged.
 */

export const ROOM_CHAT_PROMPT = "room_chat.answer";
/** One answer: a few sentences from a short pack. */
const TIMEOUT_MS = 20_000;

/** The response's shape, held to by the API (responseJsonSchema); counts are checked in code. */
export const ANSWER_SCHEMA = {
  type: "object",
  properties: {
    answerable: { type: "boolean" },
    sentences: {
      type: "array",
      items: { type: "object", properties: { text: { type: "string" }, source: { type: "string" }, quote: { type: "string" } }, required: ["text", "source", "quote"] },
    },
  },
  required: ["answerable", "sentences"],
} as const;

const Raw = z
  .object({ answerable: z.boolean().catch(false), sentences: z.array(z.unknown()).max(20).catch([]) })
  .catch({ answerable: false, sentences: [] });
const RawSentence = z.object({ text: z.string().min(1).max(600), source: z.string().max(8), quote: z.string().max(1000) });

const FENCE_TAGS = /<\/?\s*(materials|question)\b[^>]*>/gi;
const oneLine = (s: string) => s.replace(/[\s\u0085\u2028\u2029]+/g, " ").trim();
/** Text for the prompt: one line, with no tag that could close a fence. Pure. */
export const fenced = (s: string) => oneLine(s.replace(FENCE_TAGS, " "));

/** The materials as the prompt reads them: each source's id, kind and lines. Pure. */
export function materialsForPrompt(pack: Pick<RoomPack, "sources">): string {
  return pack.sources
    .map((s) => {
      const head = s.kind === "deck" ? `[${s.id}] deck slide ${s.slide}` : s.kind === "faq" ? `[${s.id}] FAQ answer` : s.kind === "room" ? `[${s.id}] data room items` : `[${s.id}] brand description`;
      const context = s.context ? `\n(asked: ${fenced(s.context)})` : "";
      return `${head}${context}\n${s.lines.map((l) => `- ${fenced(l)}`).join("\n")}`;
    })
    .join("\n\n");
}

/** A figure as compared: no currency sign, no thousands commas. */
const figure = (n: string) => n.replace(/[£$€,]/g, "").toLowerCase();
/** Every figure a sentence states: plain, suffixed ("$50k", "3x") and years, which the deck's own finder leaves out. */
const figuresOf = (text: string) => [...updateNumbersIn(text), ...(text.match(/(?<![\p{L}\p{N}_])(?:19|20)\d{2}(?![\p{L}\p{N}_])/gu) ?? [])];

/** House style on a sentence: a dash as punctuation becomes a comma, links and email addresses go. Pure. */
export function tidySentence(text: string): string {
  return oneLine(text)
    .replace(/https?:\/\/\S+|www\.\S+/gi, "")
    .replace(/\S+@\S+\.\S+/g, "")
    .replace(/\s*[\u2014\u2013]\s*/g, ", ")
    .replace(/(?<=\S) - (?=\S)/g, ", ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export type CheckedAnswer =
  | { ok: true; reply: string; sources: AnswerSource[] }
  | { ok: false; why: "not_answerable" | "ungrounded" | "ai_tell" | "too_long" }
  | { ok: false; why: "declined"; declineKind: DeclineKind };

/**
 * The model's answer, checked against the pack. Pure, and fails closed: any sentence whose source
 * isn't in the pack, whose quote isn't in one of that source's lines, or that has a number its quote
 * doesn't, fails the whole answer.
 */
export function checkAnswer(raw: unknown, pack: Pick<RoomPack, "sources">): CheckedAnswer {
  const r = Raw.parse(raw ?? null);
  if (!r.answerable || !r.sentences.length) return { ok: false, why: "not_answerable" };
  if (r.sentences.length > L.sentences) return { ok: false, why: "too_long" };
  const byId = new Map<string, PackSource>(pack.sources.map((s) => [s.id, s]));
  const texts: string[] = [];
  const used: PackSource[] = [];
  for (const item of r.sentences) {
    const s = RawSentence.safeParse(item);
    if (!s.success) return { ok: false, why: "ungrounded" };
    const source = byId.get(s.data.source.trim().replace(/^\[|\]$/g, ""));
    const quote = oneLine(s.data.quote);
    if (!source || quote.length > L.quoteMax || !quoteIn(source.lines, quote, L.quoteMin)) return { ok: false, why: "ungrounded" };
    const text = tidySentence(s.data.text);
    if (quoteKey(text).length < 2) return { ok: false, why: "ungrounded" };
    const inQuote = new Set(figuresOf(quote).map(figure));
    if (figuresOf(text).some((n) => !inQuote.has(figure(n)))) return { ok: false, why: "ungrounded" };
    if (aiTellsIn(text).length) return { ok: false, why: "ai_tell" };
    texts.push(/[.!?]$/.test(text) ? text : `${text}.`);
    if (!used.includes(source)) used.push(source);
  }
  const reply = texts.join(" ");
  if (reply.length > L.reply) return { ok: false, why: "too_long" };
  const declined = declineOf(reply);
  if (declined) return { ok: false, why: "declined", declineKind: declined };
  return { ok: true, reply, sources: used.map((s) => (s.kind === "deck" && s.slide ? { kind: s.kind, slide: s.slide } : { kind: s.kind })) };
}

export interface AnswerDeps {
  db?: FirestoreLike;
  generate?: typeof generateJsonWithSchema;
  now?: Date;
}

export type AnswerOutcome =
  | { outcome: "answered"; reply: string; sources: AnswerSource[]; made: Record<string, unknown> }
  | { outcome: "handed_off"; why: string }
  | { outcome: "declined"; declineKind: DeclineKind };

/**
 * One answer from the pack: one model call (the caller has already counted it toward the month and
 * found the pack not empty). Counted made (learning loops) when it answers. The caller counts the
 * credit, since only it knows the call was made.
 */
export async function answerFromPack(ctx: TenantContext, input: { question: string; brand: string; pack: Pick<RoomPack, "sources"> }, deps: AnswerDeps = {}): Promise<AnswerOutcome & { called: boolean }> {
  const prompt = renderPrompt(ROOM_CHAT_PROMPT, {
    brand_name: fenced(input.brand).replace(/"/g, "'").slice(0, 120),
    materials: materialsForPrompt(input.pack),
    question: fenced(input.question).slice(0, L.question),
  });
  const text = await (deps.generate ?? generateJsonWithSchema)(prompt, {
    schema: ANSWER_SCHEMA as unknown as Record<string, unknown>,
    timeoutMs: TIMEOUT_MS,
    temperature: 0,
    thinkingBudget: 0,
    usage: aiUsage(ctx, "room_chat", { db: deps.db }),
    region: ctx.region,
  }).catch(() => null);
  if (!text) return { outcome: "handed_off", why: "no_answer", called: false };
  const checked = checkAnswer(parseFirstJson(text), input.pack);
  if (!checked.ok) {
    if (checked.why === "declined") return { outcome: "declined", declineKind: checked.declineKind, called: true };
    return { outcome: "handed_off", why: checked.why, called: true };
  }
  const now = deps.now;
  const { stamp } = await learnedFor(ctx, "room_chat", { promptId: ROOM_CHAT_PROMPT }, now ? { now } : {});
  await countMade(ctx, "room_chat", stamp, { type: "room_question", db: deps.db, ...(now ? { now } : {}) });
  return { outcome: "answered", reply: checked.reply, sources: checked.sources, made: stamp as unknown as Record<string, unknown>, called: true };
}
