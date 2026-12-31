import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import type { FirestoreLike } from "./types";
import { addPageReport, decidePageReport, deletePageReportsFor, getPageReport, listPageReports, listPageReportsFor, movePageReportsFor, PAGE_REPORTS_LISTED, type PageReportDecision } from "./pageReports";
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

const by = (from: PageReportDecision["from"], state: PageReportDecision["state"]): PageReportDecision => ({ from, state, decidedAt: "2026-12-14T12:00:00Z", decidedBy: "u1" });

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
    expect((await listPageReports("open", db)).reports.map((r) => r.id)).toEqual([b.id, a.id]);
  });

  it("lists one idea's reports for that brand only, records a decision, and erases them", async () => {
    const fake = new FakeFirestore();
    const db = fake as unknown as FirestoreLike;
    const mine = await addPageReport({ ...base, createdAt: "2026-12-14T10:00:00Z" }, db);
    const other = await addPageReport({ ...base, tenantId: "ten_B", createdAt: "2026-12-14T10:00:00Z" }, db);
    expect((await listPageReportsFor("ten_A", "spring", db)).map((r) => r.id)).toEqual([mine.id]);
    expect(await decidePageReport(mine, by("open", "dismissed"), db)).toBe(true);
    expect(await getPageReport(mine.id, db)).toMatchObject({ state: "dismissed", decidedBy: "u1" });
    expect((await listPageReports("open", db)).reports).toHaveLength(1);
    expect(await deletePageReportsFor("ten_A", "spring", db)).toBe(1);
    expect(await getPageReport(mine.id, db)).toBeNull();
    expect(await getPageReport(other.id, db)).not.toBeNull();
  });

  it("lists the newest reports in a state, newest first, when there are more than one read returns", async () => {
    const fake = new FakeFirestore();
    const db = fake as unknown as FirestoreLike;
    const ids = await reportsAMinuteApart(db, PAGE_REPORTS_LISTED + 5);
    const { reports: listed, more } = await listPageReports("open", db);
    expect([listed.length, more]).toEqual([PAGE_REPORTS_LISTED, true]);
    // Asked to go further down, it does.
    const all = await listPageReports("open", db, PAGE_REPORTS_LISTED + 5);
    expect(all.reports.map((r) => r.id)).toEqual([...ids].reverse());
    expect(all.more).toBe(false);
    expect(listed[0]!.id).toBe(ids.at(-1));
    expect(listed.map((r) => r.id)).not.toContain(ids[4]);
    expect(listed.map((r) => r.createdAt)).toEqual([...listed.map((r) => r.createdAt)].sort().reverse());
  });

  it("reads them unordered and sorts them while the index is missing or building, and throws any other error", async () => {
    const fake = new FakeFirestore();
    const ids = await reportsAMinuteApart(fake as unknown as FirestoreLike, 3);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const building = Object.assign(new Error("9 FAILED_PRECONDITION: The query requires an index. That index is currently building."), { code: 9 });
    expect(await listPageReports("open", orderFails(fake, building))).toMatchObject({ reports: [...ids].reverse().map((id) => ({ id })), more: false });
    // As far down as was asked for, and no further, and it still knows there are others.
    expect(await listPageReports("open", orderFails(fake, building), 2)).toMatchObject({ reports: [{}, {}], more: true });
    expect((await listPageReports("open", orderFails(fake, building), 2)).reports).toHaveLength(2);
    // More than one read lists: it says so, and gives them all when asked to go that far.
    await reportsAMinuteApart(fake as unknown as FirestoreLike, PAGE_REPORTS_LISTED);
    expect((await listPageReports("open", orderFails(fake, building))).more).toBe(true);
    expect((await listPageReports("open", orderFails(fake, building), PAGE_REPORTS_LISTED * 2)).reports).toHaveLength(PAGE_REPORTS_LISTED + 3);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("page_reports index is missing or building"));
    await expect(listPageReports("open", orderFails(fake, Object.assign(new Error("14 UNAVAILABLE"), { code: 14 })))).rejects.toThrow("UNAVAILABLE");
    warn.mockRestore();
  });

  it("still says there are older ones when one of the newest can't be read", async () => {
    const fake = new FakeFirestore();
    const db = fake as unknown as FirestoreLike;
    const ids = await reportsAMinuteApart(db, 5);
    fake.seed("page_reports", "prp_odd", { tenantId: "ten_A", campaignId: "spring", state: "open", createdAt: "2026-12-20T10:00:00Z" }); // no region
    const first = await listPageReports("open", db, 3);
    expect(first).toEqual({ reports: [...ids].reverse().slice(0, 3).map((id) => expect.objectContaining({ id })), more: true });
    // The odd one is never shown, and asked to go all the way down, the list says that is the end.
    const all = await listPageReports("open", db, 10);
    expect([all.reports.map((r) => r.id), all.more]).toEqual([[...ids].reverse(), false]);
  });

  it("lists one state of an idea's reports, and erases every one of them past what one read returns", async () => {
    const fake = new FakeFirestore();
    const db = fake as unknown as FirestoreLike;
    for (let i = 0; i < PAGE_REPORTS_LISTED + 5; i++) await addPageReport({ ...base, createdAt: "2026-12-14T10:00:00Z" }, db);
    const dismissed = await addPageReport({ ...base, createdAt: "2026-12-14T10:00:00Z" }, db);
    await decidePageReport(dismissed, by("open", "dismissed"), db);
    await putPageTakedown({ tenantId: "ten_A", campaignId: "spring", reason: "spam", reportId: null, takenDownAt: "x", takenDownBy: "u1" }, db);
    expect((await listPageReportsFor("ten_A", "spring", db, "dismissed")).map((r) => r.id)).toEqual([dismissed.id]);
    expect(await movePageReportsFor("ten_A", "spring", by("open", "taken_down"), db)).toBe(PAGE_REPORTS_LISTED + 5);
    expect(await deletePageReportsFor("ten_A", "spring", db)).toBe(PAGE_REPORTS_LISTED + 6);
    expect(fake.dump("page_reports")).toEqual([]);
  });
});

describe("deciding on a report", () => {
  const down = (db: FirestoreLike) => getPageTakedown("ten_A", "spring", db);
  async function two() {
    const fake = new FakeFirestore();
    const db = fake as unknown as FirestoreLike;
    const [one, other] = [await addPageReport({ ...base, createdAt: "2026-12-14T10:00:00Z" }, db), await addPageReport({ ...base, createdAt: "2026-12-14T11:00:00Z" }, db)];
    const state = async (r: { id: string }) => (await getPageReport(r.id, db))?.state;
    return { fake, db, one, other, state };
  }

  it("takes the page down and puts it back in the same write as the report", async () => {
    const { db, one, state } = await two();
    expect(await decidePageReport(one, by("open", "taken_down"), db)).toBe(true);
    expect([await state(one), await down(db)]).toEqual(["taken_down", { tenantId: "ten_A", campaignId: "spring", reason: "spam", reportId: one.id, takenDownAt: "2026-12-14T12:00:00Z", takenDownBy: "u1" }]);
    expect(await decidePageReport(one, by("open", "dismissed"), db)).toBe(false);
    expect(await decidePageReport(one, by("taken_down", "restored"), db)).toBe(true);
    expect([await state(one), await down(db)]).toEqual(["restored", null]);
    expect(await decidePageReport({ ...one, id: "prp_gone" }, by("open", "taken_down"), db)).toBe(false);
    expect(await down(db)).toBeNull();
  });

  it("never leaves a page down with no report to restore it from, whoever decides at the same moment", async () => {
    const { fake, db, one, state } = await two();
    fake.onBeforeCommit = async () => void (await decidePageReport(one, by("open", "dismissed"), db));
    expect(await decidePageReport(one, by("open", "taken_down"), db)).toBe(false);
    expect([await state(one), await down(db)]).toEqual(["dismissed", null]);
  });

  it("is done when it went in and its answer was lost", async () => {
    const { fake, db, one, state } = await two();
    fake.answerLost = () => {};
    expect(await decidePageReport(one, by("open", "taken_down"), db)).toBe(true);
    expect([await state(one), (await down(db))?.reportId]).toEqual(["taken_down", one.id]);
  });

  it("has the other reports follow only what the page still says", async () => {
    const { db, one, other, state } = await two();
    expect(await movePageReportsFor("ten_A", "spring", by("open", "taken_down"), db)).toBe(0);
    await decidePageReport(one, by("open", "taken_down"), db);
    expect(await movePageReportsFor("ten_A", "spring", by("taken_down", "restored"), db)).toBe(0);
    expect(await movePageReportsFor("ten_A", "spring", by("open", "taken_down"), db)).toBe(1);
    expect(await state(other)).toBe("taken_down");
    // Down already: the first take down stands.
    expect((await down(db))?.reportId).toBe(one.id);
  });

  it("keeps the one report a page is down for when its idea's reports are erased, and only while it is down", async () => {
    const { fake, db, one, other, state } = await two();
    await decidePageReport(other, by("open", "taken_down"), db);
    await movePageReportsFor("ten_A", "spring", by("open", "taken_down"), db);
    expect(await deletePageReportsFor("ten_A", "spring", db)).toBe(1);
    expect([await state(one), await state(other)]).toEqual([undefined, "taken_down"]);
    await decidePageReport(other, by("taken_down", "restored"), db);
    expect(await deletePageReportsFor("ten_A", "spring", db)).toBe(1);
    expect(fake.dump("page_reports")).toEqual([]);
  });

  it("keeps the row to restore it from when the page is taken down while its idea's reports are being erased", async () => {
    const alone = async () => {
      const w = await two();
      await w.db.collection("page_reports").doc(w.other.id).delete();
      return w;
    };
    const kept = await alone();
    kept.fake.onBeforeCommit = async () => void (await decidePageReport(kept.one, by("open", "taken_down"), kept.db));
    expect(await deletePageReportsFor("ten_A", "spring", kept.db)).toBe(0);
    expect([await kept.state(kept.one), (await down(kept.db))?.reportId]).toEqual(["taken_down", kept.one.id]);
    // And none comes down for a report that went with its idea.
    const gone = await alone();
    gone.fake.onBeforeCommit = async () => void (await deletePageReportsFor("ten_A", "spring", gone.db));
    expect(await decidePageReport(gone.one, by("open", "taken_down"), gone.db)).toBe(false);
    expect(await down(gone.db)).toBeNull();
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
