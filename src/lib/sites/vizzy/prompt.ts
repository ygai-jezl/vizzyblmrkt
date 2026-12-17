import { generateJsonWithSchema, parseFirstJson, type AiUsage } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { NO_DASHES } from "@/lib/content/writingRules";
import { withWritingLanguage } from "@/lib/i18n/writingLanguage";
import type { Rewrite } from "./floor";
import type { QuoteCandidate } from "./plan";
import type { PageSources } from "./sources";

/**
 * The parts of Vizzy's page prompts (sites.page_write, sites.page_rewrite, sites.block_change):
 * every value from a brand or a person is fenced (no angle brackets, one line), and each prompt
 * is written in the page's language.
 */

export const WRITE_PROMPT = { id: "sites.page_write", version: 1 } as const;
export const REWRITE_PROMPT = { id: "sites.page_rewrite", version: 1 } as const;
export const CHANGE_PROMPT = { id: "sites.block_change", version: 1 } as const;
export const WRITE_TIMEOUT_MS = 60_000;
export const REWRITE_TIMEOUT_MS = 30_000;
export const THINKING = 512;

/** A value from a brand or a person, safe inside the prompt's fences. */
export const fenced = (s: string | null | undefined) => (s ?? "").replace(/[<>]/g, "").replace(/[\s\u0085]+/g, " ").trim();
/** The person's own words: fenced and at most 600 characters. */
export const askText = (ask: string | null | undefined) => fenced(ask).slice(0, 600) || "(none)";

export function ideaFacts(s: PageSources): string {
  return [
    `Heading: ${fenced(s.idea.name)}`,
    s.idea.product ? `Product name: ${fenced(s.idea.product)}` : "",
    s.idea.hypothesis ? `What the team expects, and for whom: ${fenced(s.idea.hypothesis)}` : "",
    s.idea.joinWords ? `Join words: ${fenced(s.idea.joinWords)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function brandFacts(s: PageSources): string {
  return [
    `Name: ${fenced(s.brand.name) || "(not set)"}`,
    s.brand.category ? `What kind of business: ${fenced(s.brand.category)}` : "",
    s.brand.statement ? `What it is: ${fenced(s.brand.statement)}` : "",
    s.brand.isNot.length ? `What it is not: ${s.brand.isNot.map(fenced).join("; ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export const avoidText = (s: PageSources) => (s.brand.avoid.length ? s.brand.avoid.map((a) => `"${fenced(a.term)}"${a.useInstead ? ` (say "${fenced(a.useInstead)}")` : ""}`).join(", ") : "(none)");
export const voiceText = (s: PageSources) => fenced(s.voice) || "(none set: plain, warm and direct)";
export const knowledgeText = (s: PageSources) => (s.knowledge.length ? s.knowledge.map((k) => `${k.id}${k.title ? ` (${fenced(k.title)})` : ""}: ${fenced(k.text)}`).join("\n") : "(none)");
export const quotesText = (quotes: readonly QuoteCandidate[]) =>
  quotes.length ? quotes.map((q) => `${q.id}: "${fenced(q.quote)}" (${[q.name, q.source].filter(Boolean).map(fenced).join("; ")})`).join("\n") : "(none)";
export const questionsText = (questions: readonly string[]) => (questions.length ? questions.map((q, i) => `${i + 1}. ${fenced(q)}`).join("\n") : "(none)");

/**
 * The rewrite call the floor makes at most once: every failing field in one call, under the same
 * usage, in the page's language. Null when the model gives nothing back.
 */
export function rewriteWith(sources: PageSources, usage: AiUsage, generate: typeof generateJsonWithSchema): Rewrite {
  return async (asks) => {
    const prompt = withWritingLanguage(
      renderPrompt(REWRITE_PROMPT.id, {
        idea: fenced(sources.idea.name),
        brand_name: fenced(sources.brand.name) || "the brand",
        no_dashes: NO_DASHES,
        sources: [ideaFacts(sources), brandFacts(sources), knowledgeText(sources)].join("\n"),
        fields: asks.map((a) => `${a.key} (up to ${a.max}, ${a.problem}): ${fenced(a.text)}`).join("\n"),
      }),
      sources.locale,
    );
    const properties = Object.fromEntries(asks.map((a) => [a.key, { type: "string" }]));
    const raw = await generate(prompt, { schema: { type: "object", properties, required: asks.map((a) => a.key) }, timeoutMs: REWRITE_TIMEOUT_MS, temperature: 0.3, thinkingBudget: 0, usage }).catch(() => null);
    const json = raw ? parseFirstJson(raw) : null;
    if (!json || typeof json !== "object") return null;
    const out: Record<string, string> = {};
    for (const a of asks) {
      const v = (json as Record<string, unknown>)[a.key];
      if (typeof v === "string") out[a.key] = v;
    }
    return out;
  };
}
