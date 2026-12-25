import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson, type AiUsage } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { WHATS_NEW_PICKS_FACTS } from "@/lib/loops/editLoops/facts";
import { teamStyleBlock, type EditRules } from "@/lib/loops/editLoops/rules";
import { WHATS_NEW_KINDS, type WhatsNewKind } from "@/lib/types/whatsNew";
import { candidateBlock, SORT_BATCH, wordsOf, type Candidate, type Generate } from "./candidates";
import { evidenceOf } from "./clean";
import { writtenByKind } from "./picks";
import { vocabularyText, type ProductVocabulary } from "./vocabulary";

/**
 * What's new's sorter (Work task 39): one model call (whats_new.analyse) decides what each pull
 * request the pre-sort left is for the people who use the product. Pull request words can be poor,
 * so code holds the answer to what the pull request itself says:
 *
 * - an answer may name only a ref it was sent, once;
 * - a feature, improvement, fix or internal verdict must quote words found in that pull request's
 *   cleaned title, labels, release note, description or file names, else it becomes unclear;
 * - a group may name only refs it was sent, each in one group, two or more to a group;
 * - a pull request the answer leaves out is unclear;
 * - a pull request that says it ships turned off is marked off, by the model or by plain words.
 *
 * With learnings from the team's ticks (WHATS_NEW_PICKS_LEARNING_ENABLED, Work task 54) it also
 * answers whether each one is written about. Its kind stays a fact, so code keeps that answer only
 * where it differs from the kind's own, and never for one that is off or unclear. With none, the
 * prompt and the answer's shape are exactly as before.
 *
 * At most SORT_BATCH pull requests go in one call; a busy week takes a few calls, side by side, and
 * a group only joins pull requests sorted in the same call. Without the model, or on any failure,
 * every pull request of that call is unclear and the card says they couldn't all be sorted, so a
 * person ticks in what to write about.
 */

export const ANALYSE_PROMPT = { id: "whats_new.analyse", version: 2 } as const;
export const ANALYSE_TIMEOUT_MS = 45_000;
/**
 * Thinking the sorter may do before it answers, in tokens. Uncapped, one call of 50 real pull
 * requests took 111 seconds (13 to 78 for 25); capped at 1024 it took 20, with the same kind for
 * all 50. At 0 it changed 3 of 50. The meaning check stays uncapped: capped, it let through a
 * claim its pull request never made.
 */
export const ANALYSE_THINKING = 1024;

/** Why a verdict is what it is, when code decided it. */
export type VerdictReason = "unbacked" | "no_answer" | "ai_unavailable";

export interface PullVerdict {
  ref: string;
  kind: WhatsNewKind;
  /** It says it ships turned off: shown, and not written about unless a person ticks it in. */
  off: boolean;
  /** One plain sentence, at most 200 characters. */
  why: string;
  /** The words that back the verdict, as found in the pull request, at most 240 characters. */
  evidence: string;
  reason?: VerdictReason;
  /** What was learned from the team's ticks puts it the other way from its kind: a fix in, a feature out. */
  pick?: "in" | "out";
}

export interface Analysis {
  verdicts: Record<string, PullVerdict>;
  /** Refs that make one change together, each in one group. */
  groups: string[][];
  /** False when the model couldn't sort them. */
  sorted: boolean;
}

const Answer = z.object({
  pulls: z
    .array(
      z.object({
        ref: z.unknown(),
        kind: z.unknown().optional(),
        off: z.unknown().optional(),
        why: z.unknown().optional(),
        backing: z.unknown().optional(),
        write: z.unknown().optional(),
      }),
    )
    .default([]),
  groups: z.array(z.object({ refs: z.array(z.unknown()).default([]) })).default([]),
});

/** The answer's shape; `picks` asks whether to write about each one too. */
export function analyseResponseSchema(picks = false): Record<string, unknown> {
  const text = { type: "string" };
  return {
    type: "object",
    properties: {
      pulls: {
        type: "array",
        items: {
          type: "object",
          properties: { ref: text, kind: { type: "string", enum: [...WHATS_NEW_KINDS] }, off: { type: "boolean" }, why: text, backing: text, ...(picks ? { write: { type: "boolean" } } : {}) },
          required: ["ref", "kind", "off", "why", "backing", ...(picks ? ["write"] : [])],
        },
      },
      groups: { type: "array", items: { type: "object", properties: { refs: { type: "array", items: text } }, required: ["refs"] } },
    },
    required: ["pulls", "groups"],
  };
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
/** Lower case letters and digits in any script, single spaced: how backing words are matched. */
const squash = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Whether `backing` is in the pull request's own words (case, spacing and punctuation aside). Pure. */
export function isBacked(backing: string, c: Candidate): boolean {
  const b = squash(backing);
  if (b.replace(/\s/g, "").length < 3) return false;
  const all = wordsOf(c).all;
  return squash(all).includes(b) || squash(all.replace(/[/._-]/g, " ")).includes(b);
}

const OFF_RE =
  /\b(?:ships?|shipped|lands?|merged|goes?)\s+(?:turned\s+|switched\s+)?off\b|\bbehind\s+(?:a|an|the|its)?\s*(?:[\w.-]+\s+)?(?:feature\s+)?(?:switch|flag|toggle)\b|\b(?:turned\s+|switched\s+)?off\s+(?:for\s+now|until)\b|\bnot\s+(?:yet\s+)?(?:turned|switched)\s+on\b|\b(?:switch|flag)\s+(?:is\s+)?off\s+(?:in|for)\s+(?:prod|production|users)\b/i;

/** Whether a pull request says in plain words that it ships turned off. Pure. */
export function saysOff(c: Candidate): boolean {
  return OFF_RE.test([c.title, c.releaseNote ?? "", c.body].join("\n"));
}

const unclear = (ref: string, reason: VerdictReason, off: boolean): PullVerdict => ({ ref, kind: "unclear", off, why: "", evidence: "", reason });

/** The model's answer to whether to write about one, kept only where it goes the other way from its kind. Pure. */
function pickOf(v: PullVerdict, write: unknown): Pick<PullVerdict, "pick"> {
  if (v.off || v.kind === "unclear" || typeof write !== "boolean" || write === writtenByKind(v.kind)) return {};
  return { pick: write ? "in" : "out" };
}

/** The model's answer held to what the pull requests say (see the file comment); `picks` when it was asked what to write about. Pure. */
export function verdictsFromAnswer(raw: unknown, candidates: readonly Candidate[], picks = false): Analysis {
  const byRef = new Map(candidates.map((c) => [c.ref, c]));
  const verdicts: Record<string, PullVerdict> = {};
  const parsed = Answer.safeParse(raw);
  if (!parsed.success) return noAnswer(candidates, "ai_unavailable");
  for (const p of parsed.data.pulls) {
    const ref = str(p.ref, 10);
    const c = byRef.get(ref);
    if (!c || verdicts[ref]) continue;
    const kind = (WHATS_NEW_KINDS as readonly string[]).includes(p.kind as string) ? (p.kind as WhatsNewKind) : "unclear";
    const off = p.off === true || saysOff(c);
    const backing = str(p.backing, 400);
    if (kind === "unclear") {
      verdicts[ref] = { ref, kind, off, why: str(p.why, 200), evidence: "" };
    } else if (!isBacked(backing, c)) {
      verdicts[ref] = unclear(ref, "unbacked", off);
    } else {
      const v: PullVerdict = { ref, kind, off, why: str(p.why, 200), evidence: evidenceOf(backing) };
      verdicts[ref] = picks ? { ...v, ...pickOf(v, p.write) } : v;
    }
  }
  for (const c of candidates) verdicts[c.ref] ??= unclear(c.ref, "no_answer", saysOff(c));
  const grouped = new Set<string>();
  const groups: string[][] = [];
  for (const g of parsed.data.groups) {
    const refs = [...new Set(g.refs.map((r) => str(r, 10)))].filter((r) => byRef.has(r) && !grouped.has(r));
    if (refs.length < 2) continue;
    for (const r of refs) grouped.add(r);
    groups.push(refs);
  }
  return { verdicts, groups, sorted: true };
}

function noAnswer(candidates: readonly Candidate[], reason: VerdictReason): Analysis {
  return { verdicts: Object.fromEntries(candidates.map((c) => [c.ref, unclear(c.ref, reason, saysOff(c))])), groups: [], sorted: false };
}

export interface AnalyseDeps {
  usage: AiUsage;
  generate?: Generate;
}

/**
 * The block the sorter reads after the pull requests (WHATS_NEW_PICKS_LEARNING_ENABLED, Work task
 * 54): the team's learnings about which ones to write about, from their own ticks, fenced and above
 * the prompt's own rules, which still win. Empty when nothing reaches the prompt.
 */
export function whatsNewPicksStyle(r: EditRules): string {
  return teamStyleBlock("Which pull requests this team tells its users about, learned from the ones they ticked in or out of earlier drafts.", r, WHATS_NEW_PICKS_FACTS.limits);
}

/** What the prompt asks for beside each pull request's kind once there is something learned to follow. */
const WRITE_RULE = `
- "write": true when the section should tell users about it, otherwise false. Where nothing the team likes is about one like it, true for a feature or an improvement and false for the rest. What the team likes decides only "write": give "kind", "off", "why" and "backing" as if it weren't there.`;

/**
 * Sort the pull requests with the model, SORT_BATCH to a call, the calls side by side. Never
 * throws: on any failure every pull request of that call is unclear, and `sorted` is false.
 * `teamStyle` is what was learned about which ones to write about (whatsNewPicksStyle).
 */
export async function analysePulls(candidates: readonly Candidate[], vocabulary: ProductVocabulary, deps: AnalyseDeps, teamStyle = ""): Promise<Analysis> {
  if (!candidates.length) return { verdicts: {}, groups: [], sorted: true };
  const batches: Candidate[][] = [];
  for (let i = 0; i < candidates.length; i += SORT_BATCH) batches.push(candidates.slice(i, i + SORT_BATCH));
  const parts = await Promise.all(batches.map((b) => analyseBatch(b, vocabulary, deps, teamStyle)));
  return {
    verdicts: Object.assign({}, ...parts.map((a) => a.verdicts)) as Record<string, PullVerdict>,
    groups: parts.flatMap((a) => a.groups),
    sorted: parts.every((a) => a.sorted),
  };
}

async function analyseBatch(candidates: readonly Candidate[], vocabulary: ProductVocabulary, deps: AnalyseDeps, teamStyle: string): Promise<Analysis> {
  const picks = teamStyle !== "";
  const prompt = renderPrompt(ANALYSE_PROMPT.id, {
    product_name: vocabulary.productName.replace(/"/g, "'") || "the product",
    vocabulary: vocabularyText(vocabulary),
    pulls: candidates.map((c) => candidateBlock(c)).join("\n\n"),
    team_style: picks ? `\n${teamStyle}\n` : "",
    write_rule: picks ? WRITE_RULE : "",
    write_answer: picks ? ',"write":true' : "",
  });
  const raw = await (deps.generate ?? generateJsonWithSchema)(prompt, {
    schema: analyseResponseSchema(picks),
    timeoutMs: ANALYSE_TIMEOUT_MS,
    thinkingBudget: ANALYSE_THINKING,
    temperature: 0.1,
    usage: deps.usage,
  }).catch(() => null);
  const answer = raw ? parseFirstJson(raw) : null;
  return answer ? verdictsFromAnswer(answer, candidates, picks) : noAnswer(candidates, "ai_unavailable");
}
