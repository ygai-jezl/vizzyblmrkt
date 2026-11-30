import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ModelTokens } from "@/lib/types/usageMeter";

// The Vizzy chat proxy counts the turn's tokens (by model and kind) once the turn ends, also when
// the agent's stream breaks halfway: what it reported is counted, and the call in flight as lost.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/canvas/auth", () => ({ mintCanvasContextOrNull: () => null }));
vi.mock("@/lib/tenant/registry", () => ({ getTenantById: async () => null }));
vi.mock("@/lib/agents/agentRuntime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agents/agentRuntime")>()),
  isAgentRuntimeConfigured: () => true,
  getAccessToken: async () => "token",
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
  session.getAdminContext.mockResolvedValue(admin);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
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
