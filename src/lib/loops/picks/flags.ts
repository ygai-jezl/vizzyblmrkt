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
 * Whether a line that learns by counting (`counted` in ../registry.ts, ADR-0054) is on: its own
 * switch, and picks being kept. Without that second one its count would stand still, and go on
 * suggesting what a team has stopped picking. Each feature's flags file asks this.
 */
export function isCountedOn(sw: LoopSwitch): boolean {
  return LOOP_SWITCHES[sw]() && isPicksKeptEnabled();
}
