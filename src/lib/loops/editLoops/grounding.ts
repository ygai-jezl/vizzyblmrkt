import { parseFirstJson } from "@/lib/agents/gemini";
import { fence } from "@/lib/brandMap/lineChecks";
import { LOOP_RULES } from "../registry";
import type { ShownPair } from "./types";

/**
 * Keeping learnings open, and true (Work task 55). The two learning prompts, `loops.edit_learnings`
 * for changed words and `loops.choice_learnings` for choices (Work task 54), give the model no list
 * of things to look for and no examples: whatever the team changes or chooses consistently counts,
 * in the model's own words. What keeps a learning honest is evidence, not steering: each learning
 * names the pairs it came from, and code keeps it only when at least LOOP_RULES.learningPairs
 * different pairs shown bear it out, with how many (`seen`). Nothing consistent is an answer too.
 * Pure.
 */

/** One learning as the model gives it: its words, and the pairs (numbered from 1) it saw it in. */
export interface Learning {
  text: string;
  pairs: number[];
}

/** A learning that stands: its words, and how many of the pairs shown bear it out. */
export interface GroundedLearning {
  text: string;
  seen: { n: number; of: number };
}

/** The JSON schema the model answers to. */
export const LEARNINGS_SCHEMA = {
  type: "object",
  properties: {
    learnings: {
      type: "array",
      items: { type: "object", properties: { text: { type: "string" }, pairs: { type: "array", items: { type: "integer" } } }, required: ["text", "pairs"] },
    },
  },
  required: ["learnings"],
} as const;

const words = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** The learnings from the model's answer, cleaned, or null when it can't be read. An empty list is an answer: nothing held across the pairs. Anything else in it, such as examples, is dropped. */
export function learningsFrom(text: string | null): Learning[] | null {
  if (!text) return null;
  const parsed = parseFirstJson(text) as { learnings?: unknown } | null;
  if (!parsed || !Array.isArray(parsed.learnings)) return null;
  const out: Learning[] = [];
  for (const item of parsed.learnings) {
    if (typeof item !== "object" || item === null) continue;
    const t = words((item as { text?: unknown }).text);
    const pairs = (item as { pairs?: unknown }).pairs;
    if (!t) continue;
    out.push({ text: t, pairs: Array.isArray(pairs) ? pairs.filter((p): p is number => Number.isInteger(p)) : [] });
  }
  return out;
}

/**
 * The learnings that stand: each names at least LOOP_RULES.learningPairs different pairs among the
 * `shown`, in the order given, and a learning said twice (same words, any case or spacing) stands once.
 */
export function groundLearnings(learnings: readonly Learning[], shown: number): GroundedLearning[] {
  const out: GroundedLearning[] = [];
  const said = new Set<string>();
  for (const l of learnings) {
    const n = new Set(l.pairs.filter((p) => p >= 1 && p <= shown)).size;
    const same = l.text.toLowerCase().replace(/\s+/g, " ").trim();
    if (n < LOOP_RULES.learningPairs || said.has(same)) continue;
    said.add(same);
    out.push({ text: l.text, seen: { n, of: shown } });
  }
  return out;
}

/** How a pair's two sides are headed in each learning prompt: a draft beside the words used, or an offer beside the choice. */
const SIDES = {
  edits: ["YouGrow's draft:", "What the team used:"],
  choices: ["What YouGrow offered:", "What the team chose:"],
} as const;

/** The pairs as the learning prompt shows them, numbered from 1, each already cleaned. No pair can close the list it sits in: a pull request's title is anyone's to write. */
export function pairsText(pairs: readonly ShownPair[], reads: keyof typeof SIDES = "edits"): string {
  const [first, second] = SIDES[reads];
  return pairs.map((p, i) => `Pair ${i + 1}\n${first}\n${fence("pairs", p.draft)}\n${second}\n${fence("pairs", p.sent)}`).join("\n\n");
}

/** What was learned before, as the prompt shows it. */
export function currentText(rules: ReadonlyArray<{ text: string }>): string {
  return rules.length ? rules.map((r) => `- ${r.text}`).join("\n") : "(nothing yet)";
}
