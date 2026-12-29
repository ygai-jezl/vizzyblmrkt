import { forTenant, TenantIsolationError } from "@/lib/tenant";
import type { TenantContext, FirestoreLike } from "@/lib/tenant/types";
import type { EmailEventType } from "@/lib/types/emailEvent";
import type { ContactPersonId } from "@/lib/ontology/person";
import { personStamp } from "@/lib/ontology/personRef";

/**
 * Record one email engagement event (tenant-scoped `email_events`). Idempotent +
 * UNIQUE-per-recipient: the document id encodes (journey, node, recipient,
 * variant, type), so a replayed Mandrill batch or a recipient's repeated
 * opens/clicks collapse to a single row — an atomic create rejects the duplicate
 * (same pattern as enqueueEmailJob).
 */
export interface RecordEventInput {
  /** "" for lifecycle sends (no launch). */
  campaignId: string;
  recipientKind?: "signup" | "product_user";
  connectionId?: string | null;
  /** Lifecycle sends: the enrolment the email belongs to (one set of rows per entry). */
  enrolmentId?: string | null;
  journeyId: string;
  nodeId: string;
  signupId: string;
  variantId: string;
  type: EmailEventType;
  /** Sends: it was a journey's test, and whether a click in it could be told to YouGrow (src/lib/types/emailEvent.ts). */
  test?: boolean;
  clicksTracked?: boolean;
  ts: string;
  mandrillMessageId?: string | null;
  url?: string | null;
  /** The person (a `ct_` id), written on the row while ONTOLOGY_PERSON_IDS_ENABLED is on. Not part of the id. */
  personId?: ContactPersonId | null;
}

/** What every event of one email shares: the event id without its type (and the send record's key). */
export function emailEventKeyBase(
  input: Pick<RecordEventInput, "journeyId" | "nodeId" | "signupId" | "variantId" | "enrolmentId">,
): string {
  // An email that names its enrolment keeps its own rows: the same step sent again on a later
  // entry isn't a repeat of the first. Emails sent before that (and waitlist emails) keep the old key.
  const entry = input.enrolmentId ? `:${input.enrolmentId}` : "";
  return `evt:${input.journeyId}:${input.nodeId}:${input.signupId}:${input.variantId}${entry}`;
}

/** Build the deterministic dedupe id (= the document id). */
export function emailEventId(
  input: Pick<RecordEventInput, "journeyId" | "nodeId" | "signupId" | "variantId" | "type" | "enrolmentId">,
): string {
  return `${emailEventKeyBase(input)}:${input.type}`;
}

export async function recordEmailEvent(
  ctx: TenantContext,
  input: RecordEventInput,
  db?: FirestoreLike,
): Promise<"recorded" | "duplicate"> {
  const id = emailEventId(input);
  const now = new Date().toISOString();
  try {
    await forTenant(ctx, db).emailEvents.create(id, {
      campaignId: input.campaignId,
      ...(input.recipientKind ? { recipientKind: input.recipientKind } : {}),
      ...(input.connectionId ? { connectionId: input.connectionId } : {}),
      ...(input.enrolmentId ? { enrolmentId: input.enrolmentId } : {}),
      journeyId: input.journeyId,
      nodeId: input.nodeId,
      signupId: input.signupId,
      variantId: input.variantId,
      type: input.type,
      ...(input.test ? { test: true as const } : {}),
      ...(input.clicksTracked === undefined ? {} : { clicksTracked: input.clicksTracked }),
      mandrillMessageId: input.mandrillMessageId ?? null,
      ts: input.ts,
      url: input.url ?? null,
      ...personStamp(input.personId),
      createdAt: now,
    });
    return "recorded";
  } catch (err) {
    if (err instanceof TenantIsolationError) return "duplicate";
    throw err;
  }
}
