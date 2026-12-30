import { describe, expect, it } from "vitest";
import { presortFiles, presortPull } from "./presort";
import { releaseNoteOf } from "./releaseNote";

const pull = (title: string, over: { labels?: string[]; body?: string } = {}) => ({ title, labels: over.labels ?? [], body: over.body ?? "" });

describe("the pre-sort, before any AI", () => {
  it("leaves out chores, bumps and reverts by their titles", () => {
    expect(presortPull(pull("chore(ci): cache the build"), null)).toEqual({ kind: "internal", reason: "chore_title" });
    expect(presortPull(pull("refactor: split the reader"), null)).toEqual({ kind: "internal", reason: "chore_title" });
    expect(presortPull(pull("test!: rename helpers"), null)).toEqual({ kind: "internal", reason: "chore_title" });
    expect(presortPull(pull("Bump next from 15.1.0 to 15.1.2"), null)).toEqual({ kind: "internal", reason: "bump" });
    expect(presortPull(pull("chore(deps): update vitest"), null)).toEqual({ kind: "internal", reason: "bump" });
    expect(presortPull(pull('Revert "feat: export"'), null)).toEqual({ kind: "internal", reason: "revert" });
  });

  it("sends features, fixes, speed-ups, promotions and plain titles on to the analysis", () => {
    for (const title of ["feat(people): export to CSV", "fix: sign-in loop", "perf: faster lists", "Promote dev to main: Sites 7", "Updates", "Make the list load faster"]) {
      expect(presortPull(pull(title), null), title).toBeNull();
    }
  });

  it("leaves out the product's own skip labels and the common ones, whatever their case", () => {
    expect(presortPull(pull("feat: x", { labels: ["Internal"] }), null)).toEqual({ kind: "internal", reason: "skip_label" });
    expect(presortPull(pull("feat: x", { labels: ["skip-changelog"] }), null)).toEqual({ kind: "internal", reason: "skip_label" });
    expect(presortPull(pull("feat: x", { labels: ["ops-only"] }), { skipLabels: ["OPS-only"] })).toEqual({ kind: "internal", reason: "skip_label" });
    expect(presortPull(pull("feat: x", { labels: ["ui"] }), { skipLabels: ["ops-only"] })).toBeNull();
  });

  it("leaves out a pull request whose release note says none", () => {
    expect(presortPull(pull("feat: x", { body: "Release note: none" }), null)).toEqual({ kind: "internal", reason: "release_note_none" });
    expect(presortPull(pull("feat: x", { body: "Release note: You can export people." }), null)).toBeNull();
  });

  it("leaves out a pull request that only changed tests, CI, docs, lockfiles or tool settings", () => {
    const files = (paths: string[], total = paths.length) => ({ paths, total });
    expect(presortFiles(files(["src/lib/x.test.ts", ".github/workflows/ci.yml", "docs/notes.md", "package-lock.json", "tsconfig.json"]))).toEqual({
      kind: "internal",
      reason: "only_tests_ci_docs",
    });
    expect(presortFiles(files(["src/lib/x.test.ts", "src/app/people/page.tsx"]))).toBeNull();
    // More files changed than were read: it can't be sure.
    expect(presortFiles(files(["src/lib/x.test.ts"], 140))).toBeNull();
    expect(presortFiles(null)).toBeNull();
    expect(presortFiles(files([]))).toBeNull();
  });
});

describe("a pull request's own release note", () => {
  it("reads the line, also bold, also with the words on the next line", () => {
    expect(releaseNoteOf("Adds export.\n\nRelease note: You can export people to a CSV file.")).toEqual({ kind: "note", text: "You can export people to a CSV file." });
    expect(releaseNoteOf("**Release notes:** Lists load twice as fast.")).toEqual({ kind: "note", text: "Lists load twice as fast." });
    expect(releaseNoteOf("Release note:\nYou can pin a list.\n\nMore below.")).toEqual({ kind: "note", text: "You can pin a list." });
  });

  it("reads a section under a heading, up to the next heading", () => {
    const body = "## Summary\nInternal rework.\n\n### For users\n- You can now pin a list.\n- Pinned lists show first.\n\n## Tests\nAll pass.";
    expect(releaseNoteOf(body)).toEqual({ kind: "note", text: "You can now pin a list. Pinned lists show first." });
  });

  it("knows the heading with a colon or closing marks, and passes a long run of spaces once", () => {
    for (const heading of ["## What's new", "## What's new:", "## What's new ##", "## Changelog :  ## ", "# For users   "]) expect(releaseNoteOf(`${heading}\nYou can pin a list.`), heading).toEqual({ kind: "note", text: "You can pin a list." });
    const began = performance.now();
    expect(releaseNoteOf(`## What's new${" ".repeat(100_000)}in this one\nYou can pin a list.`)).toBeNull();
    expect(performance.now() - began).toBeLessThan(1_000);
  });

  it("reads none, n/a and the like as nothing for users", () => {
    for (const v of ["none", "N/A", "n/a.", "nothing", "-", "not user facing"]) expect(releaseNoteOf(`Release note: ${v}`), v).toEqual({ kind: "none" });
  });

  it("skips a template's empty line or comment, and finds nothing where there is none", () => {
    expect(releaseNoteOf("Release note: <!-- What users will see -->\n\nRelease note: Real words.")).toEqual({ kind: "note", text: "Real words." });
    expect(releaseNoteOf("Just a description.")).toBeNull();
    expect(releaseNoteOf("")).toBeNull();
  });

  it("keeps a long note to 500 characters", () => {
    const r = releaseNoteOf(`Release note: ${"word ".repeat(200)}`);
    expect(r?.kind === "note" && r.text.length).toBeLessThanOrEqual(500);
  });
});
