import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson } from "@/lib/agents/gemini";
import { TEXT_MODEL } from "@/lib/agents/modelConfig";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage, countAction } from "@/lib/plans/meter";
import { metricReader, type MetricDeps } from "@/lib/raise/docs/metrics";
import { lastFullMonth } from "@/lib/raise/docs/text";
import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { figuresIn, termsIn } from "./checks";
import { capCouldMatch } from "@/lib/raise/capFigures";
import { capTableCheck, capWordsWithoutTakeOut, type CapMatchDeps, type CapPlace } from "@/lib/raise/capTableMatch";
import { brandOf } from "./send";
import { changeWords, draftNumbers, withWas } from "./numbers";
import { createUpdate, lastSentOf, listAllUpdates, type UpdateResult, type UpdateStoreDeps } from "./store";
import { RAISE_UPDATE_LIMITS as L, UPDATE_SECTIONS, type RaiseUpdate, type UpdateText } from "./types";
import { longMonth } from "./words";

/**
 * Draft this month's update. The server fills the numbers first (the last update sent's, read again,
 * then the brand's own up to four, each compared with the last update sent); then, with `ai`, one model call writes the words from the
 * founder's notes and the last update (raise.update_draft, counted under raise_write and as one
 * "Update drafted by Vizzy"). The model never writes a figure, and any line that offers shares or
 * terms is dropped before the draft is saved. Without the model, or on any failure, the draft is
 * saved with its numbers and a subject only. Nothing is sent.
 */

export const UPDATE_DRAFT_PROMPT = { id: "raise.update_draft", version: 1 } as const;
export const UPDATE_DRAFT_TIMEOUT_MS = 45_000;

export interface UpdateDraftDeps extends UpdateStoreDeps {
  loadTenant?: (id: string) => Promise<Tenant | null>;
  metrics?: MetricDeps;
  generate?: typeof generateJsonWithSchema;
  /** The cap table match's read (tests pass their own). */
  capTable?: CapMatchDeps;
}

/** An update's words as places for the cap table match: the title, the intro and each line. */
export function updatePlaces(u: Pick<UpdateText, "title" | "intro" | "wins" | "hard" | "help">): CapPlace[] {
  // A line's place is its section, so a line moved within it keeps what it held.
  return [{ where: "title", text: u.title }, { where: "intro", text: u.intro }, ...UPDATE_SECTIONS.flatMap((k) => u[k].map((l, i) => ({ where: `${k}.${i + 1}`, key: k, text: l })))];
}

/** What a draft left out of the model's words, for Vizzy's reply: never a figure. */
export interface DraftLeftOut {
  /** Lines that wrote a figure of their own or offered shares or terms. */
  figures: number;
  /** Lines that held a number matching the cap table, or that couldn't be checked against it. Never the title. */
  cap: number;
  /** The title was replaced with the brand's name and month, for the same reason. */
  capTitle: boolean;
  /** Why, in the match's own words, when no line matched (the check couldn't run, or the person can't read the cap table, so nothing was compared); null when each line matched. */
  capWhy: string | null;
  /** Every line was left out, so the draft has numbers and a subject only. */
  all: boolean;
  /** The cap table tool couldn't be read, so the words went through unchecked in part: the words that tell the person. */
  capNotice?: string;
}

type Words = { text: UpdateText; dropped: number; empty: boolean };

/**
 * The words with each line that holds one of the brand's own cap table figures taken out, as a line
 * with a figure of its own is (capTableMatch.ts). For a person who can't read the cap table, each line
 * with a number that could match goes, with nothing compared. When the check couldn't run, every such
 * line goes too.
 */
async function withoutCapFigures(ctx: TenantContext, words: Words, fallbackTitle: string, deps: UpdateDraftDeps): Promise<Words & { cap: number; capTitle: boolean; capWhy: string | null; capNotice: string | null }> {
  const places = updatePlaces(words.text);
  const { issues, notice } = await capTableCheck(ctx, { places }, { db: deps.db, ...deps.capTable });
  if (!issues.length) return { ...words, cap: 0, capTitle: false, capWhy: null, capNotice: notice };
  const whole = issues.find((i) => i.where === null);
  const hit = new Set(whole ? places.filter((p) => capCouldMatch([p], [], { reader: true })).map((p) => p.where) : issues.map((i) => i.where));
  const t = words.text;
  const text: UpdateText = {
    title: hit.has("title") ? fallbackTitle : t.title,
    intro: hit.has("intro") ? "" : t.intro,
    wins: t.wins.filter((_, i) => !hit.has(`wins.${i + 1}`)),
    hard: t.hard.filter((_, i) => !hit.has(`hard.${i + 1}`)),
    help: t.help.filter((_, i) => !hit.has(`help.${i + 1}`)),
  };
  const why = issues.find((i) => i.code !== "cap_table");
  // The title is replaced, never left out, so it isn't counted as a line.
  return { text, dropped: words.dropped, empty: !text.intro && !UPDATE_SECTIONS.some((k) => text[k].length), cap: hit.size - (hit.has("title") ? 1 : 0), capTitle: hit.has("title"), capWhy: why ? capWordsWithoutTakeOut(why.words) : null, capNotice: notice };
}

export interface UpdateDraftInput {
  /** The founder's own notes: untrusted, fenced in the prompt. */
  brief?: string | null;
  /** Write the words with the model (the caller checked the plan). */
  ai: boolean;
  /** "vizzy" or the person's user id. */
  by: string;
}

/** The month a new update is about: the one just ended until the 20th, then this one. Pure. */
export function updateMonth(now: Date): string {
  if (now.getUTCDate() <= 20) return lastFullMonth(now);
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

const clip = (s: unknown, n: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, n) : "");
const fenced = (s: string) => s.replace(/<\/?(notes|last)>/gi, "");

const ModelAnswer = z.object({
  title: z.string().optional(),
  intro: z.string().optional(),
  wins: z.array(z.string()).optional(),
  hard: z.array(z.string()).optional(),
  help: z.array(z.string()).optional(),
});

export function updateResponseSchema(): Record<string, unknown> {
  const text = { type: "string" };
  const list = { type: "array", items: text };
  return { type: "object", properties: { title: text, intro: text, wins: list, hard: list, help: list }, required: ["title", "intro", "wins", "hard", "help"] };
}

/**
 * The model's words, cut to their limits, with any line that offers shares or terms, or writes a
 * figure of its own (the update's numbers are blocks the server fills), taken out. Pure.
 */
export function wordsFromAnswer(raw: unknown, fallbackTitle: string): { text: UpdateText; dropped: number } | null {
  const w = cleanWords(raw, fallbackTitle);
  return w && !w.empty ? { text: w.text, dropped: w.dropped } : null;
}

/** As wordsFromAnswer, but says when every line was left out rather than giving null, so the reply can say why. */
function cleanWords(raw: unknown, fallbackTitle: string): Words | null {
  const p = ModelAnswer.safeParse(raw);
  if (!p.success) return null;
  const list = (v: string[] | undefined) => (v ?? []).map((l) => clip(l, L.item)).filter(Boolean).slice(0, 3);
  const text: UpdateText = {
    title: clip(p.data.title, L.subject) || fallbackTitle,
    intro: clip(p.data.intro, L.intro),
    wins: list(p.data.wins),
    hard: list(p.data.hard),
    help: list(p.data.help),
  };
  const bad = new Set([...termsIn(text), ...figuresIn(text)]);
  const keep = (l: string) => !bad.has(l.trim());
  const dropped = bad.size;
  if (!keep(text.title)) text.title = fallbackTitle;
  if (!keep(text.intro)) text.intro = "";
  for (const k of UPDATE_SECTIONS) text[k] = text[k].filter(keep);
  return { text, dropped, empty: !text.intro && !UPDATE_SECTIONS.some((k) => text[k].length) };
}

/** The last update sent, as the prompt shows it: its words only. */
function lastText(u: RaiseUpdate | null): string {
  if (!u) return "(none: this is the first update)";
  const lines = [`Subject: ${u.title}`, u.intro, ...UPDATE_SECTIONS.flatMap((k) => u[k].map((l) => `${k}: ${l}`))];
  return fenced(lines.filter(Boolean).join("\n")).slice(0, 3000);
}

export async function draftUpdate(ctx: TenantContext, input: UpdateDraftInput, deps: UpdateDraftDeps = {}): Promise<UpdateResult<{ update: RaiseUpdate; drafted: boolean; dropped: number; leftOut: DraftLeftOut }>> {
  const now = deps.now?.() ?? new Date();
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  const brand = brandOf(tenant);
  const month = updateMonth(now);
  const all = await listAllUpdates(ctx, deps);
  if (all.filter((u) => u.status === "draft").length >= L.drafts) return { ok: false, status: 409, error: "draft_limit" };
  const last = lastSentOf(all);
  const reader = metricReader(ctx, { db: deps.db, ...deps.metrics, now: () => now });
  const blocks = await draftNumbers(reader, last).catch((err) => {
    console.warn("[raise updates] numbers unavailable:", err instanceof Error ? err.message.slice(0, 200) : "error");
    return [];
  });
  const numbers = withWas(blocks, last);
  const fallbackTitle = `${brand}, ${longMonth(month)}`.slice(0, L.subject);

  let words: { text: UpdateText; dropped: number } | null = null;
  const leftOut: DraftLeftOut = { figures: 0, cap: 0, capTitle: false, capWhy: null, all: false };
  if (input.ai) {
    const numberLines = numbers.map((n) => `- ${n.block.name}${changeWords(n) ? `: ${changeWords(n)!.replace(/ from .*? in /, " since ")}` : ""}`).join("\n") || "(none)";
    const prompt = renderPrompt(UPDATE_DRAFT_PROMPT.id, {
      brand_name: brand.replace(/"/g, "'"),
      month_words: longMonth(month),
      numbers: numberLines,
      last_update: lastText(last),
      brief: fenced(clip(input.brief, L.brief)) || "(none)",
      today: now.toISOString().slice(0, 10),
    });
    const raw = await (deps.generate ?? generateJsonWithSchema)(prompt, {
      schema: updateResponseSchema(),
      timeoutMs: UPDATE_DRAFT_TIMEOUT_MS,
      temperature: 0.4,
      usage: aiUsage(ctx, "raise_write", { db: deps.db, tenant }),
    }).catch(() => null);
    let w = raw ? cleanWords(parseFirstJson(raw), fallbackTitle) : null;
    if (w) leftOut.figures = w.dropped;
    // Words the chat asked for never carry one of the brand's own cap table figures.
    if (w && !w.empty && input.by === "vizzy") {
      const c = await withoutCapFigures(ctx, w, fallbackTitle, deps);
      Object.assign(leftOut, { cap: c.cap, capTitle: c.capTitle, capWhy: c.capWhy }, c.capNotice ? { capNotice: c.capNotice } : {});
      w = c;
    }
    // Every line left out is said so, so it never reads as the model failing.
    leftOut.all = Boolean(w?.empty && (leftOut.figures || leftOut.cap));
    words = w && !w.empty ? { text: w.text, dropped: w.dropped + leftOut.cap } : null;
  }

  const text: UpdateText = words?.text ?? { title: fallbackTitle, intro: "", wins: [], hard: [], help: [] };
  // What made the words (LOOPS_ENABLED, learning loops step 5): raise_write, by Vizzy when the chat
  // asked. Nothing learns for updates yet, so reading after the call changes no prompt.
  const made = words ? (await learnedFor(ctx, "raise_write", { promptId: UPDATE_DRAFT_PROMPT.id, ...(input.by === "vizzy" ? { by: "vizzy" as const } : {}) }, { now })).stamp : null;
  const saved = await createUpdate(
    ctx,
    { ...text, month, numbers, ...(words ? { made: { promptId: UPDATE_DRAFT_PROMPT.id, version: UPDATE_DRAFT_PROMPT.version, model: TEXT_MODEL } } : {}), by: words ? "vizzy" : input.by },
    deps,
  );
  if (!saved.ok) return saved;
  // Counted made once, as the update is saved with the model's words.
  if (made) await countMade(ctx, "raise_write", made, { type: "raise_update", db: deps.db, now });
  // AI credits: a draft saved with the model's words counts once; numbers alone cost nothing.
  if (words) await countAction(ctx, "update_draft", 1, { db: deps.db, now: () => now });
  return { ok: true, value: { update: saved.value, drafted: Boolean(words), dropped: leftOut.figures + leftOut.cap, leftOut } };
}
