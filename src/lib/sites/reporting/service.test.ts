import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getPageReport, getPageTakedown, liftPageTakedown, listPageReports, putPageTakedown } from "@/lib/tenant";
import { deleteLaunch } from "@/lib/tenant/launchDeletion";
import { pageReportLists } from "./admin";
import { dismissPageReport, finishTakeDown, OPEN_REPORTS_PER_PAGE, restoreTakenDownPage, sendPageReport, takeDownPage } from "./service";
import { __resetTakedowns, isTakenDown, TAKEDOWN_TTL_MS } from "./takedowns";

// Report this page, and what the people who run the copy do with a report.

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "tenant_param" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "tenant_param" };
const ON = ["SITES_PAGES_ENABLED", "SITES_LOOKS_ENABLED", "SITES_BLOCKS_ENABLED", "SITES_PUBLISH_ENABLED"];
const OP = { userId: "u_op" };
const NOW = Date.parse("2026-12-14T10:00:00Z");

function world() {
  const fake = new FakeFirestore();
  fake.seed("campaigns", "spring", { tenantId: "ten_A", waitlistName: "Spring" });
  fake.seed("campaigns", "updates", { tenantId: "ten_A", waitlistName: "Updates", linkOnly: true });
  const db = fake as unknown as FirestoreLike;
  return { fake, db, deps: { db, controlDb: db, nowMs: NOW } };
}

beforeEach(() => {
  __resetTakedowns();
  for (const n of ON) vi.stubEnv(n, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("sending a report", () => {
  it("keeps the reason and plain words cut to 1,000 characters, and nothing about the visitor", async () => {
    const { fake, deps } = world();
    const r = await sendPageReport(A, "spring", { reason: "scam", details: `  Asks for card details\u0007 ${"x".repeat(2000)}` }, deps);
    expect(r.ok).toBe(true);
    const id = (r.ok && r.value.id) || "";
    const kept = fake.raw("page_reports", id) as Record<string, unknown>;
    expect(kept).toMatchObject({ tenantId: "ten_A", region: "us", campaignId: "spring", reason: "scam", state: "open", createdAt: "2026-12-14T10:00:00.000Z" });
    expect((kept.details as string).length).toBe(1000);
    expect(kept.details as string).not.toContain("\u0007");
    expect(Object.keys(kept)).not.toEqual(expect.arrayContaining(["ip", "email", "userAgent"]));
  });

  it("is unknown for another brand's idea, a link only list or no idea, and 410 while the page is down", async () => {
    const { db, deps } = world();
    expect(await sendPageReport(B, "spring", { reason: "spam" }, deps)).toMatchObject({ ok: false, status: 404, error: "unknown_page" });
    expect(await sendPageReport(A, "updates", { reason: "spam" }, deps)).toMatchObject({ ok: false, status: 404 });
    expect(await sendPageReport(A, "nope", { reason: "spam" }, deps)).toMatchObject({ ok: false, status: 404 });
    await putPageTakedown({ tenantId: "ten_A", campaignId: "spring", reason: "scam", reportId: null, takenDownAt: "x", takenDownBy: "u" }, db);
    expect(await sendPageReport(A, "spring", { reason: "spam" }, deps)).toMatchObject({ ok: false, status: 410, error: "page_taken_down" });
  });

  it("thanks but keeps no more once a page has 20 open reports, and keeps one again after a decision", async () => {
    const { fake, deps } = world();
    const ids: string[] = [];
    for (let i = 0; i < OPEN_REPORTS_PER_PAGE; i++) {
      const r = await sendPageReport(A, "spring", { reason: "spam" }, deps);
      ids.push((r.ok && r.value.id) || "");
    }
    expect(await sendPageReport(A, "spring", { reason: "scam" }, deps)).toEqual({ ok: true, value: { id: null } });
    expect(fake.dump("page_reports")).toHaveLength(OPEN_REPORTS_PER_PAGE);
    await dismissPageReport(OP, ids[0]!, deps);
    const again = await sendPageReport(A, "spring", { reason: "scam" }, deps);
    expect(again.ok && again.value.id).toMatch(/^prp_/);
  });
});

describe("taking a page down, dismissing and restoring", () => {
  it("takes the page down for an open report, deciding every open report on it", async () => {
    const { db, deps } = world();
    const one = await sendPageReport(A, "spring", { reason: "scam" }, deps);
    const two = await sendPageReport(A, "spring", { reason: "spam" }, deps);
    const id = (one.ok && one.value.id) || "";
    const done = await takeDownPage(OP, id, deps);
    expect(done).toMatchObject({ ok: true, value: { state: "taken_down", decidedBy: "u_op" } });
    expect(await getPageTakedown("ten_A", "spring", db)).toMatchObject({ reportId: id, takenDownBy: "u_op", reason: "scam" });
    expect((await getPageReport((two.ok && two.value.id) || "", db))?.state).toBe("taken_down");
    expect((await listPageReports("open", db)).reports).toEqual([]);
    expect(await isTakenDown("ten_A", "spring", { db })).toBe(true);
  });

  it("decides every open report on the page, past what one read returns, and none on another page", async () => {
    const { fake, db, deps } = world();
    for (let i = 0; i < 305; i++) {
      fake.seed("page_reports", `prp_${String(i).padStart(24, "0")}`, { id: `prp_${String(i).padStart(24, "0")}`, tenantId: "ten_A", region: "us", campaignId: "spring", reason: "spam", details: "", createdAt: "2026-12-14T09:00:00.000Z", state: "open", decidedAt: null, decidedBy: null });
    }
    fake.seed("page_reports", "prp_other", { id: "prp_other", tenantId: "ten_A", region: "us", campaignId: "updates", reason: "spam", details: "", createdAt: "2026-12-14T09:00:00.000Z", state: "open", decidedAt: null, decidedBy: null });
    expect(await takeDownPage(OP, `prp_${"0".repeat(24)}`, deps)).toMatchObject({ ok: true });
    const rows = fake.dump("page_reports") as Array<{ campaignId: string; state: string }>;
    expect(rows.filter((r) => r.campaignId === "spring" && r.state !== "taken_down")).toEqual([]);
    expect((await getPageReport("prp_other", db))?.state).toBe("open");
  });

  it("has a report on a page that is down already join it, and refuses a decision on a report already decided", async () => {
    const { db, deps } = world();
    const one = await sendPageReport(A, "spring", { reason: "scam" }, deps);
    const id = (one.ok && one.value.id) || "";
    await putPageTakedown({ tenantId: "ten_A", campaignId: "spring", reason: "spam", reportId: null, takenDownAt: "x", takenDownBy: "u" }, db);
    expect(await takeDownPage(OP, id, deps)).toMatchObject({ ok: true, value: { state: "taken_down" } });
    expect((await getPageReport(id, db))?.state).toBe("taken_down");
    expect(await dismissPageReport(OP, id, deps)).toMatchObject({ ok: false, status: 409, error: "not_open" });
    expect(await takeDownPage(OP, "prp_missing", deps)).toMatchObject({ ok: false, status: 404 });
  });

  it("restores a page taken down: the take down is lifted and its reports say restored", async () => {
    const { db, deps } = world();
    const one = await sendPageReport(A, "spring", { reason: "scam" }, deps);
    const id = (one.ok && one.value.id) || "";
    await takeDownPage(OP, id, deps);
    expect(await restoreTakenDownPage(OP, id, deps)).toMatchObject({ ok: true, value: { state: "restored" } });
    expect(await getPageTakedown("ten_A", "spring", db)).toBeNull();
    expect((await getPageReport(id, db))?.state).toBe("restored");
    expect(await isTakenDown("ten_A", "spring", { db })).toBe(false);
    expect(await restoreTakenDownPage(OP, id, deps)).toMatchObject({ ok: false, status: 409, error: "not_taken_down" });
  });
});

describe("Try again", () => {
  it("says so for a page that was put back, which isn't under Taken down any more", async () => {
    const { db, deps } = world();
    const one = await sendPageReport(A, "spring", { reason: "scam" }, deps);
    const id = (one.ok && one.value.id) || "";
    await takeDownPage(OP, id, deps);
    const down = async () => (await pageReportLists("https://app.example", deps)).down.map((r) => r.id);
    expect(await down()).toEqual([id]);
    // Put back through another report, and this one couldn't follow.
    await liftPageTakedown("ten_A", "spring", db);
    expect(await down()).toEqual([]);
    expect(await finishTakeDown(OP, id, deps)).toMatchObject({ ok: false, status: 409, error: "not_taken_down" });
  });

  it("doesn't call a take down that went in a failure when it can't be read back", async () => {
    const { fake, deps } = world();
    const one = await sendPageReport(A, "spring", { reason: "scam" }, deps);
    fake.getFails = (collection, id) => collection === "page_takedowns" && fake.raw(collection, id) !== undefined;
    expect(await takeDownPage(OP, (one.ok && one.value.id) || "", deps)).toMatchObject({ ok: true, value: { state: "taken_down" } });
    expect((await pageReportLists("https://app.example", deps)).down).toHaveLength(1);
  });
});

describe("a page taken down whose idea is deleted", () => {
  async function takenDownThenDeleted() {
    const w = world();
    const one = await sendPageReport(A, "spring", { reason: "scam" }, w.deps);
    await sendPageReport(A, "spring", { reason: "spam" }, w.deps);
    const id = (one.ok && one.value.id) || "";
    await takeDownPage(OP, id, w.deps);
    await deleteLaunch({ ...A, role: "admin", userId: "u_brand" }, "spring", {}, w.db, { put: async () => {} });
    expect(w.fake.raw("campaigns", "spring")).toBeUndefined();
    __resetTakedowns();
    return { ...w, id };
  }

  it("is still down when the idea is made again, and comes back only from Page reports", async () => {
    const { fake, db, deps, id } = await takenDownThenDeleted();
    fake.seed("campaigns", "spring", { tenantId: "ten_A", waitlistName: "Spring again" });
    expect(await isTakenDown("ten_A", "spring", { db })).toBe(true);
    expect(await sendPageReport(A, "spring", { reason: "scam" }, deps)).toMatchObject({ ok: false, status: 410 });
    // One row to restore it from: the report it came down for. The brand's other reports went with the idea.
    expect((await listPageReports("taken_down", db)).reports.map((r) => r.id)).toEqual([id]);
    expect(await restoreTakenDownPage(OP, id, deps)).toMatchObject({ ok: true, value: { state: "restored" } });
    expect(await isTakenDown("ten_A", "spring", { db })).toBe(false);
    expect((await getPageReport(id, db))?.state).toBe("restored");
  });

  it("leaves nothing behind once it is restored and the idea is still gone", async () => {
    const { fake, db, deps, id } = await takenDownThenDeleted();
    expect(await restoreTakenDownPage(OP, id, deps)).toMatchObject({ ok: true, value: { state: "restored", behind: false } });
    expect(await getPageTakedown("ten_A", "spring", db)).toBeNull();
    expect(fake.dump("page_reports")).toEqual([]);
  });

  it("is restored all the same while the idea can't be read, and its report stays", async () => {
    const { fake, db, deps, id } = await takenDownThenDeleted();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    fake.getFails = (collection) => collection === "campaigns";
    expect(await restoreTakenDownPage(OP, id, deps)).toMatchObject({ ok: true, value: { state: "restored" } });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
    expect(await isTakenDown("ten_A", "spring", { db })).toBe(false);
    expect((await getPageReport(id, db))?.state).toBe("restored");
  });
});

describe("isTakenDown", () => {
  it("is false with the switch off, and keeps its answer for 30 seconds", async () => {
    const { db } = world();
    await putPageTakedown({ tenantId: "ten_A", campaignId: "spring", reason: "scam", reportId: null, takenDownAt: "x", takenDownBy: "u" }, db);
    vi.stubEnv("SITES_PUBLISH_ENABLED", "");
    expect(await isTakenDown("ten_A", "spring", { db })).toBe(false);
    vi.stubEnv("SITES_PUBLISH_ENABLED", "true");
    expect(await isTakenDown("ten_A", "spring", { db, nowMs: NOW })).toBe(true);
    // Lifted on another server: this one still says so until the 30 seconds are up.
    await liftPageTakedown("ten_A", "spring", db);
    expect(await isTakenDown("ten_A", "spring", { db, nowMs: NOW + 1_000 })).toBe(true);
    expect(await isTakenDown("ten_A", "spring", { db, nowMs: NOW + TAKEDOWN_TTL_MS + 1 })).toBe(false);
  });

  it("says not taken down, without keeping it, when the read fails", async () => {
    const broken = { collection: () => ({ doc: () => ({ get: async () => Promise.reject(new Error("unavailable")) }) }) } as unknown as FirestoreLike;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await isTakenDown("ten_A", "spring", { db: broken })).toBe(false);
    warn.mockRestore();
    const { db } = world();
    await putPageTakedown({ tenantId: "ten_A", campaignId: "spring", reason: "scam", reportId: null, takenDownAt: "x", takenDownBy: "u" }, db);
    expect(await isTakenDown("ten_A", "spring", { db })).toBe(true);
  });
});
