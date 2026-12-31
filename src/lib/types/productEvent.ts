import { z } from "zod";
import { ContactPersonIdSchema } from "@/lib/ontology/person";

/**
 * Product event — one identify/track message accepted from a connected product.
 * Lives in the tenant-scoped `product_events` collection (regional DB). The id is
 * `pe_<sha256(connectionId:messageId)>`: the atomic create of this row is the
 * idempotency gate, so a replayed or retried message is a no-op ("duplicate").
 * Kept 90 days (`ttlAt`, a Firestore TTL) for the debugger and analytics.
 */
export const ProductEventSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  connectionId: z.string(),
  productUserId: z.string(),
  externalUserId: z.string(),
  messageId: z.string(),
  /** `erase`: an API v2 DELETE (no user id kept). */
  type: z.enum(["identify", "track", "erase"]),
  /** Track only. */
  event: z.string().nullable().optional(),
  /** Track properties or identify traits (≤4 KB serialised). */
  payload: z.record(z.string(), z.unknown()).default({}),
  /** When it happened, per the product. */
  timestamp: z.string(),
  receivedAt: z.string(),
  /** False when it changed nothing (e.g. an identify older than the latest). */
  applied: z.boolean(),
  /** API v2: why a write changed nothing — YouGrow held something newer. */
  skipped: z.enum(["stale_write", "deleted_later"]).nullable().optional(),
  /** API v2: profile fields whose invalid value was left as it was. */
  ignoredFields: z.array(z.string()).optional(),
  /** API v2: the entity (a brand, a workspace…) a milestone was about. */
  entityId: z.string().nullable().optional(),
  /**
   * The person (a `ct_` id), written with the row (ONTOLOGY_PERSON_IDS_ENABLED) and moved when
   * the product user moves. Never on an erase row or a sandbox's. Not the product user id.
   */
  personId: ContactPersonIdSchema.optional(),
  ttlAt: z.unknown().optional(),
});
export type ProductEvent = z.infer<typeof ProductEventSchema>;

/**
 * Per-connection diagnostics for the setup wizard and event debugger: which event
 * names and trait keys have actually arrived (so the catalog can be inferred) and
 * the most recent rejections (so an integrator can see what went wrong). Id =
 * connection id; lives in `connection_diagnostics` (regional DB).
 */
export const ConnectionDiagnosticsSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  observedEvents: z
    // `firstAt` is a moment it had arrived by: the first time, or for one seen before that was kept, the last time before it was.
    .record(z.string(), z.object({ count: z.number().int(), firstAt: z.string().optional(), lastAt: z.string() }))
    .default({}),
  observedTraits: z
    .record(z.string(), z.object({ type: z.string(), lastAt: z.string() }))
    .default({}),
  recentRejections: z
    .array(
      z.object({
        at: z.string(),
        messageId: z.string().nullable().optional(),
        reason: z.string().max(300),
      }),
    )
    .max(50)
    .default([]),
  /** API v2 writes that left the state as it was: counted here, not listed. */
  unchangedWrites: z.object({ count: z.number().int(), lastAt: z.string() }).optional(),
  /** How many accounts first heard of in each month ("2026-11") are deleted now (BRAND_FIGURES_ENABLED): counts only, since a deleted account's own record goes after 30 days. */
  deletedByMonth: z.record(z.string(), z.number().int()).optional(),
  /** For each step ("s:add_clinic") and event ("e:booking_made"): how many different accounts it has come from, up to 10, and the day it got there (BRAND_FIGURES_ENABLED, connect/arrivals.ts). */
  arrivals: z.record(z.string(), z.object({ accounts: z.number().int(), day: z.string().optional() })).optional(),
  updatedAt: z.string(),
});
export type ConnectionDiagnostics = z.infer<typeof ConnectionDiagnosticsSchema>;
