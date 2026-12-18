import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pageTokens } from "@/lib/looks/tokens";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { formLookOf } from "./formLook";
import { pageFormLook } from "./pageFormLook";
import { getSitePage, makeSitePage, publishSitePage, saveSitePageDraft } from "./pages/service";

// The look an idea's form takes from its live page: the live version's look, never the draft's,
// only once a page is live, only with the switch on, and never another brand's page.

const A: TenantContext = { tenantId: "ten_fern", region: "us", source: "idtoken", userId: "usr_ana", role: "admin" };
const B: TenantContext = { tenantId: "ten_other", region: "us", source: "idtoken", userId: "usr_bo", role: "admin" };
const NOW = Date.parse("2026-12-18T10:00:00Z");
const brand = { id: "ten_fern", tenantName: "Fernhill Plants", look: { key: "dark" }, brandKit: { palette: [{ hex: "#2E7D32", role: "primary" }] } } as unknown as Tenant;
const SWITCHES = ["SITES_FORM_FOLLOWS_PAGE_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED"];

function world(): FakeFirestore {
  const db = new FakeFirestore();
  const idea = (tenantId: string, extra: Record<string, unknown> = {}) => ({ tenantId, waitlistName: "Plants that tell you when they're thirsty", hideCounts: false, configurationStyleJson: {}, createdAt: "2026-12-01T00:00:00Z", ...extra });
  db.seed("campaigns", "sensor", idea("ten_fern"));
  db.seed("campaigns", "theirs", idea("ten_other"));
  return db;
}
const deps = <M extends Record<string, unknown> = Record<string, never>>(db: FakeFirestore, more: M = {} as M) => ({ db: db as unknown as FirestoreLike, controlDb: db as unknown as FirestoreLike, nowMs: NOW, tenant: brand, ...more });
const read = (db: FakeFirestore) => ({ db: db as unknown as FirestoreLike });
const theme = { tenantId: "ten_fern", brandKit: brand.brandKit };

beforeEach(() => {
  for (const s of SWITCHES) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("pageFormLook", () => {
  it("is the live version's look in the brand's colours, named for Embed & Design", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    await publishSitePage(A, "sensor", deps(db));
    const got = await pageFormLook(A, { id: "sensor" }, brand, read(db));
    expect(got).toEqual({ look: formLookOf(pageTokens(theme, "dark")!), label: "Dark" });
  });

  it("keeps the live look while a changed draft waits, since visitors see the live page", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    await publishSitePage(A, "sensor", deps(db));
    const page = (await getSitePage(A, "sensor", read(db)))!;
    const saved = await saveSitePageDraft(A, "sensor", { ...page.draft, look: "friendly" }, deps(db, { nowMs: NOW + 1_000, expectUpdatedAt: page.updatedAt }));
    expect(saved.ok).toBe(true);
    expect((await pageFormLook(A, { id: "sensor" }, brand, read(db)))?.label).toBe("Dark");
  });

  it("is nothing before the first publish, so the form keeps its own colours", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    expect(await pageFormLook(A, { id: "sensor" }, brand, read(db))).toBeNull();
    expect(await pageFormLook(A, { id: "no_page" }, brand, read(db))).toBeNull();
  });

  it("is nothing while the idea is exploring, since its address shows today's page then", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    await publishSitePage(A, "sensor", deps(db));
    expect(await pageFormLook(A, { id: "sensor", idea: { status: "exploring" } } as Parameters<typeof pageFormLook>[1], brand, read(db))).toBeNull();
    expect((await pageFormLook(A, { id: "sensor", idea: { status: "validated" } } as Parameters<typeof pageFormLook>[1], brand, read(db)))?.label).toBe("Dark");
  });

  it("is nothing for a link only list, which has no page", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    await publishSitePage(A, "sensor", deps(db));
    expect(await pageFormLook(A, { id: "sensor", linkOnly: true }, brand, read(db))).toBeNull();
  });

  it("is nothing with the switch off, or without block pages, and reads no page then", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    await publishSitePage(A, "sensor", deps(db));
    vi.stubEnv("SITES_FORM_FOLLOWS_PAGE_ENABLED", "false");
    expect(await pageFormLook(A, { id: "sensor" }, brand, { db: null as unknown as FirestoreLike })).toBeNull();
    vi.stubEnv("SITES_FORM_FOLLOWS_PAGE_ENABLED", "true");
    vi.stubEnv("SITES_BLOCKS_ENABLED", "false");
    expect(await pageFormLook(A, { id: "sensor" }, brand, read(db))).toBeNull();
  });

  it("never reads another brand's page", async () => {
    const db = world();
    await makeSitePage(A, "sensor", deps(db));
    await publishSitePage(A, "sensor", deps(db));
    expect(await pageFormLook(B, { id: "sensor" }, null, read(db))).toBeNull();
  });

  it("is nothing when the read fails, so an embed still draws", async () => {
    const broken = { collection: () => { throw new Error("down"); } } as unknown as FirestoreLike;
    expect(await pageFormLook(A, { id: "sensor" }, brand, { db: broken })).toBeNull();
  });
});
