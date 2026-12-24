import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Where a skill's files are kept: the key is what keeps one brand's files from another's.
const gcs = vi.hoisted(() => {
  const save = vi.fn(async () => undefined);
  const download = vi.fn(async () => [Buffer.from("x")]);
  const file = vi.fn(() => ({ save, download }));
  const deleteFiles = vi.fn(async () => undefined);
  return { save, download, file, deleteFiles, bucket: vi.fn(() => ({ file, deleteFiles })) };
});
vi.mock("firebase-admin/app", () => ({ getApps: () => [{}], initializeApp: () => ({}), applicationDefault: () => ({}) }));
vi.mock("firebase-admin/storage", () => ({ getStorage: () => ({ bucket: gcs.bucket }) }));
const { skillFileStore: store } = await import("./brandSkillStore");

const ID = `bs_${"a".repeat(32)}`;
const HASH = "0".repeat(64);
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("EMAIL_ASSET_BUCKET", "example-assets");
});
afterEach(() => vi.unstubAllEnvs());

describe("a skill's files", () => {
  it("are kept in the brand's own folder, one per skill, never as something a browser would run", async () => {
    await store.put("ten_A", ID, HASH, Buffer.from("x"));
    expect(gcs.file).toHaveBeenCalledWith(`brand/ten_A/skills/${ID}/${HASH}`);
    expect(gcs.save).toHaveBeenCalledWith(Buffer.from("x"), expect.objectContaining({ contentType: "application/octet-stream" }));
    await store.read("ten_A", ID, HASH);
    expect(gcs.file).toHaveBeenLastCalledWith(`brand/ten_A/skills/${ID}/${HASH}`);
    await store.removeAll("ten_A", ID);
    expect(gcs.deleteFiles).toHaveBeenCalledWith({ prefix: `brand/ten_A/skills/${ID}/` });
  });

  it("can't leave that folder", async () => {
    for (const [t, s, h] of [["ten_A/../ten_B", ID, HASH], ["", ID, HASH], ["ten_A", "bs_a/../b", HASH], ["ten_A", "", HASH], ["ten_A", ID, "../x"]] as const) {
      await expect(store.put(t, s, h, Buffer.from("x"))).rejects.toThrow();
      await expect(store.read(t, s, h)).rejects.toThrow();
    }
    await expect(store.removeAll("ten_A", "")).rejects.toThrow();
    await expect(store.removeAll("", ID)).rejects.toThrow();
    expect(gcs.file).not.toHaveBeenCalled();
    expect(gcs.deleteFiles).not.toHaveBeenCalled();
  });

  it("say when there is nowhere to keep them", async () => {
    expect(store.ready()).toBe(true);
    vi.stubEnv("EMAIL_ASSET_BUCKET", "");
    expect(store.ready()).toBe(false);
    await expect(store.put("ten_A", ID, HASH, Buffer.from("x"))).rejects.toThrow();
  });
});
