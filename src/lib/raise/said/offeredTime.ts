/**
 * The lengths of time an intro may take from the brand's skills (BRAND_SKILLS_WRITERS_ENABLED): one the
 * skill offers or asks for, in a sentence of the draft that offers it or asks for it too. "Could I
 * send you 6 weeks of updates?" is the founder's to say when their skill says to offer it. "We have 18
 * months of runway" is a claim about the business, which needs the deck like any other figure,
 * whether the skill states it, gives it as an example or says never to mention it.
 *
 * Both sides are read by what an offer looks like, so wording this doesn't know is refused: that
 * costs a plain intro, never a wrong claim. Pure.
 */

const WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const COUNT = `\\d{1,3}(?:\\.\\d+)?|(?:${TENS.join("|")})(?:[\\s-](?:${WORDS.slice(0, 9).join("|")}))?|${WORDS.join("|")}|half(?:\\s+an?)?|an?`;
/** One length or two: "6 weeks", "a 6-week trial", "twenty-minute", "4 to 6 weeks", "between 4 and 6 weeks", "2 working days", "48 hrs", "half an hour". */
const LENGTH = new RegExp(`(?<![\\p{L}\\p{N}.,£$€₹])(?:(${COUNT})\\s*(?:to|or|and|[-\u2013\u2014](?=\\s*\\d))\\s*)?(${COUNT})[\\s-]*(?:(?:working|business|full|whole)[\\s-]+)?(sec|min|h|day|week|month|year)(?:ond|ute|our|r)?s?(?![\\p{L}\\p{N}])`, "giu");
/** Each unit in seconds, or in months, so half an hour is 30 minutes. */
const IN: Record<string, [number, string]> = { sec: [1, "s"], min: [60, "s"], h: [3600, "s"], day: [86_400, "s"], week: [604_800, "s"], month: [1, "m"], year: [12, "m"] };

function countOf(said: string): number {
  const [first = "", second = ""] = said.toLowerCase().split(/[\s-]/);
  if (first === "half") return 0.5;
  if (first === "a" || first === "an") return 1;
  const tens = TENS.indexOf(first);
  return tens >= 0 ? (tens + 2) * 10 + WORDS.indexOf(second) + 1 : WORDS.indexOf(first) + 1 || Number(first);
}
function lengthsOf(count: string | undefined, other: string | undefined, unit: string): string[] {
  const [size, kind] = IN[unit.toLowerCase()]!;
  return [count, other].flatMap((n) => (n ? [`${countOf(n) * size}${kind}`] : []));
}

const sentencesOf = (text: string) => text.split(/(?<=[.!?])(?=\s)|\n/);

/** What an offer or an ask is of, and the words for making one. */
const OFFER = /\b(?:offer\w*|ask\w*|sen[dt]\w*|shar(?:e|es|ing)|repl(?:y|ies|ying)|respon[ds]\w*|answer\w*|get back|invit\w+|propos\w+|suggest\w*|request\w*|book|link\w*|calls?|chats?|meet(?:ings?)?|talk|speak|catch[\s-]?up|demos?|trials?|walk[\s-]?through|sessions?|slots?|updates?|(?:your|their) time|at most|up to|no more than|exceed|go (?:above|over|past|beyond))\b/i;
/** The same words can sit beside what the business does: "each call saves clinics 10 minutes". */
const CLAIM = /\b(?:sav(?:e|es|ed|ing)|cuts?|cutting|reduc\w+|runway|pa(?:y|ys|ying|id)\s*back|faster|sooner|quicker|gr[eo]w\w*|rais(?:e|es|ed|ing))\b/i;
/** Where one part of a skill's sentence ends and the next begins. */
const PART = /[,;]|\s[-\u2013\u2014]\s|\b(?:but|instead|and)\b/i;
/** Not where a new part begins: "End with a small ask, for example 20 minutes". */
const FOR_EXAMPLE = /,?\s*\b(?:for example|for instance|such as|e\.g\.),?/gi;
/** "Never offer 8 weeks", but not "investors who don't know us get 6 weeks of updates". */
const NEVER = /\b(?:never|avoid)\b|^[\s*\u2022\d.)-]*(?:(?:we|you|please)\s+)*(?:do(?:es)?\s+not|dont|don['\u2019]t|doesn['\u2019]t|must\s?n(?:o|['\u2019])t|should\s?n(?:o|['\u2019])t|can\s?not|can['\u2019]t|not)\b/i;
/** "Never ask for more than 20 minutes" asks for 20, and "don't forget to offer 6 weeks" offers them. */
const STILL = /\b(?:forget|hesitate|fail)\b|\b(?:more|longer|less|fewer|shorter)\s+than\s+(?:an?\s+)?$|\b(?:over|under|past|beyond|above|below|exceed)\s+(?:an?\s+)?$/i;
/** How far each side of a length its part of the sentence is looked for, in characters. A bound, so a skill with no full stops stays quick to read. */
const AROUND = 200;

/** The lengths the skills offer or ask for. */
function lengthsOffered(skills: string): Set<string> {
  const offered = new Set<string>();
  for (const sentence of sentencesOf(skills.replace(FOR_EXAMPLE, " "))) {
    for (const m of sentence.matchAll(LENGTH)) {
      const end = m.index + m[0].length;
      const before = sentence.slice(Math.max(0, m.index - AROUND), m.index).split(PART).at(-1)!;
      const part = `${before}${m[0]}${sentence.slice(end, end + AROUND).split(PART)[0]!}`;
      // "Don't ask for a call: offer 6 weeks of updates" rules out the call.
      const near = before.split(":").at(-1)!;
      if (OFFER.test(part) && !CLAIM.test(part) && (!NEVER.test(near) || STILL.test(near))) lengthsOf(m[1], m[2], m[3]!).forEach((l) => offered.add(l));
    }
  }
  return offered;
}

/** How a founder offers something or asks for it in a first intro, beyond the words above: a question, or what they would do. */
const FROM_THEM = new RegExp(
  [
    "\\?[\"'\u201d\u2019)]*\\s*$",
    "\\bi(?:['\u2019](?:ll|d)|\\s+(?:can|could|will|would|may|might))\\b",
    "\\blet(?:['\u2019]s|\\s+me|\\s+us)\\b",
    "\\b(?:happy|glad|love|like|keen)\\s+to\\b",
    "\\bif\\s+you(?:['\u2019]re|\\s+(?:are|have|can|could|want|would))\\b",
    "\\byou(?:['\u2019]d|\\s+(?:would|could))\\s+(?:get|have|see|hear|receive)\\b",
    "\\b(?:is|are|would be)\\s+(?:plenty|enough|all\\s+i)\\b",
  ].join("|"),
  "i",
);

/**
 * A draft without the lengths of time its skills give it to offer or ask for, for the check on its
 * figures. Words take the place of each, never a space: "in 6 weeks 2000 clinics joined" would
 * otherwise read as the year 2000.
 */
export function withoutOfferedTimes(d: { subject: string; body: string }, skills: string): string {
  const theirs = lengthsOffered(skills);
  return sentencesOf(`${d.subject}\n${d.body}`)
    .map((sentence) =>
      !OFFER.test(sentence) && !FROM_THEM.test(sentence)
        ? sentence
        : sentence.replace(LENGTH, (whole: string, count: string | undefined, other: string, unit: string) => (lengthsOf(count, other, unit).every((l) => theirs.has(l)) ? "some time" : whole)),
    )
    .join("\n");
}
