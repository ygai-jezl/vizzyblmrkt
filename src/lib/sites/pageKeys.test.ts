import { beforeEach, describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { getPageKey, type TenantContext } from "@/lib/tenant";
import {
  __resetPageKeyCaches,
  currentPageKey,
  invalidatePageKeyCaches,
  isPageKeyId,
  makePageKey,
  newPageKeyId,
  replacePageKey,
  resolvePageKey,
} from "./pageKeys";

const ctxA: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
const ctxB: TenantContext = { ...ctxA, tenantId: "ten_B" };
const NOW = Date.parse("2026-12-12T10:00:00Z");

function world() {
  const db = new FakeFirestore();
  db.seed("campaigns", "spring", { tenantId: "ten_A", waitlistName: "Spring list" });
  db.seed("campaigns", "autumn", { tenantId: "ten_A", waitlistName: "Autumn list" });
  return db;
}

beforeEach(() => __resetPageKeyCaches());

describe("page key ids", () => {
  it("are ygp_ and 24 characters, and only those pass the shape check", () => {
    const id = newPageKeyId();
    expect(id).toMatch(/^ygp_[A-Za-z0-9]{24}$/);
    expect(isPageKeyId(id)).toBe(true);
    expect(newPageKeyId()).not.toBe(id);
    for (const bad of ["", "ygp_", "ygl_abcdefghijklmnopqrstuvwx", `${id}x`, `${id.slice(0, -1)}!`, 42, null, undefined]) {
      expect(isPageKeyId(bad), String(bad)).toBe(false);
    }
  });
});

describe("making a page key", () => {
  it("writes the launch's key, then its routing, and refuses a second one", async () => {
    const db = world();
    const made = await makePageKey(ctxA, "spring", { db, nowMs: NOW, createdBy: "usr_admin" });
    if ("error" in made) throw new Error("expected a key");
    expect(made.key).toMatchObject({ campaignId: "spring", createdBy: "usr_admin", createdAt: "2026-12-12T10:00:00.000Z" });
    expect(await getPageKey(made.key.keyId, db)).toMatchObject({ tenantId: "ten_A", region: "us", campaignId: "spring" });
    expect(await makePageKey(ctxA, "spring", { db, nowMs: NOW })).toEqual({ error: "exists" });
    expect((await currentPageKey(ctxA, "spring", { db }))?.keyId).toBe(made.key.keyId);
  });

  it("gives each launch its own key, and another brand never sees it", async () => {
    const db = world();
    const spring = await makePageKey(ctxA, "spring", { db, nowMs: NOW });
    const autumn = await makePageKey(ctxA, "autumn", { db, nowMs: NOW });
    if ("error" in spring || "error" in autumn) throw new Error("expected keys");
    expect(spring.key.keyId).not.toBe(autumn.key.keyId);
    expect(await currentPageKey(ctxB, "spring", { db })).toBeNull();
  });
});

describe("resolving a key a page carries", () => {
  it("finds its brand and launch from the key alone", async () => {
    const db = world();
    const made = await makePageKey(ctxA, "spring", { db, nowMs: NOW });
    if ("error" in made) throw new Error("expected a key");
    const resolved = await resolvePageKey(made.key.keyId, NOW, db);
    expect(resolved?.ctx).toEqual({ tenantId: "ten_A", region: "us", source: "tenant_param" });
    expect(resolved?.key.campaignId).toBe("spring");
  });

  it("refuses an unknown key, a key of the wrong shape, and a site key, without reading", async () => {
    const db = world();
    expect(await resolvePageKey(newPageKeyId(), NOW, db)).toBeNull();
    expect(await resolvePageKey("ygl_abcdefghijklmnopqrstuvwx", NOW, db)).toBeNull();
    expect(await resolvePageKey("not a key", NOW, db)).toBeNull();
  });

  it("stops the old key once it is replaced", async () => {
    const db = world();
    const made = await makePageKey(ctxA, "spring", { db, nowMs: NOW });
    if ("error" in made) throw new Error("expected a key");
    expect(await resolvePageKey(made.key.keyId, NOW, db)).not.toBeNull();
    const replaced = await replacePageKey(ctxA, "spring", { db, nowMs: NOW + 1000, replacedBy: "usr_admin" });
    expect(replaced?.previousKeyId).toBe(made.key.keyId);
    expect(replaced?.key).toMatchObject({ campaignId: "spring", replacedBy: "usr_admin", replacedAt: "2026-12-12T10:00:01.000Z" });
    expect(replaced?.key.keyId).not.toBe(made.key.keyId);
    invalidatePageKeyCaches(made.key.keyId, "ten_A", "spring");
    expect(await resolvePageKey(made.key.keyId, NOW + 2000, db)).toBeNull();
    expect(await getPageKey(made.key.keyId, db)).toBeNull();
    expect((await resolvePageKey(replaced!.key.keyId, NOW + 2000, db))?.key.campaignId).toBe("spring");
  });

  it("refuses the old key even on an instance whose routing cache still has it", async () => {
    const db = world();
    const made = await makePageKey(ctxA, "spring", { db, nowMs: NOW });
    if ("error" in made) throw new Error("expected a key");
    await resolvePageKey(made.key.keyId, NOW, db); // warms the routing cache
    await replacePageKey(ctxA, "spring", { db, nowMs: NOW });
    // Past the launch key's 30 second cache, the routing cache (a minute) still names the old key.
    expect(await resolvePageKey(made.key.keyId, NOW + 31_000, db)).toBeNull();
  });

  it("has nothing to replace for a launch with no key", async () => {
    const db = world();
    expect(await replacePageKey(ctxA, "spring", { db, nowMs: NOW })).toBeNull();
  });
});
