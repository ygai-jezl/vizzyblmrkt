import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson, type AiUsage } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { aiTellsIn } from "@/lib/content/writingRules";
import { inBrandLanguage } from "@/lib/i18n/writingLanguage";
import { undash } from "@/lib/sites/vizzy/floor";
import type { WhatsNewKind } from "@/lib/types/whatsNew";
import { WHATS_NEW_FACTS } from "@/lib/loops/editLoops/facts";
import { teamStyleBlock, type EditRules } from "@/lib/loops/editLoops/rules";
import type { Analysis } from "./analyse";
import { candidateBlock, SOURCE_BODY_CHARS, type Candidate, type Generate } from "./candidates";
import { vocabularyText, type ProductVocabulary } from "./vocabulary";

/**
 * What's new's writer (Work task 39). What gets written is chosen by code, never by the model:
 * features and improvements that don't say they ship turned off, plus anything a person ticked in,
 * minus anything they ticked out. Pull requests grouped by the sorter become one change, and when
 * one of a group says it ships turned off the whole group waits, unless a person ticks it in. Then one
 * model call (whats_new.write, in the brand's language) writes a line for each change, and code:
 *
 * - keeps only the refs of the change a line was given, each ref on one line; a line left with no
 *   ref is dropped (uncited);
 * - cuts the title and text, and turns any em dash, en dash or spaced hyphen into a comma (undash);
 * - notes any AI tell, which sends the line to the meaning check's rewrite.
 *
 * Without the model the draft has no lines and says so.
 */

export const WRITE_PROMPT = { id: "whats_new.write", version: 2 } as const;
export const WRITE_TIMEOUT_MS = 45_000;
export const LINE_LIMITS = { title: 80, text: 320 } as const;

/** The order changes are written in: new things first. */
const KIND_ORDER: Record<WhatsNewKind, number> = { feature: 0, improvement: 1, fix: 2, unclear: 3, internal: 4 };

export interface Change {
  refs: string[];
  kind: WhatsNewKind;
}

export interface WrittenLine {
  /** L1, L2 and so on. */
  id: string;
  refs: string[];
  title: string;
  text: string;
  /** AI tells found in it. */
  tells: string[];
}

/** Whether a pull request is written about by default: a feature or improvement that isn't turned off. */
export function writtenByDefault(v: { kind: WhatsNewKind; off: boolean }): boolean {
  return (v.kind === "feature" || v.kind === "improvement") && !v.off;
}

/**
 * The refs a group holds back: the rest of a group in which one pull request says it ships turned
 * off and no person ticked that one in. A small change to a feature that is still off would
 * otherwise read as news. A person can still tick any of them in. Pure.
 */
export function heldByOffGroup(analysis: Pick<Analysis, "verdicts" | "groups">, ticks: { in?: readonly string[] } = {}): Set<string> {
  const tickedIn = new Set(ticks.in ?? []);
  const held = new Set<string>();
  for (const g of analysis.groups) {
    if (!g.some((r) => analysis.verdicts[r]?.off && !tickedIn.has(r))) continue;
    for (const r of g) if (!analysis.verdicts[r]?.off) held.add(r);
  }
  return held;
}

/**
 * The changes to write, from the sorter's verdicts and a person's ticks, new things first. A group
 * is one change made of its refs that are in, with the newest kind among them; a group with one
 * that is off waits (heldByOffGroup). Pure.
 */
export function changesToWrite(
  candidates: readonly Candidate[],
  analysis: Pick<Analysis, "verdicts" | "groups">,
  ticks: { in?: readonly string[]; out?: readonly string[] } = {},
): Change[] {
  const tickedIn = new Set(ticks.in ?? []);
  const tickedOut = new Set(ticks.out ?? []);
  const held = heldByOffGroup(analysis, ticks);
  const isIn = (ref: string) => {
    if (tickedOut.has(ref)) return false;
    if (tickedIn.has(ref)) return true;
    if (held.has(ref)) return false;
    const v = analysis.verdicts[ref];
    return !!v && writtenByDefault(v);
  };
  const kindOf = (ref: string): WhatsNewKind => analysis.verdicts[ref]?.kind ?? "unclear";
  const order = new Map(candidates.map((c, i) => [c.ref, i]));
  const done = new Set<string>();
  const changes: Change[] = [];
  for (const g of analysis.groups) {
    const refs = g.filter((r) => order.has(r) && isIn(r) && !done.has(r));
    if (!refs.length) continue;
    refs.sort((a, b) => order.get(a)! - order.get(b)!);
    for (const r of refs) done.add(r);
    changes.push({ refs, kind: refs.map(kindOf).sort((a, b) => KIND_ORDER[a] - KIND_ORDER[b])[0]! });
  }
  for (const c of candidates) {
    if (done.has(c.ref) || !isIn(c.ref)) continue;
    done.add(c.ref);
    changes.push({ refs: [c.ref], kind: kindOf(c.ref) });
  }
  const first = (ch: Change) => Math.min(...ch.refs.map((r) => order.get(r)!));
  return changes.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || first(a) - first(b));
}

const Answer = z.object({
  lines: z.array(z.object({ refs: z.array(z.unknown()).default([]), title: z.unknown().optional(), text: z.unknown().optional() })).default([]),
});

export function writeResponseSchema(): Record<string, unknown> {
  const text = { type: "string" };
  return {
    type: "object",
    properties: {
      lines: {
        type: "array",
        items: { type: "object", properties: { refs: { type: "array", items: text }, title: text, text }, required: ["refs", "title", "text"] },
      },
    },
    required: ["lines"],
  };
}

const clip = (v: unknown, max: number) => (typeof v === "string" ? undash(v.replace(/\s+/g, " ").trim()).slice(0, max).trim() : "");

/** A title and text with dashes fixed and cut, and the AI tells they hold. Pure. */
export function tidyLine(title: unknown, text: unknown): { title: string; text: string; tells: string[] } {
  const t = clip(title, LINE_LIMITS.title);
  const x = clip(text, LINE_LIMITS.text);
  return { title: t, text: x, tells: aiTellsIn(`${t}\n${x}`) };
}

/** The model's lines held to the changes they were given (see the file comment). Pure. */
export function linesFromAnswer(raw: unknown, changes: readonly Change[]): { lines: WrittenLine[]; uncited: number } {
  const parsed = Answer.safeParse(raw);
  if (!parsed.success) return { lines: [], uncited: 0 };
  const allowed = new Set(changes.flatMap((c) => c.refs));
  const used = new Set<string>();
  const lines: WrittenLine[] = [];
  let uncited = 0;
  for (const l of parsed.data.lines) {
    if (lines.length >= changes.length) break;
    const refs = [...new Set(l.refs.map((r) => (typeof r === "string" ? r.trim() : "")))].filter((r) => allowed.has(r) && !used.has(r));
    const line = tidyLine(l.title, l.text);
    if (!refs.length) {
      uncited++;
      continue;
    }
    if (!line.text) continue;
    for (const r of refs) used.add(r);
    lines.push({ id: `L${lines.length + 1}`, refs, ...line });
  }
  return { lines, uncited };
}

/** The changes as the writer's prompt shows them. Pure. */
export function changesBlock(changes: readonly Change[], candidates: readonly Candidate[]): string {
  const byRef = new Map(candidates.map((c) => [c.ref, c]));
  return changes
    .map((ch, i) => {
      const pulls = ch.refs.map((r) => byRef.get(r)).filter((c): c is Candidate => !!c);
      return [`C${i + 1} (${ch.kind}), refs: ${ch.refs.join(", ")}`, ...pulls.map((c) => candidateBlock(c, { bodyChars: SOURCE_BODY_CHARS, files: false }))].join("\n");
    })
    .join("\n\n");
}

export interface WriteDeps {
  usage: AiUsage;
  generate?: Generate;
}

/**
 * The block the writer puts after the changes (WHATS_NEW_LEARNING_ENABLED, Work task 55): the
 * team's learnings for What's new lines, from their own edits, fenced and above the prompt's own
 * rules, which still win. Empty when nothing reaches the prompt.
 */
export function whatsNewTeamStyle(r: EditRules): string {
  return teamStyleBlock("How this team likes its What's new lines written, learned from how they changed earlier drafts.", r, WHATS_NEW_FACTS.limits);
}

/**
 * Write a line for each change. Null when the model couldn't; never throws. `teamStyle` is the
 * team's learned style (whatsNewTeamStyle); with none the prompt reads exactly as before.
 */
export async function writeLines(
  changes: readonly Change[],
  candidates: readonly Candidate[],
  input: { vocabulary: ProductVocabulary; heading: string; teamStyle?: string },
  deps: WriteDeps,
): Promise<{ lines: WrittenLine[]; uncited: number } | null> {
  if (!changes.length) return { lines: [], uncited: 0 };
  const prompt = renderPrompt(WRITE_PROMPT.id, {
    heading: input.heading.replace(/"/g, "'"),
    product_name: input.vocabulary.productName.replace(/"/g, "'") || "the product",
    vocabulary: vocabularyText(input.vocabulary),
    changes: changesBlock(changes, candidates),
    team_style: input.teamStyle ? `\n${input.teamStyle}\n` : "",
  });
  const raw = await (deps.generate ?? generateJsonWithSchema)(await inBrandLanguage(prompt, deps.usage), {
    schema: writeResponseSchema(),
    timeoutMs: WRITE_TIMEOUT_MS,
    temperature: 0.3,
    usage: deps.usage,
  }).catch(() => null);
  const answer = raw ? parseFirstJson(raw) : null;
  return answer ? linesFromAnswer(answer, changes) : null;
}
