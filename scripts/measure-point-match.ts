/**
 * measure-point-match.ts: how close in meaning (cosine, brand search's model gemini-embedding-001)
 * competitors' points come to each other, and to the parts of an article, for what they cover
 * (src/lib/competitors/points.ts). It embeds exactly as the code does, through the same helper
 * (embedPointsAndParts): a point as a question (POINT_TASK, RETRIEVAL_QUERY, no title) and a part
 * of an article as a document titled PART_TITLE (PART_TASK, RETRIEVAL_DOCUMENT). It measures:
 *   - SAME_POINT: the same point in other words (grouped as one) against different points on the
 *     same subject (kept apart);
 *   - COVERED: a point against a part of an article that makes it (covered) and against a part on
 *     the same subject that doesn't (missing).
 * Made-up texts from four kinds of business: a physio clinic, a bakery, a software tool and an
 * accountant. Prints each group's range, how today's cut-offs sort each pair, and a cut-off halfway
 * between the highest pair that must stay apart and the lowest that must match. The cut-offs are
 * set above the highest pair that must stay apart, so a point is never wrongly merged or marked
 * covered. Re-run it before changing SAME_POINT or COVERED, and once dev has reader v4 points from
 * real articles.
 *
 * Read only: it sends the made-up texts below to the embedding model and writes nothing.
 *
 *   GOOGLE_CLOUD_PROJECT=<your-project> npx tsx scripts/measure-point-match.ts
 *
 * Auth = Application Default Credentials (`gcloud auth application-default login`).
 */

import { closeness, COVERED, embedPointsAndParts, SAME_POINT } from "@/lib/competitors/points";

/** [a point, the same point in other words] */
const SAME: Array<[string, string]> = [
  ["Clicking without pain is usually harmless", "A knee that clicks but doesn't hurt is mostly nothing to worry about"],
  ["Strengthen the quads and glutes before going deeper", "Build up the thigh and hip muscles first"],
  ["Warm up before deep squats", "Do a short warm up before you squat low"],
  ["Chill the icing before you wrap the cake", "Let the frosting firm up in the fridge before wrapping"],
  ["Thaw a frozen cake in the fridge overnight", "Defrost it slowly in the fridge, not on the counter"],
  ["Whipped cream does not freeze well", "Cream toppings go watery after freezing"],
  ["Send the weekly report on the same day each week", "Keep the report to a fixed weekday so people expect it"],
  ["Track share of voice against named competitors", "Measure how often you are mentioned next to rivals"],
  ["Keep every receipt for expenses you claim", "Hold on to the proof for each expense you put through"],
  ["Register for VAT once you pass the threshold", "Sign up for VAT as soon as your turnover goes over the limit"],
  ["Set money aside for tax each month", "Put part of every month's income away for the tax bill"],
];

/** [a point, a different point on the same subject] */
const DIFFERENT: Array<[string, string]> = [
  ["Clicking without pain is usually harmless", "A click with swelling needs a physio to look at it"],
  ["Strengthen the quads and glutes before going deeper", "Warm up before deep squats"],
  ["Rest is not always the answer for knee pain", "Ice helps with swelling after exercise"],
  ["Chill the icing before you wrap the cake", "Thaw a frozen cake in the fridge overnight"],
  ["Whipped cream does not freeze well", "Buttercream freezes well for a few weeks"],
  ["Send the weekly report on the same day each week", "Show the trend, not just this week's numbers"],
  ["Track share of voice against named competitors", "Check which pages AI answers cite"],
  ["Keep every receipt for expenses you claim", "Claim the costs of working from home"],
  ["Register for VAT once you pass the threshold", "You can register for VAT early if it helps your customers"],
  ["Set money aside for tax each month", "Pay tax in two instalments a year"],
];

const KNEE_PARTS = {
  strength:
    "Build strength first\nBefore you squat deeper, work on the muscles that hold the knee steady. Bridges, step ups and slow lunges load the front of the thigh and the hips without forcing the joint.",
  swelling:
    "When to get it checked\nA click on its own is rarely a problem. If the knee also swells, locks or gives way, book an assessment so a physio can see what is going on inside it.",
};
const CAKE_PARTS = {
  wrap: "How to wrap it\nChill the cake until the icing is firm to the touch, then wrap it twice in cling film and once in foil so no air gets in.",
  icings: "Which icings freeze\nButtercream and ganache freeze well. Cream cheese icing can split a little, and fresh fruit goes soft once it thaws.",
};
const REPORT_PARTS = {
  rhythm: "Pick a day and keep it\nClients read a report they can expect. We send ours every Monday morning, so the numbers land before the week's first meeting.",
  sources: "Where AI answers look\nAnswers lean on review sites, forums and comparison pages, so those are the pages worth checking for your name.",
};
const TAX_PARTS = {
  receipts: "Keep the paperwork\nFor every cost you claim, keep the receipt or invoice, digital copies are fine, for as long as the tax office may ask to see them.",
  vat: "When VAT starts\nOnce your turnover over the last twelve months goes past the limit, you have a month to register, and you charge VAT from then on.",
};

/** [a point, a part of an article that makes it] */
const COVERED_PAIRS: Array<[string, string]> = [
  ["Strengthen the quads and glutes before going deeper", KNEE_PARTS.strength],
  ["A click with swelling needs a physio to look at it", KNEE_PARTS.swelling],
  ["Chill the icing before you wrap the cake", CAKE_PARTS.wrap],
  ["Whipped cream does not freeze well", CAKE_PARTS.icings],
  ["Send the weekly report on the same day each week", REPORT_PARTS.rhythm],
  ["Check which pages AI answers cite", REPORT_PARTS.sources],
  ["Keep every receipt for expenses you claim", TAX_PARTS.receipts],
  ["Register for VAT once you pass the threshold", TAX_PARTS.vat],
];

/** [a point, a part on the same subject that doesn't make it] */
const MISSING_PAIRS: Array<[string, string]> = [
  ["Warm up before deep squats", KNEE_PARTS.strength],
  ["Rest is not always the answer for knee pain", KNEE_PARTS.swelling],
  ["Thaw a frozen cake in the fridge overnight", CAKE_PARTS.wrap],
  ["Decorate after thawing, not before freezing", CAKE_PARTS.icings],
  ["Show the trend, not just this week's numbers", REPORT_PARTS.rhythm],
  ["Track share of voice against named competitors", REPORT_PARTS.sources],
  ["Claim the costs of working from home", TAX_PARTS.receipts],
  ["Set money aside for tax each month", TAX_PARTS.vat],
];

const NO_ANSWER = "The embedding model gave no answer: check GOOGLE_CLOUD_PROJECT and your credentials.";
const round = (x: number) => Math.round(x * 1000) / 1000;

/** Two points each: both embedded as points, as grouping embeds them. */
async function pointSims(pairs: Array<[string, string]>): Promise<number[]> {
  const { points: v } = await embedPointsAndParts("us", pairs.flat());
  if (v.some((x) => !x)) throw new Error(NO_ANSWER);
  return pairs.map((_, i) => round(closeness(v[2 * i]!, v[2 * i + 1]!)));
}

/** A point and a part each: embedded as the covered check embeds them. */
async function partSims(pairs: Array<[string, string]>): Promise<number[]> {
  const v = await embedPointsAndParts("us", pairs.map(([point]) => point), pairs.map(([, part]) => part));
  if ([...v.points, ...v.parts].some((x) => !x)) throw new Error(NO_ANSWER);
  return pairs.map((_, i) => round(closeness(v.points[i]!, v.parts[i]!)));
}

const short = (s: string) => s.split("\n")[0]!.slice(0, 60);

function report(name: string, cut: number, yes: Array<[string, string]>, ys: number[], no: Array<[string, string]>, ns: number[]): void {
  console.log(`\n${name} (today ${cut})`);
  console.log(`  must match: ${Math.min(...ys)} to ${Math.max(...ys)}`);
  yes.forEach((p, i) => console.log(`    ${ys[i]!.toFixed(3)} ${ys[i]! >= cut ? "match" : "MISS "} ${short(p[0])} | ${short(p[1])}`));
  console.log(`  must stay apart: ${Math.min(...ns)} to ${Math.max(...ns)}`);
  no.forEach((p, i) => console.log(`    ${ns[i]!.toFixed(3)} ${ns[i]! >= cut ? "WRONG" : "apart"} ${short(p[0])} | ${short(p[1])}`));
  const low = Math.min(...ys);
  const high = Math.max(...ns);
  console.log(
    low > high
      ? `  a cut-off between ${high} and ${low} sorts every pair; halfway: ${Math.round(((low + high) / 2) * 1000) / 1000}`
      : `  no cut-off sorts every pair (the lowest match ${low} is under the highest apart ${high}): favour keeping apart, so a point is never wrongly merged or marked covered`,
  );
}

async function main() {
  const [same, different, covered, missing] = await Promise.all([pointSims(SAME), pointSims(DIFFERENT), partSims(COVERED_PAIRS), partSims(MISSING_PAIRS)]);
  report("SAME_POINT: the same point reworded against a different point", SAME_POINT, SAME, same, DIFFERENT, different);
  report("COVERED: a point against a part that makes it, and one that doesn't", COVERED, COVERED_PAIRS, covered, MISSING_PAIRS, missing);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
