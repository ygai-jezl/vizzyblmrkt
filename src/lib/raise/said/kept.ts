import { randomUUID } from "node:crypto";
import { z } from "zod";
import { CONTACT_PERSON_ID } from "@/lib/ontology/person";
import { forTenant, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { RAISE_INTRO_KEEP, type Contact, type RaiseIntroDraft, type RaiseIntroSent } from "@/lib/types/contact";
import type { PieceSkills } from "@/lib/types/brandSkill";
import type { Made } from "@/lib/types/loopStamp";
import { isRaiseIntroKeepEnabled } from "./flags";

/**
 * Keeping intros (RAISE_INTRO_KEEP_ENABLED; needs RAISE_REASONS_ENABLED). On the person's own record
 * (`raiseIntro` on the contact), never anywhere else:
 *
 * - `draft`: the intro an admin is drafting to them. Drafting it keeps the words YouGrow offered
 *   (Vizzy's, or the short plain start) under a new id, with who they are written to (this person, or
 *   whoever Route in named) and the deck's numbers they were written from
 *   (RAISE_STALE_INTROS_ENABLED, ./oldNumbers.ts); the Intro panel then saves the words as the admin
 *   types, naming that id and its own count. A save for a draft since replaced or sent is refused
 *   (`draft_replaced`), and one older than the last saved is ignored, so a late save never brings back
 *   a sent draft or puts old words over new ones. Saving never makes a draft.
 * - `sent`: each intro recorded with I sent it, oldest first, at most RAISE_INTRO_KEEP.sent, with the
 *   words offered beside the words sent and whether they differ, so a later step can learn from
 *   the changes (raise_intro in src/lib/loops/registry.ts). I sent it clears the draft.
 *
 * Personal data about them: in their export (the whole contact) and erased with them. YouGrow never
 * sends any of it. Every write is one transaction on the contact, so a save never loses a send.
 */

export type ApiResult = { status: number; body: unknown };

/** The panel saves after a pause in typing, so a minute holds plenty. */
export const KEEP_LIMIT: RateLimitConfig = { prefix: "raise_intro_keep", burstLimit: 30, hourlyLimit: 600 };

export const DRAFT_ID = /^ind_[a-z0-9]{1,32}$/;
const Channel = z.enum(["email", "linkedin"]);
/** Words longer than kept are cut, never refused: I sent it must still record Stage and Last touch. */
const cut = (max: number) => z.string().max(20_000).transform((s) => s.slice(0, max));
const PrivacyLine = cut(RAISE_INTRO_KEEP.privacyLine).nullable();

/** What the panel saves as the admin types. */
const SaveBody = z
  .object({
    personId: z.string().regex(CONTACT_PERSON_ID),
    draftId: z.string().regex(DRAFT_ID),
    /** The panel's count for this save: higher than any it saved before. */
    rev: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    channel: Channel,
    subject: z.string().max(RAISE_INTRO_KEEP.subject),
    body: z.string().max(RAISE_INTRO_KEEP.body),
    privacyLine: PrivacyLine,
  })
  .strict();

/** What I sent it may name about the words sent. */
export const SentWordsShape = {
  channel: Channel.optional(),
  subject: cut(RAISE_INTRO_KEEP.subject).optional(),
  body: cut(RAISE_INTRO_KEEP.body).optional(),
  privacyLine: PrivacyLine.optional(),
  /** The draft the words came from, so they are paired with the words it was offered. */
  draftId: z.string().regex(DRAFT_ID).optional(),
};

export interface KeepDeps {
  db?: FirestoreLike;
  now?: () => Date;
  newId?: () => string;
}

const same = (a: string, b: string) => a.trim() === b.trim();
/** A kept draft's id, minted by the intro writer before it reads what was learned (the holdback hashes it). */
export const newDraftId = () => `ind_${randomUUID().replace(/-/g, "").slice(0, 20)}`;

/** The words sent differ from the words offered, or none were offered. Pure. */
export function wasEdited(offered: RaiseIntroDraft["offered"], sent: { subject: string; body: string }): boolean {
  return !offered || !same(offered.subject, sent.subject) || !same(offered.body, sent.body);
}

/** The skills a draft followed, as the message sent from it keeps them: which and in what version, or nothing. Pure. */
export const followedOf = (draft: Pick<RaiseIntroDraft, "skills"> | null): Pick<RaiseIntroSent, "skills"> =>
  draft?.skills?.used.length ? { skills: draft.skills.used.map(({ skillId, version }) => ({ skillId, version })) } : {};

/** The draft and the intros kept on a contact, as stored (none when nothing is kept). Pure. */
export function keptOf(contact: Pick<Contact, "raiseIntro"> | null | undefined): { draft: RaiseIntroDraft | null; sent: RaiseIntroSent[] } {
  return { draft: contact?.raiseIntro?.draft ?? null, sent: contact?.raiseIntro?.sent ?? [] };
}

/**
 * Drafting kept the words YouGrow offered as the person's draft under a new id, replacing any draft
 * before it. The id, or null when the switch is off or the write failed (never throws: the draft
 * still goes back to the panel).
 */
export async function keepOffered(
  ctx: TenantContext,
  personId: string,
  d: { channel: "email" | "linkedin"; subject: string; body: string; privacyLine: string | null; drafted: boolean; warm: string | null; made?: Made; numbersFrom?: RaiseIntroDraft["numbersFrom"]; followUp?: boolean; skills?: PieceSkills | null; id?: string },
  deps: KeepDeps = {},
): Promise<string | null> {
  if (!isRaiseIntroKeepEnabled()) return null;
  const words = { subject: d.subject.slice(0, RAISE_INTRO_KEEP.subject), body: d.body.slice(0, RAISE_INTRO_KEEP.body) };
  const draft: RaiseIntroDraft = {
    id: d.id ?? (deps.newId ?? newDraftId)(),
    rev: 0,
    channel: d.channel,
    ...words,
    privacyLine: d.privacyLine ? d.privacyLine.slice(0, RAISE_INTRO_KEEP.privacyLine) : null,
    offered: words,
    drafted: d.drafted,
    warm: d.warm ? d.warm.slice(0, RAISE_INTRO_KEEP.warm) : null,
    at: (deps.now?.() ?? new Date()).toISOString(),
    by: ctx.userId ?? null,
    // The deck's numbers it was written from (RAISE_STALE_INTROS_ENABLED).
    ...(d.numbersFrom ? { numbersFrom: d.numbersFrom } : {}),
    // Drafted as a follow-up (RAISE_FOLLOWUP_DRAFTS_ENABLED).
    ...(d.followUp ? { followUp: true as const } : {}),
    // Vizzy's draft's loop stamp (RAISE_MESSAGE_HISTORY_ENABLED), for I sent it to count against.
    ...(d.made ? { made: d.made } : {}),
    // The brand's skills it followed (BRAND_SKILLS_WRITERS_ENABLED).
    ...(d.skills ? { skills: d.skills } : {}),
  };
  try {
    const r = await forTenant(ctx, deps.db).contacts.claim(personId, (c) => ({ raiseIntro: { ...keptOf(c), draft } }));
    return r ? draft.id : null;
  } catch (err) {
    console.warn(`[raise] intro draft for ${ctx.tenantId} not kept:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return null;
  }
}

/**
 * The panel saving the words as the admin types: `{ personId, draftId, rev, channel, subject, body,
 * privacyLine }`. Only the person's own draft with that id and channel changes; the words offered
 * stay with it. 409 `draft_replaced` when it was replaced, sent or never kept; an older `rev` than
 * the last saved changes nothing and answers `older: true`.
 */
export async function saveDraftRequest(ctx: TenantContext, raw: unknown, deps: KeepDeps = {}): Promise<ApiResult> {
  if (!isRaiseIntroKeepEnabled()) return { status: 404, body: { error: "not_found" } };
  const body = SaveBody.safeParse(raw);
  if (!body.success) return { status: 400, body: { error: "invalid_input" } };
  if (await isRateLimited(`tenant:${ctx.tenantId}`, KEEP_LIMIT, { db: deps.db })) return { status: 429, body: { error: "rate_limited" } };
  const { personId, draftId, rev, channel, subject, body: text, privacyLine } = body.data;
  const at = (deps.now?.() ?? new Date()).toISOString();
  // Set inside the transaction, which may run more than once: the last run's outcome stands.
  const r: { outcome: "not_found" | "replaced" | "older" | "saved"; at: string } = { outcome: "not_found", at };
  const written = await forTenant(ctx, deps.db).contacts.claim(personId, (c) => {
    const kept = keptOf(c);
    const d = kept.draft;
    if (!d || d.id !== draftId || d.channel !== channel) {
      r.outcome = "replaced";
      return null;
    }
    if (rev <= d.rev) {
      Object.assign(r, { outcome: "older", at: d.at });
      return null;
    }
    Object.assign(r, { outcome: "saved", at });
    return { raiseIntro: { ...kept, draft: { ...d, subject, body: text, privacyLine, rev, at, by: ctx.userId ?? null } } };
  });
  // A retry that found them gone (erased between attempts) wrote nothing, whatever an earlier attempt planned.
  if (r.outcome === "saved" && !written) return { status: 404, body: { error: "not_found" } };
  if (r.outcome === "saved") return { status: 200, body: { ok: true, at } };
  if (r.outcome === "older") return { status: 200, body: { ok: true, at: r.at, older: true } };
  if (r.outcome === "replaced") return { status: 409, body: { error: "draft_replaced" } };
  return { status: 404, body: { error: "not_found" } };
}

/**
 * I sent it, with the words sent: they join the person's sent intros (the oldest goes past
 * RAISE_INTRO_KEEP.sent) beside the words their draft was offered, when the words name that draft,
 * and the draft is cleared. Null when the switch is off, no words were sent, or the write failed
 * (never throws).
 */
export async function keepSent(
  ctx: TenantContext,
  personId: string,
  w: { channel: "email" | "linkedin"; subject: string; body: string; privacyLine: string | null; draftId: string | null; docId: string | null; n: number | null },
  deps: KeepDeps & { nowIso: string },
): Promise<RaiseIntroSent | null> {
  if (!isRaiseIntroKeepEnabled() || !w.body.trim()) return null;
  const subject = w.channel === "email" ? w.subject : "";
  const out: { entry: RaiseIntroSent | null } = { entry: null };
  try {
    const written = await forTenant(ctx, deps.db).contacts.claim(personId, (c) => {
      const kept = keptOf(c);
      const draft = kept.draft && w.draftId && kept.draft.id === w.draftId && kept.draft.channel === w.channel ? kept.draft : null;
      const offered = draft?.offered ?? null;
      const entry: RaiseIntroSent = {
        channel: w.channel,
        subject,
        body: w.body,
        privacyLine: w.privacyLine,
        offered,
        drafted: draft?.drafted ?? false,
        edited: wasEdited(offered, { subject: w.channel === "email" ? subject : (offered?.subject ?? ""), body: w.body }),
        docId: w.docId,
        n: w.n,
        at: deps.nowIso,
        by: ctx.userId ?? null,
        ...followedOf(draft),
      };
      out.entry = entry;
      return { raiseIntro: { draft: null, sent: [...kept.sent, entry].slice(-RAISE_INTRO_KEEP.sent) } };
    });
    return written ? out.entry : null;
  } catch (err) {
    console.warn(`[raise] sent intro for ${ctx.tenantId} not kept:`, err instanceof Error ? err.message.slice(0, 200) : "error");
    return null;
  }
}
