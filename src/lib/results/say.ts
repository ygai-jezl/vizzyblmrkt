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
 * (LINK_TAGS_ENABLED), nothing speaks of a tagged one: there is no tick to go and find.
 */

/** Under this many, what came from the things a brand sent is too few to judge any of them by. */
export const TOO_FEW = 5;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** "9 February". */
export function dayInWords(day: string): string {
  const [, m, d] = day.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]}`;
}

/** "Tuesday 9 February". */
export const weekdayInWords = (day: string): string => `${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]} ${dayInWords(day)}`;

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
export function itemNotes(item: WeekItem, week: Pick<ResultWeekDoc, "number" | "timeZone">): string[] {
  const day = item.at ? dayOf(item.at, week.timeZone) : null;
  const notes: string[] = [];
  if (item.kind === "journey") notes.push(item.sent ? `${many(item.sent, "email", "emails")} that week` : "Its emails went out before that week");
  else if (item.kind === "article") notes.push(!day ? "Live" : item.earlier ? `Live since ${dayInWords(day)}` : `Went live on ${weekdayInWords(day)}`);
  else if (day) notes.push(`${weekdayInWords(day)}${item.sent ? `, to ${many(item.sent, "person", "people")}` : ""}`);
  if (item.unconfirmed) notes.push(`${CONFIRMS[item.kind]} never confirmed it, so it may not have gone out`);
  if (CONFIRMS[item.kind] && !item.code && week.number.kind === "signups" && isLinkTagsEnabled()) notes.push(W.noLink);
  return notes;
}

/** How what came from each thing was seen, or why it can't be. */
export function howTraced(week: Pick<ResultWeekDoc, "number" | "traced" | "source">): string {
  if (week.traced === null) return W.noTrace(week.source);
  if (week.number.kind === "event") return W.howEvent;
  return isLinkTagsEnabled() ? W.howSignups : W.howArticles;
}

/** Why a week has no number, or doesn't have one yet. */
export function missingInWords(missing: WeekMissing, timeZone: string): string {
  const { tool, why } = missing;
  const since = missing.since && !Number.isNaN(Date.parse(missing.since)) ? dayInWords(dayOf(missing.since, timeZone)) : null;
  switch (why) {
    case "failed":
      return since ? `We couldn't read ${tool}. It hasn't worked since ${since}.` : `We couldn't read ${tool}.`;
    case "paused":
      return since ? `${tool} has been paused since ${since}.` : `${tool} is paused.`;
    case "not_shared":
      return `${tool} isn't shared with your team and Vizzy.`;
    case "gone":
      // Connected again it is a new connection, so nothing goes on by itself.
      return `${since ? `${tool} was disconnected on ${since}` : `${tool} isn't connected any more`}. If it's connected again, pick your number again.`;
    case "test_copy":
      return `${tool} is marked as a test copy, so what happens in it isn't counted.`;
    case "never_sent":
      return W.neverSent(tool);
    case "currency":
      return `${tool} gave amounts in more than one currency, or in none, so they can't be added up.`;
    case "partial":
      return `${tool} answered, but not with every day of the week.`;
  }
}

/** What is to come, while the newest week isn't in. */
export function nextInWords(next: NextWeek, timeZone: string): string {
  if (next.state === "first") return `Your first week ends on ${weekdayInWords(next.to)}. It shows here on ${weekdayInWords(next.on)}.`;
  if (next.state === "counting") return `We're counting the week of ${weekInWords(next)} now. It shows here soon.`;
  return `The week of ${weekInWords(next)} isn't in yet. ${missingInWords(next.missing, timeZone)} We'll look again on ${weekdayInWords(next.again)}.`;
}

/** "Counted from Wednesday 11 November". Null when it was counted from its Monday. */
export const countedFromInWords = (week: { countedFrom?: string }): string | null => (week.countedFrom ? `Counted from ${weekdayInWords(week.countedFrom)}` : null);

/** What to know about how a week was counted: its first day, when that wasn't the Monday, and whose days they are. */
export function countNotes(week: ResultWeekDoc): string[] {
  const from = countedFromInWords(week);
  return [
    ...(from ? [from] : []),
    ...(week.toolZone ? [`${week.source}'s days start at midnight ${zoneWords(week.toolZone)}`] : []),
  ];
}

/** How many of a week's number can't be traced to anything sent. Null when none of it can be. */
export const untraced = (week: Pick<ResultWeekDoc, "value" | "traced">): number | null => (week.value === null || week.traced === null ? null : week.value - week.traced);
