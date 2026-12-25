import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { quoteIn } from "@/lib/agents/grounding";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage } from "@/lib/plans/meter";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { answerDeclineOf } from "./declines";
import type { PackSource, RoomPack } from "./pack";
import { ROOM_CHAT_LIMITS as L, type AnswerSource, type DeclineKind } from "./types";

/**
 * Ask the room's one answer call (ROOM_CHAT_ENABLED): the prompt room_chat.answer on the pack, in the
 * brand's own region, with no tools, metered as room_chat. Extractive: the model only picks up to 3
 * quotes, each from one material. Code finds each quote in its material (grounding.ts, never
 * stitched across two sentences or lines) and shows the WHOLE sentence of the brand's own line that
 * holds it, word for word, with where it comes from. The model never writes a word the investor
 * reads, so a negation, the order of a sentence and another company's name all survive. A deck line
 * is shown whole while it fits the cap, a table row with its row and columns, and a person with their
 * name and role (pack.ts slideLines).
 *
 * It fails closed: nothing answerable, a pick not found, more than 3 picks, sentences too long to
 * show, or a sentence holding a link or an email address, and the whole answer becomes the hand off.
 * A shown sentence with raise terms is turned down (declines.ts, answerDeclineOf). Two picks in one
 * sentence show it once.
 *
 * The question and the materials are fenced as data in the prompt and never logged.
 */

export const ROOM_CHAT_PROMPT = "room_chat.answer";
/** One answer: a few picks from a short pack. */
const TIMEOUT_MS = 20_000;

/** The response's shape, held to by the API (responseJsonSchema); counts are checked in code. */
export const ANSWER_SCHEMA = {
  type: "object",
  properties: {
    answerable: { type: "boolean" },
    picks: { type: "array", items: { type: "object", properties: { source: { type: "string" }, quote: { type: "string" } }, required: ["source", "quote"] } },
  },
  required: ["answerable", "picks"],
} as const;

const Raw = z.object({ answerable: z.boolean().catch(false), picks: z.array(z.unknown()).max(20).catch([]) }).catch({ answerable: false, picks: [] });
const RawPick = z.object({ source: z.string().max(8), quote: z.string().max(1000) });

const FENCE_TAGS = /<\/?\s*(materials|question)\b[^>]*>/gi;
const oneLine = (s: string) => s.replace(/[\s\u0085\u2028\u2029]+/g, " ").trim();
/** Text for the prompt: one line, with no tag that could close a fence. Pure. */
export const fenced = (s: string) => oneLine(s.replace(FENCE_TAGS, " "));

/** What the prompt calls each brand map line, so a line about what the brand is not reads as that. */
const BRAND_HEADS: Readonly<Record<string, string>> = {
  statement: "brand: what it is and who it is for",
  category: "brand: its category",
  audiences: "brand: who it is for",
  products: "brand: its products",
  use_cases: "brand: what it is used for",
  is_not: "brand: what it is not",
};

/** The materials as the prompt reads them: each source's id, kind and lines. Pure. */
export function materialsForPrompt(pack: Pick<RoomPack, "sources">): string {
  return pack.sources
    .map((s) => {
      const head =
        s.kind === "deck"
          ? `[${s.id}] deck slide ${s.slide}`
          : s.kind === "faq"
            ? `[${s.id}] FAQ answer`
            : s.kind === "room"
              ? `[${s.id}] data room items`
              : s.kind === "story"
                ? `[${s.id}] top of the room page: ${fenced(s.part ?? "")}`
                : `[${s.id}] ${BRAND_HEADS[s.brandKey ?? ""] ?? "brand"}`;
      const context = s.context ? `\n(asked: ${fenced(s.context)})` : "";
      return `${head}${context}\n${s.lines.map((l) => `- ${fenced(l)}`).join("\n")}`;
    })
    .join("\n\n");
}

/** Words a full stop can follow without ending a sentence ("Rival Inc. sells", "No. 1"). */
const ABBREVIATIONS: ReadonlySet<string> = new Set(["inc", "ltd", "co", "corp", "no", "dr", "mr", "mrs", "ms", "st", "vs", "etc", "jr", "sr", "plc", "llc", "approx", "dept", "est", "fig"]);

/** Whether a full stop after this word ends a sentence: never after an abbreviation, "e.g." or a single initial. */
function endsSentence(word: string): boolean {
  const bare = word.toLowerCase().replace(/[^a-z.]/g, "").replace(/\.$/, "");
  if (/^[a-z]$/.test(bare) || /^([a-z]\.)+[a-z]$/.test(bare)) return false;
  return !ABBREVIATIONS.has(bare);
}

/**
 * A line's sentences, each as written. A sentence ends at ".", "!" or "?" only when the next one
 * starts with a capital letter or a digit, and never after an abbreviation (Inc., Ltd., No., e.g.)
 * or a single initial, so a piece never starts in lower case or loses its subject: "Rival Inc. sells
 * customer data." stays whole, and so does "Acme is No. 1 in UK dental software." With `whole`, the
 * line is one sentence. Pure.
 */
export function sentencesOf(line: string, whole = false): string[] {
  const t = line.trim();
  if (!t) return [];
  if (whole) return [t];
  const out: string[] = [];
  let start = 0;
  const re = /[.!?]+\s+/g;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const next = m.index + m[0].length;
    if (!/[\p{Lu}\p{N}]/u.test(t[next] ?? "")) continue;
    if (t[m.index] === "." && !endsSentence(/(\S+)$/.exec(t.slice(start, m.index + 1))?.[1] ?? "")) continue;
    out.push(t.slice(start, next).trim());
    start = next;
  }
  out.push(t.slice(start).trim());
  return out.filter(Boolean);
}

/** A link, a bare domain or an email address: a sentence holding one is never shown. */
const LINKISH = /https?:\/\/|www\.|\S+@\S+\.\S+|(?<![\p{L}\p{N}@.])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:\/\S*)?/iu;

export interface ShownPart {
  text: string;
  source: AnswerSource;
}

export type CheckedAnswer = { ok: true; parts: ShownPart[] } | { ok: false; why: "not_answerable" | "ungrounded" | "too_long" } | { ok: false; why: "declined"; declineKind: DeclineKind };

/**
 * The model's picks, turned into the brand's own sentences. Pure, and fails closed: any pick whose
 * source isn't in the pack, or whose quote isn't inside one sentence of that source, fails the whole
 * answer, and so does a sentence too long or holding a link.
 */
export function checkAnswer(raw: unknown, pack: Pick<RoomPack, "sources">): CheckedAnswer {
  const r = Raw.parse(raw ?? null);
  if (!r.answerable || !r.picks.length) return { ok: false, why: "not_answerable" };
  if (r.picks.length > L.picks) return { ok: false, why: "too_long" };
  const byId = new Map<string, PackSource>(pack.sources.map((s) => [s.id, s]));
  const parts: ShownPart[] = [];
  const seen = new Set<string>();
  for (const item of r.picks) {
    const p = RawPick.safeParse(item);
    if (!p.success) return { ok: false, why: "ungrounded" };
    const source = byId.get(p.data.source.trim().replace(/^\[|\]$/g, ""));
    const quote = oneLine(p.data.quote);
    if (!source || quote.length > L.quoteMax) return { ok: false, why: "ungrounded" };
    let found: { key: string; text: string } | null = null;
    source.lines.forEach((line, li) => {
      if (found) return;
      // Brand lines, room items and the story's lines are always whole; a deck line is whole while it fits the cap.
      const whole = source.kind === "brand" || source.kind === "room" || source.kind === "story" || (source.kind === "deck" && line.trim().length <= L.sentence);
      sentencesOf(line, whole).forEach((sentence, si) => {
        if (!found && quoteIn([sentence], quote, L.quoteMin)) found = { key: `${source.id}|${li}|${si}`, text: sentence };
      });
    });
    const hit = found as { key: string; text: string } | null;
    if (!hit || LINKISH.test(hit.text)) return { ok: false, why: "ungrounded" };
    if (hit.text.length > L.sentence) return { ok: false, why: "too_long" };
    if (seen.has(hit.key)) continue;
    seen.add(hit.key);
    // A story starts from the deck's own headlines, so one sentence can be picked from both: it is said once.
    if (parts.some((x) => x.text === hit.text && (source.kind === "story" || x.source.kind === "story"))) continue;
    parts.push({ text: hit.text, source: source.kind === "deck" && source.slide ? { kind: source.kind, slide: source.slide } : source.kind === "faq" && source.faqId ? { kind: source.kind, faq: source.faqId } : { kind: source.kind } });
  }
  if (parts.reduce((n, x) => n + x.text.length + 1, 0) > L.reply) return { ok: false, why: "too_long" };
  for (const x of parts) {
    const declined = answerDeclineOf(x.text);
    if (declined) return { ok: false, why: "declined", declineKind: declined };
  }
  return { ok: true, parts };
}

/** The reply as kept and shown: each sentence on its own line, in the order picked. */
export const replyOf = (parts: readonly ShownPart[]) => parts.map((x) => x.text).join("\n");

export interface AnswerDeps {
  db?: FirestoreLike;
  generate?: typeof generateJsonWithSchema;
  now?: Date;
}

export type AnswerOutcome =
  | { outcome: "answered"; parts: ShownPart[]; made: Record<string, unknown> }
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
  return { outcome: "answered", parts: checked.parts, made: stamp as unknown as Record<string, unknown>, called: true };
}
