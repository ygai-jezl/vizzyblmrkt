import { generateJsonWithSchema, parseFirstJson, type AiUsage } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { NO_DASHES } from "@/lib/content/writingRules";
import { standsOf, withoutClaims } from "@/lib/ideas/claimWords";
import { withWritingLanguage } from "@/lib/i18n/writingLanguage";
import type { Rewrite } from "./floor";
import type { QuoteCandidate } from "./plan";
import type { PageSources } from "./sources";

/**
 * The parts of Vizzy's page prompts (sites.page_write, sites.page_rewrite, sites.block_change):
 * every value from a brand or a person is fenced (no angle brackets, one line), and each prompt
 * is written in the page's language.
 */

export const WRITE_PROMPT = { id: "sites.page_write", version: 2 } as const;
export const REWRITE_PROMPT = { id: "sites.page_rewrite", version: 2 } as const;
export const CHANGE_PROMPT = { id: "sites.block_change", version: 2 } as const;
export const WRITE_TIMEOUT_MS = 60_000;
export const REWRITE_TIMEOUT_MS = 30_000;
export const THINKING = 512;

/** A value from a brand or a person, safe inside the prompt's fences. */
export const fenced = (s: string | null | undefined) => (s ?? "").replace(/[<>]/g, "").replace(/[\s\u0085]+/g, " ").trim();
/** The person's own words: fenced and at most 600 characters. */
export const askText = (ask: string | null | undefined) => fenced(ask).slice(0, 600) || "(none)";

/** Words about the idea or its brand, less any claim nothing proves yet: what Vizzy never reads here it can't repeat. */
const said = (s: PageSources, text: string | null | undefined) => fenced(withoutClaims(text ?? "", s.offer?.unproven ?? [], standsOf(s.offer, [s.brand.name])));

/** Who the idea is for. The brand's sentence about itself is among the brand's facts already, so it isn't said twice. */
function whoFor(s: PageSources): string {
  const audience = s.offer?.audience;
  if (!audience || audience.from === "brand_line") return "";
  const words = audience.words.map((w) => said(s, w)).filter(Boolean).join("; ");
  if (!words) return "";
  return audience.from === "brand_map" ? `Who the brand is for (this idea may be for only some of them): ${words}` : `Who it's for: ${words}`;
}

export function ideaFacts(s: PageSources): string {
  const { offer } = s;
  const line = (text: string | null | undefined) => said(s, text);
  return [
    `Heading: ${fenced(s.idea.name)}`,
    s.idea.product ? `Product name: ${fenced(s.idea.product)}` : "",
    line(offer?.what) ? `What it is: ${line(offer?.what)}` : "",
    whoFor(s),
    line(offer?.price) ? `What it costs, to say once on the page with the amount as written: ${line(offer?.price)}` : "",
    offer?.proven.length ? `What it can prove, to say no more than: ${offer.proven.map((c) => `${fenced(c.word)} (${fenced(c.proof)})`).join("; ")}` : "",
    line(s.idea.hypothesis) ? `What the team expects, and for whom: ${line(s.idea.hypothesis)}` : "",
    s.idea.joinWords ? `Join words: ${fenced(s.idea.joinWords)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function brandFacts(s: PageSources): string {
  return [
    `Name: ${fenced(s.brand.name) || "(not set)"}`,
    said(s, s.brand.category) ? `What kind of business: ${said(s, s.brand.category)}` : "",
    said(s, s.brand.statement) ? `What it is: ${said(s, s.brand.statement)}` : "",
    s.brand.isNot.length ? `What it is not: ${s.brand.isNot.map(fenced).join("; ")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export const avoidText = (s: PageSources) => (s.brand.avoid.length ? s.brand.avoid.map((a) => `"${fenced(a.term)}"${a.useInstead ? ` (say "${fenced(a.useInstead)}")` : ""}`).join(", ") : "(none)");
/** The brand's voice, after the tone and notes a person gave this idea, which come first where they differ. */
export function voiceText(s: PageSources): string {
  const voice = fenced(s.voice) || "(none set: plain, warm and direct)";
  const { tone, toneNotes } = s.offer ?? {};
  return [tone ? `Tone picked for this idea, to keep to wherever the brand's voice differs: ${fenced(tone)}` : "", said(s, toneNotes) ? `Notes on this idea's tone: ${said(s, toneNotes)}` : "", voice].filter(Boolean).join("\n");
}
/**
 * The rule about words the founder can't prove, as one more line of a prompt's rules; "" when there
 * is none. floor.ts holds the page to it in code as well. `typed`: the page has a person's own words
 * on it, which stay as they are until somebody asks to change them.
 */
export function claimRule(s: PageSources, mark: string, typed = false): string {
  const words = s.offer?.unproven ?? [];
  if (!words.length) return "";
  return `\n${mark} Never make these claims or hint at them, in any language, even where a source does, as nothing proves them yet: ${words.map((w) => `"${fenced(w)}"`).join(", ")}. If the idea's name holds one, write the name only in the main heading or the line above it.${typed ? " A field you aren't changing keeps its words as they are, one of these too: the person typed them." : ""}`;
}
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
        claim_rule: claimRule(sources, '- "claim":'),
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
