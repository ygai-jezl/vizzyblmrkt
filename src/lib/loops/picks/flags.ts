import { LOOP_SWITCHES, type LoopSwitch } from "../switches";

/**
 * Keep what people pick beside what was suggested (Work task 54). Off = nothing here is kept, and
 * every screen and route works exactly as before. Nothing learns from what is kept by this switch
 * alone.
 */
export function isPicksKeptEnabled(): boolean {
  return process.env.PICKS_KEPT_ENABLED === "true";
}

/**
 * Keep what came of what YouGrow's fixed rules decided (Work task 53): each article's results and
 * where it came from, the reasons beside a refresh's answer, quiet investors' answers in order, and
 * a journey email's insight and hour. Off = none of it is kept, and nothing reads differently. An
 * answer a person gave is also kept only while picks are (isPicksKeptEnabled).
 */
export function isRuleResultsKeptEnabled(): boolean {
  return process.env.RULE_RESULTS_KEPT_ENABLED === "true";
}

/**
 * Whether a line that learns by counting (`counted` in ../registry.ts, ADR-0054) is on: its own
 * switch, and picks being kept. Without that second one its count would stand still, and go on
 * suggesting what a team has stopped picking. Each feature's flags file asks this.
 */
export function isCountedOn(sw: LoopSwitch): boolean {
  return LOOP_SWITCHES[sw]() && isPicksKeptEnabled();
}

/**
 * Whether a rule may offer a team another number from its own answers (Work task 53, ./cutoff.ts):
 * its own switch, picks being kept, and rules' results being kept, which is what counts the answers.
 * Off = YouGrow's own numbers everywhere, whatever a brand accepted while it was on.
 */
export function isRuleOfferOn(sw: LoopSwitch): boolean {
  return isCountedOn(sw) && isRuleResultsKeptEnabled();
}
