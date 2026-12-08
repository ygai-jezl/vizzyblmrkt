import { forTenant, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { CONSENT_WHY, type ConsentWhy } from "@/lib/ontology/consent";
import { mayEmailMany, type MayEmail } from "@/lib/email/consentCheck";

/**
 * Before a send (piece F2, CONSENT_CHECK_ENABLED): how many of the people a send is for the consent
 * record lets it reach, and why not for the rest, counted from the record the send itself will ask.
 * It counts confirmed sign-ups, which is who a send is for: one the record says nothing about counts
 * as getting it, since its send writes the agreement again from the sign-up (and the Mailchimp
 * re-tag keeps it on the launch's tag), so the count is what Mailchimp's stop tag and launch tags
 * leave out. Sign-ups with a phone number only are counted apart: no email goes to them. Reads at
 * most REACH_READ_MAX people (one getAll per 100, a few at once); past that it says "at least".
 */

/** People counted before a send at most; past it the screen says "at least". */
export const REACH_READ_MAX = 20_000;

export interface SendReach {
  /** How many get it (of those read). */
  get: number;
  /** How many the send is for. */
  total: number;
  /** More than REACH_READ_MAX: `get` is a floor. */
  atLeast: boolean;
  /** Why the rest don't, most first. */
  reasons: Array<{ why: ConsentWhy; n: number }>;
  /** Confirmed with a phone number only: not in the total, since no email goes to them. */
  phoneOnly?: number;
}

/**
 * Answers counted. `confirmed`: everyone asked is a confirmed sign-up, so nothing on the record
 * (never agreed, not confirmed) counts as getting it, as the send does. Pure.
 */
export function reachOf(answers: readonly Pick<MayEmail, "ok" | "why">[], total: number, atLeast = false, confirmed = false): SendReach {
  const by = new Map<ConsentWhy, number>();
  let get = 0;
  for (const a of answers) {
    if (a.ok || (confirmed && (a.why === "never_agreed" || a.why === "not_confirmed"))) get += 1;
    else by.set(a.why ?? "never_agreed", (by.get(a.why ?? "never_agreed") ?? 0) + 1);
  }
  const reasons = [...by.entries()]
    .map(([why, n]) => ({ why, n }))
    .sort((a, b) => b.n - a.n || CONSENT_WHY.indexOf(a.why) - CONSENT_WHY.indexOf(b.why));
  return { get, total, atLeast, reasons };
}

/** Marketing email to these confirmed sign-ups' addresses for one idea, counted (a phone-only one apart). */
export async function addressesReach(ctx: TenantContext, campaignId: string, emails: readonly (string | null)[], deps: { db?: FirestoreLike } = {}): Promise<SendReach> {
  const withEmail = emails.filter((e): e is string => !!e);
  const answers = await mayEmailMany(
    ctx,
    withEmail.map((email) => ({ email, purpose: "marketing_email" as const, scope: `idea:${campaignId}` as const })),
    deps,
  );
  const phoneOnly = emails.length - withEmail.length;
  return { ...reachOf(answers, withEmail.length, false, true), ...(phoneOnly ? { phoneOnly } : {}) };
}

/**
 * An idea's confirmed sign-ups (who its broadcasts go to), counted. `max` caps the people read
 * (REACH_READ_MAX by default); past it the total is counted and `atLeast` is set.
 */
export async function ideaReach(ctx: TenantContext, campaignId: string, deps: { db?: FirestoreLike; max?: number } = {}): Promise<SendReach> {
  const max = Math.max(0, Math.min(deps.max ?? REACH_READ_MAX, REACH_READ_MAX));
  const repo = forTenant(ctx, deps.db).signups;
  const where: Array<[string, "==", string]> = [
    ["campaignId", "==", campaignId],
    ["status", "==", "verified_active"],
  ];
  const rows = max > 0 ? await repo.findFields(["email"], { where, limit: max + 1 }) : [];
  const over = rows.length > max || max === 0;
  const read = rows.slice(0, max);
  const withEmail = read.filter((r) => !!r.email);
  const phoneOnly = read.length - withEmail.length;
  // Past the limit the whole count is every confirmed sign-up; the phone-only ones among the rest aren't known.
  const total = over ? (await repo.count(where)) - phoneOnly : withEmail.length;
  const answers = await mayEmailMany(
    ctx,
    withEmail.map((r) => ({ email: r.email ?? null, purpose: "marketing_email" as const, scope: `idea:${campaignId}` as const })),
    deps,
  );
  return { ...reachOf(answers, total, over && total > withEmail.length, true), ...(phoneOnly ? { phoneOnly } : {}) };
}
