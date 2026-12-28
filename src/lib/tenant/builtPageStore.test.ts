import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtPageName, draftBucketFor, gcsBuiltPageStore, localBuiltPageStore, newBuiltDraftId } from "./builtPageStore";
import { FakeBuiltPageStore } from "./testing/fakeBuiltPageStore";

const gcs = vi.hoisted(() => {
  const getFiles = vi.fn(async (_asked: { prefix: string }) => [[{ name: "p/ten_A/camp1/a.zip" }, { name: "p/ten_A/camp2/b.zip" }]]);
  const deleted: string[] = [];
  const file = (name: string) => ({ delete: async (o: { ignoreNotFound: boolean }) => void (o.ignoreNotFound && deleted.push(name)) });
  return { getFiles, deleted, bucket: vi.fn(() => ({ getFiles, file })) };
});
vi.mock("firebase-admin/app", () => ({ getApps: () => [{}], initializeApp: () => ({}), applicationDefault: () => ({}) }));
vi.mock("firebase-admin/storage", () => ({ getStorage: () => ({ bucket: gcs.bucket }) }));

const owner = { region: "us" as const, tenantId: "ten_A", campaignId: "camp1" };
const zip = new Uint8Array([80, 75, 5, 6]);
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "built-pages-"));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("where built pages' drafts are kept", () => {
  it("names a draft by ids only, and refuses an id that could leave its folder", () => {
    const id = newBuiltDraftId();
    expect(id).toMatch(/^bp_[a-z2-7]{20}$/);
    expect(newBuiltDraftId()).not.toBe(id);
    expect(builtPageName(owner, id)).toBe(`p/ten_A/camp1/${id}.zip`);
    for (const bad of ["..", "a/b", "", ".", "a b", "é"]) {
      expect(() => builtPageName({ ...owner, campaignId: bad }, id)).toThrow(/bad folder/);
      expect(() => builtPageName({ ...owner, tenantId: bad }, id)).toThrow(/bad folder/);
    }
    for (const bad of ["../x", "bp_short", `${id}/..`, `${id}\n`]) expect(() => builtPageName(owner, bad)).toThrow(/bad draft id/);
  });

  it("takes no drafts in a region with no bucket", async () => {
    vi.stubEnv("SITES_DRAFT_BUCKET_US", " ");
    vi.stubEnv("SITES_DRAFT_BUCKET_EU", "acme-yougrow-sites-eu");
    expect(draftBucketFor("us")).toBeNull();
    expect(gcsBuiltPageStore().ready("us")).toBe(false);
    expect(gcsBuiltPageStore().ready("eu")).toBe(true);
    await expect(gcsBuiltPageStore().put(owner, newBuiltDraftId(), zip)).rejects.toThrow("draft_bucket_unset");
  });

  it("keeps a draft once, reads it back, and deletes one or all of an idea's, never another's", async () => {
    const store = localBuiltPageStore(root);
    const [a, b] = [newBuiltDraftId(), newBuiltDraftId()];
    const other = { ...owner, campaignId: "camp2" };
    await store.put(owner, a, zip);
    await store.put(owner, b, zip);
    await store.put(other, a, zip);
    await expect(store.put(owner, a, new Uint8Array([1]))).rejects.toThrow(/EEXIST/);
    expect(new Uint8Array((await store.read(owner, a))!)).toEqual(zip);
    expect(await store.read({ ...owner, tenantId: "ten_B" }, a)).toBeNull();
    await store.remove(owner, a);
    await store.remove(owner, a);
    expect(await store.read(owner, a)).toBeNull();
    await store.removeAll(owner);
    expect(await store.read(owner, b)).toBeNull();
    expect(await readdir(join(root, "us", "p", "ten_A"))).toEqual(["camp2"]);
  });

  it.each([
    ["in the local folder", () => localBuiltPageStore(root)],
    ["in tests", () => new FakeBuiltPageStore()],
  ])("counts and deletes everything a brand has, never another's, %s", async (_where, make) => {
    const store = make();
    // One brand's id starts with the other's.
    const [mine, theirs] = [{ region: "us" as const, tenantId: "ten_A" }, { region: "us" as const, tenantId: "ten_A-two" }];
    for (const campaignId of ["camp1", "camp2"]) for (const brand of [mine, theirs]) await store.put({ ...brand, campaignId }, newBuiltDraftId(), zip);
    await store.put({ ...mine, campaignId: "camp1" }, newBuiltDraftId(), zip);
    expect(await store.countForBrand(mine)).toBe(3);
    await store.removeForBrand(mine);
    expect(await store.countForBrand(mine)).toBe(0);
    await store.removeForBrand(mine);
    expect(await store.countForBrand(theirs)).toBe(2);
    expect(await store.countForBrand({ ...mine, region: "eu" })).toBe(0);
    await expect(store.countForBrand({ ...mine, tenantId: "" })).rejects.toThrow(/bad folder/);
    await expect(store.removeForBrand({ ...mine, tenantId: "../p" })).rejects.toThrow(/bad folder/);
  });

  it("never takes a folder it can't read for an empty one", async () => {
    // A file where the brand's folder should be.
    await mkdir(join(root, "us", "p"), { recursive: true });
    await writeFile(join(root, "us", "p", "ten_A"), "");
    await expect(localBuiltPageStore(root).countForBrand({ region: "us", tenantId: "ten_A" })).rejects.toThrow(/ENOTDIR/);
  });

  it("counts and deletes a brand's by its folder in its region's bucket", async () => {
    vi.stubEnv("SITES_DRAFT_BUCKET_EU", "acme-yougrow-sites-eu");
    const brand = { region: "eu" as const, tenantId: "ten_A" };
    expect(await gcsBuiltPageStore().countForBrand(brand)).toBe(2);
    await gcsBuiltPageStore().removeForBrand(brand);
    expect(gcs.bucket.mock.calls).toEqual([["acme-yougrow-sites-eu"], ["acme-yougrow-sites-eu"]]);
    expect(gcs.getFiles.mock.calls.map(([asked]) => asked.prefix)).toEqual(["p/ten_A/", "p/ten_A/"]);
    expect(gcs.deleted).toEqual(["p/ten_A/camp1/a.zip", "p/ten_A/camp2/b.zip"]);
  });
});
