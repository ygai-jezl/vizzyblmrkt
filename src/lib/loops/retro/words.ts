import { REGION_CONFIGS } from "@/lib/tenant/region";
import type { DeclineWhy } from "@/lib/types/agentAction";
import type { Region } from "@/lib/types/tenant";
import { DELIVERY_WORDS, permissionLine } from "@/lib/work/delivery/words";
import { DECLINE_WHY_LABEL, possessive } from "@/lib/work/screenWords";
import { LOOP_RULES } from "../registry";
import {
  RETRO_LIMITS,
  type RetroCall,
  type RetroCardSignal,
  type RetroFollowUp,
  type RetroHomeLost,
  type RetroIntent,
  type RetroOutcomeRow,
  type RetroRead,
  type RetroRung,
  type RetroSource,
  type RetroValue,
} from "./types";

/**
 * The weekly retro's words (learning loops step 6): no model call, so every line is a template
 * filled from rows already kept, tested against NO_DASHES and AI_TELLS
 * (src/lib/content/writingRules.ts). It holds the pieces the readers' lines are built from, and the
 * words of the cards and the tasks they make, the Read line, the entry's sections, rests, how the
 * team took the cards, follow ups and a task's check line. Fixed sentences are literals in
 * RETRO_COPY, so the help page can quote them.
 *
 * The one floor: a count of organisations across brands under LOOP_RULES.cellOrgs reads "fewer
 * than 10", here, once, so nothing the retro stores or shows holds a smaller count. The home
 * organisation's own counts (its Work, its delivery line, its repo) stay numbers.
 *
 * Pure, with no server imports, so screens can use it.
 */

export const FEWER_THAN_10 = "fewer than 10";

export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** A count of organisations across brands, floored: "14 organisations", or "fewer than 10 organisations". */
export function orgsWords(n: number): string {
  return n >= LOOP_RULES.cellOrgs ? plural(n, "organisation", "organisations") : `${FEWER_THAN_10} organisations`;
}

/** A count of organisations across brands as a bare number, floored: "14", or "fewer than 10". */
export function orgsCount(n: number): string {
  return n >= LOOP_RULES.cellOrgs ? String(n) : FEWER_THAN_10;
}

/** "a", "a and b", "a, b and c". */
export function listWords(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** Task or pull request numbers: "#512, #517 and #520". */
export const refsWords = (refs: readonly number[]): string => listWords(refs.map((r) => `#${r}`));

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/** "6 May", from an instant or a YYYY-MM-DD day, in UTC; "" for neither. */
export function dayWords(at: string): string {
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(at) ? `${at}T00:00:00.000Z` : at);
  if (!Number.isFinite(t)) return "";
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** A learning step as the Loops section names it. */
export const RETRO_STEP_WORDS: Readonly<Record<string, string>> = { stamped: "Stamped", signalled: "Signalled", learning: "Learning", checked: "Checked" };

/** A region as people read it: "Europe". */
export const regionWords = (region: Region): string => REGION_CONFIGS[region].displayName;

/** A name from outside (a check's), quoted, since it is data. */
export const quoted = (name: string): string => `"${name}"`;

/** A share as a whole percent, rounded down so "under 95%" is never shown as 95%. */
export const percentWords = (share: number): string => `${Math.floor(Math.max(0, Math.min(1, share)) * 100)}%`;

/**
 * A line's words within RETRO_LIMITS.words, one line: a longer one is cut at the last space that
 * leaves room for "…". Templates are built to fit; this only guards the data they quote.
 */
export function fitLine(words: string, max: number = RETRO_LIMITS.words): string {
  const one = words.replace(/[\r\n\u2028\u2029]+/g, " ").trim();
  if (one.length <= max) return one;
  // Whole characters only, so an emoji is never split.
  let room = "";
  for (const ch of one) {
    if (room.length + ch.length > max - 1) break;
    room += ch;
  }
  const space = room.lastIndexOf(" ");
  return `${(space > max / 2 ? room.slice(0, space) : room).trimEnd()}…`;
}

// --- Weeks -------------------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** The Monday of week 1 of an ISO year, in ms (UTC): the week with 4 January in it. */
const weekOneMonday = (year: number): number => {
  const jan4 = Date.UTC(year, 0, 4);
  return jan4 - ((new Date(jan4).getUTCDay() + 6) % 7) * DAY_MS;
};

/** The Monday an ISO week (`2027-W18`) starts on, as YYYY-MM-DD in UTC; "" for no week. */
export function weekMonday(week: string): string {
  const m = /^(\d{4})-W(\d{2})$/.exec(week);
  if (!m) return "";
  return new Date(weekOneMonday(Number(m[1])) + (Number(m[2]) - 1) * WEEK_MS).toISOString().slice(0, 10);
}

/** The ISO week a day (YYYY-MM-DD) or an instant falls in, in UTC. */
export function weekOf(at: string): string {
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(at) ? `${at}T00:00:00.000Z` : at);
  const d = new Date(t);
  // The week's Thursday decides its year.
  const thursday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + (3 - ((d.getUTCDay() + 6) % 7)) * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  const n = Math.floor((thursday - weekOneMonday(year)) / WEEK_MS) + 1;
  return `${year}-W${String(n).padStart(2, "0")}`;
}

/** The ISO week `n` weeks on (or back, for a negative n). */
export const addWeeks = (week: string, n: number): string => weekOf(new Date(Date.parse(`${weekMonday(week)}T00:00:00.000Z`) + n * WEEK_MS).toISOString());

/** Whole weeks from `a` to `b`: 1 when b is the week after a. */
export const weeksBetween = (a: string, b: string): number => Math.round((Date.parse(`${weekMonday(b)}T00:00:00.000Z`) - Date.parse(`${weekMonday(a)}T00:00:00.000Z`)) / WEEK_MS);

/** "week of 3 May", as weekLabel says it on the Loops section. */
export const weekOfWords = (week: string): string => `week of ${dayWords(weekMonday(week))}`;

/** Where a retro card came from, lower case as a suggestion's `from` is kept: "from the weekly retro of 3 May". */
export const retroFromWords = (week: string): string => `from the weekly retro of ${dayWords(weekMonday(week))}`;

// --- Fixed sentences ---------------------------------------------------------------------------

/** The retro's fixed sentences, which the help page quotes. */
export const RETRO_COPY = {
  /** Under the entry's header. */
  operatorsOnly: "Only the people who run this copy see this.",
  /** get_retro's refusal, and the help page's, for anyone who isn't an operator. */
  operatorsOnlyRead: "Only the people who run this copy of YouGrow can read the retro.",
  nothingToSuggest: "Nothing to suggest this week.",
  firstRetro: "The first weekly retro. Did it work and How the team took them start next week.",
  fleetOff: "Counts across brands are off on this copy.",
  deliveryOff: "Pull requests aren't read: Work's delivery line is off on this copy.",
  vizzyFleet: "Vizzy across brands: not read yet.",
  workOff: "Turn on Work to use the weekly retro.",
  pickHomeAgain: "Pick where the retro writes again",
  noOwnRepo: "No source repo is set for this copy, and its build names none, so the retro reads no repo. The self host guide says how to set one.",
  appMissing: DELIVERY_WORDS.appMissing,
  /** A task's check line for anyone who isn't an operator. */
  checkLineOthers: "Only the people who run this copy see the retro's count. The description says what to read it on.",
  /** Under a count across brands that stays in the Loops section. */
  loopsHasCounts: "Open the Loops section for the counts.",
} as const;

/** The entry's sections, in the order the Log shows them. */
export const RETRO_SECTIONS = {
  read: "Read",
  suggested: "Suggested, waiting in Review",
  waiting: "Waiting for a slot",
  elsewhere: "In another region",
  followUps: "Did it work",
  took: "How the team took them",
  seen: "Also seen",
  resting: "Resting",
} as const;

/** "Weekly retro, week of 3 May": the entry's header. */
export const entryTitle = (week: string): string => `Weekly retro, ${weekOfWords(week)}`;

/** When 3 cards from earlier weeks still wait in Review, the retro suggests nothing new. */
export function stillOpenWords(n: number, allFromLastWeek: boolean): string {
  const from = allFromLastWeek ? "from last week" : "from earlier weeks";
  return `${plural(n, "suggestion", "suggestions")} ${from} still ${n === 1 ? "waits" : "wait"} in Review, so the retro suggests nothing new this week.`;
}

/** A card's intent, as its chip says it. */
export const RETRO_INTENT_LABEL: Record<RetroIntent, string> = { fix: "Fix", enhance: "Enhance" };

/** Where a card came from, as Review and the add page say it: "From the weekly retro of 3 May". */
export const fromRetroWords = (week: string): string => `From the weekly retro of ${dayWords(weekMonday(week))}`;

/** The cards' and the task page's words for the retro's evidence and where it points. */
export const RETRO_CARD_COPY = {
  /** Over a card's evidence in Review and on Edit then add. */
  whySuggests: "Why the retro suggests it",
  /** Over its evidence on the task it became, for the people who run the copy. */
  whySuggested: "Why the retro suggested it",
  openLoops: "Open the Loops section",
  openWeek: "Open the week's retro",
  /** Edit then add's header and line. */
  newTask: "New task from the weekly retro",
  keptBeside: "What the retro wrote is kept beside what you add.",
  /** The measure picker marks the kind the retro proposes. */
  suggests: "The retro suggests",
  /** On the task page, over each field the person changed before adding. */
  suggested: "What the retro suggested",
  suggestedHint: "Each field you changed before adding, as the retro wrote it. Both versions are kept.",
  /** History's first line on a task added from a card. */
  historyWho: "Weekly retro",
  historySuggested: "suggested it in Review",
} as const;

/** Edit then add, beside a changed title: "The retro wrote “Check a learning stall in the Loops section”. Both versions are kept." */
export const retroWroteLine = (title: string): string => `The retro wrote “${title}”. Both versions are kept.`;

/** Edit then add, for a whole business task: "Everyone who sees Acme's whole Work sees this task." */
export const wholeWorkSeesLine = (orgName: string): string => `Everyone who sees ${possessive(orgName)} whole Work sees this task.`;

/** After Add to Work on a card: "Added as #131." */
export const retroAddedLine = (ref: number): string => `Added as #${ref}.`;

/** What a card says before anyone adds it. */
export const cardNotice = (orgName: string): string =>
  `Once added, everyone who sees ${possessive(orgName)} whole Work sees the title and description. The evidence from counts across brands stays with you.`;

// --- The Read line -----------------------------------------------------------------------------

/** One source's state in the Read line's own words, for a source not read in full; null when it was. */
export function readCaseWords(source: RetroSource, state: RetroRead["sources"][RetroSource], o: { repo: string | null; account: string | null; orgName: string; counted: RetroRead["counted"] }): string | null {
  if (state.state === "read") return null;
  if (source === "vizzy_fleet") return RETRO_COPY.vizzyFleet;
  if (source === "fleet") return state.state === "off" ? RETRO_COPY.fleetOff : "Counts across brands couldn't be read this week.";
  if (source === "delivery") return state.state === "off" ? "Work's delivery line is off on this copy." : "Work's delivery line couldn't be read this week.";
  if (source === "repo") {
    const repo = o.repo ?? "This copy's repo";
    switch (state.why) {
      case "delivery_off":
        return RETRO_COPY.deliveryOff;
      case "no_own_repo":
        return RETRO_COPY.noOwnRepo;
      case "app_missing":
        return RETRO_COPY.appMissing;
      case "permission":
        return permissionLine(o.account);
      case "no_app":
      case "classic":
      case "not_installed":
        return `${repo} isn't read: no GitHub connection of ${possessive(o.orgName)} lists it.`;
    }
    if (state.state === "partial") {
      const how = state.why === "slow_down" || state.why === "reserve" ? "GitHub asked to slow down" : state.why === "deadline" ? "the read ran out of time" : "GitHub didn't answer every call";
      return o.counted ? `${repo} was read in part: ${how}, so ${o.counted.merges} of ${o.counted.of} merges are counted.` : `${repo} was read in part: ${how}.`;
    }
    return `${repo} couldn't be read this week.`;
  }
  if (source === "vizzy_home") return state.state === "off" ? null : "Vizzy's week couldn't be read.";
  if (source === "work") {
    if (state.state === "partial") return state.why === "tasks_cut" ? "Work was read in part: the week named more tasks than one run reads, so some are left out." : null;
    return "Work couldn't be read this week, so nothing is suggested.";
  }
  if (source === "suggestions")
    return state.why === "suggestions_cut"
      ? "Task suggestions were read in part: more were made than one run reads, so their counts may be short."
      : "Earlier suggestions couldn't all be read, so how the team took them is left out.";
  return null;
}

/** A region that didn't answer: "Work in Asia didn't answer, so its rows are left out." */
export const regionMissingWords = (region: Region): string => `Work in ${regionWords(region)} didn't answer, so its rows are left out.`;

/**
 * The Read line: "Counts across brands (52 of 52 brands reported), Acme's Work (2 regions), Work's
 * delivery line, the learning registry, and pull requests into main in acme/app (31 merged). Not
 * read yet: Vizzy across brands." On a copy with fewer than 10 organisations the brand count goes.
 */
export function readLineWords(read: RetroRead, o: { orgName: string; regions: number; merged: number | null }): string {
  const s = read.sources;
  const parts: string[] = [];
  if (s.fleet.state === "read" || s.fleet.state === "partial") {
    const c = read.coverage;
    const cover = !c ? "" : c.reported !== undefined && c.listed !== undefined ? ` (${c.reported} of ${c.listed} brands reported)` : c.all ? " (all brands reported)" : " (some brands haven't reported yet)";
    parts.push(`Counts across brands${cover}`);
  }
  if (s.work.state === "read" || s.work.state === "partial") parts.push(`${possessive(o.orgName)} Work${o.regions > 1 ? ` (${o.regions} regions)` : ""}`);
  if (s.delivery.state === "read" || s.delivery.state === "partial") parts.push("Work's delivery line");
  parts.push("the learning registry");
  if ((s.repo.state === "read" || s.repo.state === "partial") && read.repo) {
    const into = read.repo.branch ? `pull requests into ${read.repo.branch} in ${read.repo.path}` : `pull requests in ${read.repo.path}`;
    parts.push(o.merged === null ? into : `${into} (${o.merged} merged)`);
  }
  // As the mockup reads it: "A and B", and from three on "A, B, C, and D".
  const all = parts.length > 2 ? `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}` : parts.join(" and ");
  const said = `${all.charAt(0).toUpperCase()}${all.slice(1)}.`;
  return s.vizzy_fleet.state === "not_yet" ? `${said} Not read yet: Vizzy across brands.` : said;
}

// --- A card and its task -----------------------------------------------------------------------

/**
 * A check name a title can hold: letters, digits, spaces and `._()/:+-`, at most 60 characters, no
 * dash between spaces (so NO_DASHES holds), no leading or trailing space and no double spaces.
 * Otherwise the title says "A check" and the name goes, quoted, in the words.
 */
export function isPlainCheckName(name: string): boolean {
  return /^[A-Za-z0-9._()/:+-]+(?: [A-Za-z0-9._()/:+-]+)*$/.test(name) && name.length <= 60 && !/ - /.test(name) && !/(?:^| )-|-(?: |$)/.test(name);
}

/** The check as a sentence names it: "the unit tests check", or the check "lint & types" quoted. */
export const checkWords = (name: string): string => (isPlainCheckName(name) ? `the ${name} check` : `the check ${quoted(name)}`);

const upperFirst = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

/** The step a checks_failing card suggests, by rung. */
export const RETRO_RUNG_WORDS: Record<RetroRung, string> = {
  1: "Write down what went wrong and why, where your team keeps notes.",
  2: "Add a line to AGENTS.md or a step to a skill.",
  3: "Add a test, lint rule, hook or doctor check.",
};

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth"] as const;

/** "The second time in 8 weeks.": the how manieth week in the last 8 the same check fired in. */
export function timesWords(times: number): string {
  const n = Math.max(1, Math.min(ORDINALS.length, Math.floor(times)));
  return `The ${ORDINALS[n - 1]} time in 8 weeks.`;
}

/** The titles a card can have, one per signal, built only from refs, labels and words. */
export const RETRO_TITLES = {
  readWorse: (ref: number, title: string, day: string) => `Follow up #${ref} ${title}: read Worse on ${dayWords(day)}`,
  heldOffSwitch: (ref: number, title: string) => `Turn on #${ref} ${title} for users, or drop it`,
  heldOffNotHere: (ref: number, title: string) => `Roll out #${ref} ${title} here, or drop it`,
  stall: (kind: string, plan: string) => `${kind} learning is stuck on ${plan}`,
  stallFew: "Check a learning stall in the Loops section",
  failing: (kind: string) => `${kind} learning keeps failing`,
  failingFew: "Check failing learning in the Loops section",
  stamps: (kind: string) => `${kind}: saves lose their stamps`,
  lane: "Learning runs are behind",
  checks: (name: string, branch: string) => (isPlainCheckName(name) ? `The ${name} check keeps failing after merges to ${branch}` : `A check keeps failing after merges to ${branch}`),
} as const;

/** What a card's task description ends with: what to read the check on. */
export const READ_THE_CHECK = "To read the check:";

/** The descriptions a card's task can have. Under 10 organisations they name neither the kind nor the plan. */
export const RETRO_DESCRIPTIONS = {
  readWorse: (ref: number, day: string, what: string | null) =>
    what
      ? `#${ref} read Worse on ${dayWords(day)}, so this follows it up. ${READ_THE_CHECK} ${what}, the same measure #${ref} had.`
      : `#${ref} read Worse on ${dayWords(day)}, so this follows it up. ${READ_THE_CHECK} whether #${ref} works better once this is done, which the weekly retro follows.`,
  heldOffSwitch: (ref: number, since: string, switches: readonly string[]) =>
    `#${ref} has been in this copy since ${dayWords(since)}. Its ${switches.length === 1 ? `switch ${switches[0]} is` : `switches ${listWords(switches)} are`} off here. ${READ_THE_CHECK} whether #${ref} is on for users or dropped, which the weekly retro follows.`,
  heldOffNotHere: (ref: number, since: string) =>
    `#${ref} merged on ${dayWords(since)} and isn't in this copy yet. ${READ_THE_CHECK} whether #${ref} is on for users or dropped, which the weekly retro follows.`,
  stall: (kind: string, plan: string, step: string) =>
    `${kind} learning on ${plan} is stuck at ${step}: organisations that reach it don't move on. ${READ_THE_CHECK} organisations stuck at ${step} for ${kind} on ${plan}, which the weekly retro counts.`,
  stallFew: `${READ_THE_CHECK} the learning stall the Loops section shows, which only the people who run this copy see.`,
  failing: (kind: string) => `${kind} learning failed with an error ${LOOP_RULES.learnerFailing.weeks} weeks running. ${READ_THE_CHECK} organisations whose ${kind} learning fails with an error, which the weekly retro counts.`,
  failingFew: `${READ_THE_CHECK} the failing learning the Loops section shows, which only the people who run this copy see.`,
  stamps: (kind: string) => `Saves of ${kind} lose their stamp too often, so learning undercounts them. ${READ_THE_CHECK} the stamp coverage of ${kind}, which the weekly retro reads.`,
  lane: `Learning runs visit fewer brands than they list, or fall behind adding up weeks, ${LOOP_RULES.laneBehind.weeks} weeks running. ${READ_THE_CHECK} how many listed brands the runs visit, which the weekly retro reads.`,
  checks: (rung: RetroRung, times: number, name: string, prs: readonly number[], more: boolean, branch: string, to: string) =>
    `${RETRO_RUNG_WORDS[rung]} ${upperFirst(checkWords(name))} failed on the merge commits of ${refsWords(prs)}${more ? " and more" : ""}, merged into ${branch} in the ${LOOP_RULES.repoWeeks} weeks to ${dayWords(to)}. ${timesWords(times)} ${READ_THE_CHECK} merges whose ${checkWords(name).replace(/^the /, "")} failed, which the weekly retro counts.`,
} as const;

/** The line under a measure by days, while Work's delivery line is on: when Work starts counting. */
export const LINK_A_PULL_REQUEST = "Once a pull request from this copy's repo is linked, Work counts from when it's on for users.";

// --- Rests -------------------------------------------------------------------------------------

/** What a resting kind is about, and what doubling means for it. */
const REST_WORDS: Record<RetroCardSignal, { about: string; double: string }> = {
  read_worse: { about: "Worse reads", double: "Worse reads" },
  held_off: { about: "tasks held off", double: "tasks held off" },
  plan_stall: { about: "learning stalls", double: "stalled organisations" },
  learner_failing: { about: "failing learning", double: "organisations failing" },
  stamps_lost: { about: "lost stamps", double: "lost stamps" },
  lane_behind: { about: "learning runs behind", double: "brands not visited" },
  checks_failing: { about: "failing checks", double: "failed merges" },
};

/** How the cards that set a rest went, over the last 4 weeks. */
export interface RestTally {
  decided: number;
  dismissed: Partial<Record<DeclineWhy | "none", number>>;
  expired: number;
}

/**
 * "Suggestions about lost stamps rest until 1 Jun, or sooner if lost stamps double: of the last 3,
 * 1 was dismissed (Not for us) and 1 expired." The day is the last retro run that rests: the
 * Tuesday of the week the rest ends.
 */
export function restWords(signal: RetroCardSignal, until: string, tally: RestTally | null): string {
  const w = REST_WORDS[signal];
  const tuesday = new Date(Date.parse(`${weekMonday(until)}T00:00:00.000Z`) + DAY_MS).toISOString();
  const head = `Suggestions about ${w.about} rest until ${dayWords(tuesday)}, or sooner if ${w.double} double`;
  if (!tally) return `${head}.`;
  const dismissed = Object.values(tally.dismissed).reduce((n, x) => n + (x ?? 0), 0);
  const why = (Object.entries(tally.dismissed) as Array<[DeclineWhy | "none", number]>)
    .filter(([, n]) => n > 0)
    .map(([k, n]) => (k === "none" ? `no reason ${n}` : `${DECLINE_WHY_LABEL[k]} ${n}`));
  const parts = [
    dismissed ? `${dismissed} ${dismissed === 1 ? "was" : "were"} dismissed${why.length ? ` (${dismissed === 1 && why.length === 1 ? why[0]!.replace(/ 1$/, "") : why.join(", ")})` : ""}` : null,
    tally.expired ? `${tally.expired} expired` : null,
  ].filter((x): x is string => x !== null);
  return `${head}: of the last ${tally.decided}, ${listWords(parts)}.`;
}

// --- How the team took them --------------------------------------------------------------------

/**
 * "Last 4 weeks: 9 suggested, 4 added as written, 2 edited then added, 2 dismissed (Not for us 1,
 * Already on it 1), 1 expired." Null with no card in the weeks.
 */
export function tookWords(outcomes: readonly Pick<RetroOutcomeRow, "outcome" | "why">[], weeks: number = LOOP_RULES.noticeOnly.weeks): string | null {
  if (!outcomes.length) return null;
  const n = (o: RetroOutcomeRow["outcome"]) => outcomes.filter((x) => x.outcome === o).length;
  const dismissed = outcomes.filter((x) => x.outcome === "dismissed");
  const why = Object.entries(DECLINE_WHY_LABEL)
    .map(([k, label]) => [label, dismissed.filter((x) => x.why === k).length] as const)
    .filter(([, c]) => c > 0)
    .map(([label, c]) => `${label} ${c}`);
  const parts = [
    `${outcomes.length} suggested`,
    n("added") ? `${n("added")} added as written` : null,
    n("edited") ? `${n("edited")} edited then added` : null,
    dismissed.length ? `${dismissed.length} dismissed${why.length ? ` (${why.join(", ")})` : ""}` : null,
    n("expired") ? `${n("expired")} expired` : null,
    n("open") ? `${n("open")} still open` : null,
  ].filter((x): x is string => x !== null);
  return `Last ${plural(weeks, "week", "weeks")}: ${parts.join(", ")}.`;
}

/** "Declined share, last 8 weeks: 3 of 14." */
export const declineShareWords = (d: { declined: number; of: number }): string => `Declined share, last 8 weeks: ${d.declined} of ${d.of}.`;

/** "One edit: “Learning runs are behind” became “Spread Monday's runs”.", as the mockup quotes titles. */
export const editedTitleWords = (before: string, after: string): string => `One edit: “${before}” became “${after}”.`;

// --- Follow ups and a task's check line --------------------------------------------------------

/** What a follow up counts, in words, by the key it came from: "organisations stuck at Stamped". */
export function followWhat(key: string, stepLabel: (step: string) => string): string {
  const [signal, , , step] = key.split(":");
  switch (signal) {
    case "plan_stall":
      return `organisations stuck at ${stepLabel(step ?? "")}`;
    case "learner_failing":
      return "organisations with error refusals";
    case "stamps_lost":
      return "saves that lost their stamp";
    case "lane_behind":
      return "listed brands the runs didn't visit";
    default:
      return "what the retro counts";
  }
}

const CALL_WORDS: Record<Exclude<RetroCall, "not_on_yet" | "too_few" | "not_read">, string> = { better: "Better", same: "Same", worse: "Worse" };

/** Whether a follow up's key counts a share (lost stamps, brands not visited) rather than organisations. */
export const isShareKey = (key: string): boolean => /^(?:stamps_lost|lane_behind)(?::|$)/.test(key);

/**
 * Which way a follow up moved, before "than" or "as when it suggested this": "fewer organisations
 * stuck at Stamped", "about as many ...", or for a share "a smaller share of saves that lost their stamp".
 */
export function followWay(call: Exclude<RetroCall, "not_on_yet" | "too_few" | "not_read">, what: string, share: boolean): string {
  if (share) return call === "better" ? `a smaller share of ${what} than` : call === "worse" ? `a larger share of ${what} than` : `about the same share of ${what} as`;
  return call === "better" ? `fewer ${what} than` : call === "worse" ? `more ${what} than` : `about as many ${what} as`;
}

/** A kept value as a person reads it: a count, a share, or "fewer than 10". */
export function valueWords(v: RetroValue | null): string {
  if (v === null) return "not read";
  if (v === "fewer_than_10") return FEWER_THAN_10;
  return "n" in v ? String(v.n) : percentWords(v.share);
}

/** A tally of merges with a check failing: "4 of 22", or "none of 9". */
const tallyWords = (t: { hits: number; n: number }): string => `${t.hits === 0 ? "none" : t.hits} of ${t.n}`;

/** Too few to tell, for a process check: the first look's size. */
export const tooFewMergesWords = (): string => `Too few to tell yet: the first read needs ${LOOP_RULES.looks[0]} merges a side.`;

/**
 * A task's check line, for an operator, from the newest entry's follow up of it: the retro's own
 * reading beside Work's Better, Same, Worse and Too soon to tell. `what` is followWhat's words.
 */
export function checkLineWords(fu: RetroFollowUp, what: string): string {
  if (fu.call === "not_on_yet") return `Done ${dayWords(fu.from)}, not on for users yet. The weekly retro reads it once it is.`;
  if (fu.call === "not_read") return "The weekly retro didn't read it this week: counts across brands weren't read.";
  if (fu.repo) {
    const r = fu.repo;
    const since = r.pr ? `since #${r.pr} merged` : "since it was done";
    const head = `The weekly retro counted ${tallyWords(r.after)} merges with ${checkWords(r.name)} failing ${since}, against ${tallyWords(r.before)} before.`;
    if (fu.call === "too_few" || !fu.call) return `${head} ${tooFewMergesWords()}`;
    return `${head} It reads it ${CALL_WORDS[fu.call]}.`;
  }
  const share = isShareKey(fu.key);
  const counted = fu.was !== null && fu.now !== null && fu.was !== "fewer_than_10" && fu.now !== "fewer_than_10";
  if (counted && share) return `The weekly retro read the share of ${what} at ${valueWords(fu.now)} now, against ${valueWords(fu.was)} when it suggested this.`;
  if (counted) return `The weekly retro counted ${valueWords(fu.now)} ${what} now, against ${valueWords(fu.was)} when it suggested this.`;
  if (!fu.call || fu.call === "too_few") return "The weekly retro reads it once a week has closed since it was done.";
  const both = fu.was === "fewer_than_10" && fu.now === "fewer_than_10";
  const floor = share
    ? "Fewer than 10 organisations are behind it, so the shares show only in the Loops section."
    : both
      ? "Both counts are under 10, so they show only in the Loops section."
      : "A count is under 10, so the counts show only in the Loops section.";
  return `The weekly retro reads it ${CALL_WORDS[fu.call]}: ${followWay(fu.call, what, share)} when it suggested this. ${floor}`;
}

/** How a follow up's line starts: "#97 Title (from the retro of 5 Apr, done 19 Apr, on for users 21 Apr)". */
export function followHead(o: { ref: number; title: string | null; suggestedWeek: string; done: string | null; onForUsers: string | null; merged: string | null }): string {
  const bits = [`from the retro of ${dayWords(weekMonday(o.suggestedWeek))}`, o.done ? `done ${dayWords(o.done)}` : null, o.merged ? `merged ${dayWords(o.merged)}` : null, o.onForUsers ? `on for users ${dayWords(o.onForUsers)}` : null].filter(
    (x): x is string => x !== null,
  );
  return `#${o.ref}${o.title ? ` ${o.title}` : ""} (${bits.join(", ")})`;
}

/** A follow up's reading in words, after its head. */
export const FOLLOW_WORDS = {
  notOnYet: "not on for users yet. The retro reads it once it is.",
  doneWin: "Done is the win, so it has no check. It shows here only.",
  noWeekYet: "no week has closed since it was done yet, so the retro reads it next week.",
  counted: (what: string, was: string, now: string, share = false) => `${share ? `the share of ${what}` : what} ${was}, now ${now}.`,
  fleetUnread: (why: "off" | "failed") => (why === "off" ? "not read this week, since counts across brands are off." : "not read this week, since counts across brands couldn't be read."),
  floored: (what: string, call: Exclude<RetroCall, "not_on_yet" | "too_few" | "not_read">, both: boolean, share = false) =>
    `${share ? `the share of ${what}, fewer than 10 organisations behind it` : both ? `fewer than 10 ${what} then and now` : `${what} under 10 then or now`}; the retro reads it ${CALL_WORDS[call]}. ${RETRO_COPY.loopsHasCounts}`,
  process: (name: string, before: { hits: number; n: number }, after: { hits: number; n: number }, call: RetroCall | undefined) =>
    `merges with ${checkWords(name)} failing, ${tallyWords(before)} in the 4 weeks before, ${tallyWords(after)} since. ${!call || !(call in CALL_WORDS) ? tooFewMergesWords() : `The retro reads it ${CALL_WORDS[call as keyof typeof CALL_WORDS]}.`}`,
  heldOff: (ref: number, state: "on" | "dropped" | "held") => (state === "on" ? `#${ref} is on for users now.` : state === "dropped" ? `#${ref} was dropped.` : `#${ref} is still held off.`),
  workReads: (read: "better" | "same" | "worse" | "too_soon" | null, day: string | null) =>
    read ? `Work's check read it ${read === "too_soon" ? "Too soon to tell" : CALL_WORDS[read]}${day ? ` on ${dayWords(day)}` : ""}.` : day ? `Work's check is due ${dayWords(day)}.` : "Work's check reads it.",
} as const;

// --- Settings › Loops: the Weekly retro panel ---------------------------------------------------

/** The panel's fixed words. */
export const RETRO_PANEL_COPY = {
  title: "Weekly retro",
  intro: "Every Tuesday the weekly retro reads this copy's counts, your Work and your repo's pull requests, writes what it found in Work's Log, and suggests up to 3 tasks in Review.",
  runNow: "Run it now",
  asking: "Asking…",
  runsSoon: "Runs within 10 minutes.",
  next: "Next",
  last: "Last",
  repo: "Repo",
  reads: "What it reads",
  openInLog: "Open in the Log",
  changeBranch: "Change branch",
  branch: "Branch",
  branchHint: "Leave it empty to read the branch most pull requests merge into.",
  save: "Save",
  saving: "Saving…",
  cancel: "Cancel",
  picking: "Picking…",
  help: "How the weekly retro works",
  /** What it reads, one chip each. */
  readsFleet: "Counts across brands",
  readsDelivery: "Work's delivery line",
  readsRegistry: "The learning registry",
  readsVizzyFleet: "Vizzy across brands: not read yet",
} as const;

/** The help page the panel links. */
export const RETRO_HELP_HREF = "/help/weekly-retro";

/** "Write it into Acme's Work": the button that picks where the retro writes. */
export const pickHomeLabel = (orgName: string): string => `Write it into ${possessive(orgName)} Work`;

/** Under it: who can pick, and who then sees the tasks. */
export const pickHomeHint = (orgName: string): string =>
  `Only an owner of ${orgName} who runs this copy can pick it. Everyone who sees ${possessive(orgName)} whole Work will see the tasks you add from it.`;

/** "Writes into Acme's Work, picked by Nina on 1 Mar." */
export const writesIntoWords = (orgName: string, by: string, day: string): string => `Writes into ${possessive(orgName)} Work, picked by ${by} on ${day}.`;

/** "Tuesday 18 May at 08:00 (Europe/London)." */
export const nextRunWords = (when: string, timeZone: string): string => `${when} (${timeZone}).`;

/** The last closed week is ready but not written yet: the next lane run writes it. */
export const nextRunSoonWords = (week: string): string => `The ${weekOfWords(week)}, within about 10 minutes.`;

/** "Week of 3 May, written Tuesday 11 May at 08:04, with 16 lines and 3 suggestions." */
export function lastRunWords(week: string, written: string, lines: number, suggestions: number): string {
  return `Week of ${dayWords(weekMonday(week))}, written ${written}, with ${plural(lines, "line", "lines")} and ${plural(suggestions, "suggestion", "suggestions")}.`;
}

/** "acme/app, pull requests into main, read through Acme's GitHub connection." */
export function repoReadWords(repo: string, branch: string | null, brandName: string): string {
  const into = branch ? `pull requests into ${branch}` : "pull requests into the branch most of them merge into";
  return `${repo}, ${into}, read through ${possessive(brandName)} GitHub connection.`;
}

/** The source repo isn't on a GitHub App connection of the home organisation's brands. */
export const repoNotListedWords = (repo: string, orgName: string): string =>
  `This copy's source repo, ${repo}, isn't on any of ${possessive(orgName)} GitHub connections. Add it in Settings › Connections to read its pull requests.`;

/** Run it now once the last closed week is written: "The week of 3 May is written already." */
export const writtenAlreadyWords = (week: string): string => `The ${weekOfWords(week)} is written already.`;

/** Run it now before the week is ready: "Ready from Tuesday 11 May at 08:00. It runs then." */
export const readyFromWords = (when: string): string => `Ready from ${when}. It runs then.`;

/** A run that didn't finish, by its reason code, as the panel says it. */
export function failureWords(reason: string): string {
  if (reason.startsWith("deadline")) return "it ran out of time";
  if (reason === "brands" || reason === "scope") return "the home organisation's brands couldn't be read";
  if (reason === "entry_invalid") return "its entry didn't pass its own checks";
  return "a database read or write failed";
}

/** "The last run didn't finish: a database read or write failed. It tries again at 14:10, at most 6 times a day." */
export const failingWords = (reason: string, again: string): string =>
  `The last run didn't finish: ${failureWords(reason)}. It tries again ${again}, at most ${LOOP_RULES.triesPerDay} times a day.`;

/** After 3 UTC days in a row with a run that didn't finish. */
export const failedDaysWords = (n: number): string => `No run has finished for ${n} days in a row.`;

/**
 * Why the home was lost: "Pick where the retro writes again: Nina is no longer an owner of Acme."
 * `who` ("you" for the person reading) and `orgName` name the home that was lost, when they can be read.
 */
export function homeLostWords(reason: RetroHomeLost, o: { who: string | null; orgName: string | null }): string {
  const why =
    reason === "not_owner"
      ? o.who && o.orgName
        ? `${o.who} ${o.who === "you" ? "are" : "is"} no longer an owner of ${o.orgName}.`
        : "the person who picked it is no longer an owner of its organisation."
      : reason === "brand_moved"
        ? "the brand moved to another organisation."
        : reason === "not_operator"
          ? "the person who picked it no longer runs this copy."
          : "the brand it wrote into is suspended or gone.";
  return `${RETRO_COPY.pickHomeAgain}: ${why}`;
}
