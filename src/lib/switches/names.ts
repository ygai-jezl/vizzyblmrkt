import list from "./switches.json";

/** One switch in the switch list (ADR-0047): its name, its group, when it was added and what it turns on. */
export interface ListedSwitch {
  name: string;
  group: string;
  added: string;
  what: string;
}

/** Every feature switch the code reads, in the switch list's order. */
export const SWITCH_LIST: readonly ListedSwitch[] = list.switches;

/** The switch list's names. */
export const SWITCH_NAMES: readonly string[] = SWITCH_LIST.map((s) => s.name);
