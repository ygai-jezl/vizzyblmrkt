import type { WhatsNewSettings } from "@/lib/types/whatsNew";
import { releaseNoteOf } from "./releaseNote";

/**
 * What's new's pre-sort (Work task 39, RULE_DECISIONS whats_new_presort): the pull requests that
 * are plainly internal, sorted by fixed rules before any AI, so they never reach the model and
 * cost nothing. Everything else goes on to the analysis, which sorts it with its reason and the
 * PR's own words. A person sees every verdict, these too, and can change any of them. Pure.
 *
 * Promotion merges ("Promote dev to main") are left to the analysis: a repository that ships
 * through them merges only those into its main branch, and their words list what shipped.
 */

export type PresortReason = "chore_title" | "bump" | "revert" | "skip_label" | "release_note_none" | "only_tests_ci_docs";

export interface PresortVerdict {
  kind: "internal";
  reason: PresortReason;
}

/** Conventional commit types that never change what users see. `perf`, `fix` and `feat` go on to the analysis. */
const CHORE_RE = /^\s*(?:chore|ci|test|tests|build|deps|style|refactor|docs|lint)(?:\([^)]*\))?!?\s*:/i;
const BUMP_RE = /^\s*(?:bump\s|update dependency\s|upgrade dependency\s|\[?dependabot\]?|\[?renovate\]?)/i;
const REVERT_RE = /^\s*revert\b/i;

/** Labels that mean "leave this out of release notes" in common use, beside the product's own. */
export const BUILT_IN_SKIP_LABELS = ["dependencies", "internal", "skip-changelog", "no-changelog", "skip-release-notes", "no-release-notes", "chore"] as const;

/** Files that never change what users see: tests, CI, docs, lockfiles and tool settings. */
const QUIET_FILE_RES = [
  /(^|\/)(__tests__|__mocks__|tests?|specs?|e2e|cypress|playwright|fixtures)\//i,
  /\.(test|spec|stories)\.[a-z0-9]+$/i,
  /^\.(github|circleci|husky|vscode|devcontainer)\//i,
  /^\.gitlab-ci\.yml$/i,
  /(^|\/)docs?\//i,
  /\.(md|mdx|txt|rst)$/i,
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|poetry\.lock|Gemfile\.lock|go\.sum|Cargo\.lock|requirements[^/]*\.txt)$/i,
  /(^|\/)(\.eslintrc[^/]*|eslint\.config\.[a-z]+|\.prettierrc[^/]*|prettier\.config\.[a-z]+|tsconfig[^/]*\.json|vitest\.config\.[a-z]+|jest\.config\.[a-z]+|\.editorconfig|\.gitignore|\.nvmrc|renovate\.json|dependabot\.yml)$/i,
];

const isQuietFile = (path: string): boolean => QUIET_FILE_RES.some((re) => re.test(path));

/** The pre-sort from a pull request's title, labels and description, before its file paths are read. */
export function presortPull(
  pull: { title: string; labels: string[]; body: string },
  settings: Pick<WhatsNewSettings, "skipLabels"> | null,
): PresortVerdict | null {
  const skip = new Set([...BUILT_IN_SKIP_LABELS, ...(settings?.skipLabels ?? [])].map((l) => l.toLowerCase()));
  if (pull.labels.some((l) => skip.has(l.toLowerCase()))) return { kind: "internal", reason: "skip_label" };
  if (releaseNoteOf(pull.body)?.kind === "none") return { kind: "internal", reason: "release_note_none" };
  if (BUMP_RE.test(pull.title) || /^\s*(?:chore|build)\(deps(?:-dev)?\)/i.test(pull.title)) return { kind: "internal", reason: "bump" };
  if (REVERT_RE.test(pull.title)) return { kind: "internal", reason: "revert" };
  if (CHORE_RE.test(pull.title)) return { kind: "internal", reason: "chore_title" };
  return null;
}

/**
 * The pre-sort from the files a pull request changed: internal when every one is a test, CI, docs,
 * lockfile or tool settings file. Null when there are none, or when it changed more than were read.
 */
export function presortFiles(files: { paths: string[]; total: number } | null): PresortVerdict | null {
  if (!files || !files.paths.length || files.total > files.paths.length) return null;
  return files.paths.every(isQuietFile) ? { kind: "internal", reason: "only_tests_ci_docs" } : null;
}
