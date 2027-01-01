import type { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { Campaign } from "@/lib/types/campaign";

/** Thimble Dog Bakery, made up: one idea, a shop that sends its orders, and the people who buy. */
export const THIMBLE: TenantContext = { tenantId: "ten_thimble", region: "us", source: "idtoken", userId: "usr_wren", role: "admin" };
export const MADE = "2027-02-01T09:00:00.000Z";
export const BEFORE = "2027-01-10T12:00:00.000Z";
export const AFTER = "2027-02-14T12:00:00.000Z";
export const SHOP = "pcn_thimbleshop";

export const ORDERED = { kind: "event", connectionId: SHOP, event: "biscuits.ordered", times: 1 } as const;
export const AGAIN = { ...ORDERED, times: 2 } as const;
export const BISCUITS = {
  run: "shop",
  what: "Biscuits for dogs, baked with peas and oats",
  price: "£12 a box",
  yes: { count: 30, words: "people order a box", step: "st_aaaaaaaa" },
  then: [
    { id: "st_aaaaaaaa", label: "Ordered", counts: ORDERED },
    { id: "st_bbbbbbbb", label: "Ordered again", counts: AGAIN },
  ],
} as const;

export function seedShop(db: FakeFirestore, over: Record<string, unknown> = {}, id = SHOP): void {
  db.seed("product_connections", id, {
    tenantId: THIMBLE.tenantId,
    name: "Thimble shop",
    kind: "custom",
    status: "active",
    createdAt: BEFORE,
    updatedAt: BEFORE,
    catalog: { events: [{ name: "biscuits.ordered", label: "Biscuits ordered", description: "" }, { name: "groom.booked", label: "Groom booked", description: "" }], traits: [], onboardingSteps: [], facts: [] },
    ...over,
  });
}

export function seedIdea(db: FakeFirestore, id = "dog-biscuits", over: Record<string, unknown> = {}): Campaign {
  const doc = { tenantId: THIMBLE.tenantId, waitlistName: "Vegan dog biscuits", createdAt: MADE, archivedAt: null, questions: [], idea: { status: "testing", offer: BISCUITS }, ...over };
  db.seed("campaigns", id, doc);
  return { id, ...doc } as unknown as Campaign;
}

/** Somebody who joined the idea's list. */
export function joins(db: FakeFirestore, name: string, over: Record<string, unknown> = {}, idea = "dog-biscuits"): void {
  db.seed("signups", `sig_${idea}_${name}`, { tenantId: THIMBLE.tenantId, campaignId: idea, email: `${name}@example.com`, verified: true, status: "verified_active", createdAt: AFTER, amountReferred: 0, ...over });
}

/** Somebody the shop told us about, and how often they ordered. */
export function buys(db: FakeFirestore, name: string, count: number, over: Record<string, unknown> = {}, event = "biscuits.ordered"): void {
  db.seed("product_users", `pu_${name}`, {
    tenantId: THIMBLE.tenantId,
    connectionId: SHOP,
    externalUserId: name,
    emailNormalized: `${name}@example.com`,
    status: "active",
    milestones: count ? { [event]: { firstAt: AFTER, lastAt: AFTER, count } } : {},
    lastSeenAt: AFTER,
    createdAt: BEFORE,
    ...over,
  });
}
