#!/usr/bin/env node
// Check one backend's settings against the size App Hosting can hand to a rollout (ADR-0047):
// apphosting.yaml with apphosting.<env>.yaml merged over it, estimated as App Hosting's publisher
// step writes it. Past 51,200 bytes the rollout runs with no settings at all.
//
//   npm run check:settings -- --env <name>
//   npm run check:settings -- --env <name> --overlay ../deploy/apphosting.<name>.yaml
//   npm run check:settings -- --env <name> --hard
//
// Options:
//   --env <name>      required: the environment name (its file is apphosting.<name>.yaml).
//   --base <file>     the base file (default this repo's apphosting.yaml).
//   --overlay <file>  the overlay (default this repo's apphosting.<env>.yaml, when it exists;
//                     "none" for the base alone).
//   --hard            fail only past 99% of 51,200 bytes, or on a SWITCHES_ON past 32 KB: for a
//                     deployment's sync while its file still has an entry per switch. Every
//                     other problem is printed as a note.
//   --json            print the result as JSON.
//
// Node built-ins only, so it runs on a bare CI runner. Exits 1 on a problem, 2 on a usage error.

import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { apphostingDoc } from "../selfhost/envfile.mjs";
import { checkBudget, ONE_VALUE_LIMIT, STEP_OUTPUT_LIMIT } from "./apphosting-budget.mjs";
import { mergeApphosting } from "./apphosting-merge.mjs";
import { listedSwitches } from "./feature-switches.mjs";

/** Where --hard fails: within 1% of the limit, the estimate's margin many times over. */
export const HARD_BYTES = Math.floor(STEP_OUTPUT_LIMIT * 0.99);

const repoRoot = fileURLToPath(new URL("../..", import.meta.url)).replace(/[\\/]+$/, "");

function usage(message) {
  process.stderr.write(`${message}\nUsage: npm run check:settings -- --env <name> [--base apphosting.yaml] [--overlay <file>|none] [--hard] [--json]\n`);
  process.exit(2);
}

function parseArgs(argv) {
  const opts = { env: null, base: null, overlay: null, hard: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const val = argv[++i];
      if (val === undefined || val.startsWith("--")) usage(`${arg} needs a value.`);
      return val;
    };
    if (arg === "--env") opts.env = next();
    else if (arg === "--base") opts.base = next();
    else if (arg === "--overlay") opts.overlay = next();
    else if (arg === "--hard") opts.hard = true;
    else if (arg === "--json") opts.json = true;
    else usage(`Unknown option: ${arg}`);
  }
  if (!opts.env) usage("--env is required (for example --env live).");
  if (!/^[A-Za-z0-9_-]+$/.test(opts.env)) usage(`--env ${opts.env} is not a valid environment name.`);
  return opts;
}

const fromHere = (f) => (isAbsolute(f) ? f : resolve(process.cwd(), f));
const shortName = (f) => (f.startsWith(`${repoRoot}/`) ? relative(repoRoot, f) : f);

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const basePath = opts.base ? fromHere(opts.base) : join(repoRoot, "apphosting.yaml");
  if (!existsSync(basePath)) usage(`${opts.base ?? "apphosting.yaml"} not found.`);
  let overlayPath = null;
  if (opts.overlay !== "none") {
    overlayPath = opts.overlay ? fromHere(opts.overlay) : join(repoRoot, `apphosting.${opts.env}.yaml`);
    if (!existsSync(overlayPath)) {
      if (opts.overlay) usage(`${opts.overlay} not found.`);
      overlayPath = null;
    }
  }
  const resolved = mergeApphosting(
    apphostingDoc(readFileSync(basePath, "utf8")),
    overlayPath ? apphostingDoc(readFileSync(overlayPath, "utf8")) : null,
  );
  const known = listedSwitches(repoRoot).map((s) => s.name);
  const result = checkBudget(resolved, known, { envName: overlayPath ? opts.env : null });
  let problems = result.problems;
  let notes = result.notes;
  if (opts.hard) {
    const hard = [];
    if (result.bytes > HARD_BYTES) hard.push(`The published config would be about ${result.bytes.toLocaleString("en-GB")} bytes, over 99% of the ${STEP_OUTPUT_LIMIT.toLocaleString("en-GB")} App Hosting can hand to a rollout: past ${STEP_OUTPUT_LIMIT.toLocaleString("en-GB")}, the rollout runs with no settings at all.`);
    if (result.listBytes > ONE_VALUE_LIMIT) hard.push(...result.problems.filter((p) => p.includes("Cloud Run")));
    notes = [...notes, ...result.problems.filter((p) => !hard.includes(p))];
    problems = hard;
  }
  const files = overlayPath ? `${shortName(basePath)} + ${shortName(overlayPath)}` : `${shortName(basePath)} alone`;
  if (opts.json) {
    process.stdout.write(`${JSON.stringify({ environment: opts.env, files, ...result, problems, notes }, null, 2)}\n`);
    process.exit(problems.length ? 1 : 0);
  }
  const n = (x) => x.toLocaleString("en-GB");
  const lines = [
    `--env ${opts.env}: ${files}`,
    `Published config: about ${n(result.bytes)} bytes in ${result.entries} entries, ${Math.round((result.bytes / STEP_OUTPUT_LIMIT) * 100)}% of the ${n(STEP_OUTPUT_LIMIT)} App Hosting can hand to a rollout (budget ${n(result.budget)}${opts.hard ? `; --hard fails past ${n(HARD_BYTES)}` : ""}).`,
    `SWITCHES_ON: ${result.listNames} switches, ${n(result.listBytes)} bytes.`,
    ...notes.map((x) => `Note: ${x}`),
    ...problems.map((x) => `Problem: ${x}`),
    problems.length ? `${problems.length} problem(s).` : "OK.",
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
  process.exit(problems.length ? 1 : 0);
}

main();
