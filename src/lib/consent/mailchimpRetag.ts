import { forTenant, getTenantById, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { resolveMailchimpConfig } from "@/lib/mailchimp/config";
import { changeSegmentMembers, ensureTagSegment, lookupTagSegment, segmentMembers } from "@/lib/mailchimp/client";
import { campaignTag, weeklyTag } from "@/lib/mailchimp/sync";
import type { ResolvedMailchimpConfig } from "@/lib/mailchimp/types";
import { decideWith, readConsentInputs, type ConsentInputs } from "@/lib/email/consentCheck";
import { readRecord } from "@/lib/ontology/consent";
import { deterministicSignupId, normalizeEmail } from "@/lib/waitlist/identifiers";
import { regrantFromSignup } from "./record";
import { stopTag, stoppedBrandWide } from "./mailchimpStop";

/**
 * Bring one brand's Mailchimp audience in line with the consent record (piece F2, decision 7), for
 * scripts/consent-mailchimp-retag.ts. Run it before CONSENT_CHECK_ENABLED goes on, and again any
 * time after (it is idempotent): the live hooks tag only from the moment the check is on, and a
 * webhook's batch may leave some for it.
 *
 * - Everyone the record stops brand-wide (a spam report, a hard bounce, an unsubscribe from before
 *   the check, an admin's Withdraw, with no marketing place on since) gets the brand's stop tag.
 * - Every member of a launch tag (`waitlist-<id>`, `weekly-<id>`) the record doesn't allow for that
 *   launch is taken off the tag. A member the record says nothing about whose sign-up for the launch
 *   is confirmed stays on it, and with `apply` the agreement is written again from the sign-up.
 *
 * Reads the brand's launches, opt-out rows and person records, and each launch tag's members, and
 * asks the record 100 people per read. Writes only to Mailchimp (and the agreements written again).
 * Counts only, never an address or an id.
 */

export interface RetagCounts {
  /** No Mailchimp for this brand: nothing read or changed. */
  noMailchimp: boolean;
  /** Launch tags read. */
  tags: number;
  /** Distinct people looked at. */
  people: number;
  /** Stopped brand-wide by the record. */
  stopped: number;
  /** Of those, carrying the stop tag already. */
  stopTagged: number;
  /** To get the stop tag (added with apply). */
  stopToAdd: number;
  /** Launch tag places the record doesn't allow (taken off with apply). */
  launchTagsOff: number;
  /** Launch tag members the record says nothing about, kept for their confirmed sign-up. */
  keptConfirmed: number;
  /** Reads or writes that failed (run it again). */
  failed: number;
}

const PAGE = 300;

const empty = (): RetagCounts => ({ noMailchimp: false, tags: 0, people: 0, stopped: 0, stopTagged: 0, stopToAdd: 0, launchTagsOff: 0, keptConfirmed: 0, failed: 0 });

/** One line of counts, for the script. */
export function retagLine(c: RetagCounts, apply: boolean): string {
  if (c.noMailchimp) return "no Mailchimp, nothing to do";
  const verb = apply ? "" : "would ";
  return `${c.tags} launch tags, ${c.people} people; stopped ${c.stopped} (${c.stopTagged} tagged already, ${verb}tag ${c.stopToAdd}); ${verb}take ${c.launchTagsOff} launch tag places off; kept ${c.keptConfirmed} for a confirmed sign-up${c.failed ? `; ${c.failed} failed` : ""}`;
}

async function eachPage<T extends { id: string }>(read: (after: string | null) => Promise<T[]>, visit: (rows: T[]) => void): Promise<void> {
  let after: string | null = null;
  for (;;) {
    const rows = await read(after);
    visit(rows);
    if (rows.length < PAGE) return;
    after = rows[rows.length - 1]!.id;
  }
}

/** Reconcile one brand. `apply: false` is the dry run: it reads and counts, changing nothing. */
export async function retagBrand(
  ctx: TenantContext,
  opts: { apply: boolean; db?: FirestoreLike; config?: ResolvedMailchimpConfig | null },
): Promise<RetagCounts> {
  const counts = empty();
  // Tests pass the config; the script reads the brand's (its own key, or the shared account).
  const config = opts.config !== undefined ? opts.config : await configOf(ctx, opts.db);
  if (!config) return { ...counts, noMailchimp: true };
  const repo = forTenant(ctx, opts.db);
  const page = (after: string | null) => ({ orderBy: [["__name__", "asc"]] as Array<[string, "asc"]>, ...(after ? { startAfter: [after] } : {}), limit: PAGE });

  // The brand's launches (a link only list never goes to Mailchimp), and who each tag holds.
  const launches = (await repo.campaigns.find({ limit: 1000 })).filter((c) => !c.linkOnly);
  const byId = new Map(launches.map((c) => [c.id, c] as const));
  const tagged: Array<{ campaignId: string; segmentId: number; emails: string[] }> = [];
  for (const c of launches) {
    for (const name of [campaignTag(c.id), weeklyTag(c.id)]) {
      const seg = await lookupTagSegment(config, name);
      if (!seg.ok) {
        counts.failed += 1;
        continue;
      }
      if (seg.id == null) continue;
      const members = await segmentMembers(config, seg.id);
      if (!members.ok) {
        counts.failed += 1;
        continue;
      }
      counts.tags += 1;
      tagged.push({ campaignId: c.id, segmentId: seg.id, emails: members.data ?? [] });
    }
  }

  // Everyone to look at: the tags' members, every brand-wide opt-out row, every record with a stop.
  const people = new Set<string>();
  for (const t of tagged) for (const e of t.emails) people.add(e);
  await eachPage(
    (after) => repo.emailSuppressions.find(page(after)),
    (rows) => {
      for (const r of rows) if (r.scope !== "category") people.add(normalizeEmail(r.normalizedEmail || r.email));
    },
  );
  await eachPage(
    (after) => repo.contacts.findFields(["email", "consents"], page(after)),
    (rows) => {
      for (const r of rows) {
        if (!r.email) continue;
        if (readRecord(r.consents).stops.some((s) => s.stop === "brand" || s.stop === "marketing")) people.add(normalizeEmail(r.email));
      }
    },
  );
  const list = [...people].filter(Boolean);
  counts.people = list.length;
  const inputs = await readConsentInputs(ctx, list.map((email) => ({ email })), { db: opts.db });
  const of = new Map<string, ConsentInputs>();
  list.forEach((email, i) => {
    const got = inputs[i];
    if (got) of.set(email, got);
  });

  // The stop tag.
  const stopped = list.filter((e) => {
    const got = of.get(e);
    return !!got && stoppedBrandWide(got);
  });
  counts.stopped = stopped.length;
  const stopSeg = await lookupTagSegment(config, stopTag(ctx.tenantId));
  let already = new Set<string>();
  if (!stopSeg.ok) counts.failed += 1;
  else if (stopSeg.id != null) {
    const members = await segmentMembers(config, stopSeg.id);
    if (members.ok) already = new Set(members.data ?? []);
    else counts.failed += 1;
  }
  const toAdd = stopped.filter((e) => !already.has(e));
  counts.stopTagged = stopped.length - toAdd.length;
  counts.stopToAdd = toAdd.length;
  if (opts.apply && toAdd.length && stopSeg.ok) {
    const seg = await ensureTagSegment(config, stopTag(ctx.tenantId));
    const r = seg.ok && seg.data != null ? await changeSegmentMembers(config, seg.data, { add: toAdd }) : seg;
    if (!r.ok) counts.failed += 1;
  }

  // Each launch tag: off for anyone the record doesn't allow for that launch.
  for (const t of tagged) {
    const off: string[] = [];
    for (const email of t.emails) {
      const got = of.get(email);
      if (!got) continue;
      const answer = decideWith(got, { purpose: "marketing_email", scope: `idea:${t.campaignId}` });
      if (answer.ok) continue;
      if (answer.why === "never_agreed" || answer.why === "not_confirmed") {
        // Nothing on the record for a confirmed sign-up: the agreement's write was lost. Kept.
        const signup = await repo.signups.getById(deterministicSignupId(t.campaignId, email)).catch(() => null);
        if (signup?.status === "verified_active") {
          counts.keptConfirmed += 1;
          if (opts.apply) await regrantFromSignup(ctx, signup, byId.get(t.campaignId) ?? null, { db: opts.db, operator: true });
          continue;
        }
      }
      off.push(email);
    }
    counts.launchTagsOff += off.length;
    if (opts.apply && off.length) {
      const r = await changeSegmentMembers(config, t.segmentId, { remove: off });
      if (!r.ok) counts.failed += 1;
    }
  }
  return counts;
}

async function configOf(ctx: TenantContext, db?: FirestoreLike): Promise<ResolvedMailchimpConfig | null> {
  const tenant = await getTenantById(ctx.tenantId, ...(db ? [db] : [])).catch(() => null);
  const cfg = resolveMailchimpConfig(tenant);
  return cfg.ok ? cfg.config : null;
}
