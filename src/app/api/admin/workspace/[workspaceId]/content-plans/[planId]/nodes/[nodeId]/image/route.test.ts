import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A picture in an email's layout: the block's own style, else the brand's newsletter style, and what
// is kept of a person's pick (PICKS_KEPT_ENABLED, Work task 54). Made up Hearth Bakery.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const tenantMod = vi.hoisted(() => ({
  forTenant: vi.fn(() => ({ workspaces: { getById: vi.fn(async () => ({ id: "ws_1", brandVoice: null, audience: null })) } })),
  getTenantById: vi.fn(),
}));
vi.mock("@/lib/tenant", () => tenantMod);
const content = vi.hoisted(() => ({ getContentPlan: vi.fn() }));
vi.mock("@/lib/tenant/workspaceContent", () => content);
const creative = vi.hoisted(() => ({ generateEmailBlockImage: vi.fn(async (_input: Record<string, unknown>) => ({ imageUrl: "https://x/i.png" }) as { imageUrl: string | null; reason?: string }) }));
vi.mock("@/lib/agents/creative", () => creative);
const picks = vi.hoisted(() => ({ keepPick: vi.fn(async (..._a: unknown[]) => true) }));
vi.mock("@/lib/loops/picks/keep", async (original) => ({ ...(await original<typeof import("@/lib/loops/picks/keep")>()), keepPick: picks.keepPick }));

const { POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const params = { params: Promise.resolve({ workspaceId: "ws_1", planId: "p1", nodeId: "n1" }) };
const make = (body: Record<string, unknown>) =>
  POST(new Request("http://localhost/api/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ brief: "A loaf on a table", ...body }) }), params);
const last = () => picks.keepPick.mock.calls.at(-1)!;
const pieceOf = (n: number) => (picks.keepPick.mock.calls[n]![3] as { piece: string }).piece;

beforeEach(() => {
  vi.clearAllMocks();
  session.getAdminContext.mockResolvedValue(admin);
  content.getContentPlan.mockResolvedValue({ graph: { nodes: [{ id: "n1", channel: "newsletter", subject: "Hello", body: "<p>Bread news.</p>" }] } });
  tenantMod.getTenantById.mockResolvedValue({ imageStyle: { defaultStyleId: "illustration", channels: { newsletter: "natural_photo" } } });
});
afterEach(() => vi.unstubAllEnvs());

describe("POST an email block's image", () => {
  it("makes it in the block's own style or the brand's newsletter style, and says which", async () => {
    expect(await (await make({ blockId: "image_1", styleId: "soft_3d" })).json()).toMatchObject({ imageUrl: "https://x/i.png", imageStyleId: "soft_3d", styleId: "soft_3d" });
    expect(await (await make({ blockId: "image_1", styleId: "brand" })).json()).toMatchObject({ imageStyleId: null, styleId: "natural_photo" });
    expect(creative.generateEmailBlockImage.mock.calls.at(-1)![0]).toMatchObject({ direction: { label: "Natural photo" } });
  });

  it("keeps a person's pick once there is a picture, each picture of an email as its own, and never one a template brought", async () => {
    await make({ blockId: "image_1", styleId: "soft_3d", stylePicked: true });
    expect(last()).toEqual([admin, "image_style_pick", "newsletter", { offered: "natural_photo", picked: "soft_3d", piece: expect.stringMatching(/^[0-9a-f]{12}$/) }, {}, { onlyReplaces: false }]);
    // The template's style, with the menu untouched: nobody's pick for this email.
    await make({ blockId: "image_2", styleId: "soft_3d" });
    expect(last()[5]).toEqual({ onlyReplaces: true });
    await make({ blockId: "image_1", styleId: "brand", stylePicked: true });
    expect(last()[5]).toEqual({ onlyReplaces: false });
    expect(pieceOf(1)).not.toBe(pieceOf(0));
    expect(pieceOf(2)).toBe(pieceOf(0));
    creative.generateEmailBlockImage.mockResolvedValueOnce({ imageUrl: null, reason: "store_failed" });
    expect((await make({ blockId: "image_1", styleId: "soft_3d", stylePicked: true })).status).toBe(502);
    expect(picks.keepPick).toHaveBeenCalledTimes(3);
  });
});
