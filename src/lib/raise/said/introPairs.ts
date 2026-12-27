import { readFieldList } from "@/lib/audience/fieldList";
import { introducerName } from "@/lib/audience/agentFields";
import { identityScrubber, isEverydayName, type IdentityScrubber } from "@/lib/audience/identityScrubber";
import { changedWords } from "@/lib/content/editMeasures";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { PersonMessage } from "@/lib/types/personMessage";
import { raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import {
  ADDRESSES,
  emptyNameSet,
  fieldNames,
  foldText,
  foldWord,
  HANDLE,
  holdsNamed,
  holdsNameRun,
  isOtherEveryday,
  isPlainWord,
  joinNameSets,
  LINK,
  markNamed,
  SPELLED_EMAIL,
  namedWords,
  type IntroSide,
  type NameSet,
} from "./introNames";

/** An everyday name, in English or as a plain word in another language ("Will", "Uma"): the word in lower case. */
const everydayName = (f: string): boolean => isEverydayName(f) || isOtherEveryday(f);

/**
 * The pairs intro learning learns from (Work task 32, piece 2): each intro Vizzy drafted that the
 * team changed before I sent it, read from the brand's own messages (`person_messages`), and the
 * scrubbing that takes every person and fact out of the words before any model sees them. The
 * edits learner (src/lib/loops/learners/edits.ts) and the one writer (src/lib/loops/write.ts) both
 * use it: the learner to scrub, the writer to refuse rules that still name someone. Server only.
 */

/** Changed intros read at most per channel: enough for the newest 12 that changed enough, after tiny changes are skipped. */
export const PAIRS_READ_MAX = 40;
/** Follow-ups sit among them, so a page that held some is followed by the next, this many at most. */
const PAGES_MAX = 6;

/** The fewest words a change needs to teach anything: a fixed name or one word says little about style. */
export const LEARN_MIN_WORDS = 3;

export type IntroPair = Pick<PersonMessage, "id" | "personId" | "channel" | "subject" | "body" | "offered" | "at" | "made">;

/**
 * A brand's intros on one channel that Vizzy drafted and the team changed, newest first, read on the
 * (tenantId, channel, drafted, edited, at desc) index. Only ones with Vizzy's words kept beside the
 * words sent. A follow-up is another kind of message, so its changes teach nothing about intros, and
 * it never takes an intro's place in the read.
 */
export async function readChangedIntros(ctx: TenantContext, channel: "email" | "linkedin", opts: { limit?: number; db?: FirestoreLike } = {}): Promise<IntroPair[]> {
  const most = opts.limit ?? PAIRS_READ_MAX;
  const intros: PersonMessage[] = [];
  let after: string | null = null;
  for (let page = 0; page < PAGES_MAX && intros.length < most; page++) {
    const rows: PersonMessage[] = await forTenant(ctx, opts.db).personMessages.find({
      where: [
        ["channel", "==", channel],
        ["drafted", "==", true],
        ["edited", "==", true],
      ],
      orderBy: [["at", "desc"]],
      limit: most,
      ...(after ? { startAfter: [after] } : {}),
    });
    intros.push(...rows.filter((m) => !m.followUp));
    if (rows.length < most || !rows.some((m) => m.followUp)) break;
    after = rows[rows.length - 1]!.at;
  }
  return intros.slice(0, most).filter((m) => m.offered && m.offered.body.trim() && m.body.trim());
}

/** The words a pair compares: an email's subject and body, a note's body. */
export const draftWords = (p: Pick<IntroPair, "channel" | "offered">): string => (p.channel === "email" ? `${p.offered?.subject ?? ""}\n${p.offered?.body ?? ""}` : (p.offered?.body ?? "")).trim();
export const sentWords = (p: Pick<IntroPair, "channel" | "subject" | "body">): string => (p.channel === "email" ? `${p.subject}\n${p.body}` : p.body).trim();

/** Whether a pair changed enough to learn from (it still counts as edited for the check either way). */
export const changedEnough = (p: IntroPair): boolean => changedWords(draftWords(p), sentWords(p)) >= LEARN_MIN_WORDS;

/** What intro learning takes out for the people in a set of intros: each one's name and address, and their firms and introducers. */
export interface IntroNames {
  /** For each person (by id), a scrubber for their name and address. An erased person is missing. */
  people: Map<string, IdentityScrubber>;
  /** The words of their names, firms and introducers, by how sure each is (introNames.ts). */
  fields: NameSet;
  /** Their firms' and introducers' distinctive words, folded: taken out of the words the model sees in any case. */
  takeOut: Set<string>;
  /** Their firms' and introducers' plain words and everyday names ("index", "les"): taken out of the words the model sees wherever written with a capital. */
  takeOutCap: Set<string>;
  /** Each person's own name parts (by id), folded: taken out of their own intros in any case ("thanks again max!"). */
  own: Map<string, Set<string>>;
  /**
   * Every person's and introducer's scrubber, with the folded words it looks for: `scrub` runs over
   * every intro; `check`, the same person without their name's particles, is asked about every rule
   * (none for a copy that only hides more).
   */
  scrubbers: Array<{ scrub: IdentityScrubber; check?: IdentityScrubber; parts: string[] }>;
}

/**
 * Links in Route in as they were always taken out before its introducer is read, in ASCII, so a
 * name glued to one in an accented letter is read as before ("Zoë" in "Intro from Zoë.vc").
 */
const ROUTE_LINK = /\b(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|ai|app|dev|shop|store|info|biz|xyz|online|site|co|ly|me|uk|de|fr|eu|nl|ca|au|vc|fund|capital|gg|tech)\b(?:\/\S*)?|\b[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\/\S*/gi;

/** One person's record as intro learning reads it: their name and address, their Firm, and their Route in as written. */
export interface IntroRecord {
  id: string;
  name: string;
  email: string | null;
  firm: string;
  routeIn: string;
}

/**
 * The folded words a scrubber looks for: a name's parts and its address's name part, and a name of
 * one letter parts joined both ways, as Han and Hangul names are written ("伟 李" as "李伟").
 */
function partsOf(name: string, email: string | null): string[] {
  const local = (email ?? "").split("@")[0] ?? "";
  const words = [...name.matchAll(/\p{L}[\p{L}\p{M}]*/gu)].map((m) => foldWord(m[0]));
  const joined = words.length >= 2 && words.some((w) => w.length < 2) ? [words.join(""), [...words].reverse().join("")] : [];
  return [...[...`${name} ${local.replace(/[._+-]+/g, " ")}`.matchAll(/\p{L}[\p{L}\p{M}]*/gu)].map((m) => foldWord(m[0])), ...joined].filter((f) => f.length >= 2);
}

/**
 * What to take out for these people (pure; introNames reads the records). Each person's and each
 * introducer's name and address go by an identityScrubber, as Vizzy's person fields read them. Their
 * name's parts, their firm's words and their introducer's name (introducerName) go into a NameSet by
 * how sure each is, so a firm called Point Nine or an investor called Lance Call never costs a rule
 * its "point" or "call" (introNames.ts).
 */
export function introNamesFrom(records: readonly IntroRecord[]): IntroNames {
  const people = new Map<string, IdentityScrubber>();
  const own = new Map<string, Set<string>>();
  const scrubbers: IntroNames["scrubbers"] = [];
  const sets: NameSet[] = [];
  const takeOut = new Set<string>();
  const takeOutCap = new Set<string>();
  for (const r of records) {
    const scrub = identityScrubber({ name: r.name, email: r.email });
    people.set(r.id, scrub);
    // Links and addresses in Route in are taken out of the pairs as links; their parts ("https", "com") are nobody's name.
    const introducer = introducerName(r.routeIn.replace(ROUTE_LINK, " ").replace(/\S+@\S+/g, " "), r.firm);
    const theirs = fieldNames({ name: r.name, firm: r.firm, introducer }, isEverydayName);
    scrubbers.push({ scrub, check: identityScrubber({ name: theirs.checkName, email: r.email }), parts: partsOf(r.name, r.email) });
    // The introducer as a person, from the words Route in writes as a name: as written, which checks
    // rules too, and with a surname cut at an elision by its stem ("Ana D'Sa", "Ana Sa"), each read in
    // order. The second only hides more: the model never sees its words, so it checks nothing.
    for (const [name, checks] of [[theirs.introducer, true], [theirs.introducerStems, false]] as const) {
      if (!name) continue;
      const theirScrub = identityScrubber({ name });
      scrubbers.push({ scrub: theirScrub, ...(checks ? { check: theirScrub } : {}), parts: partsOf(name, null) });
    }
    sets.push(theirs.names);
    own.set(r.id, theirs.own);
    for (const f of theirs.takeOut) takeOut.add(f);
    for (const f of theirs.takeOutCap) takeOutCap.add(f);
  }
  return { people, fields: joinNameSets(...sets), takeOut, takeOutCap, own, scrubbers };
}

/**
 * For the people in the pairs, what to take out: one read of the field list, and each person's
 * record by id (this brand's only). Their name and address go by identityScrubber. Their name's
 * parts, their firm's words and their introducer's name (introducerName, as Vizzy's person fields
 * read Route in) go into a NameSet by how sure each is, so a firm called Point Nine or an investor
 * called Lance Call never costs a rule its "point" or "call" (introNames.ts). A person erased since
 * reads as missing, and their pairs are left out.
 */
export async function introNames(ctx: TenantContext, personIds: readonly string[], db?: FirestoreLike): Promise<IntroNames> {
  const repo = forTenant(ctx, db).contacts;
  const unique = [...new Set(personIds)];
  const [list, rows] = await Promise.all([readFieldList(ctx, "person", db), Promise.all(unique.map((id) => repo.getById(id)))]);
  const rf = raiseFieldsOf(list.items);
  const keyOf = (preset: "raise.firm" | "raise.route_in") => rf.byPreset[preset]?.key ?? null;
  const firmKey = keyOf("raise.firm");
  const routeKey = keyOf("raise.route_in");
  const records: IntroRecord[] = [];
  unique.forEach((id, i) => {
    const p = rows[i] as unknown as Record<string, unknown> | null;
    if (!p) return;
    const fields = (p.fields ?? {}) as Record<string, unknown>;
    const text = (v: unknown) => (typeof v === "string" ? v : "");
    const name = [text(p.firstName), text(p.lastName)].filter(Boolean).join(" ");
    records.push({ id, name, email: text(p.email) || null, firm: firmKey ? text(fields[firmKey]) : "", routeIn: routeKey ? text(fields[routeKey]) : "" });
  });
  return introNamesFrom(records);
}

/** A pair's two sides as namedWords reads them: Vizzy's draft and the words sent. */
export function introSides(p: Pick<IntroPair, "channel" | "subject" | "body" | "offered">): IntroSide[] {
  const email = p.channel === "email";
  return [
    { ...(email ? { subject: p.offered?.subject ?? "" } : {}), body: p.offered?.body ?? "" },
    { ...(email ? { subject: p.subject } : {}), body: p.body },
  ];
}

/** Every word and phrase that may name someone in these pairs: the people's own fields, and the words the pairs write as names. */
export function namedIn(names: IntroNames, pairs: ReadonlyArray<Pick<IntroPair, "channel" | "subject" | "body" | "offered">>): NameSet {
  // A firm's or introducer's word the model never sees keeps its own tier (mid sentence), whatever the pairs write.
  const fromPairs = [...namedWords(pairs.flatMap(introSides))].filter((f) => !names.takeOut.has(f) && !names.takeOutCap.has(f));
  // An everyday name the pairs write as one ("Hi Max") counts in a rule only mid sentence, so "Max
  // two short paragraphs." stays; the model never sees it with a capital (scrubIntroText).
  const everyday = fromPairs.filter((f) => !f.includes(" ") && everydayName(f));
  return joinNameSets(names.fields, { ...emptyNameSet(), cap: new Set(fromPairs.filter((f) => !everyday.includes(f))), mid: new Set(everyday) });
}

/**
 * Whether a learned rule still names someone: two or more capitalised words together that aren't
 * all plain words, a word of `named` by its tier, or one of the people's addresses or two parts of
 * their name together. The learner leaves such a rule out; the one writer refuses the change.
 */
export function namesSomeone(text: string, names: IntroNames, named: NameSet): boolean {
  if (holdsNameRun(text) || holdsNamed(text, named, { rule: true })) return true;
  for (const { check } of names.scrubbers) if (check?.names(text)) return true;
  return false;
}

/**
 * The single words of `named` written as names that are neither plain words nor everyday names: a
 * name the pairs write with a capital somewhere, taken out of what the model sees in any case ("priya
 * suggested i…"). An everyday name in lower case is the word ("we will").
 */
function writtenNames(named: NameSet): string[] {
  return [...named.cap].filter((w) => !w.includes(" ") && !isPlainWord(w) && !everydayName(w));
}

/**
 * The names in `named` that are plain words only in another language ("uma", "mai", "clara"): out of
 * what the model sees in any case, so a rule counts them only mid sentence, as written
 * with a capital ("Thank Uma for the intro."), and "Una chiamata?" or "Olá [name]," stay.
 */
function otherEveryday(named: NameSet): string[] {
  return [...named.mid].filter((f) => isOtherEveryday(f) && !isEverydayName(f));
}

/** What an address needs, typed or written out (EMAIL_LIKE, SPELLED_EMAIL): an "@", "%40", "&#", or "at" in brackets or between spaces. */
const MAY_HOLD_ADDRESS = /@|%40|&#|[([]\s*at\s*[)\]]|[ \t]at[ \t]/i;
/** A phone number, as the text holds it; the article edit loop takes them out the same way (src/lib/loops/editLoops/articleText.ts). */
export const PHONE = /(?:\+\d[\d\s().-]{7,}\d)|\b\d{3}[\s.-]\d{3,4}[\s.-]\d{3,4}\b/g;
/** A figure: an amount, a count or a share, with its sign and unit. */
export const FIGURE = /[£$€]?\d(?:[\d,]*\d)?(?:\.\d+)?(?:%|\s?(?:k|m|bn|x|thousand|million|billion|percent)\b)?/gi;

/**
 * A pair's words with the person and every fact taken out: their name and address (by the
 * person's scrubber, then everyone else's in the pairs), then any link, handle, phone number and figure, then the person's own name
 * parts, the firms' and introducers' distinctive words and the names the pairs write (in any case), the firms' and
 * introducers' plain words wherever written with a capital, then each word of `named` by its tier
 * (introNames.ts). The model sees less than a rule is checked for, so what is left is the shape of
 * the writing, which is all a rule may learn.
 */
export function scrubIntroText(
  text: string,
  scrub: IdentityScrubber,
  names: Pick<IntroNames, "takeOut" | "takeOutCap"> & Partial<Pick<IntroNames, "scrubbers">>,
  named: NameSet,
  own: ReadonlySet<string> = new Set(),
): string {
  // Addresses, links and handles first, whole, so a name taken out of one can't leave the rest of it
  // behind ("[name] at Kestrel dot vc", "@[name]_Halcyon").
  // The address patterns are slow on one long word, so a text that can't hold an address skips them;
  // ADDRESSES would give it back in NFC.
  const addressed = MAY_HOLD_ADDRESS.test(text.normalize("NFKC")) ? ADDRESSES(text).replace(SPELLED_EMAIL, "[email]") : text.normalize("NFC");
  const bare = addressed.replace(LINK, "[link]").replace(HANDLE, "[handle]");
  // Then the pair's own person, then everyone else in the pairs and their introducers ("mark hill
  // at [name] is leading"), each only where the text holds one of their words or held an "@".
  // The name parts the scrubbers take out of the text as written go too (`asWritten`): a part kept
  // only beside another ("mark li") still goes when a written out address took the other with it
  // ("mark li at brook dot vc"). Where nothing was taken out first, the person's scrubber reads the
  // text as written already, so it reads it once.
  const asWritten = new Set<string>();
  let scrubbed = scrub(bare, bare === text ? asWritten : undefined);
  const hay = `${foldText(bare)}\n${bare.normalize("NFC").toLowerCase()}`;
  const others = (names.scrubbers ?? []).filter((other) => other.scrub !== scrub);
  for (const other of others) {
    if (text.includes("@") || other.parts.some((part) => hay.includes(part))) scrubbed = other.scrub(scrubbed);
  }
  const written = `${foldText(text)}\n${text.normalize("NFC").toLowerCase()}`;
  if (bare !== text) scrub(text, asWritten);
  for (const other of others) if (text.includes("@") || other.parts.some((part) => written.includes(part))) other.scrub(text, asWritten);
  const facts = scrubbed.replace(PHONE, "[phone]").replace(FIGURE, "[figure]");
  // Everyday names ("Max", "Will") are out wherever written with a capital; in lower case they are the
  // word. One that is a plain word only in another language ("Uma", "Mai") is out in any case, so the
  // check may read it in lower case as the word ("termine com uma pergunta").
  const everyday = [...named.mid].filter((f) => everydayName(f));
  const hidden: NameSet = {
    ...emptyNameSet(),
    any: new Set([...names.takeOut, ...own, ...writtenNames(named), ...otherEveryday(named), ...[...asWritten].map(foldWord)]),
    cap: new Set([...names.takeOutCap, ...everyday]),
  };
  return markNamed(markNamed(facts, hidden), named);
}
