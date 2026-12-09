/**
 * The pure parts of `npm run eval:vizzy` (scripts/eval-vizzy.ts): its flags, the price of a run,
 * the cap, and the clean environment the runner gets. No files, no network, no process.env.
 *
 * Prices come only from src/lib/plans/modelPrices.ts, at the prices in force on the day of the
 * run, so no price is copied into Python and no template carries a dollar figure that goes stale.
 * The token estimate comes from the runner's dry run (gate.json's `estimate`), so the two halves
 * meet in one place each.
 */

import { pricesFor, type TokenPrices } from "@/lib/plans/modelPrices";

/** An exact google-adk pin in a requirements file, extras allowed, a comment after it allowed. */
const ADK_PIN = /^\s*google-adk(?:\[[^\]]*\])?\s*==\s*([0-9][0-9A-Za-z.+_-]*)\s*(?:#.*)?$/gm;

/**
 * The ADK version agents/root_agent/requirements.txt pins, or null when it pins none (or more than
 * one). The wrapper runs only on that ADK, and the gate checks a scorecard's `vizzy.adk` against the
 * same pin, so a pull request that bumps ADK is scored on the ADK it ships.
 */
export function adkPin(requirements: string): string | null {
  const pins = [...requirements.matchAll(ADK_PIN)].map((m) => m[1]!);
  return pins.length === 1 ? pins[0]! : null;
}
export const PROFILES = ["quick", "pr", "gate", "full"] as const;
export const MODES = ["fast", "thinking"] as const;
export const OMIT_KINDS = ["profile", "notes", "learned", "pack", "knowledge", "search"] as const;

export type Profile = (typeof PROFILES)[number];

export interface EvalArgs {
  profile: Profile;
  dryRun: boolean;
  project?: string;
  location: string;
  impersonate?: string;
  model?: string;
  mode?: (typeof MODES)[number];
  families: string[];
  cases: string[];
  omit: string[];
  privateDir?: string;
  cap?: number;
  help: boolean;
}

/** A Google Cloud project id, a location and a service account, as Google spells them. */
const PROJECT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const LOCATION = /^[a-z][a-z0-9-]{1,30}$/;
const ACCOUNT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/;

const VALUED = new Set(["profile", "project", "location", "impersonate", "model", "mode", "family", "case", "omit", "private", "cap"]);
const SWITCHES = new Set(["dry-run", "help"]);

export const USAGE = `npm run eval:vizzy -- [flags]

  --dry-run                 validate every set, list the cases and price the run; no Google call
  --profile quick|pr|gate|full   which runs (gate.json); quick by default
  --project <id>            call Gemini on Vertex AI in this project (else GEMINI_API_KEY from your shell)
  --location <loc>          where Vertex AI is called; global by default
  --impersonate <account>   use a short-lived token for this service account, made from your own login
  --cap <usd>               stop before a case would pass this; 1.5 times the estimate by default
  --family <f>, --case <id> only these (repeat or comma separate); no scorecard is written
  --model <id>, --mode fast|thinking   another model or chat mode for every case
  --omit <kind>             leave one kind of input out of the worlds: ${OMIT_KINDS.join(", ")}
  --private <dir>           the private sets (the private workflow only)`;

function list(value: string): string[] {
  return value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

/** The flags, or the first problem with them. */
export function parseEvalArgs(argv: readonly string[]): { ok: true; args: EvalArgs } | { ok: false; error: string } {
  const args: EvalArgs = { profile: "quick", dryRun: false, location: "global", families: [], cases: [], omit: [], help: false };
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]!;
    if (!raw.startsWith("--")) return { ok: false, error: `${raw} is not a flag` };
    const [flag, inline] = raw.slice(2).split(/=(.*)/s, 2) as [string, string | undefined];
    if (SWITCHES.has(flag)) {
      if (flag === "dry-run") args.dryRun = true;
      else args.help = true;
      continue;
    }
    if (!VALUED.has(flag)) return { ok: false, error: `--${flag} is not a flag of eval:vizzy` };
    const value = inline ?? argv[++i];
    if (value === undefined || value.startsWith("--")) return { ok: false, error: `--${flag} needs a value` };
    switch (flag) {
      case "profile":
        if (!(PROFILES as readonly string[]).includes(value)) return { ok: false, error: `--profile is ${PROFILES.join(", ")}` };
        args.profile = value as Profile;
        break;
      case "project":
        if (!PROJECT.test(value)) return { ok: false, error: "--project is a Google Cloud project id" };
        args.project = value;
        break;
      case "location":
        if (!LOCATION.test(value)) return { ok: false, error: "--location is a location such as global" };
        args.location = value;
        break;
      case "impersonate":
        if (!ACCOUNT.test(value)) return { ok: false, error: "--impersonate is a service account email" };
        args.impersonate = value;
        break;
      case "model":
        if (!NAME.test(value)) return { ok: false, error: "--model is a model id" };
        args.model = value;
        break;
      case "mode":
        if (!(MODES as readonly string[]).includes(value)) return { ok: false, error: "--mode is fast or thinking" };
        args.mode = value as EvalArgs["mode"];
        break;
      case "family":
      case "case":
        for (const v of list(value)) {
          if (!NAME.test(v)) return { ok: false, error: `--${flag} ${v} is not a name` };
          (flag === "family" ? args.families : args.cases).push(v);
        }
        break;
      case "omit":
        for (const v of list(value)) {
          if (!(OMIT_KINDS as readonly string[]).includes(v)) return { ok: false, error: `--omit is one of ${OMIT_KINDS.join(", ")}` };
          args.omit.push(v);
        }
        break;
      case "private":
        args.privateDir = value;
        break;
      case "cap": {
        const cap = Number(value);
        if (!Number.isFinite(cap) || cap <= 0 || cap > 1000) return { ok: false, error: "--cap is a number of US dollars, above 0 and at most 1000" };
        args.cap = cap;
        break;
      }
    }
  }
  if (args.impersonate && !args.project) return { ok: false, error: "--impersonate goes with --project" };
  return { ok: true, args };
}

/** The runner's flags for these arguments: what it needs to pick cases and settings. */
export function runnerFlags(args: EvalArgs): string[] {
  const out = ["--profile", args.profile];
  if (args.model) out.push("--model", args.model);
  if (args.mode) out.push("--mode", args.mode);
  for (const f of args.families) out.push("--family", f);
  for (const c of args.cases) out.push("--case", c);
  for (const o of args.omit) out.push("--omit", o);
  if (args.privateDir) out.push("--private", args.privateDir);
  return out;
}

/** What the runner's dry run says, as JSON (agents/evals/run.py --dry-run --json). */
export interface DryRun {
  profile: Profile;
  judged: boolean;
  model: string;
  judge: string | null;
  samples: number;
  cases: { set: string; family: string; id: string; turns: number; runs: number }[];
  private_case_runs: number;
  case_runs: number;
  tokens: { vizzy: { input: number; output: number }; judge?: { input: number; output: number } };
  cap_factor: number;
}

export type PriceTable = Record<string, TokenPrices>;

/** Each model's prices in force on `day` ("YYYY-MM-DD"), as the runner takes them. */
export function priceTable(models: readonly (string | null | undefined)[], day: string): PriceTable {
  const out: PriceTable = {};
  for (const m of models) if (m) out[m] = { ...pricesFor(m, day).tokens };
  return out;
}

/** The estimate in US dollars: the dry run's tokens at the day's prices (no cache discount). */
export function estimateUsd(dry: Pick<DryRun, "tokens" | "model" | "judge">, prices: PriceTable): number {
  const cost = (t: { input: number; output: number } | undefined, model: string | null) => {
    if (!t || !model) return 0;
    const p = prices[model];
    if (!p) throw new Error(`no price for ${model}`);
    return (t.input * p.input + t.output * p.output) / 1e6;
  };
  return cost(dry.tokens.vizzy, dry.model) + cost(dry.tokens.judge, dry.judge);
}

/** The cap: the one asked for, or `factor` times the estimate, to the cent above. */
export function capFor(estimate: number, factor: number, asked?: number): number {
  if (asked !== undefined) return asked;
  return Math.max(0.01, Math.ceil(estimate * factor * 100) / 100);
}

export const usd = (v: number) => `$${v.toFixed(2)}`;

/**
 * The runner's whole environment. Nothing else from the shell passes: no HOME, so no default
 * credentials file can be found, and never GOOGLE_APPLICATION_CREDENTIALS. Vertex AI gets the
 * project, the location and a short-lived access token; the Gemini API gets the key.
 */
export function childEnv(path: string | undefined, auth: { project: string; location: string; token: string } | { apiKey: string } | null): NodeJS.ProcessEnv {
  const env: Record<string, string> = {
    PATH: path ?? "/usr/bin:/bin",
    PYTHONDONTWRITEBYTECODE: "1",
    PYTHONNOUSERSITE: "1",
    PYTHONUNBUFFERED: "1",
    // Vizzy's version stamp on each reply, as the engine runs with it; nothing captured into traces.
    VIZZY_STAMP_ENABLED: "true",
    ADK_CAPTURE_MESSAGE_CONTENT_IN_SPANS: "false",
    OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT: "false",
  };
  if (auth && "token" in auth) {
    env.GOOGLE_GENAI_USE_VERTEXAI = "true";
    env.GOOGLE_CLOUD_PROJECT = auth.project;
    env.GOOGLE_CLOUD_LOCATION = auth.location;
    env.YG_EVAL_ACCESS_TOKEN = auth.token;
  } else if (auth) {
    env.GOOGLE_GENAI_USE_VERTEXAI = "false";
    env.GEMINI_API_KEY = auth.apiKey;
  }
  // Only these keys: the type's NODE_ENV is the app's, which the runner never reads.
  return env as NodeJS.ProcessEnv;
}

/** The one line naming what a real run bills, said before any Google call. */
export function billingLine(args: Pick<EvalArgs, "project" | "location" | "impersonate">, hasKey: boolean): string | null {
  if (args.project) {
    const as = args.impersonate ? `, as ${args.impersonate}` : ", as your own login";
    return `This run calls Gemini on Vertex AI in project ${args.project} at ${args.location}${as}.`;
  }
  if (hasKey) return "This run calls the Gemini API with GEMINI_API_KEY from your shell.";
  return null;
}
