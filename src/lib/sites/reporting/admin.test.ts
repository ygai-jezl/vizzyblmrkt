import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);

import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { handleDecidePageReport, handleListPageReports } from "./admin";
import { pageReportReviewItems } from "./review";
import { __resetTakedowns } from "./takedowns";

// Page reports for the people who run the copy: not found for anyone else, across every brand.

const T = "2026-11-01T00:00:00.000Z";
const operator = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u_op", role: "admin", email: "ops@example.com", emailVerified: true };
const admin = { ...operator, userId: "u_admin", email: "owner@example.com" };
const ON = ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED"];

function world() {
  const fake = new FakeFirestore();
  fake.seed("tenants", "ten_A", { tenantName: "Fernhill Plants", rootDomain: "fernhill.example.test", status: "active", region: "us", allowedOrigins: [], ownerId: "u_admin", createdAt: T, updatedAt: T });
  fake.seed("tenants", "ten_B", { tenantName: "Tallyline", rootDomain: "tallyline.example.test", status: "active", region: "us", allowedOrigins: [], ownerId: "u_b", createdAt: T, updatedAt: T });
  fake.seed("campaigns", "spring", { tenantId: "ten_A", waitlistName: "Spring sensor" });
  fake.seed("campaigns", "ledger", { tenantId: "ten_B", waitlistName: "Ledger for cafes" });
  fake.seed("page_reports", "prp_a", { tenantId: "ten_A", region: "us", campaignId: "spring", reason: "scam", details: "Asks for a card.", state: "open", createdAt: "2026-12-14T10:00:00Z" });
  fake.seed("page_reports", "prp_b", { tenantId: "ten_B", region: "us", campaignId: "ledger", reason: "spam", details: "", state: "open", createdAt: "2026-12-14T11:00:00Z" });
  const db = fake as unknown as FirestoreLike;
  return { fake, db, deps: { db, controlDb: db } };
}

const req = (method: string, body?: unknown, origin = "https://app.yougrow.test") =>
  new Request("https://app.yougrow.test/api/admin/page-reports", {
    method,
    headers: { "content-type": "application/json", origin, host: "app.yougrow.test", "x-forwarded-host": "app.yougrow.test", "x-forwarded-proto": "https" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  __resetTakedowns();
  for (const n of ON) vi.stubEnv(n, "true");
  vi.stubEnv("LOOPS_OPERATOR_EMAILS", "ops@example.com");
  vi.stubEnv("NEXT_PUBLIC_PLATFORM_ORIGIN", "https://app.yougrow.test");
  session.getAdminContext.mockResolvedValue(operator);
});
afterEach(() => vi.unstubAllEnvs());

describe("the list", () => {
  it("shows the open reports across brands, newest first, with each brand's and idea's names", async () => {
    const { deps } = world();
    const res = await handleListPageReports(req("GET"), deps);
    expect(res.status).toBe(200);
    const out = (await res.json()) as { open: Array<Record<string, unknown>>; down: unknown[] };
    expect(out.open.map((r) => [r.brandName, r.ideaName, r.reason])).toEqual([
      ["Tallyline", "Ledger for cafes", "spam"],
      ["Fernhill Plants", "Spring sensor", "scam"],
    ]);
    expect(out.open[1]!.address).toBe("https://app.yougrow.test/waitlist/spring?t=ten_A");
    expect(out.down).toEqual([]);
  });

  it("is not found for an admin who doesn't run the copy, an unverified address, or with the switch off", async () => {
    const { deps } = world();
    session.getAdminContext.mockResolvedValue(admin);
    expect((await handleListPageReports(req("GET"), deps)).status).toBe(404);
    session.getAdminContext.mockResolvedValue({ ...operator, emailVerified: false });
    expect((await handleListPageReports(req("GET"), deps)).status).toBe(404);
    session.getAdminContext.mockResolvedValue(operator);
    vi.stubEnv("SITES_PUBLISH_ENABLED", "");
    expect((await handleListPageReports(req("GET"), deps)).status).toBe(404);
    vi.stubEnv("SITES_PUBLISH_ENABLED", "true");
    session.getAdminContext.mockResolvedValue(null);
    expect((await handleListPageReports(req("GET"), deps)).status).toBe(401);
  });
});

describe("a page taken down whose idea was deleted since", () => {
  it("is still in the list, with its id for a name, and only then says the idea is gone", async () => {
    const { db, deps } = world();
    await handleDecidePageReport(req("POST", { action: "take_down" }), "prp_a", deps);
    await handleDecidePageReport(req("POST", { action: "take_down" }), "prp_b", deps);
    await forTenant({ tenantId: "ten_A", region: "us", source: "system" }, db).campaigns.delete("spring");
    const down = async (d = deps) => ((await (await handleListPageReports(req("GET"), d)).json()) as { down: Array<Record<string, unknown>> }).down.map((r) => [r.ideaName, r.ideaGone]).sort();
    expect(await down()).toEqual([["Ledger for cafes", false], ["spring", true]]);
    // A brand's data that can't be read right now isn't an idea that was deleted.
    const unreadable = { collection: () => { throw new Error("unavailable"); } } as unknown as FirestoreLike;
    expect(await down({ db: unreadable, controlDb: db })).toEqual([["ledger", false], ["spring", false]]);
  });
});

describe("deciding", () => {
  it("takes a page down, then restores it", async () => {
    const { fake, deps } = world();
    const down = await handleDecidePageReport(req("POST", { action: "take_down" }), "prp_a", deps);
    expect(down.status).toBe(200);
    expect(await down.json()).toEqual({ report: { id: "prp_a", state: "taken_down", behind: false } });
    expect(fake.raw("page_takedowns", "ten_A~spring")).toMatchObject({ takenDownBy: "u_op", reportId: "prp_a" });
    const back = await handleDecidePageReport(req("POST", { action: "restore" }), "prp_a", deps);
    expect(await back.json()).toEqual({ report: { id: "prp_a", state: "restored", behind: false } });
    expect(fake.raw("page_takedowns", "ten_A~spring")).toBeUndefined();
  });

  it("refuses anyone else, another address, an action it doesn't know, and a report already decided", async () => {
    const { deps } = world();
    session.getAdminContext.mockResolvedValue(admin);
    expect((await handleDecidePageReport(req("POST", { action: "take_down" }), "prp_a", deps)).status).toBe(404);
    session.getAdminContext.mockResolvedValue(operator);
    expect((await handleDecidePageReport(req("POST", { action: "take_down" }, "https://evil.test"), "prp_a", deps)).status).toBe(403);
    expect((await handleDecidePageReport(req("POST", { action: "delete" }), "prp_a", deps)).status).toBe(400);
    expect((await handleDecidePageReport(req("POST", { action: "dismiss" }), "prp_a", deps)).status).toBe(200);
    const again = await handleDecidePageReport(req("POST", { action: "dismiss" }), "prp_a", deps);
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "not_open" });
  });
});

describe("the Review row", () => {
  it("counts the open reports for the people who run the copy only", async () => {
    const { db } = world();
    expect(await pageReportReviewItems(operator as TenantContext, { db })).toEqual([
      expect.objectContaining({ kind: "page_report", title: "2 page reports to look at", href: "/admin/account/page-reports" }),
    ]);
    expect(await pageReportReviewItems(admin as TenantContext, { db })).toEqual([]);
    vi.stubEnv("SITES_PUBLISH_ENABLED", "");
    expect(await pageReportReviewItems(operator as TenantContext, { db })).toEqual([]);
  });

  it("shows nothing when no report waits", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    expect(await pageReportReviewItems(operator as TenantContext, { db })).toEqual([]);
  });
});
