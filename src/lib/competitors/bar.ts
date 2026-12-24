import { generateTextWithDeadline, parseFirstJson, type AiUsage } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { theirFiguresIn } from "@/lib/content/blog/figures";
import { inBrandLanguage } from "@/lib/i18n/writingLanguage";
import type { BlogTheirBar } from "@/lib/types/contentPlan";
import type { FoundArticle } from "./planning";
import { FORMAT_LABEL } from "./view";

/**
 * The bar (CREATE_BLOG_BAR_ENABLED): what competitors' articles on an article's question argue, what
 * evidence they use and how deep they go, worked out from the articles research already found
 * (competitorContext), so there is no second search. A model reads their format, angle, points (our
 * words, no figures) and evidence counts, labelled A to E with no names, and writes one line on what
 * they argue and one on their evidence. Code drops a line holding a figure or a competitor's name,
 * and counts their depth itself. Nothing kept, or a failed or slow call: no bar, never a made up one.
 */

/** The bar is waited on this long at most, inside research's own deadline. */
export const BAR_MS = 10_000;
/** A short read of a few lines: little thinking. */
const BAR_THINKING_BUDGET = 512;
/** Each line kept, at most (the brief keeps 240). A longer line is dropped, never cut mid sentence. */
export const BAR_LINE_CHARS = 240;
/** Their articles read for the bar, at most: one letter each. */
const LETTERS = ["A", "B", "C", "D", "E"] as const;

export interface BarDeps {
  generate?: (prompt: string, opts: { timeoutMs: number; json: true; thinkingBudget: number; usage: AiUsage }) => Promise<string | null>;
  now?: () => Date;
}

const one = (s: string) => s.replace(/\s+/g, " ").trim();

/** Their articles for the prompt, one letter each: format, angle, points and evidence counts. Never a name, title, heading, address or figure of theirs. */
export function barArticles(found: readonly FoundArticle[]): string {
  return found
    .slice(0, LETTERS.length)
    .map((a, i) => {
      const parts = [`${LETTERS[i]}: ${a.format ? FORMAT_LABEL[a.format] : "Article"}.`];
      if (one(a.angle)) parts.push(`Angle: ${one(a.angle).slice(0, 300)}.`);
      if (a.points.length) parts.push(`Points: ${a.points.map(one).filter(Boolean).slice(0, 8).join("; ")}.`);
      parts.push(
        a.evidence
          ? `Evidence: ${a.evidence.outside} figures backed by an outside page, ${a.evidence.own} from their own data or customers, ${a.sources ?? 0} sources linked.`
          : "Evidence: not known.",
      );
      return parts.join(" ");
    })
    .join("\n");
}

/** Fewest and most of the counts that are known (above 0), or null when none is. */
export function barRange(values: ReadonlyArray<number | null>): { min: number; max: number } | null {
  const known = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v > 0).map((v) => Math.round(v));
  return known.length ? { min: Math.min(...known), max: Math.max(...known) } : null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A line the model wrote, kept only when it is safe to show and to hand the writer: one line, no
 * dashes as punctuation, at most BAR_LINE_CHARS, holding no figure (theirFiguresIn) and naming none
 * of the competitors read, nor an article by its letter. Otherwise "".
 */
export function keepBarLine(line: unknown, names: readonly string[]): string {
  if (typeof line !== "string") return "";
  const text = one(line)
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/(?<=\S) - (?=\S)/g, ", ");
  if (!text || text.length > BAR_LINE_CHARS) return "";
  if (theirFiguresIn([text]).length) return "";
  if (names.some((n) => one(n).length >= 2 && new RegExp(`(^|[^\\p{L}\\p{N}])${escape(one(n))}($|[^\\p{L}\\p{N}])`, "iu").test(text))) return "";
  if (/\b([Aa]rticles?|[Pp]osts?|[Pp]ages?)\s+[A-E]\b/.test(text) || /\([A-E]\)/.test(text)) return "";
  return text;
}

/**
 * The bar their articles set, from the articles found near the question (at most 5), or null: none
 * found, the call failed or ran past `timeoutMs` (BAR_MS by default), or neither line could be kept.
 * Metered under `usage`, the caller's own purpose.
 */
export async function theirBar(
  found: readonly FoundArticle[],
  opts: { question: string; usage: AiUsage; timeoutMs?: number },
  deps: BarDeps = {},
): Promise<BlogTheirBar | null> {
  const read = found.slice(0, LETTERS.length);
  const question = one(opts.question);
  if (!read.length || !question) return null;
  const prompt = await inBrandLanguage(renderPrompt("content.blog_bar", { question: question.slice(0, 300), articles: barArticles(read) }), opts.usage);
  const generate = deps.generate ?? ((p, o) => generateTextWithDeadline(p, o));
  const raw = await generate(prompt, { timeoutMs: opts.timeoutMs ?? BAR_MS, json: true, thinkingBudget: BAR_THINKING_BUDGET, usage: opts.usage }).catch(() => null);
  const json = raw ? parseFirstJson(raw) : null;
  if (!json || typeof json !== "object") return null;
  const names = [...new Set(read.map((a) => a.competitor))];
  const { argue, evidence } = json as { argue?: unknown; evidence?: unknown };
  const kept = { argue: keepBarLine(argue, names), evidence: keepBarLine(evidence, names) };
  if (!kept.argue && !kept.evidence) return null;
  return {
    ...kept,
    sections: barRange(read.map((a) => a.sections)),
    words: barRange(read.map((a) => a.words)),
    from: read.length,
    at: (deps.now ?? (() => new Date()))().toISOString(),
  };
}
