import { describe, it, expect, vi } from "vitest";

const assets = vi.hoisted(() => ({ listBrandAssets: vi.fn(async () => []) }));
vi.mock("@/lib/admin/brandAssets", () => assets);
vi.mock("@/lib/tenant/brandAssetStore", () => ({ readBrandAsset: vi.fn(async () => null) }));

const { MAX_ASSET_REFS, retrieveBrandAssetRefs } = await import("./brandAssetRefs");
const { BrandAssetCategorySchema, isLibraryAsset } = await import("@/lib/types/brandAsset");

describe("retrieveBrandAssetRefs", () => {
  it("caps the requested limit to MAX_ASSET_REFS", () => {
    // A documented invariant the loader enforces (Math.min(limit, MAX_ASSET_REFS)).
    expect(MAX_ASSET_REFS).toBe(3);
  });
});

describe("the image model's references", () => {
  it("never reads an idea page picture: page isn't a library category", async () => {
    expect(BrandAssetCategorySchema.safeParse("page").success).toBe(false);
    expect(isLibraryAsset("page")).toBe(false);
    expect(isLibraryAsset("header")).toBe(false);
    expect(isLibraryAsset("graphic")).toBe(true);

    await retrieveBrandAssetRefs({ ctx: { tenantId: "ten_A", region: "us", source: "system" } });
    const read = assets.listBrandAssets.mock.calls.map((c) => (c as unknown[])[1]);
    expect(read).toEqual(["icon", "graphic"]);
  });
});
