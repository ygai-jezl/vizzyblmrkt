import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { quoteIn, quoteKey } from "@/lib/agents/grounding";
import { TEXT_MODEL } from "@/lib/agents/modelConfig";
import { getPrompt, renderPrompt } from "@/lib/agents/prompts/registry";
import { identityScrubber } from "@/lib/audience/identityScrubber";
import { aiTellsIn } from "@/lib/content/writingRules";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage } from "@/lib/plans/meter";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { ConversationTurn, VoiceInsight } from "@/lib/types/signup";

/**
 * AI's reading of one sign-up voice chat (VOICE_INSIGHTS_ENABLED, ADR-0032): one JSON call on the
 * prompt voice_chat.insight, in the brand's region (decision 23), metered as voice_insights.
 *
 * It fails closed. A point, a topic or a field value survives only when its quote sits inside ONE
 * of the person's own turns (grounding.ts): the voice agent's lines never count, so a made up
 * agent turn can't put words in the person's mouth. Topics must be the launch's own probe topics,
 * as written. The summary is the surviving points, scrubbed of the person's name and address, in
 * house style, at most 280 characters; one with an AI tell is refused. The turns are fenced as
 * data in the prompt and never logged.
 */

export const VOICE_INSIGHT_PROMPT = "voice_chat.insight";
/** How many times a chat is read before AI gives up on it. */
export const VOICE_INSIGHT_TRIES = 3;

export const INSIGHT_LIMITS = {
  summary: 280,
  points: 4,
  topics: 5,
  fields: 10,
  quoteMin: 4,
  quoteMax: 400,
  /** The most of the chat sent: the newest turns are kept. */
  chatChars: 12_000,
} as const;

/** The whole read: a chat is a few minutes of speech. */
const TIMEOUT_MS = 30_000;

/** A field the read may give a value for: one of the brand's fields Vizzy may read. */
export interface InsightField {
  key: string;
  label: string;
  type: string;
  /** A choice field's options, as written. */
  options?: readonly string[];
}

export interface ReadInput {
  brandName: string;
  goal?: string | null;
  probeTopics: readonly string[];
  turns: readonly ConversationTurn[];
  /** Who they are, to take their name and address out of what AI wrote. */
  person: { name?: string | null; email?: string | null };
  /** The brand's fields Vizzy may read (group 2); none means no field values are asked for. */
  fields?: readonly InsightField[];
}

/** A field value the person stated, with the words it rests on. */
export interface FieldCandidate {
  fieldId: string;
  value: string;
  quote: string;
}

export type ReadOutcome =
  | { ok: true; insight: Pick<VoiceInsight, "summary" | "topics" | "model" | "promptVersion">; fields: FieldCandidate[] }
  | { ok: false; reason: "no_words" | "no_answer" | "nothing_grounded" | "ai_tell" };

const FENCE_TAGS = /<\/?\s*(chat|topics|fields|summaries)\b[^>]*>/gi;
const oneLine = (s: string) => s.replace(/[\s\u0085]+/g, " ").trim();
/** Text for a prompt: one line, with no tag that could close a fence. Pure. */
export const fenced = (s: string) => oneLine(s.replace(FENCE_TAGS, " "));

/** The chat for the prompt, one line a turn, newest kept when it is long. */
export function chatForPrompt(turns: readonly ConversationTurn[], maxChars: number = INSIGHT_LIMITS.chatChars): string {
  const lines = turns.map((t) => ({ who: t.role === "user" ? "PERSON" : "AGENT", text: fenced(t.text) })).filter((t) => t.text).map((t) => `${t.who}: ${t.text}`);
  const out: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    used += lines[i]!.length + 1;
    if (used > maxChars) break;
    out.unshift(lines[i]!);
  }
  return out.join("\n");
}

/** The brand's fields for the prompt, one line each, or "none". */
function fieldsForPrompt(fields: readonly InsightField[]): string {
  if (!fields.length) return "none";
  return fields
    .map((f) => `${fenced(f.key)}: ${fenced(f.label)} (${f.type}${f.options?.length ? `; options: ${f.options.map(fenced).join(" | ")}` : ""})`)
    .join("\n");
}

/** House style: a dash used as punctuation becomes a comma, quote marks go, one line. Pure. */
export function tidy(text: string): string {
  return oneLine(text)
    .replace(/\s*[\u2014\u2013]\s*/g, ", ")
    .replace(/(?<=\S) - (?=\S)/g, ", ")
    .replace(/["“”„«»]/g, "")
    .replace(/^[,;:\s'‘’]+|[,;:\s]+$/g, "")
    .trim();
}

/** A sentence ends with a full stop, so points join into a summary. */
const sentence = (s: string) => (/[.!?…。！？]$/.test(s) ? s : `${s}.`);

/** Points joined into a summary of at most `max` characters: whole points only. */
function joinPoints(points: readonly string[], max: number): string {
  let out = "";
  for (const p of points) {
    const next = out ? `${out} ${sentence(p)}` : sentence(p);
    if (next.length > max) break;
    out = next;
  }
  return out;
}

const Raw = z
  .object({
    points: z.array(z.unknown()).max(20).catch([]),
    topics: z.array(z.unknown()).max(30).catch([]),
    fields: z.array(z.unknown()).max(40).catch([]),
  })
  .catch({ points: [], topics: [], fields: [] });
const RawPoint = z.object({ text: z.string().max(400), quote: z.string().max(1000) });
const RawTopic = z.object({ topic: z.string().max(300), quote: z.string().max(1000) });
const RawField = z.object({ field: z.string().max(100), value: z.union([z.string().max(500), z.number(), z.boolean()]), quote: z.string().max(1000) });

/** The response's shape, held to by the API (responseJsonSchema); counts are checked in code. */
export const INSIGHT_SCHEMA = {
  type: "object",
  properties: {
    points: { type: "array", items: { type: "object", properties: { text: { type: "string" }, quote: { type: "string" } }, required: ["text", "quote"] } },
    topics: { type: "array", items: { type: "object", properties: { topic: { type: "string" }, quote: { type: "string" } }, required: ["topic", "quote"] } },
    fields: {
      type: "array",
      items: { type: "object", properties: { field: { type: "string" }, value: { type: "string" }, quote: { type: "string" } }, required: ["field", "value", "quote"] },
    },
  },
  required: ["points", "topics", "fields"],
} as const;

/**
 * The model's answer, checked against the person's own turns. Pure, and fails closed: anything
 * whose quote isn't in one of their turns goes; a summary with an AI tell is refused.
 */
export function checkInsight(raw: unknown, input: ReadInput): ReadOutcome {
  const L = INSIGHT_LIMITS;
  const theirs = input.turns.filter((t) => t.role === "user").map((t) => t.text);
  const grounded = (quote: string) => {
    const q = oneLine(quote);
    return q.length >= L.quoteMin && q.length <= L.quoteMax && quoteIn(theirs, q, L.quoteMin);
  };
  const r = Raw.parse(raw ?? null);
  const scrub = identityScrubber({ name: input.person.name ?? null, email: input.person.email ?? null });

  const points: string[] = [];
  const seen = new Set<string>();
  for (const item of r.points) {
    if (points.length >= L.points) break;
    const p = RawPoint.safeParse(item);
    if (!p.success || !grounded(p.data.quote)) continue;
    const text = tidy(scrub(p.data.text));
    const key = quoteKey(text);
    if (text.length < 4 || seen.has(key)) continue;
    seen.add(key);
    points.push(text);
  }

  const wanted = new Map(input.probeTopics.map((t) => [quoteKey(t), t.trim()] as const).filter(([k]) => k));
  const topics: string[] = [];
  for (const item of r.topics) {
    if (topics.length >= L.topics) break;
    const t = RawTopic.safeParse(item);
    if (!t.success) continue;
    const topic = wanted.get(quoteKey(t.data.topic));
    if (!topic || topics.includes(topic) || !grounded(t.data.quote)) continue;
    topics.push(topic);
  }

  const known = new Map((input.fields ?? []).map((f) => [f.key, f] as const));
  const fields: FieldCandidate[] = [];
  for (const item of r.fields) {
    if (fields.length >= L.fields) break;
    const f = RawField.safeParse(item);
    if (!f.success || !known.has(f.data.field) || fields.some((x) => x.fieldId === f.data.field)) continue;
    const quote = oneLine(f.data.quote);
    if (!grounded(quote)) continue;
    const value = oneLine(String(f.data.value));
    if (!value) continue;
    fields.push({ fieldId: f.data.field, value, quote });
  }

  const summary = joinPoints(points, L.summary);
  if (!summary && !topics.length && !fields.length) return { ok: false, reason: "nothing_grounded" };
  if (summary && aiTellsIn(summary).length) return { ok: false, reason: "ai_tell" };
  const { version } = getPrompt(VOICE_INSIGHT_PROMPT);
  return { ok: true, insight: { summary, topics, model: TEXT_MODEL, promptVersion: version }, fields };
}

export interface ReadDeps {
  db?: FirestoreLike;
  generate?: typeof generateJsonWithSchema;
  now?: Date;
}

/**
 * Read one chat. No words from the person, no call. Counted made (learning loops step 5) when it
 * gives something to keep.
 */
export async function readVoiceChat(ctx: TenantContext, input: ReadInput, deps: ReadDeps = {}): Promise<ReadOutcome> {
  if (!input.turns.some((t) => t.role === "user" && t.text.trim())) return { ok: false, reason: "no_words" };
  const prompt = renderPrompt(VOICE_INSIGHT_PROMPT, {
    brand_name: fenced(input.brandName).replace(/"/g, "'").slice(0, 120),
    goal: input.goal?.trim() ? fenced(input.goal).slice(0, 1000) : "why they joined and what they hope for",
    topics: input.probeTopics.length ? input.probeTopics.map((t) => `- ${fenced(t)}`).join("\n") : "none",
    fields: fieldsForPrompt(input.fields ?? []),
    chat: chatForPrompt(input.turns),
  });
  const text = await (deps.generate ?? generateJsonWithSchema)(prompt, {
    schema: INSIGHT_SCHEMA as unknown as Record<string, unknown>,
    timeoutMs: TIMEOUT_MS,
    temperature: 0,
    thinkingBudget: 0,
    usage: aiUsage(ctx, "voice_insights", { db: deps.db }),
    region: ctx.region,
  }).catch(() => null);
  if (!text) return { ok: false, reason: "no_answer" };
  const out = checkInsight(parseFirstJson(text), input);
  if (out.ok) {
    const now = deps.now;
    const { stamp } = await learnedFor(ctx, "voice_insights", { promptId: VOICE_INSIGHT_PROMPT }, now ? { now } : {});
    await countMade(ctx, "voice_insights", stamp, { type: "voice_insight", db: deps.db, ...(now ? { now } : {}) });
  }
  return out;
}
