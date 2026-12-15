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

function grants(db: FakeFirestore) {
  return db.dump("domain_grants").sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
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
    expect(await addPageAddress(ctxA, ORIGIN, { db, now: T2 })).toEqual({ ok: false, error: "taken" });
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
    expect(grants(db)).toEqual([{ tenantId: "ten_a", host: "fernhill.base44.app", action: "grant", method: "page_tag", actorUid: "u_admin", createdAt: T1 }]);
    const brand = db.raw("tenants", "ten_a");
    expect(brand?.pageTagOrigins).toEqual([ORIGIN]);
    expect(brand?.allowedOrigins).toEqual(["https://fernhill.example"]);
  });

  it("says what it found when the tag isn't there yet, and stays pending", async () => {
    const { db, tag } = await added();
    expect(await checkPageAddress(ctxA, ORIGIN, { db, now: T1, read: async () => `<head></head><body>${tag}</body>` })).toMatchObject({ result: "not_in_head", address: { state: "pending" } });
    expect(await checkPageAddress(ctxA, ORIGIN, { db, now: T1, read: withTag("") })).toMatchObject({ result: "missing", address: { state: "pending" } });
    expect(await checkPageAddress(ctxA, ORIGIN, { db, now: T1, read: async () => null })).toMatchObject({ result: "unreachable", address: { state: "pending" } });
    expect(grants(db)).toEqual([]);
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
    expect(db.raw("tenants", "ten_a")?.pageTagOrigins).toEqual([]);
  });

  it("checks only the brand's own addresses", async () => {
    const { db, tag } = await added();
    const read = vi.fn(withTag(tag));
    expect(await checkPageAddress(ctxB, ORIGIN, { db, read })).toEqual({ ok: false, error: "not_found" });
    expect(read).not.toHaveBeenCalled();
  });
});

describe("who holds an address", () => {
  const TOKEN_B = "b".repeat(32);
  const heldBy = (provenAt: string, lastFoundAt: string) => ({ pageTagOrigins: [ORIGIN], pageTagClaims: [{ origin: ORIGIN, token: TOKEN_B, state: "proven", addedAt: provenAt, provenAt, lastCheckAt: lastFoundAt, lastFoundAt }] });

  it("lets a brand add an address another brand's old proof no longer covers", async () => {
    const db = world();
    db.seed("tenants", "ten_b", tenant("Other", heldBy("2026-11-01T00:00:00.000Z", "2026-11-20T00:00:00.000Z")));
    expect(await addPageAddress(ctxA, ORIGIN, { db, now: T2 })).toMatchObject({ ok: true });
    db.seed("tenants", "ten_b", tenant("Other", heldBy("2026-11-01T00:00:00.000Z", "2026-12-20T00:00:00.000Z")));
    expect(await addPageAddress(ctxA, "https://second.base44.app", { db, now: T2 })).toMatchObject({ ok: true });
    expect(await removePageAddress(ctxA, ORIGIN, { db, now: T2 })).toEqual({ ok: true });
    expect(await addPageAddress(ctxA, ORIGIN, { db, now: T2 })).toEqual({ ok: false, error: "taken" });
  });

  it("calls an address taken once another brand verified it by DNS, even after it was proven", async () => {
    const db = world();
    const r = await addPageAddress(ctxA, ORIGIN, { db, now: T0 });
    if (!r.ok) throw new Error("not added");
    await checkPageAddress(ctxA, ORIGIN, { db, now: T1, read: withTag(r.address.tag) });
    db.seed("tenants", "ten_b", tenant("Other", { allowedOrigins: [ORIGIN] }));
    expect(await checkPageAddress(ctxA, ORIGIN, { db, now: T2, read: withTag(r.address.tag) })).toMatchObject({ result: "taken", address: { state: "dropped", droppedWhy: "taken" } });
  });

  it("keeps an address with the brand that proved it first when both brands' tags are on the page", async () => {
    const db = world();
    const r = await addPageAddress(ctxA, ORIGIN, { db, now: T0 });
    if (!r.ok) throw new Error("not added");
    await checkPageAddress(ctxA, ORIGIN, { db, now: T1, read: withTag(r.address.tag) });
    // Brand B proved it a moment later, in a race the one-brand check didn't see.
    db.seed("tenants", "ten_b", tenant("Other", heldBy(T2, T2)));
    const both = withTag(`${r.address.tag}<meta name="yougrow-site-verification" content="${TOKEN_B}">`);
    expect(await checkPageAddress(ctxA, ORIGIN, { db, now: T3, read: both })).toMatchObject({ result: "found", address: { state: "proven" } });
    expect(await checkPageAddress(ctxB, ORIGIN, { db, now: T3, read: both })).toMatchObject({ result: "taken", address: { state: "dropped" } });
  });
});

describe("a proof racing a DNS grant", () => {
  it("never brings back a live proof a DNS grant dropped while its page was being read", async () => {
    const db = world();
    const r = await addPageAddress(ctxA, ORIGIN, { db, now: T0 });
    if (!r.ok) throw new Error("not added");
    await checkPageAddress(ctxA, ORIGIN, { db, now: T1, read: withTag(r.address.tag) });
    // A's weekly check reads the page; meanwhile brand B verifies the origin by DNS, which drops A.
    const { provisionWebRouting } = await import("@/lib/domains/provision");
    db.onBeforeCommit = async () => {
      const granted = await provisionWebRouting({ tenantId: "ten_b", host: new URL(ORIGIN).hostname, ownership: { method: "dns_txt", verifiedAt: T2, verifiedBy: "u_other", evidence: "dns" }, now: T2, db, registrar: async () => ({ ok: true }), clock: () => Date.parse(T2) });
      expect(granted).toMatchObject({ ok: true, tagHoldsReleased: 1 });
    };
    const claim = (await (await import("@/lib/tenant")).readPageTagClaims("ten_a", db))[0]!;
    const out = await recheckPageAddress("ten_a", claim, { db, now: T2, read: withTag(r.address.tag) });
    expect(out).toMatchObject({ result: "taken", claim: { state: "dropped", droppedWhy: "taken" } });
    expect(db.raw("tenants", "ten_a")?.pageTagOrigins).toEqual([]);
    expect(grants(db).map((g) => [g.tenantId, g.action, g.method])).toEqual([
      ["ten_a", "grant", "page_tag"],
      ["ten_b", "grant", "dns_txt"],
      ["ten_a", "revoke", "page_tag"],
    ]);
  });

  it("drops a proof written just after another brand verified the origin by DNS", async () => {
    const db = world();
    const r = await addPageAddress(ctxA, ORIGIN, { db, now: T0 });
    if (!r.ok) throw new Error("not added");
    // Brand B's DNS grant lands after A's first ask of who holds the origin, before A's proof is written.
    db.onBeforeCommit = () => db.seed("tenants", "ten_b", tenant("Other", { allowedOrigins: [ORIGIN] }));
    const out = await checkPageAddress(ctxA, ORIGIN, { db, now: T1, read: withTag(r.address.tag) });
    expect(out).toMatchObject({ result: "taken", address: { state: "dropped", droppedWhy: "taken" } });
    expect(db.raw("tenants", "ten_a")?.pageTagOrigins).toEqual([]);
    expect(grants(db)).toEqual([]);
  });
});

describe("two brands' proofs racing", () => {
  const T1B = "2026-12-15T10:05:05.000Z";

  // Brand B's whole check runs while A's page read is slow: after A's first ask of who holds the
  // origin, before A's proof is written. B saw no holder, so only A's second ask can settle it.
  function slowFor(db: FakeFirestore, other: () => Promise<unknown>): FakeFirestore {
    db.onBeforeCommit = async () => {
      await other();
    };
    return db;
  }

  const liveHolders = async (db: FakeFirestore, nowMs: number) => {
    const { liveTagOrigins } = await import("@/lib/types/pageTag");
    return ["ten_a", "ten_b"].filter((id) => liveTagOrigins(db.raw("tenants", id) as never, nowMs).includes(ORIGIN));
  };

  it("never leaves two brands holding one address when a later check lands inside an earlier one", async () => {
    const db = world();
    const a = await addPageAddress(ctxA, ORIGIN, { db, now: T0 });
    const b = await addPageAddress(ctxB, ORIGIN, { db, now: T0 });
    if (!a.ok || !b.ok) throw new Error("not added");
    const page = withTag(`${a.address.tag}${b.address.tag}`);
    const slow = slowFor(db, () => checkPageAddress(ctxB, ORIGIN, { db, now: T1B, read: page }));
    await checkPageAddress(ctxA, ORIGIN, { db: slow, now: T1, read: page });
    expect(await liveHolders(db, Date.parse(T1B))).toHaveLength(1);
  });

  it("asks again when a lapsed proof is found again, so it can't come back beside a newer holder", async () => {
    const db = world();
    // A proved the address long ago; its tag was last found 20 days before this check.
    db.seed("tenants", "ten_a", tenant("Fernhill", { pageTagOrigins: [ORIGIN], pageTagClaims: [{ origin: ORIGIN, token: "a".repeat(32), state: "proven", addedAt: "2026-11-01T00:00:00.000Z", provenAt: "2026-11-01T00:00:00.000Z", lastCheckAt: "2026-11-25T00:00:00.000Z", lastFoundAt: "2026-11-25T00:00:00.000Z" }] }));
    const b = await addPageAddress(ctxB, ORIGIN, { db, now: T0 });
    if (!b.ok) throw new Error("not added");
    const page = withTag(`<meta name="yougrow-site-verification" content="${"a".repeat(32)}">${b.address.tag}`);
    const slow = slowFor(db, () => checkPageAddress(ctxB, ORIGIN, { db, now: T1B, read: page }));
    await checkPageAddress(ctxA, ORIGIN, { db: slow, now: T1, read: page });
    expect(await liveHolders(db, Date.parse(T1B))).toEqual(["ten_b"]);
    expect(grants(db).filter((g) => g.tenantId === "ten_a").map((g) => g.action)).toEqual(["revoke"]);
  });
});

describe("a check's time and its audit lines", () => {
  const TOKEN_A = "a".repeat(32);
  const iso = (ms: number) => new Date(ms).toISOString();

  it("judges a proof's lapse after the page read, so a proof that lapses during it can't keep the address", async () => {
    const db = world();
    let t = Date.parse(T2);
    // A's tag was last found 2 seconds short of the 16 day lapse when its weekly check starts.
    const lastFoundAt = iso(t - 16 * 24 * 60 * 60_000 + 2_000);
    db.seed("tenants", "ten_a", tenant("Fernhill", { pageTagOrigins: [ORIGIN], pageTagClaims: [{ origin: ORIGIN, token: TOKEN_A, state: "proven", addedAt: lastFoundAt, provenAt: lastFoundAt, lastCheckAt: lastFoundAt, lastFoundAt }] }));
    // B added the address before A's proof could have refused it, and is waiting to check it.
    const TOKEN_B = "b".repeat(32);
    db.seed("tenants", "ten_b", tenant("Other", { pageTagOrigins: [], pageTagClaims: [{ origin: ORIGIN, token: TOKEN_B, state: "pending", addedAt: T0 }] }));
    const page = `<html><head><meta name="yougrow-site-verification" content="${TOKEN_A}"><meta name="yougrow-site-verification" content="${TOKEN_B}"></head></html>`;
    const claim = (await (await import("@/lib/tenant")).readPageTagClaims("ten_a", db))[0]!;
    // The page read takes 5 seconds; A's proof lapses during it, and B proves the address meanwhile.
    const slowRead = async () => {
      t += 5_000;
      await checkPageAddress(ctxB, ORIGIN, { db, now: iso(t), read: async () => page });
      return page;
    };
    const out = await recheckPageAddress("ten_a", claim, { db, clock: () => t, read: slowRead });
    expect(out).toMatchObject({ result: "taken", claim: { state: "dropped" } });
    expect((db.raw("tenants", "ten_b")?.pageTagOrigins)).toEqual([ORIGIN]);
  });

  // Brand B's DNS grant is written in two steps around A's check: its origin lands before A's proof
  // is written, and its release of tag holds (with its own revoke line) just before A gives way. Its
  // request began before A's check did (T0), as a DNS lookup takes a while; the drop happens at T3.
  function dnsGrantAround(db: FakeFirestore) {
    db.onBeforeCommit = async () => {
      db.seed("tenants", "ten_b", tenant("Other", { allowedOrigins: [ORIGIN] }));
      db.onBeforeCommit = async () => {
        const { provisionWebRouting } = await import("@/lib/domains/provision");
        await provisionWebRouting({ tenantId: "ten_b", host: new URL(ORIGIN).hostname, ownership: { method: "dns_txt", verifiedAt: T0, verifiedBy: "u_other", evidence: "dns" }, now: T0, db, registrar: async () => ({ ok: true }), clock: () => Date.parse(T3) });
      };
    };
  }
  const linesFor = (db: FakeFirestore, id: string) => grants(db).filter((g) => g.tenantId === id).map((g) => g.action);

  it("pairs a new proof's grant with the revoke a DNS grant wrote while it gave way", async () => {
    const db = world();
    const r = await addPageAddress(ctxA, ORIGIN, { db, now: T0 });
    if (!r.ok) throw new Error("not added");
    dnsGrantAround(db);
    expect(await checkPageAddress(ctxA, ORIGIN, { db, now: T2, read: withTag(r.address.tag) })).toMatchObject({ result: "taken", address: { state: "dropped" } });
    expect(linesFor(db, "ten_a")).toEqual(["grant", "revoke"]);
  });

  it("writes one revoke, not two, when a DNS grant drops a lapsed proof found again", async () => {
    const db = world();
    const old = "2026-11-01T00:00:00.000Z";
    db.seed("tenants", "ten_a", tenant("Fernhill", { pageTagOrigins: [ORIGIN], pageTagClaims: [{ origin: ORIGIN, token: TOKEN_A, state: "proven", addedAt: old, provenAt: old, lastCheckAt: old, lastFoundAt: old }] }));
    dnsGrantAround(db);
    expect(await checkPageAddress(ctxA, ORIGIN, { db, now: T2, read: withTag(`<meta name="yougrow-site-verification" content="${TOKEN_A}">`) })).toMatchObject({ result: "taken" });
    expect(linesFor(db, "ten_a")).toEqual(["revoke"]);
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
    expect((grants(db)).map((g) => [g.action, g.actorUid ?? null])).toEqual([["grant", "u_admin"], ["revoke", null]]);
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
    expect((grants(db)).map((g) => g.action)).toEqual(["grant", "revoke"]);
  });

  it("removes a pending address with no grant line", async () => {
    const db = world();
    await addPageAddress(ctxA, ORIGIN, { db, now: T0 });
    expect(await removePageAddress(ctxA, ORIGIN, { db, now: T1 })).toEqual({ ok: true });
    expect(grants(db)).toEqual([]);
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
