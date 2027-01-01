import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const gcs = vi.hoisted(() => {
  const getFiles = vi.fn(async () => [[{}, {}, {}]]);
  const deleteFiles = vi.fn(async () => undefined);
  /** What is kept, by its whole name. */
  const kept = new Map<string, { bytes: Buffer; contentType: string }>();
  const file = vi.fn((key: string) => ({
    save: async (bytes: Buffer, { contentType }: { contentType: string }) => void kept.set(key, { bytes, contentType }),
    download: async () => {
      if (!kept.has(key)) throw new Error("no such file");
      return [kept.get(key)!.bytes];
    },
    delete: async () => void kept.delete(key),
  }));
  return { getFiles, deleteFiles, kept, file, bucket: vi.fn(() => ({ getFiles, deleteFiles, file })) };
});
vi.mock("firebase-admin/app", () => ({ getApps: () => [{}], initializeApp: () => ({}), applicationDefault: () => ({}) }));
vi.mock("firebase-admin/storage", () => ({ getStorage: () => ({ bucket: gcs.bucket }) }));
const { brandFolderStore: store, deleteWorkspaceAsset, MAX_PDF_BYTES, readWorkspaceAsset, storeWorkspaceImage, storeWorkspacePdf } = await import("./assetStore");

beforeEach(() => {
  vi.clearAllMocks();
  gcs.kept.clear();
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

describe("a carousel's PDF in the workspace's private storage", () => {
  const pdf = Buffer.from("%PDF-1.7 a carousel");
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
  const kept = async () => {
    const stored = await storeWorkspacePdf("ten_acme", "ws1", pdf);
    if (!stored.ok) throw new Error(stored.reason);
    return stored.filename;
  };

  it("is kept in the brand's own folder, read back as a PDF, and deleted", async () => {
    const name = await kept();
    expect([...gcs.kept.keys()]).toEqual([`workspace/ten_acme/ws1/${name}`]);
    expect(await readWorkspaceAsset("ten_acme", "ws1", name)).toEqual({ bytes: pdf, contentType: "application/pdf" });
    await deleteWorkspaceAsset("ten_acme", "ws1", name);
    expect(gcs.kept.size).toBe(0);
  });

  it("is said by its name when it can't be deleted, since nothing points at it any more", async () => {
    const name = await kept();
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    gcs.file.mockReturnValueOnce({ delete: () => Promise.reject(new Error("unavailable")) } as never);
    await deleteWorkspaceAsset("ten_acme", "ws1", name);
    expect(said).toHaveBeenCalledWith(expect.stringContaining(name), expect.any(Error));
    said.mockRestore();
  });

  it("can't be opened by another brand, or by a name that leaves the folder", async () => {
    const name = await kept();
    expect(await readWorkspaceAsset("ten_other", "ws1", name)).toBeNull();
    gcs.file.mockClear();
    for (const bad of [`../../ten_acme/ws1/${name}`, `ws1/${name}`, `${name}/`, "a.pdf.html", ".pdf", "a.svg"]) {
      expect(await readWorkspaceAsset("ten_other", "ws1", bad), bad).toBeNull();
      await deleteWorkspaceAsset("ten_other", "ws1", bad);
    }
    expect(gcs.file).not.toHaveBeenCalled();
  });

  it("is refused where a picture is asked for, and a picture where a PDF is", async () => {
    for (const type of ["application/pdf", "image/png"]) expect(await storeWorkspaceImage("ten_acme", "ws1", pdf, type)).toEqual({ ok: false, reason: "bad_type" });
    expect(await storeWorkspacePdf("ten_acme", "ws1", png)).toEqual({ ok: false, reason: "bad_type" });
    expect(await storeWorkspaceImage("ten_acme", "ws1", png, "image/png")).toMatchObject({ ok: true });
    expect([...gcs.kept.values()].map((f) => f.contentType)).toEqual(["image/png"]);
  });

  it("is refused when it is too large, or there is nowhere to keep it", async () => {
    expect(await storeWorkspacePdf("ten_acme", "ws1", Buffer.concat([pdf, Buffer.alloc(MAX_PDF_BYTES)]))).toEqual({ ok: false, reason: "too_large" });
    vi.stubEnv("EMAIL_ASSET_BUCKET", "");
    expect(await storeWorkspacePdf("ten_acme", "ws1", pdf)).toEqual({ ok: false, reason: "no_asset_bucket" });
  });
});
