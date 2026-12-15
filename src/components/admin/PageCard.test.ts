import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { headline, PageCard, pageName, rateText } from "./PageCard";
import type { PageResults } from "@/lib/sites/pageResults";

// The Page card's rows and figures, from a results object.

const RESULTS: PageResults = {
  launch: "spring",
  period: "last 7 days",
  from: "2026-12-06",
  to: "2026-12-12",
  totals: { pageVisits: 1200, pageSignups: 90, pageSignupRate: 0.075 },
  pages: [
    { kind: "hosted", url: null, pageVisits: 800, pageSignups: 60, pageSignupRate: 0.075 },
    { kind: "page", url: "https://fernhill.example/plants/", pageVisits: 400, pageSignups: 30, pageSignupRate: 0.075 },
  ],
  sources: [
    { source: "search", pageVisits: 600, pageSignups: 40, pageSignupRate: 0.0667, pageSourceShare: 0.5 },
    { source: "ai", pageVisits: 120, pageSignups: 15, pageSignupRate: 0.125, pageSourceShare: 0.1 },
    { source: "social", pageVisits: 0, pageSignups: 0, pageSignupRate: null, pageSourceShare: 0 },
    { source: "email", pageVisits: 0, pageSignups: 0, pageSignupRate: null, pageSourceShare: 0 },
    { source: "direct", pageVisits: 480, pageSignups: 35, pageSignupRate: 0.0729, pageSourceShare: 0.4 },
    { source: "other", pageVisits: 0, pageSignups: 0, pageSignupRate: null, pageSourceShare: 0 },
  ],
};

describe("the Page card", () => {
  it("shows rates as a percent to one place, and no rate without visits", () => {
    expect(rateText(0.075)).toBe("7.5%");
    expect(rateText(0.0667)).toBe("6.7%");
    expect(rateText(1)).toBe("100%");
    expect(rateText(null)).toBe("No visits yet");
  });

  it("names the waitlist page, each page by its address, and other", () => {
    expect(pageName(RESULTS.pages[0]!)).toBe("Your waitlist page");
    expect(pageName(RESULTS.pages[1]!)).toBe("fernhill.example/plants");
    expect(pageName({ kind: "other", url: null, pageVisits: 1, pageSignups: 0, pageSignupRate: 0 })).toBe("Other");
    expect(pageName({ ...RESULTS.pages[0]!, name: "Your page, version 2" })).toBe("Your page, version 2");
  });

  it("leads with visits, sign-ups, the rate and the share from AI answers", () => {
    expect(headline(RESULTS)).toEqual([
      { label: "Visits", value: "1,200" },
      { label: "Sign-ups", value: "90" },
      { label: "Sign-up rate", value: "7.5%" },
      { label: "From AI answers", value: "10%" },
    ]);
  });

  it("draws each page and source, the days switch and the help link", () => {
    const html = renderToStaticMarkup(createElement(PageCard, { base: "/admin/launches/spring", days: 7, results: RESULTS, ideaWord: "idea" }));
    expect(html).toContain("Your waitlist page");
    expect(html).toContain("fernhill.example/plants");
    expect(html).toContain("AI answers");
    expect(html).toContain("this idea&#x27;s waitlist");
    expect(html).toContain('href="/admin/launches/spring?pageDays=30"');
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('href="/help/page-visits"');
  });

  it("says when there's nothing yet, and when the numbers couldn't be read", () => {
    const empty = { ...RESULTS, totals: { pageVisits: 0, pageSignups: 0, pageSignupRate: null }, pages: [RESULTS.pages[0]!] };
    expect(renderToStaticMarkup(createElement(PageCard, { base: "/b", days: 30, results: empty }))).toContain("No visits in these days yet.");
    expect(renderToStaticMarkup(createElement(PageCard, { base: "/b", days: 7, results: null }))).toContain("couldn&#x27;t be read");
  });
});
