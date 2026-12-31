import type { FakeFirestore } from "./fakeFirestore";

const T0 = "2026-01-05T09:00:00.000Z";

/** A made-up brand's record on the registry, running unless `over` says otherwise. */
export function seedBrand(db: FakeFirestore, id: string, over: Record<string, unknown> = {}): void {
  db.seed("tenants", id, { tenantName: id, rootDomain: "brand.test", status: "active", region: "us", allowedOrigins: [], ownerId: `usr_${id}`, createdAt: T0, updatedAt: T0, ...over });
}

/** Somebody stopped the brand, or started it again. Everything else on its record stays. */
export function setStopped(db: FakeFirestore, id: string, stopped: boolean): void {
  db.seed("tenants", id, { ...db.raw("tenants", id), status: stopped ? "suspended" : "active" });
}
