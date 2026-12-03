/**
 * The settings Vizzy's engine runs with, and how to compare them with what a deployed engine
 * reports (ADR-0037). Pure: no files, no network, no process.env.
 *
 * agents/root_agent/deploy.sh keeps the one list (ENV_LINES) it sends to every deploy, both as the
 * config's env_vars and as the env file passed with --env_file. scripts/vizzy-engine-check.ts reads
 * the engine after a deploy and compares it with expectedEngineEnv. The test spawns deploy.sh's dry
 * run and checks its list against expectedEngineEnv, so the two can't drift apart.
 */

/** Every setting deploy.sh sends, in its order. Agent Runtime refuses an empty value, so none is. */
export const ENGINE_ENV_KEYS = [
  "GOOGLE_GENAI_USE_VERTEXAI",
  "GOOGLE_CLOUD_LOCATION",
  "ROOT_AGENT_MODEL",
  "CANVAS_CALLBACK_URL",
  "AGENT_PROJECT_ID",
  "VIZZY_STAMP_ENABLED",
  "GOOGLE_CLOUD_AGENT_ENGINE_ENABLE_TELEMETRY",
  "ADK_CAPTURE_MESSAGE_CONTENT_IN_SPANS",
  "OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT",
] as const;

export type EngineEnvKey = (typeof ENGINE_ENV_KEYS)[number];
export type EngineEnv = Record<EngineEnvKey, string>;

/** The settings that would put people's messages into traces or logs. Always "false". */
export const CAPTURE_KEYS: readonly EngineEnvKey[] = ["ADK_CAPTURE_MESSAGE_CONTENT_IN_SPANS", "OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT"];

/** Values of a capture setting that turn capture on (ADK reads true and 1; OTel reads the modes). */
const CAPTURE_ON = new Set(["true", "1", "event_only", "span_only", "span_and_event"]);

const TELEMETRY_KEY: EngineEnvKey = "GOOGLE_CLOUD_AGENT_ENGINE_ENABLE_TELEMETRY";

/**
 * The checks deploy.sh makes on its inputs, as the text between `=~ ` and ` ]]` there. The check
 * script uses the same ones, and the test reads deploy.sh to keep them equal.
 */
export const DEPLOY_PATTERNS = {
  project: "^[a-z][a-z0-9-]{4,28}[a-z0-9]$",
  region: "^[a-z]+-[a-z]+[0-9]+$",
  engine: "^[0-9]{1,30}$",
  callback: "^https://[A-Za-z0-9.-]+(:[0-9]+)?$",
  model: "^[A-Za-z0-9._-]+$",
  serviceAccount: "^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\\.iam\\.gserviceaccount\\.com$",
  onOff: "^(true|false)$",
} as const;

export interface EngineEnvInput {
  project: string;
  /** The app's https origin, with no path. */
  callback: string;
  model: string;
  /** VIZZY_STAMP_ENABLED: Vizzy stamps each model response with its version. */
  stamp: boolean;
  /** VIZZY_TELEMETRY_ENABLED: the engine exports traces to Cloud Trace. */
  telemetry: boolean;
}

/** The nine settings a deploy with these inputs sends. Both capture settings are always "false". */
export function expectedEngineEnv(input: EngineEnvInput): EngineEnv {
  return {
    GOOGLE_GENAI_USE_VERTEXAI: "1",
    GOOGLE_CLOUD_LOCATION: "global",
    ROOT_AGENT_MODEL: input.model,
    CANVAS_CALLBACK_URL: input.callback,
    AGENT_PROJECT_ID: input.project,
    VIZZY_STAMP_ENABLED: input.stamp ? "true" : "false",
    GOOGLE_CLOUD_AGENT_ENGINE_ENABLE_TELEMETRY: input.telemetry ? "true" : "false",
    ADK_CAPTURE_MESSAGE_CONTENT_IN_SPANS: "false",
    OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT: "false",
  };
}

/** `KEY=VALUE` lines as a map. Blank lines and `#` lines are skipped, and each line is trimmed. */
export function parseEnvBlock(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return out;
}

/** The default model in agents/root_agent/model_config.py's text, or undefined. */
export function defaultModelIn(modelConfigText: string): string | undefined {
  return /os\.environ\.get\(\s*["']ROOT_AGENT_MODEL["']\s*,\s*["']([A-Za-z0-9._-]+)["']\s*\)/.exec(modelConfigText)?.[1];
}

export interface EngineEnvReport {
  /** Each one means the engine doesn't run as deploy.sh meant. */
  problems: string[];
  /** Worth knowing, not wrong. */
  warnings: string[];
}

/** One setting as the engine reports it (spec.deploymentSpec.env). */
export interface ReportedEnv {
  name?: unknown;
  value?: unknown;
}

const REDEPLOY = "Deploy again with agents/root_agent/deploy.sh: every deploy sends the whole list.";

/** A reported value, short and on one line, for a message. */
function shown(value: string): string {
  const one = value.replace(/\s+/g, " ");
  return one.length > 80 ? `${one.slice(0, 77)}...` : one;
}

/**
 * Compare what the engine reports with what deploy.sh sent. Problems: each setting missing or
 * different, a capture setting that is on, and a different service account. A telemetry value of
 * "unspecified" (what the SDK writes when none is sent) passes only while telemetry is meant to be
 * off. Warnings: settings deploy.sh doesn't send (by name only, since one set by hand could be a
 * secret), and a model that isn't model_config.py's default.
 */
export function engineEnvProblems(
  expected: EngineEnv,
  actualEnv: readonly ReportedEnv[] | null | undefined,
  actualServiceAccount: string | null | undefined,
  expectedServiceAccount: string,
  defaultModel?: string,
): EngineEnvReport {
  const problems: string[] = [];
  const warnings: string[] = [];
  const actual = new Map<string, string>();
  for (const e of Array.isArray(actualEnv) ? actualEnv : []) {
    if (!e || typeof e !== "object" || typeof e.name !== "string" || actual.has(e.name)) continue;
    actual.set(e.name, typeof e.value === "string" ? e.value : "");
  }

  for (const key of ENGINE_ENV_KEYS) {
    const want = expected[key];
    const got = actual.get(key);
    if (got === undefined) {
      problems.push(`${key} is missing (want "${want}"). ${REDEPLOY}`);
      continue;
    }
    if (got === want) continue;
    if (CAPTURE_KEYS.includes(key) && CAPTURE_ON.has(got.trim().toLowerCase())) {
      problems.push(`${key} is "${shown(got)}", so people's messages would go into traces. It must be "false". ${REDEPLOY}`);
      continue;
    }
    if (key === TELEMETRY_KEY && want === "false" && got === "unspecified") continue;
    problems.push(`${key} is "${shown(got)}", not "${want}". ${REDEPLOY}`);
  }

  const sa = typeof actualServiceAccount === "string" ? actualServiceAccount : "";
  if (sa !== expectedServiceAccount) {
    problems.push(`The engine runs as ${sa ? `"${shown(sa)}"` : "no service account of its own"}, not ${expectedServiceAccount}. ${REDEPLOY}`);
  }

  const extra = [...actual.keys()].filter((k) => !(ENGINE_ENV_KEYS as readonly string[]).includes(k)).sort();
  if (extra.length) warnings.push(`The engine has settings deploy.sh doesn't send: ${extra.join(", ")}. The next deploy removes them.`);

  const model = actual.get("ROOT_AGENT_MODEL") ?? expected.ROOT_AGENT_MODEL;
  if (defaultModel && model !== defaultModel) {
    warnings.push(`ROOT_AGENT_MODEL is "${shown(model)}", but model_config.py's default is "${defaultModel}". Keep them in step unless you pin a model on purpose.`);
  }
  return { problems, warnings };
}
