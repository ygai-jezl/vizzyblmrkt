import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrandAsset } from "@/lib/types/brandAsset";

const rows = vi.hoisted(() => ({ getBrandAsset: vi.fn() }));
vi.mock("@/lib/admin/brandAssets", () => rows);
const store = vi.hoisted(() => ({ readBrandAsset: vi.fn() }));
vi.mock("@/lib/tenant/brandAssetStore", async (original) => ({ ...(await original<object>()), ...store }));
const { brandPictures } = await import("./pictures");

const ctx = { tenantId: "ten_A", region: "us" as const, source: "idtoken" as const };
const row = (more: Partial<BrandAsset>): BrandAsset => ({ id: "p", tenantId: "ten_A", category: "screenshot", filename: "f.png", mimeType: "image/png", title: "People", byteSize: 1, createdAt: "t", ...more });
const drawn = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#33aa77" } });

beforeEach(async () => {
  rows.getBrandAsset.mockResolvedValue(row({}));
  store.readBrandAsset.mockResolvedValue({ bytes: await drawn(2880, 1800).png().toBuffer(), contentType: "image/png" });
});
afterEach(() => vi.clearAllMocks());

describe("a brand's pictures, opened for its slides", () => {
  it("come with their size, how sharp their screen was and what's been said about them", async () => {
    rows.getBrandAsset.mockResolvedValue(row({ private: true, shows: "Five new sign-ups", madeUp: true }));
    expect(await brandPictures(ctx)("p")).toMatchObject({ width: 2880, height: 1800, density: 2, shows: "Five new sign-ups", madeUp: true });
    expect(rows.getBrandAsset).toHaveBeenCalledWith(ctx, "p");
    expect(store.readBrandAsset).toHaveBeenCalledWith("ten_A", "private-screenshot", "f.png");
  });

  it("can be older screenshots and graphics, with nothing said about them", async () => {
    for (const category of ["screenshot", "graphic"] as const) {
      rows.getBrandAsset.mockResolvedValue(row({ category, shows: "", madeUp: false }));
      expect(Object.keys((await brandPictures(ctx)("p"))!).sort()).toEqual(["density", "height", "image", "width"]);
      expect(store.readBrandAsset).toHaveBeenLastCalledWith("ten_A", category, "f.png");
    }
  });

  it("have the size they are seen at, when the file is on its side", async () => {
    store.readBrandAsset.mockResolvedValue({ bytes: await drawn(60, 20).withMetadata({ orientation: 6 }).jpeg().toBuffer() });
    expect(await brandPictures(ctx)("p")).toMatchObject({ width: 20, height: 60 });
  });

  it("are null when they're gone, can't be opened, or belong to something else", async () => {
    store.readBrandAsset.mockResolvedValueOnce(null);
    expect(await brandPictures(ctx)("p")).toBeNull();
    store.readBrandAsset.mockResolvedValueOnce({ bytes: Buffer.from("not a picture") });
    expect(await brandPictures(ctx)("p")).toBeNull();
    store.readBrandAsset.mockClear();
    rows.getBrandAsset.mockResolvedValueOnce(null);
    expect(await brandPictures(ctx)("p")).toBeNull();
    for (const category of ["header", "page"] as const) {
      rows.getBrandAsset.mockResolvedValueOnce(row({ category }));
      expect(await brandPictures(ctx)("p")).toBeNull();
    }
    expect(store.readBrandAsset).not.toHaveBeenCalled();
  });
});
