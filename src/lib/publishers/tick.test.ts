import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { Tenant } from "@/lib/types/tenant";
import { dayDocId, daysBefore } from "./posts";
import { refreshBrandDue } from "./brandState";
import { cleanSlotOf, inCleanSlot, isScanTick, rotated, runPublisherChecks, type PublisherTickDeps } from "./tick";

/**
 * The scheduled job: setups first, then the checks due on a scan tick, then each brand's clean-up
 * in its own slot of the day, only with the switch on and for brands that may use Publishers.
 */

const TICK = 120_000;
const DAY = 86_400_000;
/** A scan tick (a multiple of 15 ticks). */
const SCAN = Math.floor(Date.parse("2026-12-02T12:00:00Z") / (15 * TICK)) * 15 * TICK;
const W = "https://www.health-desk.example";

const brand = (id: string, extra: Partial<Tenant> = {}) => ({ id, region: "us", ...extra }) as Tenant;
const feed = `<rss><channel><item><title>Running after 50</title><link>${W}/running/knees</link><pubDate>Tue, 01 Dec 2026 09:00:00 GMT</pubDate></item></channel></rss>`;
const fakeFetch = (async (raw: string) => {
  const ok = raw === `${W}/feed/` ? feed : raw.endsWith("/robots.txt") ? "User-agent: *\n" : null;
  const res = ok ? new Response(ok, { status: 200, headers: { "content-type": raw.endsWith(".txt") ? "text/plain" : "application/rss+xml" } }) : new Response("no", { status: 404 });
  Object.defineProperty(res, "url", { value: raw });
  return res;
}) as unknown as PublisherTickDeps["fetch"];

let db: FakeFirestore;
let t: number;
let deps: PublisherTickDeps;

function seedPublisher(id: string, tenantId: string, extra: Record<string, unknown> = {}) {
  db.seed("publishers", id, {
    tenantId,
    name: "The Health Desk",
    address: `${W}/`,
    site: "health-desk.example",
    feedUrl: `${W}/feed/`,
    feedKind: "feed",
    reader: "direct",
    status: "watching",
    problem: null,
    failures: 0,
    ring: [],
    learningUntil: null,
    nextCheckAt: new Date(SCAN - 1000).toISOString(),
    lastCheckAt: new Date(SCAN - DAY).toISOString(),
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
    ...extra,
  });
}

beforeEach(() => {
  db = new FakeFirestore();
  t = SCAN;
  deps = {
    db,
    fetch: fakeFetch,
    clock: () => t,
    now: () => new Date(t),
    listTenants: async () => [brand("ten_A"), brand("ten_B")],
    loadSubjects: async () => ({ subjects: [], stored: new Map() }),
    memory: () => ({ heapUsed: 0 }),
  };
  vi.stubEnv("COMPETITORS_ENABLED", "true");
  vi.stubEnv("PUBLISHERS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the publishers job", () => {
  it("does nothing, and reads nothing, with the switch off", async () => {
    vi.stubEnv("PUBLISHERS_ENABLED", "");
    seedPublisher("pub_aaaaaaaaaaaa", "ten_A");
    const listTenants = vi.fn(async () => [brand("ten_A")]);
    const r = await runPublisherChecks({ deadlineMs: t + 40_000 }, { ...deps, listTenants });
    expect(r).toMatchObject({ brands: 0, checks: 0, setups: 0 });
    expect(listTenants).not.toHaveBeenCalled();
    expect(db.collectionCalls("publishers")).toBe(0);
    vi.stubEnv("PUBLISHERS_ENABLED", "true");
    vi.stubEnv("COMPETITORS_ENABLED", "");
    expect((await runPublisherChecks({ deadlineMs: t + 40_000 }, { ...deps, listTenants })).brands).toBe(0);
  });

  it("checks the publishers that are due, and sets up new ones, on every tick, and says how many were due and ran", async () => {
    seedPublisher("pub_aaaaaaaaaaaa", "ten_A");
    seedPublisher("pub_bbbbbbbbbbbb", "ten_B", { nextCheckAt: new Date(SCAN + DAY).toISOString() });
    const r = await runPublisherChecks({ deadlineMs: t + 40_000 }, deps);
    expect(r).toMatchObject({ brands: 2, due: 1, checks: 1, setups: 0, failed: 0, scanned: true, heapDeltaMiB: 0 });
    expect(db.raw("publishers", "pub_aaaaaaaaaaaa")!.lastCheckAt).toBe(new Date(SCAN).toISOString());
    expect(db.raw("publisher_days", dayDocId("ten_A", "2026-12-01"))).toBeDefined();
    // Not a scan tick: it carries on with what is due too, setups first (a setup that finds its feed checks it at once).
    t = SCAN + TICK;
    expect(isScanTick(t)).toBe(false);
    seedPublisher("pub_cccccccccccc", "ten_B", { status: "finding", feedUrl: null, nextCheckAt: null, lastCheckAt: null });
    seedPublisher("pub_dddddddddddd", "ten_A", { nextCheckAt: new Date(SCAN).toISOString() });
    // As the store does whenever it saves a publisher: the brand's due record is kept.
    for (const id of ["ten_A", "ten_B"]) await refreshBrandDue({ tenantId: id, region: "us", source: "system" }, { db });
    const r2 = await runPublisherChecks({ deadlineMs: t + 40_000 }, deps);
    expect(r2).toMatchObject({ due: 2, setups: 1, checks: 2, scanned: false });
    expect(db.raw("publishers", "pub_cccccccccccc")!.status).toBe("watching");
    expect(db.raw("publishers", "pub_dddddddddddd")!.lastCheckAt).toBe(new Date(t).toISOString());
  });

  it("takes the longest overdue first, and counts only the checks that ran", async () => {
    seedPublisher("pub_aaaaaaaaaaaa", "ten_A", { nextCheckAt: new Date(SCAN - 1_000).toISOString() });
    seedPublisher("pub_bbbbbbbbbbbb", "ten_B", { nextCheckAt: new Date(SCAN - 9 * 3_600_000).toISOString() });
    // Another caller holds the newer one's lease: it is due, but no check runs for it.
    db.raw("publishers", "pub_aaaaaaaaaaaa")!.leaseUntil = new Date(SCAN + 600_000).toISOString();
    const r = await runPublisherChecks({ deadlineMs: t + 40_000 }, deps);
    expect(r).toMatchObject({ due: 2, checks: 1 });
    expect(db.raw("publishers", "pub_bbbbbbbbbbbb")!.lastCheckAt).toBe(new Date(SCAN).toISOString());
    expect(db.raw("publishers", "pub_aaaaaaaaaaaa")!.lastCheckAt).toBe(new Date(SCAN - DAY).toISOString());
  });

  it("matches waiting posts in spare time on a scan tick", async () => {
    const day = "2026-12-01";
    const hash = "0123456789abcdef";
    db.seed("publisher_days", dayDocId("ten_A", day), { tenantId: "ten_A", day, month: "2026-12", posts: { [hash]: { t: "Running after 50", p: "pub_aaaaaaaaaaaa", ps: ["pub_aaaaaaaaaaaa"], s: null, u: `${W}/running/knees` } }, c: {} });
    seedPublisher("pub_aaaaaaaaaaaa", "ten_A", { nextCheckAt: new Date(SCAN + DAY).toISOString(), pending: `${day}:${hash}`, waiting: 1 });
    const embed = vi.fn(async (items: Array<{ content: string }>) => items.map(() => [1, 0, 0]));
    const withMap = { ...deps, embed, loadSubjects: async () => ({ subjects: [{ id: "sub_runs01", name: "Running", questions: [] }], stored: new Map() }) };
    t = SCAN + TICK;
    expect((await runPublisherChecks({ deadlineMs: t + 40_000 }, withMap)).drained).toBe(0);
    t = SCAN;
    const r = await runPublisherChecks({ deadlineMs: t + 40_000 }, withMap);
    expect(r).toMatchObject({ due: 0, drained: 1 });
    expect(db.raw("publishers", "pub_aaaaaaaaaaaa")).toMatchObject({ pending: "", waiting: 0 });
    expect((db.raw("publisher_days", dayDocId("ten_A", day))!.posts as Record<string, { s: unknown }>)[hash]!.s).toEqual(["sub_runs01"]);
  });

  it("runs only for brands that may use Publishers", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "publishers");
    seedPublisher("pub_aaaaaaaaaaaa", "ten_A");
    seedPublisher("pub_bbbbbbbbbbbb", "ten_B");
    const listTenants = async () => [brand("ten_A", { grantedFeatures: ["publishers"] }), brand("ten_B")];
    const r = await runPublisherChecks({ deadlineMs: t + 40_000 }, { ...deps, listTenants });
    expect(r).toMatchObject({ brands: 1, checks: 1 });
    expect(db.raw("publishers", "pub_bbbbbbbbbbbb")!.lastCheckAt).toBe(new Date(SCAN - DAY).toISOString());
  });

  it("starts nothing with too little time left", async () => {
    seedPublisher("pub_aaaaaaaaaaaa", "ten_A");
    const r = await runPublisherChecks({ deadlineMs: t + 5_000 }, deps);
    expect(r).toMatchObject({ checks: 0, setups: 0 });
  });

  it("cleans a brand that lost the grant but still has days: with no marker yet, or one more than a day old", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "publishers");
    const ahead = (slot: number) => SCAN + ((slot - (Math.floor(SCAN / TICK) % 720) + 720) % 720) * TICK;
    t = ahead(cleanSlotOf("ten_B"));
    const old = dayDocId("ten_B", daysBefore(t, 120));
    db.seed("publisher_days", old, { tenantId: "ten_B", day: daysBefore(t, 120), posts: {}, c: {} });
    // No marker (it lost the grant before its first clean up): one small look finds days, and they go.
    let r = await runPublisherChecks({ deadlineMs: t + 40_000 }, deps);
    expect(r).toMatchObject({ cleaned: 1, brands: 0 });
    expect(db.raw("publisher_days", old)).toBeUndefined();
    // A marker an hour old: left alone; three days old: cleaned again.
    db.seed("publisher_days", old, { tenantId: "ten_B", day: daysBefore(t, 120), posts: {}, c: {} });
    db.seed("publisher_days", "pd_ten_B_state", { tenantId: "ten_B", cleanedThrough: daysBefore(t, 125), cleanedAt: new Date(t - 3_600_000).toISOString() });
    expect((await runPublisherChecks({ deadlineMs: t + 40_000 }, deps)).cleaned).toBe(0);
    db.seed("publisher_days", "pd_ten_B_state", { tenantId: "ten_B", cleanedThrough: daysBefore(t, 125), cleanedAt: new Date(t - 3 * DAY).toISOString() });
    r = await runPublisherChecks({ deadlineMs: t + 40_000 }, deps);
    expect(r.cleaned).toBe(1);
    // A brand that never had days costs one look and nothing more.
    expect(db.raw("publisher_days", "pd_ten_A_state")).toBeUndefined();
  });

  it("checks nothing for a stopped brand, and still cleans its old days (Work task 81)", async () => {
    const ahead = (slot: number) => SCAN + ((slot - (Math.floor(SCAN / TICK) % 720) + 720) % 720) * TICK;
    t = ahead(cleanSlotOf("ten_B"));
    const old = dayDocId("ten_B", daysBefore(t, 120));
    db.seed("publisher_days", old, { tenantId: "ten_B", day: daysBefore(t, 120), posts: {}, c: {} });
    seedPublisher("pub_bbbbbbbbbbbb", "ten_B", { nextCheckAt: new Date(t - 1000).toISOString() });
    await refreshBrandDue({ tenantId: "ten_B", region: "us", source: "system" }, { db });
    const listTenants = (status: string) => async () => [brand("ten_B", { status } as Partial<Tenant>)];
    expect(await runPublisherChecks({ deadlineMs: t + 40_000 }, { ...deps, listTenants: listTenants("suspended") })).toMatchObject({ brands: 0, due: 0, checks: 0, cleaned: 1 });
    expect(db.raw("publisher_days", old)).toBeUndefined();
    // Started again, the check that was due runs.
    expect(await runPublisherChecks({ deadlineMs: t + 40_000 }, { ...deps, listTenants: listTenants("active") })).toMatchObject({ brands: 1, checks: 1 });
  });

  it("costs one small read for a brand with nothing due, and reads its publishers once one is", async () => {
    seedPublisher("pub_aaaaaaaaaaaa", "ten_A", { nextCheckAt: new Date(SCAN + DAY).toISOString() });
    // The scan reads every brand and keeps its due record.
    await runPublisherChecks({ deadlineMs: t + 40_000 }, deps);
    expect(db.raw("publisher_days", "pd_ten_A_state")).toMatchObject({ nextDueAt: new Date(SCAN + DAY).toISOString(), finding: 0 });
    t = SCAN + TICK;
    const before = db.collectionCalls("publishers");
    const quiet = await runPublisherChecks({ deadlineMs: t + 40_000 }, deps);
    // Both brands have a record from the scan, and nothing due: each costs that one read.
    expect(quiet).toMatchObject({ brands: 2, read: 0, due: 0 });
    expect(db.collectionCalls("publishers") - before).toBe(0);
    // A brand with no record yet is read once and given one.
    await forTenant({ tenantId: "ten_B", region: "us", source: "system" }, db).publisherDays.delete("pd_ten_B_state");
    expect((await runPublisherChecks({ deadlineMs: t + 40_000 }, deps)).read).toBe(1);
    expect((await runPublisherChecks({ deadlineMs: t + 40_000 }, deps)).read).toBe(0);
    // Its check falls due: read, and checked.
    t = SCAN + DAY + TICK;
    const busy = await runPublisherChecks({ deadlineMs: t + 40_000 }, deps);
    expect(busy).toMatchObject({ read: 1, due: 1, checks: 1 });
  });

  it("starts with a different brand each tick", () => {
    const brands = ["a", "b", "c"];
    expect(rotated(brands, 0)).toEqual(["a", "b", "c"]);
    expect(rotated(brands, TICK)).toEqual(["b", "c", "a"]);
    expect(rotated(brands, 2 * TICK)).toEqual(["c", "a", "b"]);
    expect(rotated([], TICK)).toEqual([]);
  });

  it("claims, reads and saves nothing for a brand whose posts wait but which has no subjects", async () => {
    const day = "2026-12-01";
    seedPublisher("pub_aaaaaaaaaaaa", "ten_A", { nextCheckAt: new Date(SCAN + DAY).toISOString(), pending: `${day}:0123456789abcdef`, waiting: 1 });
    const updated = db.raw("publishers", "pub_aaaaaaaaaaaa")!.updatedAt;
    const r = await runPublisherChecks({ deadlineMs: t + 40_000 }, deps);
    expect(r.drained).toBe(0);
    expect(db.raw("publishers", "pub_aaaaaaaaaaaa")!.updatedAt).toBe(updated);
    expect(db.raw("publishers", "pub_aaaaaaaaaaaa")!.leaseUntil).toBeUndefined();
  });

  it("deletes a brand's days 120 days old once a day, in the brand's own slot", async () => {
    const old = dayDocId("ten_A", daysBefore(SCAN, 120));
    db.seed("publisher_days", old, { tenantId: "ten_A", day: daysBefore(SCAN, 120), posts: {}, updatedAt: "" });
    // Not this brand's slot: kept.
    const ahead = (slot: number) => SCAN + ((slot - (Math.floor(SCAN / TICK) % 720) + 720) % 720) * TICK;
    t = ahead((cleanSlotOf("ten_A") + 1) % 720);
    expect(inCleanSlot("ten_A", t)).toBe(false);
    await runPublisherChecks({ deadlineMs: t + 40_000 }, deps);
    expect(db.raw("publisher_days", old)).toBeDefined();
    // Its slot: gone.
    t = ahead(cleanSlotOf("ten_A"));
    expect(inCleanSlot("ten_A", t)).toBe(true);
    const r = await runPublisherChecks({ deadlineMs: t + 40_000 }, deps);
    expect(r.cleaned).toBe(1);
    expect(db.raw("publisher_days", old)).toBeUndefined();
  });
});
