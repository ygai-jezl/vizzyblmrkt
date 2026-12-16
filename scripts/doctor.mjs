#!/usr/bin/env node
// npm run doctor: checks this machine can run YouGrow locally and says what to fix.
// Node built-ins only, so it works before `npm install`. No network.
//
//   npm run doctor               one line per check, with a fix for each problem
//   npm run doctor -- --brief    one summary line plus failures (for agent start hooks)
//   npm run doctor -- --json     [{ id, ok, level, message, fix }] for tools
//   npm run doctor -- --cloud --project <id> [--env live] [--backend <id>]
//                                also check your Google Cloud project, read-only (see CLOUD_CHECKS)
//
// Exit code 1 when any check fails.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  FIREBASE_REAUTH,
  appHostingBase,
  billingState,
  describeProject,
  enabledApis,
  gcloudAccount,
  gcloudJson,
  reason,
  hasGcloud,
  identityToolkitBase,
  isFirebaseSignInFailure,
  listBackends,
  rest,
  secretNames,
} from "./selfhost/cloud.mjs";
import { entryMap, parseEntries } from "./selfhost/envfile.mjs";
import { switchOnIn } from "../src/lib/switches/expand.mjs";
import { checkBudget, STEP_OUTPUT_LIMIT } from "./config/apphosting-budget.mjs";
import { mergeApphosting } from "./config/apphosting-merge.mjs";
import { listedSwitches } from "./config/feature-switches.mjs";
import {
  BACKEND_ID_RE,
  CORE_SECRETS,
  DEFAULT_ENV,
  ENV_NAME_RE,
  PASSWORD_MIN_LENGTH,
  PROJECT_ID_RE,
  REQUIRED_APIS,
  NEEDS_UPGRADE_NOTE,
  WEB_API_KEY_SECRET,
  isPlainFirebaseAuth,
  passwordConfigDiff,
  runtimeServiceAccount,
  storageLocationFor,
  TRANSCRIPT_BUCKETS,
  transcriptBucketProblems,
} from "./selfhost/spec.mjs";
import {
  ENV_LOCAL,
  LOCAL_PROJECT_ID,
  MIN_FIREBASE_MAJOR,
  MIN_JAVA_MAJOR,
  PINNED_FIREBASE_TOOLS,
  PORT_SPECS,
  REPO_ROOT,
  globalFirebaseVersion,
  javaMajorVersion,
  localPorts,
  portInUse,
  readLocalSettings,
} from "./lib/local-env.mjs";

const argv = process.argv.slice(2);
const args = new Set(argv);
const asJson = args.has("--json");
const brief = args.has("--brief");
const withCloud = args.has("--cloud");
/** The value after `--name` (or `--name=value`), else "". */
function option(name) {
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--")) return argv[i + 1];
  const inline = argv.find((a) => a.startsWith(`--${name}=`));
  return inline ? inline.slice(name.length + 3) : "";
}
const cloudProject = option("project");
const cloudEnv = option("env") || DEFAULT_ENV;
const cloudBackend = option("backend") || cloudProject;

const RECOMMENDED_NODE = 24;
const MIN_NODE = 20;
const platform = process.platform;

/** Pick the hint for this OS; show both where the OS is neither macOS nor Linux. */
function byOs(mac, linux) {
  if (platform === "darwin") return mac;
  if (platform === "linux") return linux;
  return `macOS: ${mac}. Linux: ${linux}`;
}

const pass = (id, message) => ({ id, ok: true, level: "info", message, fix: "" });
const problem = (id, level, message, fix) => ({ id, ok: false, level, message, fix });

function checkNode() {
  const version = process.versions.node;
  const major = Number(version.split(".")[0]);
  const fix = `nvm install ${RECOMMENDED_NODE} && nvm use ${RECOMMENDED_NODE} (or install Node ${RECOMMENDED_NODE} from https://nodejs.org)`;
  if (major < MIN_NODE) return problem("node", "fail", `Node ${version} is too old. YouGrow needs Node ${MIN_NODE} or newer (${RECOMMENDED_NODE} recommended).`, fix);
  if (major < RECOMMENDED_NODE) return problem("node", "warn", `Node ${version} works, but ${RECOMMENDED_NODE} is recommended (.nvmrc).`, fix);
  return pass("node", `Node ${version}`);
}

function checkDependencies() {
  if (existsSync(join(REPO_ROOT, "node_modules", "next", "package.json"))) return pass("dependencies", "Dependencies installed");
  return problem("dependencies", "warn", "Dependencies are not installed yet.", "npm install");
}

function checkJava() {
  const major = javaMajorVersion();
  const fix = byOs(
    `brew install openjdk@${MIN_JAVA_MAJOR} && export PATH="$(brew --prefix openjdk@${MIN_JAVA_MAJOR})/bin:$PATH"`,
    `sudo apt-get install -y openjdk-${MIN_JAVA_MAJOR}-jre-headless (Debian or Ubuntu; elsewhere install your distro's OpenJDK ${MIN_JAVA_MAJOR} package)`,
  );
  if (major === null) return problem("java", "fail", `Java not found. The Firebase emulators need Java ${MIN_JAVA_MAJOR} or newer.`, fix);
  if (major < MIN_JAVA_MAJOR) return problem("java", "fail", `Java ${major} found. The Firebase emulators need Java ${MIN_JAVA_MAJOR} or newer.`, fix);
  return pass("java", `Java ${major}`);
}

function checkFirebaseCli() {
  const version = globalFirebaseVersion();
  const major = version ? Number(version.split(".")[0]) : null;
  if (major !== null && major >= MIN_FIREBASE_MAJOR) return pass("firebase-cli", `Firebase CLI ${version}`);
  const found = version ? `Firebase CLI ${version} is older than ${MIN_FIREBASE_MAJOR}` : "No Firebase CLI on PATH";
  return problem(
    "firebase-cli",
    "info",
    `${found}. npm run local will fetch firebase-tools ${PINNED_FIREBASE_TOOLS} with npx (needs the network the first time).`,
    "optional: npm install -g firebase-tools",
  );
}

async function checkPorts() {
  let ports;
  try {
    ports = localPorts();
  } catch (err) {
    return [problem("ports", "fail", err.message, "unset it or use a free port number")];
  }
  const results = await Promise.all(PORT_SPECS.map(async (spec) => ({ spec, port: ports[spec.id], used: await portInUse(ports[spec.id]) })));
  const busy = results.filter((r) => r.used);
  if (!busy.length) return [pass("ports", `Ports free: ${results.map((r) => r.port).join(", ")}`)];
  return busy.map(({ spec, port }) =>
    problem(
      `port-${spec.id}`,
      "fail",
      `Port ${port} (${spec.label}) is in use.`,
      `stop what is using it (see: lsof -nP -iTCP:${port} -sTCP:LISTEN), or move it: ${spec.env}=<free port> npm run local`,
    ),
  );
}

function checkSettings() {
  const settings = readLocalSettings();
  if (settings.state === "missing") return pass("settings", "No .env.local yet. npm run local writes one for the emulators.");
  if (settings.state === "unmarked") {
    return problem(
      "settings",
      "warn",
      ".env.local was not written by npm run local, so it is left as is. npm run local still runs on demo-yougrow and the emulators, but your file's other values apply.",
      "to let npm run local write its own: mv .env.local .env.local.backup",
    );
  }
  const project = settings.values.GOOGLE_CLOUD_PROJECT || "";
  if (project !== LOCAL_PROJECT_ID) {
    return problem("settings", "warn", `.env.local sets GOOGLE_CLOUD_PROJECT=${project || "(empty)"}. npm run local still uses ${LOCAL_PROJECT_ID}.`, `set GOOGLE_CLOUD_PROJECT=${LOCAL_PROJECT_ID} in .env.local`);
  }
  return pass("settings", `.env.local is in local mode (${LOCAL_PROJECT_ID}, emulators)`);
}

function checkGemini() {
  const settings = readLocalSettings();
  const key = process.env.GEMINI_API_KEY || settings.values.GEMINI_API_KEY;
  if (key) return pass("gemini", "Gemini key set: AI writing, images and knowledge search are on");
  return problem(
    "gemini",
    "info",
    "No Gemini key: AI writing, images and knowledge search are off. Everything else works.",
    `optional: get a key at https://aistudio.google.com/apikey and set GEMINI_API_KEY in ${existsSync(ENV_LOCAL) ? ".env.local" : ".env.local (npm run local creates it)"}`,
  );
}

/**
 * Google Cloud checks for `--cloud --project <id>`: read-only, each with a fix. They stop at
 * the first check the rest depend on (gcloud, sign-in, the project).
 */
const selfhost = (step) => `npm run selfhost -- --project ${cloudProject}${cloudEnv !== DEFAULT_ENV ? ` --env ${cloudEnv}` : ""}${cloudBackend !== cloudProject ? ` --backend ${cloudBackend}` : ""} --apply ${step}`;

const CLOUD_CHECKS = [
  async () => {
    if (!cloudProject) return [problem("cloud-project", "fail", "No project to check.", "npm run doctor -- --cloud --project <your Google Cloud project id>")];
    if (!PROJECT_ID_RE.test(cloudProject)) return [problem("cloud-project", "fail", `"${cloudProject}" is not a Google Cloud project id.`, "pass the id shown in the Google Cloud console")];
    if (!ENV_NAME_RE.test(cloudEnv) || !BACKEND_ID_RE.test(cloudBackend)) return [problem("cloud-project", "fail", "--env or --backend is not a valid name.", "use lowercase letters, digits and hyphens")];
    if (!hasGcloud()) return [problem("gcloud", "fail", "The Google Cloud CLI (gcloud) is not installed.", "install it: https://cloud.google.com/sdk/docs/install")];
    const account = gcloudAccount();
    if (!account) return [problem("gcloud", "fail", "gcloud is not signed in.", "gcloud auth login")];
    const out = [pass("gcloud", `gcloud signed in as ${account}`)];
    const p = describeProject(cloudProject);
    if (p.state !== "ok") {
      out.push(problem("cloud-project", "fail", `Project ${cloudProject} wasn't found, or ${account} can't open it.`, `check the id, or create it: gcloud projects create ${cloudProject}`));
      return out;
    }
    out.push(pass("cloud-project", `Project ${cloudProject} (number ${p.projectNumber})`));

    const billing = billingState(cloudProject);
    if (billing.state === "on") out.push(pass("billing", "Billing is on"));
    else out.push(problem("billing", billing.state === "off" ? "fail" : "warn", billing.state === "off" ? "Billing is off. App Hosting needs a billing account." : `Can't read billing: ${billing.why}`, `https://console.cloud.google.com/billing/linkedaccount?project=${cloudProject}`));

    const apis = enabledApis(cloudProject);
    if (!apis.apis) out.push(problem("apis", "warn", `Can't list the enabled APIs: ${apis.why}`, selfhost("apis")));
    else {
      const missing = REQUIRED_APIS.filter((a) => !apis.apis.has(a.id)).map((a) => a.id);
      out.push(missing.length ? problem("apis", "fail", `${missing.length} required APIs are off: ${missing.join(", ")}`, selfhost("apis")) : pass("apis", `All ${REQUIRED_APIS.length} required APIs are on`));
    }

    const names = secretNames(cloudProject);
    if (!names.names) out.push(problem("secrets", "warn", `Can't list secrets: ${names.why}`, selfhost("secrets")));
    else {
      const missing = [...CORE_SECRETS.map((s) => s.name), WEB_API_KEY_SECRET.name].filter((n) => !names.names.has(n));
      out.push(missing.length ? problem("secrets", "fail", `${missing.length} core secrets are missing: ${missing.join(", ")}`, selfhost("secrets")) : pass("secrets", `All ${CORE_SECRETS.length + 1} core secrets exist`));
    }

    const b = listBackends(cloudProject);
    let backendUri = "";
    let backend = null;
    if (!b.ok) {
      // Signing the Firebase CLI in again only helps when its sign-in is the reason.
      const fix = isFirebaseSignInFailure(b.why) ? FIREBASE_REAUTH : `fix what it says, then: npm run doctor -- --cloud --project ${cloudProject}`;
      out.push(problem("backend", "warn", `Can't list App Hosting backends: ${b.why}`, fix));
    } else {
      const found = b.backends.find((x) => x.id === cloudBackend);
      backendUri = found?.uri ?? "";
      backend = found ?? null;
      if (!found) out.push(problem("backend", "fail", `No App Hosting backend "${cloudBackend}".`, selfhost("backend")));
      else if (found.environment !== cloudEnv) out.push(problem("backend", "fail", `Backend ${cloudBackend} has environment name "${found.environment || "(none)"}", so it won't read apphosting.${cloudEnv}.yaml.`, selfhost("backend")));
      else out.push(pass("backend", `App Hosting backend ${cloudBackend} (${found.uri}), environment "${cloudEnv}"`));
    }

    const envFile = join(REPO_ROOT, `apphosting.${cloudEnv}.yaml`);
    out.push(existsSync(envFile) ? pass("env-file", `apphosting.${cloudEnv}.yaml is here`) : problem("env-file", "fail", `No apphosting.${cloudEnv}.yaml in this folder.`, selfhost("envfile")));
    if (existsSync(envFile)) out.push(...(await passwordSigninChecks(readFileSync(envFile, "utf8"), backendUri)));
    if (existsSync(envFile)) out.push(...transcriptBucketChecks(readFileSync(envFile, "utf8")));
    if (existsSync(envFile)) out.push(settingsSizeCheck(readFileSync(envFile, "utf8")));
    if (backend) out.push(...(await servedSettingsChecks(backend)));
    return out;
  },
];

/** A settings file's text as the parsed document the App Hosting merge takes (env entries only). */
function settingsDoc(text) {
  return {
    env: parseEntries(text).map((e) => ({
      variable: e.name,
      ...(e.secret !== undefined ? { secret: e.secret } : { value: e.value ?? "" }),
      ...(e.availability.length ? { availability: e.availability } : {}),
    })),
  };
}

/**
 * The settings the next build gets (apphosting.yaml with this file merged over it) stay within the
 * size App Hosting can hand to a rollout, with room to spare: past 51,200 bytes it deploys with no
 * settings at all (ADR-0047). Read only, from the files here.
 */
function settingsSizeCheck(envText) {
  const basePath = join(REPO_ROOT, "apphosting.yaml");
  const base = existsSync(basePath) ? settingsDoc(readFileSync(basePath, "utf8")) : { env: [] };
  const known = listedSwitches(REPO_ROOT).map((s) => s.name);
  const r = checkBudget(mergeApphosting(base, settingsDoc(envText)), known, { envName: cloudEnv });
  const size = `about ${r.bytes.toLocaleString("en-GB")} bytes, ${Math.round((r.bytes / STEP_OUTPUT_LIMIT) * 100)}% of the ${STEP_OUTPUT_LIMIT.toLocaleString("en-GB")} App Hosting can hand to a rollout`;
  if (!r.problems.length) return pass("settings-size", `Settings for the next build: ${size}`);
  return problem("settings-size", "fail", `apphosting.${cloudEnv}.yaml (${size}): ${r.problems.join(" ")}`, `npm run switches:pack -- apphosting.${cloudEnv}.yaml, then npm run check:settings -- --env ${cloudEnv}`);
}

/**
 * Each build serving traffic runs with settings. App Hosting stores an empty config, and rolls it
 * out, when the config passes 51,200 bytes (ADR-0047); the build still says it succeeded. Read only.
 * @param {{ id: string, location: string }} backend
 */
async function servedSettingsChecks(backend) {
  const at = `${appHostingBase()}/v1beta/projects/${cloudProject}/locations/${backend.location}/backends/${backend.id}`;
  const traffic = await rest(`${at}/traffic`, cloudProject);
  if (!traffic.ok) {
    if (traffic.status === 404) return [];
    return [problem("served-settings", "warn", `Can't read which build serves traffic: ${traffic.why}`, `fix what it says, then: npm run doctor -- --cloud --project ${cloudProject}`)];
  }
  const splits = Array.isArray(traffic.data?.current?.splits) ? traffic.data.current.splits : [];
  const out = [];
  for (const split of splits.filter((s) => s && s.build && Number(s.percent) > 0)) {
    const id = String(split.build).split("/").at(-1);
    const build = await rest(`${appHostingBase()}/v1beta/${split.build}`, cloudProject);
    if (!build.ok) {
      out.push(problem("served-settings", "warn", `Can't read build ${id}: ${build.why}`, `fix what it says, then: npm run doctor -- --cloud --project ${cloudProject}`));
      continue;
    }
    const count = Array.isArray(build.data?.config?.env) ? build.data.config.env.length : 0;
    out.push(
      count
        ? pass("served-settings", `Build ${id} serves ${split.percent}% of traffic with ${count} settings`)
        : problem(
            "served-settings",
            "fail",
            `Build ${id} serves ${split.percent}% of traffic with no settings at all: App Hosting stored an empty config, as it does when the config passes ${STEP_OUTPUT_LIMIT.toLocaleString("en-GB")} bytes (ADR-0047).`,
            `roll back to the last build with settings (Firebase console, App Hosting, Rollouts), then bring the settings under budget: npm run check:settings -- --env ${cloudEnv}`,
          ),
    );
  }
  return out;
}

/**
 * With PASSWORD_SIGNIN_ENABLED on in the settings file: an email provider is set (the codes need
 * one), and Identity Platform is set up as addon:password leaves it. Nothing while it is off.
 * The reset link's address counts as right on the backend's address or the settings file's
 * own origin (a custom domain).
 */
async function passwordSigninChecks(envText, backendUri) {
  const env = entryMap(envText);
  if (!switchOnIn(env, "PASSWORD_SIGNIN_ENABLED")) return [];
  const out = [];
  if (!env.has("MANDRILL_API_KEY") && !env.has("RESEND_API_KEY")) {
    out.push(
      problem(
        "password-email",
        "fail",
        "PASSWORD_SIGNIN_ENABLED is on, but no email provider is set: nobody gets a confirmation code, so the sign-in page offers Google only.",
        selfhost("addon:email"),
      ),
    );
  }
  const cfg = await rest(`${identityToolkitBase()}/admin/v2/projects/${cloudProject}/config`, cloudProject);
  if (!cfg.ok) {
    out.push(problem("password-config", "warn", `Can't read the sign-in settings: ${cfg.why}`, selfhost("addon:password")));
    return out;
  }
  const origins = [backendUri, env.get("CONNECT_ISSUER")?.value ?? "", env.get("NEXT_PUBLIC_PLATFORM_ORIGIN")?.value ?? ""].filter(Boolean);
  const diffs = origins.length ? origins.map((o) => passwordConfigDiff(cfg.data ?? {}, o)) : [passwordConfigDiff(cfg.data ?? {})];
  // The reset link is fine when it matches any of the app's addresses.
  const diff = diffs.reduce((best, d) => (d.length < best.length ? d : best));
  const failing = diff.filter((d) => d.level === "fail");
  out.push(
    failing.length
      ? problem("password-config", "fail", `Password sign-in is on, but Identity Platform isn't ready: ${failing.map((d) => d.what).join("; ")}.`, selfhost("addon:password"))
      : pass("password-config", `Identity Platform is set for password sign-in (${PASSWORD_MIN_LENGTH} characters or more, one account per address)`),
  );
  for (const d of diff.filter((x) => x.level !== "fail")) out.push(problem(`password-${d.id}`, d.level, `Password sign-in: ${d.what}.`, selfhost("addon:password")));
  // Plain Firebase Authentication can't log requests (passwordConfigDiff leaves it out): a note, not a warning.
  if (isPlainFirebaseAuth(cfg.data)) {
    out.push(problem("password-upgrade", "info", `Password sign-in: ${NEEDS_UPGRADE_NOTE}, which is optional.`, `optional, can't be undone, only when you want it: ${selfhost("addon:password")} --upgrade-identity-platform`));
  }
  return out;
}
/**
 * With WORK_TRANSCRIPTS_ENABLED on, or a transcript bucket named, in the settings file: each named
 * bucket is in the place of its region's database, private, with soft delete off, its one
 * lifecycle rule and the runtime service account's role (addon:work-transcripts). Nothing while
 * neither is set. Read only.
 */
function transcriptBucketChecks(envText) {
  const env = entryMap(envText);
  const on = switchOnIn(env, "WORK_TRANSCRIPTS_ENABLED");
  const named = TRANSCRIPT_BUCKETS.filter((b) => env.get(b.env)?.value);
  if (!on && !named.length) return [];
  if (!named.length) {
    return [problem("transcripts", "fail", "WORK_TRANSCRIPTS_ENABLED is on, but no transcript bucket is set, so no region keeps transcripts.", selfhost("addon:work-transcripts"))];
  }
  const out = [];
  for (const b of named) {
    const name = env.get(b.env).value;
    const bucket = gcloudJson(["storage", "buckets", "describe", `gs://${name}`, `--project=${cloudProject}`]);
    if (!bucket.ok) {
      out.push(problem(`transcripts-${b.region}`, "fail", `Can't read the transcript bucket gs://${name}: ${reason(bucket.result)}`, selfhost("addon:work-transcripts")));
      continue;
    }
    const db = gcloudJson(["firestore", "databases", "describe", `--database=${b.database}`, `--project=${cloudProject}`]);
    const policy = gcloudJson(["storage", "buckets", "get-iam-policy", `gs://${name}`, `--project=${cloudProject}`]);
    const problems = transcriptBucketProblems(bucket.data, policy.ok ? policy.data : null, {
      location: storageLocationFor(db.ok ? db.data?.locationId : ""),
      serviceAccount: runtimeServiceAccount(cloudProject),
    });
    out.push(
      problems.length
        ? problem(`transcripts-${b.region}`, "fail", `The transcript bucket gs://${name}: ${problems.join("; ")}.`, selfhost("addon:work-transcripts"))
        : pass(`transcripts-${b.region}`, `Transcript bucket gs://${name}: private, beside its database, soft delete off, deleted at 180 days`),
    );
  }
  return out;
}

async function runChecks() {
  const results = [checkNode(), checkDependencies(), checkJava(), checkFirebaseCli(), ...(await checkPorts()), checkSettings(), checkGemini()];
  if (withCloud) {
    for (const check of CLOUD_CHECKS) results.push(...[].concat(await check()));
  }
  return results;
}

function summary(results) {
  const failed = results.filter((r) => r.level === "fail").length;
  const warned = results.filter((r) => r.level === "warn").length;
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return { failed, text: `${plural(failed, "failed check")}, ${plural(warned, "warning")}` };
}

function printLine(r) {
  const tag = r.ok ? "ok" : r.level;
  console.log(`${tag.padEnd(5)} ${r.message}`);
  if (!r.ok && r.fix) console.log(`      fix: ${r.fix}`);
}

const results = await runChecks();
const { failed, text } = summary(results);

if (asJson) {
  console.log(JSON.stringify(results, null, 2));
} else if (brief) {
  console.log(failed ? `doctor: ${text}. Run npm run doctor for details.` : `doctor: ready (${text}).`);
  for (const r of results.filter((x) => x.level === "fail")) printLine(r);
} else {
  console.log("YouGrow doctor");
  for (const r of results) printLine(r);
  const again = withCloud ? `npm run doctor -- --cloud --project ${cloudProject || "<id>"}` : "npm run doctor";
  console.log(failed ? `Summary: ${text}. Fix the failed checks, then run ${again} again.` : `Summary: ${text}. Next: ${withCloud ? "npm run selfhost -- --project " + cloudProject : "npm run local"}`);
}

process.exit(failed ? 1 : 0);
