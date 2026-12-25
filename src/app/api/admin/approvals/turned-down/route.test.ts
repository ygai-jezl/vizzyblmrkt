import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Review: Not now on a journey email whose AI lines keep being turned down (Work task 54).
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const keep = vi.hoisted(() => ({ sayNo: vi.fn(async () => undefined) }));
vi.mock("@/lib/loops/picks/keep", async (original) => ({ ...(await original<typeof import("@/lib/loops/picks/keep")>()), sayNo: keep.sayNo }));
const review = vi.hoisted(() => ({ forgetReviewCount: vi.fn() }));
vi.mock("@/lib/review/summary", () => review);

const { DELETE } = await import("./route");
const { emailPickKey } = await import("@/lib/lifecycle/approvals");

const admin = { tenantId: "ten_A", region: "eu", source: "idtoken", userId: "usr_admin", role: "admin" };
const EMAIL = { journeyId: "lj_1", poolId: "p_first", itemId: "i_week_one" };
const SWITCHES = ["LIFECYCLE_ENABLED", "LIFECYCLE_AI_DRAFTS_ENABLED", "PICKS_KEPT_ENABLED", "LIFECYCLE_PICKS_LEARNING_ENABLED"];
const press = (body: unknown, headers: Record<string, string> = {}) =>
  DELETE(new Request("http://localhost/api/admin/approvals/turned-down", { method: "DELETE", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  session.getAdminContext.mockResolvedValue(admin);
  for (const sw of SWITCHES) vi.stubEnv(sw, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("DELETE /api/admin/approvals/turned-down", () => {
  it("keeps that an admin said not now, for that email and this brand, and counts Review again", async () => {
    const res = await press(EMAIL);
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    expect(keep.sayNo).toHaveBeenCalledWith(admin, "lifecycle_lines", emailPickKey(EMAIL), {});
    expect(review.forgetReviewCount).toHaveBeenCalledWith("ten_A");
  });

  it("is an admin's to press, from this site, with every switch on", async () => {
    session.getAdminContext.mockResolvedValueOnce(null);
    expect((await press(EMAIL)).status).toBe(401);
    session.getAdminContext.mockResolvedValueOnce({ ...admin, role: "member" });
    expect((await press(EMAIL)).status).toBe(403);
    expect((await press(EMAIL, { origin: "https://evil.example" })).status).toBe(403);
    for (const sw of SWITCHES) {
      vi.stubEnv(sw, "");
      expect((await press(EMAIL)).status, sw).toBe(404);
      vi.stubEnv(sw, "true");
    }
    expect(keep.sayNo).not.toHaveBeenCalled();
  });

  it("refuses an email with a part missing, or a brand in the body", async () => {
    for (const body of [{ ...EMAIL, itemId: "" }, { journeyId: "lj_1" }, { ...EMAIL, tenantId: "ten_B" }, null]) expect((await press(body)).status, JSON.stringify(body)).toBe(400);
    expect(keep.sayNo).not.toHaveBeenCalled();
  });

  it("says so when it couldn't be kept", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    keep.sayNo.mockRejectedValueOnce(new Error("down"));
    const res = await press(EMAIL);
    expect([res.status, await res.json()]).toEqual([503, { error: "not_saved" }]);
    expect(review.forgetReviewCount).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
