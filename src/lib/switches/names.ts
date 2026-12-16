import list from "./switches.json";

/**
 * The name of every feature switch the code reads, from the switch list (switches.json). Only these
 * can be turned on through SWITCHES_ON (expand.mjs). Server only: the list is about 100 KB.
 */
export const SWITCH_NAMES: readonly string[] = list.switches.map((s) => s.name);
