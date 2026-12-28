import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addPageReport, forTenant, getPageReport, getPageTakedown, keepAddress, newLiveId, newPreviewId, previewName, takeSiteAddress } from "@/lib/tenant";
import { openPreview } from "../built/preview";
import { FERN, LUMEN, ORIGIN, T0, World } from "../built/testing/world";
import { pageReportLists } from "./admin";
import { finishTakeDown, restoreTakenDownPage, takeDownPage } from "./service";

// A take down reaches a page built in an editor: off its brand's address, its preview closed, not
// published again until restored, and said when that can't be finished.

const OP = { userId: "u_op" };
let w: World;
let reportId: string;
const deps = () => ({ ...w.deps, nowMs: T0 });
const text = () => w.livePages.text("fernhill", "spring");
beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  w = new World();
  await w.live(FERN, "spring", "Spring");
  await w.live(FERN, "fern", "Ferns");
  await w.live(LUMEN, "ride", "Rides");
  reportId = (await addPageReport({ tenantId: "ten_fernhill", region: "eu", campaignId: "spring", reason: "scam", details: "", createdAt: "2026-06-01T10:00:00.000Z" }, w.db)).id;
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the list of reports", () => {
  it("links to the hosted page while it is live, and to nothing hosted once it's off", async () => {
    const hosted = async () => (await pageReportLists("https://app.example", deps())).open.map((r) => r.hosted);
    expect(await hosted()).toEqual(["https://fernhill.pages.example.com/spring/"]);
    const { takeBuiltPageOffline } = await import("../built/publish");
    await takeBuiltPageOffline(FERN, "spring", w.deps);
    expect(await hosted()).toEqual([null]);
  });

  it("says a page taken down may still show for as long as its address lists it, after a reload too", async () => {
    const down = async () => (await pageReportLists("https://app.example", deps())).down.map((r) => [r.behind, r.hosted]);
    w.livePages.failing.add("writeHost");
    await takeDownPage(OP, reportId, deps());
    expect(await down()).toEqual([[true, "https://fernhill.pages.example.com/spring/"]]);
    w.livePages.failing.add("readHost");
    expect((await down())[0]![0]).toBe(true);
    w.livePages.failing.clear();
    await finishTakeDown(OP, reportId, deps());
    expect(await down()).toEqual([[false, null]]);
  });

  it("says so too while a name the brand had before still shows it", async () => {
    await takeSiteAddress("ten_fernhill", { name: "ferns", expect: "fernhill", now: "2026-06-01T11:00:00.000Z" }, w.db);
    w.livePages.failing.add("writeHost");
    await takeDownPage(OP, reportId, deps());
    expect((await pageReportLists("https://app.example", deps())).down.map((r) => r.behind)).toEqual([true]);
  });
});

describe("a hosted page taken down", () => {
  it("leaves the address, closes its preview and stays off until it's restored, and nothing else moves", async () => {
    const [id, liveId] = [newPreviewId("ten_fernhill"), newLiveId("ten_fernhill")];
    await w.livePages.putFiles(liveId, new Map());
    await w.livePages.writeHost(previewName(id), { v: 1, tenant: "ten_fernhill", pages: { spring: { live: liveId } }, expiresAt: "2026-06-02T10:00:00.000Z" }, "0");
    await forTenant(FERN, w.db).builtPages.claim("spring", () => ({ preview: { id, liveId, zip: "bp_x", expiresAt: "2026-06-02T10:00:00.000Z" } }));
    expect(await takeDownPage(OP, reportId, deps())).toMatchObject({ ok: true, value: { state: "taken_down", behind: false } });
    expect(text()).toBeNull();
    expect(w.livePages.hosts.has(previewName(id))).toBe(false);
    expect(w.livePages.files.has(liveId)).toBe(false);
    expect([w.livePages.text("fernhill", "fern"), w.livePages.text("lumen", "ride")]).toEqual([expect.stringContaining("Ferns"), expect.stringContaining("Rides")]);
    await w.save(FERN, "spring", "Spring again");
    expect(await w.publish(FERN, "spring")).toMatchObject({ ok: false, error: "taken_down" });
    expect(await restoreTakenDownPage(OP, reportId, deps())).toMatchObject({ ok: true, value: { state: "restored", behind: false } });
    expect(text()).toContain("<h1>Spring</h1>");
  });

  it("closes a preview no record names any more, and says a page may still show while one is open", async () => {
    const draft = async () => (await w.page(FERN, "spring")).draft!.id;
    const open = async () => openPreview(FERN, "spring", { draft: await draft(), origin: ORIGIN }, w.deps);
    await open();
    await w.save(FERN, "spring", "Newer");
    // The newer one opens, and the one before it can't be closed.
    w.livePages.failing.add("removeHost");
    expect(await open()).toMatchObject({ ok: true });
    const previews = () => [...w.livePages.hosts.keys()].filter((name) => name.startsWith("preview-"));
    expect(previews()).toHaveLength(2);
    expect(await takeDownPage(OP, reportId, deps())).toMatchObject({ ok: true, value: { behind: true } });
    expect((await pageReportLists("https://app.example", deps())).down.map((r) => r.behind)).toEqual([true]);
    w.livePages.failing.clear();
    expect(await finishTakeDown(OP, reportId, deps())).toMatchObject({ ok: true, value: { behind: false } });
    expect(previews()).toEqual([]);
    expect((await pageReportLists("https://app.example", deps())).down.map((r) => r.behind)).toEqual([false]);
  });

  it("says when the address didn't follow, and Try again finishes it", async () => {
    w.livePages.failing.add("writeHost");
    expect(await takeDownPage(OP, reportId, deps())).toMatchObject({ ok: true, value: { behind: true } });
    expect(text()).toContain("Spring");
    expect(await finishTakeDown(OP, reportId, deps())).toMatchObject({ ok: true, value: { behind: true } });
    w.livePages.failing.clear();
    expect(await finishTakeDown(OP, reportId, deps())).toMatchObject({ ok: true, value: { behind: false } });
    expect(text()).toBeNull();
    expect(await finishTakeDown(OP, "nope", deps())).toMatchObject({ ok: false, status: 404 });
  });

  it("says so when someone put it back while it was taken down for another report", async () => {
    expect(await takeDownPage(OP, reportId, deps())).toMatchObject({ ok: true });
    const late = (await addPageReport({ tenantId: "ten_fernhill", region: "eu", campaignId: "spring", reason: "spam", details: "", createdAt: "2026-06-01T10:01:00.000Z" }, w.db)).id;
    w.livePages.beforeWrite = async () => void (await restoreTakenDownPage(OP, reportId, deps()));
    expect(await takeDownPage(OP, late, deps())).toMatchObject({ ok: false, status: 409, error: "not_taken_down" });
    expect(text()).toContain("<h1>Spring</h1>");
    expect([await getPageTakedown("ten_fernhill", "spring", w.db), (await getPageReport(reportId, w.db))?.state, (await getPageReport(late, w.db))?.state]).toEqual([null, "restored", "restored"]);
  });

  it("has the daily pass close a preview that couldn't be closed then", async () => {
    await w.save(FERN, "spring", "Newer");
    expect(await openPreview(FERN, "spring", { draft: (await w.page(FERN, "spring")).draft!.id, origin: ORIGIN }, w.deps)).toMatchObject({ ok: true });
    w.livePages.failing.add("removeHost");
    expect(await takeDownPage(OP, reportId, deps())).toMatchObject({ ok: true, value: { behind: true } });
    w.livePages.failing.clear();
    await keepAddress(FERN, T0 + 1, w.deps);
    expect([...w.livePages.hosts.keys()].filter((name) => name.startsWith("preview-"))).toEqual([]);
  });

  it("is taken down with the hosting switch off too: what was published is still out there", async () => {
    vi.stubEnv("SITES_HOSTING_ENABLED", "");
    expect(await takeDownPage(OP, reportId, deps())).toMatchObject({ ok: true, value: { behind: false } });
    expect(text()).toBeNull();
  });

  it("doesn't come back when its brand took it offline in the meantime", async () => {
    await takeDownPage(OP, reportId, deps());
    const { takeBuiltPageOffline } = await import("../built/publish");
    await takeBuiltPageOffline(FERN, "spring", w.deps);
    await restoreTakenDownPage(OP, reportId, deps());
    expect(text()).toBeNull();
  });
});
