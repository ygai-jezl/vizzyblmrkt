import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { Tenant } from "@/lib/types/tenant";
import { dayDocId, daysBefore } from "./posts";
import { cleanSlotOf, inCleanSlot, isScanTick, runPublisherChecks, type PublisherTickDeps } from "./tick";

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

  it("checks the publishers that are due on a scan tick, and sets up new ones on any tick", async () => {
    seedPublisher("pub_aaaaaaaaaaaa", "ten_A");
    seedPublisher("pub_bbbbbbbbbbbb", "ten_B", { nextCheckAt: new Date(SCAN + DAY).toISOString() });
    const r = await runPublisherChecks({ deadlineMs: t + 40_000 }, deps);
    expect(r).toMatchObject({ brands: 2, checks: 1, setups: 0, failed: 0, scanned: true, heapDeltaMiB: 0 });
    expect(db.raw("publishers", "pub_aaaaaaaaaaaa")!.lastCheckAt).toBe(new Date(SCAN).toISOString());
    expect(db.raw("publisher_days", dayDocId("ten_A", "2026-12-01"))).toBeDefined();
    // Not a scan tick: only setups.
    t = SCAN + TICK;
    expect(isScanTick(t)).toBe(false);
    seedPublisher("pub_cccccccccccc", "ten_B", { status: "finding", feedUrl: null, nextCheckAt: null, lastCheckAt: null });
    seedPublisher("pub_dddddddddddd", "ten_A", { nextCheckAt: new Date(SCAN).toISOString() });
    const r2 = await runPublisherChecks({ deadlineMs: t + 40_000 }, deps);
    expect(r2).toMatchObject({ setups: 1, checks: 0, scanned: false });
    expect(db.raw("publishers", "pub_cccccccccccc")!.status).toBe("watching");
    expect(db.raw("publishers", "pub_dddddddddddd")!.lastCheckAt).toBe(new Date(SCAN - DAY).toISOString());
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
