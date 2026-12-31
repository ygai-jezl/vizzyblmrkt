import { beforeEach, describe, expect, it } from "vitest";
import { SITE_ADDRESSES_A_BRAND } from "@/lib/types/siteAddress";
import { siteAddressNamesOf, siteAddressOwner, takeSiteAddress } from "./siteAddresses";
import { FakeFirestore } from "./testing/fakeFirestore";

// Made up brands.
const NOW = "2026-06-01T10:00:00.000Z";
let db: FakeFirestore;
const take = (tenantId: string, name: string, expect: string | null = null, now = NOW) => takeSiteAddress(tenantId, { name, expect, now }, db);
const address = (tenantId: string) => db.raw("tenants", tenantId)?.siteAddress;

beforeEach(() => {
  db = new FakeFirestore();
  for (const id of ["ten_a", "ten_b"]) db.seed("tenants", id, { tenantName: id, region: "us" });
});

describe("a brand's address name", () => {
  it("is taken once, and never by another brand", async () => {
    expect(await take("ten_a", "fernhill")).toEqual({ ok: true, changed: true, address: { name: "fernhill", old: [], since: NOW } });
    expect(await take("ten_b", "fernhill")).toEqual({ ok: false, error: "taken" });
    expect(address("ten_b")).toBeUndefined();
    expect(await siteAddressOwner("fernhill", db)).toBe("ten_a");
    expect(await siteAddressOwner("bloom", db)).toBeNull();
  });

  it("is found again with every name before it, once the brand's own record is gone too", async () => {
    await take("ten_a", "fernhill");
    await take("ten_a", "fernhill-plants", "fernhill");
    await take("ten_b", "bloom");
    db.cols.get("tenants")!.delete("ten_a");
    expect((await siteAddressNamesOf("ten_a", db)).sort()).toEqual(["fernhill", "fernhill-plants"]);
    expect(await siteAddressNamesOf("ten_nobody", db)).toEqual([]);
  });

  it("goes to one of two brands that ask at the same moment", async () => {
    const done = await Promise.all([take("ten_a", "fernhill"), take("ten_b", "fernhill")]);
    expect(done.filter((d) => d.ok)).toHaveLength(1);
    expect(done.find((d) => !d.ok)).toEqual({ ok: false, error: "taken" });
  });

  it("can be changed, and the old one stays the brand's for good", async () => {
    await take("ten_a", "fernhill");
    expect(await take("ten_a", "fernhill-plants", "fernhill")).toMatchObject({ ok: true, address: { name: "fernhill-plants", old: ["fernhill"] } });
    expect(await take("ten_b", "fernhill")).toEqual({ ok: false, error: "taken" });
    // Its own old name can come back into use.
    expect(await take("ten_a", "fernhill", "fernhill-plants")).toMatchObject({ ok: true, address: { name: "fernhill", old: ["fernhill-plants"] } });
  });

  it("isn't changed under someone who saw another one in use", async () => {
    await take("ten_a", "fernhill");
    expect(await take("ten_a", "bloom")).toEqual({ ok: false, error: "changed" });
    expect(await take("ten_a", "bloom", "fern")).toEqual({ ok: false, error: "changed" });
    expect(address("ten_a")).toMatchObject({ name: "fernhill" });
    expect(await siteAddressOwner("bloom", db)).toBeNull();
  });

  it("taken again as it is changes nothing", async () => {
    await take("ten_a", "fernhill");
    const later = "2026-06-01T10:05:00.000Z";
    expect(await take("ten_a", "fernhill", "fernhill", later)).toMatchObject({ ok: true, changed: false, address: { old: [], since: NOW } });
    // A colleague picked the very name this person is picking: nothing is wrong, and nothing changes.
    expect(await take("ten_a", "fernhill", null, later)).toMatchObject({ ok: true, changed: false });
  });

  it("is taken when only the answer of the write was lost", async () => {
    db.answerLost = () => {};
    expect(await take("ten_a", "fernhill")).toMatchObject({ ok: true, changed: true, address: { name: "fernhill" } });
  });

  it("a brand holds a few at most", async () => {
    let current: string | null = null;
    for (let i = 0; i < SITE_ADDRESSES_A_BRAND; i++) {
      expect(await take("ten_a", `fern-${i}`, current)).toMatchObject({ ok: true });
      current = `fern-${i}`;
    }
    expect(await take("ten_a", "one-more", current)).toEqual({ ok: false, error: "too_many" });
    expect(await siteAddressOwner("one-more", db)).toBeNull();
    // One it already has is still fine.
    expect(await take("ten_a", "fern-0", current)).toMatchObject({ ok: true, address: { name: "fern-0" } });
  });

  it("is never one that isn't allowed, nor for a brand that isn't there", async () => {
    expect(await take("ten_a", "own")).toEqual({ ok: false, error: "not_allowed" });
    expect(await take("ten_a", "a/b")).toEqual({ ok: false, error: "not_allowed" });
    expect(await take("ten_gone", "fernhill")).toEqual({ ok: false, error: "no_brand" });
    expect(db.dump("site_addresses")).toEqual([]);
  });
});
