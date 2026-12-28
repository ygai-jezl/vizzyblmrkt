import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyFolder } from "./builtPageStore";
import { gcsLivePageStore, listOf, liveIdsOf, localLivePageStore, newLiveId, newPreviewId, previewNamesOf, readLiveHost, type LiveFile, type LiveHost } from "./livePageStore";

// Where the pages server reads from: names that can't leave their folder, and host files two writers never undo.

const file = (words: string, type = "text/html; charset=utf-8"): LiveFile => ({ data: new TextEncoder().encode(words), type });
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "live-pages-"));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe("ids", () => {
  it("are random, and a brand's own start the same", () => {
    const [a, b] = [newLiveId("ten_a"), newLiveId("ten_a")];
    expect(a).toMatch(/^lp_[a-z2-7]{36}$/);
    expect(a).not.toBe(b);
    expect([a, b].every((id) => id.startsWith(liveIdsOf("ten_a")))).toBe(true);
    expect(newLiveId("ten_b").startsWith(liveIdsOf("ten_a"))).toBe(false);
    expect(`preview-${newPreviewId("ten_a")}`.startsWith(previewNamesOf("ten_a"))).toBe(true);
    // A name in front of a host is at most 63 characters.
    expect(`preview-${newPreviewId("ten_a")}`.length).toBeLessThanOrEqual(63);
  });
});

describe("emptying a folder", () => {
  it("deletes what is in it, and goes on past a file someone else deleted a moment ago", async () => {
    const there = new Set(Array.from({ length: 45 }, (_, i) => `f/one/${i}.js`).concat("f/two/index.html"));
    const listed = [...there];
    for (const name of ["f/one/3.js", "f/one/40.js"]) there.delete(name);
    const bucket = {
      getFiles: async (o: { prefix: string }) => [listed.filter((name) => name.startsWith(o.prefix)).map((name) => ({ name }))],
      // As the library does: 404 is an error unless it's told otherwise.
      file: (name: string) => ({ delete: async (o?: { ignoreNotFound?: boolean }) => { if (!there.delete(name) && !o?.ignoreNotFound) throw Object.assign(new Error("No such object"), { code: 404 }); } }),
    };
    await emptyFolder(bucket as unknown as Parameters<typeof emptyFolder>[0], "f/one/");
    expect([...there]).toEqual(["f/two/index.html"]);
  });
});

describe("a brand's mark", () => {
  it("is long enough that no name someone picks can share another brand's: the daily pass deletes by it", () => {
    // Two made up ids whose marks begin with the same eight letters.
    const [one, other] = [liveIdsOf("ten_brand-b4xq"), liveIdsOf("ten_brand-e1uz")];
    expect(one.slice(0, 11)).toBe(other.slice(0, 11));
    expect(one).not.toBe(other);
    expect([one, previewNamesOf("ten_brand-b4xq")]).toEqual([expect.stringMatching(/^lp_[a-z2-7]{16}$/), expect.stringMatching(/^preview-[a-z2-7]{16}$/)]);
  });
});

describe("the local store", () => {
  it("keeps a page's files with their list, and takes them away together", async () => {
    const store = localLivePageStore(root);
    const id = newLiveId("ten_a");
    await store.putFiles(id, new Map([["index.html", file("Hi")], ["assets/a.css", file("x", "text/css")]]));
    expect(await readdir(join(root, "f", id))).toEqual(["assets", "index.html"]);
    expect(await store.listFiles(liveIdsOf("ten_a"))).toEqual([{ liveId: id, at: expect.any(Number) }]);
    expect(await store.listFiles(liveIdsOf("ten_b"))).toEqual([]);
    await store.removeFiles(id);
    await store.removeFiles(id);
    expect(await store.listFiles("")).toEqual([]);
    expect(await readdir(join(root, "f"))).toEqual([]);
  });

  it("writes a host file only over the one that was read", async () => {
    const store = localLivePageStore(root);
    const host = (n: number): LiveHost => ({ v: 1, tenant: "ten_a", pages: { spring: { live: `lp_${"a".repeat(35)}${n}` } } });
    const none = await store.readHost("fernhill");
    expect(none).toEqual({ host: null, generation: "0" });
    expect(await store.writeHost("fernhill", host(2), none.generation)).toBe(true);
    expect(await store.writeHost("fernhill", host(3), none.generation)).toBe(false);
    const read = await store.readHost("fernhill");
    expect(read.host).toEqual(host(2));
    expect(await store.writeHost("fernhill", host(3), read.generation)).toBe(true);
    expect(await store.listHosts("fern")).toEqual(["fernhill"]);
    expect(await store.listHosts("lumen")).toEqual([]);
    await store.removeHost("fernhill");
    expect((await store.readHost("fernhill")).host).toBeNull();
  });

  it("reads a damaged host file as none, so it is written over whole", async () => {
    const store = localLivePageStore(root);
    await store.writeHost("fernhill", { v: 1, tenant: "ten_a", pages: {} }, "0");
    await writeFile(join(root, "h", "fernhill.json"), "{half");
    const read = await store.readHost("fernhill");
    expect(read.host).toBeNull();
    expect(await store.writeHost("fernhill", { v: 1, tenant: "ten_a", pages: {} }, read.generation)).toBe(true);
  });

  it("refuses names, ids and paths that could leave their folder", async () => {
    const store = localLivePageStore(root);
    for (const bad of ["", "..", "../h", "a/b", "A", "a.b", "a".repeat(65), "-a"]) await expect(store.readHost(bad), bad).rejects.toThrow("bad name");
    for (const bad of ["", "..", "lp_short", `${newLiveId("t")}/..`, `${newLiveId("t")}\n`]) await expect(store.removeFiles(bad), bad).rejects.toThrow("bad live id");
    for (const bad of ["../x", "/x", "a//b", "a/./b", "a\\b", ""]) expect(() => listOf(new Map([[bad, file("x")]])), bad).toThrow("bad path");
  });
});

describe("a host file", () => {
  it("is read only in the shape it is written in", () => {
    const good = { v: 1, tenant: "ten_a", pages: { spring: { live: newLiveId("ten_a") } } };
    expect(readLiveHost(JSON.stringify(good))).toEqual(good);
    for (const bad of [{ ...good, v: 2 }, { ...good, pages: { spring: { live: "../m" } } }, { ...good, movedTo: "https://x.example" }, [], null]) expect(readLiveHost(JSON.stringify(bad))).toBeNull();
  });
});

describe("in a deployment", () => {
  it("has nowhere to publish until its bucket is named", async () => {
    vi.stubEnv("SITES_LIVE_BUCKET", " ");
    expect(gcsLivePageStore().ready()).toBe(false);
    await expect(gcsLivePageStore().putFiles(newLiveId("t"), new Map())).rejects.toThrow("live_bucket_unset");
    vi.stubEnv("SITES_LIVE_BUCKET", "acme-live-pages");
    expect(gcsLivePageStore().ready()).toBe(true);
  });
});
