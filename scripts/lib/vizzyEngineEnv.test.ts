import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CAPTURE_KEYS, DEPLOY_PATTERNS, ENGINE_ENV_KEYS, defaultModelIn, engineEnvProblems, expectedEngineEnv, parseEnvBlock, type EngineEnv } from "./vizzyEngineEnv";

// Vizzy's engine settings (ADR-0037): the one list agents/root_agent/deploy.sh sends, and the
// comparison scripts/vizzy-engine-check.ts makes. deploy.sh runs from a copy in a temp folder, so
// nothing is written into this checkout and a .env or config left here can't change the result.

const REPO = fileURLToPath(new URL("../..", import.meta.url));
const DEPLOY_SH = join(REPO, "agents", "root_agent", "deploy.sh");
const MODEL_CONFIG = join(REPO, "agents", "root_agent", "model_config.py");
/** macOS's own bash is 3.2: run it when it is there, so the script stays safe for it. */
const BASH = existsSync("/bin/bash") ? "/bin/bash" : "bash";

const SA = "root-agent@proj-test.iam.gserviceaccount.com";
const base = { project: "proj-test", callback: "https://app.example.com", model: "gemini-3.8-flash", stamp: false, telemetry: false };
const asList = (env: Record<string, string>) => Object.entries(env).map(([name, value]) => ({ name, value }));

describe("expectedEngineEnv", () => {
  it("sends the nine settings, with the stamp and telemetry each on and off, and capture always off", () => {
    for (const stamp of [false, true]) {
      for (const telemetry of [false, true]) {
        const env = expectedEngineEnv({ ...base, stamp, telemetry });
        expect(Object.keys(env)).toEqual([...ENGINE_ENV_KEYS]);
        expect(env.VIZZY_STAMP_ENABLED).toBe(stamp ? "true" : "false");
        expect(env.GOOGLE_CLOUD_AGENT_ENGINE_ENABLE_TELEMETRY).toBe(telemetry ? "true" : "false");
        for (const key of CAPTURE_KEYS) expect(env[key]).toBe("false");
        expect(Object.values(env).every((v) => v.length > 0)).toBe(true);
      }
    }
    expect(expectedEngineEnv(base)).toMatchObject({
      GOOGLE_GENAI_USE_VERTEXAI: "1",
      GOOGLE_CLOUD_LOCATION: "global",
      ROOT_AGENT_MODEL: "gemini-3.8-flash",
      CANVAS_CALLBACK_URL: "https://app.example.com",
      AGENT_PROJECT_ID: "proj-test",
    });
  });
});

describe("parseEnvBlock and defaultModelIn", () => {
  it("reads KEY=VALUE lines, trimmed, and skips blanks and comments", () => {
    expect(parseEnvBlock("  A=1\n\n# B=2\nC=x=y\r\nnot a line\n=bad\n")).toEqual({ A: "1", C: "x=y" });
  });

  it("finds model_config.py's default model, the same one deploy.sh defaults to", () => {
    const model = defaultModelIn(readFileSync(MODEL_CONFIG, "utf8"));
    expect(model).toMatch(new RegExp(DEPLOY_PATTERNS.model));
    expect(readFileSync(DEPLOY_SH, "utf8")).toContain(`ROOT_AGENT_MODEL="\${ROOT_AGENT_MODEL:-${model}}"`);
    expect(defaultModelIn('DEFAULT_MODEL = os.environ.get("OTHER", "x")')).toBeUndefined();
  });

  it("keeps the check's patterns equal to deploy.sh's", () => {
    const text = readFileSync(DEPLOY_SH, "utf8");
    for (const pattern of Object.values(DEPLOY_PATTERNS)) expect(text).toContain(`=~ ${pattern} ]]`);
  });
});

describe("engineEnvProblems", () => {
  const expected = expectedEngineEnv(base);
  const check = (env: Record<string, string>, sa = SA, want: EngineEnv = expected) => engineEnvProblems(want, asList(env), sa, SA, "gemini-3.8-flash");

  it("finds nothing wrong with the engine deploy.sh meant", () => {
    expect(check(expected)).toEqual({ problems: [], warnings: [] });
  });

  it("names every missing setting on an engine with only the telemetry and span capture settings", () => {
    const r = check({ GOOGLE_CLOUD_AGENT_ENGINE_ENABLE_TELEMETRY: "false", ADK_CAPTURE_MESSAGE_CONTENT_IN_SPANS: "false" });
    const missing = ENGINE_ENV_KEYS.filter((k) => k !== "GOOGLE_CLOUD_AGENT_ENGINE_ENABLE_TELEMETRY" && k !== "ADK_CAPTURE_MESSAGE_CONTENT_IN_SPANS");
    expect(r.problems).toHaveLength(missing.length);
    for (const key of missing) expect(r.problems.some((p) => p.startsWith(`${key} is missing`))).toBe(true);
    expect(r.warnings).toEqual([]);
  });

  it("is a problem when the callback, the service account or the stamp differs", () => {
    expect(check({ ...expected, CANVAS_CALLBACK_URL: "https://other.example.com" }).problems).toEqual([
      'CANVAS_CALLBACK_URL is "https://other.example.com", not "https://app.example.com". Deploy again with agents/root_agent/deploy.sh: every deploy sends the whole list.',
    ]);
    expect(check(expected, "other-agent@proj-test.iam.gserviceaccount.com").problems[0]).toContain(`not ${SA}`);
    expect(check(expected, "").problems[0]).toContain("no service account of its own");
    expect(check({ ...expected, VIZZY_STAMP_ENABLED: "true" }).problems[0]).toContain('VIZZY_STAMP_ENABLED is "true", not "false"');
  });

  it("is a problem when a capture setting would put messages into traces", () => {
    for (const value of ["true", "1", "SPAN_ONLY", "EVENT_ONLY", "SPAN_AND_EVENT", "span_only"]) {
      for (const key of CAPTURE_KEYS) {
        const r = check({ ...expected, [key]: value });
        expect(r.problems).toHaveLength(1);
        expect(r.problems[0]).toContain(`${key} is "${value}", so people's messages would go into traces`);
      }
    }
  });

  it("accepts the SDK's unspecified telemetry only when telemetry is meant to be off", () => {
    expect(check({ ...expected, GOOGLE_CLOUD_AGENT_ENGINE_ENABLE_TELEMETRY: "unspecified" }).problems).toEqual([]);
    const on = expectedEngineEnv({ ...base, telemetry: true });
    expect(check({ ...on, GOOGLE_CLOUD_AGENT_ENGINE_ENABLE_TELEMETRY: "unspecified" }, SA, on).problems).toHaveLength(1);
  });

  it("only warns about a setting deploy.sh doesn't send, by name and never its value", () => {
    const r = check({ ...expected, SOME_TOKEN: "s3cr3t-value" });
    expect(r.problems).toEqual([]);
    expect(r.warnings).toEqual(["The engine has settings deploy.sh doesn't send: SOME_TOKEN. The next deploy removes them."]);
    expect(r.warnings.join(" ")).not.toContain("s3cr3t");
  });

  it("warns when the model isn't model_config.py's default", () => {
    const pinned = expectedEngineEnv({ ...base, model: "gemini-pinned" });
    const r = check(pinned, SA, pinned);
    expect(r.problems).toEqual([]);
    expect(r.warnings[0]).toContain('ROOT_AGENT_MODEL is "gemini-pinned", but model_config.py\'s default is "gemini-3.8-flash"');
  });

  it("reads a malformed answer as missing settings, without throwing", () => {
    const r = engineEnvProblems(expected, [null, 3, { name: 7 }] as never, undefined, SA);
    expect(r.problems).toHaveLength(ENGINE_ENV_KEYS.length + 1);
    expect(engineEnvProblems(expected, undefined, null, SA).problems).toHaveLength(ENGINE_ENV_KEYS.length + 1);
  });
});

describe("agents/root_agent/deploy.sh", () => {
  let dir = "";
  let pkg = "";
  let tmp = "";

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "vizzy-deploy-test-"));
    pkg = join(dir, "repo", "agents", "root_agent");
    tmp = join(dir, "tmp");
    mkdirSync(pkg, { recursive: true });
    mkdirSync(tmp);
    cpSync(DEPLOY_SH, join(pkg, "deploy.sh"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** Run the copy with only these settings (nothing from this shell), in a TMPDIR of its own. */
  function deploy(flags: string[], settings: Record<string, string> = {}) {
    const r = spawnSync(BASH, [join(pkg, "deploy.sh"), ...flags], {
      cwd: join(dir, "repo"),
      env: { NODE_ENV: "test", PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: dir, TMPDIR: tmp, PROJECT: "proj-test", CANVAS_CALLBACK_URL: "https://app.example.com", ...settings },
      encoding: "utf8",
    });
    return { code: r.status, out: r.stdout, err: r.stderr };
  }

  /** The env lines, the config and the command a dry run prints. */
  function dryRunParts(out: string) {
    const lines = out.split("\n");
    const envAt = lines.findIndex((l) => l.startsWith("Engine settings"));
    const envEnd = lines.indexOf("", envAt);
    const configAt = lines.findIndex((l) => l.endsWith(".agent_engine_config.json would be:"));
    const commandAt = lines.findIndex((l) => l.startsWith("Command"));
    return {
      env: parseEnvBlock(lines.slice(envAt + 1, envEnd).join("\n")),
      config: JSON.parse(lines.slice(configAt + 1, commandAt).join("\n")) as { service_account: string; env_vars: Record<string, string> },
      command: lines[commandAt + 1] ?? "",
    };
  }

  it("prints one list for both the env file and the config, with no --otel_to_cloud, and writes nothing", () => {
    for (const stamp of [false, true]) {
      for (const telemetry of [false, true]) {
        const r = deploy(["--dry-run"], { VIZZY_STAMP_ENABLED: String(stamp), VIZZY_TELEMETRY_ENABLED: String(telemetry) });
        expect(r.err).toBe("");
        expect(r.code).toBe(0);
        const want = expectedEngineEnv({ ...base, stamp, telemetry });
        const parts = dryRunParts(r.out);
        expect(parts.env).toEqual(want);
        expect(parts.config.env_vars).toEqual(want);
        expect(Object.keys(parts.config.env_vars)).toEqual([...ENGINE_ENV_KEYS]);
        expect(parts.config.service_account).toBe(SA);
        expect(parts.command).toContain(`--env_file=${tmp}/yougrow-vizzy-env.`);
        expect(r.out).not.toContain("--otel_to_cloud");
        expect(r.out).toContain("Dry run: nothing written or deployed.");
      }
    }
    // No config, no env file: the package holds only the script, and the temp folder is empty.
    expect(readdirSync(pkg)).toEqual(["deploy.sh"]);
    expect(readdirSync(tmp)).toEqual([]);
  });

  it("refuses while a .env file sits beside it, in the dry run too", () => {
    writeFileSync(join(pkg, ".env"), "GOOGLE_CLOUD_AGENT_ENGINE_ENABLE_TELEMETRY=true\n");
    for (const flags of [["--dry-run"], []]) {
      const r = deploy(flags);
      expect(r.code).toBe(2);
      expect(r.err).toContain("Refusing to deploy: there is a .env file in");
      expect(r.out).toBe("");
    }
    expect(readdirSync(pkg).sort()).toEqual([".env", "deploy.sh"]);
  });

  it("takes only true or false for the stamp and telemetry", () => {
    const t = deploy(["--dry-run"], { VIZZY_TELEMETRY_ENABLED: "yes" });
    expect(t.code).toBe(2);
    expect(t.err).toContain("VIZZY_TELEMETRY_ENABLED must be true or false (got 'yes')");
    const s = deploy(["--dry-run"], { VIZZY_STAMP_ENABLED: "TRUE" });
    expect(s.code).toBe(2);
    expect(s.err).toContain("VIZZY_STAMP_ENABLED must be true or false (got 'TRUE')");
  });

  it("prints the whole header for --help, to its last line", () => {
    const r = deploy(["--help"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("--check     read only");
    expect(r.out).toContain("Exit codes: 0 deployed and checked");
    expect(r.out.trimEnd().split("\n").at(-1)).toBe("#     send one chat turn to see Vizzy answer.");
    expect(r.out).not.toContain("set -euo pipefail");
  });

  it("refuses before deploying when the check can't run, and --check needs an engine", () => {
    // The temp copy has no node_modules, so npx tsx can't run the check.
    const real = deploy([]);
    expect(real.code).toBe(2);
    expect(real.err).toContain("run npm ci first");
    expect(readdirSync(pkg)).toEqual(["deploy.sh"]);
    expect(readdirSync(tmp)).toEqual([]);

    const noEngine = deploy(["--check"]);
    expect(noEngine.code).toBe(2);
    expect(noEngine.err).toContain("--check needs AGENT_ENGINE_ID");
    const check = deploy(["--check"], { AGENT_ENGINE_ID: "4242" });
    expect(check.code).toBe(2);
    expect(check.err).toContain("run npm ci first");
    expect(deploy(["--check", "--dry-run"], { AGENT_ENGINE_ID: "4242" }).code).toBe(2);
  });
});
