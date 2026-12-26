import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiUsage } from "@/lib/agents/gemini";
import type { PullVerdict } from "./analyse";
import type { Candidate } from "./candidates";
import { writtenByDefault } from "./picks";
import { vocabularyOf } from "./vocabulary";
import { changesToWrite, heldByOffGroup, linesFromAnswer, writeLines, type Change } from "./write";

const usage: AiUsage = { check: async () => null, recordModel: async () => undefined, recordSearches: async () => undefined, recordImages: async () => undefined };
const cand = (ref: string, title: string, over: Partial<Candidate> = {}): Candidate => ({
  ref,
  repo: "acme-example/app",
  number: Number(ref.slice(1)) + 100,
  url: `https://github.com/acme-example/app/pull/${ref.slice(1)}`,
  title,
  labels: [],
  body: "",
  releaseNote: null,
  files: null,
  filesTotal: null,
  ...over,
});
const v = (ref: string, kind: PullVerdict["kind"], off = false): PullVerdict => ({ ref, kind, off, why: "", evidence: "" });

const CANDS = [
  cand("P1", "fix: reset links last 24 hours"),
  cand("P2", "feat: CSV export", { releaseNote: "You can now download any report as a CSV file." }),
  cand("P3", "perf: faster dashboard"),
  cand("P4", "feat: invites (1 of 2)"),
  cand("P5", "feat: invites (2 of 2)"),
  cand("P6", "Split billing into modules"),
  cand("P7", "feat: AI summaries (beta)"),
];
const ANALYSIS = {
  verdicts: { P1: v("P1", "fix"), P2: v("P2", "feature"), P3: v("P3", "improvement"), P4: v("P4", "internal"), P5: v("P5", "feature"), P6: v("P6", "internal"), P7: v("P7", "feature", true) },
  groups: [["P4", "P5"]],
};

describe("what gets written", () => {
  it("writes features and improvements that aren't turned off, new things first, a group as one change", () => {
    expect(writtenByDefault(v("P1", "fix"))).toBe(false);
    expect(writtenByDefault(v("P7", "feature", true))).toBe(false);
    expect(changesToWrite(CANDS, ANALYSIS)).toEqual([
      { refs: ["P2"], kind: "feature" },
      { refs: ["P5"], kind: "feature" },
      { refs: ["P3"], kind: "improvement" },
    ]);
  });

  it("follows a person's ticks: in for a fix, an off feature or an internal part of a group, out for a feature", () => {
    expect(changesToWrite(CANDS, ANALYSIS, { in: ["P1", "P7", "P4"], out: ["P2"] })).toEqual([
      { refs: ["P4", "P5"], kind: "feature" },
      { refs: ["P7"], kind: "feature" },
      { refs: ["P3"], kind: "improvement" },
      { refs: ["P1"], kind: "fix" },
    ]);
    expect(changesToWrite(CANDS, ANALYSIS, { out: ["P2", "P3", "P5"] })).toEqual([]);
  });

  it("holds back a whole group when one of it ships turned off, until a person ticks it in", () => {
    // P7 says it ships turned off; P2 is a small change to the same feature, grouped with it.
    const grouped = { ...ANALYSIS, groups: [["P4", "P5"], ["P2", "P7"]] };
    expect(heldByOffGroup(grouped)).toEqual(new Set(["P2"]));
    expect(changesToWrite(CANDS, grouped)).toEqual([
      { refs: ["P5"], kind: "feature" },
      { refs: ["P3"], kind: "improvement" },
    ]);
    // Ticking the off one in lets the whole group through.
    expect(heldByOffGroup(grouped, { in: ["P7"] })).toEqual(new Set());
    expect(changesToWrite(CANDS, grouped, { in: ["P7"] })[0]).toEqual({ refs: ["P2", "P7"], kind: "feature" });
    // Ticking a held one in writes it alone; the off one still waits.
    expect(changesToWrite(CANDS, grouped, { in: ["P2"] })).toContainEqual({ refs: ["P2"], kind: "feature" });
    expect(changesToWrite(CANDS, grouped, { in: ["P2"] }).flatMap((c) => c.refs)).not.toContain("P7");
  });
});

describe("holding the writer's lines to their changes", () => {
  const changes: Change[] = [
    { refs: ["P2"], kind: "feature" },
    { refs: ["P4", "P5"], kind: "feature" },
  ];

  it("drops a line that names no pull request it was given, and a ref already used", () => {
    const { lines, uncited } = linesFromAnswer(
      {
        lines: [
          { refs: ["P2"], title: "Download reports as CSV", text: "You can now download any report as a CSV file." },
          { refs: ["P9"], title: "Something new", text: "A thing we made up." },
          { refs: [], title: "No refs", text: "Uncited." },
          { refs: ["P2", "P4"], title: "Invite teammates", text: "Admins can invite teammates by email." },
        ],
      },
      changes,
    );
    expect(uncited).toBe(2);
    expect(lines.map((l) => [l.id, l.refs])).toEqual([
      ["L1", ["P2"]],
      ["L2", ["P4"]],
    ]);
  });

  it("fixes dashes, notes AI tells, and never returns more lines than changes", () => {
    const { lines } = linesFromAnswer(
      {
        lines: [
          { refs: ["P2"], title: "CSV export — at last", text: "Download any report – as a CSV file - from Reports." },
          { refs: ["P4"], title: "Invites", text: "A seamless way to delve into teamwork." },
          { refs: ["P5"], title: "Extra", text: "One line too many." },
        ],
      },
      changes,
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ title: "CSV export, at last", text: "Download any report, as a CSV file, from Reports.", tells: [] });
    expect(lines[1]!.tells.length).toBeGreaterThan(0);
  });

  it("reads nothing from an answer of the wrong shape", () => {
    expect(linesFromAnswer({ lines: "nope" }, changes)).toEqual({ lines: [], uncited: 0 });
  });
});

describe("writeLines", () => {
  afterEach(() => vi.unstubAllEnvs());
  const input = { vocabulary: vocabularyOf({ name: "Acme Reports", catalog: undefined as never }, null), heading: "What's new" };

  it("sends each change with its pull requests' words, in the brand's language", async () => {
    vi.stubEnv("CONTENT_LANGUAGE_ENABLED", "true");
    const generate = vi.fn(async () => JSON.stringify({ lines: [{ refs: ["P2"], title: "Rapports en CSV", text: "Téléchargez un rapport en CSV." }] }));
    const out = await writeLines([{ refs: ["P2"], kind: "feature" }], CANDS, input, { usage: { ...usage, brandLanguage: async () => "fr" }, generate });
    expect(out?.lines).toHaveLength(1);
    const [prompt] = generate.mock.calls[0] as unknown as [string];
    expect(prompt).toContain('Write the "What\'s new" section of the newsletter "Acme Reports"');
    expect(prompt).toContain("C1 (feature), refs: P2\nP2 (acme-example/app)\nTitle: feat: CSV export");
    expect(prompt).toContain("Release note: You can now download any report as a CSV file.");
    expect(prompt).toMatch(/French|français/i);
  });

  it("is null when the model fails, and calls nothing with no changes", async () => {
    expect(await writeLines([{ refs: ["P2"], kind: "feature" }], CANDS, input, { usage, generate: vi.fn(async () => null) })).toBeNull();
    const generate = vi.fn();
    expect(await writeLines([], CANDS, input, { usage, generate })).toEqual({ lines: [], uncited: 0 });
    expect(generate).not.toHaveBeenCalled();
  });
});
