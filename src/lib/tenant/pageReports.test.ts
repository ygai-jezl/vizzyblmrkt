import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import type { FirestoreLike } from "./types";
import { addPageReport, deletePageReportsFor, getPageReport, listPageReports, listPageReportsFor, movePageReportsFor, PAGE_REPORTS_LISTED, setPageReportState } from "./pageReports";
import { getPageTakedown, liftPageTakedown, pageTakedownId, putPageTakedown } from "./pageTakedowns";

// Page reports and take downs: control plane, read across brands by the people who run the copy.

const base = { tenantId: "ten_A", region: "us" as const, campaignId: "spring", reason: "spam" as const, details: "Same post ten times." };

/** The fake, but a query ordered on top of a where fails with `err`, as Firestore does without the composite index. */
function orderFails(fake: FakeFirestore, err: unknown): FirestoreLike {
  const db = fake as unknown as FirestoreLike;
  const bound = <T extends object>(target: T, key: PropertyKey) => {
    const v = Reflect.get(target, key) as unknown;
    return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
  };
  return {
    collection: (name: string) =>
      new Proxy(db.collection(name), {
        get: (col, key) =>
          key !== "where"
            ? bound(col, key)
            : (...args: Parameters<typeof col.where>) =>
                new Proxy(col.where(...args), {
                  get: (q, qk) =>
                    qk === "orderBy"
                      ? () => ({
                          limit: () => ({
                            get: async () => {
                              throw err;
                            },
                          }),
                        })
                      : bound(q, qk),
                }),
      }),
  } as unknown as FirestoreLike;
}

/** n reports a minute apart from 10:00, oldest first. */
async function reportsAMinuteApart(db: FirestoreLike, n: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push((await addPageReport({ ...base, createdAt: new Date(Date.parse("2026-12-14T10:00:00Z") + i * 60_000).toISOString() }, db)).id);
  return ids;
}

describe("page reports", () => {
  it("keeps a report open with a random id, and only what the form sent", async () => {
    const fake = new FakeFirestore();
    const db = fake as unknown as FirestoreLike;
    const a = await addPageReport({ ...base, createdAt: "2026-12-14T10:00:00Z" }, db);
    const b = await addPageReport({ ...base, createdAt: "2026-12-14T11:00:00Z" }, db);
    expect(a.id).toMatch(/^prp_[0-9a-f]{24}$/);
    expect(a.id).not.toBe(b.id);
    expect(Object.keys(fake.raw("page_reports", a.id) as object).sort()).toEqual(["campaignId", "createdAt", "decidedAt", "decidedBy", "details", "id", "reason", "region", "state", "tenantId"]);
    expect(await getPageReport(a.id, db)).toMatchObject({ state: "open", reason: "spam", details: "Same post ten times." });
    expect((await listPageReports("open", db)).map((r) => r.id)).toEqual([b.id, a.id]);
  });

  it("lists one idea's reports for that brand only, records a decision, and erases them", async () => {
    const fake = new FakeFirestore();
    const db = fake as unknown as FirestoreLike;
    const mine = await addPageReport({ ...base, createdAt: "2026-12-14T10:00:00Z" }, db);
    const other = await addPageReport({ ...base, tenantId: "ten_B", createdAt: "2026-12-14T10:00:00Z" }, db);
    expect((await listPageReportsFor("ten_A", "spring", db)).map((r) => r.id)).toEqual([mine.id]);
    await setPageReportState(mine.id, { state: "dismissed", decidedAt: "2026-12-14T12:00:00Z", decidedBy: "u1" }, db);
    expect(await getPageReport(mine.id, db)).toMatchObject({ state: "dismissed", decidedBy: "u1" });
    expect(await listPageReports("open", db)).toHaveLength(1);
    expect(await deletePageReportsFor("ten_A", "spring", db)).toBe(1);
    expect(await getPageReport(mine.id, db)).toBeNull();
    expect(await getPageReport(other.id, db)).not.toBeNull();
  });

  it("lists the newest reports in a state, newest first, when there are more than one read returns", async () => {
    const fake = new FakeFirestore();
    const db = fake as unknown as FirestoreLike;
    const ids = await reportsAMinuteApart(db, PAGE_REPORTS_LISTED + 5);
    const listed = await listPageReports("open", db);
    expect(listed).toHaveLength(PAGE_REPORTS_LISTED);
    expect(listed[0]!.id).toBe(ids.at(-1));
    expect(listed.map((r) => r.id)).not.toContain(ids[4]);
    expect(listed.map((r) => r.createdAt)).toEqual([...listed.map((r) => r.createdAt)].sort().reverse());
  });

  it("reads them unordered and sorts them while the index is missing or building, and throws any other error", async () => {
    const fake = new FakeFirestore();
    const ids = await reportsAMinuteApart(fake as unknown as FirestoreLike, 3);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const building = Object.assign(new Error("9 FAILED_PRECONDITION: The query requires an index. That index is currently building."), { code: 9 });
    expect((await listPageReports("open", orderFails(fake, building))).map((r) => r.id)).toEqual([...ids].reverse());
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("page_reports index is missing or building"));
    await expect(listPageReports("open", orderFails(fake, Object.assign(new Error("14 UNAVAILABLE"), { code: 14 })))).rejects.toThrow("UNAVAILABLE");
    warn.mockRestore();
  });

  it("lists one state of an idea's reports, and erases every one of them past what one read returns", async () => {
    const fake = new FakeFirestore();
    const db = fake as unknown as FirestoreLike;
    for (let i = 0; i < PAGE_REPORTS_LISTED + 5; i++) await addPageReport({ ...base, createdAt: "2026-12-14T10:00:00Z" }, db);
    const dismissed = await addPageReport({ ...base, createdAt: "2026-12-14T10:00:00Z" }, db);
    await setPageReportState(dismissed.id, { state: "dismissed", decidedAt: "2026-12-14T12:00:00Z", decidedBy: "u1" }, db);
    expect((await listPageReportsFor("ten_A", "spring", db, "dismissed")).map((r) => r.id)).toEqual([dismissed.id]);
    expect(await movePageReportsFor("ten_A", "spring", { from: "open", state: "taken_down", decidedAt: "2026-12-14T12:00:00Z", decidedBy: "u1" }, db)).toBe(PAGE_REPORTS_LISTED + 5);
    expect(await deletePageReportsFor("ten_A", "spring", db)).toBe(PAGE_REPORTS_LISTED + 6);
    expect(fake.dump("page_reports")).toEqual([]);
  });
});

describe("page take downs", () => {
  const rec = { tenantId: "ten_A", campaignId: "spring", reason: "scam", reportId: "prp_1", takenDownAt: "2026-12-14T12:00:00Z", takenDownBy: "u1" };

  it("takes a page down once, reads it back for that brand and idea only, and lifts it", async () => {
    const db = new FakeFirestore() as unknown as FirestoreLike;
    expect(await putPageTakedown(rec, db)).toBe(true);
    expect(await putPageTakedown({ ...rec, reason: "spam" }, db)).toBe(false);
    expect(await getPageTakedown("ten_A", "spring", db)).toMatchObject({ reason: "scam", reportId: "prp_1" });
    expect(await getPageTakedown("ten_B", "spring", db)).toBeNull();
    expect(await liftPageTakedown("ten_A", "spring", db)).toBe(true);
    expect(await liftPageTakedown("ten_A", "spring", db)).toBe(false);
    expect(await getPageTakedown("ten_A", "spring", db)).toBeNull();
  });

  it("never reads a record written under another brand's id, nor an id from an address with a slash", async () => {
    const fake = new FakeFirestore();
    fake.seed("page_takedowns", pageTakedownId("ten_A", "spring"), { ...rec, tenantId: "ten_B" });
    const db = fake as unknown as FirestoreLike;
    expect(await getPageTakedown("ten_A", "spring", db)).toBeNull();
    expect(await getPageTakedown("ten_A", "a/b", db)).toBeNull();
    expect(await getPageTakedown("ten~A", "spring", db)).toBeNull();
    await expect(putPageTakedown({ ...rec, campaignId: "a/b" }, db)).rejects.toThrow();
  });
});
