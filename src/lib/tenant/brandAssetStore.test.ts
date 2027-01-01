import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrandAssetKindSchema } from "@/lib/types/brandAsset";

// The store behind the public /api/brand-asset route: the key it builds and the filename check
// (no `/`, no `..`, image extensions only) are what keep that route on its own tenant's assets.
const gcs = vi.hoisted(() => {
  const download = vi.fn();
  const save = vi.fn();
  const remove = vi.fn();
  const file = vi.fn(() => ({ download, save, delete: remove }));
  const bucket = vi.fn(() => ({ file }));
  return { download, save, remove, file, bucket };
});
vi.mock("firebase-admin/app", () => ({
  // Non-empty → adminApp() returns the existing app and skips initializeApp.
  getApps: () => [{}],
  initializeApp: () => ({}),
  applicationDefault: () => ({}),
}));
vi.mock("firebase-admin/storage", () => ({ getStorage: () => ({ bucket: gcs.bucket }) }));

const { readBrandAsset, deleteBrandAssetBytes, folderOf, removeBrandAssetBytes, storeBrandAsset } = await import("./brandAssetStore");

const BUCKET = "example-email-assets";
const FILE = "0f8fad5b-d9cb-469f-a165-70867728950e.png";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const BAD_FILENAMES = ["../x.png", "a/b.png", "x.svg", "", ".png", `${FILE}/../y.png`];

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("EMAIL_ASSET_BUCKET", BUCKET);
  gcs.download.mockResolvedValue([PNG]);
  gcs.save.mockResolvedValue(undefined);
  gcs.remove.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("readBrandAsset", () => {
  it("reads brand/{tenant}/{category}s/{file} from the asset bucket, typed by extension", async () => {
    expect(await readBrandAsset("ten_A", "icon", FILE)).toEqual({ bytes: PNG, contentType: "image/png" });
    expect(gcs.bucket).toHaveBeenLastCalledWith(BUCKET);
    expect(gcs.file).toHaveBeenLastCalledWith(`brand/ten_A/icons/${FILE}`);

    const jpg = "0f8fad5b-d9cb-469f-a165-70867728950e.jpg";
    expect(await readBrandAsset("ten_A", "graphic", jpg)).toEqual({ bytes: PNG, contentType: "image/jpeg" });
    expect(gcs.file).toHaveBeenLastCalledWith(`brand/ten_A/graphics/${jpg}`);
  });

  it("reads an email header image from brand/{tenant}/headers/", async () => {
    expect(await readBrandAsset("ten_A", "header", FILE)).toEqual({ bytes: PNG, contentType: "image/png" });
    expect(gcs.file).toHaveBeenLastCalledWith(`brand/ten_A/headers/${FILE}`);
  });

  it("returns null for a filename that could leave the prefix or isn't an image, without touching storage", async () => {
    for (const filename of BAD_FILENAMES) {
      expect(await readBrandAsset("ten_A", "icon", filename)).toBeNull();
      expect(await readBrandAsset("ten_A", "header", filename)).toBeNull();
    }
    expect(gcs.bucket).not.toHaveBeenCalled();
    expect(gcs.file).not.toHaveBeenCalled();
    expect(gcs.download).not.toHaveBeenCalled();
  });

  it("returns null with no bucket, or when the download fails", async () => {
    vi.stubEnv("EMAIL_ASSET_BUCKET", "");
    expect(await readBrandAsset("ten_A", "icon", FILE)).toBeNull();
    expect(gcs.download).not.toHaveBeenCalled();

    vi.stubEnv("EMAIL_ASSET_BUCKET", BUCKET);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    gcs.download.mockRejectedValueOnce(new Error("No such object"));
    expect(await readBrandAsset("ten_A", "icon", FILE)).toBeNull();
    warn.mockRestore();
  });
});

describe("deleteBrandAssetBytes", () => {
  it("deletes brand/{tenant}/{category}s/{file}", async () => {
    await deleteBrandAssetBytes("ten_A", "graphic", FILE);
    expect(gcs.bucket).toHaveBeenLastCalledWith(BUCKET);
    expect(gcs.file).toHaveBeenLastCalledWith(`brand/ten_A/graphics/${FILE}`);
    expect(gcs.remove).toHaveBeenCalledTimes(1);
  });

  it("deletes a header image from brand/{tenant}/headers/", async () => {
    await deleteBrandAssetBytes("ten_A", "header", FILE);
    expect(gcs.file).toHaveBeenLastCalledWith(`brand/ten_A/headers/${FILE}`);
    expect(gcs.remove).toHaveBeenCalledTimes(1);
  });

  it("refuses the same filenames, without touching storage", async () => {
    for (const filename of BAD_FILENAMES) {
      await deleteBrandAssetBytes("ten_A", "icon", filename);
      await deleteBrandAssetBytes("ten_A", "header", filename);
    }
    expect(gcs.file).not.toHaveBeenCalled();
    expect(gcs.remove).not.toHaveBeenCalled();
  });
});

describe("removeBrandAssetBytes", () => {
  it("deletes brand/{tenant}/pages/{file}, a file already gone counting as gone", async () => {
    expect(await removeBrandAssetBytes("ten_A", "page", FILE)).toBe(true);
    expect(gcs.file).toHaveBeenLastCalledWith(`brand/ten_A/pages/${FILE}`);
    expect(gcs.remove).toHaveBeenCalledWith({ ignoreNotFound: true });
  });

  it("says false when the delete fails, so the caller keeps its record", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    gcs.remove.mockRejectedValueOnce(new Error("unavailable"));
    expect(await removeBrandAssetBytes("ten_A", "page", FILE)).toBe(false);
  });

  it("says true, touching nothing, for a name nothing could be stored or served under, or with no bucket", async () => {
    for (const filename of BAD_FILENAMES) expect(await removeBrandAssetBytes("ten_A", "page", filename)).toBe(true);
    vi.stubEnv("EMAIL_ASSET_BUCKET", "");
    expect(await removeBrandAssetBytes("ten_A", "page", FILE)).toBe(true);
    expect(gcs.remove).not.toHaveBeenCalled();
  });
});

describe("storeBrandAsset", () => {
  it("saves under brand/{tenant}/{category}s/ with a uuid filename, the sniffed type and the immutable cache header", async () => {
    const res = await storeBrandAsset("ten_A", "icon", PNG, "image/png");

    expect(res).toEqual({ ok: true, filename: expect.stringMatching(/^[0-9a-f-]{36}\.png$/), mimeType: "image/png" });
    const { filename } = res as { filename: string };
    expect(gcs.file).toHaveBeenLastCalledWith(`brand/ten_A/icons/${filename}`);
    expect(gcs.save).toHaveBeenCalledWith(PNG, {
      contentType: "image/png",
      resumable: false,
      metadata: { cacheControl: "public, max-age=31536000, immutable" },
    });
  });

  it("keeps a private screenshot in a folder no kind of asset has, and out of shared caches", async () => {
    const res = await storeBrandAsset("ten_A", folderOf({ category: "screenshot", private: true }), PNG, "image/png");
    const { filename } = res as { filename: string };
    expect(gcs.file).toHaveBeenLastCalledWith(`brand/ten_A/private-screenshots/${filename}`);
    expect(gcs.save.mock.lastCall![1]).toMatchObject({ metadata: { cacheControl: "private, max-age=3600" } });
    expect(BrandAssetKindSchema.options.map((category) => folderOf({ category }))).toEqual(BrandAssetKindSchema.options);
  });

  it("saves an idea page picture under brand/{tenant}/pages/, the same way", async () => {
    const res = await storeBrandAsset("ten_A", "page", PNG, "image/png");

    expect(res).toEqual({ ok: true, filename: expect.stringMatching(/^[0-9a-f-]{36}\.png$/), mimeType: "image/png" });
    const { filename } = res as { filename: string };
    expect(gcs.file).toHaveBeenLastCalledWith(`brand/ten_A/pages/${filename}`);
    expect(await readBrandAsset("ten_B", "page", FILE)).toEqual({ bytes: PNG, contentType: "image/png" });
    expect(gcs.file).toHaveBeenLastCalledWith(`brand/ten_B/pages/${FILE}`);
    await deleteBrandAssetBytes("ten_A", "page", FILE);
    expect(gcs.file).toHaveBeenLastCalledWith(`brand/ten_A/pages/${FILE}`);
  });

  it("saves an email header image under brand/{tenant}/headers/, the same way", async () => {
    const res = await storeBrandAsset("ten_A", "header", PNG, "image/png");

    expect(res).toEqual({ ok: true, filename: expect.stringMatching(/^[0-9a-f-]{36}\.png$/), mimeType: "image/png" });
    const { filename } = res as { filename: string };
    expect(gcs.file).toHaveBeenLastCalledWith(`brand/ten_A/headers/${filename}`);
    expect(gcs.save).toHaveBeenCalledWith(PNG, {
      contentType: "image/png",
      resumable: false,
      metadata: { cacheControl: "public, max-age=31536000, immutable" },
    });
  });
});
