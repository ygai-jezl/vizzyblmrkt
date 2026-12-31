import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CountRow } from "@/lib/analytics/analytics";
import { CampaignAnalyticsView } from "./CampaignAnalyticsView";

/** Launch analytics: a tag YouGrow made is shown by the name of what it was on (LINK_TAGS_ENABLED). */

function rows(content: CountRow[]): string {
  const html = renderToStaticMarkup(
    createElement(CampaignAnalyticsView, {
      analytics: {
        campaignId: "cmp_a", totalSignups: 3, verifiedSignups: 3, unverifiedSignups: 0, offboardedSignups: 0, totalReferrals: 0, referredSignups: 0, organicSignups: 3,
        lastSignupAt: null, lastReferralAt: null, signupsByDay: [], referrerSources: [], truncated: false,
        utm: { source: [], medium: [], campaign: [], content, term: [] },
        source: { kpis: "firestore", breakdowns: "firestore", views: "absent" },
      },
    }),
  );
  return html.match(/UTM Content<\/h2>.*?<tbody>(.*?)<\/tbody>/s)![1]!;
}
const row = (cell: string, count: number) =>
  `<tr class="border-b border-neutral-100 last:border-0 dark:border-neutral-900">${cell}<td class="px-3 py-1.5 text-right tabular-nums">${count}</td></tr>`;

describe("the UTM Content table", () => {
  it("shows the name, with the code itself on hover", () => {
    expect(rows([{ value: "yg-7k2m9qab", count: 2, label: "LinkedIn post “A team day in clay”" }])).toBe(
      row('<td class="px-3 py-1.5" title="yg-7k2m9qab">LinkedIn post “A team day in clay”</td>', 2),
    );
  });

  it("shows any other tag as it always has", () => {
    expect(rows([{ value: "blue-button", count: 1 }])).toBe(row('<td class="px-3 py-1.5">blue-button</td>', 1));
  });
});
