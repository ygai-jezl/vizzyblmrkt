import { readFieldList } from "@/lib/audience/fieldList";
import { identityScrubber, type IdentityScrubber } from "@/lib/audience/identityScrubber";
import { changedWords } from "@/lib/content/editMeasures";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { PersonMessage } from "@/lib/types/personMessage";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";

/**
 * The pairs intro learning learns from (Work task 32, piece 2): each intro Vizzy drafted that the
 * team changed before I sent it, read from the brand's own messages (`person_messages`), and the
 * scrubbing that takes every person and fact out of the words before any model sees them. The
 * edits learner (src/lib/loops/learners/edits.ts) and the one writer (src/lib/loops/write.ts) both
 * use it: the learner to scrub, the writer to refuse rules that still name someone. Server only.
 */

/** Changed intros read at most per channel: enough for the newest 12 that changed enough, after tiny changes are skipped. */
export const PAIRS_READ_MAX = 40;

/** The fewest words a change needs to teach anything: a fixed name or one word says little about style. */
export const LEARN_MIN_WORDS = 3;

export type IntroPair = Pick<PersonMessage, "id" | "personId" | "channel" | "subject" | "body" | "offered" | "at" | "made">;

/**
 * A brand's intros on one channel that Vizzy drafted and the team changed, newest first, read on the
 * (tenantId, channel, drafted, edited, at desc) index. Only ones with Vizzy's words kept beside the
 * words sent.
 */
export async function readChangedIntros(ctx: TenantContext, channel: "email" | "linkedin", opts: { limit?: number; db?: FirestoreLike } = {}): Promise<IntroPair[]> {
  const rows = await forTenant(ctx, opts.db).personMessages.find({
    where: [
      ["channel", "==", channel],
      ["drafted", "==", true],
      ["edited", "==", true],
    ],
    orderBy: [["at", "desc"]],
    limit: opts.limit ?? PAIRS_READ_MAX,
  });
  return rows.filter((m) => m.offered && m.offered.body.trim() && m.body.trim());
}

/** The words a pair compares: an email's subject and body, a note's body. */
export const draftWords = (p: Pick<IntroPair, "channel" | "offered">): string => (p.channel === "email" ? `${p.offered?.subject ?? ""}\n${p.offered?.body ?? ""}` : (p.offered?.body ?? "")).trim();
export const sentWords = (p: Pick<IntroPair, "channel" | "subject" | "body">): string => (p.channel === "email" ? `${p.subject}\n${p.body}` : p.body).trim();

/** Whether a pair changed enough to learn from (it still counts as edited for the check either way). */
export const changedEnough = (p: IntroPair): boolean => changedWords(draftWords(p), sentWords(p)) >= LEARN_MIN_WORDS;

/**
 * For each person in the pairs, a scrubber that takes out their name and address, their firm and
 * the person named in Route in: one read of the field list, and each person's record by id (this
 * brand's only). A person erased since reads as missing, and their pairs are left out.
 */
export async function introScrubbers(ctx: TenantContext, personIds: readonly string[], db?: FirestoreLike): Promise<Map<string, IdentityScrubber>> {
  const repo = forTenant(ctx, db).contacts;
  const unique = [...new Set(personIds)];
  const [list, people] = await Promise.all([readFieldList(ctx, "person", db), Promise.all(unique.map((id) => repo.getById(id)))]);
  const rf = raiseFieldsOf(list.items);
  const keyOf = (preset: "raise.firm" | "raise.route_in") => rf.byPreset[preset]?.key ?? null;
  const firmKey = keyOf("raise.firm");
  const routeKey = keyOf("raise.route_in");
  const out = new Map<string, IdentityScrubber>();
  unique.forEach((id, i) => {
    const p = people[i] as unknown as Record<string, unknown> | null;
    if (!p) return;
    const fields = (p.fields ?? {}) as Record<string, unknown>;
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    const name = [text(p.firstName), text(p.lastName), firmKey ? text(fields[firmKey]) : "", routeKey ? text(fields[routeKey]) : ""].filter(Boolean).join(" ");
    out.set(id, identityScrubber({ name, email: text(p.email) || null }));
  });
  return out;
}

const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|io|ai|co|org|net|vc|fund|capital|uk|de|fr)(?:\/\S*)?\b/gi;
const HANDLE = /(?<![\w.])@[A-Za-z0-9_][A-Za-z0-9_.-]{1,30}/g;
const PHONE = /(?:\+\d[\d\s().-]{7,}\d)|\b\d{3}[\s.-]\d{3,4}[\s.-]\d{3,4}\b/g;
/** Two or more capitalised words together, such as an introducer named only in the words sent ("Sam Lee"), never a greeting. */
export const NAME_RUN = /\b(?!(?:Hi|Hello|Dear|Hey)\b)\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+)+\b/gu;
const FIGURE = /[£$€]?\d(?:[\d,]*\d)?(?:\.\d+)?(?:%|\s?(?:k|m|bn|x|thousand|million|billion|percent)\b)?/gi;

/**
 * A pair's words with the person and every fact taken out: their name, address, firm and
 * introducer (by the scrubber), any other run of capitalised names, then any link, handle, phone
 * number and figure. What is left is the shape of the writing, which is all a rule may learn.
 */
export function scrubIntroText(text: string, scrub: IdentityScrubber): string {
  return scrub(text).replace(NAME_RUN, "[name]").replace(LINK, "[link]").replace(HANDLE, "[handle]").replace(PHONE, "[phone]").replace(FIGURE, "[figure]");
}
