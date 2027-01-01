import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoopStamp } from "@/lib/types/loopStamp";

// The social post image: the post's own pick, then the brand's channel style, then its default,
// saved with the post.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const tenantMod = vi.hoisted(() => ({
  forTenant: vi.fn(() => ({ workspaces: { getById: vi.fn(async () => ({ id: "ws_1", brandVoice: null, audience: null })) } })),
  getTenantById: vi.fn(),
}));
vi.mock("@/lib/tenant", () => tenantMod);
const content = vi.hoisted(() => ({
  getContentPlan: vi.fn(),
  updateContentPlanNode: vi.fn(async (_c: unknown, _w: string, _p: string, _n: string, patch: Record<string, unknown>) => ({ ...patch })),
}));
vi.mock("@/lib/tenant/workspaceContent", () => content);
const creative = vi.hoisted(() => ({
  generateSocialPostImage: vi.fn(async (_input: Record<string, unknown>) => ({ imageAssetRef: "img.png", imagePrompt: "p", source: "agent3" })),
}));
vi.mock("@/lib/agents/creative", () => creative);
const brandAssets = vi.hoisted(() => ({ listBrandAssets: vi.fn(async (): Promise<object[]> => []) }));
vi.mock("@/lib/admin/brandAssets", () => brandAssets);
const carousels = vi.hoisted(() => ({ mayMakeCarousels: vi.fn(async () => false) }));
vi.mock("@/lib/carousel/access", () => carousels);
const render = vi.hoisted(() => ({
  renderStyleImage: vi.fn(async (_r: Record<string, unknown>) => ({ png: Buffer.from("png"), width: 1080, height: 1080 }) as { png: Buffer; width: number; height: number } | null),
  templateFor: (id: string) => (["product_noir", "headline_card", "data_story", "type_poster", "split_card", "line_art"].includes(id) ? id : null),
  formatTemplate: (f?: string) => (f === "portrait" || f === "partner" || f === "report_cover" ? f : null),
}));
const numbers = vi.hoisted(() => ({
  chartFromCopy: vi.fn(async (_c: { text: string }) => null as unknown),
  figureFromCopy: vi.fn((_c: { text: string }) => null as unknown),
}));
vi.mock("@/lib/content/imageStyle/chartFromCopy", () => numbers);
const scene = vi.hoisted(() => ({ paintFormatScene: vi.fn(async (_r: Record<string, unknown>) => ({ bytes: Buffer.from("scene"), mimeType: "image/png" }) as unknown) }));
vi.mock("@/lib/content/imageStyle/formatScene", () => scene);
vi.mock("@/lib/content/imageStyle/render/styleImage", () => render);
const store = vi.hoisted(() => ({ storeWorkspaceImage: vi.fn(async () => ({ ok: true, filename: "drawn.png" })) }));
vi.mock("@/lib/workspace/assetStore", () => store);
const kit = vi.hoisted(() => ({
  recordImageAsset: vi.fn(async (_s: unknown, _row: Record<string, unknown>) => ({})),
  newImageAssetId: vi.fn(() => crypto.randomUUID()),
}));
vi.mock("@/lib/admin/brandKit", () => kit);
// The learning loops' reader, remakes and counts, watched; each does what it does unless a test says.
vi.mock("@/lib/loops/read", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/loops/read")>();
  return { ...real, learnedFor: vi.fn(real.learnedFor) };
});
vi.mock("@/lib/loops/remake", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/loops/remake")>();
  return { ...real, readRemake: vi.fn(real.readRemake), recordRemake: vi.fn(async () => true), remakeUsage: vi.fn(real.remakeUsage) };
});
vi.mock("@/lib/loops/count", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/loops/count")>();
  return { ...real, countMade: vi.fn(async () => undefined) };
});
const picks = vi.hoisted(() => ({ keepPick: vi.fn(async (..._a: unknown[]) => true) }));
vi.mock("@/lib/loops/picks/keep", async (original) => ({ ...(await original<typeof import("@/lib/loops/picks/keep")>()), keepPick: picks.keepPick }));
const loopsRead = await import("@/lib/loops/read");
const loopsRemake = await import("@/lib/loops/remake");
const loopsCount = await import("@/lib/loops/count");

const { POST } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const plan = { graph: { nodes: [{ id: "n1", channel: "linkedin", body: "<p>We cut onboarding to five minutes. Here's how. #growth</p>" }] } };
const params = { params: Promise.resolve({ workspaceId: "ws_1", planId: "p1", nodeId: "n1" }) };
const req = (body: unknown) =>
  new Request("http://localhost/api/x", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const lastCall = () => creative.generateSocialPostImage.mock.calls.at(-1)![0];
const lastPatch = () => content.updateContentPlanNode.mock.calls.at(-1)![4] as Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("CREATE_SOCIAL_IMAGE_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(admin);
  content.getContentPlan.mockResolvedValue(plan);
  tenantMod.getTenantById.mockResolvedValue({
    imageStyle: { defaultStyleId: "illustration", channels: { linkedin: "natural_photo" } },
  });
});
afterEach(() => vi.unstubAllEnvs());

describe("POST post-image", () => {
  it("the brand's channel style, saved as the brand's (null)", async () => {
    const res = await POST(req({ brief: "A desk", aspect: "1:1", styleId: "brand" }), params);
    expect(lastCall()).toMatchObject({ style: "natural_photo", direction: { label: "Natural photo" } });
    expect((lastCall().direction as { keywords: string }).keywords).toContain("daylight");
    expect(lastPatch()).toMatchObject({ imageStyleId: null });
    expect(await res.json()).toMatchObject({ imageStyleId: null, styleId: "natural_photo" });
  });

  it("this post's own pick wins and is saved with the post", async () => {
    await POST(req({ brief: "A desk", aspect: "1:1", styleId: "soft_3d" }), params);
    expect(lastCall()).toMatchObject({ style: "soft_3d", direction: { label: "Soft 3D" } });
    expect(lastPatch()).toMatchObject({ imageStyleId: "soft_3d" });
  });

  it("keeps the style it was made in beside the brand's, once the image is on the post", async () => {
    await POST(req({ brief: "A desk", aspect: "1:1", styleId: "soft_3d", stylePicked: true }), params);
    expect(lastCall()).toMatchObject({ styleChosen: { by: "person", offered: "natural_photo" } });
    expect(picks.keepPick).toHaveBeenLastCalledWith(admin, "image_style_pick", "linkedin", { offered: "natural_photo", picked: "soft_3d", piece: expect.stringMatching(/^[0-9a-f]{12}$/) }, {}, { onlyReplaces: false });
    // A drawn style too, on its library row and in what is kept.
    await POST(req({ aspect: "1:1", styleId: "headline_card", stylePicked: true }), params);
    expect(kit.recordImageAsset.mock.calls.at(-1)![1]).toMatchObject({ styleChosen: { by: "person", offered: "natural_photo" } });
    expect(picks.keepPick).toHaveBeenLastCalledWith(admin, "image_style_pick", "linkedin", expect.objectContaining({ picked: "headline_card" }), {}, { onlyReplaces: false });
    // No image, no choice.
    creative.generateSocialPostImage.mockResolvedValueOnce({ imageAssetRef: null } as never);
    await POST(req({ brief: "A desk", aspect: "1:1", styleId: "soft_3d", stylePicked: true }), params);
    expect(picks.keepPick).toHaveBeenCalledTimes(2);
    // The style the menu opened on, the brand's or the post's own, only takes the place of a pick.
    for (const [styleId, picked] of [["brand", "natural_photo"], ["soft_3d", "soft_3d"]] as const) {
      await POST(req({ brief: "A desk", aspect: "1:1", styleId }), params);
      expect(picks.keepPick).toHaveBeenLastCalledWith(admin, "image_style_pick", "linkedin", expect.objectContaining({ picked }), {}, { onlyReplaces: true });
    }
  });

  it("an old preset picked for one post is still that old look", async () => {
    await POST(req({ brief: "A desk", aspect: "1:1", styleId: "popart" }), params);
    expect(lastCall()).toMatchObject({ style: "popart", direction: null });
    expect(lastPatch()).toMatchObject({ imageStyleId: "popart" });
  });

  it("before a brand picks, today's default preset", async () => {
    tenantMod.getTenantById.mockResolvedValue({});
    await POST(req({ brief: "A desk", aspect: "1:1", styleId: "brand" }), params);
    expect(lastCall()).toMatchObject({ style: "cinematic", direction: null });
  });

  it("learning per style: the style's own learned look, and references from that style only", async () => {
    tenantMod.getTenantById.mockResolvedValue({
      brandKit: { learnedImageStyle: "Global look." },
      imageStyle: {
        defaultStyleId: "soft_3d",
        learned: { soft_3d: { directive: "Pastel ground, one object.", sampleCount: 3, updatedAt: "t" } },
      },
    });
    await POST(req({ brief: "A desk", aspect: "1:1", styleId: "brand" }), params);
    expect(lastCall()).toMatchObject({ style: "soft_3d", learningStyleId: "soft_3d" });
    expect(lastCall().brandContext).toContain("Pastel ground, one object.");
    expect(lastCall().brandContext).not.toContain("Global look.");
  });

  it("a style built from product screens asks for them first, unless made without one", async () => {
    const res = await POST(req({ brief: "A desk", aspect: "1:1", styleId: "product_noir" }), params);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "needs_screenshots" });
    expect(creative.generateSocialPostImage).not.toHaveBeenCalled();

    const without = await POST(req({ brief: "A desk", aspect: "1:1", styleId: "product_noir", withoutScreenshot: true }), params);
    expect(without.status).toBe(200);
    brandAssets.listBrandAssets.mockResolvedValueOnce([{ id: "a" }, { id: "b" }]);
    expect((await POST(req({ brief: "A desk", aspect: "1:1", styleId: "product_noir" }), params)).status).toBe(200);
    // A model style never asks.
    expect((await POST(req({ brief: "A desk", aspect: "1:1", styleId: "soft_3d" }), params)).status).toBe(200);
  });

  it("asks again when every screenshot is private, and says how one can be used", async () => {
    const make = async () => {
      const res = await POST(req({ brief: "A desk", aspect: "1:1", styleId: "product_noir" }), params);
      return [res.status, ((await res.json()) as { message?: string }).message] as const;
    };
    brandAssets.listBrandAssets.mockResolvedValue([{ id: "a", private: true }, { id: "b", private: true, inImages: false }]);
    // Nobody in this brand can tick anything, so it isn't told to.
    expect(await make()).toEqual([409, "Product noir is built from screens of your product. Add one or two screenshots, or make it without one."]);
    carousels.mayMakeCarousels.mockResolvedValueOnce(true);
    expect(await make()).toEqual([409, expect.stringContaining('tick "Images such as Product noir may show it" on one')]);
    brandAssets.listBrandAssets.mockResolvedValue([{ id: "a", private: true }, { id: "b", private: true, inImages: true }]);
    expect((await make())[0]).toBe(200);
    // When they can't be read, it isn't held up.
    brandAssets.listBrandAssets.mockRejectedValue(new Error("index building"));
    expect((await make())[0]).toBe(200);
    brandAssets.listBrandAssets.mockResolvedValue([]);
  });

  it("refuses a style id that's too long", async () => {
    const res = await POST(req({ brief: "A desk", aspect: "1:1", styleId: "x".repeat(41) }), params);
    expect(res.status).toBe(400);
  });

  describe("template styles are drawn, not painted", () => {
    const lastRender = () => render.renderStyleImage.mock.calls.at(-1)![0];

    it("draws the post's first line in the brand's Headline card, with no brief needed", async () => {
      tenantMod.getTenantById.mockResolvedValueOnce({ imageStyle: { defaultStyleId: "headline_card" } });
      const res = await POST(req({ aspect: "4:5", styleId: "brand" }), params);
      expect(res.status).toBe(200);
      expect(lastRender()).toMatchObject({ template: "headline_card", size: "portrait", headline: "We cut onboarding to five minutes.", showLogo: true });
      expect(creative.generateSocialPostImage).not.toHaveBeenCalled();
      expect(lastPatch()).toMatchObject({ imageAssetRef: "drawn.png", imagePrompt: null, imageStyleId: null, imageHeadline: null });
      expect(kit.recordImageAsset.mock.calls[0]![1]).toMatchObject({ kind: "social", style: "headline_card" });
    });

    it("the person's own words are used and kept with the post", async () => {
      await POST(req({ aspect: "1:1", styleId: "product_noir", headline: "Five *minutes* to value", withoutScreenshot: true }), params);
      expect(lastRender()).toMatchObject({ template: "product_noir", size: "square", headline: "Five *minutes* to value" });
      expect(lastPatch()).toMatchObject({ imageStyleId: "product_noir", imageHeadline: "Five *minutes* to value" });
    });

    it("a failed render still makes an image, painted in the style's twin", async () => {
      render.renderStyleImage.mockResolvedValueOnce(null);
      const res = await POST(req({ brief: "A desk", aspect: "1:1", styleId: "headline_card" }), params);
      expect(res.status).toBe(200);
      expect(lastCall()).toMatchObject({ style: "illustration" });
    });

    it("without a brief, a painted style asks for one", async () => {
      const res = await POST(req({ aspect: "1:1", styleId: "soft_3d" }), params);
      expect(res.status).toBe(400);
      expect(creative.generateSocialPostImage).not.toHaveBeenCalled();
    });
  });

  describe("type over painted art", () => {

    it("lays the headline and logo over the art when the brand asked for them", async () => {
      await POST(req({ brief: "A desk", aspect: "1.91:1", styleId: "soft_3d" }), params);
      const finish = lastCall().finish as (img: { bytes: Buffer; mimeType: string }) => Promise<{ bytes: Buffer; mimeType: string }>;
      const out = await finish({ bytes: Buffer.from("art"), mimeType: "image/jpeg" });
      expect(render.renderStyleImage.mock.calls[0]![0]).toMatchObject({
        template: "art_overlay",
        size: "landscape",
        headline: "We cut onboarding to five minutes.",
        art: Buffer.from("art"),
        showHeadline: true,
        showLogo: true,
      });
      expect(out.mimeType).toBe("image/png");
    });

    it("not while all the brand has is a style for the channel, used from an offer (Work task 54)", async () => {
      tenantMod.getTenantById.mockResolvedValueOnce({ imageStyle: { defaultStyleId: null, channels: { linkedin: "soft_3d" }, bareArt: true } });
      await POST(req({ brief: "A desk", aspect: "1:1", styleId: "brand" }), params);
      expect(lastCall()).not.toHaveProperty("finish");
    });

    it("not when both are switched off, nor before the brand saved a style", async () => {
      tenantMod.getTenantById.mockResolvedValueOnce({ imageStyle: { defaultStyleId: "soft_3d", headlineOnSocial: false, logoOnSocial: false } });
      await POST(req({ brief: "A desk", aspect: "1:1", styleId: "brand" }), params);
      expect(lastCall()).not.toHaveProperty("finish");
      tenantMod.getTenantById.mockResolvedValueOnce({});
      await POST(req({ brief: "A desk", aspect: "1:1", styleId: "soft_3d" }), params);
      expect(lastCall()).not.toHaveProperty("finish");
    });
  });

  describe("v2 drawn styles", () => {
    const lastRender = () => render.renderStyleImage.mock.calls.at(-1)![0];
    const CHART = { kind: "line", unit: "%", points: [{ label: "a", value: 1 }, { label: "b", value: 2 }] };

    it("Data story charts the post's checked numbers, and keeps them with the post", async () => {
      numbers.chartFromCopy.mockResolvedValueOnce(CHART);
      const res = await POST(req({ aspect: "1:1", styleId: "data_story" }), params);
      expect(res.status).toBe(200);
      expect(numbers.chartFromCopy.mock.calls[0]![0].text).toContain("five minutes");
      expect(lastRender()).toMatchObject({ template: "data_story", chart: CHART });
      expect(lastPatch()).toMatchObject({ imageChart: CHART, imageStyleId: "data_story" });
      expect(await res.json()).toMatchObject({ chart: CHART, styleId: "data_story" });
    });

    it("too few numbers asks the person; their own numbers are drawn as given", async () => {
      const asked = await POST(req({ aspect: "1:1", styleId: "data_story" }), params);
      expect(asked.status).toBe(409);
      expect(await asked.json()).toMatchObject({ error: "needs_numbers" });
      expect(render.renderStyleImage).not.toHaveBeenCalled();
      const own = { ...CHART, points: [{ label: "Q1", value: 3 }, { label: "Q2", value: 9 }] };
      await POST(req({ aspect: "1:1", styleId: "data_story", chart: own }), params);
      expect(numbers.chartFromCopy).toHaveBeenCalledTimes(1);
      expect(lastRender()).toMatchObject({ chart: own });
    });

    it("Type poster takes the person's number, else the post's; Line art draws anew each attempt", async () => {
      numbers.figureFromCopy.mockReturnValueOnce({ value: "5", unit: "minutes" });
      await POST(req({ aspect: "4:5", styleId: "type_poster" }), params);
      expect(lastRender()).toMatchObject({ template: "type_poster", figure: { value: "5", unit: "minutes" } });
      await POST(req({ aspect: "4:5", styleId: "type_poster", figure: { value: "120", unit: "teams" } }), params);
      expect(lastRender()).toMatchObject({ figure: { value: "120", unit: "teams" } });
      expect(lastPatch()).toMatchObject({ imageFormatInputs: { figure: { value: "120", unit: "teams" } } });

      await POST(req({ aspect: "1:1", styleId: "line_art" }), params);
      const first = lastRender().seed;
      await POST(req({ aspect: "1:1", styleId: "line_art", attempt: 1 }), params);
      expect(lastRender()).toMatchObject({ template: "line_art" });
      expect(lastRender().seed).not.toBe(first);
    });

    it("Split card paints its photo first, then draws the card around it; without art, the panel alone", async () => {
      await POST(req({ aspect: "1.91:1", styleId: "split_card" }), params);
      expect(lastCall()).toMatchObject({ style: "split_card", brief: "We cut onboarding to five minutes." });
      const finish = lastCall().finish as (img: { bytes: Buffer; mimeType: string }) => Promise<{ mimeType: string }>;
      await finish({ bytes: Buffer.from("photo"), mimeType: "image/png" });
      expect(lastRender()).toMatchObject({ template: "split_card", art: Buffer.from("photo"), size: "landscape" });

      creative.generateSocialPostImage.mockResolvedValueOnce({ imageAssetRef: null, imagePrompt: null, source: "unavailable", reason: "image_model_unavailable" } as never);
      const res = await POST(req({ aspect: "1:1", styleId: "split_card" }), params);
      expect(res.status).toBe(200);
      expect(lastRender()).toMatchObject({ template: "split_card" });
      expect(lastRender()).not.toHaveProperty("art");
    });
  });

  describe("formats", () => {
    const lastRender = () => render.renderStyleImage.mock.calls.at(-1)![0];

    it("a portrait card paints a scene for the quote and draws the card in the post's style", async () => {
      const inputs = { quote: "Ship small, ship often.", name: "Sam", role: "Founder" };
      const res = await POST(req({ aspect: "1:1", styleId: "soft_3d", format: "portrait", formatInputs: inputs }), params);
      expect(res.status).toBe(200);
      expect(scene.paintFormatScene.mock.calls[0]![0]).toMatchObject({ format: "portrait", inputs, direction: { label: "Soft 3D" }, aspectRatio: "1:1" });
      expect(lastRender()).toMatchObject({ template: "portrait", skin: "soft_3d", formatInputs: inputs, art: Buffer.from("scene") });
      expect(lastPatch()).toMatchObject({ imageFormat: "portrait", imageFormatInputs: inputs, imageStyleId: "soft_3d" });
      expect(creative.generateSocialPostImage).not.toHaveBeenCalled();
    });

    it("needs a quote or a partner's name; a report cover in a drawn style paints nothing", async () => {
      expect((await POST(req({ aspect: "1:1", format: "portrait", formatInputs: {} }), params)).status).toBe(400);
      expect((await POST(req({ aspect: "1:1", format: "partner", formatInputs: { line: "x" } }), params)).status).toBe(400);
      await POST(req({ aspect: "4:5", styleId: "headline_card", format: "report_cover", formatInputs: { title: "T" } }), params);
      expect(scene.paintFormatScene).not.toHaveBeenCalled();
      expect(lastRender()).toMatchObject({ template: "report_cover", skin: "headline_card", size: "portrait" });
      expect(lastRender()).not.toHaveProperty("art");
    });

    it("a failed paint still draws the card", async () => {
      scene.paintFormatScene.mockResolvedValueOnce(null);
      await POST(req({ aspect: "1:1", format: "partner", formatInputs: { partner: "Example" } }), params);
      expect(lastRender()).toMatchObject({ template: "partner", formatInputs: { partner: "Example" } });
      expect(lastRender()).not.toHaveProperty("art");
    });
  });
});

describe("POST post-image with image style versions on (learning loops step 4)", () => {
  const held: LoopStamp = {
    made: "m1.image_style.natural_photo.2.h",
    kind: "post_image",
    scope: "image_style.natural_photo",
    v: 2,
    arm: "holdback",
    items: [],
    prompt: null,
    tokens: { rules: 0, examples: 0 },
    at: "2027-01-15T10:00:00.000Z",
  };
  beforeEach(() => {
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "true");
    content.getContentPlan.mockResolvedValue({ graph: { nodes: [{ ...plan.graph.nodes[0], imageAssetRef: "earlier.png" }] } });
  });

  it("reads the look for the image's style with the id minted first, makes it with the holdback, and counts it where saved", async () => {
    const remake = { kind: "post_image" as const, earlier: { id: "img-earlier" } as never, counts: true, purpose: "loop_learn" as const };
    vi.mocked(loopsRemake.readRemake).mockResolvedValueOnce(remake);
    vi.mocked(loopsRead.learnedFor).mockResolvedValueOnce({ block: { look: null, holdback: true }, stamp: held });
    creative.generateSocialPostImage.mockResolvedValueOnce({ imageAssetRef: "img.png", imagePrompt: "p", source: "agent3", made: held } as never);

    const res = await POST(req({ brief: "Loaves cooling", aspect: "1:1", styleId: "natural_photo" }), params);
    expect(res.status).toBe(200);
    expect(loopsRemake.readRemake).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "ten_A" }), "post_image", "earlier.png");
    expect(loopsRemake.remakeUsage).toHaveBeenCalledWith(expect.anything(), remake, expect.anything());
    const [, kind, opts] = vi.mocked(loopsRead.learnedFor).mock.calls.at(-1)!;
    expect(kind).toBe("post_image");
    expect(opts).toMatchObject({ scope: "image_style.natural_photo", useBrandStyle: true, promptId: "content.social_image_brief" });
    const call = lastCall() as { assetId: string; learning: unknown; brandContext: string };
    expect(opts!.outputId).toBe(call.assetId);
    expect(call.learning).toEqual({ made: held, lookUsed: false, holdback: true, fallbackDrawn: false, notLearning: false });
    expect(loopsCount.countMade).toHaveBeenCalledWith(expect.anything(), "post_image", held, { type: "image_asset" });
    expect(loopsRemake.recordRemake).toHaveBeenCalledWith(expect.anything(), remake, call.assetId);
  });

  it("a drawn style stamps its row arm none in its own scope, and counts it", async () => {
    tenantMod.getTenantById.mockResolvedValueOnce({ imageStyle: { defaultStyleId: "headline_card" } });
    const res = await POST(req({ aspect: "4:5", styleId: "brand" }), params);
    expect(res.status).toBe(200);
    const row = kit.recordImageAsset.mock.calls.at(-1)![1] as { id: string; made: Record<string, unknown> };
    expect(row.made).toMatchObject({ kind: "post_image", scope: "image_style.headline_card", v: 0, arm: "none" });
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(loopsCount.countMade).toHaveBeenCalledWith(expect.anything(), "post_image", row.made, { type: "image_asset" });
    expect(loopsRemake.recordRemake).toHaveBeenCalledWith(expect.anything(), expect.anything(), row.id);
  });

  it("with Use learned brand style unticked, the look stays out and the stamp says person_off", async () => {
    vi.mocked(loopsRead.learnedFor).mockImplementationOnce(async (_c, _k, o) => ({
      block: { look: null, holdback: false },
      stamp: { ...held, made: "m1.image_style.natural_photo.0.n", v: 0, arm: "none", sources: ["person_off"], useBrandStyle: o?.useBrandStyle } as never,
    }));
    await POST(req({ brief: "Loaves cooling", aspect: "1:1", styleId: "natural_photo", useBrandStyle: false }), params);
    expect(vi.mocked(loopsRead.learnedFor).mock.calls.at(-1)![2]).toMatchObject({ useBrandStyle: false, legacy: null });
    expect((lastCall() as { useBrandStyle: boolean }).useBrandStyle).toBe(false);
  });
});

describe("POST post-image with image style versions off (decision 22)", () => {
  it("reads no loops, counts nothing and meters post_image as before", async () => {
    await POST(req({ brief: "A desk", aspect: "1:1", styleId: "soft_3d" }), params);
    expect(loopsRemake.remakeUsage).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ purpose: "post_image", earlier: null }), expect.anything());
    expect((lastCall() as { learning: unknown }).learning).toMatchObject({ made: { unstamped: "image_versions_off" } });
    expect(loopsCount.countMade).toHaveBeenCalledWith(expect.anything(), "post_image", { unstamped: "image_versions_off" }, { type: "image_asset" });
  });
});
