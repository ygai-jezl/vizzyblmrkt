import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PageReportRow } from "@/lib/sites/reporting/admin";
import { PAGE_REPORT_WORDS } from "@/lib/sites/words";
import { PageReportsView } from "./PageReportsView";

// Settings › Page reports: a page taken down whose idea was deleted since says why it is still listed.
const row = (over: Partial<PageReportRow>): PageReportRow => ({
  id: "prp_a", state: "taken_down", reason: "scam", details: "Asks for a card.", createdAt: "2026-12-14T10:00:00Z", decidedAt: "2026-12-14T11:00:00Z",
  brandName: "Fernhill Plants", ideaName: "Spring sensor", ideaGone: false, address: "https://app.yougrow.test/waitlist/spring", hosted: null, behind: false, ...over,
});
const html = (open: PageReportRow[], down: PageReportRow[]) =>
  renderToStaticMarkup(createElement(PageReportsView, { initial: { open, down, more: { open: false, down: false }, upTo: 300, next: 600 } }));

describe("Page reports", () => {
  it("says the idea is gone only on a page taken down whose idea is", () => {
    const said = (h: string) => h.split(PAGE_REPORT_WORDS.ideaGone).length - 1;
    expect(said(html([], [row({}), row({ id: "prp_b", ideaName: "autumn", ideaGone: true })]))).toBe(1);
    expect(said(html([row({ state: "open", decidedAt: null, ideaGone: true })], []))).toBe(0);
    expect(html([], [row({ ideaGone: true })])).toContain(PAGE_REPORT_WORDS.restore);
  });
});
