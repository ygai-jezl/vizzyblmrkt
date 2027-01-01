import { generateJsonWithSchema, parseFirstJson, type AiUsage } from "@/lib/agents/gemini";

/**
 * Asks the AI for a press release, or for a change to one, and once more when nothing usable came
 * back. In the trials of 1 January 2027, 3 of 71 answers went wrong: one never came, and in two the
 * AI was talking to itself in the words of the release ("Wait, rule: at most 3 gaps"). Nobody is
 * ever shown one of those. The prompts also give it a plan to think in, which nobody reads. With
 * that, all 54 answers were clean.
 */

export interface AskDeps {
  usage: AiUsage;
  timeoutMs: number;
  /** The model (tests give a stand-in). */
  generate?: typeof generateJsonWithSchema;
}

/** An answer takes about 5 seconds, so one that hasn't come by now won't. */
const FIRST_TRY_MS = 25_000;
/** With less time than this left, there is no second try. */
const SHORTEST_MS = 5_000;

/** What the AI says about its own answer, and a release never says. English, as that is what it thinks in. */
const TO_ITSELF = [
  /\b(?:json|schema|newlines?|control (?:tokens?|char(?:acter)?s?)|placeholders?|forbidden words?)\b|\blet['’]s (?:re-?)?(?:draft|refine|phrase)\b/gi,
  // "Wait, rule: …", and never "done while you wait, …".
  /(?<!\p{L} )\bWait, /gu,
];
/**
 * One sign is no proof: "schema" is a plan in Dutch, and somebody may well say "Wait, you can mend it
 * here?". Both answers that went wrong had four or more. A word somebody gave doesn't count, as a
 * company may make placeholders.
 */
const talksToItself = (said: string, given: string): boolean => {
  const known = given.toLowerCase();
  const signs = TO_ITSELF.flatMap((re) => [...said.matchAll(re)].map(([found]) => found.toLowerCase().trim()));
  return new Set(signs.filter((sign) => !known.includes(sign))).size > 1;
};
/** Every word in an answer, but for its plan. */
const wordsIn = (answer: unknown): string[] =>
  typeof answer === "string" ? [answer] : answer && typeof answer === "object" ? Object.entries(answer).flatMap(([name, value]) => (name === "plan" ? [] : wordsIn(value))) : [];

/** What `read` makes of the answer, or null when neither try gave anything it could use. `given` is what the words may come from. */
export async function askForRelease<T>(prompt: string, { schema, given, read }: { schema: Record<string, unknown>; given: string; read: (answer: unknown) => T | null }, { usage, timeoutMs, generate = generateJsonWithSchema }: AskDeps): Promise<T | null> {
  const until = Date.now() + timeoutMs;
  const ask = async (ms: number): Promise<T | null> => {
    // Google's setting for a quick answer. Thinking for longer took 33 seconds, not 4, and wrote no better.
    const raw = await generate(prompt, { schema, timeoutMs: ms, thinksLittle: true, usage }).catch(() => null);
    const answer = raw ? parseFirstJson(raw) : null;
    return answer && !talksToItself(wordsIn(answer).join("\n"), given) ? read(answer) : null;
  };
  const first = await ask(Math.min(FIRST_TRY_MS, timeoutMs));
  if (first) return first;
  const left = until - Date.now();
  console.warn(`[press releases] the AI gave nothing usable; ${left < SHORTEST_MS ? "no time to ask again" : "asking once more"}`);
  return left < SHORTEST_MS ? null : ask(left);
}
