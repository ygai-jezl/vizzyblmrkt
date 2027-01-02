import type { RaiseBriefAnswers } from "@/lib/types/raiseBrief";
import { chequeVerdict, chequeWords } from "./cheques";
import { countryName } from "./countries";
import { ROUND_LABEL, SECTOR_LABEL, withThe } from "./labels";
import type { Check, Checks } from "./match";
import { cutWords, verdictOf, wordsIn, type Said } from "./phrases";
import type { InvestorSays } from "./roles";

/**
 * One firm's list beside what the brand is raising (RAISE_BRIEF_ENABLED): for each answer, whether it
 * fits, is ruled out or isn't known, and the words that say so. The words are the founder's own where
 * the list has them, and the list's where it says it another way ("Consumer" for Home), so a founder
 * can see why a firm is there. Code only, no AI and no score. Pure.
 */

const WORDS_SHOWN = 3;
const CHARS_SHOWN = 60;
/** Words side by side, each once and none too long for a line. One another holds already isn't said again. */
function listed(words: readonly string[]): string | null {
  const said = words.map((w) => ` ${wordsIn(w).join(" ")} `);
  const all = words.filter((_, i) => !said.some((other, j) => other.includes(said[i]!) && (other !== said[i] || j < i)));
  if (!all.length) return null;
  const shown = all.slice(0, WORDS_SHOWN);
  return cutWords(shown.join(", ") + (all.length > shown.length ? ` and ${all.length - shown.length} more` : ""), CHARS_SHOWN);
}

/** What a list says beside some of its own kind of thing. `label`: the founder's word for one. `any`: the words for taking them all. */
function check<K extends string>(said: Said<K>, asked: readonly K[], label: (k: K) => string, any: string): Check {
  const verdict = verdictOf(said, asked);
  if (verdict === "fits") {
    const words = listed(asked.flatMap((k) => said.yes.get(k) ?? [])) ?? any;
    return { verdict, says: said.less ? cutWords(`${words} (${said.less})`, CHARS_SHOWN) : words };
  }
  const left = asked.filter((k) => said.not.has(k));
  if (left.length) return { verdict, says: `Not ${left.map(label).join(" or ")}` };
  // Words nobody could read are shown as the list has them, so it's plain why it isn't known.
  const words = listed([...said.yes.values(), ...said.unread, ...(said.less && verdict === "unknown" ? [said.less] : [])]);
  return { verdict, says: words && verdict === "unknown" ? `Says ${words}` : words };
}

const inWords = (country: string): string => withThe(countryName(country) ?? country);

/** Where it invests decides. Only when a list doesn't say, being based in the country is a fit, and being based abroad rules nothing out. */
function countryCheck(says: InvestorSays, country: string): Check {
  const label = (c: string) => countryName(c) ?? c;
  const invests = check(says.invests, [country], label, "Anywhere");
  if (invests.verdict !== "unknown") return invests;
  if (says.based.yes.has(country) || says.basedByPeople?.has(country)) return { verdict: "fits", says: label(country) };
  const abroad = [...says.based.yes.keys()];
  return { verdict: "unknown", says: invests.says ?? (abroad.length ? `Based in ${abroad.slice(0, 2).map(inWords).join(" and ")}` : null) };
}

/** What one firm's list says beside each of the brand's answers. */
export function judge(says: InvestorSays, brief: RaiseBriefAnswers): Checks {
  const { idea, wantsSales } = says.rounds;
  const ideaWords = { fits: "Backs ideas", out: wantsSales ? "Wants sales first" : "Doesn't back ideas", unknown: null };
  return {
    round: check(says.rounds, [brief.round], (r) => ROUND_LABEL[r], "Any round"),
    sector: check(says.sectors, brief.sectors, (s) => SECTOR_LABEL[s], "Any sector"),
    country: countryCheck(says, brief.country),
    cheque: { verdict: chequeVerdict(says.cheque, brief), says: says.cheque && chequeWords(says.cheque) },
    ...(brief.stage === "idea" ? { idea: { verdict: idea, says: ideaWords[idea] } } : {}),
  };
}
