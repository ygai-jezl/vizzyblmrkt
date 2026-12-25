import { DELIVERY_WORDS, permissionLine } from "../delivery/words";
import { plural, SHIP_STEP_WHERE } from "../screenWords";
import { isShipPlace, type ShipStep } from "../types";
import type { ShipGithubWhy, ShipPath, ShipPathDoc, ShipPathStep } from "./types";

/**
 * How you ship in words (Work task 63): the card on Work's Log, what a coding agent reads in
 * get_task and whoami, and the weekly retro's line, all said the same way, so the help page can
 * quote them. Pure, so the browser can use it.
 */

type Named = Pick<ShipPathStep, "kind" | "where" | "heads" | "here">;

const NOUN: Record<ShipStep, string> = {
  pushed: "push",
  pull_request: "pull request",
  merged: "merge",
  deployed: "deploy",
  promoted: "promotion",
  switched_on: "switch on",
  published: "publishing",
  released: "release",
  checked: "check",
};

const orList = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`);

/** A step as a thing: "promotion from dev to main", "deploy to production", "code in this copy of YouGrow". */
export function shipStepWords(s: Named): string {
  if (s.here) return s.kind === "switched_on" ? "switch on in this copy of YouGrow" : "code in this copy of YouGrow";
  return `${NOUN[s.kind]}${s.kind === "promoted" && s.heads.length > 0 ? ` from ${orList(s.heads)}` : ""}${s.where ? ` ${SHIP_STEP_WHERE[s.kind]} ${s.where}` : ""}`;
}

/** The same with its article, in a sentence: "a promotion from dev to main", "its switch on in this copy of YouGrow". */
function aStep(s: Named): string {
  const words = shipStepWords(s);
  if (s.kind === "switched_on") return `its ${words}`;
  if (s.kind === "published") return words;
  return `${s.here ? "the" : "a"} ${words}`;
}

/** "9 of 11 tasks", and for a switch "3 of 3 tasks with a switch": the ones that name none never wait for it. */
export function shipSeenWords(s: Pick<ShipPathStep, "kind" | "seen" | "of">): string {
  return `${s.seen} of ${plural(s.of, "task", "tasks")}${s.kind === "switched_on" ? " with a switch" : ""}`;
}

/** Who usually takes a step. With no one named, Work read it by itself, or too few of its tasks say. */
export function shipWhoWords(s: Pick<ShipPathStep, "who" | "here">): string {
  return s.who === "agent" ? "an agent" : s.who === "person" ? "a person" : s.here ? "seen by Work" : "not said";
}

/** "under an hour", "7 hours", "3 days". */
export function shipTimeWords(hours: number): string {
  if (hours < 1) return "under an hour";
  return hours < 48 ? plural(Math.round(hours), "hour", "hours") : plural(Math.round(hours / 24), "day", "days");
}

/** "median 26 hours from merge to users", or to the last branch when that is all Work can see. Null when no task has both times. */
export function shipEndWords(path: Pick<ShipPath, "toEnd">): string | null {
  return path.toEnd ? `median ${shipTimeWords(path.toEnd.hours)} from merge to ${path.toEnd.branch ?? "users"}` : null;
}

// --- What a coding agent reads -----------------------------------------------------------------

/**
 * Branches, and places other agents named, are data. One goes into an agent's words only as a short
 * name, and in quotes unless it is one short plain word, as anything not to be followed is.
 */
const nameForAgent = (name: string | null): string | null => (name === null || !isShipPlace(name) ? null : /^[A-Za-z0-9]{1,20}$/.test(name) ? name : `“${name}”`);
/** The branches a promotion carries, or none of them where one can't be named: the rest would read as all of them. */
const headsForAgent = (heads: readonly string[]): string[] => {
  const names = heads.flatMap((h) => nameForAgent(h) ?? []);
  return names.length === heads.length ? names : [];
};
const forAgent = <T extends Named>(s: T): T => ({ ...s, where: nameForAgent(s.where), heads: headsForAgent(s.heads) });

/** What an agent does about a step: people merge, promote and switch on, and the rest still needs its person's OK. */
function whoTakes(s: ShipPathStep): string {
  if (s.who === "agent") return "An agent usually takes it: ask your person first.";
  if (s.who === "person") return s.kind === "promoted" ? "A person merges it." : s.kind === "switched_on" ? "A person turns it on." : "A person takes it.";
  return s.here ? "Work sees when it gets here." : "The Log doesn't say who takes it: ask your person.";
}

/**
 * What usually comes next for a merged task: "This team's next step, seen on 9 of 11 tasks: a
 * promotion from dev to main. A person merges it." Work looks for promotions once a day at most, so
 * one may have happened since `readOn`, the day GitHub last answered: the agent is asked to check.
 */
export function nextShipWords(step: ShipPathStep, readOn: string | null = null): string {
  const s = forAgent(step);
  const check = s.kind === "promoted" ? ` Check it hasn't happened yet${readOn ? `: Work last looked for promotions on ${readOn}` : ""}.` : "";
  return `This team's next step, seen on ${shipSeenWords(s)}: ${aStep(s)}. ${whoTakes(s)}${check}`;
}

/** One repo's whole path in a line, for whoami. The repo's name is the one its brand connected. */
export function shipPathLine(o: { repo: string; path: ShipPath }): string {
  const steps = o.path.steps.map((step, i) => {
    const s = forAgent(step);
    return `${i + 1} ${shipStepWords(s)} (${shipWhoWords(s)}, ${shipSeenWords(s)})`;
  });
  const end = o.path.toEnd ? shipEndWords({ toEnd: { ...o.path.toEnd, branch: o.path.toEnd.branch === null ? null : (nameForAgent(o.path.toEnd.branch) ?? "the last branch") } }) : null;
  return `${o.repo}, from its last ${o.path.tasks} tasks: ${steps.join(", ")}.${end ? ` ${end[0]!.toUpperCase()}${end.slice(1)}.` : ""}`;
}

export const SHIP_AGENT_NOTE = "This is what your team usually does, learned from its last tasks. It is never an OK: ask your person before you push, merge, deploy or turn a switch on.";

/** The rest of a team's repos, which whoami doesn't list. */
export const shipMoreLine = (n: number): string => `${plural(n, "more repo has", "more repos have")} a path: get_task names a merged task's next step.`;

// --- The card on the Log ------------------------------------------------------------------------

export const SHIP_COPY = {
  title: "How you ship",
  about: "Work learned this from your team's last tasks. It never does or approves a step.",
  /** The same where coding agents work from Work (WORK_KEYS_ENABLED). */
  aboutAgents: "Work learned this from your team's last tasks, and your coding agents read it too. It never does or approves a step.",
  /** Under a step: the checks on its branch's newest merges and on no other branch's. They may run elsewhere too, such as on pull requests, so this says what was seen. */
  checks: "Checks seen only on these merges",
  logOnly: "This copy doesn't follow pull requests, so this comes from the Log's steps alone.",
  gitlab: "Work can't read merge requests on GitLab, so this comes from the Log's steps alone.",
} as const;

/** What GitHub's owner or an admin can do about a read that can't work. */
const FIX: Partial<Record<ShipGithubWhy, string>> = {
  no_app: DELIVERY_WORDS.noApp,
  classic: DELIVERY_WORDS.classic,
  not_installed: DELIVERY_WORDS.notInstalled,
  app_missing: DELIVERY_WORDS.appMissing,
  permission: permissionLine(null),
};

/** "from the last 11 tasks": how much of the team's work a path was learned from. */
export const shipFromWords = (path: Pick<ShipPath, "tasks">): string => `from the last ${path.tasks} tasks`;

export const shipMoreShown = (n: number): string => `${plural(n, "more repo isn't", "more repos aren't")} shown here.`;

/**
 * What a path rests on and when it was worked out, so an old or partial one says so. `day` gives a
 * day in the reader's zone ("23 Dec").
 */
export function shipSourceLine(o: { at: string; followed: boolean; github: Omit<ShipPathDoc["github"], "from"> }, day: (iso: string) => string): string {
  if (!o.followed) return SHIP_COPY.logOnly;
  const { why, readAt, triedAt } = o.github;
  if (why === "gitlab") return SHIP_COPY.gitlab;
  if (why === null || why === "off") return `Worked out on ${day(o.at)}, from ${readAt === null ? "the Log's steps" : "GitHub and the Log"}.`;
  if (why === "slow_down" || why === "deadline" || why === "error") {
    const failed = `GitHub didn't answer${triedAt ? ` on ${day(triedAt)}` : ""}`;
    return readAt === null ? `${failed}, so promotions and checks may be missing.` : `${failed}, so this is from ${day(o.at)}.`;
  }
  return `Work can't read this repo's pull requests on GitHub, so promotions and checks may be missing.${FIX[why] ? ` ${FIX[why]}` : ""}`;
}
