import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FERNHILL, makeWorld, PEOPLE, PRIYA, T0, type World } from "@/lib/work/testing/world";

// Changing one rule for a brand's coding agents (WORK_RULES_ENABLED): the switch first (404 before
// the session is read), then Work's gate, who may, the body, and the confirm. Made up Fernhill
// Plants, in Europe: Priya is an admin and Rosa a member.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => ({ getUsers: async (ids: Array<{ uid: string }>) => ({ users: ids.map((i) => ({ uid: i.uid, displayName: "Sample Person" })) }) }) }));
const review = vi.hoisted(() => ({ forgetReviewCount: vi.fn() }));
vi.mock("@/lib/review/summary", () => review);
const dbs = vi.hoisted(() => ({ map: {} as Record<string, unknown> }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id = "(default)") => dbs.map[id],
}));

const { POST } = await import("./route");
const { changeWorkRule } = await import("@/lib/tenant");
const { workRuleId } = await import("@/lib/work/rules/ids");

const HOST = "app.fernhill.test";
const ORIGIN = `https://${HOST}`;
const ACTS = "Merge once the checks pass.";
let w: World;
let id: string;

const post = async (body: unknown, o: { id?: string; headers?: Record<string, string> } = {}) => {
  const r = await POST(
    new Request(`${ORIGIN}/api/admin/work/rules/${o.id ?? id}`, { method: "POST", headers: { host: HOST, origin: ORIGIN, "content-type": "application/json", ...o.headers }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: o.id ?? id }) },
  );
  return { status: r.status, body: (await r.json()) as Record<string, any>, cache: r.headers.get("cache-control") }; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const state = () => (w.eu.raw("work_rules", id) as { state: string }).state;

beforeEach(async () => {
  vi.clearAllMocks();
  for (const s of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "WORK_RULES_ENABLED"]) vi.stubEnv(s, "true");
  w = makeWorld();
  dbs.map = { "(default)": w.control, "signups-eu": w.eu, "signups-asia": w.asia };
  session.getAdminContext.mockResolvedValue(PEOPLE.priya);
  id = workRuleId(FERNHILL, ACTS);
  await changeWorkRule(PEOPLE.priya, id, () => ({
    result: null,
    rule: { words: ACTS, acts: true, saidActs: true, state: "suggested", from: "agent", keyId: null, sessions: [], seen: null, again: null, offeredAt: T0, edited: null, kept: null, dropped: null, repo: null, updatedAt: T0 },
  }), w.eu);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/admin/work/rules/[id]", () => {
  it.each(["WORK_RULES_ENABLED", "WORK_KEYS_ENABLED"])("answers 404 with %s off, before the session is read", async (name) => {
    vi.stubEnv(name, "");
    expect(await post({ op: "drop", rev: T0 })).toEqual({ status: 404, body: { error: "not_found" }, cache: "no-store" });
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect(state()).toBe("suggested");
  });

  it("refuses another site, a signed out person and a member, and changes nothing", async () => {
    expect((await post({ op: "drop", rev: T0 }, { headers: { origin: "https://evil.test" } })).status).toBe(403);
    expect(session.getAdminContext).not.toHaveBeenCalled();
    session.getAdminContext.mockResolvedValue(null);
    expect((await post({ op: "drop", rev: T0 })).status).toBe(401);
    session.getAdminContext.mockResolvedValue(PEOPLE.rosa);
    expect(await post({ op: "keep", rev: T0, confirm: true })).toMatchObject({ status: 403, body: { error: "rule_admins", message: "Only an admin or an owner can keep, edit or drop a rule." } });
    expect(state()).toBe("suggested");
    expect(review.forgetReviewCount).not.toHaveBeenCalled();
  });

  it("refuses a body it doesn't know and an id that isn't a rule's", async () => {
    for (const body of [{}, { op: "keep" }, { op: "keep", rev: "yesterday" }, { op: "approve", rev: T0 }, { op: "drop", rev: T0, tenantId: "ten_other" }, { op: "edit", rev: T0 }]) expect((await post(body)).status).toBe(400);
    expect((await post({ op: "drop", rev: T0 }, { id: "nope" })).status).toBe(404);
    expect((await post({ op: "drop", rev: T0 }, { id: `wr_${"a".repeat(20)}` })).status).toBe(404);
  });

  it("keeps a rule that lets agents act only once the person confirms it", async () => {
    expect(await post({ op: "keep", rev: T0 })).toMatchObject({ status: 409, body: { error: "rule_confirm", message: "Work's steps tell your coding agents never to merge, so this rule doesn't change that." } });
    expect(state()).toBe("suggested");
    expect(await post({ op: "keep", rev: T0, confirm: true })).toMatchObject({ status: 200, body: { rule: { id, state: "kept" } } });
    expect(w.eu.raw("work_rules", id)).toMatchObject({ state: "kept", kept: { by: PRIYA } });
    // The sidebar's count is read again.
    expect(review.forgetReviewCount).toHaveBeenCalledWith(FERNHILL);
  });

  it("edits, drops and undoes, each with the rule as the last answer gave it", async () => {
    const edited = await post({ op: "edit", rev: T0, words: "Ask before you merge." });
    expect(edited).toMatchObject({ status: 200, body: { rule: { words: "Ask before you merge.", asks: null } } });
    expect(await post({ op: "drop", rev: T0 })).toMatchObject({ status: 409, body: { error: "rule_changed" } });
    const dropped = await post({ op: "drop", rev: edited.body.rule.rev });
    expect(dropped.body.rule.state).toBe("dropped");
    expect(await post({ op: "undo", rev: dropped.body.rule.rev })).toMatchObject({ status: 200, body: { rule: { state: "suggested" } } });
  });

  it("puts a kept rule in the repo only while rules are learned from chats too", async () => {
    const kept = await post({ op: "keep", rev: T0, confirm: true });
    expect((await post({ op: "in_repo", rev: kept.body.rule.rev })).status).toBe(404);
    expect(state()).toBe("kept");
    for (const s of ["LOOPS_ENABLED", "WORK_SESSION_LEARNING_ENABLED"]) vi.stubEnv(s, "true");
    expect(await post({ op: "in_repo", rev: kept.body.rule.rev })).toMatchObject({ status: 200, body: { rule: { state: "in_repo" } } });
    expect(state()).toBe("in_repo");
  });
});
