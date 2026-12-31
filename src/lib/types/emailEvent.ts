import { z } from "zod";
import { ContactPersonIdSchema } from "@/lib/ontology/person";

/**
 * Email engagement event — one row per (journey step, recipient, A/B arm,
 * event type), recorded from Mandrill's open/click/send/bounce webhooks. Lives
 * in the tenant-scoped `email_events` collection (regional DB — engagement is
 * marketing PII). Counts are UNIQUE-per-recipient: the document id IS the dedupe
 * key, so a replayed Mandrill batch or a recipient's repeat opens/clicks collapse
 * to a single row (atomic create rejects duplicates — see lib/email/events.ts).
 */
export const EmailEventType = z.enum([
  "send",
  "open",
  "click",
  "bounce",
  "soft_bounce",
  "spam",
  "reject",
  "unsub",
]);
export type EmailEventType = z.infer<typeof EmailEventType>;

export const EmailEventSchema = z.object({
  /** = `evt:{journeyId}:{nodeId}:{signupId}:{variantId}:{type}` (the dedupe key), with `:{enrolmentId}` before the type when the send names one. */
  id: z.string(),
  tenantId: z.string(),
  /** Denormalised from the send metadata so the launch roll-up needs no join.
   *  "" for lifecycle (connected-product) sends, which belong to no launch. */
  campaignId: z.string().default(""),
  /** `product_user` for lifecycle sends (signupId then holds the product user id). */
  recipientKind: z.enum(["signup", "product_user"]).optional(),
  connectionId: z.string().nullable().optional(),
  /**
   * Lifecycle sends (LIFECYCLE_SEND_TRACKING): the enrolment the email belongs to. It is part
   * of the dedupe key too, so a second spell in a journey people can enter again has its own rows.
   */
  enrolmentId: z.string().nullable().optional(),
  journeyId: z.string(),
  nodeId: z.string(),
  signupId: z.string(),
  /** "control" or a variant id (which A/B arm the recipient was sent). */
  variantId: z.string(),
  type: EmailEventType,
  /** On a send: it went to a journey's test recipient, while the journey was in test. A real one has none. */
  test: z.literal(true).optional(),
  /** On a product journey's send: whether a click in it could be told to YouGrow, and whose it was. Without that, no click doesn't mean nobody clicked. None on rows from before this was kept. */
  clicksTracked: z.boolean().optional(),
  /** Mandrill message id (msg._id), for audit/debug. */
  mandrillMessageId: z.string().nullable().optional(),
  /** ISO timestamp of the Mandrill event. */
  ts: z.string(),
  /** Click target URL (click events only). */
  url: z.string().nullable().optional(),
  /** The person (a `ct_` id), written with the row (ONTOLOGY_PERSON_IDS_ENABLED). Not the signupId. */
  personId: ContactPersonIdSchema.optional(),
  createdAt: z.string(),
});
export type EmailEvent = z.infer<typeof EmailEventSchema>;
