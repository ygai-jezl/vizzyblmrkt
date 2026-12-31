import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WeekItem } from "@/lib/results/cameFrom";
import type { ResultView } from "@/lib/results/view";
import { weekOf } from "@/lib/results/week";
import { RESULT_WORDS as W } from "@/lib/results/words";
import type { ResultWeekDoc } from "@/lib/types/resultWeek";

/** What we did, what moved: a week in full, a first week with nothing yet, a week with its tool missing, and too few to judge. */
const h = vi.hoisted(() => ({ shell: { ask: vi.fn() } as { ask: (text: string) => void } | null }));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never) }));
vi.mock("../nav/ShellProvider", () => ({ useShell: () => h.shell }));

const { ResultCard } = await import("./ResultCard");

const NUMBER = { kind: "signups" as const };
/** A post with a tagged link in it, unless it is something that never has one. */
const item = (id: string, came: number | null, over: Partial<WeekItem> = {}): WeekItem => ({ kind: "linkedin", id, title: id, at: "2026-11-12T09:01:00.000Z", ...(over.kind === "article" || over.kind === "journey" ? {} : { code: "yg-7k2m9qab" }), came, ...over });
const WEEK: ResultWeekDoc = {
  id: "rw_1", tenantId: "ten_kiln", week: "2026-W46", from: "2026-11-09", to: "2026-11-15", timeZone: "Europe/London",
  number: NUMBER, name: "Waitlist sign-ups", source: "YouGrow", state: "kept", waits: 0, retryAt: null, value: 19, missing: null,
  items: [
    item("Mugs for winter", null, { kind: "newsletter", at: "2026-11-10T09:00:00.000Z", sent: 212 }),
    item("A team day in clay", 6),
    item("Glaze week", 0, { at: "2026-11-13T09:00:00.000Z" }),
    item("What to wear to your first class", 1, { kind: "article", at: "2026-11-03T08:00:00.000Z", earlier: true }),
  ],
  traced: 7, more: null, capped: false, createdAt: "2026-11-18T09:00:00.000Z", updatedAt: "2026-11-18T09:00:00.000Z",
};
const VIEW: ResultView = {
  pick: { number: NUMBER, name: "Waitlist sign-ups", source: "YouGrow", at: "2026-10-05T09:00:00.000Z" },
  timeZone: "Europe/London",
  week: WEEK,
  change: 5,
  weeks: [["2026-W44", 3], ["2026-W45", 14], ["2026-W46", 19]].map(([week, value]) => ({ week: week as string, from: weekOf(week as string, "Europe/London").from, value: value as number })),
  currency: null,
  next: null,
};
const MISSING = { tool: "Stripe", why: "failed" as const, since: "2026-11-09T10:00:00.000Z", href: "/admin/account/connections/dcn_stripe", at: "2026-11-18T09:00:00.000Z" };
const COUNTING = { state: "counting" as const, from: "2026-11-16", to: "2026-11-22" };

const html = (over: Partial<ResultView> = {}, week: Partial<ResultWeekDoc> = {}, isAdmin = true, children?: ReactNode) => {
  const view = { ...VIEW, ...over };
  return renderToStaticMarkup(createElement(ResultCard, { view: view.week ? { ...view, week: { ...view.week, ...week } } : view, isAdmin }, children));
};
/** The card as somebody reads it: each piece of text on a line of its own. */
const lines = (markup: string) => markup.replace(/<[^>]+>/g, "\n").replaceAll("&#x27;", "'").replaceAll("&quot;", '"').split("\n").map((l) => l.trim()).filter(Boolean);
const read = (...args: Parameters<typeof html>) => lines(html(...args));
/** Each week's words, and how tall its bar is: a line for a week of 0, null for no bar. */
const bars = (markup: string) => [...markup.matchAll(/<span title="([^"]+)"[^>]*>(?:<span class="([^"]*)"(?: style="height:([\d.]+)%")?)?/g)].map((m) => [m[1], m[3] ? Number(m[3]) : m[2]?.split(" ").includes("h-px") ? "a line" : null]);

beforeEach(() => {
  h.shell = { ask: vi.fn() };
  vi.stubEnv("LINK_TAGS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("a week", () => {
  it("says the number, how it moved, what went out, what came from each and what can't be traced", () => {
    expect(read()).toEqual([
      "What we did, what moved", "9 to 15 November",
      "19", "Waitlist sign-ups", "5 more than the week before",
      "26 October", "9 November",
      "Show as a table", "Week of", "Waitlist sign-ups", "26 October", "3", "2 November", "14", "9 November", "19",
      "What went out", "Waitlist sign-ups",
      "Newsletter: Mugs for winter", "Tuesday 10 November, to 212 people",
      "LinkedIn post: A team day in clay", "Thursday 12 November", "6",
      "LinkedIn post: Glaze week", "Friday 13 November", "None traced",
      "Article: What to wear to your first class", "Live since 3 November", "1",
      "We can't trace the rest", "They came another way or later, or we couldn't see how", "12",
      "Came from it: 7", `${W.howSignups} ${W.cantTell}`,
      "Ask Vizzy what to do next", "Change the number",
    ]);
  });

  it("draws a bar a week, tall by its number, with a line for a week of 0, the figure on each and none for a week with no number", () => {
    const weeks = [{ ...VIEW.weeks[0]!, value: null }, { ...VIEW.weeks[1]!, value: 0 }, { ...VIEW.weeks[1]!, week: "2026-W45b", value: 1 }, { ...VIEW.weeks[2]!, value: 100 }];
    expect(bars(html({ weeks }))).toEqual([
      ["Week of 26 October: No number for this week", null],
      ["Week of 2 November: 0", "a line"],
      // A small one is still seen.
      ["Week of 2 November: 1", 3],
      ["Week of 9 November: 100", 100],
    ]);
    expect(html({ weeks })).toContain('role="img" aria-label="Waitlist sign-ups, 26 October to 9 November"');
    // One bar with nothing beside it says no more than the number does.
    expect(html({ weeks: [weeks[0]!, weeks[3]!] })).not.toContain("<figure");
  });

  it("shows the one week before it when it has no number itself, and nothing when none has", () => {
    const [, before, shown] = VIEW.weeks;
    const missing = { value: null, traced: null, missing: MISSING };
    expect(read({ change: null, weeks: [{ ...before!, value: 700 }, { ...shown!, value: null }] }, missing)).toEqual(expect.arrayContaining(["2 November", "700"]));
    expect(html({ change: null, weeks: [{ ...before!, value: null }, { ...shown!, value: null }] }, missing)).not.toContain("<figure");
  });

  it("is in money when the number is", () => {
    const said = read(
      { pick: { ...VIEW.pick, name: "Payments taken", source: "Stripe" }, change: -120, currency: "GBP", weeks: VIEW.weeks.map((w) => ({ ...w, currency: "GBP" })) },
      { number: { kind: "payments", connectionId: "dcn_stripe" }, currency: "GBP", source: "Stripe", value: 700, traced: null, toolZone: "UTC", items: [item("A team day in clay", null)] },
    );
    expect(said).toEqual(expect.arrayContaining(["£700", "Payments taken", "£120 less than the week before", "Stripe starts its days at midnight UTC", "£3", W.noTrace("Stripe")]));
    // Nothing is counted beside what went out, so nothing says whose counts they are, or that there is a rest.
    expect(said.slice(said.indexOf(W.wentOut), said.indexOf(W.wentOut) + 4)).toEqual(["What went out", "LinkedIn post: A team day in clay", "Thursday 12 November", W.noTrace("Stripe")]);
    expect(said.join(" ")).not.toMatch(/trace the rest|trace these|Came from it/);
  });

  it("still has the weeks before it when it has no number itself, and says one in other money without a bar", () => {
    const [first, second, third] = VIEW.weeks;
    const weeks = [{ ...first!, value: 900, currency: "USD" }, { ...first!, week: "2026-W44b", value: 820, currency: "GBP" }, { ...second!, value: 410, currency: "GBP" }, { ...third!, value: null }];
    expect(bars(html({ currency: "GBP", weeks }, { value: null, missing: MISSING }))).toEqual([
      ["Week of 26 October: US$900", null],
      ["Week of 26 October: £820", 100],
      ["Week of 2 November: £410", 50],
      ["Week of 9 November: No number for this week", null],
    ]);
  });

  it("says of an earlier week that it was only counted from part way through, wherever it is listed", () => {
    const weeks = [{ ...VIEW.weeks[1]!, countedFrom: "2026-11-05" }, VIEW.weeks[2]!];
    const markup = html({ weeks });
    expect(bars(markup)[0]![0]).toBe("Week of 2 November: 14. Counted from Thursday 5 November");
    expect(lines(markup)).toContain("2 November. Counted from Thursday 5 November");
  });

  it("says when it was only counted from part way through, and when there was more than could be read", () => {
    expect(read({ change: null }, { countedFrom: "2026-11-11", capped: true })).toEqual(expect.arrayContaining(["Counted from Wednesday 11 November", W.capped]));
    expect(read().join(" ")).not.toContain(W.capped);
  });

  it("says which way an app's action was traced", () => {
    const said = read({}, { number: { kind: "event", connectionId: "pcn_club", event: "workshop.booked" } }).join(" ");
    expect(said).toContain(W.howEvent);
    expect(said).not.toContain(W.howSignups);
    // One person's second booking didn't come another way.
    expect(said).toContain("We can't trace the rest They came another way or later, did it more than once, or we couldn't see how");
  });

  it("says how something done on the site was traced, and when what brought it couldn't be read", () => {
    const number = { kind: "action" as const, connectionId: "dcn_site", action: "order_placed" };
    const site = { number, name: "Order placed", source: "Google Analytics 4" };
    const pick = { pick: { ...site, at: VIEW.pick.at } };
    // Each time counts on both sides, so the rest is no second time.
    expect(read(pick, site)).toEqual(expect.arrayContaining(["19", "Order placed", "Came from it: 7", `${W.howAction} ${W.cantTell}`, W.rest, W.restWhy, "12"]));
    const untold = read(pick, { ...site, traced: null, items: [item("A team day in clay", null)] });
    expect(untold.slice(untold.indexOf(W.wentOut), untold.indexOf(W.wentOut) + 4)).toEqual([W.wentOut, "LinkedIn post: A team day in clay", "Thursday 12 November", W.notTraced("Google Analytics 4")]);
    expect(untold).toContain("19");
    expect(untold.join(" ")).not.toMatch(/trace the rest|Came from it|No number/);
    // A site that stopped sending them looks like a week with none.
    expect(read(pick, { ...site, value: 0, traced: 0, lastOn: "2026-10-22" })).toEqual(expect.arrayContaining(["0", W.lastOne("Thursday 22 October", "Sunday 15 November", "Google Analytics 4")]));
  });

  it("says when a number, or what brought it, isn't exact, on the week shown and on any before it", () => {
    const GA = "Google Analytics 4";
    const site = { number: { kind: "action" as const, connectionId: "dcn_site", action: "order_placed" }, name: "Order placed", source: GA };
    const about = [{ ...VIEW.weeks[0]!, value: 1240, inexact: true as const }, VIEW.weeks[1]!, { ...VIEW.weeks[2]!, inexact: true as const }];
    const markup = html({ change: null, weeks: about }, { ...site, inexact: true, inexactTrace: true, traced: 7, items: [item("A team day in clay", 7), item("Glaze week", null)] });
    const said = lines(markup);
    expect(said).toEqual(expect.arrayContaining(["19", W.inexact(GA), "Came from it: 7", W.inexactTrace(GA)]));
    // Each week says it of itself, in the table and on its bar.
    expect(said.join("|")).toContain("|26 October|About 1,240|2 November|14|9 November|About 19|");
    expect(bars(markup).map(([label]) => label)).toEqual(["Week of 26 October: About 1,240", "Week of 2 November: 14", "Week of 9 November: About 19"]);
    // None traced is never said when some may be missing.
    expect(said.join(" ")).not.toContain(W.noneTraced);
    expect(read({}, site).join(" ")).not.toMatch(/About|isn't exact/);
  });

  it("speaks of no tagged link on a copy that doesn't tag them", () => {
    const untagged = [item("A team day in clay", null, { code: undefined }), item("What to wear", 6, { kind: "article", at: "2026-11-10T09:00:00.000Z" })];
    expect(read({}, { traced: 6, items: untagged })).toEqual(expect.arrayContaining(["Thursday 12 November. It had no tagged link in it", `${W.howSignups} ${W.cantTell}`]));
    vi.stubEnv("LINK_TAGS_ENABLED", "false");
    expect(read({}, { traced: 6, items: untagged })).toEqual(expect.arrayContaining(["Thursday 12 November", `People who signed up from your article. ${W.cantTell}`]));
    expect(read({}, { traced: 6, items: untagged }).join(" ")).not.toMatch(/tagged|your link/);
    // A week counted while they were tagged is still explained by them.
    expect(read().join(" ")).toContain(W.howSignups);
  });

  it("says that a blank beside something means we can't tell, and only where there is one", () => {
    expect(read().join(" ")).toContain(W.cantTell);
    expect(read({}, { traced: 6, items: [item("A team day in clay", 6), item("Glaze week", 0)] }).join(" ")).not.toContain(W.cantTell);
    // Payments say why of all of them at once.
    expect(read({}, { number: { kind: "payments", connectionId: "dcn_stripe" }, source: "Stripe", traced: null, items: [item("A team day in clay", null)] }).join(" ")).not.toContain(W.cantTell);
  });
});

describe("too few to judge", () => {
  it("says so under five, and not from five", () => {
    expect(read({}, { traced: 4 })).toContain(`${W.howSignups} ${W.tooFew} ${W.cantTell}`);
    expect(read({}, { traced: 5 }).join(" ")).not.toContain(W.tooFew);
  });

  it("says that nobody was seen to come, with no total and no rest, and never that nothing brought anybody", () => {
    const untagged = [item("A team day in clay", null, { code: undefined }), item("Mugs for winter", null, { kind: "newsletter", code: undefined, sent: 212 })];
    for (const number of [NUMBER, { kind: "event" as const, connectionId: "pcn_club", event: "workshop.booked" }]) {
      // Beside a post that somebody could have been traced to, it is said there too.
      const seen = read({}, { number, traced: 0, items: [item("Glaze week", 0)] });
      expect(seen.slice(seen.indexOf("LinkedIn post: Glaze week"))).toEqual(["LinkedIn post: Glaze week", "Thursday 12 November", "None traced", `${W.noneSeen} ${W.tooFew}`, "Ask Vizzy what to do next", "Change the number"]);
      expect(seen[seen.indexOf(W.wentOut) + 1]).toBe("Waitlist sign-ups");
      const unseen = read({}, { number, traced: 0, items: untagged });
      expect(unseen.slice(unseen.indexOf("Newsletter: Mugs for winter"))).toEqual(["Newsletter: Mugs for winter", "Thursday 12 November, to 212 people", `${W.noneSeen} ${W.tooFew}`, "Ask Vizzy what to do next", "Change the number"]);
      // With no figure beside anything, nothing says whose figures they are.
      expect(unseen[unseen.indexOf(W.wentOut) + 1]).toBe("LinkedIn post: A team day in clay");
      for (const said of [seen, unseen]) expect(said.join(" ")).not.toMatch(/Came from it|can't trace the rest|came another way|Where there's no number/);
    }
  });

  it("says nothing about a rest there isn't", () => {
    expect(read({}, { value: 7 }).join(" ")).not.toMatch(/can't trace/);
  });

  it("says of a week of 0 that none came from any of it, whatever could be seen", () => {
    const said = read({ change: null }, { value: 0, traced: 0, items: [item("Glaze week", 0), item("Mugs for winter", 0, { kind: "newsletter", code: undefined, sent: 212 })] });
    expect(said.slice(said.indexOf(W.wentOut))).toEqual([
      W.wentOut, "Waitlist sign-ups",
      "LinkedIn post: Glaze week", "Thursday 12 November", "None traced",
      "Newsletter: Mugs for winter", "Thursday 12 November, to 212 people", "None traced",
      "Came from it: 0", `${W.howSignups} ${W.tooFew}`,
      "Ask Vizzy what to do next", "Change the number",
    ]);
  });

  it("judges nothing in a week we saw nothing go out", () => {
    const said = read({}, { traced: 0, items: [] });
    expect(said.slice(said.indexOf(W.wentOut))).toEqual([W.wentOut, W.nothingOut, "Ask Vizzy what to do next", "Change the number"]);
    // They may have put something up by hand.
    expect(W.nothingOut).toBe("We didn't see anything go out that week.");
  });
});

describe("a long week", () => {
  const many = Array.from({ length: 12 }, (_, i) => item(`Post ${i + 1}`, i === 10 ? 4 : i === 2 ? 1 : 0));

  it("keeps what brought something in view, in the order it went out, and folds the rest", () => {
    const [view, folded] = html({}, { items: many }).split("Show 4 more");
    expect(lines(view!).filter((l) => l.startsWith("LinkedIn post"))).toEqual([1, 2, 3, 4, 5, 6, 7, 11].map((n) => `LinkedIn post: Post ${n}`));
    expect(lines(folded!).filter((l) => l.startsWith("LinkedIn post"))).toEqual([8, 9, 10, 12].map((n) => `LinkedIn post: Post ${n}`));
    expect(html({}, { items: many.slice(0, 8) })).not.toMatch(/Show \d/);
  });

  it("says how many there was no room to keep, and what came from them", () => {
    const said = read({}, { more: { things: 1200, came: 2 } });
    expect(said.slice(said.indexOf("1,200 more that there was no room for")).slice(0, 2)).toEqual(["1,200 more that there was no room for", "2"]);
    const none = read({}, { more: { things: 3, came: 0 } });
    expect(none.slice(none.indexOf("3 more that there was no room for")).slice(0, 2)).toEqual(["3 more that there was no room for", "We can't trace the rest"]);
  });
});

describe("a week with no number", () => {
  it("names the tool and since when, points to where to look, and never shows a zero", () => {
    const markup = html({ change: null }, { value: null, traced: null, missing: MISSING, items: [item("A team day in clay", null)] });
    const said = lines(markup);
    expect(said).toContain("No number for this week. When we looked on 18 November, we couldn't read Stripe. It hadn't worked since 9 November.");
    expect(markup).toContain('<a href="/admin/account/connections/dcn_stripe"');
    expect(said.slice(0, 3)).toEqual(["What we did, what moved", "9 to 15 November", "Waitlist sign-ups"]);
    expect(said).toContain("LinkedIn post: A team day in clay");
    // Its own bar aside: that week has none, and the others are still there.
    expect(said.join(" ")).not.toMatch(/Came from it|can't trace|doesn't say which link|None traced|didn't see anyone come|too few|Where there's no number|People who/);
  });

  it("has nowhere to send anybody when the brand was stopped, as nothing can put that right", () => {
    const markup = html({ change: null }, { value: null, traced: null, missing: { tool: "YouGrow", why: "brand_stopped", since: null, href: null, at: MISSING.at }, items: [] });
    expect(lines(markup).join(" ")).toContain("Your brand was stopped for some of that week, so a count would be too low.");
    expect(markup).not.toContain(W.checkTool);
  });

  it("has nowhere to send anybody when nobody here can put it right", () => {
    const GA = "Google Analytics 4";
    for (const [why, said] of [["inexact", `${GA} gave none for that week and says that isn't exact, so we can't tell.`], ["off", `When we looked on 18 November, this copy of YouGrow wasn't reading this from ${GA}. Whoever runs it can turn that on.`]] as const) {
      const markup = html({ change: null }, { value: null, traced: null, missing: { tool: GA, why, since: null, href: null, at: MISSING.at }, items: [] });
      expect(lines(markup).join(" ")).toContain(said);
      expect(markup).not.toContain(W.checkTool);
      expect(markup).not.toContain("/admin/account/connections");
    }
  });

  it("is also said of the newest week, over the one that is in", () => {
    const next = { state: "waiting" as const, from: "2026-11-16", to: "2026-11-22", missing: { ...MISSING, at: "2026-11-25T09:00:00.000Z" }, again: "2026-11-26" };
    expect(read({ next })[2]).toBe("The week of 16 to 22 November isn't in yet. When we looked on 25 November, we couldn't read Stripe. It hadn't worked since 9 November. We'll look again on Thursday 26 November.");
    expect(read({ next })).toContain("19");
  });
});

describe("before the first week", () => {
  it("says what was picked, and when the first week shows", () => {
    const first = { state: "first" as const, from: "2026-11-16", to: "2026-11-22", on: "2026-11-25" };
    expect(read({ week: null, weeks: [], change: null, next: first })).toEqual([
      "What we did, what moved",
      "Waitlist sign-ups",
      "Your first week ends on Sunday 22 November. It shows here on Wednesday 25 November.",
      "Change the number",
    ]);
    expect(read({ week: null, weeks: [], change: null, next: COUNTING })[2]).toBe("We're counting the week of 16 to 22 November now. It shows here soon.");
  });
});

describe("who it is for", () => {
  it("lets only an admin change the number", () => {
    expect(html()).toContain('href="/admin/analytics?number=change"');
    expect(html({}, {}, false)).not.toContain("number=change");
    expect(html({ week: null, weeks: [], next: COUNTING }, {}, false)).not.toContain("number=change");
  });

  it("has no question for Vizzy where there is no chat beside the page", () => {
    h.shell = null;
    expect(read()).not.toContain(W.ask);
  });

  it("has the tick in it when it is given one, before the first week too", () => {
    const tick = createElement("p", null, "The tick");
    expect(read({}, {}, true, tick)).toContain("The tick");
    expect(read({ week: null, weeks: [], next: COUNTING }, {}, true, tick)).toContain("The tick");
  });
});
