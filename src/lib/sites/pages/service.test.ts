import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import type { PageCheck } from "@/lib/types/sitePage";
import { blockOf } from "../blocks/schema";
import { getSitePage, getSitePageVersion, listSitePageVersions, makeSitePage, publishSitePage, restoreSitePage, VERSIONS_LISTED } from "./service";

// An idea's page: made from the idea's words, published as numbered versions that never change,
// restored as a new version, and never reachable from another brand.

const A: TenantContext = { tenantId: "ten_fern", region: "us", source: "idtoken", userId: "usr_ana", role: "admin" };
const B: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_bo", role: "admin" };
const NOW = Date.parse("2026-12-15T10:00:00Z");
const brand = { id: "ten_fern", tenantName: "Fernhill Plants", look: { key: "paper" } } as unknown as Tenant;

function world(extra: Record<string, unknown> = {}): FakeFirestore {
  const db = new FakeFirestore();
  db.seed("campaigns", "sensor", {
    tenantId: "ten_fern",
    waitlistName: "Plants that tell you when they're thirsty",
    hideCounts: false,
    configurationStyleJson: {},
    createdAt: "2026-12-01T00:00:00Z",
    ...extra,
  });
  db.seed("campaigns", "updates", { tenantId: "ten_fern", waitlistName: "Investor updates", linkOnly: true, hideCounts: true, configurationStyleJson: {}, createdAt: "2026-12-01T00:00:00Z" });
  db.seed("campaigns", "theirs", { tenantId: "ten_other", waitlistName: "Theirs", hideCounts: false, configurationStyleJson: {}, createdAt: "2026-12-01T00:00:00Z" });
  return db;
}

const deps = (db: FakeFirestore, more: Record<string, unknown> = {}) => ({ db: db as unknown as FirestoreLike, controlDb: db as unknown as FirestoreLike, nowMs: NOW, tenant: brand, ...more });

describe("makeSitePage", () => {
  it("makes the page from the idea's words in the brand's look, with no live version", async () => {
    const db = world();
    const r = await makeSitePage(A, "sensor", deps(db));
    expect(r.ok).toBe(true);
    const page = await getSitePage(A, "sensor", { db: db as unknown as FirestoreLike });
    expect(page).toMatchObject({ campaignId: "sensor", liveVersion: null, draftChanged: true, createdBy: "usr_ana", createdAt: "2026-12-15T10:00:00.000Z" });
    expect(page?.draft.look).toBe("paper");
    expect(blockOf(page!.draft, "hero").heading).toBe("Plants that tell you when they're thirsty");
    expect(blockOf(page!.draft, "footer").line).toBe("Fernhill Plants");
  });

  it("keeps the checks it ran with the draft", async () => {
    const db = world();
    const advice: PageCheck = { code: "privacy", blockId: "footer", stops: false, message: "Add your own privacy policy." };
    await makeSitePage(A, "sensor", deps(db, { check: async () => [advice] }));
    expect((await getSitePage(A, "sensor", { db: db as unknown as FirestoreLike }))?.draftChecks).toEqual([advice]);
  });

  it("makes one page per idea", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    expect(await makeSitePage(A, "sensor", deps(db))).toMatchObject({ ok: false, status: 409, error: "page_exists" });
  });

  it("gives a link only list no page", async () => {
    expect(await makeSitePage(A, "updates", deps(world()))).toMatchObject({ ok: false, status: 409, error: "link_only" });
  });

  it("can't make a page for another brand's idea", async () => {
    const db = world();
    expect(await makeSitePage(A, "theirs", deps(db))).toMatchObject({ ok: false, status: 404, error: "not_found" });
    expect(db.raw("site_pages", "theirs")).toBeUndefined();
  });
});

describe("publishSitePage", () => {
  it("keeps the draft as version 1 and makes it live", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    const r = await publishSitePage(A, "sensor", deps(db, { expectVersion: 0 }));
    expect(r.ok && r.value.version).toMatchObject({ id: "sensor_v1", number: 1, publishedBy: "usr_ana", restoredFrom: null });
    expect(await getSitePage(A, "sensor", { db: db as unknown as FirestoreLike })).toMatchObject({ liveVersion: 1, liveSince: "2026-12-15T10:00:00.000Z", draftChanged: false });
  });

  it("numbers each publish and keeps when it first went live", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    await publishSitePage(A, "sensor", deps(db));
    const r = await publishSitePage(A, "sensor", deps(db, { nowMs: NOW + 60_000, expectVersion: 1 }));
    expect(r.ok && r.value.version.number).toBe(2);
    expect(await getSitePage(A, "sensor", { db: db as unknown as FirestoreLike })).toMatchObject({ liveVersion: 2, liveSince: "2026-12-15T10:00:00.000Z" });
  });

  it("answers 409 when someone published since the person looked", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    await publishSitePage(A, "sensor", deps(db, { expectVersion: 0 }));
    expect(await publishSitePage(A, "sensor", deps(db, { expectVersion: 0 }))).toMatchObject({ ok: false, status: 409, error: "publish_conflict" });
    expect(db.raw("site_page_versions", "sensor_v2")).toBeUndefined();
  });

  it("answers 409 when two publishes race for the same number", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    db.seed("site_page_versions", "sensor_v1", { tenantId: "ten_fern", campaignId: "sensor", number: 1 });
    expect(await publishSitePage(A, "sensor", deps(db))).toMatchObject({ ok: false, status: 409, error: "publish_conflict" });
  });

  it("refuses while a check stops Publish, and says which", async () => {
    const db = world();
    const stop: PageCheck = { code: "privacy", blockId: "footer", stops: true, message: "Add a privacy policy link first." };
    await makeSitePage(A, "sensor", deps(db));
    const r = await publishSitePage(A, "sensor", deps(db, { check: async () => [stop] }));
    expect(r).toMatchObject({ ok: false, status: 422, error: "checks_failed", detail: [stop] });
    expect(db.raw("site_page_versions", "sensor_v1")).toBeUndefined();
  });

  it("refuses to publish or restore while the page is taken down after a report", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    await publishSitePage(A, "sensor", deps(db));
    db.seed("page_takedowns", "ten_fern~sensor", { tenantId: "ten_fern", campaignId: "sensor", reason: "scam", takenDownAt: "2026-12-15T11:00:00Z", takenDownBy: "u_op" });
    expect(await publishSitePage(A, "sensor", deps(db))).toMatchObject({ ok: false, status: 409, error: "taken_down" });
    expect(await restoreSitePage(A, "sensor", 1, deps(db, { expectVersion: 1 }))).toMatchObject({ ok: false, status: 409 });
    expect(db.raw("site_page_versions", "sensor_v2")).toBeUndefined();
  });

  it("moves an exploring idea to Testing once it is live", async () => {
    const db = world({ idea: { status: "exploring" } });
    await makeSitePage(A, "sensor", deps(db));
    const r = await publishSitePage(A, "sensor", deps(db));
    expect(r.ok && r.value.movedToTesting).toBe(true);
    expect((db.raw("campaigns", "sensor")?.idea as { status?: string }).status).toBe("testing");
  });

  it("leaves any other status alone", async () => {
    const db = world({ idea: { status: "validated" } });
    await makeSitePage(A, "sensor", deps(db));
    const r = await publishSitePage(A, "sensor", deps(db));
    expect(r.ok && r.value.movedToTesting).toBe(false);
    expect((db.raw("campaigns", "sensor")?.idea as { status?: string }).status).toBe("validated");
  });

  it("answers no_page before Make a page", async () => {
    expect(await publishSitePage(A, "sensor", deps(world()))).toMatchObject({ ok: false, status: 404, error: "no_page" });
  });
});

describe("restoreSitePage", () => {
  async function twoVersions(db: FakeFirestore) {
    await makeSitePage(A, "sensor", deps(db));
    await publishSitePage(A, "sensor", deps(db));
    const page = structuredClone(db.raw("site_pages", "sensor")) as { draft: { blocks: Array<Record<string, unknown>> } };
    page.draft.blocks[0] = { ...page.draft.blocks[0], heading: "Second words" };
    db.seed("site_pages", "sensor", page as Record<string, unknown>);
    await publishSitePage(A, "sensor", deps(db));
  }

  it("makes an earlier version live as a new version, and makes it the draft", async () => {
    const db = world();
    await twoVersions(db);
    const r = await restoreSitePage(A, "sensor", 1, deps(db, { expectVersion: 2 }));
    expect(r.ok && r.value.version).toMatchObject({ number: 3, restoredFrom: 1 });
    const page = await getSitePage(A, "sensor", { db: db as unknown as FirestoreLike });
    expect(page?.liveVersion).toBe(3);
    expect(blockOf(page!.draft, "hero").heading).toBe("Plants that tell you when they're thirsty");
    expect(blockOf((await getSitePageVersion(A, "sensor", 2, { db: db as unknown as FirestoreLike }))!.draft, "hero").heading).toBe("Second words");
  });

  it("refuses the live version, a version that isn't there, and a stale view", async () => {
    const db = world();
    await twoVersions(db);
    expect(await restoreSitePage(A, "sensor", 2, deps(db))).toMatchObject({ ok: false, status: 409, error: "already_live" });
    expect(await restoreSitePage(A, "sensor", 9, deps(db))).toMatchObject({ ok: false, status: 404, error: "version_not_found" });
    expect(await restoreSitePage(A, "sensor", 1, deps(db, { expectVersion: 1 }))).toMatchObject({ ok: false, status: 409, error: "publish_conflict" });
  });

  it("runs the checks again before it goes live", async () => {
    const db = world();
    await twoVersions(db);
    const stop: PageCheck = { code: "privacy", blockId: "footer", stops: true, message: "Add a privacy policy link first." };
    expect(await restoreSitePage(A, "sensor", 1, deps(db, { check: async () => [stop] }))).toMatchObject({ ok: false, status: 422, error: "checks_failed" });
  });
});

describe("two brands", () => {
  it("one can't read, publish or restore the other's page", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    await publishSitePage(A, "sensor", deps(db));
    const fdb = db as unknown as FirestoreLike;
    expect(await getSitePage(B, "sensor", { db: fdb })).toBeNull();
    expect(await getSitePageVersion(B, "sensor", 1, { db: fdb })).toBeNull();
    expect(await listSitePageVersions(B, "sensor", { db: fdb })).toEqual([]);
    expect(await publishSitePage(B, "sensor", deps(db))).toMatchObject({ ok: false, status: 404 });
    expect(await restoreSitePage(B, "sensor", 1, deps(db))).toMatchObject({ ok: false, status: 404 });
    expect(db.raw("site_pages", "sensor")?.liveVersion).toBe(1);
  });
});

describe("listSitePageVersions", () => {
  it("lists newest first, at most the limit, without the words", async () => {
    const db = world();
    for (let n = 1; n <= VERSIONS_LISTED + 2; n++) db.seed("site_page_versions", `sensor_v${n}`, { tenantId: "ten_fern", campaignId: "sensor", number: n, publishedAt: "2026-12-15T10:00:00Z", publishedBy: "usr_ana", draft: {} });
    const list = await listSitePageVersions(A, "sensor", { db: db as unknown as FirestoreLike });
    expect(list).toHaveLength(VERSIONS_LISTED);
    expect(list[0]).toEqual({ number: VERSIONS_LISTED + 2, publishedAt: "2026-12-15T10:00:00Z", publishedBy: "usr_ana", restoredFrom: null });
  });
});
