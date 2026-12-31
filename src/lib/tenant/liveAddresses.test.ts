import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearPreview, forTenant, hasLivePages, keepAddress, liftPageTakedown, livePagesOf, newLiveId, newPreviewId, previewName, putPageTakedown, rebuildAddress, takeSiteAddress } from "@/lib/tenant";
import { FERN, LUMEN, T0, World } from "@/lib/sites/built/testing/world";

// A brand's address says what its records say, whoever changes them and in whatever order.

const DAY = 24 * 60 * 60_000;
let w: World;
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  w = new World();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
const host = (name: string) => w.livePages.hosts.get(name)?.host ?? null;
const down = (campaignId: string) => putPageTakedown({ tenantId: "ten_fernhill", campaignId, reason: "scam", reportId: "r1", takenDownAt: "x", takenDownBy: "u" }, w.db);
async function preview(ctx: typeof FERN, idea: string, expiresAt: number) {
  const [id, liveId] = [newPreviewId(ctx.tenantId), newLiveId(ctx.tenantId)];
  await w.livePages.putFiles(liveId, new Map());
  await forTenant(ctx, w.db).builtPages.claim(idea, () => ({ preview: { id, liveId, zip: "bp_x", expiresAt: new Date(expiresAt).toISOString() } }));
  await w.livePages.writeHost(previewName(id), { v: 1, tenant: ctx.tenantId, pages: { [idea]: { live: liveId } }, expiresAt: new Date(expiresAt).toISOString() }, "0");
  return { id, liveId };
}

describe("a brand's address", () => {
  it("holds its own live pages only, and counts nothing as changed when nothing was", async () => {
    await w.live(FERN, "spring", "Spring");
    await w.live(LUMEN, "ride", "Rides");
    expect(Object.keys(host("fernhill")!.pages)).toEqual(["spring"]);
    expect(Object.keys(host("lumen")!.pages)).toEqual(["ride"]);
    const before = structuredClone(host("fernhill"));
    expect(await rebuildAddress(FERN, w.deps)).toBe(0);
    expect(host("fernhill")).toEqual(before);
  });

  it("a take down that finds nothing to change still stops a publish that read the records before it", async () => {
    await w.live(FERN, "fern", "Ferns");
    await w.save(FERN, "spring", "Spring");
    // The publish has read the records and is about to write. The address doesn't list the page yet.
    w.livePages.beforeWrite = async () => {
      await down("spring");
      expect(await rebuildAddress(FERN, w.deps)).toBe(0);
    };
    await w.publish(FERN, "spring");
    expect(Object.keys(host("fernhill")!.pages)).toEqual(["fern"]);
  });

  it("leaves out a page taken down, and has it back when that's lifted", async () => {
    await w.live(FERN, "spring", "Spring");
    await down("spring");
    expect(await rebuildAddress(FERN, w.deps)).toBe(1);
    expect(host("fernhill")!.pages).toEqual({});
    await liftPageTakedown("ten_fernhill", "spring", w.db);
    await rebuildAddress(FERN, w.deps);
    expect(w.livePages.text("fernhill", "spring")).toContain("Spring");
  });

  it("never ends on older records: a take down that lands between the read and the write counts", async () => {
    await w.live(FERN, "spring", "Spring");
    await w.live(FERN, "fern", "Ferns");
    await forTenant(FERN, w.db).builtPages.claim("fern", () => ({ isLive: false }));
    w.livePages.beforeWrite = async () => {
      await down("spring");
      await rebuildAddress(FERN, w.deps);
    };
    await rebuildAddress(FERN, w.deps);
    expect(host("fernhill")!.pages).toEqual({});
  });

  it("has nothing live for a suspended brand", async () => {
    await w.live(FERN, "spring", "Spring");
    w.db.raw("tenants", "ten_fernhill")!.status = "suspended";
    await rebuildAddress(FERN, w.deps);
    expect(host("fernhill")!.pages).toEqual({});
  });

  it("sends visitors on from the names it had, and never writes over another brand's", async () => {
    await w.live(FERN, "spring", "Spring");
    await takeSiteAddress("ten_fernhill", { name: "ferns", expect: "fernhill", now: new Date(T0).toISOString() }, w.db);
    expect(await rebuildAddress(FERN, w.deps)).toBe(2);
    expect(host("fernhill")).toEqual({ v: 1, tenant: "ten_fernhill", movedTo: "ferns", pages: {} });
    expect(w.livePages.text("ferns", "spring")).toContain("Spring");
    // Even with a record that wrongly names it.
    w.db.raw("tenants", "ten_lumen")!.siteAddress = { name: "ferns", old: [], since: "x" };
    await rebuildAddress(LUMEN, w.deps);
    expect(host("ferns")!.tenant).toBe("ten_fernhill");
  });

  it("gives up and says so when others keep writing it", async () => {
    await w.live(FERN, "spring", "Spring");
    await forTenant(FERN, w.db).builtPages.claim("spring", () => ({ isLive: false }));
    w.livePages.writeHost = async () => false;
    await expect(rebuildAddress(FERN, w.deps)).rejects.toThrow("address_busy");
  });
});

describe("the daily pass over a brand", () => {
  it("finds nothing to do for a brand in order", async () => {
    await w.live(FERN, "spring", "Spring");
    await preview(FERN, "spring", T0 + DAY);
    w.nowMs = T0 + 3 * DAY - 1;
    expect(await keepAddress(FERN, T0 + 1, w.deps)).toEqual({ rebuilt: 0, finished: 0, cleared: 0 });
    expect(w.livePages.files.size).toBe(2);
  });

  it("finishes a publish and a take offline that didn't", async () => {
    await w.live(FERN, "spring", "Spring");
    await w.live(FERN, "fern", "Ferns");
    await w.save(FERN, "spring", "Spring two");
    w.livePages.failing.add("writeHost");
    await w.publish(FERN, "spring");
    const { takeBuiltPageOffline } = await import("@/lib/sites/built/publish");
    await takeBuiltPageOffline(FERN, "fern", w.deps);
    w.livePages.failing.clear();
    expect(await keepAddress(FERN, T0, w.deps)).toMatchObject({ finished: 2 });
    expect(w.livePages.text("fernhill", "spring")).toContain("Spring two");
    expect(host("fernhill")!.pages.fern).toBeUndefined();
    expect([(await w.page(FERN, "spring")).behind, (await w.page(FERN, "fern")).behind]).toEqual([null, null]);
  });

  it("closes a preview past its day, and clears only the brand's own files that nothing names, once they're two days old", async () => {
    await w.live(FERN, "spring", "Spring");
    await w.live(LUMEN, "ride", "Rides");
    const open = await preview(FERN, "spring", T0 + DAY);
    const orphans = [newLiveId("ten_fernhill"), newLiveId("ten_lumen")];
    for (const id of orphans) await w.livePages.putFiles(id, new Map());
    const lost = previewName(newPreviewId("ten_fernhill"));
    await w.livePages.writeHost(lost, { v: 1, tenant: "ten_fernhill", pages: {}, expiresAt: "x" }, "0");
    expect(await keepAddress(FERN, T0 + DAY + 1, w.deps)).toEqual({ rebuilt: 0, finished: 1, cleared: 1 });
    expect(w.livePages.files.has(open.liveId)).toBe(false);
    expect(w.livePages.hosts.has(lost)).toBe(false);
    expect((await w.page(FERN, "spring")).preview).toBeNull();
    expect(w.livePages.files.has(orphans[0]!)).toBe(true);
    expect(await keepAddress(FERN, T0 + 2 * DAY, w.deps)).toMatchObject({ cleared: 1 });
    expect([...w.livePages.files.keys()].filter((id) => orphans.includes(id))).toEqual([orphans[1]]);
    expect(w.livePages.text("fernhill", "spring")).toContain("Spring");
  });

  it("leaves old copies while a change made since is on its way: the address may still name one", async () => {
    const first = (await w.live(FERN, "spring", "Spring")).live!.liveId;
    await w.save(FERN, "spring", "Spring two");
    // Someone publishes after the pass built the address, and the address hasn't heard yet.
    const list = w.livePages.listFiles.bind(w.livePages);
    w.livePages.listFiles = async (start) => {
      const found = await list(start);
      const write = w.livePages.writeHost.bind(w.livePages);
      w.livePages.writeHost = async (...a) => {
        const done = await write(...a);
        w.livePages.writeHost = async () => {
          throw new Error("storage is slow");
        };
        await w.publish(FERN, "spring");
        return done;
      };
      return found;
    };
    await keepAddress(FERN, T0 + 3 * DAY, w.deps);
    expect(host("fernhill")!.pages.spring!.live).toBe(first);
    expect(w.livePages.text("fernhill", "spring")).toContain("Spring");
    // The next pass, once the address is right, clears it.
    delete (w.livePages as { writeHost?: unknown }).writeHost;
    delete (w.livePages as { listFiles?: unknown }).listFiles;
    await keepAddress(FERN, T0 + 4 * DAY, w.deps);
    expect(w.livePages.text("fernhill", "spring")).toContain("Spring two");
    expect(w.livePages.files.has(first)).toBe(false);
  });

  it("keeps the files of a page that is taken down, so it can be restored", async () => {
    await w.live(FERN, "spring", "Spring");
    await down("spring");
    await keepAddress(FERN, T0 + 10 * DAY, w.deps);
    expect(host("fernhill")!.pages).toEqual({});
    await liftPageTakedown("ten_fernhill", "spring", w.db);
    await keepAddress(FERN, T0 + 11 * DAY, w.deps);
    expect(w.livePages.text("fernhill", "spring")).toContain("Spring");
  });
});

describe("a stopped brand (Work task 81)", () => {
  const status = (now: string) => void (w.db.raw("tenants", "ten_fernhill")!.status = now);

  it("has nothing at its address and no preview open, and its pages are back when it opens again", async () => {
    await w.live(FERN, "spring", "Spring");
    await w.live(LUMEN, "ride", "Rides");
    const open = await preview(FERN, "spring", T0 + DAY);
    const theirs = await preview(LUMEN, "ride", T0 + DAY);
    status("suspended");
    expect(await keepAddress(FERN, T0, w.deps)).toEqual({ rebuilt: 1, finished: 1, cleared: 0 });
    expect(host("fernhill")!.pages).toEqual({});
    expect([w.livePages.hosts.has(previewName(open.id)), w.livePages.files.has(open.liveId)]).toEqual([false, false]);
    expect((await w.page(FERN, "spring")).preview).toBeNull();
    // Nothing of the brand next door's changed.
    expect(w.livePages.text("lumen", "ride")).toContain("Rides");
    expect(w.livePages.text(previewName(theirs.id), "ride")).toBeNull();
    expect(w.livePages.hosts.has(previewName(theirs.id))).toBe(true);
    // However long it was stopped, the files are still there to come back to.
    await keepAddress(FERN, T0 + 200 * DAY, w.deps);
    status("active");
    await keepAddress(FERN, T0 + 200 * DAY, w.deps);
    expect(w.livePages.text("fernhill", "spring")).toContain("Spring");
  });

  it("is known to have something public by its records: a page, a preview or a change that didn't finish", async () => {
    expect(await hasLivePages(FERN, w.deps)).toBe(false);
    await w.live(LUMEN, "ride", "Rides");
    await w.save(FERN, "spring", "Spring");
    // A draft alone is nowhere public, and neither is the brand next door's page.
    expect(await hasLivePages(FERN, w.deps)).toBe(false);
    const open = await preview(FERN, "spring", T0 + DAY);
    expect(await hasLivePages(FERN, w.deps)).toBe(true);
    await clearPreview(FERN, "spring", open.id, w.deps);
    expect(await hasLivePages(FERN, w.deps)).toBe(false);
    await w.publish(FERN, "spring");
    expect(await hasLivePages(FERN, w.deps)).toBe(true);
    await forTenant(FERN, w.db).builtPages.claim("spring", () => ({ live: null, isLive: false, behind: "a-change" }));
    expect(await hasLivePages(FERN, w.deps)).toBe(true);
  });
});

describe("everything the pages server holds for a brand", () => {
  /** Pages at an address it changed, an open preview, a copy nothing names and a preview nothing names. */
  async function lots() {
    await w.live(FERN, "spring", "Spring");
    await w.live(FERN, "fern", "Ferns");
    await takeSiteAddress("ten_fernhill", { name: "ferns", expect: "fernhill", now: new Date(T0).toISOString() }, w.db);
    await rebuildAddress(FERN, w.deps);
    await preview(FERN, "spring", T0 + DAY);
    await w.livePages.putFiles(newLiveId("ten_fernhill"), new Map());
    await w.livePages.writeHost(previewName(newPreviewId("ten_fernhill")), { v: 1, tenant: "ten_fernhill", pages: {}, expiresAt: "x" }, "0");
    await w.live(LUMEN, "ride", "Rides");
    await preview(LUMEN, "ride", T0 + DAY);
  }
  const theirs = () => [[...w.livePages.hosts.values()].map((h) => h.host.tenant), [...w.livePages.files.keys()].length];

  it("is found and deleted with the brand's record gone, and nothing of another brand's is", async () => {
    await lots();
    w.db.cols.get("tenants")!.delete("ten_fernhill");
    w.db.cols.get("built_pages")!.clear();
    // Two names, two previews, two pages, a preview's copy and one nothing names.
    expect((await livePagesOf("ten_fernhill", w.deps)).count).toBe(8);
    await (await livePagesOf("ten_fernhill", w.deps)).deleteAll();
    expect(theirs()).toEqual([["ten_lumen", "ten_lumen"], 2]);
    expect(w.livePages.text("lumen", "ride")).toContain("Rides");
    expect((await livePagesOf("ten_fernhill", w.deps)).count).toBe(0);
    // Its names are still its own.
    expect(await takeSiteAddress("ten_lumen", { name: "ferns", expect: "lumen", now: new Date(T0).toISOString() }, w.db)).toEqual({ ok: false, error: "taken" });
  });

  it("goes address first, so one that couldn't be finished serves nothing, and asking again finishes it", async () => {
    await lots();
    w.livePages.failing.add("removeFiles");
    await expect((await livePagesOf("ten_fernhill", w.deps)).deleteAll()).rejects.toThrow("removeFiles");
    expect(theirs()).toEqual([["ten_lumen", "ten_lumen"], 6]);
    w.livePages.failing.clear();
    await (await livePagesOf("ten_fernhill", w.deps)).deleteAll();
    expect(theirs()).toEqual([["ten_lumen", "ten_lumen"], 2]);
  });

  it("takes an address file of its own that can't be read, and never one that says it is another brand's", async () => {
    await w.live(FERN, "spring", "Spring");
    await w.live(LUMEN, "ride", "Rides");
    const read = w.livePages.readHost.bind(w.livePages);
    w.livePages.readHost = async (name) => ({ ...(await read(name)), ...(name === "fernhill" ? { host: null } : {}) });
    // A record that wrongly says the name is Fernhill's.
    w.db.seed("site_addresses", "lumen", { name: "lumen", tenantId: "ten_fernhill", createdAt: "x" });
    await (await livePagesOf("ten_fernhill", w.deps)).deleteAll();
    expect([...w.livePages.hosts.keys()]).toEqual(["lumen"]);
  });
});

describe("closing a preview", () => {
  it("closes the one named and never one opened since", async () => {
    await w.save(FERN, "spring", "Spring");
    const first = await preview(FERN, "spring", T0 + DAY);
    const second = await preview(FERN, "spring", T0 + DAY);
    expect(await clearPreview(FERN, "spring", first.id, w.deps)).toBe(false);
    expect(await clearPreview(LUMEN, "spring", second.id, w.deps)).toBe(false);
    expect(await clearPreview(FERN, "spring", second.id, w.deps)).toBe(true);
    expect(w.livePages.hosts.has(previewName(second.id))).toBe(false);
  });
});
