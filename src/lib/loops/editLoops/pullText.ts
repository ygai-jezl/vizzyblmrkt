import { foldWord, isPlainWord } from "@/lib/raise/said/introNames";
import { articleNames, said, withoutOwn, type ArticleNames } from "./articleText";

/**
 * How a pull request's words are read for names (Work task 54), before ./articleText.ts takes them
 * out. Titles and labels aren't sentences: a title opens with a verb and may have a capital on every
 * word, and a label is a word or two in any case. Read as sentences, "Fix sign in" would hide what
 * was done as if Fix were someone, while a customer in a lower case label would go through. So:
 *
 * - the words pull requests are full of (PLAIN) are read once in lower case, which is all it takes
 *   for one that only ever starts a title to be a plain word, and one that does start a title isn't
 *   read as part of a name after it ("Fix Stripe exports"). One a sentence writes as a name still is
 *   one ("exports for Bulk Foods");
 * - each word of a title in title case is read on its own, as a capital there says nothing;
 * - a label's word stays when it is a plain word, or a title or a sentence writes it in lower case.
 *   Otherwise it may name someone, so it goes in any case, wherever it is, and no learning may hold
 *   it. So does a name made of plain words that a sentence writes as one ("exports for First Round");
 * - a path, a handle or a key ("clinics/okafor-dental/export.ts") writes everything in lower case, a
 *   customer too, so it proves no word plain.
 *
 * A net, as the rest is: a name a title only ever writes in lower case still goes through, and in a
 * script without capitals one that a title writes. Pure.
 */

/** Words that open or make up titles and labels and name nobody. Not ones that are names too, such as mark, grant or page. */
const PLAIN = [
  // What a change does.
  "fix fixes fixed adds added allow allows allowed enable enables disable disables support supports improve improves improved change changes changed",
  "prevent prevents handle handles ensure ensures stop stops shows hide hides correct corrects restore restores revert reverts refactor refactors",
  "rename renames rework redesign polish tidy clean cleans cleanup simplify simplifies reduce reduces increase increases upgrade upgrades bump bumps",
  "migrate migrates validate validates check checks load loads sync syncs export exports import imports download downloads upload uploads copy copies",
  "paste duplicate duplicates edit edits delete deletes create creates archive archives filter filters sort sorts search searches merge merges",
  "select selects invite invites assign assigns schedule schedules notify notifies remind reminds alert alerts warn warns track tracks log logs",
  "resolve resolves detect detects block blocks unblock expose exposes extend extends generate generates render renders display displays preview print",
  "prints toggle toggles switch switches view views keeps makes gives tells says sends opens closes moves works uses used helps run runs starts",
  "retry retries undo redo drag save saves autosave localise localize translate translates refund refunds rate limits",
  // How it does it.
  "bulk better faster quicker bigger smaller clearer easier safer smarter smoother tidier empty missing broken wrong optional required automatic",
  "automatically instant custom default multiple single full whole extra shared dark",
  // What it is done to.
  "admin admins account accounts app apps backend frontend server database api web mobile desktop browser phones tablets screen screens button buttons",
  "menu menus form forms table tables chart charts list lists report reports dashboard dashboards settings profile profiles role roles permission",
  "permissions teams people nobody someone somebody visitors members guest guests files folders pages image images photo photos video videos icon icons",
  "logo logos colour colours color colors font fonts theme themes mode layout header footer sidebar navigation toolbar keyboard shortcut shortcuts date",
  "dates time times calendar currency currencies prices pricing billing invoice invoices payment payments checkout order orders basket shipping login",
  "logout signup waitlist password passwords session sessions auth security privacy audit performance perf accessibility speed error errors crash crashes",
  "notification notifications data onboarding webhook webhooks",
  // What a label says.
  "bug bugs issue issues regression hotfix patch feature features enhancement enhancements improvement improvements internal external public private",
  "alpha beta experimental experiment breaking release releases released deploy deployment infrastructure infra devops pipeline tests testing docs",
  "documentation chore maintenance dependency dependencies design components seo translations analytics content marketing sales integration integrations",
  "plugin workflow automation urgent priority high medium low critical minor blocked ready hold progress wip pending stale triage help needs review",
  "approved waiting changelog visible request requests requested feedback ticket task tasks spike epic flags debt technical large area type status size",
  "scope component module package platform squad growth core ui ux ci cd qa ios android",
]
  .join(" ")
  .split(" ");
const PLAIN_WORDS = new Set(PLAIN);

/** The plain words as one sentence, so each is seen in lower case. No colon: what follows one starts a sentence. */
const PLAIN_SAID = `Here are plain words such as ${PLAIN.join(", ")}.`;

const WORD = /\p{L}[\p{L}\p{M}]*(?:['’]\p{L}[\p{L}\p{M}]*)*/gu;
export const wordsIn = (text: string): string[] => text.match(WORD) ?? [];
/** A word as it is compared, without a possessive's ending, as the text is read when names are taken out ("Priya's" as "priya"). */
export const folded = (w: string): string => foldWord(w.replace(/['’]s$/iu, ""));
/** Written in a script without capitals, where case says nothing of names. */
const caseless = (w: string) => w.toLowerCase() === w.toUpperCase();
/** A short word all in capitals is an acronym ("UI", "SEO"): it says nothing of names, as in ./articleText.ts. */
const isAcronym = (w: string) => w.length <= 4 && w === w.toUpperCase() && !caseless(w);

/** Two words joined with no space, as in a path, a handle or a key. */
const JOINT = /[\p{L}\p{N}][/_@.:#+][\p{L}\p{N}]/u;
/** The text without its joined tokens, each one's closing punctuation kept: all of them, or those with no capital, which could only say that a name is a plain word. */
export const withoutJoined = (text: string, which: "all" | "lower"): string =>
  text.replace(/\S+/gu, (t) => (JOINT.test(t) && (which === "all" || t === t.toLowerCase()) ? (/[.!?:;]*$/u.exec(t)?.[0] ?? "") : t));

/** Whether a word starts with a capital. One in a script without capitals doesn't. */
export const hasCapital = (w: string): boolean => w.charAt(0) !== w.charAt(0).toLowerCase();

/** Whether a title has a capital on each of its longer words, so none of them says it is a name. */
function inTitleCase(title: string): boolean {
  const long = wordsIn(title).filter((w) => w.length >= 4);
  return long.length >= 2 && long.every(hasCapital);
}

/** A title as a sentence. One that opens with a plain word is read on from it, so the word isn't part of a name after it ("Fix Stripe exports"). */
function asSentence(title: string): string {
  const t = title.trim();
  const first = wordsIn(t)[0] ?? "";
  return first && t.startsWith(first) && hasCapital(first) && PLAIN_WORDS.has(folded(first)) ? `The title is to ${first.toLowerCase()}${t.slice(first.length)}` : said("title", t);
}

/** What a set of pull requests says: their titles and labels as written, and everything else said of them as sentences. */
export interface PullWords {
  titles: string[];
  labels: string[];
  texts: string[];
}

/**
 * The names these pull requests hold; `terms`, the brand's own, stay. A label of several plain words
 * stays whole too, so a learning can quote it as it is written ("Mobile App").
 */
export function pullNames(pulls: readonly PullWords[], terms: readonly string[]): ArticleNames {
  const ours = terms.filter((t) => t.trim()).sort((a, b) => b.length - a.length);
  const titles = pulls.flatMap((p) => p.titles);
  const texts = pulls.flatMap((p) => p.texts);
  const labels = pulls.flatMap((p) => p.labels);
  // Each word as a sentence of its own, where a capital proves nothing.
  const alone = (title: string) => wordsIn(withoutOwn(title, ours)).join(". ");
  const names = articleNames([PLAIN_SAID, ...[...texts, ...titles.map((t) => (inTitleCase(t) ? said("title", alone(t)) : asSentence(t)))].map((t) => withoutJoined(t, "lower"))].filter(Boolean), terms, []);
  const written = [...titles, ...texts].map((t) => withoutJoined(t, "all").normalize("NFC"));
  const lower = new Set(written.flatMap(wordsIn).filter((w) => w === w.toLowerCase()).map(folded));
  // A script without capitals is often one without spaces, so a word is looked for inside what is written.
  const isPlain = (w: string) => PLAIN_WORDS.has(folded(w)) || isPlainWord(folded(w)) || lower.has(folded(w)) || (caseless(w) && written.some((t) => t.includes(w.normalize("NFC"))));
  /** The names of plain words that the titles and sentences write ("first round"). */
  const phrases = [...names.named.cap].filter((c) => c.includes(" "));
  const namesOn = (label: string) => {
    const words = wordsIn(withoutOwn(label, ours));
    const whole = ` ${words.map(folded).join(" ")} `;
    return [...words.filter((w) => !isAcronym(w) && (names.named.cap.has(folded(w)) || !isPlain(w))).map(folded), ...phrases.filter((p) => whole.includes(` ${p} `))];
  };
  const plain = labels.map((l) => l.trim()).filter((l) => wordsIn(l).length > 1 && !namesOn(l).length);
  return { ...names, named: { ...names.named, any: new Set(labels.flatMap(namesOn)) }, own: [...new Set([...names.own, ...plain])].sort((a, b) => b.length - a.length) };
}
