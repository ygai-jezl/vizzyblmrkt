import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/tenant/types";
import { makeWorld, PEOPLE, type World } from "@/lib/work/testing/world";
import { LUMEN_US, NINA } from "@/lib/work/testing/fixtures";
import { storedKey } from "@/lib/work/testing/keys";
import type { WorkDeps } from "@/lib/work/scope";

// Dismiss a decision a coding agent drafted (WORK_KEYS_ENABLED, K's Work slice), from Review's From
// your coding agents: the switch (404 while off, before the session is read), then Work's gate,
// then a person who sees the task. Made up Lumen; one fake database per Firestore database, with
// (default) both the control plane and the United States data, as in production.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
vi.mock("@/lib/auth/adminAuth", () => ({
  adminAuth: () => ({ getUsers: async () => ({ users: [] }) }),
}));
const dbs = vi.hoisted(() => ({ map: {} as Record<string, unknown> }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id = "(default)") => dbs.map[id],
}));

const route = await import("./route");
const decisions = await import("../../decisions/route");
const { countReview, resetReviewCountCache } = await import("@/lib/review/summary");
const { addTask } = await import("@/lib/work/service");
const { draftWorkDecision } = await import("@/lib/work/drafts");
const { workScopeFor } = await import("@/lib/work/scope");

const HOST = "app.lumen.test";
const ORIGIN = `https://${HOST}`;

let w: World;
let deps: WorkDeps;
let ref: number;
let actionId: string;

const scopeOf = async (ctx: TenantContext, keyId?: string) => {
  const r = keyId
    ? await workScopeFor({ tenantId: ctx.tenantId, region: ctx.region, userId: ctx.userId, role: ctx.role, source: "work_key" }, deps, { actor: { kind: "coding_agent", keyId, app: "claude_code", session: null } })
    : await workScopeFor(ctx, deps);
  if (!r.ok) throw new Error(r.why);
  return r.scope;
};
const req = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/admin/work/drafts/${actionId}`, {
    method: "POST",
    headers: { "content-type": "application/json", host: HOST, origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });
const params = (id: string) => ({ params: Promise.resolve({ actionId: id }) });
const json = async (r: Response) => (await r.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeEach(async () => {
  vi.clearAllMocks();
  resetReviewCountCache();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  // The route reads the real clock, and a draft is set aside after 7 days: the world starts now.
  w = makeWorld(new Date().toISOString());
  dbs.map = { "(default)": w.control, "signups-eu": w.eu, "signups-asia": w.asia };
  deps = { ...w.deps, regionDb: (r) => (r === "us" ? w.control : w.dbOf(r)) };
  const added = await addTask(await scopeOf(PEOPLE.nina), { title: "Export notes as Markdown", brandId: LUMEN_US }, deps);
  if (!added.ok) throw new Error(added.error);
  ref = added.value.task.task.ref;
  const { key } = await storedKey(w.control, NINA, LUMEN_US);
  const drafted = await draftWorkDecision(await scopeOf(PEOPLE.nina, key.id), { ref, question: "Which format do tables use?", options: ["GitHub tables", "Plain text"], recommended: "a", reason: "They open in most editors." }, deps);
  if (!drafted.ok) throw new Error(drafted.error);
  actionId = drafted.value.action.id;
  session.getAdminContext.mockResolvedValue(PEOPLE.nina);
});
afterEach(() => vi.unstubAllEnvs());

describe("dismissing a drafted decision", () => {
  it.each([
    ["WORK_KEYS_ENABLED off", "WORK_KEYS_ENABLED"],
    ["WORK_ENABLED off", "WORK_ENABLED"],
  ])("answers 404 before the session is read (%s)", async (_name, env) => {
    vi.stubEnv(env, "");
    const r = await route.POST(req({ decision: "dismiss", rev: 1 }), params(actionId));
    expect(r.status).toBe(404);
    expect(await json(r)).toEqual({ error: "not_found" });
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("refuses another site's request, a signed out one, a body it doesn't know and an id that isn't one", async () => {
    expect((await route.POST(req({ decision: "dismiss", rev: 1 }, { origin: "https://elsewhere.example" }), params(actionId))).status).toBe(403);
    session.getAdminContext.mockResolvedValueOnce(null);
    expect((await route.POST(req({ decision: "dismiss", rev: 1 }), params(actionId))).status).toBe(401);
    expect((await route.POST(req({ decision: "choose", rev: 1 }), params(actionId))).status).toBe(400);
    expect((await route.POST(req({ decision: "dismiss", rev: 1, by: "uid_someone" }), params(actionId))).status).toBe(400);
    const bad = await route.POST(req({ decision: "dismiss", rev: 1 }), params("aa_nope"));
    expect(bad.status).toBe(404);
    expect(await json(bad)).toMatchObject({ error: "draft_missing" });
  });

  it("declines the draft as the person, records nothing on the task, and answers a second time that it is gone", async () => {
    const r = await route.POST(req({ decision: "dismiss", rev: 1 }), params(actionId));
    expect(r.status).toBe(200);
    expect(await json(r)).toEqual({ line: `Dismissed the drafted decision on #${ref}. Nothing was recorded.` });
    expect(w.control.raw("agent_actions", actionId)).toMatchObject({ state: "declined", declined: { reason: "dismissed" } });
    expect(w.control.dump("work_log").filter((row) => row.kind === "decision")).toEqual([]);
    const again = await route.POST(req({ decision: "dismiss", rev: 1 }), params(actionId));
    expect(again.status).toBe(409);
    expect(await json(again)).toMatchObject({ error: "draft_decided" });
  });

  it("takes the draft off the sidebar's count at once, dismissed here or chosen through the decisions route", async () => {
    const count = (now: number) => countReview(PEOPLE.nina, { lifecycle: false, now }, w.control);
    // The draft, and the task as ready to start.
    expect(await count(1_000)).toBe(2);
    expect((await route.POST(req({ decision: "dismiss", rev: 1 }), params(actionId))).status).toBe(200);
    expect(await count(2_000)).toBe(1);

    const { key } = await storedKey(w.control, NINA, LUMEN_US, { name: "Desk" });
    const again = await draftWorkDecision(await scopeOf(PEOPLE.nina, key.id), { ref, question: "Ship it on Friday?", options: ["Yes", "No"] }, deps);
    if (!again.ok) throw new Error(again.error);
    resetReviewCountCache();
    expect(await count(3_000)).toBe(2);
    const chose = await decisions.POST(
      new Request(`${ORIGIN}/api/admin/work/decisions`, {
        method: "POST",
        headers: { "content-type": "application/json", host: HOST, origin: ORIGIN },
        body: JSON.stringify({ ref, draft: { id: again.value.action.id, rev: again.value.action.rev }, chosen: "a" }),
      }),
    );
    expect(chose.status).toBe(201);
    expect(await count(4_000)).toBe(1);
  });

  it("refuses a draft that moved since it was seen, and one for a task the person can't see", async () => {
    expect((await route.POST(req({ decision: "dismiss", rev: 2 }), params(actionId))).status).toBe(409);
    // Leo is an admin of Lumen Europe only: Lumen Notes's drafts aren't in his brand's Review.
    session.getAdminContext.mockResolvedValue(PEOPLE.leo);
    expect((await route.POST(req({ decision: "dismiss", rev: 1 }), params(actionId))).status).toBe(404);
  });
});
