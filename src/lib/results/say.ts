import { todayIn, zoneWords } from "@/lib/connectors/period";
import { isLinkTagsEnabled } from "@/lib/linkTags/flags";
import type { ResultWeekDoc } from "@/lib/types/resultWeek";
import type { WeekItem } from "./cameFrom";
import type { WeekMissing } from "./count";
import type { NextWeek } from "./view";
import type { WentOutKind } from "./wentOut";
import { OUR_NAME, RESULT_WORDS as W } from "./words";

/**
 * A week in words (BRAND_RESULT_ENABLED), for the card on Insights, for Home and for Vizzy. Every date
 * is a day already, or is put in the brand's own time zone here. Where this copy doesn't tag links
 * (LINK_TAGS_ENABLED), nothing speaks of a tagged one unless the week has one: there is no tick to go
 * and find.
 */

/** Under this many, what came from the things a brand sent is too few to judge any of them by. */
export const TOO_FEW = 5;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** "9 February", or "9 February 2025" where none of the days it stands beside is in its year. */
export function dayInWords(day: string, ...beside: string[]): string {
  const [year, m, d] = day.split("-") as [string, string, string];
  return `${Number(d)} ${MONTHS[Number(m) - 1]}${beside.length && !beside.some((b) => b.startsWith(year)) ? ` ${year}` : ""}`;
}

/** "Tuesday 9 February", with its year as dayInWords gives it. */
export const weekdayInWords = (day: string, ...beside: string[]): string => `${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]} ${dayInWords(day, ...beside)}`;

/** "8 to 14 February", or "28 December to 3 January". */
export function weekInWords({ from, to }: { from: string; to: string }): string {
  return from.slice(0, 7) === to.slice(0, 7) ? `${Number(from.slice(8))} to ${dayInWords(to)}` : `${dayInWords(from)} to ${dayInWords(to)}`;
}

/** A moment as the day it was there. A day alone is that day. */
const dayOf = (at: string, timeZone: string): string => (/^\d{4}-\d{2}-\d{2}$/.test(at) ? at : todayIn(new Date(at), timeZone));

/** "1,240", "£700" or "£12.50". */
export function valueInWords(value: number, currency?: string | null): string {
  if (!currency) return value.toLocaleString("en-GB");
  const own = new Intl.NumberFormat("en-GB", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const digits = Number.isInteger(value) ? 0 : own;
  return new Intl.NumberFormat("en-GB", { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
}

/** "5 more than the week before", "£30 less than the week before" or "The same as the week before". */
export function changeInWords(change: number, currency?: string | null): string {
  if (change === 0) return "The same as the week before";
  return `${valueInWords(Math.abs(change), currency)} ${change > 0 ? "more" : currency ? "less" : "fewer"} than the week before`;
}

/** "Counted by YouGrow" or "From Stripe". */
export const sourceInWords = (source: string): string => (source === OUR_NAME ? W.countedByUs : W.from(source));

const KIND: Record<WentOutKind, string> = { linkedin: "LinkedIn post", x: "X post", newsletter: "Newsletter", broadcast: "Broadcast", article: "Article", journey: "Journey" };
const CONFIRMS: Partial<Record<WentOutKind, string>> = { linkedin: "LinkedIn", x: "X" };

/** "Newsletter: Valentine's at the wheel". */
export const itemInWords = (item: Pick<WeekItem, "kind" | "title">): string => `${KIND[item.kind]}: ${item.title}`;

const many = (n: number, one: string, more: string) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : more}`;

/** When something went out and to how many, and what would make its count read wrong. */
export function itemNotes(item: WeekItem, week: Pick<ResultWeekDoc, "number" | "timeZone" | "from" | "to">): string[] {
  const day = item.at ? dayOf(item.at, week.timeZone) : null;
  const beside = [week.from, week.to];
  const notes: string[] = [];
  if (item.kind === "journey") notes.push(item.sent ? `${many(item.sent, "email", "emails")} that week` : "Its emails went out before that week");
  else if (item.kind === "article") notes.push(!day ? "Live" : item.earlier ? `Live since ${dayInWords(day, ...beside)}` : `Went live on ${weekdayInWords(day, ...beside)}`);
  else if (day) notes.push(`${weekdayInWords(day, ...beside)}${item.sent ? `, to ${many(item.sent, "person", "people")}` : ""}`);
  if (item.unconfirmed) notes.push(`${CONFIRMS[item.kind]} never confirmed it, so it may not have gone out`);
  // Of these a tagged link could have brought some: posts, and for something done on the site what was sent to readers too.
  const linked = week.number.kind === "signups" ? item.kind in CONFIRMS : week.number.kind === "action" && item.kind !== "article" && item.kind !== "journey";
  if (linked && !item.code && isLinkTagsEnabled()) notes.push(W.noLink);
  return notes;
}

/** How what came from each thing was seen, or that nobody was, or why nobody can be. */
export function howTraced(week: Pick<ResultWeekDoc, "number" | "value" | "traced" | "source" | "items">): string {
  const { kind } = week.number;
  if (kind === "payments") return W.noTrace(week.source);
  if (kind === "action" && week.traced === null) return W.notTraced(week.source);
  if (week.value && !week.traced) return W.noneSeen;
  if (kind === "event") return W.howEvent;
  // Links were tagged when this week was counted if it holds one, whatever the switch says now.
  const tagged = isLinkTagsEnabled() || week.items.some((i) => !!i.code || (i.kind === "journey" && !!i.came));
  if (kind === "action") return tagged ? W.howAction : W.howActionArticles;
  return tagged ? W.howSignups : W.howArticles;
}

/**
 * Why a week has no number, or doesn't have one yet. A week's own reason is of the day it was looked at
 * (`at`), and is said of that day: it may have been put right since. With no `at` it is of now.
 */
export function missingInWords(missing: WeekMissing & { at?: string }, timeZone: string): string {
  const { tool, why } = missing;
  const looked = missing.at ? dayOf(missing.at, timeZone) : null;
  const since = missing.since && !Number.isNaN(Date.parse(missing.since)) ? dayInWords(dayOf(missing.since, timeZone), ...(looked ? [looked] : [])) : null;
  const then = looked && `When we looked on ${dayInWords(looked)}, `;
  switch (why) {
    case "failed":
      return `${then || ""}${then ? "we" : "We"} couldn't read ${tool}.${since ? ` It ${then ? "hadn't" : "hasn't"} worked since ${since}.` : ""}`;
    case "off":
      return then ? `${then}this copy of YouGrow wasn't reading this from ${tool}. Whoever runs it can turn that on.` : W.off(tool);
    case "paused":
      if (then) return `${then}${tool} ${since ? `had been paused since ${since}` : "was paused"}.`;
      return since ? `${tool} has been paused since ${since}.` : `${tool} is paused.`;
    case "not_shared":
      return `${then || ""}${tool} ${then ? "wasn't" : "isn't"} shared with your team and Vizzy.`;
    case "gone":
      // Connected again it is a new connection, so nothing goes on by itself.
      return `${since ? `${tool} was disconnected on ${since}` : `${tool} isn't connected any more`}. If it's connected again, pick your number again.`;
    case "test_copy":
      return then ? `${then}${tool} was marked as a test copy, so what happened in it wasn't counted.` : `${tool} is marked as a test copy, so what happens in it isn't counted.`;
    case "never_sent":
      return then ? `${then}${tool} hadn't sent this yet, so there was nothing to count.` : W.neverSent(tool);
    case "currency":
      return `${tool} gave amounts in more than one currency, or in none, so they can't be added up.`;
    case "partial":
      return `${tool} answered, but not with every day of the week.`;
    case "inexact":
      return `${tool} gave none for that week and says that isn't exact, so we can't tell.`;
    case "brand_stopped":
      return "Your brand was stopped for some of that week, so a count would be too low.";
  }
}

/** What is to come, while the newest week isn't in. */
export function nextInWords(next: NextWeek, timeZone: string): string {
  if (next.state === "first") return `Your first week ${next.over ? "ended" : "ends"} on ${weekdayInWords(next.to)}. It shows here on ${weekdayInWords(next.on)}.`;
  if (next.state === "counting") return `We're counting the week of ${weekInWords(next)} now. It shows here soon.`;
  return `The week of ${weekInWords(next)} isn't in yet. ${next.numberIn ? W.numberIn(next.missing.tool) : missingInWords(next.missing, timeZone)} We'll look again on ${weekdayInWords(next.again)}.`;
}

/** "Counted from Wednesday 11 November". Null when it was counted from its Monday. */
export const countedFromInWords = (week: { countedFrom?: string }): string | null => (week.countedFrom ? `Counted from ${weekdayInWords(week.countedFrom)}` : null);

/** What to know about how a week was counted: its first day, when that wasn't the Monday, whose days they are, and how far to trust a number or a none. */
export function countNotes(week: ResultWeekDoc): string[] {
  const from = countedFromInWords(week);
  const { source, toolZone, inexact, lastOn } = week;
  const end = weekdayInWords(week.to);
  return [
    ...(from ? [from] : []),
    ...(toolZone ? [`${source} starts its days at midnight ${zoneWords(toolZone)}`] : []),
    ...(inexact ? [W.inexact(source)] : []),
    ...(lastOn ? [W.lastOne(weekdayInWords(lastOn, week.from, week.to), end, source)] : lastOn === null ? [W.noneBefore(end, source)] : []),
  ];
}

/** How many of a week's number weren't traced to anything sent. Null when it isn't one that can be. */
export const untraced = (week: Pick<ResultWeekDoc, "value" | "traced">): number | null => (week.value === null || week.traced === null ? null : week.value - week.traced);
