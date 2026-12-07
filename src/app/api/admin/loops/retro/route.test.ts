import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { LOOP_LANE, readRetroLane, updateRetroLane } from "@/lib/tenant/loopLane";

// Settings › Loops' weekly retro (learning loops step 6): the origin check, then both switches
// (not found while either is off), sign in, the operator check (not found for anyone else), then a
// strict body. The home's organisation, brand and setter come from the session, never the body.
// Made up: Lumen (Nina owns it and runs the copy; Leo is an admin of Lumen Europe; Sam a member).
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const dbs = vi.hoisted(() => ({ map: {} as Record<string, unknown> }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: (id = "(default)") => dbs.map[id],
}));

const { POST } = await import("./route");

const T0 = "2026-11-01T09:00:00.000Z";
const ORG = "org_ten_lumen";
const nina = { tenantId: "ten_lumen", region: "us", source: "idtoken", userId: "uid_nina", role: "admin", email: "nina@lumen.example", emailVerified: true };
const leo = { tenantId: "ten_lumen-eu", region: "eu", source: "idtoken", userId: "uid_leo", role: "admin", email: "leo@lumen.example", emailVerified: true };
const sam = { tenantId: "ten_lumen", region: "us", source: "idtoken", userId: "uid_sam", role: "member", email: "sam@lumen.example", emailVerified: true };

let control: FakeFirestore;
const req = (body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/admin/loops/retro", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  control = new FakeFirestore();
  dbs.map["(default)"] = control;
  const tenant = (id: string, name: string, region: string, timeZone: string) =>
    control.seed("tenants", id, { tenantName: name, rootDomain: `${id}.example`, ownerId: "uid_nina", status: "active", region, allowedOrigins: [], createdAt: T0, updatedAt: T0, timeZone, organisationId: ORG, orgPlan: "self_hosted" });
  tenant("ten_lumen", "Lumen Notes", "us", "America/New_York");
  tenant("ten_lumen-eu", "Lumen Europe", "eu", "Europe/Berlin");
  control.seed("organisations", ORG, { name: "Lumen", plan: "self_hosted", planSince: T0, brandIds: ["ten_lumen", "ten_lumen-eu"], ownerIds: ["uid_nina"], createdBy: "uid_nina", createdAt: T0, updatedAt: T0 });
  vi.stubEnv("WORK_ENABLED", "true");
  vi.stubEnv("LOOPS_RETRO_ENABLED", "true");
  vi.stubEnv("PLANS_ENABLED", "true");
  vi.stubEnv("LOOPS_OPERATOR_EMAILS", "nina@lumen.example, leo@lumen.example");
  session.getAdminContext.mockResolvedValue(nina);
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/admin/loops/retro", () => {
  it("is not found with the retro or Work off, before anything else, so nobody can set a home", async () => {
    for (const off of ["LOOPS_RETRO_ENABLED", "WORK_ENABLED"]) {
      vi.stubEnv(off, "");
      const res = await POST(req({ action: "set_home" }));
      expect(res.status, off).toBe(404);
      vi.stubEnv(off, "true");
    }
    expect(session.getAdminContext).not.toHaveBeenCalled();
    expect(control.raw(LOOP_LANE, "retro")).toBeUndefined();
  });

  it("refuses a cross site request before the switches", async () => {
    const res = await POST(req({ action: "set_home" }, { "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("401s signed out, and is not found for anyone who doesn't run the copy", async () => {
    session.getAdminContext.mockResolvedValue(null);
    expect((await POST(req({ action: "set_home" }))).status).toBe(401);
    session.getAdminContext.mockResolvedValue(sam);
    expect((await POST(req({ action: "set_home" }))).status).toBe(404);
    session.getAdminContext.mockResolvedValue({ ...nina, emailVerified: false });
    expect((await POST(req({ action: "run_now" }))).status).toBe(404);
    expect(control.raw(LOOP_LANE, "retro")).toBeUndefined();
  });

  it.each([
    ["no body", undefined],
    ["an unknown action", { action: "delete" }],
    ["an organisation named in the body", { action: "set_home", organisationId: "org_ten_fernhill" }],
    ["a branch with a space", { action: "set_branch", branch: "main branch" }],
  ])("400s for %s", async (_label, body) => {
    const res = await POST(req(body));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_input" });
    expect(control.raw(LOOP_LANE, "retro")).toBeUndefined();
  });

  it("sets the home to the session brand's organisation, picked by the owner who runs the copy", async () => {
    const res = await POST(req({ action: "set_home" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.retro.home).toEqual({ organisationId: ORG, brandId: "ten_lumen", setBy: "uid_nina", setAt: expect.any(String) });
    expect(JSON.stringify(body)).not.toMatch(/@/);
    expect((await readRetroLane(control)).home?.organisationId).toBe(ORG);
  });

  it("refuses an operator who doesn't own the organisation, with plans on, and leaves the home as it was", async () => {
    session.getAdminContext.mockResolvedValue(leo);
    const res = await POST(req({ action: "set_home" }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "not_owner", message: expect.stringContaining("Only an owner") });
    expect(control.raw(LOOP_LANE, "retro")).toBeUndefined();
    // With plans off, the brand's admin may pick it.
    vi.stubEnv("PLANS_ENABLED", "");
    expect((await POST(req({ action: "set_home" }))).status).toBe(200);
    expect((await readRetroLane(control)).home).toMatchObject({ organisationId: ORG, brandId: "ten_lumen-eu", setBy: "uid_leo" });
  });

  it("sets and clears the branch", async () => {
    expect((await (await POST(req({ action: "set_branch", branch: "main" }))).json()).retro.branch).toBe("main");
    expect((await readRetroLane(control)).branch).toBe("main");
    expect((await (await POST(req({ action: "set_branch", branch: null }))).json()).retro.branch).toBeNull();
    expect((await readRetroLane(control)).branch).toBeUndefined();
  });

  it("Run it now asks for a home first, then marks the week due and says when it is ready", async () => {
    const none = await POST(req({ action: "run_now" }));
    expect(none.status).toBe(409);
    expect(await none.json()).toMatchObject({ error: "no_home" });
    await POST(req({ action: "set_home" }));
    const res = await POST(req({ action: "run_now" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ written: false, week: expect.stringMatching(/^\d{4}-W\d{2}$/), readyAt: expect.any(String) });
    expect(body.retro.due).toEqual({ at: expect.any(String) });
    // Once the week is written, Run it now changes nothing.
    await updateRetroLane((d) => ({ ...d, lastWeek: body.week, due: undefined }), control);
    const again = await (await POST(req({ action: "run_now" }))).json();
    expect(again).toMatchObject({ written: true });
    expect((await readRetroLane(control)).due).toBeUndefined();
  });
});
