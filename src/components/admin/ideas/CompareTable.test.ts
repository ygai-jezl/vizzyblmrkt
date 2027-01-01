import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { ComparedIdea } from "@/lib/ideas/compare";
import { loadComparison } from "@/lib/ideas/compare";
import { AFTER, buys, joins, seedIdea, seedShop, SHOP, THIMBLE } from "@/lib/ideas/testing/thimble";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { CompareTable, sinceLine } from "./CompareTable";

const col = (over: Partial<ComparedIdea>): ComparedIdea => ({
  id: "team-spaces",
  name: "Team spaces",
  idea: {},
  archived: false,
  handedOffTo: null,
  funnel: { waitlisted: 0, verified: 0, invited: 0, signedUp: 0, activated: 0 },
  own: null,
  ...over,
});
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

// The table shows a date's year when it isn't this one, so the clock stops in these dates' year.
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-11-25T09:00:00.000Z"), toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the compare table", () => {
  let html = "";
  beforeEach(() => {
    html = renderToStaticMarkup(
      createElement(CompareTable, {
        columns: [
          col({ idea: { status: "testing", statusAt: "2026-11-18T10:00:00.000Z", hypothesis: "Teams pay." }, funnel: { waitlisted: 684, verified: 602, invited: 150, signedUp: 61, activated: 38 } }),
          col({ id: "weekly-digest", name: "Weekly digest email", idea: { status: "launched", statusAt: "2026-11-10T10:00:00.000Z" }, handedOffTo: "Lumen app" }),
        ],
      }),
    );
  });

  it("has a row each for status, hypothesis, outcome and the five numbers, each against its own waitlist", () => {
    const t = text(html);
    for (const label of ["Status", "Hypothesis", "Outcome", "Waitlisted", "Verified", "Invited", "Signed up", "Activated"]) expect(t).toContain(label);
    expect(t).toContain("Since 18 Nov.");
    expect(t).toContain("Since 10 Nov. Handed off to Lumen app.");
    expect(t).toContain("88% of waitlisted");
    expect(t).toContain("25% of verified");
    expect(t).toContain("Nobody yet");
    expect(t).toContain("None yet.");
    expect(html).toContain('href="/admin/launches/weekly-digest"');
    expect(t).not.toMatch(/referr/i);
  });

  it("keeps house style", () => {
    expect(dashesIn(text(html))).toEqual([]);
    expect(aiTellsIn(text(html))).toEqual([]);
  });

  it("says ideas with the words on, and launches without them", () => {
    const columns = [col({}), col({ id: "offline-mode", name: "Offline mode" })];
    const on = text(renderToStaticMarkup(createElement(CompareTable, { columns, ideas: true })));
    expect(on).toContain("All ideas");
    expect(on).toContain("Compare ideas");
    expect(on).toContain("Each bar is against that idea's own waitlist. Ideas marked Just a list are left out.");
    expect(on).toContain("Pick other ideas");
    expect(on).not.toMatch(/\blaunch/i);
    expect(text(html)).toContain("Compare launches");
    expect(dashesIn(on)).toEqual([]);
  });

  it("says when a launch has no status yet", () => {
    expect(sinceLine(col({}))).toBe("No status yet.");
  });
});

describe("each idea on its own terms (IDEA_SIGNALS_ENABLED)", () => {
  const GROOM = {
    run: "service",
    price: "£38 a visit",
    yes: { count: 10, words: "people book", step: "st_cccccccc" },
    then: [
      { id: "st_cccccccc", label: "Booked", counts: { kind: "event", connectionId: SHOP, event: "groom.booked", times: 1 } },
      { id: "st_dddddddd", label: "Came back" },
    ],
  };
  let db: FakeFirestore;
  const table = async (...ids: string[]) => {
    const columns = await loadComparison(THIMBLE, ids, db);
    const page = text(renderToStaticMarkup(createElement(CompareTable, { columns, ideas: true })));
    // The table's own words, a row at a time.
    const row = (name: string) => {
      const html = renderToStaticMarkup(createElement(CompareTable, { columns, ideas: true }));
      return (html.match(/<tr>.*?<\/tr>/g) ?? []).map((r) => (r.match(/<t[hd].*?<\/t[hd]>/g) ?? []).map(text)).find((r) => r[0] === name)?.slice(1);
    };
    return { page, row };
  };

  beforeEach(() => {
    for (const key of ["LAUNCH_IDEAS_ENABLED", "IDEA_OFFER_ENABLED", "IDEA_SIGNALS_ENABLED"]) vi.stubEnv(key, "true");
    db = new FakeFirestore();
    seedShop(db);
    seedIdea(db);
    for (const n of ["ash", "bea", "cal", "dev"]) joins(db, n);
    buys(db, "ash", 2);
    buys(db, "fay", 1);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("puts biscuits beside a groomer, with no noughts for an app neither has", async () => {
    seedIdea(db, "dog-grooming", { waitlistName: "Mobile dog grooming", idea: { status: "testing", offer: GROOM } });
    joins(db, "ivy", {}, "dog-grooming");
    joins(db, "joe", { verified: false, status: "unverified" }, "dog-grooming");
    buys(db, "ivy", 1, {}, "groom.booked");
    const { page, row } = await table("dog-biscuits", "dog-grooming");
    expect(page).toContain("Side by side, each on its own steps, its own yes and what it costs.");
    expect(row("Waitlisted")).toEqual(["4", "2"]);
    expect(row("Verified")).toEqual(["4 100% of waitlisted", "1 50% of waitlisted"]);
    expect(row("Then")).toEqual(["1 Ordered 25% of waitlisted. 1 more found you another way. 1 Ordered again 100% of ordered", "1 Booked 50% of waitlisted Not counted Came back Nobody has picked what this counts yet."]);
    expect(row("A yes is")).toEqual(["2 of 30 30 people order a box", "1 of 10 10 people book"]);
    expect(row("What it costs")).toEqual(["£12 a box", "£38 a visit"]);
    for (const gone of ["Invited", "Signed up", "Activated"]) expect(row(gone), gone).toBeUndefined();
    expect(page).not.toContain("Activated");
    expect([dashesIn(page), aiTellsIn(page)]).toEqual([[], []]);
  });

  it("says what each Overview says of its count", async () => {
    seedIdea(db, "treats", { waitlistName: "Organic dog treats" });
    db.seed("connection_diagnostics", SHOP, { tenantId: THIMBLE.tenantId, connectionId: SHOP, observedEvents: { "biscuits.ordered": { firstAt: AFTER, lastAt: AFTER, count: 1 } } });
    const { row } = await table("dog-biscuits", "treats");
    const [biscuits, treats] = row("Then")!;
    expect(biscuits).toContain("Organic dog treats counts Biscuits ordered too.");
    expect(treats).toContain("Vegan dog biscuits counts Biscuits ordered too.");
    for (const column of [biscuits, treats]) expect(column).toContain("Thimble shop first told us about “Biscuits ordered” on");
  });

  it("puts an app beside a shop, and one that hasn't said what it counts", async () => {
    seedIdea(db, "walk-planner", { idea: { offer: { run: "app", yes: { count: 50, words: "people plan a walk" }, then: [{ id: "st_eeeeeeee", label: "Signed up" }, { id: "st_ffffffff", label: "Activated" }] } } });
    seedIdea(db, "older-app", { idea: { status: "testing" } });
    seedIdea(db, "dog-shirts", { idea: { offer: { run: "shop" } } });
    for (const [campaignId, n] of [["walk-planner", 4], ["older-app", 2]] as const)
      for (let i = 0; i < n; i++) {
        const signedUp = i < n / 2;
        if (signedUp) buys(db, `walker-${i}`, 0);
        db.seed("invites", `inv_${campaignId}_${i}`, { tenantId: THIMBLE.tenantId, campaignId, invited: true, signedUp, activated: false, productUserId: signedUp ? `pu_walker-${i}` : null });
      }
    joins(db, "kit", {}, "walk-planner");
    const { row } = await table("walk-planner", "dog-biscuits", "older-app", "dog-shirts");
    expect(row("Then")).toEqual([
      "4 Invited 100% of waitlisted 2 Signed up 50% of invited 0 Activated 0% of signed up",
      "1 Ordered 25% of waitlisted. 1 more found you another way. 1 Ordered again 100% of ordered",
      "2 Invited 1 Signed up 50% of invited 0 Activated 0% of signed up",
      "No steps yet.",
    ]);
    expect(row("A yes is")).toEqual(["2 of 50 50 people plan a walk Counts the people you invited. Nobody has picked which step is your yes, so this goes by the first.", "2 of 30 30 people order a box", "Not said yet.", "Not said yet."]);
    expect(row("What it costs")).toEqual(["Not said yet.", "£12 a box", "Not said yet.", "Not said yet."]);
  });

  it("is as it was with the switch off", async () => {
    vi.stubEnv("IDEA_SIGNALS_ENABLED", "");
    seedIdea(db, "dog-shirts");
    const { page, row } = await table("dog-biscuits", "dog-shirts");
    expect(row("Activated")).toEqual(["0 Nobody yet", "0 Nobody yet"]);
    expect(row("Then")).toBeUndefined();
    expect(page).not.toContain("£12 a box");
    expect(page).toContain("Side by side, from the waitlist to people using what you built.");
  });
});
