import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const gcs = vi.hoisted(() => {
  const getFiles = vi.fn(async () => [[{}, {}, {}]]);
  const deleteFiles = vi.fn(async () => undefined);
  return { getFiles, deleteFiles, bucket: vi.fn(() => ({ getFiles, deleteFiles })) };
});
vi.mock("firebase-admin/app", () => ({ getApps: () => [{}], initializeApp: () => ({}), applicationDefault: () => ({}) }));
vi.mock("firebase-admin/storage", () => ({ getStorage: () => ({ bucket: gcs.bucket }) }));
const { brandFolderStore: store } = await import("./assetStore");

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("EMAIL_ASSET_BUCKET", "example-assets");
});
afterEach(() => vi.unstubAllEnvs());

describe("everything one brand has in a folder of the files bucket", () => {
  it.each(["ten_acme/", "workspace/ten_acme/", "brand/ten_acme/"])("is counted and deleted by that folder alone: %s", async (folder) => {
    expect(await store.count(folder)).toBe(3);
    await store.deleteAll(folder);
    expect(gcs.bucket).toHaveBeenCalledWith("example-assets");
    expect([gcs.getFiles.mock.calls, gcs.deleteFiles.mock.calls]).toEqual([[[{ prefix: folder }]], [[{ prefix: folder }]]]);
  });

  it("is never a folder that holds more than one brand", async () => {
    // Without the closing slash, ten_acme would be ten_acme-two as well.
    for (const folder of ["", "/", "brand/", "workspace/", "ten_acme", "brand/ten_acme", "ten_/", "brand//", "brand/ten_acme/../", "other/ten_acme/", "brand/ten_acme/logos/"]) {
      await expect(store.count(folder), folder).rejects.toThrow(/not one brand's folder/);
      await expect(store.deleteAll(folder), folder).rejects.toThrow(/not one brand's folder/);
    }
    expect(gcs.bucket).not.toHaveBeenCalled();
  });

  it("says when this copy has nowhere to keep files, and when a file couldn't go", async () => {
    gcs.deleteFiles.mockRejectedValueOnce(new Error("forbidden"));
    await expect(store.deleteAll("ten_acme/")).rejects.toThrow("forbidden");
    expect(store.ready()).toBe(true);
    vi.stubEnv("EMAIL_ASSET_BUCKET", "");
    expect(store.ready()).toBe(false);
    await expect(store.count("ten_acme/")).rejects.toThrow(/no bucket/);
  });
});
