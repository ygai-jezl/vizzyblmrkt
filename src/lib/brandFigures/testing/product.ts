import type { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { BrandFigure } from "@/lib/types/brandFigure";
import type { ProductConnection } from "@/lib/types/productConnection";

/**
 * A made-up product for the figure tests: Acme app, a booking app for clinics, as it had arrived
 * by 28 December 2026. Everyone in it is a made-up id: figures never read a name or an email.
 */

export const FIGURES_NOW = new Date("2026-12-28T10:00:00.000Z");
export const ACME_APP = "pcn_acme_app";

/** A brand's own record, with only what it must have. */
export const madeUpBrand = (tenantName: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  tenantName,
  rootDomain: "example.com",
  region: "us",
  status: "active",
  allowedOrigins: [],
  ownerId: "usr_admin",
  createdAt: "2026-06-01T00:00:00.000Z",
  updatedAt: "2026-06-01T00:00:00.000Z",
  ...over,
});

export function acmeApp(over: Partial<ProductConnection> & Record<string, unknown> = {}): ProductConnection {
  return {
    id: ACME_APP,
    tenantId: "ten_acme",
    name: "Acme app (production)",
    kind: "custom",
    status: "active",
    environment: "production",
    catalog: {
      events: [
        { name: "booking_made", label: "Booking made", description: "", kind: "clinic" },
        { name: "waiting_list.opened", label: "Waiting list opened", description: "", kind: "clinic" },
        { name: "report_shared", label: "Report shared", description: "", kind: null },
      ],
      traits: [],
      onboardingSteps: [
        { id: "add_clinic", label: "Add a clinic", order: 1, kind: "clinic" },
        { id: "invite_team", label: "Invite your team", order: 2, kind: null },
      ],
      facts: [{ id: "last_active_at", label: "Last active", type: "date", description: "", source: "" }],
      glossary: [],
      entityKinds: [{ kind: "clinic", label: "clinic", plural: "clinics", multiple: true, description: "" }],
    },
    ...over,
  } as unknown as ProductConnection;
}

export interface SeededEvent {
  event: string;
  /** Which made-up person did it, and at which clinic. */
  person: number;
  clinic?: number | null;
  /** When it happened, and when YouGrow got it if that was later. */
  at: string;
  got?: string;
}

let next = 0;

export function seedEvents(db: FakeFirestore, rows: readonly SeededEvent[], o: { tenantId?: string; connectionId?: string } = {}): void {
  const tenantId = o.tenantId ?? "ten_acme";
  for (const r of rows) {
    const id = `pe_${tenantId}_${next++}`;
    db.seed("product_events", id, {
      tenantId,
      connectionId: o.connectionId ?? ACME_APP,
      productUserId: `pu_${tenantId}_${r.person}`,
      externalUserId: `user-${r.person}`,
      messageId: id,
      type: "track",
      event: r.event,
      payload: { clinicName: "Made-up Physio" },
      timestamp: r.at,
      receivedAt: r.got ?? r.at,
      applied: true,
      ...(r.clinic === null || r.clinic === undefined ? {} : { entityId: `clinic_${r.clinic}` }),
    });
  }
}

/** `n` events of one name in a month, one a person, each at a clinic of their own, spread over its days. */
export function monthOf(event: string, month: string, n: number, o: { from?: number; clinics?: boolean } = {}): SeededEvent[] {
  return Array.from({ length: n }, (_, i) => ({
    event,
    person: (o.from ?? 0) + i,
    clinic: o.clinics === false ? null : (o.from ?? 0) + i,
    at: `${month}-${String((i % 28) + 1).padStart(2, "0")}T12:00:00.000Z`,
  }));
}

export interface SeededUser {
  person: number;
  signedUpAt?: string | null;
  lastSeenAt?: string;
  /** When YouGrow last wrote their record, if not as they were last seen. */
  writtenAt?: string;
  /** Event to when they first did it. */
  first?: Record<string, string>;
  steps?: Record<string, string>;
  /** Steps done at a clinic of theirs, or with `role` one they joined. */
  clinicSteps?: Record<string, string>;
  role?: "owner" | "member" | "invited";
  /** When YouGrow first heard of them, if not as they signed up. */
  heardAt?: string;
  /** Whose other account it is: one email address for both. */
  sameAs?: number;
  /** The last time they did each, when it isn't the first. */
  last?: Record<string, string>;
  /** The product's reason to leave them out: "staff". */
  excluded?: string;
  status?: "active" | "deleted";
}

export function seedUsers(db: FakeFirestore, rows: readonly SeededUser[], o: { tenantId?: string; connectionId?: string } = {}): void {
  const tenantId = o.tenantId ?? "ten_acme";
  const done = (m: Record<string, string> = {}) => Object.fromEntries(Object.entries(m).map(([k, at]) => [k, { doneAt: at }]));
  for (const u of rows) {
    db.seed("product_users", `pu_${tenantId}_${u.person}`, {
      tenantId,
      connectionId: o.connectionId ?? ACME_APP,
      externalUserId: `user-${u.person}`,
      email: `person${u.sameAs ?? u.person}@example.com`,
      emailNormalized: `person${u.sameAs ?? u.person}@example.com`,
      firstName: "Robin",
      status: u.status ?? "active",
      signedUpAt: u.signedUpAt === undefined ? "2026-10-10T09:00:00.000Z" : u.signedUpAt,
      createdAt: u.heardAt ?? u.signedUpAt ?? "2026-10-10T09:00:00.000Z",
      excluded: u.excluded ? { reason: u.excluded, at: "2026-10-10T09:00:00.000Z" } : null,
      milestones: Object.fromEntries(Object.entries(u.first ?? {}).map(([e, at]) => [e, { firstAt: at, lastAt: u.last?.[e] ?? at, count: 1 }])),
      steps: done(u.steps),
      ...(u.clinicSteps ? { entities: { [`clinic_${u.person}`]: { kind: "clinic", role: u.role ?? null, steps: done(u.clinicSteps) } } } : {}),
      firstSeenAt: "2026-08-01T00:00:00.000Z",
      lastSeenAt: u.lastSeenAt ?? "2026-12-20T09:00:00.000Z",
      updatedAt: u.writtenAt ?? u.lastSeenAt ?? "2026-12-20T09:00:00.000Z",
    });
  }
}

/** An approved figure as it is stored: 1,437 clinics took a booking in November 2026. */
export const approvedFigure = (over: Partial<BrandFigure> = {}): BrandFigure => ({
  id: "bfg_clinics_nov",
  tenantId: "ten_acme",
  connectionId: ACME_APP,
  productName: "Acme app",
  kind: "who",
  event: "booking_made",
  step: null,
  label: "Booking made",
  thing: "clinics",
  thingKind: "clinic",
  words: "clinics took a booking",
  value: 1437,
  unit: "count",
  part: null,
  base: null,
  people: 1923,
  clockDays: null,
  period: { from: "2026-11-01", to: "2026-11-30" },
  readAt: "2026-12-20T09:00:00.000Z",
  status: "approved",
  approvedBy: "usr_admin",
  approvedAt: "2026-12-20T09:00:00.000Z",
  withdrawnBy: null,
  withdrawnAt: null,
  replacedBy: null,
  articles: [],
  updatedAt: "2026-12-20T09:00:00.000Z",
  ...over,
});

export const seedFigure = (db: FakeFirestore, over: Partial<BrandFigure> = {}): BrandFigure => {
  const f = approvedFigure(over);
  db.seed("brand_figures", f.id, f as unknown as Record<string, unknown>);
  return f;
};
