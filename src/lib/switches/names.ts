import list from "./switches.json";

/**
 * A switch's kind (ADR-0048), after Fowler and Hodgson's toggle categories:
 * - `release`: ships a feature dark. Temporary: it carries a review date at most 90 days ahead and
 *   is retired (its read removed, the feature simply on) once it's on wherever it should be.
 * - `capability`: stays. Something a copy has to set up or pay for outside the code (a vendor app
 *   or key, a Google Cloud service, a provider, its own legal texts).
 * - `ops`: stays. A safety, cost, privacy or policy choice about how a copy runs, or something only
 *   the hosted service uses.
 */
export const SWITCH_KINDS = ["release", "capability", "ops"] as const;
export type SwitchKind = (typeof SWITCH_KINDS)[number];

/** A release switch's review date is at most this many days after the day it is set (Unleash's default lifetime for a release switch is 40). */
export const SWITCH_REVIEW_DAYS = 90;

/** Past this many release switches in the list, the weekly retro says so: a soft limit, never a failing test. */
export const RELEASE_SWITCH_SOFT_LIMIT = 100;

/** One switch in the switch list (ADR-0047): its name, its group, when it was added, its kind, a release switch's review date and what it turns on. */
export interface ListedSwitch {
  name: string;
  group: string;
  added: string;
  kind: SwitchKind;
  /** YYYY-MM-DD, `release` only: when to look again, at most 90 days after it was set. */
  review?: string;
  what: string;
}

/** Every feature switch the code reads, in the switch list's order. */
export const SWITCH_LIST: readonly ListedSwitch[] = list.switches as ListedSwitch[];

/** The switch list's names. */
export const SWITCH_NAMES: readonly string[] = SWITCH_LIST.map((s) => s.name);
