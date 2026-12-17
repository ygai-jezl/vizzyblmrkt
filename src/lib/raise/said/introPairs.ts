import { readFieldList } from "@/lib/audience/fieldList";
import { identityScrubber, type IdentityScrubber } from "@/lib/audience/identityScrubber";
import { changedWords } from "@/lib/content/editMeasures";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { PersonMessage } from "@/lib/types/personMessage";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { firmWords, holdsNamed, markNamed, namedWords, routeWords, type IntroSide } from "./introNames";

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

/** What intro learning takes out for the people in a set of intros: each one's name and address, and their firms' and introducers' words. */
export interface IntroNames {
  /** For each person (by id), a scrubber for their name and address, in any case. An erased person is missing. */
  people: Map<string, IdentityScrubber>;
  /** Their firms' distinctive words and Route in's capitalised words, folded: taken out where written with a capital. */
  words: Set<string>;
}

/**
 * For the people in the pairs, what to take out: one read of the field list, and each person's
 * record by id (this brand's only). Their name and address go by identityScrubber, in any case.
 * Their firm and introducer go as words written with a capital (introNames.ts), so a firm called
 * Point Nine never costs a rule its plain "point". A person erased since reads as missing, and their
 * pairs are left out.
 */
export async function introNames(ctx: TenantContext, personIds: readonly string[], db?: FirestoreLike): Promise<IntroNames> {
  const repo = forTenant(ctx, db).contacts;
  const unique = [...new Set(personIds)];
  const [list, rows] = await Promise.all([readFieldList(ctx, "person", db), Promise.all(unique.map((id) => repo.getById(id)))]);
  const rf = raiseFieldsOf(list.items);
  const keyOf = (preset: "raise.firm" | "raise.route_in") => rf.byPreset[preset]?.key ?? null;
  const firmKey = keyOf("raise.firm");
  const routeKey = keyOf("raise.route_in");
  const people = new Map<string, IdentityScrubber>();
  const words = new Set<string>();
  unique.forEach((id, i) => {
    const p = rows[i] as unknown as Record<string, unknown> | null;
    if (!p) return;
    const fields = (p.fields ?? {}) as Record<string, unknown>;
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    const name = [text(p.firstName), text(p.lastName)].filter(Boolean).join(" ");
    people.set(id, identityScrubber({ name, email: text(p.email) || null }));
    if (firmKey) for (const w of firmWords(text(fields[firmKey]))) words.add(w);
    if (routeKey) for (const w of routeWords(text(fields[routeKey]))) words.add(w);
  });
  return { people, words };
}

/** A pair's two sides as namedWords reads them: Vizzy's draft and the words sent. */
export function introSides(p: Pick<IntroPair, "channel" | "subject" | "body" | "offered">): IntroSide[] {
  const email = p.channel === "email";
  return [
    { ...(email ? { subject: p.offered?.subject ?? "" } : {}), body: p.offered?.body ?? "" },
    { ...(email ? { subject: p.subject } : {}), body: p.body },
  ];
}

/** Every word that may name someone in these pairs: the people's firms and introducers, and the capitalised words the pairs use as names. */
export function namedIn(names: IntroNames, pairs: ReadonlyArray<Pick<IntroPair, "channel" | "subject" | "body" | "offered">>): Set<string> {
  return new Set([...names.words, ...namedWords(pairs.flatMap(introSides))]);
}

/**
 * Whether a learned rule or example still names someone: a run of capitalised names, one of the
 * people's names or addresses, or a word the pairs use as a name. The learner leaves such a line
 * out; the one writer refuses the change.
 */
export function namesSomeone(text: string, names: IntroNames, named: ReadonlySet<string>): boolean {
  if (new RegExp(NAME_RUN.source, "u").test(text) || holdsNamed(text, named)) return true;
  for (const scrub of names.people.values()) if (scrub(text) !== text) return true;
  return false;
}

const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|io|ai|co|org|net|vc|fund|capital|uk|de|fr)(?:\/\S*)?\b/gi;
const HANDLE = /(?<![\w.])@[A-Za-z0-9_][A-Za-z0-9_.-]{1,30}/g;
const PHONE = /(?:\+\d[\d\s().-]{7,}\d)|\b\d{3}[\s.-]\d{3,4}[\s.-]\d{3,4}\b/g;
/** Two or more capitalised words together, such as an introducer named only in the words sent ("Sam Lee"), never a greeting. */
export const NAME_RUN = /\b(?!(?:Hi|Hello|Dear|Hey)\b)\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+)+\b/gu;
const FIGURE = /[£$€]?\d(?:[\d,]*\d)?(?:\.\d+)?(?:%|\s?(?:k|m|bn|x|thousand|million|billion|percent)\b)?/gi;

/**
 * A pair's words with the person and every fact taken out: their name and address (by the
 * scrubber), then any link, handle, phone number and figure, then any run of capitalised names and
 * each word in `named` (firms, introducers and the capitalised words the pairs use as names). What
 * is left is the shape of the writing, which is all a rule may learn.
 */
export function scrubIntroText(text: string, scrub: IdentityScrubber, named: ReadonlySet<string>): string {
  const facts = scrub(text).replace(LINK, "[link]").replace(HANDLE, "[handle]").replace(PHONE, "[phone]").replace(FIGURE, "[figure]");
  return markNamed(facts.replace(NAME_RUN, "[name]"), named);
}
