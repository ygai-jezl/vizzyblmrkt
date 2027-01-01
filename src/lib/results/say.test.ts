import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResultWeekDoc } from "@/lib/types/resultWeek";
import type { WeekItem } from "./cameFrom";
import type { MissingWhy } from "./count";
import { changeInWords, countNotes, dayInWords, howTraced, itemInWords, itemNotes, missingInWords, nextInWords, untraced, valueInWords, weekdayInWords, weekInWords } from "./say";
import { RESULT_WORDS as W } from "./words";

const WEEK: ResultWeekDoc = {
  id: "rw_1", tenantId: "ten_kiln", week: "2026-W46", from: "2026-11-09", to: "2026-11-15", timeZone: "Europe/London",
  number: { kind: "signups" }, name: "Waitlist sign-ups", source: "YouGrow", state: "kept", waits: 0, retryAt: null, value: 19, missing: null,
  items: [], traced: 7, more: null, capped: false, createdAt: "2026-11-18T09:00:00.000Z", updatedAt: "2026-11-18T09:00:00.000Z",
};
/** The same week, for orders in the shop on the brand's own site. */
const ORDERS: ResultWeekDoc = { ...WEEK, number: { kind: "action", connectionId: "dcn_site", action: "order_placed" }, name: "Order placed", source: "Google Analytics 4" };
const item = (over: Partial<WeekItem>): WeekItem => ({ kind: "newsletter", id: "x", title: "Valentine's at the wheel", at: "2026-11-10T09:00:00.000Z", came: null, ...over });

beforeEach(() => vi.stubEnv("LINK_TAGS_ENABLED", "true"));
afterEach(() => vi.unstubAllEnvs());

describe("a week in words", () => {
  it("says days, weeks and numbers as a person would", () => {
    expect(weekInWords({ from: "2027-02-08", to: "2027-02-14" })).toBe("8 to 14 February");
    expect(weekInWords({ from: "2026-12-28", to: "2027-01-03" })).toBe("28 December to 3 January");
    expect(weekdayInWords("2027-02-09")).toBe("Tuesday 9 February");
    expect([valueInWords(1240), valueInWords(0)]).toEqual(["1,240", "0"]);
    expect([valueInWords(700, "GBP"), valueInWords(1240.5, "GBP"), valueInWords(9800, "JPY"), valueInWords(0, "EUR")]).toEqual(["£700", "£1,240.50", "JP¥9,800", "€0"]);
  });

  it("says a day's year only where nothing beside it is in that year", () => {
    expect([dayInWords("2025-11-03"), dayInWords("2025-11-03", "2026-11-09"), dayInWords("2026-11-03", "2026-11-09")]).toEqual(["3 November", "3 November 2025", "3 November"]);
    expect(weekdayInWords("2025-11-03", "2026-11-09", "2026-11-15")).toBe("Monday 3 November 2025");
    const old = item({ at: "2025-11-03T08:00:00.000Z", earlier: true });
    expect([itemNotes({ ...old, kind: "article" }, WEEK), itemNotes(old, WEEK), itemNotes({ ...old, kind: "article", earlier: undefined }, WEEK)]).toEqual([["Live since 3 November 2025"], ["Monday 3 November 2025"], ["Went live on Monday 3 November 2025"]]);
    // A week that crosses the new year holds days of both.
    const newYear = { ...WEEK, from: "2026-12-28", to: "2027-01-03" };
    expect([itemNotes(item({ at: "2026-12-29T09:00:00.000Z" }), newYear), itemNotes(item({ at: "2027-01-02T09:00:00.000Z" }), newYear)]).toEqual([["Tuesday 29 December"], ["Saturday 2 January"]]);
  });

  it("sets it beside the week before", () => {
    expect([5, -3, 0].map((n) => changeInWords(n))).toEqual(["5 more than the week before", "3 fewer than the week before", "The same as the week before"]);
    expect([120, -30.5].map((n) => changeInWords(n, "GBP"))).toEqual(["£120 more than the week before", "£30.50 less than the week before"]);
  });

  it("says when each thing went out, in the brand's own time, and to how many", () => {
    expect([itemInWords(item({})), itemInWords(item({ kind: "linkedin", title: "Glaze week" })), itemInWords(item({ kind: "x" })), itemInWords(item({ kind: "broadcast" }))]).toEqual([
      "Newsletter: Valentine's at the wheel",
      "LinkedIn post: Glaze week",
      "X post: Valentine's at the wheel",
      "Broadcast: Valentine's at the wheel",
    ]);
    expect(itemNotes(item({ sent: 212 }), WEEK)).toEqual(["Tuesday 10 November, to 212 people"]);
    expect(itemNotes(item({ sent: 1 }), WEEK)).toEqual(["Tuesday 10 November, to 1 person"]);
    expect(itemNotes(item({ sent: null }), WEEK)).toEqual(["Tuesday 10 November"]);
    // Late on a Tuesday in London is Wednesday in Auckland.
    expect(itemNotes(item({ at: "2026-11-10T20:00:00.000Z" }), { ...WEEK, timeZone: "Pacific/Auckland" })).toEqual(["Wednesday 11 November"]);
    // A day with no time is that day everywhere.
    expect(itemNotes(item({ kind: "article", at: "2026-11-11" }), { ...WEEK, timeZone: "America/Los_Angeles" })).toEqual(["Went live on Wednesday 11 November"]);
    expect(itemNotes(item({ kind: "article", at: "2026-10-20T08:00:00.000Z", earlier: true }), WEEK)).toEqual(["Live since 20 October"]);
    expect(itemNotes(item({ kind: "article", at: null }), WEEK)).toEqual(["Live"]);
    expect(itemNotes(item({ kind: "journey", at: null, sent: 1200 }), WEEK)).toEqual(["1,200 emails that week"]);
    expect(itemNotes(item({ kind: "journey", sent: 1 }), WEEK)).toEqual(["1 email that week"]);
    expect(itemNotes(item({ kind: "journey", at: null, sent: 0, earlier: true }), WEEK)).toEqual(["Its emails went out before that week"]);
  });

  it("says what would make a count read wrong", () => {
    const post = item({ kind: "linkedin", at: "2026-11-12T09:01:00.000Z", code: "yg-7k2m9qab" });
    expect(itemNotes(post, WEEK)).toEqual(["Thursday 12 November"]);
    expect(itemNotes({ ...post, code: undefined }, WEEK)).toEqual(["Thursday 12 November", "It had no tagged link in it"]);
    expect(itemNotes({ ...post, unconfirmed: true }, WEEK)).toEqual(["Thursday 12 November", "LinkedIn never confirmed it, so it may not have gone out"]);
    expect(itemNotes({ ...post, kind: "x", unconfirmed: true }, WEEK)[1]).toBe("X never confirmed it, so it may not have gone out");
    // For an app's own event no post is ever counted, tagged or not.
    expect(itemNotes({ ...post, code: undefined }, { ...WEEK, number: { kind: "event", connectionId: "pcn_club", event: "workshop.booked" } })).toEqual(["Thursday 12 November"]);
    // Something done on the site can come of whatever carries a link, and an article or a journey isn't one that does.
    expect(itemNotes({ ...post, code: undefined }, ORDERS)).toEqual(["Thursday 12 November", W.noLink]);
    expect(["newsletter", "broadcast"].map((kind) => itemNotes(item({ kind: kind as WeekItem["kind"] }), ORDERS).at(-1))).toEqual([W.noLink, W.noLink]);
    expect([itemNotes(item({ code: "yg-7k2m9qab" }), ORDERS), itemNotes(item({ kind: "article" }), ORDERS), itemNotes(item({ kind: "journey", sent: 1 }), ORDERS)].flat()).not.toContain(W.noLink);
    vi.stubEnv("LINK_TAGS_ENABLED", "false");
    expect(itemNotes(item({}), ORDERS)).toEqual(["Tuesday 10 November"]);
    expect(countNotes(WEEK)).toEqual([]);
    expect(countNotes({ ...WEEK, source: "Stripe", countedFrom: "2026-11-11", toolZone: "UTC" })).toEqual(["Counted from Wednesday 11 November", "Stripe starts its days at midnight UTC"]);
    // Whose account it is comes after the tool, so its name is never made a possessive.
    expect(countNotes({ ...WEEK, source: "Stripe for Harbour Kiln Studios", toolZone: "UTC" })).toEqual(["Stripe for Harbour Kiln Studios starts its days at midnight UTC"]);
  });

  it("says when the last one was beside a week with none, so a site that stopped sending them isn't taken for a quiet one", () => {
    // Only of the days that were looked at: more can happen while the card is up, and that says nothing of the site.
    expect(countNotes({ ...ORDERS, value: 0, lastOn: "2026-10-22" })).toEqual(["The last one before that week was on Thursday 22 October. If you had any between then and Sunday 15 November, they didn't reach Google Analytics 4."]);
    expect(countNotes({ ...ORDERS, from: "2027-01-04", to: "2027-01-10", value: 0, lastOn: "2026-12-30" })).toEqual([
      "The last one before that week was on Wednesday 30 December 2026. If you had any between then and Sunday 10 January, they didn't reach Google Analytics 4.",
    ]);
    expect(countNotes({ ...ORDERS, value: 0, lastOn: null })).toEqual(["There were none in the 3 months before that week either. If you had any by Sunday 15 November, they didn't reach Google Analytics 4."]);
    // Where that couldn't be seen, nothing is said of it.
    expect(countNotes({ ...ORDERS, value: 0 })).toEqual([]);
    expect(countNotes({ ...ORDERS, inexact: true, toolZone: "America/New_York" })).toEqual(["Google Analytics 4 starts its days at midnight Eastern time", "Google Analytics 4 says this number isn't exact."]);
  });

  it("leaves what wasn't traced as the rest of the number, and gives no rest of one that can't be", () => {
    expect([untraced(WEEK), untraced({ value: 7, traced: 7 }), untraced({ value: 700, traced: null }), untraced({ value: null, traced: null })]).toEqual([12, 0, null, null]);
  });

  it("says how each count was seen, and with nobody seen only that", () => {
    const how = (number: ResultWeekDoc["number"], traced: number | null, items: WeekItem[] = [], value = 19) => howTraced({ number, value, traced, source: "Stripe", items });
    const [signups, event, payments]: ResultWeekDoc["number"][] = [{ kind: "signups" }, { kind: "event", connectionId: "pcn_club", event: "workshop.booked" }, { kind: "payments", connectionId: "dcn_stripe" }];
    expect([how(signups!, 3), how(event!, 3), how(payments!, null)]).toEqual([W.howSignups, W.howEvent, W.noTrace("Stripe")]);
    expect([how(signups!, 0), how(event!, 0)]).toEqual([W.noneSeen, W.noneSeen]);
    // In a week with none at all there is nobody to have come from anywhere.
    expect([how(signups!, 0, [], 0), how(event!, 0, [], 0)]).toEqual([W.howSignups, W.howEvent]);
    const action = ORDERS.number;
    expect([how(action, 3), how(action, 0), how(action, 0, [], 0)]).toEqual([W.howAction, W.noneSeen, W.howAction]);
    // Its tool would say, and that week couldn't: that isn't nobody seen.
    expect(howTraced({ ...ORDERS, traced: null })).toBe("We couldn't read what brought them from Google Analytics 4.");
  });

  it("speaks of links on a copy that tags none only for a week that was counted by them", () => {
    vi.stubEnv("LINK_TAGS_ENABLED", "false");
    const how = (items: WeekItem[]) => howTraced({ number: { kind: "signups" }, value: 19, traced: 3, source: "YouGrow", items });
    const article = item({ kind: "article", came: 3 });
    expect([how([article]), how([article, item({ kind: "linkedin", came: null })]), how([article, item({ kind: "journey", came: null })])]).toEqual([W.howArticles, W.howArticles, W.howArticles]);
    // Counted while links were tagged: a post's by its code, and a journey's by the one in its email.
    expect([how([item({ kind: "linkedin", came: 3, code: "yg-7k2m9qab" })]), how([item({ kind: "journey", came: 3 })])]).toEqual([W.howSignups, W.howSignups]);
    const orders = (items: WeekItem[]) => howTraced({ ...ORDERS, traced: 3, items });
    expect([orders([article]), orders([article, item({ kind: "journey", came: 1 })])]).toEqual([W.howActionArticles, W.howAction]);
  });

  it("names the tool, and since when, for every reason a week has no number", () => {
    const say = (why: MissingWhy, since: string | null = "2026-11-09T23:30:00.000Z") => missingInWords({ tool: "Stripe", why, since, href: "/x" }, "Europe/Berlin");
    expect(say("failed")).toBe("We couldn't read Stripe. It hasn't worked since 10 November.");
    expect(say("paused")).toBe("Stripe has been paused since 10 November.");
    // A tool connected again is a new connection, so the number doesn't come back by itself.
    expect(say("gone")).toBe("Stripe was disconnected on 10 November. If it's connected again, pick your number again.");
    const noLonger = "Stripe isn't connected any more. If it's connected again, pick your number again.";
    expect([say("failed", null), say("paused", null), say("gone", null), say("gone", "soon")]).toEqual(["We couldn't read Stripe.", "Stripe is paused.", noLonger, noLonger]);
    expect(say("not_shared")).toBe("Stripe isn't shared with your team and Vizzy.");
    expect(say("test_copy")).toBe("Stripe is marked as a test copy, so what happens in it isn't counted.");
    expect(say("never_sent")).toBe("Stripe hasn't sent this yet, so there's nothing to count.");
    expect(say("currency")).toBe("Stripe gave amounts in more than one currency, or in none, so they can't be added up.");
    expect(say("partial")).toBe("Stripe answered, but not with every day of the week.");
    expect(say("inexact")).toBe("Stripe gave none for that week and says that isn't exact, so we can't tell.");
    expect(say("brand_stopped")).toBe("Your brand was stopped for some of that week, so a count would be too low.");
    // Nobody at the brand can turn it on, so it says who can.
    expect(say("off")).toBe("This copy of YouGrow doesn't read this from Stripe just now. Whoever runs it can turn it on.");
  });

  it("says a week's own reason of the day it was looked at, as it may have been put right since", () => {
    const at = "2026-11-17T23:30:00.000Z";
    const say = (why: MissingWhy, since: string | null = null) => missingInWords({ tool: "Kiln Club", why, since, href: "/x", at }, "Europe/Berlin");
    // The day it was there, for somebody in Berlin.
    expect([say("failed", "2026-11-09T09:00:00.000Z"), say("failed")]).toEqual(["When we looked on 18 November, we couldn't read Kiln Club. It hadn't worked since 9 November.", "When we looked on 18 November, we couldn't read Kiln Club."]);
    expect([say("paused", "2026-11-12T09:00:00.000Z"), say("paused")]).toEqual(["When we looked on 18 November, Kiln Club had been paused since 12 November.", "When we looked on 18 November, Kiln Club was paused."]);
    expect(say("not_shared")).toBe("When we looked on 18 November, Kiln Club wasn't shared with your team and Vizzy.");
    expect(say("test_copy")).toBe("When we looked on 18 November, Kiln Club was marked as a test copy, so what happened in it wasn't counted.");
    expect(say("never_sent")).toBe("When we looked on 18 November, Kiln Club hadn't sent this yet, so there was nothing to count.");
    expect(say("off")).toBe("When we looked on 18 November, this copy of YouGrow wasn't reading this from Kiln Club. Whoever runs it can turn that on.");
    // These are of the week itself, or never change.
    expect([say("gone", "2026-11-09T09:00:00.000Z"), say("currency"), say("partial"), say("inexact"), say("brand_stopped")]).toEqual([
      "Kiln Club was disconnected on 9 November. If it's connected again, pick your number again.",
      "Kiln Club gave amounts in more than one currency, or in none, so they can't be added up.",
      "Kiln Club answered, but not with every day of the week.",
      "Kiln Club gave none for that week and says that isn't exact, so we can't tell.",
      "Your brand was stopped for some of that week, so a count would be too low.",
    ]);
    expect(say("failed", "2025-10-06T09:00:00.000Z")).toContain("since 6 October 2025.");
  });

  it("says what is to come", () => {
    const days = { from: "2026-11-09", to: "2026-11-15" };
    expect(nextInWords({ state: "counting", ...days }, "Europe/London")).toBe("We're counting the week of 9 to 15 November now. It shows here soon.");
    expect(nextInWords({ state: "first", ...days, on: "2026-11-18" }, "Europe/London")).toBe("Your first week ends on Sunday 15 November. It shows here on Wednesday 18 November.");
    expect(nextInWords({ state: "first", ...days, over: true, on: "2026-11-18" }, "Europe/London")).toBe("Your first week ended on Sunday 15 November. It shows here on Wednesday 18 November.");
    expect(nextInWords({ state: "waiting", ...days, again: "2026-11-19", missing: { tool: "Stripe", why: "failed", since: null, href: "/x", at: "2026-11-18T09:00:00.000Z" } }, "Europe/London")).toBe(
      "The week of 9 to 15 November isn't in yet. When we looked on 18 November, we couldn't read Stripe. We'll look again on Thursday 19 November.",
    );
    // Its number was read, so nobody is sent to put right a tool that works.
    const missing = { tool: "Google Analytics 4", why: "failed" as const, since: null, href: "/x", at: "2026-11-18T09:00:00.000Z" };
    expect(nextInWords({ state: "waiting", ...days, again: "2026-11-19", numberIn: true, missing }, "Europe/London")).toBe(
      "The week of 9 to 15 November isn't in yet. Google Analytics 4 gave the number, but not what brought it. We'll look again on Thursday 19 November.",
    );
  });
});
