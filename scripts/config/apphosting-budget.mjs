// How close one backend's settings are to the size App Hosting can hand to a rollout (ADR-0047).
// Pure functions over a resolved config (apphosting-merge.mjs), no file or git access.
//
// App Hosting's last build step ("publisher") writes the final config (runConfig, every env
// entry and a little metadata) as YAML to its step output, and Cloud Build keeps only the first
// 50 KB of a step's output (51,200 bytes). Past that, App Hosting stores an empty config and the
// rollout runs with no settings at all; the build still says it succeeded. On 16 Dec 2026 the
// production config was 51,390 bytes and went out empty; the build before, at 50,957, was fine.
//
// estimatePublished writes the YAML the way the publisher does (go-yaml: one line per scalar, no
// wrapping, a `source:` line per entry, secrets as full version names, the two entries Firebase
// adds itself), so the estimate is within a few bytes of the real thing for the same files.

import { isBuiltInSwitch, parseSwitchList, SWITCH_LIST_VARIABLE } from "../../src/lib/switches/expand.mjs";

/** What Cloud Build keeps of a step's output (Cloud Build API, Results.buildStepOutputs). */
export const STEP_OUTPUT_LIMIT = 51_200;
/** The size checks fail past: 80% of the limit, so a few new settings never reach it. */
export const BUDGET_BYTES = Math.floor(STEP_OUTPUT_LIMIT * 0.8);
/** Cloud Run's limit for one variable's value (32 KB). */
export const ONE_VALUE_LIMIT = 32 * 1024;

/** The runConfig keys the publisher writes, in its order, null when unset. */
const RUN_CONFIG_KEYS = ["cpu", "memoryMiB", "concurrency", "maxInstances", "minInstances", "vpcAccess", "cpuAlwaysAllocated"];

/** Strings a YAML 1.1 reader takes as something other than a string, so go-yaml quotes them. */
const NOT_A_STRING = [
  /^(?:true|false|yes|no|on|off|y|n|null|~)$/i,
  /^[-+]?(?:0|[1-9][0-9_]*)$/,
  /^[-+]?0[0-7_]+$/,
  /^[-+]?0x[0-9a-fA-F_]+$/,
  /^[-+]?0b[01_]+$/,
  /^[-+]?(?:[0-9][0-9_]*)?\.[0-9_]*(?:[eE][-+]?[0-9]+)?$/,
  /^[-+]?[0-9][0-9_]*[eE][-+]?[0-9]+$/,
  /^[-+]?\.(?:inf|Inf|INF)$/,
  /^\.(?:nan|NaN|NAN)$/,
  /^[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?:[Tt ].*)?$/,
  /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+(?:\.[0-9_]*)?$/,
];

/**
 * One string scalar as go-yaml writes it: plain when it reads back as the same string, double
 * quoted when plain would read as a number, bool or null, single quoted when plain isn't allowed
 * (an indicator first, ": " or " #" inside, spaces at either end), a literal block for line breaks.
 * @param {string} s
 * @param {number} indent the block's indent, for a value with line breaks
 */
export function yamlScalar(s, indent = 4) {
  if (s === "") return '""';
  if (s.includes("\n")) {
    const pad = " ".repeat(indent);
    const chomp = s.endsWith("\n") ? "" : "-";
    return `|${chomp}\n${s.replace(/\n$/, "").split("\n").map((l) => (l ? pad + l : "")).join("\n")}`;
  }
  if (NOT_A_STRING.some((re) => re.test(s))) return JSON.stringify(s);
  const plainAllowed =
    !/^[-?:,[\]{}#&*!|>'"%@`]/.test(s) &&
    !/^\s|\s$/.test(s) &&
    !s.includes(": ") &&
    !s.endsWith(":") &&
    !s.includes(" #") &&
    // eslint-disable-next-line no-control-regex
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s);
  if (plainAllowed || (/^[-?:]/.test(s) && s.length > 1 && !/^[-?:]\s/.test(s) && !s.includes(": ") && !s.includes(" #") && !/^\s|\s$/.test(s))) return s;
  return `'${s.replace(/'/g, "''")}'`;
}

/** A runConfig value as the publisher writes it. */
function runConfigValue(val, indent) {
  if (val === undefined || val === null) return "null";
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  if (typeof val === "string") return yamlScalar(val, indent + 2);
  if (Array.isArray(val)) return `\n${val.map((v) => `${" ".repeat(indent)}- ${runConfigValue(v, indent + 2)}`).join("\n")}`;
  const pad = " ".repeat(indent + 2);
  return `\n${Object.entries(val)
    .map(([k, v]) => `${pad}${k}: ${runConfigValue(v, indent + 2)}`)
    .join("\n")}`;
}

/**
 * A secret as the publisher writes it: the full version name. A short name gets a 12 digit
 * project number and a one digit version, as App Hosting resolves them.
 * @param {string} ref
 * @param {string} projectNumber
 */
function secretVersionName(ref, projectNumber) {
  if (/^projects\/[^/]+\/secrets\/[^/]+\/versions\/[^/]+$/.test(ref)) return ref;
  const full = /^projects\/[^/]+\/secrets\/([^/]+)$/.exec(ref);
  const [name, version] = full ? [full[1], "1"] : ref.split("@");
  const v = version && version !== "latest" ? version : "1";
  return `projects/${projectNumber}/secrets/${name}/versions/${v}`;
}

/**
 * The entries Firebase adds itself ("Firebase System"): FIREBASE_CONFIG and FIREBASE_WEBAPP_CONFIG,
 * shaped as App Hosting writes them for this project (a stand-in API key and app id of the real
 * lengths).
 * @param {string} project
 * @param {string} projectNumber
 */
function firebaseSystemEntries(project, projectNumber) {
  const bucket = `${project}.firebasestorage.app`;
  const config = JSON.stringify({ databaseURL: "", projectId: project, storageBucket: bucket });
  const webapp = JSON.stringify({
    apiKey: `AIza${"x".repeat(35)}`,
    appId: `1:${projectNumber}:web:${"0".repeat(22)}`,
    authDomain: `${project}.firebaseapp.com`,
    databaseURL: "",
    messagingSenderId: projectNumber,
    projectId: project,
    storageBucket: bucket,
  });
  return [
    { name: "FIREBASE_CONFIG", entry: { value: config, availability: ["BUILD", "RUNTIME"] }, source: "Firebase System" },
    { name: "FIREBASE_WEBAPP_CONFIG", entry: { value: webapp, availability: ["BUILD"] }, source: "Firebase System" },
  ];
}

/**
 * The config the publisher would write for these resolved settings, and its size in bytes.
 * @param {import("./apphosting-merge.mjs").Resolved} resolved
 * @param {{ envName?: string | null, projectNumber?: string, nextVersion?: string, adapterVersion?: string }} [opts]
 * @returns {{ text: string, bytes: number, entries: number }}
 */
export function estimatePublished(resolved, opts = {}) {
  const projectNumber = opts.projectNumber ?? "000000000000";
  const overlaySource = opts.envName ? `apphosting.${opts.envName}.yaml` : "apphosting.yaml";
  const lines = ["runConfig:"];
  for (const key of RUN_CONFIG_KEYS) lines.push(`  ${key}: ${runConfigValue(resolved.runConfig[key], 2)}`);
  lines.push("env:");
  const project = String(resolved.env.get("GOOGLE_CLOUD_PROJECT")?.value ?? resolved.env.get("NEXT_PUBLIC_FIREBASE_PROJECT_ID")?.value ?? "x".repeat(30));
  const all = [
    ...[...resolved.env].map(([name, entry]) => ({ name, entry, source: entry.source === "overlay" ? overlaySource : "apphosting.yaml" })),
    ...firebaseSystemEntries(project, projectNumber),
  ];
  for (const { name, entry, source } of all) {
    lines.push(`- variable: ${name}`);
    if (entry.secret !== undefined) lines.push(`  secret: ${secretVersionName(String(entry.secret), projectNumber)}`);
    else lines.push(`  value: ${yamlScalar(String(entry.value ?? ""), 4)}`);
    lines.push("  availability:", ...entry.availability.map((a) => `  - ${a}`));
    lines.push(`  source: ${source}`);
  }
  lines.push(
    "metadata:",
    "  adapterPackageName: '@apphosting/adapter-nextjs'",
    `  adapterVersion: ${opts.adapterVersion ?? "14.0.21"}`,
    "  framework: nextjs",
    `  frameworkVersion: ${opts.nextVersion ?? "15.5.26"}`,
  );
  const text = `${lines.join("\n")}\n`;
  return { text, bytes: Buffer.byteLength(text, "utf8"), entries: all.length };
}

/**
 * Checks one backend's settings (before expanding SWITCHES_ON) against the limits:
 * - the published config stays under BUDGET_BYTES (80% of what Cloud Build keeps);
 * - SWITCHES_ON stays under Cloud Run's 32 KB for one value;
 * - SWITCHES_ON names only switches in the switch list, and only names;
 * - no switch is both listed and held off by an entry of its own (which one wins is unclear to a
 *   reader; the entry does);
 * - a listed NEXT_PUBLIC_* switch has BUILD on SWITCHES_ON, or it would never reach the page.
 * `problems` fail the check; `notes` don't.
 * @param {import("./apphosting-merge.mjs").Resolved} resolved
 * @param {Iterable<string>} known the switch list's names
 * @param {{ envName?: string | null, projectNumber?: string }} [opts]
 */
export function checkBudget(resolved, known, opts = {}) {
  const knownNames = new Set(known);
  const { bytes, entries } = estimatePublished(resolved, opts);
  /** @type {string[]} */
  const problems = [];
  /** @type {string[]} */
  const notes = [...resolved.warnings];
  const list = resolved.env.get(SWITCH_LIST_VARIABLE);
  const value = typeof list?.value === "string" ? list.value : "";
  const { names, invalid } = parseSwitchList(value);
  const listBytes = Buffer.byteLength(value, "utf8");
  const n = (x) => x.toLocaleString("en-GB");
  const pct = (x) => `${Math.round((x / STEP_OUTPUT_LIMIT) * 100)}%`;

  if (bytes > BUDGET_BYTES) {
    problems.push(
      `The published config would be about ${n(bytes)} bytes (${pct(bytes)} of ${n(STEP_OUTPUT_LIMIT)}), over the ${n(BUDGET_BYTES)} byte budget. ` +
        `Past ${n(STEP_OUTPUT_LIMIT)}, App Hosting deploys with no settings at all. Move switches into ${SWITCH_LIST_VARIABLE} (npm run switches:pack), or retire switches that are on everywhere.`,
    );
  }
  if (list && list.secret !== undefined) problems.push(`${SWITCH_LIST_VARIABLE} is a secret; it must be a plain value.`);
  if (listBytes > ONE_VALUE_LIMIT) problems.push(`${SWITCH_LIST_VARIABLE} is ${n(listBytes)} bytes, over Cloud Run's ${n(ONE_VALUE_LIMIT)} byte limit for one value.`);
  const unknown = names.filter((name) => !knownNames.has(name));
  if (unknown.length) problems.push(`${SWITCH_LIST_VARIABLE} names ${unknown.length === 1 ? "something that isn't a switch" : `${unknown.length} names that aren't switches`} (not in src/lib/switches/switches.json), which stay off: ${unknown.join(", ")}.`);
  if (invalid.length) problems.push(`${SWITCH_LIST_VARIABLE} has pieces that aren't names: ${invalid.join(", ")}.`);
  const held = [];
  const twice = [];
  for (const name of names) {
    const own = resolved.env.get(name);
    if (!own || own.secret !== undefined || own.value === undefined || own.value === "") continue;
    (own.value === "true" ? twice : held).push(name);
  }
  if (held.length) problems.push(`Listed in ${SWITCH_LIST_VARIABLE} but held off by an entry of their own (the entry wins): ${held.join(", ")}. Take each out of the list, or drop its entry.`);
  if (twice.length) notes.push(`On twice, in ${SWITCH_LIST_VARIABLE} and by an entry of their own: ${twice.join(", ")}.`);
  const notBuilt = list && !list.availability.includes("BUILD") ? names.filter((name) => knownNames.has(name) && isBuiltInSwitch(name)) : [];
  if (notBuilt.length) problems.push(`${SWITCH_LIST_VARIABLE} lacks BUILD availability, so these never reach the page: ${notBuilt.join(", ")}.`);

  return { bytes, entries, limit: STEP_OUTPUT_LIMIT, budget: BUDGET_BYTES, listNames: names.length, listBytes, problems, notes };
}
