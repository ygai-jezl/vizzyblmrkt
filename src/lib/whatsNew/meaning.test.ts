import { describe, expect, it, vi } from "vitest";
import type { AiUsage } from "@/lib/agents/gemini";
import type { Candidate } from "./candidates";
import { checkMeaning, codeProblems, lineSource, namesIn } from "./meaning";
import type { WrittenLine } from "./write";

const usage: AiUsage = { check: async () => null, recordModel: async () => undefined, recordSearches: async () => undefined, recordImages: async () => undefined };
const cand = (ref: string, title: string, over: Partial<Candidate> = {}): Candidate => ({
  ref,
  repo: "acme-example/app",
  number: 100 + Number(ref.slice(1)),
  url: "https://github.com/acme-example/app/pull/1",
  title,
  labels: [],
  body: "",
  releaseNote: null,
  files: null,
  filesTotal: null,
  ...over,
});

const CANDS = [
  cand("P1", "feat(reports): CSV export", { releaseNote: "You can now download any report as a CSV file from the Reports page.", files: ["src/app/reports/export.ts"] }),
  cand("P2", "perf: cache dashboard totals", { body: "Totals refresh every 5 minutes, so the dashboard opens much faster. Ships in v2.4." }),
  cand("P3", "feat: AI summaries", { labels: ["beta"], releaseNote: "AI summaries of reports are in beta, for Pro plans." }),
];
const NAMES = ["Acme Reports", "Workspace"];
const src = (...refs: string[]) => lineSource(refs, CANDS);
const problems = (title: string, text: string, refs: string[], english = true) => codeProblems({ title, text }, src(...refs), { names: NAMES, english });
const line = (id: string, refs: string[], title: string, text: string): WrittenLine => ({ id, refs, title, text, tells: [] });

describe("the code check", () => {
  it("passes a line that keeps to its source", () => {
    expect(problems("Download reports as CSV", "You can now download any report as a CSV file from the Reports page.", ["P1"])).toEqual([]);
    expect(problems("A faster dashboard", "Totals refresh every 5 minutes in v2.4, so your Workspace dashboard opens faster.", ["P2"])).toEqual([]);
  });

  it("fails a number, version or percentage its source doesn't have", () => {
    expect(problems("A faster dashboard", "The dashboard now opens 3x faster.", ["P2"])).toContain("new_number");
    expect(problems("A faster dashboard", "Totals refresh every 10 minutes.", ["P2"])).toContain("new_number");
    expect(problems("A faster dashboard", "Up to 50% faster in v2.5.", ["P2"])).toContain("new_number");
  });

  it("fails a name its source and the product don't have", () => {
    expect(problems("CSV export", "Download any report as a CSV file, or send it to Slack.", ["P1"])).toContain("new_name");
    expect(problems("CSV export", "Download reports from GitHub.", ["P1"])).toContain("new_name");
    // A capitalised first word, and a name the source has in another case, are fine.
    expect(problems("Reports as CSV", "Reports can be downloaded as a csv file.", ["P1"])).toEqual([]);
  });

  it("fails a plan or limit word the source doesn't say, and a limit it states that the line leaves out", () => {
    expect(problems("CSV export for everyone", "Free for every report.", ["P1"])).toEqual(expect.arrayContaining(["new_plan_word"]));
    expect(problems("AI summaries", "Every report now has an AI summary.", ["P3"])).toContain("drops_limit");
    expect(problems("AI summaries in beta", "Pro plans get an AI summary of each report, in beta.", ["P3"])).toEqual([]);
  });

  it("notes AI tells", () => {
    expect(problems("CSV export", "A seamless way to download any report as a CSV file.", ["P1"])).toContain("ai_tell");
  });

  it("checks only numbers and names written like names in another language", () => {
    expect(problems("Résumés IA", "Chaque rapport a un résumé.", ["P3"], false)).toEqual([]);
    expect(problems("Tableau", "Il s'ouvre 3 fois plus vite.", ["P2"], false)).toContain("new_number");
    expect(namesIn("Envoyez-le vers Slack", false)).toEqual([]);
    expect(namesIn("Envoyez-le vers GitHub ou OAuth2", false)).toEqual(["GitHub", "OAuth2"]);
  });
});

/** A model that answers each check call from a list, in turn, and records the prompts. */
function judgeWith(...answers: Array<unknown | null>) {
  const prompts: string[] = [];
  const generate = vi.fn(async (prompt: string) => {
    prompts.push(prompt);
    const next = answers.shift();
    return next == null ? null : JSON.stringify(next);
  });
  return { generate, prompts };
}
const same = (id: string) => ({ line: id, verdict: "same", problem: "", fixed: { title: "", text: "" } });
const opts = { names: NAMES, language: "en" };

describe("checkMeaning", () => {
  it("passes a line both checks pass, and sends each line with its source", async () => {
    const { generate, prompts } = judgeWith({ checks: [same("L1")] });
    const out = await checkMeaning([line("L1", ["P1"], "Download reports as CSV", "You can now download any report as a CSV file.")], CANDS, opts, { usage, generate });
    expect(out).toEqual([expect.objectContaining({ id: "L1", check: "passed", problems: [] })]);
    expect(prompts[0]).toContain("L1\nTitle: Download reports as CSV\nText: You can now download any report as a CSV file.\nSource:\nP1 (acme-example/app)");
    expect(generate).toHaveBeenCalledTimes(1);
    // Never a thinking cap: capped, the check let through a claim its pull request never made.
    expect((generate.mock.calls[0] as unknown as [string, Record<string, unknown>])[1]).not.toHaveProperty("thinkingBudget");
  });

  it("uses the checker's rewrite for a line that adds, once it passes both checks again", async () => {
    const { generate, prompts } = judgeWith(
      { checks: [{ line: "L1", verdict: "adds", problem: "Says it is twice as fast.", fixed: { title: "A faster dashboard", text: "The dashboard opens much faster." } }] },
      { checks: [same("L1")] },
    );
    const out = await checkMeaning([line("L1", ["P2"], "A faster dashboard", "The dashboard opens twice as fast.")], CANDS, opts, { usage, generate });
    expect(out[0]).toMatchObject({ check: "rewritten", text: "The dashboard opens much faster.", original: { text: "The dashboard opens twice as fast." } });
    expect(prompts[1]).toContain("Text: The dashboard opens much faster.");
  });

  it("flags a dropped beta that code finds, though the model said same and wrote no rewrite", async () => {
    const { generate } = judgeWith({ checks: [same("L1")] });
    const written = line("L1", ["P3"], "AI summaries", "Every report now has an AI summary.");
    const out = await checkMeaning([written], CANDS, opts, { usage, generate });
    expect(out[0]).toMatchObject({ check: "flagged", problems: ["drops_limit"], text: written.text });
  });

  it("flags a rewrite the second check fails, keeping the first words beside it", async () => {
    const { generate } = judgeWith(
      { checks: [{ line: "L1", verdict: "drops", problem: "No beta.", fixed: { title: "AI summaries in beta", text: "AI summaries of every report, in beta for Pro plans." } }] },
      { checks: [{ line: "L1", verdict: "adds", problem: "Says every report has one.", fixed: { title: "", text: "" } }] },
    );
    const out = await checkMeaning([line("L1", ["P3"], "AI summaries", "AI summaries of every report.")], CANDS, opts, { usage, generate });
    expect(out[0]).toMatchObject({
      check: "flagged",
      problems: ["adds"],
      note: "Says every report has one.",
      text: "AI summaries of every report, in beta for Pro plans.",
      original: { text: "AI summaries of every report." },
    });
  });

  it("keeps the first words, flagged, when the rewrite adds a number of its own", async () => {
    const { generate } = judgeWith({ checks: [{ line: "L1", verdict: "adds", problem: "Adds a claim.", fixed: { title: "Faster", text: "Opens 10x faster." } }] }, { checks: [same("L1")] });
    const out = await checkMeaning([line("L1", ["P2"], "Faster", "Opens in a flash for everyone.")], CANDS, opts, { usage, generate });
    expect(out[0]).toMatchObject({ check: "flagged", text: "Opens in a flash for everyone." });
    expect(out[0]!.original).toBeUndefined();
    expect(out[0]!.problems).toEqual(expect.arrayContaining(["new_plan_word", "adds"]));
  });

  it("says unchecked, never passed, when the model can't check, and flags what code failed", async () => {
    const { generate } = judgeWith(null);
    const out = await checkMeaning(
      [line("L1", ["P1"], "Download reports as CSV", "Download any report as a CSV file."), line("L2", ["P2"], "Faster", "Opens 3x faster.")],
      CANDS,
      opts,
      { usage, generate },
    );
    expect(out.map((l) => [l.id, l.check])).toEqual([
      ["L1", "unchecked"],
      ["L2", "flagged"],
    ]);
  });

  it("ignores a verdict for a line it wasn't sent", async () => {
    const { generate } = judgeWith({ checks: [same("L9"), same("L1")] });
    const out = await checkMeaning([line("L1", ["P1"], "CSV export", "Download any report as a CSV file.")], CANDS, opts, { usage, generate });
    expect(out.map((l) => l.check)).toEqual(["passed"]);
  });
});
