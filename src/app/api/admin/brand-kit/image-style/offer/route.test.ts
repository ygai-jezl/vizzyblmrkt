import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Brand › Image style: use the style offered for a channel, or keep what it has (Work task 54).
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const keep = vi.hoisted(() => ({ sayNo: vi.fn(async () => undefined) }));
vi.mock("@/lib/loops/picks/keep", async (original) => ({ ...(await original<typeof import("@/lib/loops/picks/keep")>()), sayNo: keep.sayNo }));
const control = vi.hoisted(() => ({ setTenantImageChannel: vi.fn(async (_id: string, input: { channel: string; styleId: string }) => ({ defaultStyleId: "illustration", channels: { [input.channel]: input.styleId } })) }));
vi.mock("@/lib/tenant/control", () => control);

const { DELETE, POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "eu", source: "idtoken", userId: "usr_admin", role: "admin" };
const asked = (method: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/admin/brand-kit/image-style/offer", { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const press = (body: unknown, headers: Record<string, string> = {}) => DELETE(asked("DELETE", body, headers));
const use = (body: unknown, headers: Record<string, string> = {}) => POST(asked("POST", body, headers));

beforeEach(() => {
  vi.clearAllMocks();
  session.getAdminContext.mockResolvedValue(admin);
  for (const sw of ["PICKS_KEPT_ENABLED", "IMAGE_PICKS_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("POST /api/admin/brand-kit/image-style/offer", () => {
  const LINKEDIN = { channel: "linkedin", styleId: "soft_3d" };

  it("gives that channel the style, for this brand and stamped with who, and answers with the style as it is now", async () => {
    const res = await use(LINKEDIN);
    expect([res.status, await res.json()]).toEqual([200, { imageStyle: { defaultStyleId: "illustration", channels: { linkedin: "soft_3d" } } }]);
    expect(control.setTenantImageChannel).toHaveBeenCalledWith("ten_A", LINKEDIN, undefined, { updatedBy: "usr_admin" });
    expect(keep.sayNo).not.toHaveBeenCalled();
  });

  it("is an admin's to press, from this site, with either switch on", async () => {
    session.getAdminContext.mockResolvedValueOnce(null);
    expect((await use(LINKEDIN)).status).toBe(401);
    session.getAdminContext.mockResolvedValueOnce({ ...admin, role: "member" });
    expect((await use(LINKEDIN)).status).toBe(403);
    expect((await use(LINKEDIN, { origin: "https://evil.example" })).status).toBe(403);
    for (const sw of ["PICKS_KEPT_ENABLED", "IMAGE_PICKS_LEARNING_ENABLED"]) {
      vi.stubEnv(sw, "");
      expect((await use(LINKEDIN)).status, sw).toBe(404);
      vi.stubEnv(sw, "true");
    }
    expect(control.setTenantImageChannel).not.toHaveBeenCalled();
  });

  it("refuses a channel or a style there isn't, or anything else in the body", async () => {
    for (const body of [{ channel: "threads", styleId: "soft_3d" }, { channel: "x", styleId: "nope" }, { channel: "x" }, { ...LINKEDIN, tenantId: "ten_B" }, { ...LINKEDIN, defaultStyleId: "soft_3d" }, null]) {
      expect((await use(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(control.setTenantImageChannel).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/admin/brand-kit/image-style/offer", () => {
  it("keeps that an admin said no, for that channel and this brand", async () => {
    const res = await press({ channel: "linkedin" });
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    expect(keep.sayNo).toHaveBeenCalledWith(admin, "image_style_pick", "linkedin", {});
  });

  it("is an admin's to press, from this site, with either switch on", async () => {
    session.getAdminContext.mockResolvedValueOnce(null);
    expect((await press({ channel: "x" })).status).toBe(401);
    session.getAdminContext.mockResolvedValueOnce({ ...admin, role: "member" });
    expect((await press({ channel: "x" })).status).toBe(403);
    expect((await press({ channel: "x" }, { origin: "https://evil.example" })).status).toBe(403);
    for (const sw of ["PICKS_KEPT_ENABLED", "IMAGE_PICKS_LEARNING_ENABLED"]) {
      vi.stubEnv(sw, "");
      expect((await press({ channel: "x" })).status, sw).toBe(404);
      vi.stubEnv(sw, "true");
    }
    expect(keep.sayNo).not.toHaveBeenCalled();
  });

  it("refuses a channel there isn't, or a brand in the body", async () => {
    for (const body of [{ channel: "threads" }, {}, { channel: "x", tenantId: "ten_B" }, null]) expect((await press(body)).status, JSON.stringify(body)).toBe(400);
    expect(keep.sayNo).not.toHaveBeenCalled();
  });

  it("says so when it couldn't be kept", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    keep.sayNo.mockRejectedValueOnce(new Error("down"));
    const res = await press({ channel: "x" });
    expect([res.status, await res.json()]).toEqual([503, { error: "not_saved", message: "Couldn't keep that. Try again." }]);
    warn.mockRestore();
  });
});
