/**
 * vizzy-engine-check.ts: read Vizzy's deployed engine and say whether it runs with the settings
 * agents/root_agent/deploy.sh sends (ADR-0037). READ ONLY: one GET of the engine and, with
 * --telemetry true, one GET of the Telemetry API's state. It changes nothing.
 *
 * deploy.sh runs it after every deploy, and on its own with --check:
 *   AGENT_ENGINE_ID=<id> PROJECT=<your-project> CANVAS_CALLBACK_URL=https://app.example.com bash agents/root_agent/deploy.sh --check
 * Or by hand, from the repo root:
 *   npx tsx scripts/vizzy-engine-check.ts --project <your-project> --engine <id> --callback https://app.example.com
 * Flags: --region (default us-central1), --model (default: model_config.py's), --stamp and
 * --telemetry (true or false, default false), --service-account (default root-agent@<project>).
 * The expectations come only from these flags, never from the environment.
 *
 * Exit 0: the settings match (warnings may follow). Exit 1: anything else, including a bad flag
 * or a refused read. deploy.sh turns a failure after a deploy into its own exit 3.
 *
 * Auth = Application Default Credentials (`gcloud auth application-default login`) that can read
 * the engine (aiplatform.reasoningEngines.get) and, for telemetry, the project's services
 * (serviceusage.services.get). A 429 or 503 answer is asked again after 1, 2 and 4 seconds.
 * "OK" means the settings match; it doesn't show that Vizzy answers, so send one chat turn too.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseOperatorArgs, printHeader, refuse } from "./lib/operatorCli";
import { DEPLOY_PATTERNS, defaultModelIn, engineEnvProblems, expectedEngineEnv, type ReportedEnv } from "./lib/vizzyEngineEnv";

const TOOL = "vizzy-engine-check";
const VALUED = ["project", "region", "engine", "callback", "model", "stamp", "telemetry", "service-account"] as const;
const args = parseOperatorArgs(TOOL, process.argv.slice(2), VALUED, []);

/** model_config.py's default model, read from the repo root, or undefined. */
function modelConfigDefault(): string | undefined {
  try {
    return defaultModelIn(readFileSync(join(process.cwd(), "agents", "root_agent", "model_config.py"), "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * One flag's value, checked with deploy.sh's pattern. Refuses (exit 1) when missing or wrong.
 * `tidy` runs first, as deploy.sh drops a trailing slash from the callback before its check.
 */
function flag(name: (typeof VALUED)[number], pattern: string, fallback?: string, tidy: (v: string) => string = (v) => v): string {
  const value = tidy((args.get(name) ?? fallback ?? "").trim());
  if (!value) refuse(TOOL, `--${name} is needed.`);
  if (!new RegExp(pattern).test(value)) refuse(TOOL, `--${name} isn't valid (got "${value.slice(0, 80)}").`);
  return value;
}

const DEFAULT_MODEL = modelConfigDefault();
const project = flag("project", DEPLOY_PATTERNS.project);
const engine = flag("engine", DEPLOY_PATTERNS.engine);
const region = flag("region", DEPLOY_PATTERNS.region, "us-central1");
const callback = flag("callback", DEPLOY_PATTERNS.callback, undefined, (v) => v.replace(/\/$/, ""));
const model = flag("model", DEPLOY_PATTERNS.model, DEFAULT_MODEL);
const stamp = flag("stamp", DEPLOY_PATTERNS.onOff, "false") === "true";
const telemetry = flag("telemetry", DEPLOY_PATTERNS.onOff, "false") === "true";
const serviceAccount = flag("service-account", DEPLOY_PATTERNS.serviceAccount, `root-agent@${project}.iam.gserviceaccount.com`);

/** The waits before asking again after a rate limit or a moment of unavailability. */
const RETRY_DELAYS_MS: readonly number[] = [1000, 2000, 4000];
const RETRY_STATUSES = new Set([429, 503]);
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** One GET with the token, asked again on a 429 or 503. The body is JSON, or null. */
async function getJson(url: string, token: string): Promise<{ status: number; body: unknown }> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { method: "GET", headers: { Authorization: `Bearer ${token}` } });
    if (RETRY_STATUSES.has(res.status) && attempt < RETRY_DELAYS_MS.length) {
      await res.body?.cancel().catch(() => {});
      await wait(RETRY_DELAYS_MS[attempt]!);
      continue;
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body };
  }
}

const field = (obj: unknown, key: string): unknown => (obj && typeof obj === "object" ? (obj as Record<string, unknown>)[key] : undefined);

/** Why the engine couldn't be read, with what to do. */
function engineReadProblem(status: number): string {
  if (status === 404) return `There is no engine ${engine} in ${project}, ${region}. Check AGENT_ENGINE_ID and REGION.`;
  if (status === 401 || status === 403) {
    return `Google refused to read engine ${engine} (${status}). Your Application Default Credentials need aiplatform.reasoningEngines.get on ${project}: run gcloud auth application-default login.`;
  }
  return `Reading engine ${engine} failed (${status}). Try again in a minute.`;
}

async function main(): Promise<void> {
  printHeader(TOOL, { project, target: `engine ${engine} in ${region}, read only, with Application Default Credentials` }, [
    `expecting: model ${model}, stamp ${stamp}, telemetry ${telemetry}, runs as ${serviceAccount}`,
  ]);
  const { getAccessToken } = await import("@/lib/agents/agentRuntime");
  const token = await getAccessToken();

  const url = `https://${region}-aiplatform.googleapis.com/v1beta1/projects/${project}/locations/${region}/reasoningEngines/${engine}`;
  const read = await getJson(url, token);
  const problems: string[] = [];
  const warnings: string[] = [];
  if (read.status < 200 || read.status > 299) {
    problems.push(engineReadProblem(read.status));
  } else {
    const spec = field(read.body, "spec");
    const env = field(field(spec, "deploymentSpec"), "env");
    const sa = field(spec, "serviceAccount");
    const expected = expectedEngineEnv({ project, callback, model, stamp, telemetry });
    const report = engineEnvProblems(expected, Array.isArray(env) ? (env as ReportedEnv[]) : [], typeof sa === "string" ? sa : "", serviceAccount, DEFAULT_MODEL);
    problems.push(...report.problems);
    warnings.push(...report.warnings);
  }

  if (telemetry) {
    const setup = `bash infra/agent/setup.sh traces ${project}`;
    const api = await getJson(`https://serviceusage.googleapis.com/v1/projects/${project}/services/telemetry.googleapis.com`, token);
    const state = field(api.body, "state");
    if (api.status < 200 || api.status > 299 || typeof state !== "string") {
      warnings.push(`Couldn't read whether the Telemetry API is on in ${project} (${api.status}). Traces need it: ${setup}.`);
    } else if (state !== "ENABLED") {
      problems.push(`The Telemetry API is ${state.toLowerCase().slice(0, 40)} in ${project}, so the engine can't send traces. Run ${setup}, then deploy again.`);
    }
  }

  for (const w of warnings) console.log(`[${TOOL}] warning: ${w}`);
  for (const p of problems) console.log(`[${TOOL}] problem: ${p}`);
  if (problems.length) {
    console.log(`[${TOOL}] NOT OK: ${problems.length === 1 ? "1 problem" : `${problems.length} problems`} above. Nothing was changed.`);
    process.exitCode = 1;
    return;
  }
  console.log(`[${TOOL}] OK: the engine's settings match. This does not show that Vizzy answers: send one chat turn.`);
}

main().catch((err) => {
  // The first line of the error only: Google's auth errors say what is missing, and hold no secret.
  const line = ((err instanceof Error ? err.message : String(err)).split("\n")[0] ?? "").slice(0, 200).replace(/[\s:.]+$/, "");
  console.log(`[${TOOL}] NOT OK: the check couldn't run: ${line || "error"}. Check your Application Default Credentials: gcloud auth application-default login.`);
  process.exitCode = 1;
});
