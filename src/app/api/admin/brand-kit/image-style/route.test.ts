import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Brand › Image style: sign-in, then admin; a strict parse; writes only the style.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const control = vi.hoisted(() => ({
  setTenantImageStyle: vi.fn(async (_id: string, style: unknown) => ({ ...(style as object), updatedAt: "2026-10-19T00:00:00.000Z" })),
  clearTenantImageStyle: vi.fn(async () => undefined),
  clearTenantImageStyleSuggestion: vi.fn(async () => true),
}));
vi.mock("@/lib/tenant/control", () => control);
const tenants = vi.hoisted(() => ({ getTenantById: vi.fn() }));
vi.mock("@/lib/tenant", () => tenants);
const seed = vi.hoisted(() => ({ seedBrand: vi.fn() }));
vi.mock("@/lib/loops/seed", () => seed);
const record = vi.hoisted(() => ({ closeStyle: vi.fn(async () => true), memberOf: (ctx: { userId?: string }) => ({ type: "member", id: ctx.userId ?? null }) }));
vi.mock("@/lib/agentRecord/record", () => record);

const picks = vi.hoisted(() => ({ keepPick: vi.fn(async () => true) }));
vi.mock("@/lib/loops/picks/keep", async (original) => ({ ...(await original<typeof import("@/lib/loops/picks/keep")>()), keepPick: picks.keepPick }));
const offers = vi.hoisted(() => ({ keepUndone: vi.fn(async () => undefined) }));
vi.mock("@/lib/content/imageStyle/offers", async (original) => ({ ...(await original<typeof import("@/lib/content/imageStyle/offers")>()), keepUndone: offers.keepUndone }));

const { GET, PUT, DELETE } = await import("./route");
const suggestion = await import("./suggestion/route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const style = { defaultStyleId: "headline_card", channels: { linkedin: "natural_photo" } };
const req = (method: string, body?: unknown, url = "http://localhost/api/admin/brand-kit/image-style") =>
  new Request(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("/api/admin/brand-kit/image-style", () => {
  it("401s signed out; members can read but not save", async () => {
    session.getAdminContext.mockResolvedValueOnce(null);
    expect((await PUT(req("PUT", style))).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await PUT(req("PUT", style))).status).toBe(403);
    expect((await DELETE(req("DELETE"))).status).toBe(403);
    tenants.getTenantById.mockResolvedValue({ imageStyle: { defaultStyleId: "soft_3d" } });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ imageStyle: { defaultStyleId: "soft_3d" }, suggestion: null });
  });

  it("saves a strict style, stamped with who saved it, and clears the suggestion it applies", async () => {
    const res = await PUT(req("PUT", { ...style, fromSuggestion: "2026-10-19T10:00:00.000Z" }));
    expect(res.status).toBe(200);
    expect(control.setTenantImageStyle).toHaveBeenCalledWith(
      "ten_A",
      { defaultStyleId: "headline_card", channels: { linkedin: "natural_photo" }, accentHex: null, logoOnSocial: true, headlineOnSocial: true },
      undefined,
      { updatedBy: "usr_admin", clearSuggestionAt: "2026-10-19T10:00:00.000Z" },
    );
    expect(record.closeStyle).toHaveBeenCalledWith(
      admin,
      "image_style.suggest",
      "2026-10-19T10:00:00.000Z",
      expect.objectContaining({ to: "acted", by: { type: "member", id: "usr_admin" }, fingerprint: expect.stringMatching(/^[0-9a-f]{16}$/) }),
    );
  });

  it("refuses an unknown style or a stray field", async () => {
    expect((await PUT(req("PUT", { defaultStyleId: "nope" }))).status).toBe(400);
    expect((await PUT(req("PUT", { ...style, sneaky: true }))).status).toBe(400);
    expect(control.setTenantImageStyle).not.toHaveBeenCalled();
  });

  it("Reset removes the style", async () => {
    expect((await DELETE(req("DELETE"))).status).toBe(200);
    expect(control.clearTenantImageStyle).toHaveBeenCalledWith("ten_A");
    expect(seed.seedBrand).not.toHaveBeenCalled();
  });

  it("Reset with image style versions on seeds first, then clears the old copy of the looks too (decision 17)", async () => {
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "true");
    const hearth = { brandKit: { learnedImageStyle: "Warm natural light." } };
    tenants.getTenantById.mockResolvedValue(hearth);
    seed.seedBrand.mockResolvedValue({ ok: true, seeded: true, scopes: ["image_style.brand"], refused: [] });
    expect((await DELETE(req("DELETE"))).status).toBe(200);
    expect(seed.seedBrand).toHaveBeenCalledWith(admin, hearth);
    expect(control.clearTenantImageStyle).toHaveBeenCalledWith("ten_A", undefined, { learnedBrandLook: true });
    expect(seed.seedBrand.mock.invocationCallOrder[0]).toBeLessThan(control.clearTenantImageStyle.mock.invocationCallOrder[0]!);

    // A seed that can't be written resets nothing, so no look is lost.
    vi.clearAllMocks();
    seed.seedBrand.mockResolvedValue({ ok: false, error: "write_failed" });
    const res = await DELETE(req("DELETE"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "seed_failed", message: "Couldn't keep what YouGrow learned before resetting, so nothing changed. Try again." });
    expect(control.clearTenantImageStyle).not.toHaveBeenCalled();
  });

  it("Save and Reset say what the brand had before, so a style used from an offer and undone isn't offered again (Work task 54)", async () => {
    const had = { defaultStyleId: "illustration", channels: { linkedin: "soft_3d" } };
    tenants.getTenantById.mockResolvedValue({ imageStyle: had });
    await PUT(req("PUT", style));
    await DELETE(req("DELETE"));
    expect(offers.keepUndone).not.toHaveBeenCalled();
    for (const sw of ["PICKS_KEPT_ENABLED", "IMAGE_PICKS_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
    await PUT(req("PUT", style));
    expect(offers.keepUndone).toHaveBeenLastCalledWith(admin, had, expect.objectContaining(style));
    await DELETE(req("DELETE"));
    expect(offers.keepUndone).toHaveBeenLastCalledWith(admin, had, null);
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "true");
    seed.seedBrand.mockResolvedValue({ ok: true, seeded: true, scopes: [], refused: [] });
    await DELETE(req("DELETE"));
    expect(offers.keepUndone).toHaveBeenCalledTimes(3);
    // A brand with no style yet had today's presets.
    tenants.getTenantById.mockResolvedValue({});
    await PUT(req("PUT", style));
    expect(offers.keepUndone).toHaveBeenLastCalledWith(admin, null, expect.objectContaining(style));
    // A read that fails, or a save that isn't one, says nothing, and the save itself goes through.
    offers.keepUndone.mockClear();
    tenants.getTenantById.mockRejectedValueOnce(new Error("down"));
    expect((await PUT(req("PUT", style))).status).toBe(200);
    expect((await PUT(req("PUT", { defaultStyleId: "nope" }))).status).toBe(400);
    expect(offers.keepUndone).not.toHaveBeenCalled();
  });

  it("Dismiss clears the suggestion the admin saw", async () => {
    const res = await suggestion.DELETE(req("DELETE", { suggestedAt: "2026-10-19T10:00:00.000Z" }));
    expect(await res.json()).toEqual({ ok: true, cleared: true });
    expect(control.clearTenantImageStyleSuggestion).toHaveBeenCalledWith("ten_A", "2026-10-19T10:00:00.000Z");
    expect(record.closeStyle).toHaveBeenCalledWith(admin, "image_style.suggest", "2026-10-19T10:00:00.000Z", { to: "declined", reason: "dismissed", by: { type: "member", id: "usr_admin" } });
    expect((await suggestion.DELETE(req("DELETE", {}))).status).toBe(400);
  });

  it("keeps the styles Vizzy suggested when they are saved from or dismissed, and never an older or newer suggestion's", async () => {
    const at = "2026-10-19T10:00:00.000Z";
    const pending = { defaultStyleId: "soft_3d", channels: { x: "headline_card" }, reason: "Warmer", suggestedBy: "agent", suggestedAt: at };
    tenants.getTenantById.mockResolvedValue({ imageStyleSuggestion: pending });
    await PUT(req("PUT", { ...style, fromSuggestion: at }));
    await suggestion.DELETE(req("DELETE", { suggestedAt: at }));
    expect(picks.keepPick).not.toHaveBeenCalled();
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    const offered = { default: "soft_3d", channels: { x: "headline_card" } };
    // Saved from the Review with other styles than the ones suggested, then with those.
    await PUT(req("PUT", { ...style, fromSuggestion: at }));
    expect(picks.keepPick).toHaveBeenLastCalledWith(admin, "image_style_suggestion", "brand", { offered, picked: "changed" }, {});
    await PUT(req("PUT", { ...style, defaultStyleId: "soft_3d", channels: { x: "headline_card" }, fromSuggestion: at }));
    expect(picks.keepPick).toHaveBeenLastCalledWith(admin, "image_style_suggestion", "brand", { offered, picked: "taken" }, {});
    await suggestion.DELETE(req("DELETE", { suggestedAt: at }));
    expect(picks.keepPick).toHaveBeenLastCalledWith(admin, "image_style_suggestion", "brand", { offered, picked: "dismissed" }, {});
    expect(picks.keepPick).toHaveBeenCalledTimes(3);
    // One the brand already has there isn't one the admin said no to: only the style for X is, then neither.
    tenants.getTenantById.mockResolvedValue({ imageStyleSuggestion: pending, imageStyle: { defaultStyleId: "soft_3d", channels: {} } });
    await suggestion.DELETE(req("DELETE", { suggestedAt: at }));
    expect(picks.keepPick).toHaveBeenLastCalledWith(admin, "image_style_suggestion", "brand", { offered: { default: null, channels: { x: "headline_card" } }, picked: "dismissed" }, {});
    picks.keepPick.mockClear();
    tenants.getTenantById.mockResolvedValue({ imageStyleSuggestion: pending, imageStyle: { defaultStyleId: "soft_3d", channels: { x: "headline_card" } } });
    await suggestion.DELETE(req("DELETE", { suggestedAt: at }));
    expect(picks.keepPick).not.toHaveBeenCalled();
    tenants.getTenantById.mockResolvedValue({ imageStyleSuggestion: pending });
    // A save of the admin's own style, a suggestion replaced meanwhile, and one already gone.
    await PUT(req("PUT", style));
    await PUT(req("PUT", { ...style, fromSuggestion: "2026-10-18T10:00:00.000Z" }));
    control.clearTenantImageStyleSuggestion.mockResolvedValueOnce(false);
    await suggestion.DELETE(req("DELETE", { suggestedAt: at }));
    expect(picks.keepPick).not.toHaveBeenCalled();
  });
});
