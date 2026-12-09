import { NextResponse } from "next/server";
import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import type { Region } from "@/lib/types/tenant";
import {
  verifyMandrillSignature,
  parseMandrillEvents,
  mapMandrillEventType,
  readEventMetadata,
  readEnrolmentSendRef,
  type EventMetadata,
  type MandrillEvent,
} from "@/lib/email/mandrillWebhook";
import { attributionOfEnrolmentSend } from "@/lib/lifecycle/sendAttribution";
import { recordEmailEvent } from "@/lib/email/events";
import { attributionOfSend, readSendRef, readTenantTag, sendIdOf, upsertEarlierSend } from "@/lib/email/sends";
import { applyEngagement } from "@/lib/email/engagement";
import { emailEventKeyBase } from "@/lib/email/events";
import { isEmailEngagementDetailEnabled } from "@/lib/email/flags";
import { suppressEmail } from "@/lib/email/suppression";
import { consentOnStop } from "@/lib/consent/record";
import { isConsentCheckEnabled } from "@/lib/consent/flags";
import { StopTagBatch } from "@/lib/consent/mailchimpStop";
import { notifyProductOfSuppression } from "@/lib/connect/suppressed";
import { isSuppressionWebhookEnabled } from "@/lib/connect/v2/flags";
import type { EmailSuppressionReason } from "@/lib/types/emailSuppression";
import type { ContactPersonId } from "@/lib/ontology/person";
import { personIdForAddress, personStamp } from "@/lib/ontology/personRef";
import { isOntologyPersonIdsEnabled } from "@/lib/ontology/flags";

/** Engagement events that mean "never email this address again". */
const SUPPRESSION_REASON: Partial<Record<string, EmailSuppressionReason>> = {
  unsub: "unsubscribe",
  spam: "spam",
  bounce: "hard_bounce", // mapMandrillEventType maps hard_bounce → "bounce"
};

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Mandrill engagement webhook. Public (Mandrill has no session) — authenticated
 * by an HMAC signature over the registered URL + payload. Each event carries the
 * `metadata` we stamped at send time (tenant/journey/node/signup/variant), so we
 * attribute and store it with no lookup beyond resolving the tenant's region.
 *
 * A product journey's email sent with LIFECYCLE_SEND_TRACKING on names only its
 * enrolment (Mandrill drops metadata over 250 bytes): the rest is read from that
 * enrolment, once per batch.
 */

/** Mandrill validates the endpoint with a HEAD request on add/edit. */
export async function HEAD() {
  return new NextResponse(null, { status: 200 });
}

export async function POST(req: Request) {
  const key = process.env.MANDRILL_WEBHOOK_KEY;
  const url = process.env.MANDRILL_WEBHOOK_URL;
  if (!key || !url) {
    // Misconfigured: accept-and-drop (200) so Mandrill doesn't retry-storm, but
    // make the gap loud in logs.
    console.error("[mandrill-webhook] missing MANDRILL_WEBHOOK_KEY / MANDRILL_WEBHOOK_URL");
    return NextResponse.json({ ok: false, reason: "not_configured" });
  }

  const rawBody = await req.text();
  const sig = req.headers.get("x-mandrill-signature");
  if (!verifyMandrillSignature(url, rawBody, sig, key)) {
    return NextResponse.json({ error: "bad_signature" }, { status: 401 });
  }

  const events = parseMandrillEvents(rawBody);
  // Events in a batch usually share a tenant; cache the region lookup.
  const regionCache = new Map<string, Region | null>();
  const enrolmentSends = new Map<string, EventMetadata | null>();
  const sendRecords = new Map<string, EventMetadata | null>();
  const detail = isEmailEngagementDetailEnabled();
  const detailGroups = new Map<string, { ctx: TenantContext; meta: EventMetadata; events: MandrillEvent[]; personId: ContactPersonId | null }>();
  let recorded = 0;
  let skipped = 0;
  const stampPeople = isOntologyPersonIdsEnabled();
  // With the consent check on: every stop in the batch gets the brand's Mailchimp stop tag once,
  // per brand, after the loop, under one deadline (decision 7), never one Mailchimp call per event.
  const stopTags = isConsentCheckEnabled() ? new StopTagBatch() : undefined;

  for (const ev of events) {
    const type = mapMandrillEventType(ev.event);
    // An email names its send record ({t, s}), or its enrolment (a product journey's), or carries its
    // own attribution (the older long form), or only its brand ({t}: a bounce still suppresses).
    const sendRef = readSendRef(ev);
    const ref = sendRef ? null : readEnrolmentSendRef(ev);
    const direct = sendRef || ref ? null : readEventMetadata(ev);
    const tenantOnly = sendRef || ref || direct ? "" : readTenantTag(ev);
    const tenantId = sendRef?.tenantId ?? ref?.tenantId ?? direct?.tenantId ?? (tenantOnly || undefined);
    // A deferral or a delivery isn't an event type of its own: it is only kept on the email's send record.
    const sendOnly = !type && (ev.event === "deferral" || ev.event === "delivered") && detail;
    if ((!type && !sendOnly) || !tenantId) {
      skipped += 1;
      continue;
    }

    let region = regionCache.get(tenantId);
    if (region === undefined) {
      const tenant = await getTenantById(tenantId).catch(() => null);
      region = tenant?.region ?? null;
      regionCache.set(tenantId, region);
    }
    if (!region) {
      skipped += 1;
      continue;
    }

    const ctx: TenantContext = {
      tenantId,
      region,
      source: "system",
    };
    // Null: the enrolment has gone (the person was erased), so there is nobody to put the event against.
    const meta = sendRef
      ? await attributionOfSend(ctx, sendRef.sendId, { cache: sendRecords }).catch((err) => {
          console.error("[mandrill-webhook] failed to read the send record", err);
          return null;
        })
      : ref
        ? await attributionOfEnrolmentSend(ctx, ref, { cache: enrolmentSends }).catch((err) => {
            console.error("[mandrill-webhook] failed to read the enrolment", err);
            return null;
          })
        : direct;
    // The person (ONTOLOGY_PERSON_IDS_ENABLED): the one the send record or enrolment holds, else a
    // sign-up's by the address it went to. A product user's is never guessed from an address: their
    // person can be their own until they give one.
    const recipient = typeof ev.msg?.email === "string" ? ev.msg.email : "";
    const personId: ContactPersonId | null = !stampPeople
      ? null
      : (meta?.personId ?? (meta && meta.recipientKind !== "product_user" && recipient ? personIdForAddress(tenantId, recipient) : null));
    // Everything that happened to the email, gathered per send and written once after the batch.
    if (detail && meta?.nodeId) {
      const key = `${tenantId}|${sendIdOf(tenantId, emailEventKeyBase(meta))}`;
      const group = detailGroups.get(key) ?? { ctx, meta, events: [], personId };
      group.events.push(ev);
      detailGroups.set(key, group);
    }
    if (!type) {
      skipped += 1;
      continue;
    }

    // An email that couldn't say which step it was is still someone's: its bounce or complaint counts below.
    if (!meta?.nodeId) {
      skipped += 1;
    } else {
      try {
        const outcome = await recordEmailEvent(ctx, {
          campaignId: meta.campaignId,
          journeyId: meta.journeyId,
          nodeId: meta.nodeId,
          signupId: meta.signupId,
          variantId: meta.variantId,
          recipientKind: meta.recipientKind,
          connectionId: meta.connectionId ?? null,
          enrolmentId: meta.enrolmentId ?? null,
          type,
          ts: ev.ts
            ? new Date(ev.ts * 1000).toISOString()
            : new Date().toISOString(),
          mandrillMessageId: ev.msg?._id ?? null,
          url: ev.url ?? null,
          ...(personId ? { personId } : {}),
        });
        if (outcome === "recorded") recorded += 1;
        else skipped += 1;
      } catch (err) {
        // One bad event must never fail the batch (that triggers a full re-send).
        console.error("[mandrill-webhook] failed to record event", err);
        skipped += 1;
      }
    }

    // Tenant-wide suppression: an unsubscribe / spam complaint / hard bounce means
    // stop ALL future marketing to this address (journey + broadcast). Best-effort.
    const reason = SUPPRESSION_REASON[type];
    const email = typeof ev.msg?.email === "string" ? ev.msg.email : "";
    if (reason && email) {
      try {
        const optOut = {
          email,
          reason,
          source: `mandrill-${ev.event}`,
          campaignId: meta?.campaignId || null,
          signupId: meta?.signupId || null,
        };
        if (stopTags) await suppressEmail(ctx, optOut, undefined, { stopTags });
        else await suppressEmail(ctx, optOut);
        // Consent in one place (CONSENT_RECORD_ENABLED): a spam report, or Mandrill's own unsubscribe,
        // is a stop on everything, with the email it came from. A bounce is the address's alone.
        if (reason === "spam" || reason === "unsubscribe") {
          const emailSendId = sendRef?.sendId ?? (meta?.nodeId ? sendIdOf(tenantId, emailEventKeyBase(meta)) : undefined);
          // At the event's own time, keyed by its message and type: a retried batch records it once,
          // never as newer than a confirm that came after it.
          const messageId = typeof ev.msg?._id === "string" ? ev.msg._id : "";
          await consentOnStop(
            ctx,
            email,
            "brand",
            reason === "spam" ? "reported_spam" : "unsubscribed",
            reason === "spam" ? "spam_report" : "unsubscribe_link",
            emailSendId ? { emailSendId } : null,
            {
              ...(ev.ts ? { nowIso: new Date(ev.ts * 1000).toISOString() } : {}),
              ...(messageId ? { keyPart: `mandrill:${messageId}:${ev.event}` } : {}),
            },
          );
        }
        // A journey email to a product user: tell that product (a hard bounce or a complaint).
        if (
          meta &&
          isSuppressionWebhookEnabled() &&
          (reason === "hard_bounce" || reason === "spam") &&
          meta.recipientKind === "product_user" &&
          meta.connectionId &&
          meta.signupId
        ) {
          await notifyProductOfSuppression(ctx, { connectionId: meta.connectionId, productUserId: meta.signupId, reason });
        }
      } catch (err) {
        console.error("[mandrill-webhook] failed to suppress", err);
      }
    }
  }

  // Every open, click and bounce detail on each email's send record, one write per email. Best effort:
  // the first-event rows above are already kept, so a failure here never fails the batch.
  for (const [key, g] of detailGroups) {
    const id = key.slice(key.indexOf("|") + 1);
    try {
      const nowIso = new Date().toISOString();
      await upsertEarlierSend(
        g.ctx,
        id,
        () =>
          ({
            engine: "earlier",
            campaignId: g.meta.campaignId,
            journeyId: g.meta.journeyId,
            nodeId: g.meta.nodeId,
            signupId: g.meta.signupId,
            variantId: g.meta.variantId,
            ...(g.meta.recipientKind ? { recipientKind: g.meta.recipientKind } : {}),
            ...(g.meta.connectionId ? { connectionId: g.meta.connectionId } : {}),
            ...(g.meta.enrolmentId ? { enrolmentId: g.meta.enrolmentId } : {}),
            ...personStamp(g.personId),
            mandrillMessageId: null,
            ...(applyEngagement({}, g.events, nowIso) ?? {}),
            createdAt: nowIso,
            updatedAt: nowIso,
          }) as never,
        (current) => {
          const patch = applyEngagement(current, g.events, nowIso);
          return patch ? ({ ...patch, updatedAt: nowIso } as never) : null;
        },
      );
    } catch (err) {
      console.error("[mandrill-webhook] failed to keep the email's detail", err instanceof Error ? err.message.slice(0, 160) : "error");
    }
  }

  // The batch's stop tags: whatever the deadline cuts off is left to the re-tag script.
  if (stopTags) await stopTags.flush({ deadlineMs: STOP_TAG_DEADLINE_MS });

  return NextResponse.json({ ok: true, recorded, skipped });
}

/** The most the batch's Mailchimp stop tags may add to the webhook's answer. */
const STOP_TAG_DEADLINE_MS = 4000;
