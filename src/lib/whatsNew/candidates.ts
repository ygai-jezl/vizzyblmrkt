import type { generateJsonWithSchema } from "@/lib/agents/gemini";
import { cleanPullBody, cleanPullTitle } from "./clean";
import type { ReadPull } from "./read";
import { releaseNoteOf } from "./releaseNote";

/**
 * The pull requests What's new sends to the model (Work task 39), each cleaned once and named by a
 * short ref (P1, P2 and so on) that the model answers with, so an answer can only name a pull
 * request it was sent. The model calls spend under the purpose whats_new, metered in draft.ts. Pure.
 */

/** Pull requests in one sorting call: a busy week takes more than one call, run side by side. */
export const SORT_BATCH = 50;
/** Sorting calls in one draft, at most, before any a person asks for past MAX_CANDIDATES. */
export const SORT_BATCHES = 3;
/** Pull requests the model sorts in one draft, at most; any more are left for a person to sort, and read once they do. */
export const MAX_CANDIDATES = SORT_BATCH * SORT_BATCHES;
/** File paths shown for one pull request, at most. */
export const PATHS_SHOWN = 30;
/** Characters of a description in the writer's and the checker's prompts (the sorter gets MAX_MODEL_CHARS). */
export const SOURCE_BODY_CHARS = 1_200;

export interface Candidate {
  /** P1, P2 and so on, in the order the pull requests were read (newest first). */
  ref: string;
  repo: string;
  number: number;
  url: string;
  /** Cleaned. */
  title: string;
  labels: string[];
  /** The cleaned description, at most MAX_MODEL_CHARS. */
  body: string;
  /** The author's own `Release note:` words, cleaned, or null. */
  releaseNote: string | null;
  /** Its file paths, or null when they weren't read. */
  files: string[] | null;
  /** Files GitHub counts for it, when the paths were read. */
  filesTotal: number | null;
}

export type Generate = typeof generateJsonWithSchema;

const label = (l: string) => l.replace(/[<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 50);
const path = (p: string) => p.replace(/[<>]/g, "").trim();

/**
 * The pull requests as the model sees them, at most `limit` (MAX_CANDIDATES unless the caller adds
 * the ones the pre-sort already sorted, which never reach the sorter), with refs in read order.
 */
export function candidatesFrom(pulls: readonly ReadPull[], linkDomains: string[], limit: number = MAX_CANDIDATES): Candidate[] {
  return pulls.slice(0, limit).map((p, i) => {
    const note = releaseNoteOf(p.body);
    return {
      ref: `P${i + 1}`,
      repo: p.repo,
      number: p.number,
      url: p.url,
      title: cleanPullTitle(p.title),
      labels: p.labels.map(label).filter(Boolean),
      body: cleanPullBody(p.body, linkDomains),
      releaseNote: note?.kind === "note" ? cleanPullBody(note.text, linkDomains, 500) || null : null,
      files: p.files ? p.files.paths.map(path).filter(Boolean) : null,
      filesTotal: p.files ? p.files.total : null,
    };
  });
}

/** One pull request as a prompt shows it. `bodyChars` cuts the description. Pure. */
export function candidateBlock(c: Candidate, opts: { bodyChars?: number; files?: boolean } = {}): string {
  const body = opts.bodyChars !== undefined ? c.body.slice(0, opts.bodyChars) : c.body;
  const lines = [`${c.ref} (${c.repo})`, `Title: ${c.title || "(none)"}`];
  if (c.labels.length) lines.push(`Labels: ${c.labels.join(", ")}`);
  if (c.releaseNote) lines.push(`Release note: ${c.releaseNote}`);
  lines.push(`Description:\n${body || "(empty)"}`);
  if (opts.files !== false && c.files) {
    const shown = c.files.slice(0, PATHS_SHOWN);
    const total = Math.max(c.filesTotal ?? shown.length, shown.length);
    lines.push(`Files changed (${shown.length === total ? total : `${shown.length} of ${total}`}): ${shown.join(", ") || "(none)"}`);
  }
  return lines.join("\n");
}

/**
 * Everything a pull request says, for checking that words came from it: `all` (title, labels,
 * release note, description and file paths) and `stated` (title, labels and release note, the
 * places where a limit such as a beta is stated on purpose). Pure.
 */
export function wordsOf(c: Candidate): { all: string; stated: string } {
  const stated = [c.title, c.labels.join(" "), c.releaseNote ?? ""].filter(Boolean).join("\n");
  return { all: [stated, c.body, (c.files ?? []).join("\n")].filter(Boolean).join("\n"), stated };
}
