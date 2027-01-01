import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrandAsset } from "@/lib/types/brandAsset";

const rows = vi.hoisted(() => ({ getBrandAsset: vi.fn() }));
vi.mock("@/lib/admin/brandAssets", () => rows);
const store = vi.hoisted(() => ({ readBrandAsset: vi.fn() }));
vi.mock("@/lib/tenant/brandAssetStore", async (original) => ({ ...(await original<object>()), ...store }));
const { brandPictures, measuredPictures } = await import("./pictures");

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

  it("are described as Vizzy saw them when the brand hasn't said what they show", async () => {
    const screenMap = { version: 1, about: "The sign-ups page.", parts: [] };
    for (const [shows, says] of [["", "The sign-ups page."], ["Five new sign-ups", "Five new sign-ups"]] as const) {
      rows.getBrandAsset.mockResolvedValue(row({ shows, screenMap }));
      expect(await brandPictures(ctx)("p")).toMatchObject({ shows: says });
    }
  });

  it("are never read out in Vizzy's words when somebody's details are on them, unless those are made up", async () => {
    const screenMap = { version: 1, about: "Ada Example's page.", parts: [{ id: "p1", name: "a row with somebody's details", kind: "row" as const, words: "", people: true, area: { x: 0, y: 0, width: 9, height: 9 } }] };
    for (const [more, says] of [[{}, undefined], [{ madeUp: true }, "Ada Example's page."], [{ shows: "The team" }, "The team"]] as const) {
      rows.getBrandAsset.mockResolvedValue(row({ ...more, screenMap }));
      expect((await brandPictures(ctx)("p"))!.shows).toBe(says);
    }
  });

  it("can be older screenshots and graphics, with nothing said about them", async () => {
    for (const category of ["screenshot", "graphic"] as const) {
      rows.getBrandAsset.mockResolvedValue(row({ category, shows: "", madeUp: false }));
      expect(Object.keys((await brandPictures(ctx)("p"))!).sort()).toEqual(["density", "guessed", "height", "image", "width"]);
      expect(store.readBrandAsset).toHaveBeenLastCalledWith("ten_A", category, "f.png");
    }
  });

  it("say how sharp their screen was, or that it's a guess from their size", async () => {
    expect(await brandPictures(ctx)("p")).toMatchObject({ density: 2, guessed: true });
    // An ordinary large screen, which its size alone takes for a sharp one.
    rows.getBrandAsset.mockResolvedValue(row({ density: 1 }));
    for (const pictures of [brandPictures, measuredPictures]) {
      const { density, guessed } = (await pictures(ctx)("p"))!;
      expect([density, guessed]).toEqual([1, undefined]);
    }
    // A captured one goes by the screen the browser was on, which may not be the one it took.
    rows.getBrandAsset.mockResolvedValue(row({ density: 1, densityGuessed: true }));
    for (const pictures of [brandPictures, measuredPictures]) {
      expect(await pictures(ctx)("p")).toMatchObject({ density: 1, guessed: true });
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

describe("a brand's pictures, only measured", () => {
  it("are as large as the files, with the same said about them and no file", async () => {
    rows.getBrandAsset.mockResolvedValue(row({ filename: "one.png", shows: "Bread", madeUp: true }));
    const { image, ...rest } = (await brandPictures(ctx)("p"))!;
    const measured = (await measuredPictures(ctx)("p"))!;
    expect([image.length > 0, measured.image.length]).toEqual([true, 0]);
    expect(measured).toMatchObject(rest);
  });

  it("are read once, each brand's its own", async () => {
    rows.getBrandAsset.mockResolvedValue(row({ filename: "two.png" }));
    for (let i = 0; i < 3; i++) await measuredPictures(ctx)("p");
    expect(store.readBrandAsset).toHaveBeenCalledTimes(1);
    await measuredPictures({ ...ctx, tenantId: "ten_B" })("p");
    expect(store.readBrandAsset).toHaveBeenLastCalledWith("ten_B", "screenshot", "two.png");
  });

  it("take a private one's size from when it came in", async () => {
    rows.getBrandAsset.mockResolvedValue(row({ filename: "three.png", private: true, width: 1170, height: 2340 }));
    expect(await measuredPictures(ctx)("p")).toMatchObject({ width: 1170, height: 2340, density: 3 });
    expect(store.readBrandAsset).not.toHaveBeenCalled();
    // An older one was kept with its size too, but nobody has looked whether a slide can open it.
    rows.getBrandAsset.mockResolvedValue(row({ filename: "four.png", width: 9, height: 9 }));
    expect(await measuredPictures(ctx)("p")).toMatchObject({ width: 2880, height: 1800 });
  });

  it("are null for one no slide can open, and looked for again when the file couldn't be read", async () => {
    rows.getBrandAsset.mockResolvedValue(row({ filename: "five.png" }));
    store.readBrandAsset.mockResolvedValue({ bytes: Buffer.from("not a picture") });
    for (let i = 0; i < 2; i++) expect(await measuredPictures(ctx)("p")).toBeNull();
    expect(store.readBrandAsset).toHaveBeenCalledTimes(1);
    rows.getBrandAsset.mockResolvedValue(row({ filename: "six.png" }));
    store.readBrandAsset.mockResolvedValueOnce(null);
    expect(await measuredPictures(ctx)("p")).toBeNull();
    store.readBrandAsset.mockResolvedValue({ bytes: await drawn(20, 10).png().toBuffer() });
    expect(await measuredPictures(ctx)("p")).toMatchObject({ width: 20, height: 10 });
  });
});
