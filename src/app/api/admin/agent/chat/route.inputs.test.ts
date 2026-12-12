import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isoWeekOf } from "@/lib/connectors/period";
import { envelopeRefs, forgetSeenInputs, packHash, partHash } from "@/lib/agents/inputs";
import { LOOP_DAYS, loopDayId } from "@/lib/tenant/loops";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// What went into Vizzy's answers (STAMP_INPUTS_ENABLED, with VIZZY_TRACE_ENABLED): the chat route
// sends the envelope's part as packEnv, then keeps each pack the stamps name that adds up, in the
// brand's own loop_days, and counts the turn's inputs on its week. Off, the message is as before.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/canvas/auth", () => ({ mintCanvasContextOrNull: () => "tok.signed" }));
vi.mock("@/lib/tenant/registry", () => ({ getTenantById: async () => null }));
const fake = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => fake.db,
}));
vi.mock("@/lib/agents/agentRuntime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/agents/agentRuntime")>()),
  isAgentRuntimeConfigured: () => true,
  getAccessToken: async () => "token",
  reasoningEngineUrl: () => "https://agent.example.test/streamQuery",
  createAgentSession: async () => "sess_1",
  agentSessionOpen: async () => true,
}));
vi.mock("@/lib/plans/meter", () => ({
  countActions: async () => undefined,
  aiUsage: () => ({ check: async () => null, recordModel: async () => undefined, recordSearches: async () => undefined, recordImages: async () => undefined }),
}));

const { POST } = await import("./route");

const admin = { tenantId: "ten_hearth", region: "us", source: "idtoken", userId: "usr_maya", role: "admin" };
const req = () =>
  new Request("http://localhost/api/admin/agent/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "What should we write next?", page: "Content › Bread week", personId: "p_9f8e7d", journeyId: "jr_7" }),
  });
const stamp = (pack?: string, parts?: string[]) => ({
  s: 1,
  vz: "3fa91c",
  core: "f20114",
  code: "b7e402",
  agent: "vizzy_root#f20114",
  model: "gemini-3.8-flash",
  think: "thinking",
  adk: "2.2.0",
  ...(pack ? { pack } : {}),
  ...(parts ? { parts } : {}),
});
const event = (vizzy: Record<string, unknown>) =>
  `data: ${JSON.stringify({ content: { role: "model", parts: [{ text: "Hi" }] }, usage_metadata: { total_token_count: 20 }, custom_metadata: { vizzy } })}\n\n`;

let db: FakeFirestore;
let fetchMock: ReturnType<typeof vi.fn>;
/** Run one turn whose stream sends these stamps; the message the agent got. */
async function turn(stamps: (packEnv: string | null) => Array<Record<string, unknown>>): Promise<string> {
  let message = "";
  fetchMock = vi.fn(async (_url: unknown, init: RequestInit) => {
    message = (JSON.parse(String(init.body)) as { input: { message: string } }).input.message;
    const env = /"packEnv":"([0-9a-f]{12})"/.exec(message)?.[1] ?? null;
    return new Response(stamps(env).map(event).join(""), { status: 200, headers: { "content-type": "text/event-stream" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  await (await POST(req())).text();
  return message;
}
const payloadOf = (message: string) => JSON.parse(/^\[ctx:(\{.*?\})\]/.exec(message)![1]!) as Record<string, unknown>;
const week = () => db.raw(LOOP_DAYS, loopDayId.vizzyWeek(admin.tenantId, isoWeekOf(new Date().toISOString().slice(0, 10)))) as { d: Record<string, unknown> } | undefined;
const lists = () => db.dump(LOOP_DAYS).filter((d) => !("turns" in ((d.d as Record<string, unknown>) ?? {})));

beforeEach(() => {
  db = new FakeFirestore();
  fake.db = db;
  forgetSeenInputs();
  session.getAdminContext.mockResolvedValue(admin);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  // The person in view rides in the envelope (LIFECYCLE_PERSON_BRIEF): the inputs keep them as present only.
  for (const k of ["AUDIENCE_PERSON_VIEW", "LIFECYCLE_ENABLED", "LIFECYCLE_PERSON_BRIEF", "LIFECYCLE_CHAT_AUTHORING_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("what went into a Vizzy answer, in the chat route", () => {
  it("sends the message as before and keeps no list with the inputs switch off", async () => {
    vi.stubEnv("VIZZY_TRACE_ENABLED", "true");
    const message = await turn(() => [stamp()]);
    expect(message).not.toContain("packEnv");
    expect(lists()).toEqual([]);
    expect(week()?.d).not.toHaveProperty("inputs");
  });

  it("sends no packEnv while the trace that reads the stamps is off", async () => {
    vi.stubEnv("STAMP_INPUTS_ENABLED", "true");
    const message = await turn(() => [stamp()]);
    expect(message).not.toContain("packEnv");
    expect(db.dump(LOOP_DAYS)).toEqual([]);
  });

  it("sends the envelope's part as packEnv, keeps a pack that adds up and counts it on the week", async () => {
    vi.stubEnv("VIZZY_TRACE_ENABLED", "true");
    vi.stubEnv("STAMP_INPUTS_ENABLED", "true");
    const tokens = ["0a1b2c3d4e5f", "t:get_usage#4e5f6a"];
    const message = await turn((env) => [stamp(packHash(env!, tokens), tokens), stamp(packHash(env!, tokens))]);
    const payload = payloadOf(message);
    const { packEnv, ...sent } = payload;
    const refs = envelopeRefs(sent, "thinking");
    expect(sent.personId).toBe("p_9f8e7d");
    expect(refs).toContain("env:personId=1");
    expect(packEnv).toBe(partHash(refs));
    expect(message.endsWith("[mode:thinking] What should we write next?")).toBe(true);
    const kept = db.raw(LOOP_DAYS, loopDayId.inputs(admin.tenantId, packHash(String(packEnv), tokens)))!;
    expect(kept.d).toMatchObject({ s: 1, env: refs, parts: tokens });
    expect(JSON.stringify(kept)).not.toMatch(/p_9f8e7d|Bread week|usr_maya|tok\.signed/);
    expect(week()?.d.inputs).toEqual({ with: 1, kept: 1 });
  });

  it("counts a pack that doesn't add up as a mismatch, and keeps nothing of it", async () => {
    vi.stubEnv("VIZZY_TRACE_ENABLED", "true");
    vi.stubEnv("STAMP_INPUTS_ENABLED", "true");
    await turn(() => [stamp("abcdefabcdef", ["0a1b2c3d4e5f"])]);
    expect(lists()).toEqual([]);
    expect(week()?.d.inputs).toEqual({ with: 1, mismatch: 1 });
  });

  it("counts a stamped turn whose engine sent no pack as without", async () => {
    vi.stubEnv("VIZZY_TRACE_ENABLED", "true");
    vi.stubEnv("STAMP_INPUTS_ENABLED", "true");
    await turn(() => [stamp()]);
    expect(week()?.d.inputs).toEqual({ without: 1 });
  });
});
