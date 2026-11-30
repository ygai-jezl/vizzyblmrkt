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
const recorded = vi.hoisted(() => ({ calls: [] as Array<{ purpose: string; tokens: ModelTokens | number; model: string; lost: boolean; sameCall: boolean }> }));
vi.mock("@/lib/plans/meter", () => ({
  aiUsage: (_ctx: unknown, purpose: string) => ({
    check: async () => null,
    recordModel: async (tokens: ModelTokens | number, model: string, o?: { lost?: boolean; sameCall?: boolean }) => {
      recorded.calls.push({ purpose, tokens, model, lost: o?.lost === true, sameCall: o?.sameCall === true });
    },
    recordSearches: async () => undefined,
    recordImages: async () => undefined,
  }),
}));

const { POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const req = () =>
  new Request("http://localhost/api/admin/agent/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "why did we use so many tokens?" }),
  });
const event = (usage: Record<string, number>, text = "Hi", model = "gemini-3.8-flash") =>
  `data: ${JSON.stringify({ content: { role: "model", parts: [{ text }] }, usage_metadata: usage, model_version: model })}\n\n`;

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

  it("needs a signed-in person", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await POST(req())).status).toBe(401);
  });
});
