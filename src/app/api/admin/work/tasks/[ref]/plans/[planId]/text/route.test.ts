import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantContext } from "@/lib/tenant/types";
import { makeWorld, PEOPLE, type World } from "@/lib/work/testing/world";
import { LUMEN_US, NINA } from "@/lib/work/testing/fixtures";
import { NINA_LAPTOP } from "@/lib/work/testing/keys";
import type { WorkDeps } from "@/lib/work/scope";

// Remove a plan version's text (WORK_KEYS_ENABLED, K's Work slice): the switch (404 while off,
// before the session is read), then Work's gate, then admins and owners only. Made up Lumen; one
// fake database per Firestore database, with (default) both the control plane and the United
// States data, as in production.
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
const { addTask } = await import("@/lib/work/service");
const { savePlan } = await import("@/lib/work/plans");
const { workScopeFor } = await import("@/lib/work/scope");

const HOST = "app.lumen.test";
const ORIGIN = `https://${HOST}`;

let w: World;
let deps: WorkDeps;
let ref: number;
let planId: string;

const scopeOf = async (ctx: TenantContext, agent = false) => {
  const r = agent
    ? await workScopeFor(
        {
          tenantId: ctx.tenantId,
          region: ctx.region,
          userId: ctx.userId,
          role: ctx.role,
          source: "work_key",
        },
        deps,
        {
          actor: {
            kind: "coding_agent",
            keyId: NINA_LAPTOP,
            app: "claude_code",
            session: null,
          },
        },
      )
    : await workScopeFor(ctx, deps);
  if (!r.ok) throw new Error(r.why);
  return r.scope;
};
const req = (path: string, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/admin/work${path}`, {
    method: "DELETE",
    headers: { host: HOST, origin: ORIGIN, ...headers },
  });
const params = (r: string, p: string) => ({
  params: Promise.resolve({ ref: r, planId: p }),
});
const json = async (r: Response) => (await r.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeEach(async () => {
  vi.clearAllMocks();
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("WORK_KEYS_ENABLED", "true");
  w = makeWorld();
  dbs.map = {
    "(default)": w.control,
    "signups-eu": w.eu,
    "signups-asia": w.asia,
  };
  deps = { ...w.deps, regionDb: (r) => (r === "us" ? w.control : w.dbOf(r)) };
  const added = await addTask(await scopeOf(PEOPLE.nina), { title: "Export notes as Markdown", brandId: LUMEN_US }, deps);
  if (!added.ok) throw new Error(added.error);
  ref = added.value.task.task.ref;
  const saved = await savePlan(
    await scopeOf(PEOPLE.nina, true),
    {
      ref,
      step: "plan",
      title: "Export notes plan",
      text: "# Export notes\n\nThe made up password hunter-two goes here.",
    },
    deps,
  );
  if (!saved.ok || !saved.value.plan) throw new Error("not saved");
  planId = saved.value.plan.id;
  session.getAdminContext.mockResolvedValue(PEOPLE.nina);
});
afterEach(() => vi.unstubAllEnvs());

describe("removing a plan version's text", () => {
  it.each([
    ["WORK_KEYS_ENABLED off", "WORK_KEYS_ENABLED"],
    ["WORK_ENABLED off", "WORK_ENABLED"],
  ])("answers 404 before the session is read (%s)", async (_name, env) => {
    vi.stubEnv(env, "");
    const r = await route.DELETE(req(`/tasks/${ref}/plans/${planId}/text`), params(String(ref), planId));
    expect(r.status).toBe(404);
    expect(await json(r)).toEqual({ error: "not_found" });
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("refuses another site's request and a signed out one", async () => {
    expect(
      (
        await route.DELETE(
          req(`/tasks/${ref}/plans/${planId}/text`, {
            origin: "https://elsewhere.example",
          }),
          params(String(ref), planId),
        )
      ).status,
    ).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await route.DELETE(req(`/tasks/${ref}/plans/${planId}/text`), params(String(ref), planId))).status).toBe(401);
  });

  it("is for admins and owners: a member is refused, and an owner removes the text and keeps the version", async () => {
    session.getAdminContext.mockResolvedValue(PEOPLE.sam);
    const member = await route.DELETE(req(`/tasks/${ref}/plans/${planId}/text`), params(String(ref), planId));
    expect(member.status).toBe(403);
    expect(await json(member)).toMatchObject({ error: "plan_text_admins" });
    session.getAdminContext.mockResolvedValue(PEOPLE.nina);
    const r = await route.DELETE(req(`/tasks/${ref}/plans/${planId}/text`), params(String(ref), planId));
    expect(r.status).toBe(200);
    const body = await json(r);
    expect(body.plan).toMatchObject({
      id: planId,
      step: "plan",
      n: 1,
      removed: { by: NINA },
    });
    expect(JSON.stringify(body)).not.toContain("hunter-two");
    expect(w.control.raw("work_plans", planId)).toMatchObject({
      text: "",
      removed: { by: NINA },
    });
    const again = await route.DELETE(req(`/tasks/${ref}/plans/${planId}/text`), params(String(ref), planId));
    expect(again.status).toBe(409);
  });

  it("answers not found for a bad ref, another task's version, or one that isn't there", async () => {
    expect((await route.DELETE(req(`/tasks/x/plans/${planId}/text`), params("x", planId))).status).toBe(404);
    expect((await route.DELETE(req(`/tasks/${ref + 1}/plans/${planId}/text`), params(String(ref + 1), planId))).status).toBe(404);
    expect((await route.DELETE(req(`/tasks/${ref}/plans/wp_aaaaaaaaaaaaaaaaaaaa/text`), params(String(ref), "wp_aaaaaaaaaaaaaaaaaaaa"))).status).toBe(404);
  });
});
