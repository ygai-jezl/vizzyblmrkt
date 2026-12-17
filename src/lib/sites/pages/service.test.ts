import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import type { PageCheck } from "@/lib/types/sitePage";
import { BLOCK_LIMITS, blockOf, findBlock, type PageDraft } from "../blocks/schema";
import { getSitePage, getSitePageVersion, listSitePageVersions, makeSitePage, publishSitePage, restoreSitePage, sameDraft, saveSitePageDraft, VERSIONS_LISTED } from "./service";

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

const deps = <M extends Record<string, unknown> = Record<string, never>>(db: FakeFirestore, more: M = {} as M) => ({ db: db as unknown as FirestoreLike, controlDb: db as unknown as FirestoreLike, nowMs: NOW, tenant: brand, ...more });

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

  it("answers 409 when the draft changed since the person saw it, and keeps no version", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    const seen = (await getSitePage(A, "sensor", { db: db as unknown as FirestoreLike }))!;
    const other = { ...seen.draft, blocks: seen.draft.blocks.map((b) => (b.kind === "hero" ? { ...b, heading: "From another tab" } : b)) } as PageDraft;
    await saveSitePageDraft(A, "sensor", other, deps(db, { nowMs: NOW + 1_000, expectUpdatedAt: seen.updatedAt }));
    const r = await publishSitePage(A, "sensor", deps(db, { nowMs: NOW + 2_000, expectVersion: 0, expectUpdatedAt: seen.updatedAt }));
    expect(r).toMatchObject({ ok: false, status: 409, error: "draft_changed" });
    expect(db.raw("site_page_versions", "sensor_v1")).toBeUndefined();
    const fresh = (await getSitePage(A, "sensor", { db: db as unknown as FirestoreLike }))!;
    expect(await publishSitePage(A, "sensor", deps(db, { nowMs: NOW + 3_000, expectVersion: 0, expectUpdatedAt: fresh.updatedAt }))).toMatchObject({ ok: true });
  });

  it("keeps a draft saved while the publish was on its way, and says it differs from live", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    const seen = (await getSitePage(A, "sensor", { db: db as unknown as FirestoreLike }))!;
    const other = { ...seen.draft, blocks: seen.draft.blocks.map((b) => (b.kind === "hero" ? { ...b, heading: "Saved mid publish" } : b)) } as PageDraft;
    // The checks run between the publish's read and its write: a save from another tab lands there.
    const check = async () => {
      await saveSitePageDraft(A, "sensor", other, deps(db, { nowMs: NOW + 1_000, expectUpdatedAt: seen.updatedAt }));
      return [] as PageCheck[];
    };
    const r = await publishSitePage(A, "sensor", deps(db, { nowMs: NOW + 2_000, expectVersion: 0, expectUpdatedAt: seen.updatedAt, check }));
    expect(r.ok && blockOf(r.value.version.draft, "hero").heading).toBe("Plants that tell you when they're thirsty");
    const page = (await getSitePage(A, "sensor", { db: db as unknown as FirestoreLike }))!;
    expect(blockOf(page.draft, "hero").heading).toBe("Saved mid publish");
    expect(page).toMatchObject({ liveVersion: 1, draftChanged: true, updatedAt: "2026-12-15T10:00:02.000Z" });
    expect(r.ok && r.value.page).toMatchObject({ liveVersion: 1, draftChanged: true });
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

  it("carries a version's drafted by Vizzy mark to the draft it restores, and clears it for one Vizzy didn't draft", async () => {
    const db = world();
    await twoVersions(db);
    const v2 = db.raw("site_page_versions", "sensor_v2") as Record<string, unknown>;
    db.seed("site_page_versions", "sensor_v2", { ...v2, draftedBy: "vizzy" });
    // v2 is live: restore v1 (not Vizzy's), then v2 again.
    await restoreSitePage(A, "sensor", 1, deps(db));
    expect((await getSitePage(A, "sensor", { db: db as unknown as FirestoreLike }))?.draftBy ?? null).toBeNull();
    await restoreSitePage(A, "sensor", 2, deps(db));
    expect((await getSitePage(A, "sensor", { db: db as unknown as FirestoreLike }))?.draftBy).toBe("vizzy");
    expect((await getSitePageVersion(A, "sensor", 4, { db: db as unknown as FirestoreLike }))?.draftedBy).toBe("vizzy");
  });

  it("refuses the live version, a version that isn't there, and a stale view", async () => {
    const db = world();
    await twoVersions(db);
    expect(await restoreSitePage(A, "sensor", 2, deps(db))).toMatchObject({ ok: false, status: 409, error: "already_live" });
    expect(await restoreSitePage(A, "sensor", 9, deps(db))).toMatchObject({ ok: false, status: 404, error: "version_not_found" });
    expect(await restoreSitePage(A, "sensor", 1, deps(db, { expectVersion: 1 }))).toMatchObject({ ok: false, status: 409, error: "publish_conflict" });
  });

  it("refuses when the draft changed since the person saw it", async () => {
    const db = world();
    await twoVersions(db);
    const r = await restoreSitePage(A, "sensor", 1, deps(db, { expectVersion: 2, expectUpdatedAt: "2026-12-15T09:00:00.000Z" }));
    expect(r).toMatchObject({ ok: false, status: 409, error: "draft_changed" });
    expect(db.raw("site_page_versions", "sensor_v3")).toBeUndefined();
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
    expect(list[0]).toEqual({ number: VERSIONS_LISTED + 2, publishedAt: "2026-12-15T10:00:00Z", publishedBy: "usr_ana", restoredFrom: null, draftedByVizzy: false });
  });
});

describe("saveSitePageDraft", () => {
  const fdb = (db: FakeFirestore) => db as unknown as FirestoreLike;
  async function made(db: FakeFirestore): Promise<{ draft: PageDraft; updatedAt: string }> {
    await makeSitePage(A, "sensor", deps(db));
    const page = (await getSitePage(A, "sensor", { db: fdb(db) }))!;
    return { draft: page.draft, updatedAt: page.updatedAt };
  }
  /** The draft with one block's fields changed. */
  const change = (draft: PageDraft, kind: string, fields: Record<string, unknown>): PageDraft => ({
    ...draft,
    blocks: draft.blocks.map((b) => (b.kind === kind ? ({ ...b, ...fields } as typeof b) : b)),
  });
  const later = (ms: number) => ({ nowMs: NOW + ms });

  it("saves the words, which blocks show and the look, and says when", async () => {
    const db = world();
    const { draft, updatedAt } = await made(db);
    const next = change(change({ ...draft, look: "friendly" }, "hero", { heading: "Know when to water" }), "count", { hidden: true });
    const r = await saveSitePageDraft(A, "sensor", next, deps(db, { ...later(5_000), expectUpdatedAt: updatedAt }));
    expect(r).toEqual({ ok: true, value: { updatedAt: "2026-12-15T10:00:05.000Z", draftChecks: [], draftChanged: true } });
    const page = await getSitePage(A, "sensor", { db: fdb(db) });
    expect(page?.draft.look).toBe("friendly");
    expect(blockOf(page!.draft, "hero").heading).toBe("Know when to water");
    expect(findBlock(page!.draft, "count")!.hidden).toBe(true);
    expect(page).toMatchObject({ updatedAt: "2026-12-15T10:00:05.000Z", updatedBy: "usr_ana" });
  });

  it("shows a hidden block again", async () => {
    const db = world();
    const { draft, updatedAt } = await made(db);
    const hidden = await saveSitePageDraft(A, "sensor", change(draft, "proof", { hidden: true }), deps(db, { ...later(1_000), expectUpdatedAt: updatedAt }));
    const shown = await saveSitePageDraft(A, "sensor", change(draft, "proof", { hidden: false }), deps(db, { ...later(2_000), expectUpdatedAt: hidden.ok ? hidden.value.updatedAt : "" }));
    expect(shown.ok).toBe(true);
    expect(findBlock((await getSitePage(A, "sensor", { db: fdb(db) }))!.draft, "proof")!.hidden).toBe(false);
  });

  it("answers 409 when the draft changed since the person saw it, and writes nothing", async () => {
    const db = world();
    const { draft, updatedAt } = await made(db);
    await saveSitePageDraft(A, "sensor", change(draft, "hero", { heading: "From the first tab" }), deps(db, { ...later(1_000), expectUpdatedAt: updatedAt }));
    const second = await saveSitePageDraft(A, "sensor", change(draft, "hero", { heading: "From the second tab" }), deps(db, { ...later(2_000), expectUpdatedAt: updatedAt }));
    expect(second).toMatchObject({ ok: false, status: 409, error: "draft_changed" });
    expect(blockOf((await getSitePage(A, "sensor", { db: fdb(db) }))!.draft, "hero").heading).toBe("From the first tab");
  });

  it("answers 409 after a publish since, so a save never lands on a page the person hasn't seen", async () => {
    const db = world();
    const { draft, updatedAt } = await made(db);
    await publishSitePage(A, "sensor", deps(db, later(1_000)));
    expect(await saveSitePageDraft(A, "sensor", draft, deps(db, { ...later(2_000), expectUpdatedAt: updatedAt }))).toMatchObject({ ok: false, status: 409, error: "draft_changed" });
  });

  it("keeps every word as plain text: markup stays text, controls go, one line fields stay one line", async () => {
    const db = world();
    const { draft, updatedAt } = await made(db);
    const next = change(draft, "hero", { heading: "<script>alert(1)</script>\nSoil\u0007 sensor  ", lede: "First line\n\n\n\nSecond line" });
    expect((await saveSitePageDraft(A, "sensor", next, deps(db, { ...later(1_000), expectUpdatedAt: updatedAt }))).ok).toBe(true);
    const hero = blockOf((await getSitePage(A, "sensor", { db: fdb(db) }))!.draft, "hero");
    expect(hero.heading).toBe("<script>alert(1)</script> Soil sensor");
    expect(hero.lede).toBe("First line\n\nSecond line");
  });

  it("checks the contact link: an https address or an email address, nothing else", async () => {
    const db = world();
    const { draft, updatedAt } = await made(db);
    for (const contact of ["javascript:alert(1)", "http://fernhill.example", "https://user:pw@fernhill.example", "data:text/html,hi"]) {
      const r = await saveSitePageDraft(A, "sensor", change(draft, "footer", { contact }), deps(db, { expectUpdatedAt: updatedAt }));
      expect(r, contact).toMatchObject({ ok: false, status: 400, error: "invalid_draft", detail: [{ path: "blocks.5.contact", problem: "link_not_safe" }] });
    }
    const good = await saveSitePageDraft(A, "sensor", change(draft, "footer", { contact: "hello@fernhill.example" }), deps(db, { ...later(1_000), expectUpdatedAt: updatedAt }));
    expect(good.ok).toBe(true);
  });

  it("holds every field to its limit, and the Count line to its number", async () => {
    const db = world();
    const { draft, updatedAt } = await made(db);
    const long = await saveSitePageDraft(A, "sensor", change(draft, "hero", { heading: "x".repeat(BLOCK_LIMITS.heading + 1) }), deps(db, { expectUpdatedAt: updatedAt }));
    expect(long).toMatchObject({ ok: false, status: 400, detail: [{ path: "blocks.0.heading", problem: "too_big" }] });
    const quotes = Array.from({ length: BLOCK_LIMITS.quotes + 1 }, () => ({ quote: "Good", name: "", from: "" }));
    expect(await saveSitePageDraft(A, "sensor", change(draft, "proof", { quotes }), deps(db, { expectUpdatedAt: updatedAt }))).toMatchObject({ ok: false, status: 400 });
    const noCount = await saveSitePageDraft(A, "sensor", change(draft, "count", { line: "Join the others" }), deps(db, { expectUpdatedAt: updatedAt }));
    expect(noCount).toMatchObject({ ok: false, status: 400, detail: [{ path: "blocks.2.line", problem: "count_missing" }] });
    expect(blockOf((await getSitePage(A, "sensor", { db: fdb(db) }))!.draft, "hero").heading).toBe("Plants that tell you when they're thirsty");
  });

  it("keeps the blocks' ids and order", async () => {
    const db = world();
    const { draft, updatedAt } = await made(db);
    const renamed = { ...draft, blocks: draft.blocks.map((b, i) => (i === 0 ? { ...b, id: "other" } : b)) };
    expect(await saveSitePageDraft(A, "sensor", renamed, deps(db, { expectUpdatedAt: updatedAt }))).toMatchObject({ ok: false, status: 400, detail: [{ path: "blocks", problem: "block_ids_changed" }] });
    const swapped = { ...draft, blocks: [draft.blocks[1], draft.blocks[0], ...draft.blocks.slice(2)] };
    expect(await saveSitePageDraft(A, "sensor", swapped, deps(db, { expectUpdatedAt: updatedAt }))).toMatchObject({ ok: false, status: 400 });
  });

  describe("arranging blocks", () => {
    const FULL = ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED", "SITES_EDITOR_ENABLED", "SITES_FULL_EDITOR_ENABLED"];
    const fullEditor = () => FULL.forEach((name) => vi.stubEnv(name, "true"));
    afterEach(() => vi.unstubAllEnvs());
    const byId = (draft: PageDraft, ...ids: string[]): PageDraft => ({ ...draft, blocks: ids.map((id) => draft.blocks.find((b) => b.id === id)!) });

    it("saves a move, a removal and a block put back with the full editor on", async () => {
      fullEditor();
      const db = world();
      const { draft, updatedAt } = await made(db);
      const moved = byId(draft, "hero", "faq", "waitlist", "count", "proof", "footer");
      const r = await saveSitePageDraft(A, "sensor", moved, deps(db, { ...later(1_000), expectUpdatedAt: updatedAt }));
      expect(r.ok).toBe(true);
      expect((await getSitePage(A, "sensor", { db: fdb(db) }))!.draft.blocks.map((b) => b.id)).toEqual(["hero", "faq", "waitlist", "count", "proof", "footer"]);
      const fewer = byId(draft, "hero", "waitlist", "footer");
      const r2 = await saveSitePageDraft(A, "sensor", fewer, deps(db, { ...later(2_000), expectUpdatedAt: r.ok ? r.value.updatedAt : "" }));
      expect(r2.ok).toBe(true);
      const back = byId(draft, "hero", "waitlist", "count", "footer");
      expect((await saveSitePageDraft(A, "sensor", back, deps(db, { ...later(3_000), expectUpdatedAt: r2.ok ? r2.value.updatedAt : "" }))).ok).toBe(true);
    });

    it("refuses a move with the full editor off, and still saves the words of a page arranged while it was on", async () => {
      const db = world();
      const { draft, updatedAt } = await made(db);
      const moved = byId(draft, "hero", "faq", "waitlist", "count", "proof", "footer");
      expect(await saveSitePageDraft(A, "sensor", moved, deps(db, { expectUpdatedAt: updatedAt }))).toMatchObject({ ok: false, status: 400, detail: [{ path: "blocks", problem: "block_ids_changed" }] });
      expect(await saveSitePageDraft(A, "sensor", byId(draft, "hero", "waitlist", "footer"), deps(db, { expectUpdatedAt: updatedAt }))).toMatchObject({ ok: false, detail: [{ problem: "block_ids_changed" }] });

      fullEditor();
      const r = await saveSitePageDraft(A, "sensor", moved, deps(db, { ...later(1_000), expectUpdatedAt: updatedAt }));
      expect(r.ok).toBe(true);
      vi.unstubAllEnvs();
      const worded = change(moved, "faq", { hidden: true });
      expect((await saveSitePageDraft(A, "sensor", change(worded, "hero", { heading: "Know when to water" }), deps(db, { ...later(2_000), expectUpdatedAt: r.ok ? r.value.updatedAt : "" }))).ok).toBe(true);
      expect(blockOf((await getSitePage(A, "sensor", { db: fdb(db) }))!.draft, "hero").heading).toBe("Know when to water");
    });

    it("refuses a page without its Hero, Waitlist or Footer, out of place, with two of one kind or a repeated id", async () => {
      fullEditor();
      const db = world();
      const { draft, updatedAt } = await made(db);
      const count = findBlock(draft, "count")!;
      const broken: Array<[PageDraft, string]> = [
        [byId(draft, "waitlist", "count", "footer"), "hero_not_first"],
        [byId(draft, "hero", "count", "footer"), "waitlist_missing"],
        [byId(draft, "hero", "waitlist", "count"), "footer_not_last"],
        [byId(draft, "waitlist", "hero", "count", "footer"), "hero_not_first"],
        [byId(draft, "hero", "waitlist", "footer", "count"), "footer_not_last"],
        [{ ...draft, blocks: [...draft.blocks.slice(0, 3), { ...count, id: "count-2" }, ...draft.blocks.slice(3)] }, "block_kind_repeats"],
        [{ ...draft, blocks: draft.blocks.map((b) => (b.kind === "faq" ? { ...b, id: "proof" } : b)) }, "block_ids_repeat"],
      ];
      for (const [next, problem] of broken) {
        const r = await saveSitePageDraft(A, "sensor", next, deps(db, { expectUpdatedAt: updatedAt }));
        expect(r, problem).toMatchObject({ ok: false, status: 400, error: "invalid_draft" });
        expect(!r.ok && (r.detail as Array<{ problem: string }>).map((d) => d.problem), problem).toContain(problem);
      }
      expect((await getSitePage(A, "sensor", { db: fdb(db) }))!.draft).toEqual(draft);
    });

    it("restores a version published before blocks could move, with the full editor on or off", async () => {
      const db = world();
      await makeSitePage(A, "sensor", deps(db));
      await publishSitePage(A, "sensor", deps(db));
      const first = (await getSitePageVersion(A, "sensor", 1, { db: fdb(db) }))!.draft;
      fullEditor();
      const { draft, updatedAt } = { draft: first, updatedAt: (await getSitePage(A, "sensor", { db: fdb(db) }))!.updatedAt };
      const saved = await saveSitePageDraft(A, "sensor", byId(draft, "hero", "faq", "waitlist", "footer"), deps(db, { ...later(1_000), expectUpdatedAt: updatedAt }));
      expect(saved.ok).toBe(true);
      await publishSitePage(A, "sensor", deps(db, later(2_000)));
      const r = await restoreSitePage(A, "sensor", 1, deps(db, later(3_000)));
      expect(r.ok && r.value.version).toMatchObject({ number: 3, restoredFrom: 1 });
      expect((await getSitePage(A, "sensor", { db: fdb(db) }))!.draft).toEqual(first);
      vi.unstubAllEnvs();
      expect((await restoreSitePage(A, "sensor", 2, deps(db, later(4_000)))).ok).toBe(true);
      expect((await getSitePage(A, "sensor", { db: fdb(db) }))!.draft.blocks.map((b) => b.id)).toEqual(["hero", "faq", "waitlist", "footer"]);
    });
  });

  it("runs the checks on each save and keeps them with the draft", async () => {
    const db = world();
    const { draft, updatedAt } = await made(db);
    const advice: PageCheck = { code: "house_words", blockId: "hero", stops: false, message: "Leave out dashes." };
    const r = await saveSitePageDraft(A, "sensor", draft, deps(db, { ...later(1_000), expectUpdatedAt: updatedAt, check: async () => [advice] }));
    expect(r.ok && r.value.draftChecks).toEqual([advice]);
    expect((await getSitePage(A, "sensor", { db: fdb(db) }))?.draftChecks).toEqual([advice]);
  });

  it("says the draft matches live again when it does, however the live version was stored", async () => {
    const db = world();
    const { draft } = await made(db);
    const pub = await publishSitePage(A, "sensor", deps(db, later(1_000)));
    const afterPublish = (await getSitePage(A, "sensor", { db: fdb(db) }))!.updatedAt;
    const edited = await saveSitePageDraft(A, "sensor", change(draft, "hero", { eyebrow: "New" }), deps(db, { ...later(2_000), expectUpdatedAt: afterPublish }));
    expect(edited.ok && edited.value.draftChanged).toBe(true);
    const back = await saveSitePageDraft(A, "sensor", draft, deps(db, { ...later(3_000), expectUpdatedAt: edited.ok ? edited.value.updatedAt : "" }));
    expect(back.ok && back.value.draftChanged).toBe(false);
    expect(pub.ok).toBe(true);
    const reordered = JSON.parse(JSON.stringify(draft, Object.keys(draft).reverse())) as PageDraft;
    expect(sameDraft(draft, { look: draft.look, blocks: draft.blocks.map((b) => Object.fromEntries(Object.entries(b).reverse()) as typeof b) })).toBe(true);
    expect(sameDraft(draft, { ...reordered, look: "bold" })).toBe(false);
  });

  it("can't be saved by another brand", async () => {
    const db = world();
    const { draft, updatedAt } = await made(db);
    expect(await saveSitePageDraft(B, "sensor", draft, deps(db, { expectUpdatedAt: updatedAt }))).toMatchObject({ ok: false, status: 404, error: "not_found" });
    expect(db.raw("site_pages", "sensor")?.updatedAt).toBe(updatedAt);
  });

  it("answers no_page before Make a page, and link_only for a link only list", async () => {
    const db = world();
    const { draft } = await made(db);
    expect(await saveSitePageDraft(A, "updates", draft, deps(db, { expectUpdatedAt: "x" }))).toMatchObject({ ok: false, status: 409, error: "link_only" });
    db.seed("campaigns", "fresh", { tenantId: "ten_fern", waitlistName: "Fresh", hideCounts: false, configurationStyleJson: {}, createdAt: "2026-12-01T00:00:00Z" });
    expect(await saveSitePageDraft(A, "fresh", draft, deps(db, { expectUpdatedAt: "x" }))).toMatchObject({ ok: false, status: 404, error: "no_page" });
  });
});
