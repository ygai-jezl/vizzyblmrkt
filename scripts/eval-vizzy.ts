/**
 * eval-vizzy.ts: `npm run eval:vizzy`, Vizzy's test set. It runs agents/evals/run.py in Vizzy's
 * own venv, the one way to run it:
 *
 *   npm run eval:vizzy -- --dry-run                         every set checked, the cases, the estimate
 *   npm run eval:vizzy -- --profile pr --project <dev project id>
 *   npm run eval:vizzy -- --profile quick --family routing  with GEMINI_API_KEY in your own shell
 *
 * Before anything runs it checks agents/.venv has the ADK agents/root_agent/requirements.txt pins
 * (2.2.0 today), then asks the runner's dry
 * run which cases the profile takes and their tokens. It prices them from
 * src/lib/plans/modelPrices.ts at the prices in force today, and sets the cap at gate.json's
 * cap_factor (1.5) times that estimate unless --cap says otherwise.
 *
 * A dry run stops there: no Google call and no cost. A real run first says which project and
 * location it bills, then gets a short-lived access token (your own login, or --impersonate a
 * service account), and starts the runner with a clean environment: the token, the project, the
 * location, the prices and the cap, and nothing else from your shell. The runner stops before a
 * case would pass the cap and says where it stopped. Exit: the runner's (0 pass, 1 fail, 2 usage).
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PRICES_CHECKED_ON } from "@/lib/plans/modelPrices";
import {
  USAGE,
  adkPin,
  billingLine,
  capFor,
  childEnv,
  estimateUsd,
  parseEvalArgs,
  priceTable,
  runnerFlags,
  usd,
  type DryRun,
} from "./lib/evalVizzy";

const ROOT = process.cwd();
const PYTHON = join(ROOT, "agents", ".venv", "bin", "python");
const RUNNER = join(ROOT, "agents", "evals", "run.py");
const REQUIREMENTS = join(ROOT, "agents", "root_agent", "requirements.txt");
const CLOUD_SCOPE = "https://www.googleapis.com/auth/cloud-platform";

function stop(message: string, code = 2): never {
  console.error(`eval:vizzy: ${message}`);
  process.exit(code);
}

function checkVenv(env: NodeJS.ProcessEnv): void {
  if (!existsSync(PYTHON)) {
    stop("agents/.venv is missing. Make it as agents/root_agent/AGENTS.md says, then run this again.");
  }
  const pinned = adkPin(readFileSync(REQUIREMENTS, "utf8"));
  if (!pinned) stop("agents/root_agent/requirements.txt pins no exact google-adk version (google-adk==X).");
  const got = spawnSync(PYTHON, ["-c", "import google.adk; print(google.adk.__version__)"], { env, encoding: "utf8" });
  const version = (got.stdout ?? "").trim();
  if (got.status !== 0 || version !== pinned) {
    stop(`agents/.venv has ADK ${version || "missing"}; agents/root_agent/requirements.txt pins ${pinned}. Install that into the venv, then run this again.`);
  }
}

/** The runner's own dry run, as JSON: it validates every set and counts the tokens. */
function dryRun(flags: string[], env: NodeJS.ProcessEnv): DryRun {
  const got = spawnSync(PYTHON, [RUNNER, ...flags, "--dry-run", "--json"], { env, encoding: "utf8" });
  if (got.status !== 0) {
    process.stderr.write(got.stdout ?? "");
    process.stderr.write(got.stderr ?? "");
    stop("the runner's dry run failed; nothing was run.", got.status ?? 2);
  }
  const line = (got.stdout ?? "").trim().split("\n").pop() ?? "";
  return JSON.parse(line) as DryRun;
}

async function accessToken(impersonate?: string): Promise<string> {
  const { GoogleAuth, Impersonated } = await import("google-auth-library");
  const auth = new GoogleAuth({ scopes: [CLOUD_SCOPE] });
  if (!impersonate) {
    const token = await auth.getAccessToken();
    if (!token) stop("no access token from your login (gcloud auth application-default login).");
    return token;
  }
  const target = new Impersonated({
    sourceClient: (await auth.getClient()) as never,
    targetPrincipal: impersonate,
    targetScopes: [CLOUD_SCOPE],
    lifetime: 3600,
    delegates: [],
  });
  const { token } = await target.getAccessToken();
  if (!token) stop(`no access token for ${impersonate}: can your login impersonate it?`);
  return token;
}

async function main(): Promise<void> {
  const parsed = parseEvalArgs(process.argv.slice(2));
  if (!parsed.ok) stop(`${parsed.error}\n\n${USAGE}`);
  const args = parsed.args;
  if (args.help) {
    console.log(USAGE);
    return;
  }
  const path = process.env.PATH;
  const bare = childEnv(path, null);
  checkVenv(bare);

  const flags = runnerFlags(args);
  const dry = dryRun(flags, bare);
  const today = new Date().toISOString().slice(0, 10);
  const prices = priceTable([dry.model, dry.judge], today);
  const estimate = estimateUsd(dry, prices);
  const cap = capFor(estimate, dry.cap_factor, args.cap);

  if (args.dryRun) {
    const shown = spawnSync(PYTHON, [RUNNER, ...flags, "--dry-run"], { env: bare, encoding: "utf8" });
    process.stdout.write(shown.stdout ?? "");
    console.log(
      `Estimate: about ${usd(estimate)} at the prices in force on ${today} (src/lib/plans/modelPrices.ts, read on ${PRICES_CHECKED_ON}), ` +
        `before any cache discount. A real run's cap: ${usd(cap)}.`,
    );
    console.log("Dry run: no Google call was made.");
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const billing = billingLine(args, Boolean(apiKey));
  if (!billing) stop("name a project with --project <id>, or set GEMINI_API_KEY in your own shell. Add --dry-run to only check.");
  console.log(billing);
  console.log(`${dry.case_runs} case run(s), estimate ${usd(estimate)}, cap ${usd(cap)}.`);

  const env = args.project
    ? childEnv(path, { project: args.project, location: args.location, token: await accessToken(args.impersonate) })
    : childEnv(path, { apiKey: apiKey! });
  const run = spawnSync(PYTHON, [RUNNER, ...flags, "--prices", JSON.stringify(prices), "--cap", cap.toFixed(2)], {
    env,
    stdio: "inherit",
  });
  process.exit(run.status ?? 1);
}

main().catch((err: unknown) => stop(err instanceof Error ? err.message : String(err), 1));
