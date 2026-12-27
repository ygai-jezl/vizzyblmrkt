import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoopStamp } from "@/lib/types/loopStamp";
import type { EbookDoc } from "@/lib/types/contentPlan";

// The eBook cover as a report cover: drawn at 4:5, no image model.
const BOOK: EbookDoc = { title: "The state of AI search", subtitle: "What 120 teams told us", industryLens: "", tocConfirmed: true, chapters: [] } as unknown as EbookDoc;
const guard = vi.hoisted(() => ({ guardEbookRoute: vi.fn() }));
vi.mock("@/lib/content/create/ebookRoute", () => guard);
const tenants = vi.hoisted(() => ({ getTenantById: vi.fn(async () => ({ id: "ten_A", tenantName: "Acme", imageStyle: { defaultStyleId: "data_story" } })) }));
vi.mock("@/lib/tenant", () => tenants);
const store = vi.hoisted(() => ({ draft: null as EbookDoc | null }));
const content = vi.hoisted(() => ({
  mutateContentPlanEbookDraft: vi.fn(async (_c: unknown, _w: string, _p: string, fn: (d: EbookDoc) => EbookDoc) => (store.draft = fn(store.draft!))),
}));
vi.mock("@/lib/tenant/workspaceContent", () => content);
const creative = vi.hoisted(() => ({ generateEbookSlotImage: vi.fn(async () => ({ imageAssetRef: "painted.png", imagePrompt: "p" })) }));
vi.mock("@/lib/agents/creative", () => creative);
const render = vi.hoisted(() => ({ renderStyleImage: vi.fn(async (_r: Record<string, unknown>) => ({ png: Buffer.from("png"), width: 1080, height: 1350 }) as unknown) }));
vi.mock("@/lib/content/imageStyle/render/styleImage", () => render);
const assets = vi.hoisted(() => ({ storeWorkspaceImage: vi.fn(async () => ({ ok: true, filename: "cover.png" })), deleteWorkspaceAsset: vi.fn(async () => {}) }));
vi.mock("@/lib/workspace/assetStore", () => assets);
const kit = vi.hoisted(() => ({
  recordImageAsset: vi.fn(async () => ({ id: "a1" })),
  deleteImageAsset: vi.fn(async () => {}),
  newImageAssetId: vi.fn(() => "img-ebook-1"),
}));
vi.mock("@/lib/admin/brandKit", () => kit);
// The learning loops' reader, remakes and counts (step 4), watched; the image style tests below set what they read.
vi.mock("@/lib/loops/read", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/loops/read")>();
  return { ...real, learnedFor: vi.fn(real.learnedFor) };
});
vi.mock("@/lib/loops/remake", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/loops/remake")>();
  return { ...real, readRemake: vi.fn(real.readRemake), recordRemake: vi.fn(async () => true) };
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
const params = { params: Promise.resolve({ workspaceId: "ws1", planId: "p1" }) };
const req = (body: unknown) => new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  store.draft = { ...BOOK };
  guard.guardEbookRoute.mockResolvedValue({ ok: { ctx: { tenantId: "ten_A", region: "us", source: "idtoken" }, ws: { id: "ws1" }, plan: { ebookDraft: store.draft } } });
});
afterEach(() => vi.unstubAllEnvs());

describe("POST eBook cover as a report cover", () => {
  it("draws it from the eBook's title in the brand's style, at 4:5, with no image model", async () => {
    const res = await POST(req({ target: { kind: "cover" }, aspect: "4:5", format: "report_cover", formatInputs: { figure: { value: "120", unit: "teams" } } }), params);
    expect(res.status).toBe(200);
    expect(render.renderStyleImage.mock.calls[0]![0]).toMatchObject({
      template: "report_cover",
      size: "portrait",
      skin: "data_story",
      formatInputs: { title: "The state of AI search", subtitle: "What 120 teams told us", figure: { value: "120", unit: "teams" } },
    });
    expect(creative.generateEbookSlotImage).not.toHaveBeenCalled();
    expect(store.draft!.coverImage).toMatchObject({ imageAssetRef: "cover.png", aspect: "4:5", format: "report_cover" });
  });
});

describe("POST eBook image with image style versions on (learning loops step 4)", () => {
  const CHAPTER = { id: "c1", title: "One", bodyHtml: "<p>Sourdough at dawn.</p>", images: [{ id: "s1", aspect: "1:1", imageAssetRef: "earlier.png" }] };
  const stamp: LoopStamp = {
    made: "m1.image_style.natural_photo.1.l",
    kind: "ebook_image",
    scope: "image_style.natural_photo",
    v: 1,
    arm: "learned",
    items: ["look1"],
    prompt: null,
    tokens: { rules: 20, examples: 0 },
    at: "2027-01-15T10:00:00.000Z",
  };
  const noRemake = { kind: "ebook_image" as const, earlier: null, counts: false, purpose: "ebook_image" as const };
  beforeEach(() => {
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "true");
    store.draft = { ...BOOK, chapters: [CHAPTER] } as unknown as EbookDoc;
    guard.guardEbookRoute.mockResolvedValue({ ok: { ctx: { tenantId: "ten_A", region: "us", source: "idtoken" }, ws: { id: "ws1" }, plan: { ebookDraft: store.draft } } });
    vi.mocked(loopsRemake.readRemake).mockResolvedValue(noRemake);
    vi.mocked(loopsRead.learnedFor).mockResolvedValue({ block: { look: "Warm daylight on flour.", holdback: false }, stamp });
  });

  it("a new slot image reads the look with the id minted first, and is counted and checked for a remake once saved", async () => {
    creative.generateEbookSlotImage.mockResolvedValueOnce({ imageAssetRef: "painted.png", imagePrompt: "p", made: stamp } as never);
    const res = await POST(req({ target: { kind: "slot", chapterId: "c1", slotId: "s1" }, aspect: "1:1", brief: "A loaf", styleId: "natural_photo" }), params);
    expect(res.status).toBe(200);
    expect(loopsRemake.readRemake).toHaveBeenCalledWith(expect.anything(), "ebook_image", "earlier.png");
    expect(vi.mocked(loopsRead.learnedFor).mock.calls.at(-1)![2]).toMatchObject({ scope: "image_style.natural_photo", outputId: "img-ebook-1" });
    expect((creative.generateEbookSlotImage.mock.calls.at(-1) as unknown as [Record<string, unknown>])[0]).toMatchObject({
      assetId: "img-ebook-1",
      learning: { made: stamp, lookUsed: true, holdback: false, notLearning: false },
    });
    expect(loopsCount.countMade).toHaveBeenCalledWith(expect.anything(), "ebook_image", stamp, { type: "image_asset" });
    expect(loopsRemake.recordRemake).toHaveBeenCalledWith(expect.anything(), noRemake, "img-ebook-1");
  });

  it("keeps the style a slot, a new image or the cover was picked in, by its place in the eBook, and none for an edit", async () => {
    const kept = () => picks.keepPick.mock.calls.map((c) => c[2] + ":" + JSON.stringify((c[3] as { offered: string; picked: string }) && [(c[3] as { offered: string }).offered, (c[3] as { picked: string }).picked]));
    const piece = (n: number) => (picks.keepPick.mock.calls[n]![3] as { piece: string }).piece;
    const make = (body: Record<string, unknown>) => POST(req({ aspect: "1:1", brief: "A loaf", styleId: "natural_photo", stylePicked: true, ...body }), params);
    const slot = { kind: "slot", chapterId: "c1", slotId: "s1" };
    await make({ target: slot });
    await make({ target: slot });
    expect((creative.generateEbookSlotImage.mock.calls.at(-1) as unknown as [Record<string, unknown>])[0]).toMatchObject({ styleChosen: { by: "person" } });
    for (const ref of ["another.png", "third.png"]) {
      creative.generateEbookSlotImage.mockResolvedValueOnce({ imageAssetRef: ref, imagePrompt: "p" });
      await make({ target: { kind: "new", chapterId: "c1" } });
    }
    await make({ target: { kind: "cover" } });
    expect(kept().every((k) => k.startsWith("ebook:") && k.endsWith('"natural_photo"]'))).toBe(true);
    expect(picks.keepPick).toHaveBeenCalledTimes(5);
    expect(picks.keepPick.mock.calls.every((c) => (c[5] as { onlyReplaces: boolean }).onlyReplaces === false)).toBe(true);
    expect(piece(0)).toBe(piece(1));
    // Two new images are two, and neither is the slot or the cover.
    expect(new Set([piece(0), piece(2), piece(3), piece(4)]).size).toBe(4);
    // The cover drawn as a report cover is the same cover, in the style picked for it.
    await make({ target: { kind: "cover" }, aspect: "4:5", format: "report_cover", styleId: "soft_3d" });
    expect(picks.keepPick).toHaveBeenCalledTimes(6);
    expect(piece(5)).toBe(piece(4));
    expect(picks.keepPick.mock.calls[5]![3]).toMatchObject({ offered: "data_story", picked: "soft_3d" });
    // A style the menu opened on only takes the place of a pick.
    await make({ target: slot, stylePicked: undefined });
    expect(picks.keepPick.mock.calls[6]![5]).toEqual({ onlyReplaces: true });
    // An edit keeps the image's look: nobody chose a style.
    await make({ target: slot, mode: "edit", instruction: "warmer light" });
    expect(picks.keepPick).toHaveBeenCalledTimes(7);
    expect((creative.generateEbookSlotImage.mock.calls.at(-1) as unknown as [Record<string, unknown>])[0]).not.toHaveProperty("styleChosen");
  });

  it("a report cover is kept in the style it is drawn in, never the painted one other eBook pictures take in its place", async () => {
    const cover = async (body: Record<string, unknown>, imageStyle: unknown) => {
      tenants.getTenantById.mockResolvedValueOnce({ id: "ten_A", tenantName: "Acme", ...(imageStyle ? { imageStyle } : {}) } as never);
      expect((await POST(req({ target: { kind: "cover" }, aspect: "4:5", format: "report_cover", ...body }), params)).status).toBe(200);
      return {
        skin: render.renderStyleImage.mock.calls.at(-1)![0].skin,
        row: (kit.recordImageAsset.mock.calls.at(-1) as unknown as [unknown, { styleChosen: unknown }])[1].styleChosen,
        pick: picks.keepPick.mock.calls.at(-1)?.[3],
      };
    };
    // The brand's own drawn style, and a person's pick over it: a change reads as a change.
    const brand = { defaultStyleId: "data_story", channels: { ebook: "headline_card" } };
    expect(await cover({}, brand)).toMatchObject({ skin: "headline_card", row: { by: "channel", offered: "headline_card" } });
    expect(await cover({ styleId: "illustration", stylePicked: true }, brand)).toMatchObject({
      skin: "illustration",
      row: { by: "person", offered: "headline_card" },
      pick: { offered: "headline_card", picked: "illustration" },
    });
    expect(await cover({ styleId: "type_poster", stylePicked: true }, brand)).toMatchObject({ skin: "type_poster", pick: { offered: "headline_card", picked: "type_poster" } });
    expect(await cover({}, { defaultStyleId: "data_story" })).toMatchObject({ skin: "data_story", row: { by: "default", offered: "data_story" } });
    // Before the brand picks, a cover is a Headline card.
    expect(await cover({}, null)).toMatchObject({ skin: "headline_card", row: { by: "fallback", offered: "headline_card" } });
  });

  it("an edit is never held back and never learns", async () => {
    await POST(req({ target: { kind: "slot", chapterId: "c1", slotId: "s1" }, aspect: "1:1", mode: "edit", instruction: "warmer light" }), params);
    expect(vi.mocked(loopsRead.learnedFor).mock.calls.at(-1)![2]).not.toHaveProperty("outputId");
    expect((creative.generateEbookSlotImage.mock.calls.at(-1) as unknown as [Record<string, unknown>])[0]).toMatchObject({ learning: { notLearning: true } });
  });

  it("the drawn report cover is stamped arm none in its style's scope, and counted", async () => {
    const res = await POST(req({ target: { kind: "cover" }, aspect: "4:5", format: "report_cover" }), params);
    expect(res.status).toBe(200);
    expect(kit.recordImageAsset).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: "img-ebook-1", made: expect.objectContaining({ kind: "ebook_image", scope: "image_style.data_story", v: 0, arm: "none" }) }),
    );
    expect(loopsCount.countMade).toHaveBeenCalledWith(expect.anything(), "ebook_image", expect.objectContaining({ arm: "none" }), { type: "image_asset" });
  });
});
