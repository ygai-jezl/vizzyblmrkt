import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectedEngineEnv, type EngineEnv } from "./vizzyEngineEnv";

// scripts/vizzy-engine-check.ts end to end (ADR-0037), on a fake engine: it reads the engine (and,
// with telemetry on, the Telemetry API's state) with GET only, and says OK or what is wrong. Fetch
// and the credentials are mocked: nothing reaches Google.

vi.mock("google-auth-library", () => ({
  GoogleAuth: class {
    async getAccessToken() {
      return "op-tok";
    }
  },
}));

const ENGINE_URL = "https://us-central1-aiplatform.googleapis.com/v1beta1/projects/proj-test/locations/us-central1/reasoningEngines/4242";
const TELEMETRY_URL = "https://serviceusage.googleapis.com/v1/projects/proj-test/services/telemetry.googleapis.com";
const SA = "root-agent@proj-test.iam.gserviceaccount.com";
const FLAGS = ["--project", "proj-test", "--engine", "4242", "--callback", "https://app.example.com"];

const engineBody = (env: Record<string, string>, serviceAccount = SA) => ({
  name: "projects/123/locations/us-central1/reasoningEngines/4242",
  spec: { serviceAccount, deploymentSpec: { env: Object.entries(env).map(([name, value]) => ({ name, value })) } },
});
const right = (over: Partial<Parameters<typeof expectedEngineEnv>[0]> = {}): EngineEnv =>
  expectedEngineEnv({ project: "proj-test", callback: "https://app.example.com", model: "gemini-3.8-flash", stamp: false, telemetry: false, ...over });

/** What the fake Google answers, by URL: a status and a body, or several in turn. */
let answers: Record<string, Array<{ status: number; body: unknown }>>;
let fetchMock: ReturnType<typeof vi.fn>;
let log: ReturnType<typeof vi.spyOn>;
let exitCodeBefore: typeof process.exitCode;

beforeEach(() => {
  vi.resetModules();
  exitCodeBefore = process.exitCode;
  answers = { [ENGINE_URL]: [{ status: 200, body: engineBody(right()) }] };
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const list = answers[String(input)] ?? [{ status: 404, body: { error: { message: "not found" } } }];
    const next = list.length > 1 ? list.shift()! : list[0]!;
    return Response.json(next.body, { status: next.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  log = vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    throw new Error(`exit ${code}`);
  }) as never);
});
afterEach(() => {
  process.exitCode = exitCodeBefore;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Run the check with these flags and wait for its last line. */
async function run(flags: string[]): Promise<{ out: string; failed: boolean }> {
  const argv = process.argv;
  process.argv = ["node", "scripts/vizzy-engine-check.ts", ...flags];
  try {
    await import("../vizzy-engine-check");
  } finally {
    process.argv = argv;
  }
  await vi.waitFor(() => expect(log.mock.calls.some((c) => /\] (NOT )?OK: /.test(String(c[0])))).toBe(true), { timeout: 5000 });
  const out = log.mock.calls.map((c) => c.join(" ")).join("\n");
  const failed = process.exitCode === 1;
  process.exitCode = exitCodeBefore;
  return { out, failed };
}

/** Every request sent: its URL and method. */
const sent = () => fetchMock.mock.calls.map((c) => ({ url: String(c[0]), method: (c[1] as RequestInit | undefined)?.method ?? "GET", auth: new Headers((c[1] as RequestInit | undefined)?.headers).get("authorization") }));

describe("scripts/vizzy-engine-check.ts", () => {
  it("says OK for an engine with deploy.sh's settings, and that this doesn't show Vizzy answers", async () => {
    const r = await run(FLAGS);
    expect(r.failed).toBe(false);
    expect(r.out).toContain("[vizzy-engine-check] OK: the engine's settings match. This does not show that Vizzy answers: send one chat turn.");
    expect(r.out).not.toContain("problem:");
    expect(sent()).toEqual([{ url: ENGINE_URL, method: "GET", auth: "Bearer op-tok" }]);
  });

  it("names each missing setting on an engine with only the telemetry and span capture settings", async () => {
    answers[ENGINE_URL] = [{ status: 200, body: engineBody({ GOOGLE_CLOUD_AGENT_ENGINE_ENABLE_TELEMETRY: "unspecified", ADK_CAPTURE_MESSAGE_CONTENT_IN_SPANS: "false" }) }];
    const r = await run(FLAGS);
    expect(r.failed).toBe(true);
    for (const key of ["GOOGLE_GENAI_USE_VERTEXAI", "GOOGLE_CLOUD_LOCATION", "ROOT_AGENT_MODEL", "CANVAS_CALLBACK_URL", "AGENT_PROJECT_ID", "VIZZY_STAMP_ENABLED", "OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT"]) {
      expect(r.out).toContain(`problem: ${key} is missing`);
    }
    expect(r.out).toContain("NOT OK: 7 problems above. Nothing was changed.");
    expect(sent().every((s) => s.method === "GET")).toBe(true);
  });

  it("compares with the flags it is given: the stamp, the model and the service account", async () => {
    answers[ENGINE_URL] = [{ status: 200, body: engineBody(right({ stamp: true, model: "gemini-pinned" }), "vizzy-agent@proj-test.iam.gserviceaccount.com") }];
    const r = await run([...FLAGS, "--stamp", "true", "--model", "gemini-pinned", "--service-account", "vizzy-agent@proj-test.iam.gserviceaccount.com"]);
    expect(r.failed).toBe(false);
    expect(r.out).toContain("warning: ROOT_AGENT_MODEL is \"gemini-pinned\", but model_config.py's default is \"gemini-3.8-flash\"");
    expect(r.out).toContain("] OK: ");

    vi.resetModules();
    log.mockClear();
    const off = await run(FLAGS);
    expect(off.failed).toBe(true);
    expect(off.out).toContain('problem: VIZZY_STAMP_ENABLED is "true", not "false"');
    expect(off.out).toContain(`not ${SA}`);
  });

  it("says clearly when the engine isn't there or the read is refused", async () => {
    answers[ENGINE_URL] = [{ status: 404, body: { error: { message: "not found" } } }];
    const missing = await run(FLAGS);
    expect(missing.failed).toBe(true);
    expect(missing.out).toContain("problem: There is no engine 4242 in proj-test, us-central1. Check AGENT_ENGINE_ID and REGION.");

    vi.resetModules();
    log.mockClear();
    answers[ENGINE_URL] = [{ status: 403, body: { error: { message: "denied" } } }];
    const refused = await run(FLAGS);
    expect(refused.failed).toBe(true);
    expect(refused.out).toContain("aiplatform.reasoningEngines.get on proj-test");
  });

  it("asks again after a 503", async () => {
    answers[ENGINE_URL] = [
      { status: 503, body: { error: { message: "unavailable" } } },
      { status: 200, body: engineBody(right()) },
    ];
    const r = await run(FLAGS);
    expect(r.failed).toBe(false);
    expect(sent().map((s) => s.url)).toEqual([ENGINE_URL, ENGINE_URL]);
  });

  it("with telemetry on, checks the Telemetry API is on and names the traces step when it isn't", async () => {
    answers[ENGINE_URL] = [{ status: 200, body: engineBody(right({ telemetry: true })) }];
    answers[TELEMETRY_URL] = [{ status: 200, body: { name: "projects/123/services/telemetry.googleapis.com", state: "DISABLED" } }];
    const off = await run([...FLAGS, "--telemetry", "true"]);
    expect(off.failed).toBe(true);
    expect(off.out).toContain("problem: The Telemetry API is disabled in proj-test, so the engine can't send traces. Run bash infra/agent/setup.sh traces proj-test, then deploy again.");
    expect(sent()).toEqual([
      { url: ENGINE_URL, method: "GET", auth: "Bearer op-tok" },
      { url: TELEMETRY_URL, method: "GET", auth: "Bearer op-tok" },
    ]);

    vi.resetModules();
    log.mockClear();
    answers[TELEMETRY_URL] = [{ status: 200, body: { state: "ENABLED" } }];
    const on = await run([...FLAGS, "--telemetry", "true"]);
    expect(on.failed).toBe(false);
    expect(on.out).toContain("] OK: ");

    vi.resetModules();
    log.mockClear();
    answers[TELEMETRY_URL] = [{ status: 403, body: {} }];
    const unread = await run([...FLAGS, "--telemetry", "true"]);
    expect(unread.failed).toBe(false);
    expect(unread.out).toContain("warning: Couldn't read whether the Telemetry API is on in proj-test (403)");
  });

  it("refuses a bad flag before any request", async () => {
    for (const flags of [[...FLAGS, "--stamp", "yes"], [...FLAGS, "--project", "Not A Project"], ["--engine", "4242", "--callback", "https://app.example.com"], [...FLAGS, "--apply"]]) {
      vi.resetModules();
      const argv = process.argv;
      process.argv = ["node", "scripts/vizzy-engine-check.ts", ...flags];
      try {
        await expect(import("../vizzy-engine-check")).rejects.toThrow("exit 1");
      } finally {
        process.argv = argv;
      }
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
