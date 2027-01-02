import { nameKey } from "@/lib/audience/fieldMatch";
import { BRIEF_ROUNDS, type BriefRound } from "@/lib/types/raiseBrief";
import { ROUND_LABEL } from "./labels";
import { allRead, cellOf, JOINS, lexiconOf, phrasesIn, saying, wordsIn, type Hit, type Item, type Said, type Verdict } from "./phrases";

/**
 * The rounds an investor's list says a firm invests in (RAISE_BRIEF_ENABLED), as the four a founder
 * picks from: by their names ("Pre-seed, Seed", "Seed to Series B", "Series A+") and by the other
 * words lists use ("Idea or Patent", "Early Revenue"). The same words say whether a firm backs an
 * idea with nothing to sell yet, or wants sales first. Code only, no AI. Pure.
 */

/**
 * What a phrase says: the rounds, and whether it is about ideas, or about having something made or sales first.
 * - `named`: the round's own name. It is what is shown for it, and two of them on one firm say the
 *   list is of investors (roles.ts, provesInvestor).
 * - `leaves`: a firm that leaves it out doesn't back that round.
 * - `alone`: only with nothing beside it but "and" or "to", so "Early and growth stage" says early and
 *   "seed stage startups" says only seed. A letter can have another round beside it: "Series A-C".
 */
interface Rounds {
  rounds: readonly BriefRound[];
  named?: true;
  leaves?: true;
  alone?: "word" | "letter";
  about?: "idea" | "made" | "sales";
}
type Means = Rounds | { any: "full" | "weak" } | { nothing: true };

const NAMED = { named: true, leaves: true } as const;
const series = (letters: string) => [...letters].flatMap((l) => [`series ${l}`, `series${l}`, `round ${l}`, `${l} round`]);

const LEXICON = lexiconOf<Means>([
  [{ rounds: ["pre_seed"], ...NAMED }, ["pre seed", "preseed", "pre seed stage", "pre seed round"]],
  [{ rounds: ["seed"], ...NAMED }, ["seed", "seed stage", "seed round", "series seed", "late seed", "seed extension", "seed ii", "seed 2"]],
  [{ rounds: ["series_a"], ...NAMED }, series("a")],
  [{ rounds: ["later"], ...NAMED }, series("bcdefgh")],
  [{ rounds: ["pre_seed"] }, ["friends and family", "friends family", "f and f", "fff", "first cheque", "first check", "accelerator", "incubator", "incubation"]],
  [{ rounds: ["pre_seed", "seed"] }, ["angel", "angel round", "angel stage", "angel investment"]],
  [
    { rounds: ["pre_seed"], about: "idea" },
    [
      "idea", "idea stage", "ideation", "idea or patent", "patent", "concept", "concept stage", "proof of concept", "prototype", "mvp", "pre product", "pre launch", "pre revenue", "inception", "day zero", "day one", "formation",
      "company creation", "company building", "venture building",
    ],
  ],
  // It wants something made, so an idea is too early for it.
  [{ rounds: ["pre_seed", "seed"], about: "made" }, ["idea", "idea stage", "the idea stage", "prototype", "mvp", "product", "launch"].flatMap((w) => ["post", "beyond", "past", "after"].map((x) => `${x} ${w}`))],
  [{ rounds: ["seed"], about: "sales" }, ["early revenue", "first revenue", "first customers", "first sales"]],
  [{ rounds: ["seed", "series_a"], about: "sales" }, ["revenue", "post revenue", "revenue generating", "generating revenue", "paying customers", "traction", "early traction", "some traction", "sales"]],
  [{ rounds: ["seed", "series_a"] }, ["pre series a", "pre a", "prea", "post seed"]],
  [{ rounds: ["pre_seed", "seed", "series_a"] }, ["early stage", "early stage venture"]],
  [{ rounds: ["series_a", "later"], about: "sales" }, ["scaling", "scale up", "scale ups", "scaleup", "scale"]],
  [{ rounds: ["series_a", "later"] }, ["pre series b", "mid stage", "middle stage"]],
  [{ rounds: ["later"], about: "sales" }, ["profitable", "profitability"]],
  [{ rounds: ["later"], leaves: true }, ["later", "later stage", "later stage venture", "late stage", "late stage venture", "growth", "growth stage", "growth stage venture"]],
  [{ rounds: ["later"] }, ["post series a", "growth equity", "growth capital", "expansion", "pre ipo", "ipo", "public", "buyout", "private equity", "mezzanine", "secondaries", "mature"]],
  [{ rounds: ["pre_seed", "seed"], alone: "word" }, ["startup", "start up", "start ups"]],
  [{ rounds: ["pre_seed", "seed", "series_a"], alone: "word" }, ["early"]],
  [{ rounds: ["series_a", "later"], alone: "word" }, ["mid", "middle"]],
  [{ rounds: ["later"], leaves: true, alone: "word" }, ["late"]],
  [{ rounds: ["series_a"], ...NAMED, alone: "letter" }, ["a"]],
  [{ rounds: ["later"], ...NAMED, alone: "letter" }, ["b", "c", "d", "e", "f"]],
  // Words that say no round: a tax scheme, or that they take a business with no sales, which isn't to say that they back ideas.
  [{ nothing: true }, ["seis", "eis", "vc", "vct", "bridge", "bridge round", "no revenue", "no revenue required", "no revenue needed", "revenue not required", "no traction", "no traction required", "no minimum", "no minimum revenue"]],
  [{ any: "full" }, ["any stage", "any round", "all stages", "all rounds", "every stage", "stage agnostic", "agnostic", "multi stage", "multistage", "various stages", "no preference", "no restrictions"]],
  [{ any: "weak" }, ["any", "all", "every", "various", "multiple", "everything", "open"]],
]);

const PLUS = nameKey("plus");
const keys = (words: string) => new Set(words.split(" ").map(nameKey));
/** Between two rounds: everything from the first to the second. A dash is nothing between them. */
const THROUGH = keys("to through thru until till up upto");
/** After a round: it and everything later. */
const ONWARDS = keys("plus onwards onward later above beyond up upwards");
/** Straight before a round: it and everything later, everything up to it, only what comes earlier, or only what comes later. */
const LEADS = (
  [
    ["from", ["from", "starting at", "starting from", "beginning at", "minimum", "min", "at least"]],
    ["up to", ["up to", "upto", "until", "till", "maximum", "max"]],
    ["before", ["before", "under", "below", "prior to", "earlier than"]],
    ["after", ["after", "above", "beyond", "past", "later than"]],
  ] as const
).flatMap(([lead, phrases]) => phrases.map((p) => ({ lead, words: wordsIn(p) })));
/** Words that say where a range starts or ends, which nobody needs to read twice. */
const RANGE_WORDS = new Set([...THROUGH, ...ONWARDS, ...LEADS.flatMap((l) => l.words)]);

const at = (r: BriefRound) => BRIEF_ROUNDS.indexOf(r);
const between = (from: BriefRound, to: BriefRound): readonly BriefRound[] => BRIEF_ROUNDS.slice(Math.min(at(from), at(to)), Math.max(at(from), at(to)) + 1);

type RoundHit = Hit<Rounds>;

/** The rounds one hit stands for with the words beside it, and whether those say a range. */
function reachOf(words: readonly string[], hits: readonly RoundHit[], i: number): { rounds: readonly BriefRound[]; range: boolean } {
  const h = hits[i]!;
  const [first, last] = [h.means.rounds[0]!, h.means.rounds.at(-1)!];
  const [prev, next] = [hits[i - 1], hits[i + 1]];
  const joined = (a: RoundHit, b: RoundHit) => words.slice(a.to, b.from).every((w) => THROUGH.has(w));
  if (next && joined(h, next)) return { rounds: between(first, next.means.rounds.at(-1)!), range: true };
  // Said with the round it starts at.
  if (prev && joined(prev, h)) return { rounds: h.means.rounds, range: true };
  // "Seed+" is everything from it on, and "Seed + Series A" is two rounds.
  const after = words.slice(h.to).find((w) => !JOINS.has(w) || w === PLUS);
  if (after && ONWARDS.has(after) && !(after === PLUS && next)) return { rounds: between(first, "later"), range: true };
  const before = words.slice(prev?.to ?? 0, h.from);
  const lead = LEADS.find((l) => l.words.length <= before.length && l.words.every((w, j) => before[before.length - l.words.length + j] === w))?.lead;
  if (lead === "from") return { rounds: between(first, "later"), range: true };
  // "To Series A" by itself. After another word nobody can tell what it starts at: "Venture to growth".
  if (lead === "up to" || (before.length === 1 && before[0] === "to")) return { rounds: between("pre_seed", last), range: true };
  if (lead === "before") return { rounds: BRIEF_ROUNDS.slice(0, at(first)), range: true };
  if (lead === "after") return { rounds: BRIEF_ROUNDS.slice(at(last) + 1), range: true };
  return { rounds: h.means.rounds, range: false };
}

/** Whether a letter or an everyday word has nothing beside it that makes it mean something else: the D in R&D is no round. */
function isAlone(item: Item<Means>, h: RoundHit): boolean {
  const joins = (w: string | undefined) => w === undefined || JOINS.has(w) || RANGE_WORDS.has(w) || w === "vc";
  const { from, to, means } = h;
  if (means.alone === "word") return joins(item.words[from - 1]) && joins(item.words[to]);
  return allRead(item, (x) => "rounds" in x.means, RANGE_WORDS);
}

const isRound = (h: Hit<Means>): h is RoundHit => "rounds" in h.means;
const roundsIn = (item: Item<Means>): RoundHit[] => item.hits.filter(isRound).filter((h) => !h.means.alone || isAlone(item, h));
const namesARound = (item: Item<Means>) => roundsIn(item).some((h) => h.means.named && item.how[h.from] === "in");

export interface SaidRounds extends Said<BriefRound> {
  /** Whether it backs a business that is still an idea, where the list says, and which way it says no. */
  idea: Verdict;
  wantsSales: boolean;
  /** The rounds it gives by their own names. */
  named: ReadonlySet<BriefRound>;
}

/** The rounds a value names. */
export function readRounds(value: string): SaidRounds {
  const { items, less } = cellOf(value, (words) => phrasesIn(words, LEXICON));
  const out = saying<BriefRound>((r) => ROUND_LABEL[r]);
  const named = new Set<BriefRound>();
  const about = { idea: false, noIdeas: false, sales: false };
  for (const item of items) {
    const hits = roundsIn(item);
    const known = allRead(item, (h) => !("rounds" in h.means) || hits.some((c) => c.from === h.from), RANGE_WORDS);
    // Rounds by name in a bracket say what the word before it means, "Early stage (Pre-seed, Seed)", and any other words in one say more about the round before it, "Series A (post revenue)".
    const spelt = items.some((x) => x.of === item && namesARound(x)) || (!!item.of && namesARound(item.of));
    let says = false;
    let range = false;
    hits.forEach(({ means, from }, i) => {
      const how = item.how[from];
      const reach = reachOf(item.words, hits, i);
      if (how === "out") {
        if (means.about === "idea") about.noIdeas = true;
        if (means.leaves) for (const r of reach.rounds) out.not.add(r);
      }
      if (how === "unsure") for (const r of reach.rounds) out.doubt.add(r);
      if (how !== "in") return;
      says = true;
      range ||= reach.range;
      if (means.about === "idea") about.idea = true;
      if (means.about === "made") about.noIdeas = true;
      if (means.about === "sales") about.sales = true;
      if (means.named) named.add(means.rounds[0]!);
      if (spelt && !means.named) return;
      // A later round has many names, so the list's own is shown for it.
      for (const r of reach.rounds) out.names(r, item.text, !!means.named && known && !reach.range && r !== "later");
    });
    const any = item.hits.flatMap((h) => ("any" in h.means && item.how[h.from] === "in" ? [h.means.any] : []));
    const nothing = item.hits.some((h) => "nothing" in h.means);
    // "All stages from seed" is a range.
    if (says || !nothing) out.rest(item, { named: says, read: known, any: range ? null : any.includes("full") ? "full" : any.length ? "weak" : null });
  }
  const said = out.said({ less });
  // A word about sales asks for them first only where nothing else says it backs a business before that.
  const wantsSales = !about.noIdeas && about.sales && said.any === null && !said.unread.length && !said.yes.has("pre_seed");
  return { ...said, idea: about.idea ? "fits" : about.noIdeas || wantsSales ? "out" : "unknown", wantsSales, named };
}
