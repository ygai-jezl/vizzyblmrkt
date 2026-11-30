import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Sum up this chat (VOICE_INSIGHTS_ENABLED, ADR-0032): admins only, and only while the switch and a screen that shows the chat are on.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const voice = vi.hoisted(() => ({ loadVoiceChat: vi.fn() }));
vi.mock("@/lib/audience/voiceChat", () => voice);
const service = vi.hoisted(() => ({ summarizeChat: vi.fn() }));
vi.mock("@/lib/voiceInsights/service", () => service);

const { POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "eu", source: "idtoken", userId: "u1", role: "admin" };
const call = (body: unknown, personId = "ct_1") =>
  POST(
    new Request(`http://localhost/api/admin/audience/everyone/${personId}/conversation/summary`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ personId }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
  vi.stubEnv("AUDIENCE_ONE_VIEW_ENABLED", "true");
  vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "true");
  vi.stubEnv("AUDIENCE_FIELDS_ENABLED", "true");
  vi.stubEnv("VOICE_INSIGHTS_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
  voice.loadVoiceChat.mockResolvedValue({ signupId: "s1", turns: [] });
  service.summarizeChat.mockResolvedValue({ ok: true, insight: { summary: "Grows herbs.", topics: ["What they grow"], model: "m", promptVersion: 1, at: "x", state: "done", tries: 1 }, fields: [] });
});
afterEach(() => vi.unstubAllEnvs());

describe("POST Sum up this chat", () => {
  it("doesn't exist with the switch off, or with no screen that shows the chat", async () => {
    vi.stubEnv("VOICE_INSIGHTS_ENABLED", "false");
    expect((await call({ signupId: "s1" })).status).toBe(404);
    vi.stubEnv("VOICE_INSIGHTS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_FIELDS_ENABLED", "false");
    expect((await call({ signupId: "s1" })).status).toBe(404);
    expect(service.summarizeChat).not.toHaveBeenCalled();
  });

  it("is for a signed-in admin only", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await call({ signupId: "s1" })).status).toBe(401);
    session.getAdminContext.mockResolvedValue({ ...admin, role: "member" });
    expect((await call({ signupId: "s1" })).status).toBe(403);
    expect(service.summarizeChat).not.toHaveBeenCalled();
  });

  it("refuses bad input, and a chat that isn't this person's in this brand", async () => {
    expect((await call({})).status).toBe(400);
    expect((await call({ signupId: "s1", extra: true })).status).toBe(400);
    voice.loadVoiceChat.mockResolvedValue(null);
    expect((await call({ signupId: "s2" })).status).toBe(404);
    expect(service.summarizeChat).not.toHaveBeenCalled();
  });

  it("sums up the chat as the admin asked, and gives back only its summary and topics", async () => {
    const res = await call({ signupId: "s1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, insight: { summary: "Grows herbs.", topics: ["What they grow"] } });
    expect(voice.loadVoiceChat).toHaveBeenCalledWith(admin, "ct_1", "s1");
    expect(service.summarizeChat).toHaveBeenCalledWith(admin, "s1", { manual: true, by: { type: "member", id: "u1" } });
  });

  it("says why it can't", async () => {
    for (const [error, status] of [
      ["not_under_notice", 409],
      ["not_reading", 409],
      ["not_included", 403],
      ["nothing_found", 422],
      ["failed", 503],
    ] as const) {
      service.summarizeChat.mockResolvedValue({ ok: false, error });
      const res = await call({ signupId: "s1" });
      expect(res.status, error).toBe(status);
      expect(await res.json()).toEqual({ error });
    }
  });
});
