import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import {
  addPageAddress,
  checkPageAddress,
  isPageTagCallLimited,
  listPageAddresses,
  PAGE_TAG_CHECK_LIMIT,
  recheckPageAddress,
  removePageAddress,
} from "./pageAddresses";
import { tagHtml } from "./tagVerify";

// A brand's page addresses proven by a tag: add, check, remove, and the audit line for each change.

afterEach(() => {
  vi.unstubAllEnvs();
  __resetRateLimitState();
});

const ORIGIN = "https://fernhill.base44.app";
const T0 = "2026-12-15T10:00:00.000Z";
const T1 = "2026-12-15T10:05:00.000Z";
const T2 = "2026-12-22T10:00:00.000Z";
const T3 = "2026-12-29T10:00:00.000Z";

const ctxA: TenantContext = { tenantId: "ten_a", region: "us", userId: "u_admin", role: "admin", source: "idtoken" };
const ctxB: TenantContext = { tenantId: "ten_b", region: "us", userId: "u_other", role: "admin", source: "idtoken" };

function tenant(name: string, over: Record<string, unknown> = {}) {
  return {
    tenantName: name,
    rootDomain: `${name.toLowerCase()}.example`,
    status: "active",
    region: "us",
    allowedOrigins: [`https://${name.toLowerCase()}.example`],
    ownerId: "u_owner",
    createdAt: T0,
    updatedAt: T0,
    ...over,
  };
}

function world() {
  const db = new FakeFirestore();
  db.seed("tenants", "ten_a", tenant("Fernhill"));
  db.seed("tenants", "ten_b", tenant("Other"));
  return db;
}

const withTag = (tag: string) => async () => `<html><head>${tag}</head><body></body></html>`;

async function grants(db: FakeFirestore) {
  const snap = await db.collection("domain_grants").get();
  return snap.docs.map((d) => d.data()).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

describe("addPageAddress", () => {
  it("adds a pending address with its tag, reading nothing", async () => {
    const db = world();
    const read = vi.fn();
    const r = await addPageAddress(ctxA, "fernhill.base44.app", { db, now: T0, read });
    expect(r).toMatchObject({ ok: true, added: true, address: { origin: ORIGIN, state: "pending", lastResult: null } });
    if (!r.ok) throw new Error("not added");
    expect(r.address.tag).toMatch(/^<meta name="yougrow-site-verification" content="[a-f0-9]{32}">$/);
    expect(read).not.toHaveBeenCalled();
    expect(await listPageAddresses(ctxA, { db })).toHaveLength(1);
    expect(await listPageAddresses(ctxB, { db })).toEqual([]);
  });

  it("refuses what can't be claimed, the brand's own verified domain, and a brand that isn't there", async () => {
    const db = world();
    expect(await addPageAddress(ctxA, "http://fernhill.base44.app", { db })).toEqual({ ok: false, error: "not_https" });
    expect(await addPageAddress(ctxA, "localhost", { db })).toEqual({ ok: false, error: "reserved" });
    expect(await addPageAddress(ctxA, "fernhill.example", { db })).toEqual({ ok: false, error: "already_verified" });
    expect(await addPageAddress({ ...ctxA, tenantId: "ten_gone" }, ORIGIN, { db })).toEqual({ ok: false, error: "no_brand" });
  });

  it("refuses an address another brand has as a verified domain or has proven by its tag", async () => {
    const db = world();
    expect(await addPageAddress(ctxA, "other.example", { db })).toEqual({ ok: false, error: "taken" });
    await addPageAddress(ctxB, ORIGIN, { db, now: T0 });
    const [b] = await listPageAddresses(ctxB, { db });
    await checkPageAddress(ctxB, ORIGIN, { db, now: T1, read: withTag(b!.tag) });
    expect(await addPageAddress(ctxA, ORIGIN, { db })).toEqual({ ok: false, error: "taken" });
  });
});

describe("checkPageAddress", () => {
  async function added() {
    const db = world();
    const r = await addPageAddress(ctxA, ORIGIN, { db, now: T0 });
    if (!r.ok) throw new Error("not added");
    return { db, tag: r.address.tag };
  }

  it("proves the address when its tag is in the head, and writes one grant line", async () => {
    const { db, tag } = await added();
    const read = vi.fn(withTag(tag));
    const r = await checkPageAddress(ctxA, ORIGIN, { db, now: T1, read });
    expect(r).toMatchObject({ ok: true, result: "found", address: { state: "proven", provenAt: T1 } });
    expect(read).toHaveBeenCalledWith(ORIGIN);
    expect(await grants(db)).toEqual([{ tenantId: "ten_a", host: "fernhill.base44.app", action: "grant", method: "page_tag", actorUid: "u_admin", createdAt: T1 }]);
    const brand = (await db.collection("tenants").doc("ten_a").get()).data();
    expect(brand?.pageTagOrigins).toEqual([ORIGIN]);
    expect(brand?.allowedOrigins).toEqual(["https://fernhill.example"]);
  });

  it("says what it found when the tag isn't there yet, and stays pending", async () => {
    const { db, tag } = await added();
    expect(await checkPageAddress(ctxA, ORIGIN, { db, now: T1, read: async () => `<head></head><body>${tag}</body>` })).toMatchObject({ result: "not_in_head", address: { state: "pending" } });
    expect(await checkPageAddress(ctxA, ORIGIN, { db, now: T1, read: withTag("") })).toMatchObject({ result: "missing", address: { state: "pending" } });
    expect(await checkPageAddress(ctxA, ORIGIN, { db, now: T1, read: async () => null })).toMatchObject({ result: "unreachable", address: { state: "pending" } });
    expect(await grants(db)).toEqual([]);
  });

  it("never proves it with another brand's tag", async () => {
    const { db } = await added();
    await addPageAddress(ctxB, ORIGIN, { db, now: T0 });
    const [b] = await listPageAddresses(ctxB, { db });
    expect(await checkPageAddress(ctxA, ORIGIN, { db, now: T1, read: withTag(b!.tag) })).toMatchObject({ result: "missing", address: { state: "pending" } });
  });

  it("calls it taken when another brand proved the same address first", async () => {
    const { db, tag } = await added();
    await addPageAddress(ctxB, ORIGIN, { db, now: T0 });
    const [b] = await listPageAddresses(ctxB, { db });
    await checkPageAddress(ctxB, ORIGIN, { db, now: T1, read: withTag(b!.tag) });
    const r = await checkPageAddress(ctxA, ORIGIN, { db, now: T2, read: withTag(`${tag}${b!.tag}`) });
    expect(r).toMatchObject({ result: "taken", address: { state: "dropped", droppedWhy: "taken" } });
    expect((await db.collection("tenants").doc("ten_a").get()).data()?.pageTagOrigins).toEqual([]);
  });

  it("checks only the brand's own addresses", async () => {
    const { db, tag } = await added();
    const read = vi.fn(withTag(tag));
    expect(await checkPageAddress(ctxB, ORIGIN, { db, read })).toEqual({ ok: false, error: "not_found" });
    expect(read).not.toHaveBeenCalled();
  });
});

describe("recheckPageAddress", () => {
  it("drops a proven address after two weekly misses, with a revoke line and no person", async () => {
    const db = world();
    const r = await addPageAddress(ctxA, ORIGIN, { db, now: T0 });
    if (!r.ok) throw new Error("not added");
    await checkPageAddress(ctxA, ORIGIN, { db, now: T1, read: withTag(r.address.tag) });
    const claim = async () => (await import("@/lib/tenant")).readPageTagClaims("ten_a", db).then((c) => c[0]!);
    expect((await recheckPageAddress("ten_a", await claim(), { db, now: T2, read: withTag("") }))?.claim).toMatchObject({ state: "proven", misses: 1 });
    expect((await recheckPageAddress("ten_a", await claim(), { db, now: T3, read: withTag("") }))?.claim).toMatchObject({ state: "dropped", droppedWhy: "tag_gone" });
    expect((await grants(db)).map((g) => [g.action, g.actorUid ?? null])).toEqual([["grant", "u_admin"], ["revoke", null]]);
  });
});

describe("removePageAddress", () => {
  it("removes a proven address with a revoke line, and only the brand's own", async () => {
    const db = world();
    const r = await addPageAddress(ctxA, ORIGIN, { db, now: T0 });
    if (!r.ok) throw new Error("not added");
    await checkPageAddress(ctxA, ORIGIN, { db, now: T1, read: withTag(r.address.tag) });
    expect(await removePageAddress(ctxB, ORIGIN, { db, now: T2 })).toEqual({ ok: false, error: "not_found" });
    expect(await removePageAddress(ctxA, ORIGIN, { db, now: T2 })).toEqual({ ok: true });
    expect(await listPageAddresses(ctxA, { db })).toEqual([]);
    expect((await grants(db)).map((g) => g.action)).toEqual(["grant", "revoke"]);
  });

  it("removes a pending address with no grant line", async () => {
    const db = world();
    await addPageAddress(ctxA, ORIGIN, { db, now: T0 });
    expect(await removePageAddress(ctxA, ORIGIN, { db, now: T1 })).toEqual({ ok: true });
    expect(await grants(db)).toEqual([]);
  });
});

describe("limits", () => {
  it("limits checks per brand, so one brand can't make YouGrow read a site over and over", async () => {
    const db = new FakeFirestore();
    for (let i = 0; i < PAGE_TAG_CHECK_LIMIT.burstLimit; i += 1) expect(await isPageTagCallLimited(ctxA, "check", db)).toBe(false);
    expect(await isPageTagCallLimited(ctxA, "check", db)).toBe(true);
    expect(await isPageTagCallLimited(ctxB, "check", db)).toBe(false);
    expect(await isPageTagCallLimited(ctxA, "add", db)).toBe(false);
  });
});
