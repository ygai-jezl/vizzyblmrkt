import { z } from "zod";
import { CONTACT_PERSON_ID } from "@/lib/ontology/person";
import { forTenant, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { RAISE_INTRO_KEEP, type Contact, type RaiseIntroDraft, type RaiseIntroSent } from "@/lib/types/contact";
import { isRaiseIntroKeepEnabled } from "./flags";

/**
 * Keeping intros (RAISE_INTRO_KEEP_ENABLED; needs RAISE_REASONS_ENABLED). On the person's own record
 * (`raiseIntro` on the contact), never anywhere else:
 *
 * - `draft`: the intro an admin is drafting to them. Drafting it keeps the words YouGrow offered
 *   (Vizzy's, or the short plain start); the Intro panel then saves the words as the admin types,
 *   so a reload brings them back. One draft per person: a new one replaces it.
 * - `sent`: each intro recorded with I sent it, oldest first, at most RAISE_INTRO_KEEP.sent, with the
 *   words offered beside the words sent and whether they differ, so a later step can learn from
 *   the changes (raise_write in src/lib/loops/registry.ts). I sent it clears the draft.
 *
 * Personal data about them: in their export (the whole contact) and erased with them. YouGrow never
 * sends any of it. Every write is one transaction on the contact, so a save never loses a send.
 */

export type ApiResult = { status: number; body: unknown };

/** The panel saves after a pause in typing, so a minute holds plenty. */
export const KEEP_LIMIT: RateLimitConfig = { prefix: "raise_intro_keep", burstLimit: 30, hourlyLimit: 600 };

const Channel = z.enum(["email", "linkedin"]);
const Subject = z.string().max(RAISE_INTRO_KEEP.subject);
const Body = z.string().max(RAISE_INTRO_KEEP.body);
const PrivacyLine = z.string().max(RAISE_INTRO_KEEP.privacyLine).nullable();

/** What the panel saves as the admin types. */
const SaveBody = z
  .object({
    personId: z.string().regex(CONTACT_PERSON_ID),
    channel: Channel,
    subject: Subject,
    body: Body,
    privacyLine: PrivacyLine,
  })
  .strict();

/** What I sent it may name about the words sent. */
export const SentWordsShape = { channel: Channel.optional(), subject: Subject.optional(), body: Body.optional(), privacyLine: PrivacyLine.optional() };

export interface KeepDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

const same = (a: string, b: string) => a.trim() === b.trim();

/** The words sent differ from the words offered, or none were offered. Pure. */
export function wasEdited(offered: RaiseIntroDraft["offered"], sent: { subject: string; body: string }): boolean {
  return !offered || !same(offered.subject, sent.subject) || !same(offered.body, sent.body);
}

/** The draft and the intros kept on a contact, as stored (none when nothing is kept). Pure. */
export function keptOf(contact: Pick<Contact, "raiseIntro"> | null | undefined): { draft: RaiseIntroDraft | null; sent: RaiseIntroSent[] } {
  return { draft: contact?.raiseIntro?.draft ?? null, sent: contact?.raiseIntro?.sent ?? [] };
}

/**
 * Drafting kept the words YouGrow offered as the person's draft, replacing any draft before it.
 * Never throws: a draft that couldn't be kept still goes back to the panel.
 */
export async function keepOffered(
  ctx: TenantContext,
  personId: string,
  d: { channel: "email" | "linkedin"; subject: string; body: string; privacyLine: string | null; drafted: boolean },
  deps: KeepDeps = {},
): Promise<boolean> {
  if (!isRaiseIntroKeepEnabled()) return false;
  const words = { subject: d.subject.slice(0, RAISE_INTRO_KEEP.subject), body: d.body.slice(0, RAISE_INTRO_KEEP.body) };
  const draft: RaiseIntroDraft = {
    channel: d.channel,
    ...words,
    privacyLine: d.privacyLine ? d.privacyLine.slice(0, RAISE_INTRO_KEEP.privacyLine) : null,
    offered: words,
    drafted: d.drafted,
    at: (deps.now?.() ?? new Date()).toISOString(),
    by: ctx.userId ?? null,
  };
  try {
    const r = await forTenant(ctx, deps.db).contacts.claim(personId, (c) => ({ raiseIntro: { ...keptOf(c), draft } }));
    return !!r;
  } catch (err) {
    console.warn(`[raise] intro draft for ${ctx.tenantId} not kept:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return false;
  }
}

/**
 * The panel saving the words as the admin types: `{ personId, channel, subject, body, privacyLine }`.
 * The words offered stay with the draft while the channel is the same; a draft on another channel,
 * or none before, starts with none offered.
 */
export async function saveDraftRequest(ctx: TenantContext, raw: unknown, deps: KeepDeps = {}): Promise<ApiResult> {
  if (!isRaiseIntroKeepEnabled()) return { status: 404, body: { error: "not_found" } };
  const body = SaveBody.safeParse(raw);
  if (!body.success) return { status: 400, body: { error: "invalid_input" } };
  if (await isRateLimited(`tenant:${ctx.tenantId}`, KEEP_LIMIT, { db: deps.db })) return { status: 429, body: { error: "rate_limited" } };
  const { personId, channel, subject, body: text, privacyLine } = body.data;
  const at = (deps.now?.() ?? new Date()).toISOString();
  const saved = await forTenant(ctx, deps.db).contacts.claim(personId, (c) => {
    const kept = keptOf(c);
    const before = kept.draft && kept.draft.channel === channel ? kept.draft : null;
    const draft: RaiseIntroDraft = { channel, subject, body: text, privacyLine, offered: before?.offered ?? null, drafted: before?.drafted ?? false, at, by: ctx.userId ?? null };
    return { raiseIntro: { ...kept, draft } };
  });
  if (!saved) return { status: 404, body: { error: "not_found" } };
  return { status: 200, body: { ok: true, at } };
}

/**
 * I sent it, with the words sent: they join the person's sent intros (the oldest goes past
 * RAISE_INTRO_KEEP.sent) beside the words their draft was offered, and the draft is cleared.
 * Null when the switch is off, no words were sent, or the write failed (never throws).
 */
export async function keepSent(
  ctx: TenantContext,
  personId: string,
  w: { channel: "email" | "linkedin"; subject: string; body: string; privacyLine: string | null; docId: string | null; n: number | null },
  deps: KeepDeps & { nowIso: string },
): Promise<RaiseIntroSent | null> {
  if (!isRaiseIntroKeepEnabled() || !w.body.trim()) return null;
  let entry: RaiseIntroSent | null = null;
  try {
    await forTenant(ctx, deps.db).contacts.claim(personId, (c) => {
      const kept = keptOf(c);
      const draft = kept.draft && kept.draft.channel === w.channel ? kept.draft : null;
      const offered = draft?.offered ?? null;
      entry = {
        channel: w.channel,
        subject: w.channel === "email" ? w.subject : "",
        body: w.body,
        privacyLine: w.privacyLine,
        offered,
        drafted: draft?.drafted ?? false,
        edited: wasEdited(offered, { subject: w.channel === "email" ? w.subject : (offered?.subject ?? ""), body: w.body }),
        docId: w.docId,
        n: w.n,
        at: deps.nowIso,
        by: ctx.userId ?? null,
      };
      return { raiseIntro: { draft: null, sent: [...kept.sent, entry].slice(-RAISE_INTRO_KEEP.sent) } };
    });
    return entry;
  } catch (err) {
    console.warn(`[raise] sent intro for ${ctx.tenantId} not kept:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return null;
  }
}
