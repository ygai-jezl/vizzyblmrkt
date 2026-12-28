import { MEANINGS, type MeaningKey } from "@/lib/metrics/meanings";
import { localDateKey } from "@/lib/lifecycle/sendWindow";
import { dayWords } from "@/lib/connectors/period";
import { PURPOSE_LABELS, RESOURCES, type ResourceId, type ResourcePurpose } from "@/lib/plans/resources";
import { kindLabel } from "@/lib/loops/reasonWords";
import { LOOP_RULES } from "@/lib/loops/registry";
import type { ApproveReason, Counted, CountedWeeks, Measure, ThenMeasure, UsedCounts, WorkStatus } from "./types";

/**
 * The words Work says to people (ADR-0020): what a status, a plan link's approval and a check
 * read as, the refusals the routes answer with, and the line on a measure's check about what Work
 * counted or can't count. Fixed sentences are literals here, so the help page can quote them and
 * src/lib/help/help.test.ts finds them in src/. House style: src/lib/content/writingRules.ts.
 *
 * Pure: plain data and pure helpers, so screens can use it in the browser.
 */

export const WORK_STATUS_LABEL: Record<WorkStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  waiting: "Waiting",
  done: "Done",
  dropped: "Dropped",
};

/** Why a person approved a plan, on its chips (WORK_SIGNALS_ENABLED). */
export const APPROVE_REASON_LABEL: Record<ApproveReason, string> = {
  as_written: "As written",
  after_chat: "After changes in chat",
  good_enough: "Good enough to start",
};

/**
 * What the optional asks say (WORK_SIGNALS_ENABLED, Work task 63). Each can be skipped, and says
 * in plain words what Work can't learn when it is.
 */
export const SIGNAL_COPY = {
  approveWhy: "If you approve, why?",
  approveNote: "Or say it in a note",
  approveSkip: "Optional. Without a reason, Work can't learn what made this plan right.",
  found: "Found, not done",
  foundNone: "Nothing was left over.",
  foundSkipped: "Not collected. This chat closed without saying, so Work can't learn from what it left.",
} as const;

/** How a choice's sentence ends, with the reason to approve and the person's own words when they gave them: ", as written.", ": “…”", or ".". */
export function choiceTail(o: { why: string | null; approveReason?: ApproveReason }): string {
  const label = o.approveReason ? APPROVE_REASON_LABEL[o.approveReason] : "";
  return `${label ? `, ${label[0]!.toLowerCase()}${label.slice(1)}` : ""}${o.why ? `: “${o.why}”` : "."}`;
}

/** A plan link's approval, from its newest decision for the same url and version. */
export type PlanState = "approved" | "change_it" | "not_now" | "not_approved_yet";
export const PLAN_STATE_LABEL: Record<PlanState, string> = {
  approved: "Approved",
  change_it: "Change it",
  not_now: "Not now",
  not_approved_yet: "Not approved yet",
};

/** The note on an entry Carry over logs on Today, as the approved canvas draws it. */
export const CARRIED_NOTE = "Carried over from yesterday.";

/** The tool an entry Carry over logs names in its source, so the Log and get_work can say so. */
export const CARRY_TOOL = "work_carry";

/** What each refusal says: what happened, and what to do next. */
export const WORK_MESSAGES = {
  invalid_input: "Something in that isn't one Work can keep. Check the fields and try again.",
  no_organisation:
    "This brand's organisation doesn't list it back, so Work can't tell whose tasks to show. Ask whoever runs this copy of YouGrow to run the organisation check.",
  not_found: "There's no task with that number that you can see.",
  forbidden_delete: "Only an admin or an owner can delete a task.",
  forbidden_import: "Only an admin or an owner can import tasks.",
  whole_business_owners: "Tasks for the whole business are for owners. Tag your brand instead.",
  brand_not_yours: "You can tag a task only with your own brand.",
  brand_unknown: "That brand isn't one of this organisation's brands.",
  other_region: "That brand keeps its data in another region, so this task can't move to it. Add a new task for that brand instead.",
  changed: "This task changed while you were editing it. Refresh to see the latest, then try again.",
  tasks_full: "This organisation has 5,000 tasks, the most Work keeps. Delete some done or dropped tasks first.",
  refs_full: "Work has no task numbers left for this organisation. Ask whoever runs your copy of YouGrow to look at its Work refs.",
  entries_full: "The team has logged 500 entries today, the most Work takes in a day. Log the rest tomorrow.",
  decisions_full: "This task has 50 decisions, the most Work keeps on one task.",
  no_repo: "Pull request and switch links need a connected repo. Connect one in Settings › Connections first.",
  repo_not_selected: "That repo isn't one this brand has selected. Select it in Settings › Connections, or link another.",
  loop_line_operators: "Loop lines are only for the people who run this copy's own learning loop.",
  loop_line_repo: "A loop line needs a pull request from this copy's own repo on the task.",
  links_full: "This task can't take another link under Connected to: it keeps up to 10. Take one off first.",
  idea_missing: "What that links to isn't there any more, or it's in a brand you can't see.",
  measure_operators: "Counting a purpose, a type or a loop kind is only for the people who run this copy's own learning loop.",
  type_not_built: "That isn't a type YouGrow keeps yet.",
  product_missing: "That connected product isn't there, or it was disconnected. Pick another, or let your read be the record.",
  product_look: "A product event is counted over days, at most 90, because events are kept for 90 days.",
  product_whole_business: "A product event is counted for one brand. Tag the task with its brand first.",
  product_brand_moved: "This task counts an event from its brand's own product, so it keeps that brand. Change How we'll know it worked first, then the brand.",
  blocker_missing: "One of the tasks it waits for isn't one you can see.",
  blocker_self: "A task can't wait for itself.",
  no_check: "This task has no check.",
  measure_check_read: "This check asks if it worked. Answer Better, Same, Worse or Too soon to tell.",
  read_not_measure: "Only a check that asks if it worked takes a read. Mark this one checked, or look again.",
  measure_check_kept: "This task's check asks if it worked. Answer it first, or move its date.",
  check_task_missing: "The task this check waits for isn't one you can see.",
  plan_link_missing: "Approve the plan answers a plan link on this task. Add the plan link first, with the version you're approving.",
  plan_recommended: "No one recommends approving a plan, so a drafted approval can't be saved. Record it yourself.",
  plan_choice: "Approve the plan takes Approve, Change it or Not now.",
  plan_question: "Approve the plan is asked only with a plan link from this task.",
  replaces_missing: "The decision this one replaces isn't on this task.",
  replaces_other: "A changed mind answers the same question with the same options. To ask something else, record a new decision.",
  import_empty: "There are no rows to import. Paste a header row and at least one task.",
  import_too_many: "Import takes up to 1,000 rows at a time. Split the sheet and import each part.",
  import_no_title: "Work couldn't find the column that holds each task. Pick it, then preview again.",
  import_too_big: "That's more than Work reads at once. Import up to 1,000 rows at a time.",
  regions_down: "Work couldn't read every region just now, so it can't be sure your refs are free. Try again in a minute.",
  import_busy: "Task numbers changed while Work read this sheet: another import or a new task took some. Nothing was imported, so import it again.",
  day_bad: "That isn't a day Work can show.",
  carry_day_over: "That day is over, so nothing was carried over. Open Today to carry over what is still open.",
  carry_regions_down: "Work couldn't read every region just now, so nothing was carried over. Try again in a minute.",
  suggestion_missing: "That suggestion isn't there any more, or it's for a brand you can't see.",
  suggestion_decided: "That suggestion was added or dismissed already. Refresh Review to see what's waiting.",
  suggestion_changed: "That suggestion changed while you were looking at it. Refresh Review, then try again.",
  suggestion_other_region:
    "That brand keeps its data in another region, so a suggestion made here can't be added for it. Pick a brand in this region, or the whole business.",
  suggestion_must_have: "Vizzy never sets Must have on a suggestion. A person ticks it when they add the task.",
  suggestion_reason: "A kind of win Vizzy suggests needs its reason, in a sentence.",
  draft_missing: "That draft from Vizzy isn't there any more, or it's for a task or brand you can't see. Ask Vizzy to draft it again.",
  draft_decided: "That draft from Vizzy was saved already, or it was set aside after 7 days. Ask Vizzy to draft it again if you still need it.",
  draft_changed: "That draft changed while you were looking at it. Refresh the page, then try again.",
  plan_drafted: "Vizzy never drafts Approve the plan: approving a plan stays with people. Answer it yourself on the task's plan link.",
  pick_unknown: "Vizzy's pick has to be one of the options.",
  draft_choice: "Choose one of the options, then save the decision.",
  // K's Work slice: coding agents, plans kept in Work and the build gate.
  agent_not_allowed: "A coding agent can't do that: it only suggests and records. Your person adds, changes, approves and closes in Work.",
  agent_entries_full: "Coding agents have logged 200 entries in this organisation today, the most Work takes from them in a day. People can still log theirs.",
  agent_build_no_repo: "Agent can build needs a connected repo for this task's brand. Connect one in Settings › Connections first.",
  plan_kept_only: "A plan kept in Work is added by saving a version of it, never as a link. Link an outside plan page instead.",
  plan_closed: "This task is Done or Dropped, so it takes no new plan.",
  plans_full: "This task keeps 20 versions of this plan, the most Work keeps for one step.",
  plan_too_long: "A plan kept in Work is at most 100,000 characters. Link a longer plan as an outside page instead.",
  plan_empty: "A plan kept in Work needs its text.",
  plan_build_first: "Write the build plan once the plan is approved: the newest plan isn't approved yet.",
  plan_missing: "There's no plan with that step or version on this task that you can see.",
  plan_decided: "That plan version has a decision already. Save a new version to ask again.",
  plan_text_admins: "Only an admin or an owner can remove a plan version's text.",
  plan_text_removed: "That plan version's text was removed already.",
  // Coding sessions (K's Work slice).
  session_missing: "There's no coding session with that id that you can see.",
  session_tasks_full: "A coding session works on at most 10 tasks. Unlink one on its task first.",
  session_linked: "This coding session is linked to a task already. A person can unlink it on the task.",
  session_not_linked: "That coding session isn't linked to this task.",
  session_closed: "That coding session is closed already.",
  session_remove_forbidden: "Only the session's person, its brand's admins and the organisation's owners can remove a coding session.",
  session_notes_full: "This coding session has 200 notes, the most Work keeps on one session.",
  session_note_missing: "There's no note with that id on this coding session.",
  session_note_text_admins: "Only an admin or an owner can remove a note's text.",
  session_note_text_removed: "That note's text was removed already.",
  transcript_forbidden: "Only the session's person, its brand's admins and the organisation's owners can open its transcript.",
  transcript_none: "No transcript is kept for this session.",
  transcript_part_missing: "That part of the transcript isn't there. Ask for a part from 1 to the number the session names.",
  transcripts_owners: "Only the organisation's owners can turn full transcripts of coding sessions on or off.",
  transcripts_no_organisation: "Transcripts are kept only for an organisation with owners, and this brand has no organisation yet.",
  // Work's delivery line (ADR-0038).
  delivery_too_soon: "This task was checked on GitHub less than a minute ago. Try again in a minute.",
  delivery_org_busy: "Your team has pressed Check now 30 times in the last hour, the most Work takes. Work checks every open pull request about every 10 minutes on its own.",
  delivery_off: "The delivery line is off on this copy of YouGrow.",
  delivery_slow_down: "GitHub asked YouGrow to slow down, so Check now waits. Work checks again on its own once GitHub allows it.",
  // Rules for a brand's coding agents (Work task 68).
  rule_missing: "That rule isn't there any more, or it's another brand's. Refresh to see the rules as they are now.",
  rule_admins: "Only an admin or an owner can keep, edit or drop a rule.",
  rules_pause_admins: "Only an admin or an owner can pause or resume learning rules from coding sessions.",
  rule_changed: "This rule changed while you were looking at it, so nothing was saved. Read it again, then decide.",
  rule_confirm: "This rule lets your coding agents act without asking you first. Confirm that you want it before you keep it.",
  rules_full: "This brand keeps 20 rules, the most your coding agents read. Drop one first.",
  rule_same: "This brand has a rule with those words already.",
  rule_shape: "A rule is one line of up to 200 characters.",
  rule_hidden: "This rule can't be saved: it has a character that can't be seen, which an agent would read and you wouldn't. Type it out again and save.",
  rule_contact: "This rule can't be saved: it has a link, email address, handle or phone number. Take it out and save again.",
  rule_secret: "This rule can't be saved: part of it looks like a key or a password. Take it out and save again.",
  rule_name: "This rule can't be saved: it names someone on your team. Say who by their part, such as an owner, and save again.",
  rule_names_unread: "Work couldn't read your team's names to check this rule, so nothing was saved. Try again in a minute.",
} as const;

export type WorkRefusal = Exclude<keyof typeof WORK_MESSAGES, "invalid_input">;

/** Why one imported row was left out. */
export const IMPORT_ROW_MESSAGES = {
  no_title: "It has no task.",
  ref_taken: "Its ref is taken already.",
  ref_twice: "Its ref is on an earlier row too.",
  ref_bad: "Its ref isn't a number from 1 to 999999.",
  ref_far: "Its ref is more than 5,000 past the highest ref in Work. Renumber it, or leave the Ref column out so Work numbers it.",
  too_long: "A field is longer than Work keeps.",
  check_bad: "Its check isn't a day or a task to wait for.",
  brand_unknown: "Its brand isn't one you can tag.",
  failed: "It couldn't be saved. Try importing it again.",
} as const;
export type ImportRowProblem = keyof typeof IMPORT_ROW_MESSAGES;

// --- Dates and numbers -------------------------------------------------------------------------

/**
 * "9 Dec", the day an instant falls on in the zone, or "9 Dec 2027" with the year. Give the year for
 * a day that can be a year away, such as when a key ends: without it, that reads as today.
 */
export function dayOf(iso: string, timeZone: string, withYear = false): string {
  return dayWords(localDateKey(Date.parse(iso), timeZone), withYear);
}

/** "08:00", the time an instant falls at in the zone. */
export function timeOf(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

/** "2,000". */
export function countWords(n: number): string {
  return Math.round(n).toLocaleString("en-GB");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Nov 2026", "Nov and Dec 2026", or "Dec 2026 to Feb 2027". */
export function monthsWords(fromMonth: string, toMonth: string): string {
  const w = (m: string, year: boolean) => `${MONTHS[Number(m.slice(5, 7)) - 1]}${year ? ` ${m.slice(0, 4)}` : ""}`;
  if (fromMonth === toMonth) return w(toMonth, true);
  const sameYear = fromMonth.slice(0, 4) === toMonth.slice(0, 4);
  const [fy, fm] = [Number(fromMonth.slice(0, 4)), Number(fromMonth.slice(5, 7))];
  const next = fm === 12 ? `${fy + 1}-01` : `${fy}-${String(fm + 1).padStart(2, "0")}`;
  return `${w(fromMonth, !sameYear)} ${next === toMonth ? "and" : "to"} ${w(toMonth, true)}`;
}

// --- What a measure's check counted ------------------------------------------------------------

/**
 * The resource whose units a Used purpose is counted in: of the resources that list it, the one
 * that lists fewest purposes, so a purpose that spends drafts or images is counted in those, not
 * in model tokens. Null for a purpose no resource lists.
 */
export function purposeResource(purpose: string): ResourceId | null {
  let best: ResourceId | null = null;
  for (const [id, r] of Object.entries(RESOURCES) as Array<[ResourceId, (typeof RESOURCES)[ResourceId]]>) {
    if (!(r.purposes as readonly string[]).includes(purpose)) continue;
    if (best === null || r.purposes.length < RESOURCES[best].purposes.length) best = id;
  }
  return best;
}

/** Names a label may start with, which keep their capitals mid sentence. */
const NAMES = ["Vizzy", "Memory Bank", "LinkedIn", "Google", "YouGrow", "Instagram", "Search Console"];

/**
 * A label as it reads mid sentence: a plain first word loses its capital ("Suggesting angles" is
 * "suggesting angles", "A plan for one person" is "a plan for one person"), while one that starts
 * with an acronym or a name keeps it ("AI lines in emails", "Vizzy chat", "Memory Bank memories").
 */
const lower = (s: string) => {
  if (NAMES.some((n) => s === n || s.startsWith(`${n} `))) return s;
  return /^[A-Z](?:[a-z]|\s|$)/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
};

/** What a Moves a number measure moves, in the brand's word: "orders", "open rate". */
export function movesWhat(m: { meaning: MeaningKey; word?: string }): string {
  return lower(m.word ?? MEANINGS[m.meaning].name);
}

export interface CountedLineInput {
  /** The measure the check asks about: the first, or its then. */
  part: Exclude<Measure, { kind: "done" }> | ThenMeasure;
  counted: Counted | null;
  /** The brand the task is for, or null for a whole business task. */
  brandName: string | null;
  timeZone: string;
  /** The usage meter is off, so a purpose isn't counted. */
  meterOff?: boolean;
  /** The learning loops are on (LOOPS_ENABLED), so a type or a LOOPS kind is counted too. */
  loopsOn?: boolean;
  /** The LOOPS kind is an image kind and image style versions are off, so it isn't counted on this copy. */
  imagesOff?: boolean;
  /** A product event's label in its catalog, as the picker shows it; the raw name when there is none. */
  eventLabel?: string | null;
}

const READ_IS_RECORD = "so your read is the record.";

/** The line on a check that counts an image kind while image style versions are off on this copy. */
export const IMAGES_OFF_LINE = "Work can't count images while image learning is off on this copy, so your read is the record.";

/** The line on a check that counts this copy's own purposes, types or loop kinds, for anyone who isn't an operator. */
export const OPERATOR_COUNT_LINE = "Only the people who run this copy's own learning loop see this count, so your read is the record.";

/**
 * What every count from the learning loops' weekly counts can miss, in Work's words: each point of
 * USED_NOTE (src/lib/loops/used.ts), which src/lib/work/words.test.ts holds this to.
 */
export const LOOPS_COUNT_NOTE =
  "It can undercount: a count that fails to save isn't tried again, a person's own uploads aren't counted, nothing is counted while the learning loops are off, brands that opted out are left out, a week some brands didn't report counts less, and counts can take up to a week to come in.";

/** A day of the loops' weeks, which run Monday to Sunday in UTC. */
const weekDay = (iso: string) => dayOf(iso, "UTC");

/** What a count from the loops is of: "AI calls for suggesting angles", "content plan records made", "things made for next up". */
function loopsWhat(c: Extract<UsedCounts, { purpose: string } | { type: string } | { loopKind: string }>, row?: string): string {
  if ("purpose" in c) return `AI calls for ${lower(PURPOSE_LABELS[c.purpose as ResourcePurpose] ?? c.purpose)}`;
  if ("type" in c) return `${c.type.replace(/_/g, " ")} records made`;
  if (row === "image_style") return "images made of every image kind";
  return `things made for ${lower(kindLabel(row ?? c.loopKind))}`;
}

/** "the week of 23 Nov", or "the 4 weeks from 2 Nov to 29 Nov". */
function weeksWords(n: number, from: string, to: string): string {
  return n === 1 ? `the week of ${weekDay(from)}` : `the ${n} weeks from ${weekDay(from)} to ${weekDay(to)}`;
}

/** The weeks not over yet: "The week of 30 Nov isn't over yet", "The 2 weeks from 23 Nov aren't over yet". */
function openWords(w: CountedWeeks, fallback: string): string {
  const from = weekDay(w.openFrom ?? fallback);
  return w.open === 1 ? `the week of ${from} isn't over yet` : `the ${w.open} weeks from ${from} aren't over yet`;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The line on a check counted from the learning loops' weekly counts across brands: the number,
 * the weeks and the organisations behind it, the weeks left out (below 10 organisations, not over
 * yet, or past the newest 13), and what such a count can miss (LOOPS_COUNT_NOTE).
 */
function loopsCountedLine(c: Parameters<typeof loopsWhat>[0], k: Counted & { weeks: CountedWeeks }): string {
  const w = k.weeks;
  const what = loopsWhat(c, w.row);
  if (w.read === 0) return `Work counts ${what} across brands in whole weeks, and ${openWords(w, k.from)}, ${READ_IS_RECORD}`;
  const out: string[] = [];
  const span = weeksWords(w.read, k.from, k.to);
  if (w.shown === 0 || k.n === undefined) {
    out.push(`Work counted ${what} across brands in ${span}. How many isn't shown: no week had counts from ${LOOP_RULES.cellOrgs} organisations yet.`);
  } else {
    const weeks = w.shown === w.read ? span : `${w.shown} of ${span}`;
    const orgs = w.shown === 1 ? `from ${countWords(w.orgs ?? 0)} organisations` : `from at least ${countWords(w.orgs ?? 0)} organisations a week`;
    out.push(`Work counted about ${countWords(k.n)} ${what} across brands in ${weeks}, ${orgs}.`);
    // Things made count at most orgOutputsCap per organisation a week; calls are uses, never capped.
    if (!("purpose" in c)) out.push(`Each organisation counts up to ${LOOP_RULES.orgOutputsCap} a week.`);
    const left = w.read - w.shown;
    // A week below the floor, or one whose counts haven't all come in yet.
    if (left === 1) out.push(`The other week didn't have counts from ${LOOP_RULES.cellOrgs} organisations yet, so it is left out.`);
    if (left > 1) out.push(`The other ${left} weeks didn't have counts from ${LOOP_RULES.cellOrgs} organisations yet, so they are left out.`);
  }
  if (w.beforeDone) out.push("The first week includes days before Done.");
  if (w.older === 1) out.push(`Work reads the newest ${w.read} weeks, so the week before them is left out.`);
  if (w.older > 1) out.push(`Work reads the newest ${w.read} weeks, so the ${w.older} weeks before them are left out.`);
  if (w.open > 0) out.push(`${capital(openWords(w, k.to))}, so ${w.open === 1 ? "it isn't" : "they aren't"} counted.`);
  out.push(LOOPS_COUNT_NOTE);
  return out.join(" ");
}

/**
 * The line on a measure's check: the number Work counted, or what it can't count. For example
 * "Work counted 212 note_from_template events from Lumen Notes' product since 11 Nov.", or "Work
 * can't count orders for Fernhill Plants yet, so your read is the record."
 */
export function countedLine(i: CountedLineInput): string {
  const p = i.part;
  const brand = i.brandName ? `${i.brandName}${/s$/i.test(i.brandName) ? "'" : "'s"}` : null;
  if (p.kind === "runs_better") return `Work can't count ${p.what}, ${READ_IS_RECORD}`;
  if (p.kind === "moves") return `Work can't count ${movesWhat(p)}${i.brandName ? ` for ${i.brandName}` : ""} yet, ${READ_IS_RECORD}`;
  const c = p.counts;
  if ("none" in c) return `Work counts nothing for this one, ${READ_IS_RECORD}`;
  // A count from the learning loops reads as one, whether or not the loops are still on.
  const fromLoops = i.counted?.weeks ? (i.counted as Counted & { weeks: CountedWeeks }) : null;
  if ("type" in c || "loopKind" in c) {
    if (fromLoops) return loopsCountedLine(c, fromLoops);
    if (!i.loopsOn) return "type" in c ? `Work can't count ${c.type.replace(/_/g, " ")} records yet, ${READ_IS_RECORD}` : `Work can't count ${c.loopKind} yet, ${READ_IS_RECORD}`;
    if ("loopKind" in c && i.imagesOff) return IMAGES_OFF_LINE;
    return "Work counts it once the check is due.";
  }
  if ("purpose" in c) {
    const label = lower(PURPOSE_LABELS[c.purpose as ResourcePurpose] ?? c.purpose);
    if (i.meterOff) return `Work can't count ${label} while the usage meter is off, ${READ_IS_RECORD}`;
    if (fromLoops) return loopsCountedLine(c, fromLoops);
    if (!i.counted || i.counted.units === undefined) return "Work counts it once the check is due.";
    const r = purposeResource(c.purpose);
    const unit = r ? RESOURCES[r].unit : "units";
    const months = monthsWords(i.counted.from.slice(0, 7), i.counted.to.slice(0, 7));
    const spent = `Work counted ${countWords(i.counted.units)} ${unit} spent on ${label} in ${months}`;
    const brands = i.counted.hidden
      ? ". How many brands used it stays hidden until they come from 10 organisations."
      : `, by ${countWords(i.counted.brands ?? 0)} ${i.counted.brands === 1 ? "brand" : "brands"}.`;
    return `${spent}${brands} The month totals include days before Done.`;
  }
  const event = c.productEvent.event;
  const label = i.eventLabel ? lower(i.eventLabel) : null;
  if (i.counted?.gone) {
    const all = label ?? `${event} events`;
    return `Work can't count ${all}${brand ? ` from ${brand} product` : ""} for this check: events are kept 90 days, and those from ${dayOf(i.counted.from, i.timeZone)} to ${dayOf(i.counted.to, i.timeZone)} are gone, ${READ_IS_RECORD}`;
  }
  if (!i.counted || i.counted.n === undefined) return "Work counts it once the check is due.";
  const n = i.counted.n;
  const events = label ? (n === 1 ? `event for ${label}` : label) : `${event} ${n === 1 ? "event" : "events"}`;
  if (i.counted.capped && i.counted.backTo) {
    return `Work counted at least ${countWords(n)} ${events}${brand ? ` from ${brand} product` : ""} in the newest 2,000 events, back to ${dayOf(i.counted.backTo, i.timeZone)}.`;
  }
  if (i.counted.backTo) {
    return `Work counted ${countWords(n)} ${events}${brand ? ` from ${brand} product` : ""} back to ${dayOf(i.counted.backTo, i.timeZone)}, as far back as events are kept.`;
  }
  return `Work counted ${countWords(n)} ${events}${brand ? ` from ${brand} product` : ""} since ${dayOf(i.counted.from, i.timeZone)}.`;
}

// --- Notices after a change --------------------------------------------------------------------

/** After Done set a measure's check, saying when, and that it replaced one. */
export function doneCheckNotice(at: string, timeZone: string, replaced: boolean): string {
  return `It asks if it worked on ${dayOf(at, timeZone)} at ${timeOf(at, timeZone)}${replaced ? ", in place of the check that was set" : ""}.`;
}

/** After Too soon to tell: when it asks again. */
export function askAgainNotice(at: string, timeZone: string): string {
  return `It asks again on ${dayOf(at, timeZone)} at ${timeOf(at, timeZone)}.`;
}

/** After Look again or Tomorrow: when the next check is. */
export function nextCheckNotice(at: string, timeZone: string): string {
  return `Next check on ${dayOf(at, timeZone)} at ${timeOf(at, timeZone)}.`;
}

/** After a read set the then's check. */
export function thenCheckNotice(at: string, timeZone: string): string {
  return `The then's check is on ${dayOf(at, timeZone)} at ${timeOf(at, timeZone)}.`;
}

/** Imported statuses Work doesn't know, as the import dialog says them. */
export function unknownStatusesText(words: readonly string[]): string {
  if (!words.length) return "";
  if (words.length === 1) return `1 status isn't one of Work's, so ${words[0]} comes in as To do.`;
  const list = words.length === 2 ? `${words[0]} and ${words[1]}` : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
  return `${words.length} statuses aren't Work's, so ${list} come in as To do.`;
}

/** "Your refs are kept. New tasks start at #13." */
export function refHintText(nextRef: number): string {
  return `Your refs are kept. New tasks start at #${nextRef}.`;
}
