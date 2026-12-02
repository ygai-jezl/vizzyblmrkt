import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { PublisherDetail as Detail, PublisherSummary } from "@/lib/publishers/view";
import { NO_FEED_MESSAGE, PROBLEM_TEXT } from "@/lib/publishers/words";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
const { PublishersPage, monthLine } = await import("./PublishersPage");
const { PublisherDetail } = await import("./PublisherDetail");

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const ONE: PublisherSummary = {
  id: "pub_abcdef123456",
  name: "The Health Desk",
  address: "https://www.health-desk.example/running/",
  site: "health-desk.example",
  status: "watching",
  statusText: "Watching",
  problem: null,
  problemText: null,
  learning: null,
  feedUrl: "https://www.health-desk.example/running/feed/",
  feedKind: "feed",
  readThroughGoogle: null,
  postsThisMonth: 1,
  onSubjectsThisMonth: 0,
  pendingThisMonth: 0,
  unsortable: 0,
  lastCheckAt: "2026-12-02T06:10:00Z",
  nextCheckAt: "2026-12-03T06:10:00Z",
};
const STUCK: PublisherSummary = { ...ONE, id: "pub_bbbbbbbbbbbb", name: "Stride Notes", status: "needs_you", statusText: "Needs you", problem: "no_feed", problemText: NO_FEED_MESSAGE, lastCheckAt: null, postsThisMonth: 0 };

describe("the Publishers tab", () => {
  it("says honestly when our side failed, and how many posts were too many to sort", () => {
    const html = text(
      renderToStaticMarkup(
        createElement(PublishersPage, {
          initial: [{ ...ONE, problem: "check_failed", problemText: PROBLEM_TEXT.check_failed, unsortable: 3 }],
          canEdit: true,
        }),
      ),
    );
    expect(html).toContain("Something went wrong on our side while checking this publisher. We'll try again.");
    expect(html).toContain("3 older posts came in too many at once to sort, so they don't count toward your subjects.");
    expect(html).not.toContain("Try again</");
  });

  it("reads its list itself when the page opened on another tab", () => {
    expect(text(renderToStaticMarkup(createElement(PublishersPage, { initial: null, canEdit: true })))).toContain("Loading publishers");
  });

  it("lists each publisher with its month, and a needs you row with Try again for admins", () => {
    const admin = text(renderToStaticMarkup(createElement(PublishersPage, { initial: [ONE, STUCK], canEdit: true })));
    expect(admin).toContain("Its address");
    expect(admin).toContain("This month: 1 post, 0 on your subjects");
    expect(admin).toContain(NO_FEED_MESSAGE);
    expect(admin).toContain("Try again");
    expect(admin).toContain("Not checked yet");
    const member = text(renderToStaticMarkup(createElement(PublishersPage, { initial: [ONE, STUCK], canEdit: false })));
    expect(member).not.toContain("Its address");
    expect(member).not.toContain("Try again");
    expect(text(renderToStaticMarkup(createElement(PublishersPage, { initial: [], canEdit: true })))).toContain("No publishers yet.");
  });

  it("says how many the plan watches, stops Watch when full, and keeps to house style", () => {
    const full = text(renderToStaticMarkup(createElement(PublishersPage, { initial: [ONE, STUCK], canEdit: true, watchLimit: { limit: 2, from: "plan" }, signalLine: "Moving fast and new themes need 3 publishers. Your plan watches 2." })));
    expect(full).toContain("Watching 2 of 2 on your plan");
    expect(full).toContain("You're watching 2 publishers, the most your plan allows.");
    expect(full).toContain("Moving fast and new themes need 3 publishers. Your plan watches 2.");
    // No plan limit: no count line, as competitors read.
    expect(text(renderToStaticMarkup(createElement(PublishersPage, { initial: [ONE], canEdit: true })))).not.toContain("Watching 1 of");
    expect(monthLine({ postsThisMonth: 212, onSubjectsThisMonth: 14, pendingThisMonth: 30 })).toBe("This month: 212 posts, 14 on your subjects, 30 not sorted by subject yet");
    for (const html of [full, monthLine({ postsThisMonth: 212, onSubjectsThisMonth: 14, pendingThisMonth: 3 })]) {
      expect(dashesIn(html)).toEqual([]);
      expect(aiTellsIn(html)).toEqual([]);
    }
  });
});

describe("a publisher's page", () => {
  const DETAIL: Detail = {
    ...ONE,
    postsThisMonth: 212,
    onSubjectsThisMonth: 14,
    learning: "learning, 12 days left",
    topSubjects: [{ id: "sub_runs01", name: "Running", posts: 9 }],
    latest: [
      { hash: "0123456789abcdef", day: "2026-12-01", title: "Running after 50: what the research says", url: "https://www.health-desk.example/running/knees", subjects: ["Running", "Knee pain"] },
      { hash: "0123456789abcdee", day: "2026-12-01", title: "Hill sprints", url: "https://www.health-desk.example/running/hills", subjects: null },
    ],
  };

  it("shows the month, its top subjects and latest posts linked to each post, and the settings for admins", () => {
    const admin = text(renderToStaticMarkup(createElement(PublisherDetail, { initial: DETAIL, canEdit: true })));
    expect(admin).toContain("This month: 212 posts, 14 on your subjects");
    expect(admin).toContain("Running · 9");
    expect(admin).toContain("Running after 50: what the research says");
    expect(admin).toContain("On: Running, Knee pain");
    expect(admin).toContain("Not sorted by subject yet.");
    expect(admin).toContain("learning, 12 days left");
    for (const label of ["Rename", "Change the address", "Check now", "Pause", "Stop watching"]) expect(admin).toContain(label);
    const raw = renderToStaticMarkup(createElement(PublisherDetail, { initial: DETAIL, canEdit: false }));
    expect(raw).toContain('href="https://www.health-desk.example/running/knees"');
    expect(raw).toContain('rel="noopener noreferrer nofollow"');
    expect(text(raw)).not.toContain("Stop watching");
    expect(dashesIn(text(admin))).toEqual([]);
  });
});
