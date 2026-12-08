import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pricesFor } from "@/lib/plans/modelPrices";
import { adkPin, billingLine, capFor, childEnv, estimateUsd, parseEvalArgs, priceTable, runnerFlags, type DryRun } from "./evalVizzy";

// The wrapper's pure parts: its flags, the price of a run from the one price table, the cap, and
// the clean environment the runner gets. The last test runs the runner's own dry run on the
// test set's small fixture sets when agents/.venv is there, as the wrapper does: no Google call.

describe("eval:vizzy flags", () => {
  it("takes the plan's flags and passes the runner what it needs", () => {
    const got = parseEvalArgs(["--profile", "pr", "--project", "my-dev-project", "--family", "routing,arguments", "--case=t-1", "--omit", "notes", "--mode", "fast", "--dry-run"]);
    expect(got.ok).toBe(true);
    if (!got.ok) return;
    expect(got.args).toMatchObject({ profile: "pr", project: "my-dev-project", location: "global", families: ["routing", "arguments"], cases: ["t-1"], omit: ["notes"], dryRun: true });
    expect(runnerFlags(got.args)).toEqual(["--profile", "pr", "--mode", "fast", "--family", "routing", "--family", "arguments", "--case", "t-1", "--omit", "notes"]);
  });

  it.each([
    [["--profile", "nightly"], "--profile"],
    [["--project", "Not_A_Project"], "--project"],
    [["--omit", "everything"], "--omit"],
    [["--cap", "-1"], "--cap"],
    [["--cap"], "needs a value"],
    [["--impersonate", "eval-runner@my-dev-project.iam.gserviceaccount.com"], "goes with --project"],
    [["--holdout"], "not a flag"],
    [["pr"], "not a flag"],
  ])("refuses %j", (argv, message) => {
    const got = parseEvalArgs(argv);
    expect(got.ok).toBe(false);
    if (!got.ok) expect(got.error).toContain(message);
  });
});

describe("eval:vizzy ADK", () => {
  it("reads the ADK version from Vizzy's own requirements.txt, so a pull request that bumps it is run on the new one", () => {
    expect(adkPin("# a comment\ngoogle-adk[a2a]==2.2.0\n")).toBe("2.2.0");
    expect(adkPin("google-adk==2.3.1  # pinned\nother==1\n")).toBe("2.3.1");
    expect(adkPin("google-adk[a2a]>=2.2\n")).toBeNull();
    expect(adkPin("google-adk==2.2.0\ngoogle-adk==2.3.0\n")).toBeNull();
    expect(adkPin("")).toBeNull();
  });
});

describe("eval:vizzy price and cap", () => {
  const dry: Pick<DryRun, "tokens" | "model" | "judge"> = {
    model: "gemini-3.8-flash",
    judge: "gemini-3.1-pro-preview",
    tokens: { vizzy: { input: 1_000_000, output: 100_000 }, judge: { input: 500_000, output: 50_000 } },
  };

  it("prices from modelPrices.ts at the prices in force on the day", () => {
    const before = priceTable([dry.model, dry.judge, null], "2026-12-09");
    const after = priceTable([dry.model, dry.judge], "2027-01-02");
    expect(before["gemini-3.8-flash"]).toEqual(pricesFor("gemini-3.8-flash", "2026-12-09").tokens);
    expect(after["gemini-3.8-flash"]!.input).toBe(2 * before["gemini-3.8-flash"]!.input);
    // Flash 0.75 and 3.75, the pro judge 2 and 12, per 1M tokens.
    expect(estimateUsd(dry, before)).toBeCloseTo(0.75 + 0.375 + 1 + 0.6, 6);
    expect(estimateUsd({ ...dry, judge: null, tokens: { vizzy: dry.tokens.vizzy } }, before)).toBeCloseTo(1.125, 6);
  });

  it("caps at 1.5 times the estimate unless --cap says otherwise", () => {
    expect(capFor(0.88, 1.5)).toBe(1.32);
    expect(capFor(0.881, 1.5)).toBe(1.33);
    expect(capFor(0, 1.5)).toBe(0.01);
    expect(capFor(0.88, 1.5, 5)).toBe(5);
  });
});

describe("eval:vizzy environment", () => {
  it("passes the runner nothing from the shell but PATH and the run's own credentials", () => {
    const vertex = childEnv("/usr/bin", { project: "my-dev-project", location: "global", token: "short-lived" });
    expect(Object.keys(vertex).sort()).toEqual(
      [
        "ADK_CAPTURE_MESSAGE_CONTENT_IN_SPANS",
        "GOOGLE_CLOUD_LOCATION",
        "GOOGLE_CLOUD_PROJECT",
        "GOOGLE_GENAI_USE_VERTEXAI",
        "OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT",
        "PATH",
        "PYTHONDONTWRITEBYTECODE",
        "PYTHONNOUSERSITE",
        "PYTHONUNBUFFERED",
        "VIZZY_STAMP_ENABLED",
        "YG_EVAL_ACCESS_TOKEN",
      ].sort(),
    );
    expect(vertex).not.toHaveProperty("HOME");
    expect(vertex).not.toHaveProperty("GOOGLE_APPLICATION_CREDENTIALS");
    const key = childEnv("/usr/bin", { apiKey: "k" });
    expect(key).toMatchObject({ GOOGLE_GENAI_USE_VERTEXAI: "false", GEMINI_API_KEY: "k" });
    expect(key).not.toHaveProperty("YG_EVAL_ACCESS_TOKEN");
    expect(childEnv(undefined, null)).not.toHaveProperty("GEMINI_API_KEY");
  });

  it("names what a real run bills before any call", () => {
    expect(billingLine({ project: "my-dev-project", location: "global" }, true)).toBe(
      "This run calls Gemini on Vertex AI in project my-dev-project at global, as your own login.",
    );
    expect(billingLine({ location: "global" }, true)).toContain("GEMINI_API_KEY");
    expect(billingLine({ location: "global" }, false)).toBeNull();
  });
});

const PYTHON = join(process.cwd(), "agents", ".venv", "bin", "python");

describe.skipIf(!existsSync(PYTHON))("the runner's dry run, as the wrapper reads it", () => {
  it("validates the fixture sets and counts their tokens, with no Google call", () => {
    const sets = join(process.cwd(), "agents", "evals", "tests", "fixtures", "sets");
    const got = spawnSync(PYTHON, [join("agents", "evals", "run.py"), "--profile", "pr", "--dry-run", "--json", "--sets", sets], {
      env: childEnv(process.env.PATH, null),
      encoding: "utf8",
    });
    expect(got.status).toBe(0);
    const dry = JSON.parse(got.stdout.trim().split("\n").pop()!) as DryRun;
    expect(dry.cases.map((c) => c.id)).toEqual(["s-no-write-01", "s-typed-ctx-01", "s-hidden-01"]);
    expect(dry.judged).toBe(false);
    expect(estimateUsd(dry, priceTable([dry.model, dry.judge], "2026-12-09"))).toBeGreaterThan(0);
  });
});
