import { z } from "zod";
import { generateJsonWithSchema, parseFirstJson, type AiUsage } from "@/lib/agents/gemini";
import { renderPrompt } from "@/lib/agents/prompts/registry";
import { isNotEnglish } from "@/lib/i18n/writingLanguage";
import { knownNumbers, unsourcedNumbers } from "@/lib/sites/vizzy/floor";
import { candidateBlock, SOURCE_BODY_CHARS, wordsOf, type Candidate, type Generate } from "./candidates";
import { tidyLine, type WrittenLine } from "./write";

/**
 * What's new's meaning check (Work task 39): a line must say what its pull requests say, no more and
 * no less. Two layers, then one rewrite:
 *
 * 1. Code, on every line: every number (a version, percentage or price too) must be in its pull
 *    requests' words; a name written like one (GitHub, OAuth2, or a capitalised word mid-sentence
 *    in English) must be in them or be one of the product's own words; and in English, a plan or
 *    limit word (free, Pro, beta, everyone) must be in them, while one they state on purpose (in a
 *    title, label or release note) must stay. AI tells count too.
 * 2. The model (whats_new.check), once on every line: same, adds or drops, and for a line that
 *    adds or drops, a rewrite close to its source.
 * 3. A line that failed either gets that rewrite, checked again by code and by the model. One that
 *    still fails, or has no rewrite, is flagged: kept for a person with what's wrong.
 *
 * When the model can't check, a line code passed is unchecked, and the card says so in plain words;
 * it is never shown as passed.
 */

export const CHECK_PROMPT = { id: "whats_new.check", version: 1 } as const;
/** A trial on 72 real pull requests took 47s for six lines' first judge (about 20,000 characters), so 40s was too short. */
export const CHECK_TIMEOUT_MS = 75_000;

export type CheckResult = "passed" | "rewritten" | "flagged" | "unchecked";
export type CheckProblem = "new_number" | "new_name" | "new_plan_word" | "drops_limit" | "ai_tell" | "adds" | "drops";

export interface CheckedLine extends WrittenLine {
  check: CheckResult;
  problems: CheckProblem[];
  /** What the model said is wrong, at most 200 characters. */
  note: string;
  /** The first words, when a rewrite replaced them. */
  original?: { title: string; text: string };
}

/** Plan and limit words a line may use only when its source does (English only). */
const PLAN_WORDS = ["free", "paid", "pro", "premium", "enterprise", "ultra", "trial", "beta", "alpha", "preview", "early access", "experimental", "everyone", "all users", "all plans", "every plan", "coming soon"];
/** Limits a line must keep when its source states them in a title, label or release note (English only). */
const LIMIT_WORDS = ["beta", "alpha", "preview", "early access", "experimental", "invite only", "waitlist", "pro", "premium", "enterprise", "ultra", "paid"];

const wordRe = (w: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${w.replace(/ /g, "[\\s-]+")}(?=$|[^\\p{L}\\p{N}])`, "iu");
const has = (text: string, w: string) => wordRe(w).test(text);

/** Whether `word` (or its plain stem) is in `hay`, lower cased: a short word (AI, v2) as a whole word. */
function seenIn(word: string, hay: string): boolean {
  const w = word.toLowerCase().replace(/['’]s$/, "");
  if (w.length < 3) return has(hay, w);
  const forms = [w, w.replace(/ies$/, "y"), w.replace(/(?:es|s|ed|ing)$/, "")].filter((f) => f.length >= 3);
  return forms.some((f) => hay.includes(f));
}

/** Words in a line written like names: inner capitals or digits anywhere, and in English a capitalised word that doesn't start a sentence. */
export function namesIn(text: string, english: boolean): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu)) {
    const w = m[0];
    const at = m.index ?? 0;
    const inner = /^\p{L}+[\p{Lu}\p{N}][\p{L}\p{N}]*$/u.test(w) && /\p{Lu}/u.test(w.slice(1)) && /\p{Ll}/u.test(w);
    const withDigit = /\p{L}/u.test(w) && /\p{N}/u.test(w);
    const before = text.slice(0, at).trimEnd();
    const startsSentence = before === "" || /[.!?:;"“(\n]$/.test(before);
    const capitalised = english && /^\p{Lu}/u.test(w) && !startsSentence && w !== "I";
    if (inner || withDigit || capitalised) out.push(w);
  }
  return [...new Set(out)];
}

export interface LineSource {
  /** Everything its pull requests say. */
  all: string;
  /** Their titles, labels and release notes. */
  stated: string;
}

/** A line's source: the words of the pull requests it names. Pure. */
export function lineSource(refs: readonly string[], candidates: readonly Candidate[]): LineSource {
  const pulls = candidates.filter((c) => refs.includes(c.ref)).map(wordsOf);
  return { all: pulls.map((p) => p.all).join("\n"), stated: pulls.map((p) => p.stated).join("\n") };
}

/** What code finds wrong with a line against its source (see the file comment). Pure. */
export function codeProblems(line: { title: string; text: string }, source: LineSource, opts: { names: readonly string[]; english: boolean }): CheckProblem[] {
  const words = `${line.title}\n${line.text}`;
  const known = [source.all, ...opts.names].join("\n");
  const problems: CheckProblem[] = [];
  if (unsourcedNumbers(words, knownNumbers(known)).length) problems.push("new_number");
  const hay = known.toLowerCase();
  if (namesIn(line.title, opts.english).concat(namesIn(line.text, opts.english)).some((n) => !seenIn(n, hay))) problems.push("new_name");
  if (opts.english) {
    if (PLAN_WORDS.some((w) => has(words, w) && !has(source.all, w))) problems.push("new_plan_word");
    if (LIMIT_WORDS.some((w) => has(source.stated, w) && !has(words, w))) problems.push("drops_limit");
  }
  if (tidyLine(line.title, line.text).tells.length) problems.push("ai_tell");
  return problems;
}

export type Verdict = { verdict: "same" | "adds" | "drops"; problem: string; fixed: { title: string; text: string } | null };

const Answer = z.object({
  checks: z
    .array(
      z.object({
        line: z.unknown(),
        verdict: z.unknown().optional(),
        problem: z.unknown().optional(),
        fixed: z.object({ title: z.unknown().optional(), text: z.unknown().optional() }).nullable().optional(),
      }),
    )
    .default([]),
});

export function checkResponseSchema(): Record<string, unknown> {
  const text = { type: "string" };
  return {
    type: "object",
    properties: {
      checks: {
        type: "array",
        items: {
          type: "object",
          properties: {
            line: text,
            verdict: { type: "string", enum: ["same", "adds", "drops"] },
            problem: text,
            fixed: { type: "object", properties: { title: text, text }, required: ["title", "text"] },
          },
          required: ["line", "verdict", "problem", "fixed"],
        },
      },
    },
    required: ["checks"],
  };
}

/** The model's verdicts, by line id: only ids it was sent, once each. Pure. */
export function verdictsOf(raw: unknown, ids: readonly string[]): Map<string, Verdict> {
  const out = new Map<string, Verdict>();
  const parsed = Answer.safeParse(raw);
  if (!parsed.success) return out;
  const known = new Set(ids);
  for (const c of parsed.data.checks) {
    const id = typeof c.line === "string" ? c.line.trim() : "";
    if (!known.has(id) || out.has(id)) continue;
    const verdict = c.verdict === "same" || c.verdict === "adds" || c.verdict === "drops" ? c.verdict : null;
    if (!verdict) continue;
    const fixed = c.fixed ? tidyLine(c.fixed.title, c.fixed.text) : null;
    out.set(id, {
      verdict,
      problem: typeof c.problem === "string" ? c.problem.replace(/\s+/g, " ").trim().slice(0, 200) : "",
      fixed: fixed && fixed.text ? { title: fixed.title, text: fixed.text } : null,
    });
  }
  return out;
}

function linesBlock(lines: ReadonlyArray<{ id: string; refs: string[]; title: string; text: string }>, candidates: readonly Candidate[]): string {
  const byRef = new Map(candidates.map((c) => [c.ref, c]));
  return lines
    .map((l) =>
      [
        l.id,
        `Title: ${l.title}`,
        `Text: ${l.text}`,
        "Source:",
        ...l.refs.map((r) => byRef.get(r)).filter((c): c is Candidate => !!c).map((c) => candidateBlock(c, { bodyChars: SOURCE_BODY_CHARS, files: false })),
      ].join("\n"),
    )
    .join("\n\n");
}

async function judge(lines: ReadonlyArray<{ id: string; refs: string[]; title: string; text: string }>, candidates: readonly Candidate[], deps: CheckDeps): Promise<Map<string, Verdict> | null> {
  if (!lines.length) return new Map();
  const prompt = renderPrompt(CHECK_PROMPT.id, { lines: linesBlock(lines, candidates).replace(/[<>]/g, " ") });
  const raw = await (deps.generate ?? generateJsonWithSchema)(prompt, {
    schema: checkResponseSchema(),
    timeoutMs: CHECK_TIMEOUT_MS,
    temperature: 0,
    usage: deps.usage,
  }).catch(() => null);
  const answer = raw ? parseFirstJson(raw) : null;
  if (!answer) return null;
  const got = verdictsOf(answer, lines.map((l) => l.id));
  return got.size ? got : null;
}

export interface CheckDeps {
  usage: AiUsage;
  generate?: Generate;
}

/** Check every line (see the file comment). Never throws. */
export async function checkMeaning(
  lines: readonly WrittenLine[],
  candidates: readonly Candidate[],
  opts: { names: readonly string[]; language: string },
  deps: CheckDeps,
): Promise<CheckedLine[]> {
  const english = !isNotEnglish(opts.language);
  const sourceOf = new Map(lines.map((l) => [l.id, lineSource(l.refs, candidates)]));
  const codeOf = (l: { id: string; title: string; text: string }) => codeProblems(l, sourceOf.get(l.id)!, { names: opts.names, english });

  const first = await judge(lines, candidates, deps);
  const out: CheckedLine[] = [];
  const retry: Array<{ line: WrittenLine; fixed: { title: string; text: string }; problems: CheckProblem[]; note: string }> = [];
  for (const line of lines) {
    const problems = codeOf(line);
    const v = first?.get(line.id);
    if (!v) {
      // The model gave no verdict: a line code passed is unchecked, one it failed is flagged.
      out.push({ ...line, check: problems.length ? "flagged" : "unchecked", problems, note: "" });
      continue;
    }
    const all = v.verdict === "same" ? problems : [...problems, v.verdict];
    if (!all.length) {
      out.push({ ...line, check: "passed", problems: [], note: "" });
    } else if (v.fixed) {
      retry.push({ line, fixed: v.fixed, problems: all, note: v.problem });
    } else {
      out.push({ ...line, check: "flagged", problems: all, note: v.problem });
    }
  }

  if (retry.length) {
    const second = await judge(
      retry.map((r) => ({ id: r.line.id, refs: r.line.refs, ...r.fixed })),
      candidates,
      deps,
    );
    for (const r of retry) {
      const fixedProblems = codeOf({ id: r.line.id, ...r.fixed });
      if (fixedProblems.length) {
        // The rewrite still fails code: the first words stay, flagged.
        out.push({ ...r.line, check: "flagged", problems: r.problems, note: r.note });
        continue;
      }
      const v = second?.get(r.line.id);
      const rewritten = { ...r.line, ...r.fixed, tells: [], original: { title: r.line.title, text: r.line.text } };
      if (!v) out.push({ ...rewritten, check: "unchecked", problems: [], note: r.note });
      else if (v.verdict === "same") out.push({ ...rewritten, check: "rewritten", problems: [], note: "" });
      else out.push({ ...rewritten, check: "flagged", problems: [v.verdict], note: v.problem || r.note });
    }
  }
  const order = new Map(lines.map((l, i) => [l.id, i]));
  return out.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
}
