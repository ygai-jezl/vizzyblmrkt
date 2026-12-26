import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtPageName, draftBucketFor, gcsBuiltPageStore, localBuiltPageStore, newBuiltDraftId } from "./builtPageStore";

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
});
