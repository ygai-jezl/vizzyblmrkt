/**
 * measure-title-match.ts: how close in meaning (cosine, brand search's model gemini-embedding-001)
 * a publisher's post title comes to the brand map subject it is about, and to a subject it isn't
 * about, for Publishers' matching (src/lib/publishers/match.ts). It embeds exactly as the code
 * does, through the same helper (embedTitlesAndSubjects): a title as a question (TITLE_TASK,
 * RETRIEVAL_QUERY, no title of its own) and a subject as a document titled with its name, its text
 * its name and first questions (SUBJECT_TASK, RETRIEVAL_DOCUMENT), the brand map family's form. It
 * measures TITLE_MATCH: a title against a subject it is about (must match) and against a subject of
 * the same business it isn't about (must stay apart).
 *
 * Made-up titles and subjects from four kinds of business: a physio clinic, a bakery, a software
 * tool and an accountant. Prints each group's range, how today's cut-off sorts each pair, and a
 * cut-off halfway between the highest pair that must stay apart and the lowest that must match.
 * Set the cut-off above the highest pair that must stay apart, so a post is never counted on a
 * subject it isn't about. Run it before relying on the counts, and again once dev has real
 * publisher titles.
 *
 * Read only: it sends the made-up texts below to the embedding model and writes nothing.
 *
 *   GOOGLE_CLOUD_PROJECT=<your-project> npx tsx scripts/measure-title-match.ts
 *
 * Auth = Application Default Credentials (`gcloud auth application-default login`).
 */

import { closeness } from "@/lib/competitors/points";
import { embedTitlesAndSubjects, TITLE_MATCH, type MapSubject } from "@/lib/publishers/match";

const S = (name: string, ...questions: string[]): MapSubject => ({ id: name, name, questions });

const PHYSIO = {
  knees: S("Knee pain", "Why does my knee click when I squat?", "Is running bad for my knees?", "When should I see a physio about knee pain?"),
  back: S("Lower back pain", "Should I rest a sore back?", "Which stretches help lower back pain?"),
  running: S("Running injuries", "How do I come back after a running injury?", "What causes shin splints?"),
};
const BAKERY = {
  freezing: S("Freezing cakes", "Can I freeze a decorated cake?", "How do I thaw a frozen cake?"),
  sourdough: S("Sourdough", "How do I feed a sourdough starter?", "Why is my sourdough dense?"),
  weddings: S("Wedding cakes", "How far ahead should I order a wedding cake?", "How many tiers do I need?"),
};
const SOFTWARE = {
  reports: S("Client reports", "How often should I send a client report?", "What goes in a weekly report?"),
  ai: S("AI search visibility", "How do I get cited by AI answers?", "Which pages do AI answers cite?"),
  pricing: S("Pricing plans", "Which plan suits a small agency?", "Can I change plans later?"),
};
const TAX = {
  vat: S("VAT", "When do I register for VAT?", "Can I reclaim VAT on expenses?"),
  expenses: S("Business expenses", "Which expenses can I claim?", "How long do I keep receipts?"),
  selfAssessment: S("Self assessment", "When is the tax return due?", "How do payments on account work?"),
};

/** [a post title, the subject it is about] */
const ABOUT: Array<[string, MapSubject]> = [
  ["Running after 50: what the research says about your knees", PHYSIO.knees],
  ["Five exercises that ease a stiff lower back", PHYSIO.back],
  ["Shin splints: why they happen and how to get back to running", PHYSIO.running],
  ["How to freeze a birthday cake so it tastes fresh", BAKERY.freezing],
  ["Why your sourdough loaf comes out flat", BAKERY.sourdough],
  ["Wedding cake trends couples are choosing this year", BAKERY.weddings],
  ["What clients actually read in a monthly report", SOFTWARE.reports],
  ["How brands get cited in AI chat answers", SOFTWARE.ai],
  ["Per seat or flat fee? How agencies price their tools", SOFTWARE.pricing],
  ["The VAT threshold is changing: what small firms need to know", TAX.vat],
  ["Working from home: the costs you can claim", TAX.expenses],
  ["Missed the January tax deadline? Here is what happens", TAX.selfAssessment],
];

/** [a post title, a subject of the same business it isn't about] */
const NOT_ABOUT: Array<[string, MapSubject]> = [
  ["Running after 50: what the research says about your knees", PHYSIO.back],
  ["Five exercises that ease a stiff lower back", PHYSIO.running],
  ["How to freeze a birthday cake so it tastes fresh", BAKERY.sourdough],
  ["Why your sourdough loaf comes out flat", BAKERY.weddings],
  ["What clients actually read in a monthly report", SOFTWARE.pricing],
  ["How brands get cited in AI chat answers", SOFTWARE.reports],
  ["The VAT threshold is changing: what small firms need to know", TAX.selfAssessment],
  ["Working from home: the costs you can claim", TAX.vat],
  // A title on none of the brand's subjects at all.
  ["The best hiking trails for autumn", PHYSIO.knees],
  ["Ten easy dinners for busy weeknights", BAKERY.weddings],
];

const NO_ANSWER = "The embedding model gave no answer: check GOOGLE_CLOUD_PROJECT and your credentials.";
const round = (x: number) => Math.round(x * 1000) / 1000;

/** A title and a subject each: embedded as the matching embeds them. */
async function sims(pairs: Array<[string, MapSubject]>): Promise<number[]> {
  const v = await embedTitlesAndSubjects("us", pairs.map(([title]) => title), pairs.map(([, subject]) => subject));
  if ([...v.titles, ...v.subjects].some((x) => !x)) throw new Error(NO_ANSWER);
  return pairs.map((_, i) => round(closeness(v.titles[i]!, v.subjects[i]!)));
}

const short = (s: string) => s.slice(0, 60);

async function main() {
  const [yes, no] = await Promise.all([sims(ABOUT), sims(NOT_ABOUT)]);
  console.log(`\nTITLE_MATCH: a post title against a subject it is about, and one it isn't (today ${TITLE_MATCH}, measured 3 Dec 2026)`);
  console.log(`  must match: ${Math.min(...yes)} to ${Math.max(...yes)}`);
  ABOUT.forEach(([title, subject], i) => console.log(`    ${yes[i]!.toFixed(3)} ${yes[i]! >= TITLE_MATCH ? "match" : "MISS "} ${short(title)} | ${subject.name}`));
  console.log(`  must stay apart: ${Math.min(...no)} to ${Math.max(...no)}`);
  NOT_ABOUT.forEach(([title, subject], i) => console.log(`    ${no[i]!.toFixed(3)} ${no[i]! >= TITLE_MATCH ? "WRONG" : "apart"} ${short(title)} | ${subject.name}`));
  const low = Math.min(...yes);
  const high = Math.max(...no);
  console.log(
    low > high
      ? `  a cut-off between ${high} and ${low} sorts every pair; halfway: ${Math.round(((low + high) / 2) * 1000) / 1000}`
      : `  no cut-off sorts every pair (the lowest match ${low} is under the highest apart ${high}): favour keeping apart, so a post is never counted on a subject it isn't about`,
  );
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
