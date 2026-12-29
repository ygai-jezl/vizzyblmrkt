/**
 * The lengths of time an intro may take from the brand's skills (BRAND_SKILLS_WRITERS_ENABLED): the
 * ones it offers or asks for. "Could I send you 6 weeks of updates?" is the founder's to say when
 * their skill says to offer it. "We have 18 months of runway" is a claim about the business, which
 * needs the deck like any other figure, whatever the skill says. Pure.
 */

const WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const COUNT = `\\d{1,3}(?:\\.\\d+)?|(?:${TENS.join("|")})(?:[\\s-](?:${WORDS.slice(0, 9).join("|")}))?|${WORDS.join("|")}|an?`;
/** One length or two: "6 weeks", "a 6-week trial", "twenty-minute", "4 to 6 weeks", "between 4 and 6 weeks", "2 working days", "48 hrs". */
const LENGTH = new RegExp(`(?<![\\p{L}\\p{N}.,£$€₹])(?:(${COUNT})\\s*(?:to|or|and|[-\u2013\u2014](?=\\s*\\d))\\s*)?(${COUNT})[\\s-]*(?:(?:working|business|full|whole)[\\s-]+)?(sec(?:ond)?|min(?:ute)?|h(?:ou)?r|day|week|month|year)s?(?![\\p{L}\\p{N}])`, "giu");
const UNITS: Record<string, string> = { sec: "second", min: "minute", hr: "hour" };

function countOf(said: string): number {
  const [first = "", second = ""] = said.toLowerCase().split(/[\s-]/);
  if (/^an?$/.test(first)) return 1;
  const tens = TENS.indexOf(first);
  return tens >= 0 ? (tens + 2) * 10 + WORDS.indexOf(second) + 1 : WORDS.indexOf(first) + 1 || Number(first);
}
const lengthsOf = (count: string | undefined, other: string | undefined, unit: string): string[] =>
  [count, other].flatMap((n) => (n ? [`${countOf(n)} ${UNITS[unit.toLowerCase()] ?? unit.toLowerCase()}`] : []));

/** What comes right before a length the skill says not to write: "Never say we save 10 hours". "Never ask for more than 20 minutes" says to ask for 20. */
const RULED_OUT = /\b(?:never|not|avoid|dont|\w+n['\u2019]t)\b(?:(?!\b(?:but|instead)\b)[^,;])*$/i;
const AT_MOST = /\b(?:more than|longer than|over|past|beyond)\s+(?:an?\s+)?$/i;

/** How far back a "never" is looked for, in characters. A bound, so a skill with no full stops stays quick to read. */
const BEFORE = 200;

/** The lengths the skills say, but for the ones they rule out. */
function lengthsIn(skills: string): Set<string> {
  const said = new Set<string>();
  for (const sentence of sentencesOf(skills)) {
    for (const m of sentence.matchAll(LENGTH)) {
      const before = sentence.slice(Math.max(0, m.index - BEFORE), m.index);
      if (!RULED_OUT.test(before) || AT_MOST.test(before)) lengthsOf(m[1], m[2], m[3]!).forEach((l) => said.add(l));
    }
  }
  return said;
}

const sentencesOf = (text: string) => text.split(/(?<=[.!?])(?=\s)|\n/);

/** How a founder offers something or asks for it. "We can" and "we'll" also start a claim, so what they do has to be an offer too. */
const OFFERS = new RegExp(
  [
    "\\b(?:can|could|may|shall|should|would|will|might)\\s+(?:i|you|we)\\b",
    "\\bi(?:['\u2019](?:ll|d)|\\s+(?:can|could|will|would|may|might))\\b",
    "\\bwe(?:['\u2019](?:ll|d)|\\s+(?:can|could|will|would))\\s+(?:(?:always|also|\\w+ly)\\s+)?(?:send|share|show|offer|give|keep|write|email|talk|speak|meet|reply|walk|run)\\b",
    "\\byou(?:['\u2019]d|\\s+(?:would|could))\\s+(?:get|have|see|hear|receive)\\b",
    "\\b(?:if|do)\\s+you\\s+(?:have|can|could|want|would)\\b",
    "\\b(?:are|if)\\s+you(?:['\u2019]re|\\s+are)?\\s+(?:free|open|around|up\\s+for)\\b",
    "\\b(?:happy|glad|love|like|keen)\\s+to\\b",
    "\\b(?:would|might)\\s+\\d",
    "\\bgood\\s+time\\b",
    "\\blet\\s+me\\b",
    "\\basking\\s+(?:you\\s+)?for\\b",
  ].join("|"),
  "i",
);

/**
 * A draft without the lengths of time its skills give it to offer or ask for, for the check on its
 * figures. The subject may name one the body offers. Words take the place of each, never a space: "in
 * 6 weeks 2000 clinics joined" would otherwise read as the year 2000.
 */
export function withoutOfferedTimes(d: { subject: string; body: string }, skills: string): string {
  const theirs = lengthsIn(skills);
  const offered = new Set<string>();
  const take = (sentence: string, may: ReadonlySet<string>) =>
    sentence.replace(LENGTH, (whole: string, count: string | undefined, other: string, unit: string) => {
      const lengths = lengthsOf(count, other, unit);
      if (!lengths.every((l) => may.has(l))) return whole;
      lengths.forEach((l) => offered.add(l));
      return "some time";
    });
  const body = sentencesOf(d.body).map((s) => (OFFERS.test(s) ? take(s, theirs) : s)).join("\n");
  return `${take(d.subject, new Set(offered))}\n${body}`;
}
