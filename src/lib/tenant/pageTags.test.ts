import { describe, expect, it } from "vitest";
import { FakeFirestore } from "./testing/fakeFirestore";
import { addPageTagClaim, dropPageTagClaim, readPageTagClaims, removePageTagClaim, setPageTagResult } from "./pageTags";
import { MAX_TAG_ADDRESSES, MAX_TAG_CLAIMS_KEPT } from "@/lib/types/pageTag";

// The one writer of page addresses proven by a tag: claims and the proven origins kept in step.

const ORIGIN = "https://fernhill.base44.app";
const TOKEN = "0123456789abcdef0123456789abcdef";
const T0 = "2026-12-15T10:00:00.000Z";
const T1 = "2026-12-15T10:05:00.000Z";
const T2 = "2026-12-22T10:00:00.000Z";
const T3 = "2026-12-29T10:00:00.000Z";

function brand(over: Record<string, unknown> = {}) {
  const db = new FakeFirestore();
  db.seed("tenants", "ten_a", { tenantName: "Fernhill", allowedOrigins: ["https://fernhill.example"], ...over });
  db.seed("tenants", "ten_b", { tenantName: "Other", allowedOrigins: [] });
  return db;
}

async function stored(db: FakeFirestore, id = "ten_a") {
  return (await db.collection("tenants").doc(id).get()).data() ?? {};
}

describe("addPageTagClaim", () => {
  it("adds a pending address, not yet among the proven ones", async () => {
    const db = brand();
    const r = await addPageTagClaim("ten_a", { origin: ORIGIN, token: TOKEN, addedBy: "u_admin", now: T0 }, db);
    expect(r).toEqual({ ok: true, added: true, claim: { origin: ORIGIN, token: TOKEN, state: "pending", addedAt: T0, addedBy: "u_admin" } });
    const data = await stored(db);
    expect(data.pageTagOrigins).toEqual([]);
    expect(await readPageTagClaims("ten_a", db)).toHaveLength(1);
    expect(await stored(db, "ten_b")).not.toHaveProperty("pageTagClaims");
  });

  it("keeps the first token when the same address is added again", async () => {
    const db = brand();
    await addPageTagClaim("ten_a", { origin: ORIGIN, token: TOKEN, now: T0 }, db);
    const again = await addPageTagClaim("ten_a", { origin: ORIGIN, token: "f".repeat(32), now: T1 }, db);
    expect(again).toMatchObject({ ok: true, added: false, claim: { token: TOKEN } });
    expect(await readPageTagClaims("ten_a", db)).toHaveLength(1);
  });

  it("refuses an address the brand already has as a verified domain, and a brand that isn't there", async () => {
    const db = brand();
    expect(await addPageTagClaim("ten_a", { origin: "https://fernhill.example", token: TOKEN, now: T0 }, db)).toEqual({ ok: false, error: "already_verified" });
    expect(await addPageTagClaim("ten_gone", { origin: ORIGIN, token: TOKEN, now: T0 }, db)).toEqual({ ok: false, error: "no_brand" });
  });

  it(`stops at ${MAX_TAG_ADDRESSES} pending or proven addresses`, async () => {
    const db = brand();
    for (let i = 0; i < MAX_TAG_ADDRESSES; i += 1) {
      expect(await addPageTagClaim("ten_a", { origin: `https://app${i}.base44.app`, token: TOKEN, now: T0 }, db)).toMatchObject({ ok: true });
    }
    expect(await addPageTagClaim("ten_a", { origin: ORIGIN, token: TOKEN, now: T0 }, db)).toEqual({ ok: false, error: "too_many" });
  });

  it("makes room past the kept limit by letting the oldest dropped claims go", async () => {
    const dropped = Array.from({ length: MAX_TAG_CLAIMS_KEPT }, (_, i) => ({ origin: `https://old${i}.base44.app`, token: TOKEN, state: "dropped", addedAt: T0, droppedAt: T0, droppedWhy: "tag_gone" }));
    const db = brand({ pageTagClaims: dropped });
    expect(await addPageTagClaim("ten_a", { origin: ORIGIN, token: TOKEN, now: T1 }, db)).toMatchObject({ ok: true, added: true });
    const claims = await readPageTagClaims("ten_a", db);
    expect(claims).toHaveLength(MAX_TAG_CLAIMS_KEPT);
    expect(claims.map((c) => c.origin)).not.toContain("https://old0.base44.app");
    expect(claims.at(-1)?.origin).toBe(ORIGIN);
  });

  it("puts a dropped address back to pending with its token", async () => {
    const db = brand({ pageTagClaims: [{ origin: ORIGIN, token: TOKEN, state: "dropped", addedAt: T0, droppedAt: T1, droppedWhy: "tag_gone", misses: 2 }] });
    const r = await addPageTagClaim("ten_a", { origin: ORIGIN, token: "f".repeat(32), now: T2 }, db);
    expect(r).toEqual({ ok: true, added: false, claim: { origin: ORIGIN, token: TOKEN, state: "pending", addedAt: T0 } });
  });

  it("leaves out a damaged claim rather than failing the rest", async () => {
    const db = brand({ pageTagClaims: [{ origin: "http://bad", token: "x" }, "junk", { origin: ORIGIN, token: TOKEN, state: "pending", addedAt: T0 }] });
    expect((await readPageTagClaims("ten_a", db)).map((c) => c.origin)).toEqual([ORIGIN]);
  });
});

describe("setPageTagResult", () => {
  async function pending() {
    const db = brand();
    await addPageTagClaim("ten_a", { origin: ORIGIN, token: TOKEN, now: T0 }, db);
    return db;
  }

  it("proves an address when its tag is found, and lists it among the proven origins", async () => {
    const db = await pending();
    const r = await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "found", now: T1 }, db);
    expect(r).toMatchObject({ wasProven: false, wasLive: false, claim: { state: "proven", provenAt: T1, lastCheckAt: T1, lastResult: "found", misses: 0 } });
    expect((await stored(db)).pageTagOrigins).toEqual([ORIGIN]);
    expect((await stored(db)).allowedOrigins).toEqual(["https://fernhill.example"]);
    // Found again: it was live as stored, so whoever asks who holds the origin needn't ask again.
    expect(await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "found", now: T1 }, db)).toMatchObject({ wasProven: true, wasLive: true });
  });

  it("leaves a pending address pending when the tag isn't there yet", async () => {
    const db = await pending();
    for (const result of ["missing", "not_in_head", "unreachable"] as const) {
      const r = await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result, now: T1 }, db);
      expect(r?.claim).toMatchObject({ state: "pending", lastResult: result });
      expect(r?.claim).not.toHaveProperty("misses");
    }
    expect((await stored(db)).pageTagOrigins).toEqual([]);
  });

  it("drops a proven address after two misses in a row, and a find in between starts again", async () => {
    const db = await pending();
    await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "found", now: T1 }, db);
    expect((await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "missing", now: T2 }, db))?.claim).toMatchObject({ state: "proven", misses: 1 });
    expect((await stored(db)).pageTagOrigins).toEqual([ORIGIN]);
    expect((await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "found", now: T2 }, db))?.claim).toMatchObject({ state: "proven", misses: 0, provenAt: T1 });
    await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "missing", now: T2 }, db);
    const r = await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "missing", now: T3 }, db);
    expect(r).toMatchObject({ wasProven: true, claim: { state: "dropped", droppedAt: T3, droppedWhy: "tag_gone", misses: 2 } });
    expect((await stored(db)).pageTagOrigins).toEqual([]);
  });

  it("says unreachable when the page couldn't be read the second time", async () => {
    const db = await pending();
    await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "found", now: T1 }, db);
    await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "missing", now: T2 }, db);
    const r = await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "unreachable", now: T3 }, db);
    expect(r?.claim).toMatchObject({ state: "dropped", droppedWhy: "unreachable" });
  });

  it("drops it at once when another brand holds the address", async () => {
    const db = await pending();
    await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "found", now: T1 }, db);
    const r = await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "taken", now: T2 }, db);
    expect(r?.claim).toMatchObject({ state: "dropped", droppedWhy: "taken" });
    expect((await stored(db)).pageTagOrigins).toEqual([]);
  });

  it("proves a dropped address again when its tag is back, clearing why it was dropped", async () => {
    const db = brand({ pageTagClaims: [{ origin: ORIGIN, token: TOKEN, state: "dropped", addedAt: T0, provenAt: T0, droppedAt: T1, droppedWhy: "tag_gone", misses: 2 }] });
    const r = await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "found", now: T2 }, db);
    expect(r?.claim).toMatchObject({ state: "proven", provenAt: T2, misses: 0 });
    expect(r?.claim).not.toHaveProperty("droppedWhy");
    expect(r?.claim).not.toHaveProperty("droppedAt");
  });

  it("never proves a claim with another token, or one that is gone", async () => {
    const db = await pending();
    expect(await setPageTagResult("ten_a", { origin: ORIGIN, token: "f".repeat(32), result: "found", now: T1 }, db)).toBeNull();
    expect(await setPageTagResult("ten_a", { origin: "https://other.base44.app", token: TOKEN, result: "found", now: T1 }, db)).toBeNull();
    expect(await setPageTagResult("ten_gone", { origin: ORIGIN, token: TOKEN, result: "found", now: T1 }, db)).toBeNull();
    expect((await stored(db)).pageTagOrigins).toEqual([]);
  });
});

describe("dropPageTagClaim", () => {
  it("drops a proven or pending address as taken, whatever its token, and leaves a dropped one be", async () => {
    const db = brand();
    await addPageTagClaim("ten_a", { origin: ORIGIN, token: TOKEN, now: T0 }, db);
    await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "found", now: T1 }, db);
    expect(await dropPageTagClaim("ten_a", { origin: ORIGIN, now: T2 }, db)).toMatchObject({ wasProven: true, claim: { state: "dropped", droppedWhy: "taken", droppedAt: T2 } });
    expect((await stored(db)).pageTagOrigins).toEqual([]);
    expect(await dropPageTagClaim("ten_a", { origin: ORIGIN, now: T3 }, db)).toBeNull();
    await addPageTagClaim("ten_a", { origin: "https://shop.base44.app", token: TOKEN, now: T0 }, db);
    expect(await dropPageTagClaim("ten_a", { origin: "https://shop.base44.app", now: T2 }, db)).toMatchObject({ wasProven: false, claim: { state: "dropped" } });
    expect(await dropPageTagClaim("ten_gone", { origin: ORIGIN, now: T2 }, db)).toBeNull();
  });
});

describe("removePageTagClaim", () => {
  it("removes the claim and takes it off the proven origins", async () => {
    const db = brand();
    await addPageTagClaim("ten_a", { origin: ORIGIN, token: TOKEN, now: T0 }, db);
    await setPageTagResult("ten_a", { origin: ORIGIN, token: TOKEN, result: "found", now: T1 }, db);
    expect(await removePageTagClaim("ten_a", { origin: ORIGIN, now: T2 }, db)).toMatchObject({ origin: ORIGIN, state: "proven" });
    expect(await readPageTagClaims("ten_a", db)).toEqual([]);
    expect((await stored(db)).pageTagOrigins).toEqual([]);
    expect(await removePageTagClaim("ten_a", { origin: ORIGIN, now: T2 }, db)).toBeNull();
  });
});
