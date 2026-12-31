import { SITE_CONNECTION } from "@/lib/connectors/testing/siteActions";
import type { TenantContext } from "@/lib/tenant/types";
import type { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

/**
 * A made-up pottery studio for One number, one week (BRAND_RESULT_ENABLED): Harbour Kiln Pottery, in
 * London, with a booking app called Kiln Club, and another brand whose records it must never see.
 */
export const KILN: TenantContext = { tenantId: "ten_kiln", region: "eu", source: "idtoken", userId: "usr_nia", role: "admin" };
export const OTHER: TenantContext = { ...KILN, tenantId: "ten_other", userId: "usr_other" };
export const CLUB = "pcn_club";
export const BOOKINGS = { number: { kind: "event" as const, connectionId: CLUB, event: "workshop.booked" }, name: "Workshop bookings", source: "Kiln Club" };
/** Orders in the shop on its own site, as Google Analytics sees them. */
export const ORDERS = { number: { kind: "action" as const, connectionId: SITE_CONNECTION, action: "order_placed" }, name: "Order placed", source: "Google Analytics 4" };

export function seedKiln(db: FakeFirestore, over: Record<string, unknown> = {}, id = "ten_kiln"): void {
  db.seed("tenants", id, {
    tenantName: "Harbour Kiln Pottery",
    rootDomain: "harbourkiln.example",
    status: "active",
    region: "eu",
    timeZone: "Europe/London",
    allowedOrigins: ["https://harbourkiln.example"],
    billingTier: "mvp_free",
    ownerId: "usr_nia",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    ...over,
  });
}

export const NO_EVENTS = { events: [] as Array<{ name: string; label: string }>, traits: [], onboardingSteps: [], facts: [], glossary: [], entityKinds: [] };

/** The studio's app, connected before any of the weeks the tests count. */
export function seedApp(db: FakeFirestore, id: string = CLUB, over: Record<string, unknown> = {}): void {
  db.seed("product_connections", id, {
    tenantId: "ten_kiln",
    name: "Kiln Club",
    kind: "custom",
    status: "active",
    environment: "production",
    catalog: { ...NO_EVENTS, events: [{ name: "workshop.booked", label: "Workshop bookings" }, { name: "member.joined", label: " " }] },
    createdAt: "2026-10-01T09:00:00.000Z",
    updatedAt: "2026-10-01T09:00:00.000Z",
    ...over,
  });
}
