import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelTokens } from "@/lib/types/usageMeter";
import type { TurnTrace } from "@/lib/types/vizzyTrace";

// The Vizzy chat proxy counts the turn's tokens (by model and kind) once the turn ends, also when
// the agent's stream breaks halfway: what it reported is counted, and the call in flight as lost.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/canvas/auth", () => ({ mintCanvasContextOrNull: () => null }));
vi.mock("@/lib/tenant/registry", () => ({ getTenantById: async () => null }));
const runtime = vi.hoisted(() => ({ getAccessToken: async (): Promise<string> => "token" }));
vi.mock("@/lib/agents/agentRuntime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agents/agentRuntime")>()),
  isAgentRuntimeConfigured: () => true,
  getAccessToken: () => runtime.getAccessToken(),
  reasoningEngineUrl: () => "https://agent.example.test/streamQuery",
  createAgentSession: async () => "sess_1",
}));
const recorded = vi.hoisted(() => ({
  calls: [] as Array<{ purpose: string; tokens: ModelTokens | number; model: string; lost: boolean; sameCall: boolean }>,
  // AI credits: the actions each write carried, and any written on their own.
  actions: [] as Array<Record<string, number>>,
  alone: [] as Array<Record<string, number>>,
}));
vi.mock("@/lib/plans/meter", () => ({
  countActions: async (_ctx: unknown, actions: Record<string, number>) => {
    recorded.alone.push(actions);
  },
  aiUsage: (_ctx: unknown, purpose: string) => ({
    check: async () => null,
    recordModel: async (tokens: ModelTokens | number, model: string, o?: { lost?: boolean; sameCall?: boolean; actions?: Record<string, number> }) => {
      recorded.calls.push({ purpose, tokens, model, lost: o?.lost === true, sameCall: o?.sameCall === true });
      if (o?.actions) recorded.actions.push(o.actions);
    },
    recordSearches: async () => undefined,
    recordImages: async () => undefined,
  }),
}));

// VIZZY_TRACE_ENABLED: the turn's count by Vizzy's version is caught here; reading events is real,
// unless a case makes it throw.
const traced = vi.hoisted(() => ({
  counted: [] as Array<{ trace: TurnTrace; outcome: string; mode: string }>,
  throwOnRead: false,
}));
vi.mock("@/lib/agents/vizzyTrace", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/agents/vizzyTrace")>();
  return {
    ...actual,
    traceEvent: (evt: unknown, trace: TurnTrace) => {
      if (traced.throwOnRead) throw new Error("an event the trace can't read");
      actual.traceEvent(evt, trace);
    },
    countVizzyTurn: async (_ctx: unknown, trace: TurnTrace, outcome: string, mode: string) => {
      traced.counted.push({ trace, outcome, mode });
    },
  };
});

const { POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const req = (mode?: "thinking" | "fast") =>
  new Request("http://localhost/api/admin/agent/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "why did we use so many tokens?", ...(mode ? { mode } : {}) }),
  });
const event = (usage: Record<string, number>, text = "Hi", model = "gemini-3.8-flash", author?: string) =>
  `data: ${JSON.stringify({ content: { role: "model", parts: [{ text }] }, usage_metadata: usage, model_version: model, ...(author ? { author } : {}) })}\n\n`;
/** A helper calling one of its tools, and the tool's reply, as ADK streams them (each written by that agent). */
const toolCall = (author: string, name: string) => `data: ${JSON.stringify({ author, content: { role: "model", parts: [{ function_call: { name, args: {} } }] } })}\n\n`;
const toolReply = (author: string, name: string, response: Record<string, unknown>) =>
  `data: ${JSON.stringify({ author, content: { role: "user", parts: [{ function_response: { name, response } }] } })}\n\n`;

/** An agent stream that sends these records, then ends, or breaks when `breakAfter` is set. */
function upstream(records: string[], breakAfter = false): Response {
  const enc = new TextEncoder();
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < records.length) controller.enqueue(enc.encode(records[i++]!));
      else if (breakAfter) controller.error(new Error("connection reset"));
      else controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

async function readAll(res: Response): Promise<string> {
  return await res.text();
}

beforeEach(() => {
  recorded.calls = [];
  recorded.actions = [];
  recorded.alone = [];
  traced.counted = [];
  traced.throwOnRead = false;
  runtime.getAccessToken = async () => "token";
  session.getAdminContext.mockResolvedValue(admin);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Vizzy chat tokens on the meter", () => {
  const first = { prompt_token_count: 8000, candidates_token_count: 40, thoughts_token_count: 300, cached_content_token_count: 6000, total_token_count: 8340 };
  const second = { prompt_token_count: 9000, candidates_token_count: 200, thoughts_token_count: 100, total_token_count: 9300 };

  it("counts a whole turn once, by model and kind", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => upstream([event(first), event(second, "Done.")])));
    const text = await readAll(await POST(req()));
    expect(text).toContain('"type":"done"');
    expect(recorded.calls).toEqual([
      { purpose: "vizzy_chat", tokens: { total: 17_640, input: 17_000, output: 240, thinking: 400, cached: 6000 }, model: "gemini-3.8-flash", lost: false, sameCall: false },
    ]);
  });

  it("counts a turn with two models as one use of the chat", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => upstream([event(first), event(second, "Done.", "gemini-3.8-pro")])));
    await readAll(await POST(req()));
    expect(recorded.calls).toEqual([
      { purpose: "vizzy_chat", tokens: { total: 8340, input: 8000, output: 40, thinking: 300, cached: 6000 }, model: "gemini-3.8-flash", lost: false, sameCall: false },
      { purpose: "vizzy_chat", tokens: { total: 9300, input: 9000, output: 200, thinking: 100, cached: 0 }, model: "gemini-3.8-pro", lost: false, sameCall: true },
    ]);
  });

  it("still counts what a broken stream used, and the call in flight as lost", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => upstream([event(first)], true)));
    const text = await readAll(await POST(req()));
    expect(text).toContain('"type":"error"');
    expect(recorded.calls).toEqual([
      { purpose: "vizzy_chat", tokens: { total: 8340, input: 8000, output: 40, thinking: 300, cached: 6000 }, model: "gemini-3.8-flash", lost: false, sameCall: false },
      // The same turn, so no second use of the chat.
      { purpose: "vizzy_chat", tokens: 0, model: "gemini-3.8-flash", lost: true, sameCall: true },
    ]);
  });

  it("counts a stream that broke before any usage as one lost use", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => upstream([], true)));
    await readAll(await POST(req()));
    expect(recorded.calls).toEqual([{ purpose: "vizzy_chat", tokens: 0, model: "vizzy", lost: true, sameCall: false }]);
  });

  it("counts nothing when the agent never answered", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    await readAll(await POST(req()));
    expect(recorded.calls).toEqual([]);
  });

  it("counts a finished turn's message by its mode in the same write as its tokens (AI credits)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => upstream([event(first), event(second, "Done.", "gemini-3.8-pro")])));
    await readAll(await POST(req()));
    // Thinking is the default mode; the count rides the first model's write only.
    expect(recorded.actions).toEqual([{ vizzy_thinking: 1 }]);
    expect(recorded.alone).toEqual([]);
    recorded.actions = [];
    vi.stubGlobal("fetch", vi.fn(async () => upstream([event(first)])));
    await readAll(await POST(req("fast")));
    expect(recorded.actions).toEqual([{ vizzy_message: 1 }]);
  });

  it("counts a build when one of Vizzy's helpers finished building something in the turn", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        upstream([
          event(first, "On it", "gemini-3.8-flash", "vizzy_root"),
          toolCall("content_ops_agent", "draft_content_plan"),
          toolReply("content_ops_agent", "draft_content_plan", { status: "success", planId: "pl_1" }),
          event(second, "Drafted.", "gemini-3.8-flash", "content_ops_agent"),
        ]),
      ),
    );
    await readAll(await POST(req("fast")));
    expect(recorded.actions).toEqual([{ vizzy_message: 1, vizzy_build: 1 }]);
  });

  it("counts no build for a helper that only read, asked, or failed to build", async () => {
    const turns = [
      // How many investors are overdue? The lifecycle helper reads the raise pipeline.
      [toolCall("lifecycle_ops_agent", "get_raise_pipeline"), toolReply("lifecycle_ops_agent", "get_raise_pipeline", { status: "success", stages: [] }), event(first, "Three.", "gemini-3.8-flash", "lifecycle_ops_agent")],
      // A later turn in the same session, still answered by the content helper, with no tool at all.
      [event(first, "Post 2 says hello.", "gemini-3.8-flash", "content_ops_agent")],
      // A build tool that asked a question or failed.
      [toolReply("content_ops_agent", "draft_content_plan", { status: "needs_workspace", message: "Which programme?" }), event(first, "Which programme?", "gemini-3.8-flash", "content_ops_agent")],
      [toolReply("raise_ops_agent", "draft_raise_doc", { status: "error", message: "No." }), event(first, "That didn't work.", "gemini-3.8-flash", "raise_ops_agent")],
      // The root agent's own tools are never a helper's build.
      [toolReply("vizzy_root", "draft_content_plan", { status: "success" }), event(first, "Done.", "gemini-3.8-flash", "vizzy_root")],
    ];
    for (const records of turns) {
      vi.stubGlobal("fetch", vi.fn(async () => upstream(records)));
      await readAll(await POST(req("fast")));
    }
    expect(recorded.actions).toEqual(turns.map(() => ({ vizzy_message: 1 })));
  });

  it("counts no action for a turn that broke or never answered", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => upstream([event(first, "On it", "gemini-3.8-flash", "content_ops_agent")], true)));
    await readAll(await POST(req()));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    await readAll(await POST(req()));
    expect(recorded.actions).toEqual([]);
    expect(recorded.alone).toEqual([]);
  });

  it("counts a finished turn that reported no tokens on its own", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => upstream([`data: ${JSON.stringify({ content: { role: "model", parts: [{ text: "Hi" }] } })}\n\n`])));
    await readAll(await POST(req()));
    expect(recorded.alone).toEqual([{ vizzy_thinking: 1 }]);
  });

  it("needs a signed-in person", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await POST(req())).status).toBe(401);
  });
});

describe("Vizzy's version count (VIZZY_TRACE_ENABLED)", () => {
  const usage = { prompt_token_count: 900, candidates_token_count: 100, total_token_count: 1000 };
  const stamp = { s: 1, vz: "3fa91c", core: "f20114", code: "b7e402", agent: "vizzy_root#f20114", model: "gemini-3.8-flash", think: "thinking", adk: "2.2.0" };
  const record = (evt: unknown) => `data: ${JSON.stringify(evt)}\n\n`;
  const counted = () => traced.counted.map((c) => [c.outcome, c.mode]);

  beforeEach(() => vi.stubEnv("VIZZY_TRACE_ENABLED", "true"));

  it("counts a turn that ran to its end as done, with the mode the app sent", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => upstream([event(usage)])));
    await readAll(await POST(req("fast")));
    expect(counted()).toEqual([["done", "fast"]]);
  });

  it("counts a turn whose stream carried an engine error as engine, still charged as before", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => upstream([event(usage), record({ error_code: "SAFETY", error_message: "Blocked", usage_metadata: usage })])));
    const text = await readAll(await POST(req()));
    expect(text).toContain('"type":"done"');
    expect(counted()).toEqual([["engine", "thinking"]]);
    expect(traced.counted[0]!.trace.eng.safety).toBe(1);
    expect(recorded.actions).toEqual([{ vizzy_thinking: 1 }]);
  });

  it("counts a stream that broke halfway as broke, and a failure before it started as start", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => upstream([event(usage)], true)));
    await readAll(await POST(req()));
    runtime.getAccessToken = async () => {
      throw new Error("no token");
    };
    await readAll(await POST(req()));
    expect(counted()).toEqual([
      ["broke", "thinking"],
      ["start", "thinking"],
    ]);
  });

  it("counts the engine's answer by its status", async () => {
    for (const status of [429, 403, 503]) {
      vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status })));
      await readAll(await POST(req()));
    }
    expect(counted().map(([o]) => o)).toEqual(["upstream_429", "upstream_4xx", "upstream_5xx"]);
  });

  it("passes the turn's stamped tool calls in its trace", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        upstream([
          record({ author: "vizzy_root", content: { role: "model", parts: [{ function_call: { name: "get_usage", args: {} } }] }, usage_metadata: usage, custom_metadata: { vizzy: { ...stamp, tools: { get_usage: "4e5f6a" } } } }),
          record({ author: "vizzy_root", content: { role: "user", parts: [{ function_response: { name: "get_usage", response: { status: "success" } } }] } }),
          record({ author: "vizzy_root", content: { role: "model", parts: [{ text: "You used 12." }] }, usage_metadata: usage, custom_metadata: { vizzy: stamp } }),
        ]),
      ),
    );
    const text = await readAll(await POST(req()));
    expect(text).toContain("You used 12.");
    const { trace } = traced.counted[0]!;
    expect(trace.stamp).toEqual({ vz: "3fa91c", core: "f20114", code: "b7e402" });
    expect(Object.fromEntries(trace.tools)).toEqual({ "get_usage#4e5f6a": { calls: 1, ok: 1, error: 0, unavailable: 0, needs: 0, other: 0 } });
    expect(trace.models.get("gemini-3.8-flash")?.calls).toBe(2);
  });

  it("counts nothing with the switch off", async () => {
    vi.stubEnv("VIZZY_TRACE_ENABLED", "");
    vi.stubGlobal("fetch", vi.fn(async () => upstream([event(usage)])));
    await readAll(await POST(req()));
    expect(traced.counted).toEqual([]);
  });

  it("gives the browser the same turn with odd records, on or off, and counts it done", async () => {
    const odd = [
      "data: 42\n\n",
      'data: "words"\n\n',
      "data: not json\n\n",
      record({ custom_metadata: "x" }),
      record({ custom_metadata: { vizzy: { s: 2, vz: "nothex" } } }),
      record({ content: { role: "model", parts: "not a list" } }),
      record({ content: { role: "model", parts: [{ function_call: { args: {} } }] } }),
      record({ content: { role: "user", parts: [{ function_response: { name: "get_usage", response: null } }] } }),
      record({ usage_metadata: { total_token_count: "lots" } }),
      event(usage, "Here it is."),
    ];
    const run = async () => {
      recorded.calls = [];
      recorded.actions = [];
      recorded.alone = [];
      vi.stubGlobal("fetch", vi.fn(async () => upstream(odd)));
      const text = await readAll(await POST(req()));
      return { text, calls: recorded.calls, actions: recorded.actions, alone: recorded.alone };
    };
    vi.stubEnv("VIZZY_TRACE_ENABLED", "");
    const off = await run();
    vi.stubEnv("VIZZY_TRACE_ENABLED", "true");
    const on = await run();
    expect(on).toEqual(off);
    expect(on.text).toContain("Here it is.");
    expect(counted()).toEqual([["done", "thinking"]]);
    expect(traced.counted[0]!.trace.u.bad_stamp).toBe(1);
  });

  it("still finishes the turn when reading an event throws, and counts each throw", async () => {
    traced.throwOnRead = true;
    vi.stubGlobal("fetch", vi.fn(async () => upstream([event(usage), event(usage, "Done.")])));
    const text = await readAll(await POST(req()));
    expect(text).toContain('"type":"done"');
    expect(text).not.toContain('"type":"error"');
    expect(counted()).toEqual([["done", "thinking"]]);
    expect(traced.counted[0]!.trace.u.trace_error).toBe(2);
    expect(recorded.actions).toEqual([{ vizzy_thinking: 1 }]);
    expect(recorded.calls).toHaveLength(1);
  });
});
