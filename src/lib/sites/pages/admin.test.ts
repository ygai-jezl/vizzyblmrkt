import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { PageCheck } from "@/lib/types/sitePage";
import type { Tenant } from "@/lib/types/tenant";
import { DRAFT_BODY_LIMIT, handleGetSitePage, handleGetSitePageVersion, handleMakeSitePage, handlePublishSitePage, handleRestoreSitePage, handleSaveSitePageDraft, pageAddress, previewAddress, type SitePageVersionView } from "./admin";
import type { PageDraft } from "../blocks/schema";
import { FULL_PAGE_PICTURE_IDS, fullPage } from "../blocks/testing/fullPage";

// An idea page's admin APIs: origin, switches, sign-in, admins for changes, and only this brand's idea.

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const member = { ...admin, userId: "usr_member", role: "member" };
const other = { ...admin, tenantId: "ten_B" };
const NOW = Date.parse("2026-12-15T10:00:00Z");
const tenant = { id: "ten_A", tenantName: "Fernhill Plants" } as unknown as Tenant;

const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("https://yougrow.test/api/admin/campaigns/sensor/site-page", {
    method,
    headers: { host: "yougrow.test", "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

function world(checks: PageCheck[] = []) {
  const db = new FakeFirestore();
  const base = { hideCounts: false, configurationStyleJson: {}, createdAt: "2026-12-01T00:00:00Z" };
  db.seed("campaigns", "sensor", { tenantId: "ten_A", waitlistName: "Fernhill Sensor", ...base, idea: { status: "exploring" } });
  db.seed("campaigns", "updates", { tenantId: "ten_A", waitlistName: "Investor updates", linkOnly: true, ...base });
  db.seed("campaigns", "theirs", { tenantId: "ten_B", waitlistName: "Theirs", ...base });
  return { db, deps: { db: db as unknown as FirestoreLike, controlDb: db as unknown as FirestoreLike, nowMs: NOW, tenant, check: async () => checks } };
}

const on = () => {
  for (const n of ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED"]) vi.stubEnv(n, "true");
};
type Body = { error?: string; page?: { liveVersion: number | null; versions: Array<{ number: number }>; exploring: boolean; checks: PageCheck[] } | null; version?: number; movedToTesting?: boolean; checks?: PageCheck[] };
const body = async (res: Response) => (await res.json()) as Body;

beforeEach(() => {
  vi.clearAllMocks();
  on();
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("the gate", () => {
  it("is 404 with publishing off, and Make a page is 404 with the editor off", async () => {
    const { deps } = world();
    vi.stubEnv("SITES_PUBLISH_ENABLED", "");
    expect((await handleGetSitePage(req("GET"), "sensor", deps)).status).toBe(404);
    vi.stubEnv("SITES_PUBLISH_ENABLED", "true");
    vi.stubEnv("SITES_EDITOR_ENABLED", "");
    expect((await handleMakeSitePage(req("POST"), "sensor", deps)).status).toBe(404);
    expect((await handleGetSitePage(req("GET"), "sensor", deps)).status).toBe(200);
  });

  it("is 401 signed out, and refuses a cross-site request", async () => {
    const { deps } = world();
    session.getAdminContext.mockResolvedValue(null);
    expect((await handleGetSitePage(req("GET"), "sensor", deps)).status).toBe(401);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await handleMakeSitePage(req("POST", undefined, { origin: "https://evil.test" }), "sensor", deps)).status).toBe(403);
  });

  it("lets a member look but not make, publish or restore", async () => {
    const { deps } = world();
    session.getAdminContext.mockResolvedValue(member);
    expect((await handleGetSitePage(req("GET"), "sensor", deps)).status).toBe(200);
    expect((await handleMakeSitePage(req("POST"), "sensor", deps)).status).toBe(403);
    expect((await handlePublishSitePage(req("POST", { expectVersion: 0 }), "sensor", deps)).status).toBe(403);
    expect((await handleRestoreSitePage(req("POST", { version: 1, expectVersion: 1 }), "sensor", deps)).status).toBe(403);
  });

  it("is 404 for another brand's idea, and 409 for a link only list", async () => {
    const { db, deps } = world();
    expect(await body(await handleMakeSitePage(req("POST"), "theirs", deps))).toEqual({ error: "not_found" });
    expect(db.raw("site_pages", "theirs")).toBeUndefined();
    session.getAdminContext.mockResolvedValue(other);
    expect((await handleGetSitePage(req("GET"), "sensor", deps)).status).toBe(404);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await handleMakeSitePage(req("POST"), "updates", deps)).status).toBe(409);
  });
});

describe("make, publish and restore", () => {
  it("makes the page, then answers it with no live version", async () => {
    const { deps } = world();
    expect(await body(await handleGetSitePage(req("GET"), "sensor", deps))).toEqual({ page: null });
    const made = await handleMakeSitePage(req("POST"), "sensor", deps);
    expect(made.status).toBe(201);
    expect((await body(made)).page).toMatchObject({ liveVersion: null, versions: [], exploring: true });
    expect((await handleMakeSitePage(req("POST"), "sensor", deps)).status).toBe(409);
  });

  it("publishes version 1, moving an exploring idea to Testing, then refuses a stale view", async () => {
    const { db, deps } = world();
    await handleMakeSitePage(req("POST"), "sensor", deps);
    const res = await body(await handlePublishSitePage(req("POST", { expectVersion: 0 }), "sensor", deps));
    expect(res).toMatchObject({ version: 1, movedToTesting: true, page: { liveVersion: 1, exploring: false, versions: [{ number: 1 }] } });
    expect((db.raw("campaigns", "sensor")?.idea as { status: string }).status).toBe("testing");
    const stale = await handlePublishSitePage(req("POST", { expectVersion: 0 }), "sensor", deps);
    expect(stale.status).toBe(409);
    expect(await body(stale)).toEqual({ error: "publish_conflict" });
  });

  it("answers 422 with the checks when one stops Publish", async () => {
    const stop: PageCheck = { code: "privacy", blockId: "footer", stops: true, message: "Add your privacy policy link in Settings › Sending first: every page we host links to it." };
    const { deps } = world([stop]);
    await handleMakeSitePage(req("POST"), "sensor", deps);
    const res = await handlePublishSitePage(req("POST", { expectVersion: 0 }), "sensor", deps);
    expect(res.status).toBe(422);
    expect(await body(res)).toEqual({ error: "checks_failed", checks: [stop] });
  });

  it("restores an earlier version as a new one", async () => {
    const { deps } = world();
    await handleMakeSitePage(req("POST"), "sensor", deps);
    await handlePublishSitePage(req("POST", { expectVersion: 0 }), "sensor", deps);
    await handlePublishSitePage(req("POST", { expectVersion: 1 }), "sensor", deps);
    const res = await body(await handleRestoreSitePage(req("POST", { version: 1, expectVersion: 2 }), "sensor", deps));
    expect(res).toMatchObject({ version: 3, page: { liveVersion: 3 } });
  });

  it("refuses a body it doesn't expect", async () => {
    const { deps } = world();
    expect((await handlePublishSitePage(req("POST", { expectVersion: -1 }), "sensor", deps)).status).toBe(400);
    expect((await handleRestoreSitePage(req("POST", { version: 1 }), "sensor", deps)).status).toBe(400);
  });
});

describe("saving the draft", () => {
  type Saved = { error?: string; saved?: { updatedAt: string; checks: PageCheck[]; draftChanged: boolean }; issues?: unknown };
  async function made() {
    const w = world();
    const res = (await (await handleMakeSitePage(req("POST"), "sensor", w.deps)).json()) as { page: { draft: PageDraft; updatedAt: string } };
    return { ...w, draft: res.page.draft, updatedAt: res.page.updatedAt };
  }
  const put = (body: unknown, headers: Record<string, string> = {}) => req("PUT", body, headers);

  it("saves for an admin and answers when, the checks and whether it differs from live", async () => {
    const { db, deps, draft, updatedAt } = await made();
    const next = { ...draft, look: "dark" as const };
    const res = await handleSaveSitePageDraft(put({ draft: next, expectUpdatedAt: updatedAt }), "sensor", { ...deps, nowMs: NOW + 1_000 });
    expect(res.status).toBe(200);
    expect((await res.json()) as Saved).toEqual({ saved: { updatedAt: "2026-12-15T10:00:01.000Z", checks: [], draftChanged: true } });
    expect((db.raw("site_pages", "sensor")?.draft as PageDraft).look).toBe("dark");
  });

  it("is 404 with the editor off, 403 for a member and for a cross-site request, 401 signed out", async () => {
    const { deps, draft, updatedAt } = await made();
    const body = { draft, expectUpdatedAt: updatedAt };
    vi.stubEnv("SITES_EDITOR_ENABLED", "");
    expect((await handleSaveSitePageDraft(put(body), "sensor", deps)).status).toBe(404);
    vi.stubEnv("SITES_EDITOR_ENABLED", "true");
    session.getAdminContext.mockResolvedValue(member);
    expect((await handleSaveSitePageDraft(put(body), "sensor", deps)).status).toBe(403);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await handleSaveSitePageDraft(put(body, { origin: "https://evil.test" }), "sensor", deps)).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await handleSaveSitePageDraft(put(body), "sensor", deps)).status).toBe(401);
  });

  it("is 404 for another brand's idea and 409 for a link only list", async () => {
    const { deps, draft, updatedAt } = await made();
    expect((await handleSaveSitePageDraft(put({ draft, expectUpdatedAt: updatedAt }), "theirs", deps)).status).toBe(404);
    session.getAdminContext.mockResolvedValue(other);
    expect((await handleSaveSitePageDraft(put({ draft, expectUpdatedAt: updatedAt }), "sensor", deps)).status).toBe(404);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await handleSaveSitePageDraft(put({ draft, expectUpdatedAt: updatedAt }), "updates", deps)).status).toBe(409);
  });

  it("answers 409 draft_changed for a stale save", async () => {
    const { deps, draft, updatedAt } = await made();
    await handleSaveSitePageDraft(put({ draft, expectUpdatedAt: updatedAt }), "sensor", { ...deps, nowMs: NOW + 1_000 });
    const stale = await handleSaveSitePageDraft(put({ draft, expectUpdatedAt: updatedAt }), "sensor", { ...deps, nowMs: NOW + 2_000 });
    expect(stale.status).toBe(409);
    expect((await stale.json()) as Saved).toEqual({ error: "draft_changed" });
  });

  it("refuses to publish or restore a draft changed since the person saw it", async () => {
    const { deps, draft, updatedAt } = await made();
    await handleSaveSitePageDraft(put({ draft, expectUpdatedAt: updatedAt }), "sensor", { ...deps, nowMs: NOW + 1_000 });
    const publish = await handlePublishSitePage(req("POST", { expectVersion: 0, expectUpdatedAt: updatedAt }), "sensor", { ...deps, nowMs: NOW + 2_000 });
    expect(publish.status).toBe(409);
    expect((await publish.json()) as Saved).toEqual({ error: "draft_changed" });
    await handlePublishSitePage(req("POST", { expectVersion: 0 }), "sensor", { ...deps, nowMs: NOW + 3_000 });
    await handlePublishSitePage(req("POST", { expectVersion: 1 }), "sensor", { ...deps, nowMs: NOW + 4_000 });
    const seenBeforeV2 = new Date(NOW + 3_000).toISOString();
    const restore = await handleRestoreSitePage(req("POST", { version: 1, expectVersion: 2, expectUpdatedAt: seenBeforeV2 }), "sensor", { ...deps, nowMs: NOW + 5_000 });
    expect(restore.status).toBe(409);
    expect((await restore.json()) as Saved).toEqual({ error: "draft_changed" });
  });

  it("answers 400 with where for a draft that won't save, and refuses a body it doesn't expect or one too big", async () => {
    const { deps, draft, updatedAt } = await made();
    const bad = { ...draft, blocks: draft.blocks.map((b) => (b.kind === "footer" ? { ...b, contact: "javascript:alert(1)" } : b)) };
    const res = await handleSaveSitePageDraft(put({ draft: bad, expectUpdatedAt: updatedAt }), "sensor", deps);
    expect(res.status).toBe(400);
    expect((await res.json()) as Saved).toEqual({ error: "invalid_draft", issues: [{ path: "blocks.5.contact", problem: "link_not_safe" }] });
    expect((await handleSaveSitePageDraft(put({ draft }), "sensor", deps)).status).toBe(400);
    expect((await handleSaveSitePageDraft(put({ draft, expectUpdatedAt: updatedAt, extra: 1 }), "sensor", deps)).status).toBe(400);
    const huge = new Request("https://yougrow.test/api/admin/campaigns/sensor/site-page/draft", {
      method: "PUT",
      headers: { host: "yougrow.test", "content-type": "application/json" },
      body: JSON.stringify({ draft, expectUpdatedAt: updatedAt, pad: "x".repeat(DRAFT_BODY_LIMIT) }),
    });
    expect((await handleSaveSitePageDraft(huge, "sensor", deps)).status).toBe(413);
  });

  it("takes a full page with every block at its limits, with room to spare, saved with the full editor on", async () => {
    vi.stubEnv("SITES_FULL_EDITOR_ENABLED", "true");
    const { deps, updatedAt } = await made();
    const draft = fullPage("paper");
    const body = JSON.stringify({ draft, expectUpdatedAt: updatedAt });
    // Under half the limit, so a page with pictures' descriptions and longer words still fits.
    expect(body.length).toBeLessThan(DRAFT_BODY_LIMIT / 2);
    const res = await handleSaveSitePageDraft(put({ draft, expectUpdatedAt: updatedAt }), "sensor", deps);
    expect(res.status).toBe(200);
  });
});

describe("looking at a version", () => {
  const view = (n: string, deps: ReturnType<typeof world>["deps"]) => handleGetSitePageVersion(req("GET"), "sensor", n, deps);
  /** Version 1 holds the full page: the Hero's picture is still there, the Image band's was deleted. */
  async function published(page: PageDraft = fullPage("paper")) {
    vi.stubEnv("SITES_FULL_EDITOR_ENABLED", "true");
    const w = world();
    w.db.seed("brand_assets", FULL_PAGE_PICTURE_IDS.hero, { tenantId: "ten_A", category: "page", filename: "fern.jpg", mimeType: "image/jpeg", title: "Fern", byteSize: 240_000, width: 1600, height: 900, createdAt: "2026-12-10T00:00:00.000Z" });
    const made = (await (await handleMakeSitePage(req("POST"), "sensor", w.deps)).json()) as { page: { updatedAt: string } };
    await handleSaveSitePageDraft(req("PUT", { draft: page, expectUpdatedAt: made.page.updatedAt }), "sensor", w.deps);
    await handlePublishSitePage(req("POST", { expectVersion: 0 }), "sensor", w.deps);
    return w;
  }

  it("counts a hidden Image band's deleted picture as nothing missed", async () => {
    const page = fullPage("paper");
    const { deps } = await published({ ...page, blocks: page.blocks.map((b) => (b.kind === "image_band" ? { ...b, hidden: true } : b)) } as PageDraft);
    const out = ((await (await view("1", deps)).json()) as { version: SitePageVersionView }).version;
    expect(out.gonePictures).toBe(0);
  });

  it("answers one version's words, the pictures still there, and how many are gone", async () => {
    const { deps } = await published();
    const res = await view("1", deps);
    expect(res.status).toBe(200);
    const out = ((await res.json()) as { version: SitePageVersionView }).version;
    expect(out).toMatchObject({ number: 1, publishedAt: "2026-12-15T10:00:00.000Z", restoredFrom: null, draftedByVizzy: false, gonePictures: 1 });
    expect(out.draft).toEqual(fullPage("paper"));
    expect(Object.keys(out.pictures)).toEqual([FULL_PAGE_PICTURE_IDS.hero]);
    expect(out.pictures[FULL_PAGE_PICTURE_IDS.hero]).toEqual({ src: "/api/brand-asset/page/ten_A/fern.jpg", width: 1600, height: 900, byteSize: 240_000 });
  });

  it("says on the page itself which of the draft's pictures are surely gone", async () => {
    const { deps } = await published();
    const out = (await (await handleGetSitePage(req("GET"), "sensor", deps)).json()) as { page: { pictures: Record<string, unknown>; gonePictures: string[] } };
    expect(Object.keys(out.page.pictures)).toEqual([FULL_PAGE_PICTURE_IDS.hero]);
    expect(out.page.gonePictures).toEqual([FULL_PAGE_PICTURE_IDS.band]);
  });

  it("lets a member look", async () => {
    const { deps } = await published();
    session.getAdminContext.mockResolvedValue(member);
    expect((await view("1", deps)).status).toBe(200);
  });

  it("is 404 with the full editor off, 401 signed out, and refuses a cross-site request", async () => {
    const { deps } = await published();
    vi.stubEnv("SITES_FULL_EDITOR_ENABLED", "");
    expect((await view("1", deps)).status).toBe(404);
    vi.stubEnv("SITES_FULL_EDITOR_ENABLED", "true");
    session.getAdminContext.mockResolvedValue(null);
    expect((await view("1", deps)).status).toBe(401);
    session.getAdminContext.mockResolvedValue(admin);
    expect((await handleGetSitePageVersion(req("GET", undefined, { origin: "https://evil.test" }), "sensor", "1", deps)).status).toBe(403);
  });

  it("is 404 for a number that isn't a version, another brand's idea, or another brand's version", async () => {
    const { db, deps } = await published();
    for (const n of ["0", "2", "-1", "1.5", "01", "abc", "1e3", "9999999999"]) expect(await body(await view(n, deps))).toEqual({ error: "version_not_found" });
    session.getAdminContext.mockResolvedValue(other);
    expect(await body(await view("1", deps))).toEqual({ error: "not_found" });
    session.getAdminContext.mockResolvedValue(admin);
    // A version kept under this idea's id for another brand is never read.
    db.seed("site_page_versions", "theirs_v1", { tenantId: "ten_B", campaignId: "theirs", number: 1, draft: fullPage("paper"), checks: [], publishedAt: "2026-12-01T00:00:00Z", publishedBy: null, restoredFrom: null });
    expect((await handleGetSitePageVersion(req("GET"), "theirs", "1", deps)).status).toBe(404);
    db.seed("site_page_versions", "sensor_v7", { tenantId: "ten_B", campaignId: "sensor", number: 7, draft: fullPage("paper"), checks: [], publishedAt: "2026-12-01T00:00:00Z", publishedBy: null, restoredFrom: null });
    expect(await body(await view("7", deps))).toEqual({ error: "version_not_found" });
  });
});

describe("addresses", () => {
  it("carry ?t= so the shared host finds the brand", () => {
    expect(pageAddress("https://app.yougrow.test/", "ten_A", "sensor")).toBe("https://app.yougrow.test/waitlist/sensor?t=ten_A");
    expect(previewAddress("https://app.yougrow.test", "ten_A", "sensor")).toBe("https://app.yougrow.test/waitlist/sensor/preview?t=ten_A");
  });
});
