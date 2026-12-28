import { isEverydayName } from "@/lib/audience/identityScrubber";
import { articleNames, articleNamesSomeone, cleanLine, said, withoutOwn, type ArticleNames } from "@/lib/loops/editLoops/articleText";
import { emptyNameSet, foldWord, isPlainWord, joinNameSets, nameParts } from "@/lib/raise/said/introNames";
import { FIGURE } from "@/lib/raise/said/introPairs";
import { ruleRefusalOf, teamNames, type RuleRefusal } from "./check";

/**
 * What the rules learner shows the model of what people typed, and the check on what comes back
 * (Work task 68). Teammates' names go, and every other name, link, address and figure. What stays is the brand's own names, Work's own words and the names of common tools: people
 * write "GitHub" or "Review" with a capital, and taken for someone's name they would lose the rules
 * that say them. Pure: the caller reads the team and the brand map.
 */

/** Work's own words, as its screens and tools write them. */
const WORK_WORDS = ["Work", "Work task", "Work tasks", "Work key", "Work keys", "Review", "Log", "Agent can build"];

/** Tools a team's coding agents work with, whose names are no one's. A name missing here only means a rule that says it isn't suggested. */
const TOOLS = [
  ...["Claude Code", "Claude", "Cursor", "Codex", "Copilot", "Antigravity", "Windsurf", "Gemini", "ChatGPT", "OpenAI", "Anthropic"],
  ...["GitHub", "GitHub Actions", "GitLab", "Git", "PR", "PRs", "CI", "VS Code", "Xcode", "Terminal", "Docker", "Vercel", "Netlify", "Cloudflare", "AWS", "Google", "Google Cloud", "Google Drive", "Google Docs", "Firebase", "Firestore", "Supabase", "Postgres", "Stripe"],
  ...["Chrome", "Safari", "Firefox", "Playwright", "Vitest", "Jest", "TypeScript", "JavaScript", "Python", "Node", "React", "Next", "Tailwind", "Markdown"],
  ...["Slack", "Linear", "Jira", "Notion", "Figma", "Sentry", "Mac", "Windows", "Linux"],
];

/**
 * The names the chats also write in lower case, as people do when they type fast ("we told marcus"):
 * a word read as a name and written with a capital at least as often as without. One mostly in lower
 * case is a word ("index", "request"), and stays, as does a name that is one ("will", "mark"): taken for names, the words of "Cloud Run" or "Pull
 * Request" would go from every rule. So does a name people mostly type in lower case, which is one
 * more reason a person reads each rule before it is kept.
 */
function typedSmall(texts: readonly string[], named: ReadonlySet<string>): Set<string> {
  const seen = new Map<string, { capital: number; small: number }>();
  for (const [word] of texts.join("\n").matchAll(/\p{L}[\p{L}\p{M}]*/gu)) {
    const f = foldWord(word);
    if (!named.has(f) || isPlainWord(f) || isEverydayName(f)) continue;
    const n = seen.get(f) ?? { capital: 0, small: 0 };
    if (/^\p{Lu}/u.test(word)) n.capital += 1;
    else n.small += 1;
    seen.set(f, n);
  }
  return new Set([...seen].filter(([, n]) => n.small > 0 && n.capital >= n.small).map(([f]) => f));
}

/** Who and what the chats' words may name. `own`: the brand's names and its brand map's. `team`: its people. */
export function chatNames(chats: ReadonlyArray<readonly string[]>, o: { team: readonly string[]; own: readonly string[] }): ArticleNames {
  // Each message is read as a sentence of its own, so its first word's capital proves nothing.
  const texts = chats.map((messages) => messages.map((m) => said("message", m)).join("\n"));
  const names = articleNames(texts, [...o.own, ...WORK_WORDS, ...TOOLS], []);
  // The team by any part of a name, in any script and with or without its accents, as the check on a
  // rule reads them, and a short one in lower case too ("ask tom"). One that is also a word ("Mark",
  // "Grace") goes only where it is written as a name mid sentence, or "mark it done" would go with it.
  const short = o.team.flatMap(nameParts).filter((f) => f.length >= 2 && !isPlainWord(f) && !isEverydayName(f));
  const ours = new Set(o.own.flatMap(nameParts));
  return { ...names, named: joinNameSets({ ...names.named, any: typedSmall(texts, names.named.cap) }, teamNames(o), { ...emptyNameSet(), any: new Set(short.filter((f) => !ours.has(f))) }) };
}

/** Whose computer a path is on: /Users/marcuswebb/plans, C:\Users\marcuswebb. */
const HOME = /((?:\/|\b)(?:Users|home)[\\/])[^\s\\/"'`:;,)]+/gi;

/** A word with a digit or two of its own, which is no figure: e2e, S3, UTF-8, OAuth2. */
const DIGIT_WORD = /(?<![^\s([{"'`“‘])\p{L}[\p{L}-]*\d{1,2}\p{L}*(?=[.,;:!?)\]}"'`”’]*(?:\s|$))/gu;
/** An amount written with its currency's code ("USD50") is a figure. */
const CURRENCY = new RegExp(`^(?:${Intl.supportedValuesOf("currency").join("|")})\\d`, "i");
const FULL_WIDTH = 0xff10 - 0x30;
/** The text with those words' digits written full width, where nothing reads them as a figure, and back again. */
const keepDigits = (text: string): string => text.replace(DIGIT_WORD, (w) => (CURRENCY.test(w) ? w : w.replace(/\d/g, (d) => String.fromCharCode(d.charCodeAt(0) + FULL_WIDTH))));
const backDigits = (text: string): string => text.replace(/[\uff10-\uff19]/g, (d) => String.fromCharCode(d.charCodeAt(0) - FULL_WIDTH));

/** One message as the model sees it, on one line. */
export const cleanMessage = (message: string, names: ArticleNames): string => backDigits(cleanLine(keepDigits(message.replace(HOME, "$1[name]")), names, message.length + 200));

/** What stands in a message where something was taken out. */
const PLACEHOLDER = /\[(?:person|name|link|email|address|handle|phone|figure)\]/i;

/** Why a rule the model found can't be offered, or null: what no rule may hold, a name the chats write, or a gap or a figure, which the model never saw. */
export function foundRefusalOf(words: string, names: ArticleNames, o: { team: readonly string[]; own: readonly string[] }): RuleRefusal | null {
  const refused = ruleRefusalOf(words, o);
  if (refused) return refused;
  const bare = keepDigits(withoutOwn(words, names.own));
  if (PLACEHOLDER.test(bare) || bare.replace(FIGURE, "") !== bare) return "shape";
  return articleNamesSomeone(words, names) ? "name" : null;
}
