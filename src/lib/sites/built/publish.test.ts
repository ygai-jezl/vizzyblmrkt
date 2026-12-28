import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forTenant, putPageTakedown } from "@/lib/tenant";
import { deleteLaunch } from "@/lib/tenant/launchDeletion";
import { loseNextAnswer } from "@/lib/tenant/testing/timing";
import { BUILT_PAGE_LIMITS } from "@/lib/types/builtPage";
import { openPreview } from "./preview";
import { finishBuiltPage, publishBuiltPage, restoreBuiltPage, takeBuiltPageOffline } from "./publish";
import { FERN, LUMEN, ORIGIN, T0, World } from "./testing/world";

// Publish, Restore and Take offline: what goes live is what the person saw, one at a time, whole,
// and when a part of it can't be finished the person is told.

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
const at = (name: string, idea: string, path?: string) => w.livePages.text(name, idea, path);
const zips = () => [...w.builtPages.zips.keys()].map((k) => /bp_[a-z2-7]+/.exec(k)![0]);
const restore = (version: number, expectVersion: number) => restoreBuiltPage(FERN, "spring", { version, expectVersion, origin: ORIGIN }, w.deps);

describe("publishing a draft", () => {
  it("puts it at the brand's address as version 1, with its files as they were saved, and moves an exploring idea to Testing", async () => {
    const draft = await w.save(FERN, "spring", "Spring box", { "assets/a.css": "h1{color:red}", "img/b.svg": "<svg/>" });
    expect(w.livePages.hosts.size).toBe(0);
    const done = await w.publish(FERN, "spring");
    expect(done).toMatchObject({ ok: true, value: { number: 1, behind: false, movedToTesting: true } });
    expect(at("fernhill", "spring")).toContain("<h1>Spring box</h1>");
    expect(at("fernhill", "spring", "assets/a.css")).toBe("h1{color:red}");
    const live = w.livePages.hosts.get("fernhill")!.host;
    expect(live).toEqual({ v: 1, tenant: "ten_fernhill", pages: { spring: { live: expect.stringMatching(/^lp_[a-z2-7]{36}$/) } } });
    expect(w.livePages.files.get(live.pages.spring!.live)!.get("img/b.svg")!.type).toBe("image/svg+xml; charset=utf-8");
    const page = await w.page(FERN, "spring");
    expect(page).toMatchObject({ isLive: true, behind: null, lastNumber: 1, live: { number: 1, since: new Date(T0).toISOString() }, draft: { id: draft } });
    expect(page.versions).toEqual([{ number: 1, zip: draft, files: 3, bytes: 100, title: "Spring box", savedWith: "claude_code", publishedAt: new Date(T0).toISOString(), publishedBy: "uid_nina", restoredFrom: null, liveId: live.pages.spring!.live }]);
    expect(await forTenant(FERN, w.db).campaigns.getById("spring")).toMatchObject({ idea: { status: "testing" } });
  });

  it("leaves what's live alone when a newer draft is saved, until that is published too", async () => {
    const first = await w.live(FERN, "spring", "One");
    await w.save(FERN, "spring", "Two");
    expect(at("fernhill", "spring")).toContain("One");
    // The live version's own zip stays, so it can be restored.
    expect(zips()).toContain(first.versions![0]!.zip);
    w.nowMs = T0 + 60_000;
    expect(await w.publish(FERN, "spring")).toMatchObject({ ok: true, value: { number: 2 } });
    expect(at("fernhill", "spring")).toContain("Two");
    expect((await w.page(FERN, "spring")).live!.since).toBe(first.live!.since);
  });

  it("goes live for one of two people at once and tells the other, and never puts back a page someone took offline", async () => {
    const draft = await w.save(FERN, "spring", "One");
    const go = () => publishBuiltPage(FERN, "spring", { draft, expectVersion: 0, origin: ORIGIN }, w.deps);
    const both = await Promise.all([go(), go()]);
    expect(both.map((r) => (r.ok ? "live" : r.error)).sort()).toEqual(["live", "publish_conflict"]);
    expect((await w.page(FERN, "spring")).versions).toHaveLength(1);
    // The other's copy of the files is gone again.
    expect(w.livePages.files.size).toBe(1);
    await takeBuiltPageOffline(FERN, "spring", w.deps);
    expect(await publishBuiltPage(FERN, "spring", { draft, expectVersion: 1, origin: ORIGIN }, w.deps)).toMatchObject({ ok: false, status: 409, error: "publish_conflict" });
  });

  it("only publishes the draft the person saw, also when it changes while it goes live", async () => {
    const draft = await w.save(FERN, "spring", "One");
    await w.save(FERN, "spring", "Two");
    expect(await publishBuiltPage(FERN, "spring", { draft, expectVersion: 0, origin: ORIGIN }, w.deps)).toMatchObject({ ok: false, error: "draft_changed" });
    const now = (await w.page(FERN, "spring")).draft!.id;
    const put = w.livePages.putFiles.bind(w.livePages);
    w.livePages.putFiles = async (id, files) => {
      await put(id, files);
      await w.save(FERN, "spring", "Three");
    };
    expect(await publishBuiltPage(FERN, "spring", { draft: now, expectVersion: 0, origin: ORIGIN }, w.deps)).toMatchObject({ ok: false, error: "draft_changed" });
    expect(w.livePages.hosts.size).toBe(0);
    expect(w.livePages.files.size).toBe(0);
  });

  it("runs the checks again as they are now, and puts nothing anywhere when one stops it", async () => {
    await w.save(FERN, "spring", "One");
    w.db.raw("tenants", "ten_fernhill")!.emailSenderConfig = { privacyPolicyUrl: "https://fernhill.example/new-policy" };
    const done = await w.publish(FERN, "spring");
    expect(done).toMatchObject({ ok: false, status: 422, error: "checks_failed" });
    expect((done as { detail: Array<{ code: string; result: string }> }).detail.filter((c) => c.result === "stops").map((c) => c.code)).toEqual(["privacy"]);
    expect(w.livePages.files.size).toBe(0);
  });

  it("is refused for a brand that may not host, with no address, in a copy with nowhere to publish, and while it's taken down", async () => {
    await w.save(FERN, "spring", "One");
    const error = async () => ((r) => (r.ok ? "live" : r.error))(await w.publish(FERN, "spring"));
    const brand = w.db.raw("tenants", "ten_fernhill")!;
    brand.grantedFeatures = [];
    expect(await error()).toBe("not_allowed");
    brand.grantedFeatures = ["site_hosting"];
    const address = brand.siteAddress;
    delete brand.siteAddress;
    expect(await error()).toBe("no_address");
    brand.siteAddress = address;
    vi.stubEnv("SITES_PAGES_HOST", "");
    expect(await error()).toBe("no_hosting");
    vi.stubEnv("SITES_PAGES_HOST", "pages.example.com");
    w.livePages.isReady = false;
    expect(await error()).toBe("no_hosting");
    w.livePages.isReady = true;
    await putPageTakedown({ tenantId: "ten_fernhill", campaignId: "spring", reason: "scam", reportId: "r1", takenDownAt: "x", takenDownBy: "u" }, w.db);
    expect(await error()).toBe("taken_down");
    expect(w.livePages.files.size).toBe(0);
  });

  it("is refused for another brand's idea, whatever draft is named", async () => {
    const draft = await w.save(FERN, "spring", "One");
    expect(await publishBuiltPage(LUMEN, "spring", { draft, expectVersion: 0, origin: ORIGIN }, w.deps)).toMatchObject({ ok: false, status: 404 });
    expect(await restoreBuiltPage(LUMEN, "spring", { version: 1, expectVersion: 0, origin: ORIGIN }, w.deps)).toMatchObject({ ok: false, status: 404 });
    expect(await takeBuiltPageOffline(LUMEN, "spring", w.deps)).toMatchObject({ ok: false, status: 404 });
  });

  it("changes nothing when storage is down, and leaves no files behind", async () => {
    await w.live(FERN, "spring", "One");
    await w.save(FERN, "spring", "Two");
    w.livePages.failing.add("putFiles");
    await expect(w.publish(FERN, "spring")).rejects.toThrow("putFiles failed");
    expect(await w.page(FERN, "spring")).toMatchObject({ isLive: true, live: { number: 1 }, behind: null });
    expect(at("fernhill", "spring")).toContain("One");
    expect(w.livePages.files.size).toBe(1);
  });

  it("says so when the address didn't catch up, and Try again finishes it", async () => {
    await w.live(FERN, "spring", "One");
    await w.save(FERN, "spring", "Two");
    w.livePages.failing.add("writeHost");
    expect(await w.publish(FERN, "spring")).toMatchObject({ ok: true, value: { number: 2, behind: true } });
    expect(at("fernhill", "spring")).toContain("One");
    expect(await finishBuiltPage(FERN, "spring", w.deps)).toMatchObject({ ok: true, value: { behind: true } });
    w.livePages.failing.clear();
    expect(await finishBuiltPage(FERN, "spring", w.deps)).toMatchObject({ ok: true, value: { number: 2, behind: false } });
    expect(at("fernhill", "spring")).toContain("Two");
    expect((await w.page(FERN, "spring")).behind).toBeNull();
  });

  it("is live when only the answer of its write was lost, and leaves the files while nobody can tell", async () => {
    await w.save(FERN, "spring", "One");
    loseNextAnswer(w.db, async () => {});
    expect(await w.publish(FERN, "spring")).toMatchObject({ ok: true, value: { number: 1, behind: false } });
    expect(at("fernhill", "spring")).toContain("One");
  });

  it("stays live when the database runs its write again because the answer was lost", async () => {
    await w.live(FERN, "spring", "One");
    await w.save(FERN, "spring", "Two");
    w.db.answerLost = () => {};
    expect(await w.publish(FERN, "spring")).toMatchObject({ ok: true, value: { number: 2, behind: false } });
    expect(at("fernhill", "spring")).toContain("Two");
    expect((await w.page(FERN, "spring")).versions).toHaveLength(2);
    // The same for a restore.
    w.db.answerLost = () => {};
    expect(await restore(1, 2)).toMatchObject({ ok: true, value: { number: 3 } });
    expect(at("fernhill", "spring")).toContain("One");
  });

  it("never puts a page back that someone took offline before the answer was heard", async () => {
    await w.save(FERN, "spring", "One");
    w.db.answerLost = async () => {
      expect(await takeBuiltPageOffline(FERN, "spring", w.deps)).toMatchObject({ ok: true, value: { behind: false } });
    };
    expect(await w.publish(FERN, "spring")).toMatchObject({ ok: false, error: "publish_conflict" });
    expect(at("fernhill", "spring")).toBeNull();
    expect((await w.page(FERN, "spring")).versions).toHaveLength(1);
  });

  it("doesn't say it's live when it was taken offline as it went", async () => {
    await w.live(FERN, "spring", "One");
    await w.save(FERN, "spring", "Two");
    w.livePages.beforeWrite = async () => void (await takeBuiltPageOffline(FERN, "spring", w.deps));
    expect(await w.publish(FERN, "spring")).toMatchObject({ ok: false, error: "publish_conflict" });
    expect(at("fernhill", "spring")).toBeNull();
    expect(await w.page(FERN, "spring")).toMatchObject({ isLive: false, behind: null });
  });

  it("doesn't say it's live when it was taken down as it went", async () => {
    await w.save(FERN, "spring", "One");
    w.livePages.beforeWrite = () => putPageTakedown({ tenantId: "ten_fernhill", campaignId: "spring", reason: "scam", reportId: "r1", takenDownAt: "x", takenDownBy: "u" }, w.db);
    expect(await w.publish(FERN, "spring")).toMatchObject({ ok: false, error: "taken_down" });
    expect(await forTenant(FERN, w.db).campaigns.getById("spring")).toMatchObject({ idea: { status: "exploring" } });
  });

  it("says the draft changed, not that its files are gone, when an editor saves as it is read", async () => {
    await w.save(FERN, "spring", "One");
    const read = w.builtPages.read.bind(w.builtPages);
    let once = true;
    w.builtPages.read = async (owner, id) => {
      if (once) {
        once = false;
        await w.save(FERN, "spring", "Two");
      }
      return read(owner, id);
    };
    expect(await w.publish(FERN, "spring")).toMatchObject({ ok: false, status: 409, error: "draft_changed" });
  });

  it("leaves nothing public of an idea deleted while it went live", async () => {
    await w.save(FERN, "spring", "One");
    const put = w.livePages.putFiles.bind(w.livePages);
    w.livePages.putFiles = async (id, files) => {
      await put(id, files);
      await deleteLaunch(FERN, "spring", { builtPages: w.builtPages, livePages: w.livePages }, w.db, { put: async () => {} });
    };
    expect(await w.publish(FERN, "spring")).toMatchObject({ ok: false, status: 404 });
    expect(at("fernhill", "spring")).toBeNull();
    expect(w.livePages.files.size).toBe(0);
    expect(w.builtPages.zips.size).toBe(0);
  });

  it("never loses one of two ideas published at the same moment", async () => {
    await w.save(FERN, "spring", "Spring");
    await w.save(FERN, "fern", "Ferns");
    w.livePages.beforeWrite = () => w.publish(FERN, "fern");
    expect(await w.publish(FERN, "spring")).toMatchObject({ ok: true, value: { behind: false } });
    expect([at("fernhill", "spring"), at("fernhill", "fern")]).toEqual([expect.stringContaining("Spring"), expect.stringContaining("Ferns")]);
  });
});

describe("versions", () => {
  it("restore exactly the earlier files as a new version, and leave the draft as it is", async () => {
    await w.live(FERN, "spring", "One", { "a.css": "one" });
    await w.live(FERN, "spring", "Two", { "a.css": "two" });
    const draft = await w.save(FERN, "spring", "Three");
    expect(await restore(1, 2)).toMatchObject({ ok: true, value: { number: 3 } });
    expect([at("fernhill", "spring"), at("fernhill", "spring", "a.css")]).toEqual([expect.stringContaining("<h1>One</h1>"), "one"]);
    const page = await w.page(FERN, "spring");
    expect(page.versions!.map((v) => [v.number, v.title, v.restoredFrom])).toEqual([[3, "One", 1], [2, "Two", null], [1, "One", null]]);
    expect(page.draft!.id).toBe(draft);
  });

  it("aren't restored when one is live already, isn't there, or something else went live since", async () => {
    await w.live(FERN, "spring", "One");
    await w.live(FERN, "spring", "Two");
    expect(await restore(2, 2)).toMatchObject({ ok: false, error: "already_live" });
    expect(await restore(9, 2)).toMatchObject({ ok: false, status: 404, error: "version_not_found" });
    expect(await restore(1, 1)).toMatchObject({ ok: false, error: "publish_conflict" });
  });

  it("are checked again before they go live: one that asks for more than it may now stays an earlier one", async () => {
    await w.live(FERN, "spring", "One");
    await w.live(FERN, "spring", "Two");
    w.db.raw("launch_page_keys", "spring")!.keyId = "pk_new";
    expect(await restore(1, 2)).toMatchObject({ ok: false, status: 422, error: "checks_failed" });
    expect(at("fernhill", "spring")).toContain("Two");
  });

  it("keep the last 20 with their files, and a file two of them share as long as one is kept", async () => {
    for (let i = 1; i <= 3; i++) await w.live(FERN, "spring", `Page ${i}`);
    expect(await restore(1, 3)).toMatchObject({ ok: true });
    const [, , , first] = (await w.page(FERN, "spring")).versions!;
    for (let i = 5; i <= 23; i++) await w.live(FERN, "spring", `Page ${i}`);
    const page = await w.page(FERN, "spring");
    expect(page.versions!.map((v) => v.number)).toEqual(Array.from({ length: BUILT_PAGE_LIMITS.versions }, (_, i) => 23 - i));
    // Version 4 is version 1's files, so they are still there; 2's and 3's are gone.
    expect(zips()).toContain(first!.zip);
    expect(new Set(zips())).toEqual(new Set(page.versions!.map((v) => v.zip)));
    await w.live(FERN, "spring", "Page 24");
    expect(zips()).not.toContain(first!.zip);
  });

  it("says when a version's files are gone, and changes nothing", async () => {
    const one = await w.live(FERN, "spring", "One");
    await w.live(FERN, "spring", "Two");
    for (const k of [...w.builtPages.zips.keys()]) if (k.includes(one.versions![0]!.zip)) w.builtPages.zips.delete(k);
    expect(await restore(1, 2)).toMatchObject({ ok: false, status: 409, error: "files_gone" });
    expect(at("fernhill", "spring")).toContain("Two");
  });
});

describe("taking a page offline", () => {
  it("takes it off the address with its files, keeps every version, and a restore puts one back under a new number", async () => {
    await w.live(FERN, "spring", "One");
    await w.live(FERN, "fern", "Ferns");
    expect(await takeBuiltPageOffline(FERN, "spring", w.deps)).toMatchObject({ ok: true, value: { number: null, behind: false } });
    expect(at("fernhill", "spring")).toBeNull();
    expect(at("fernhill", "fern")).toContain("Ferns");
    expect(w.livePages.files.size).toBe(1);
    expect(await w.page(FERN, "spring")).toMatchObject({ isLive: false, live: null, behind: null, versions: [{ number: 1 }] });
    expect(await takeBuiltPageOffline(FERN, "spring", w.deps)).toMatchObject({ ok: false, status: 409, error: "not_live" });
    expect(await restore(1, 0)).toMatchObject({ ok: true, value: { number: 2 } });
    expect(at("fernhill", "spring")).toContain("One");
  });

  it("says it's done when two people do it at once", async () => {
    await w.live(FERN, "spring", "One");
    const page = await w.page(FERN, "spring");
    expect(await openPreview(FERN, "spring", { draft: page.draft!.id, origin: ORIGIN }, w.deps)).toMatchObject({ ok: true });
    const remove = w.livePages.removeFiles.bind(w.livePages);
    let once = true;
    w.livePages.removeFiles = async (id) => {
      if (once) {
        once = false;
        await takeBuiltPageOffline(FERN, "spring", w.deps);
      }
      return remove(id);
    };
    expect(await takeBuiltPageOffline(FERN, "spring", w.deps)).toMatchObject({ ok: true, value: { number: null, behind: false } });
    expect(await w.page(FERN, "spring")).toMatchObject({ isLive: false, live: null, preview: null, behind: null });
  });

  it("works for a brand that may no longer host", async () => {
    await w.live(FERN, "spring", "One");
    w.db.raw("tenants", "ten_fernhill")!.grantedFeatures = [];
    expect(await takeBuiltPageOffline(FERN, "spring", w.deps)).toMatchObject({ ok: true, value: { behind: false } });
    expect(at("fernhill", "spring")).toBeNull();
  });

  it("says when it couldn't be finished, and Try again finishes it, but never takes off a page published since", async () => {
    await w.live(FERN, "spring", "One");
    w.livePages.failing.add("writeHost");
    expect(await takeBuiltPageOffline(FERN, "spring", w.deps)).toMatchObject({ ok: true, value: { behind: true } });
    expect(at("fernhill", "spring")).toContain("One");
    w.livePages.failing.clear();
    expect(await finishBuiltPage(FERN, "spring", w.deps)).toMatchObject({ ok: true, value: { number: null, behind: false } });
    expect(at("fernhill", "spring")).toBeNull();
    expect(w.livePages.files.size).toBe(0);

    w.livePages.failing.add("writeHost");
    await restore(1, 0);
    await takeBuiltPageOffline(FERN, "spring", w.deps);
    w.livePages.failing.clear();
    // Someone publishes just before Try again reaches the record.
    const stale = await w.page(FERN, "spring");
    expect(stale).toMatchObject({ isLive: false });
    await w.publish(FERN, "spring");
    expect(await takeBuiltPageOffline(FERN, "spring", w.deps, { unfinished: true })).toMatchObject({ ok: true, value: { behind: false } });
    expect(at("fernhill", "spring")).toContain("One");
  });
});

describe("an idea that is deleted", () => {
  it("takes its page off the address first, and isn't deleted while that can't be done", async () => {
    await w.live(FERN, "spring", "One");
    const gone = () => deleteLaunch(FERN, "spring", { builtPages: w.builtPages, livePages: w.livePages }, w.db, { put: async () => {} });
    w.livePages.failing.add("writeHost");
    await expect(gone()).rejects.toThrow();
    expect(w.db.raw("campaigns", "spring")).toBeDefined();
    w.livePages.failing.clear();
    await gone();
    expect(at("fernhill", "spring")).toBeNull();
    expect([w.livePages.files.size, w.builtPages.zips.size, w.db.raw("built_pages", "spring")]).toEqual([0, 0, undefined]);
  });
});
