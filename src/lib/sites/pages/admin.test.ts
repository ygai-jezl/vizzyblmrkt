import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { PageCheck } from "@/lib/types/sitePage";
import type { Tenant } from "@/lib/types/tenant";
import { handleGetSitePage, handleMakeSitePage, handlePublishSitePage, handleRestoreSitePage, pageAddress, previewAddress } from "./admin";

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

describe("addresses", () => {
  it("carry ?t= so the shared host finds the brand", () => {
    expect(pageAddress("https://app.yougrow.test/", "ten_A", "sensor")).toBe("https://app.yougrow.test/waitlist/sensor?t=ten_A");
    expect(previewAddress("https://app.yougrow.test", "ten_A", "sensor")).toBe("https://app.yougrow.test/waitlist/sensor/preview?t=ten_A");
  });
});
