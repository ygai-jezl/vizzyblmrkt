import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeWorld, PEOPLE, type World } from "@/lib/work/testing/world";

// Pausing the rules learned from recorded chats (WORK_SESSION_LEARNING_ENABLED): the switches
// first, then Work's gate, who may, and the body. Made up Fernhill Plants: Priya is an admin and
// Rosa a member.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const dbs = vi.hoisted(() => ({ map: {} as Record<string, unknown> }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id = "(default)") => dbs.map[id],
}));

const { POST } = await import("./route");
const { readBrandPointers } = await import("@/lib/tenant/loops");

const HOST = "app.fernhill.test";
const ORIGIN = `https://${HOST}`;
let w: World;

const post = async (body: unknown, origin = ORIGIN) => {
  const r = await POST(new Request(`${ORIGIN}/api/admin/work/rules/learning`, { method: "POST", headers: { host: HOST, origin, "content-type": "application/json" }, body: JSON.stringify(body) }));
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};
const paused = async () => Boolean((await readBrandPointers(PEOPLE.priya, w.eu)).pause?.session_rules);

beforeEach(() => {
  vi.clearAllMocks();
  for (const s of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "WORK_RULES_ENABLED", "LOOPS_ENABLED", "WORK_SESSION_LEARNING_ENABLED"]) vi.stubEnv(s, "true");
  w = makeWorld();
  dbs.map = { "(default)": w.control, "signups-eu": w.eu, "signups-asia": w.asia };
  session.getAdminContext.mockResolvedValue(PEOPLE.priya);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/admin/work/rules/learning", () => {
  it.each(["WORK_SESSION_LEARNING_ENABLED", "WORK_RULES_ENABLED", "LOOPS_ENABLED"])("answers 404 with %s off, before the session is read", async (name) => {
    vi.stubEnv(name, "");
    expect(await post({ op: "pause" })).toEqual({ status: 404, body: { error: "not_found" } });
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("refuses another site, a signed out person, a member and a body it doesn't know", async () => {
    expect((await post({ op: "pause" }, "https://evil.test")).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await post({ op: "pause" })).status).toBe(401);
    session.getAdminContext.mockResolvedValue(PEOPLE.rosa);
    expect(await post({ op: "pause" })).toMatchObject({ status: 403, body: { error: "rules_pause_admins" } });
    session.getAdminContext.mockResolvedValue(PEOPLE.priya);
    for (const body of [{}, { op: "stop" }, { op: "pause", tenantId: "ten_other" }]) expect((await post(body)).status).toBe(400);
    expect(await paused()).toBe(false);
  });

  it("pauses and resumes", async () => {
    expect(await post({ op: "pause" })).toEqual({ status: 200, body: { paused: true } });
    expect(await paused()).toBe(true);
    expect(await post({ op: "resume" })).toEqual({ status: 200, body: { paused: false } });
    expect(await paused()).toBe(false);
  });
});
