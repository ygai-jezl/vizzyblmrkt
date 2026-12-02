import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import {
  addressOf,
  checkPublisherNow,
  getPublisher,
  listPublishers,
  nameFromAddress,
  removePublisher,
  retryPublisher,
  updatePublisher,
  watchPublisher,
  type StoreDeps,
} from "./store";
import { NO_FEED_MESSAGE, PROBLEM_TEXT, PUBLISHER_ERRORS, SIGNAL_NEEDS, publisherErrorText, signalNeedsText, tooManyText, watchedCountText, watchFullText } from "./words";

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", email: "admin@example.com", role: "admin" } as TenantContext;
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "system" };

let db: FakeFirestore;
let tenant: Partial<Tenant> | null;
let deps: StoreDeps;

beforeEach(() => {
  db = new FakeFirestore();
  tenant = null;
  deps = { db, now: () => new Date("2026-12-02T12:00:00Z"), loadTenant: async () => tenant as Tenant | null };
});
afterEach(() => vi.unstubAllEnvs());

const watch = (address: string, context = A) => watchPublisher(context, { address }, deps);

describe("watching a publisher", () => {
  it("takes a site, a section or a feed, as a public https address, and names it from its site", () => {
    expect(addressOf("health-desk.example")).toEqual({ ok: true, url: "https://health-desk.example/", site: "health-desk.example" });
    expect(addressOf("http://www.health-desk.example/running/#top")).toEqual({ ok: true, url: "https://www.health-desk.example/running/", site: "health-desk.example" });
    expect(addressOf("https://news.health-desk.example/feed.xml")).toMatchObject({ ok: true, site: "health-desk.example" });
    expect(addressOf("")).toEqual({ ok: false, error: "address_required" });
    expect(addressOf("ftp://health-desk.example")).toEqual({ ok: false, error: "address_not_https" });
    expect(addressOf("https://localhost/feed")).toEqual({ ok: false, error: "address_invalid" });
    expect(addressOf("https://10.0.0.1/feed")).toEqual({ ok: false, error: "address_invalid" });
    expect(nameFromAddress("https://www.the-health-desk.example/running/")).toBe("The Health Desk");
  });

  it("starts it finding its feed, never on the brand map, and refuses the same address twice", async () => {
    const r = await watch("www.health-desk.example/running/");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value).toMatchObject({ status: "finding", address: "https://www.health-desk.example/running/", site: "health-desk.example", name: "Health Desk", ring: "", pending: "", waiting: 0, addedBy: "admin@example.com" });
    expect(r.value.id).toMatch(/^pub_[a-z0-9]{24}$/);
    expect(await watch("https://www.health-desk.example/running")).toMatchObject({ ok: false, status: 409, error: "already_watching", id: r.value.id });
    // Another section of the same site is another publisher.
    expect((await watch("https://www.health-desk.example/food/")).ok).toBe(true);
    expect(db.collectionCalls("brand_maps")).toBe(0);
    expect(db.collectionCalls("competitors")).toBe(0);
  });

  it("stops at the most any brand may watch (10) with no plan limit", async () => {
    for (let i = 0; i < 10; i += 1) expect((await watch(`https://desk${i}.example/`)).ok).toBe(true);
    expect(await watch("https://desk10.example/")).toEqual({ ok: false, status: 409, error: "too_many" });
  });

  it("stops at the plan's limit with the watch limits on, naming it, and a brand's own number wins", async () => {
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    tenant = { id: "ten_A", orgPlan: "pro" } as Partial<Tenant>;
    expect((await watch("https://desk1.example/")).ok).toBe(true);
    expect((await watch("https://desk2.example/")).ok).toBe(true);
    expect(await watch("https://desk3.example/")).toEqual({ ok: false, status: 409, error: "too_many", limit: 2, from: "plan" });
    tenant = { id: "ten_A", orgPlan: "pro", featureLimits: { publishers_watched: 3 } } as Partial<Tenant>;
    expect((await watch("https://desk3.example/")).ok).toBe(true);
    // A brand number past the ceiling still stops at 10.
    tenant = { id: "ten_A", orgPlan: "pro", featureLimits: { publishers_watched: 99 } } as Partial<Tenant>;
    for (let i = 4; i <= 10; i += 1) expect((await watch(`https://desk${i}.example/`)).ok).toBe(true);
    expect(await watch("https://desk11.example/")).toMatchObject({ ok: false, error: "too_many", limit: 10, from: "brand" });
  });

  it("keeps every publisher a brand over its limit watches, and adds none until it is under", async () => {
    for (let i = 0; i < 3; i += 1) await watch(`https://desk${i}.example/`);
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    tenant = { id: "ten_A", orgPlan: "free" } as Partial<Tenant>;
    expect(await watch("https://desk9.example/")).toMatchObject({ ok: false, error: "too_many", limit: 1 });
    expect(await listPublishers(A, deps)).toHaveLength(3);
  });

  it("renames, pauses and resumes, finds the feed again for a new address, and stops watching", async () => {
    const r = await watch("https://www.health-desk.example/");
    if (!r.ok) throw new Error(r.error);
    const id = r.value.id;
    expect((await updatePublisher(A, id, { name: "The Health Desk" }, deps)).ok).toBe(true);
    db.raw("publishers", id)!.status = "watching";
    db.raw("publishers", id)!.feedUrl = "https://www.health-desk.example/feed/";
    expect(await updatePublisher(A, id, { paused: true }, deps)).toMatchObject({ ok: true, value: { status: "paused" } });
    expect(await checkPublisherNow(A, id, deps)).toMatchObject({ ok: false, status: 409, error: "not_watching" });
    expect(await updatePublisher(A, id, { paused: false }, deps)).toMatchObject({ ok: true, value: { status: "watching", nextCheckAt: "2026-12-02T12:00:00.000Z" } });
    expect(await updatePublisher(A, id, { address: "https://www.health-desk.example/running/" }, deps)).toMatchObject({
      ok: true,
      value: { status: "finding", feedUrl: null, address: "https://www.health-desk.example/running/", name: "The Health Desk" },
    });
    expect(await updatePublisher(A, id, { address: "nope" }, deps)).toMatchObject({ ok: false, status: 400, error: "address_invalid" });
    expect(await removePublisher(A, id, deps)).toEqual({ ok: true, value: null });
    expect(await getPublisher(A, id, deps)).toBeNull();
  });

  it("tries again from the feed it has, or finds one from the start when none was found", async () => {
    const r = await watch("https://www.health-desk.example/");
    if (!r.ok) throw new Error(r.error);
    Object.assign(db.raw("publishers", r.value.id)!, { status: "needs_you", problem: "no_feed", failures: 0 });
    expect(await retryPublisher(A, r.value.id, deps)).toMatchObject({ ok: true, value: { status: "finding", problem: null } });
    Object.assign(db.raw("publishers", r.value.id)!, { status: "needs_you", problem: "feed_unreachable", failures: 3, feedUrl: "https://www.health-desk.example/feed/" });
    expect(await retryPublisher(A, r.value.id, deps)).toMatchObject({ ok: true, value: { status: "watching", problem: null, failures: 0 } });
  });

  it("never lets one brand see or change another's publisher", async () => {
    const r = await watch("https://www.health-desk.example/", B);
    if (!r.ok) throw new Error(r.error);
    expect(await listPublishers(A, deps)).toEqual([]);
    expect(await getPublisher(A, r.value.id, deps)).toBeNull();
    expect(await updatePublisher(A, r.value.id, { name: "Mine" }, deps)).toMatchObject({ ok: false, status: 404 });
    expect(await removePublisher(A, r.value.id, deps)).toMatchObject({ ok: false, status: 404 });
    expect(db.raw("publishers", r.value.id)).toMatchObject({ tenantId: "ten_B", name: "Health Desk" });
  });

  it("lists publishers without their ring or pending list, and reads an older copy's ring array leniently", async () => {
    const r = await watch("https://www.health-desk.example/");
    if (!r.ok) throw new Error(r.error);
    Object.assign(db.raw("publishers", r.value.id)!, { ring: "0123456789abcdef,fedcba9876543210", pending: "2026-12-01:0123456789abcdef", waiting: 1 });
    expect((await listPublishers(A, deps))[0]).toMatchObject({ ring: "", pending: "", waiting: 1 });
    expect((await getPublisher(A, r.value.id, deps))!).toMatchObject({ ring: "0123456789abcdef,fedcba9876543210", pending: "2026-12-01:0123456789abcdef" });
    // An array (an older copy's) reads as the same string; anything that isn't a hash is left out.
    db.raw("publishers", r.value.id)!.ring = ["0123456789abcdef", "not a hash", "fedcba9876543210"];
    expect((await getPublisher(A, r.value.id, deps))!.ring).toBe("0123456789abcdef,fedcba9876543210");
  });
});

describe("the words Publishers shows", () => {
  it("says the plan's limits, the signal needs line and every message in house style", () => {
    expect(watchedCountText(2, 2, "plan")).toBe("Watching 2 of 2 on your plan");
    expect(watchedCountText(2, 10, "default")).toBeNull();
    expect(tooManyText(2, "plan")).toBe("You can watch up to 2 publishers on your plan. Stop watching one to add another.");
    expect(publisherErrorText({ error: "too_many", limit: 1, from: "plan" })).toBe("You can watch up to 1 publisher on your plan. Stop watching one to add another.");
    expect(signalNeedsText(1, "plan")).toBe("Rising needs at least 2 publishers. Your plan watches 1.");
    expect(signalNeedsText(2, "plan")).toBe("Moving fast and new themes need 3 publishers. Your plan watches 2.");
    expect(signalNeedsText(5, "plan")).toBeNull();
    expect(signalNeedsText(1, "brand")).toBeNull();
    expect(PROBLEM_TEXT.no_feed).toBe(NO_FEED_MESSAGE);
    const lines = [
      ...Object.values(PROBLEM_TEXT),
      ...Object.values(PUBLISHER_ERRORS),
      ...Object.values(SIGNAL_NEEDS),
      watchFullText(3, 2, "plan"),
      watchFullText(2, 2, "plan"),
      watchFullText(10, 10, "default"),
      tooManyText(0, "brand"),
    ];
    for (const line of lines) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});
