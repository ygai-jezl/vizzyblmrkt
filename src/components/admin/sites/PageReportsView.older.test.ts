// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PageReportLists, PageReportRow } from "@/lib/sites/reporting/admin";
import { PAGE_REPORT_ERRORS, PAGE_REPORT_WORDS as W } from "@/lib/sites/words";
import { PageReportsView } from "./PageReportsView";

/** Settings › Page reports, clicked through: a list that goes on past the newest 300 shows its older ones. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (id: string, over: Partial<PageReportRow> = {}): PageReportRow => ({
  id, state: "open", reason: "spam", details: "", createdAt: "2026-12-14T10:00:00Z", decidedAt: null,
  brandName: "Fernhill Plants", ideaName: `Idea ${id}`, ideaGone: false, address: `https://app.yougrow.test/waitlist/${id}`, hosted: null, behind: false, ...over,
});
const lists = (over: Partial<PageReportLists> = {}): PageReportLists => ({ open: [row("a")], down: [], more: { open: false, down: false }, upTo: 300, next: 600, ...over });

let root: Root;
let host: HTMLDivElement;
let asked: string[];
let answer: () => Response | Promise<Response>;

const text = () => host.textContent ?? "";
const buttons = (label: string) => [...host.querySelectorAll("button")].filter((b) => b.textContent === label);
const click = async (label: string) => act(async () => buttons(label)[0]!.click());
const mount = async (initial: PageReportLists) => act(async () => root.render(createElement(PageReportsView, { initial })));

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  asked = [];
  answer = () => Response.json(lists());
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? "GET"} ${url}`);
    return init?.method === "POST" ? Response.json({ report: { id: "a", state: "dismissed", behind: false } }) : answer();
  }));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("Page reports past the newest 300", () => {
  it("offers older reports only under the list that goes on", async () => {
    await mount(lists());
    expect(buttons(W.older)).toHaveLength(0);
    await act(async () => root.unmount());
    root = createRoot(host);
    await mount(lists({ more: { open: false, down: true }, down: [row("d", { state: "taken_down" })] }));
    expect(buttons(W.older)).toHaveLength(1);
    expect(buttons(W.older)[0]!.closest("section, div")!.textContent).not.toContain("Idea a");
  });

  it("reads further down, and stays that far down after a decision", async () => {
    await mount(lists({ more: { open: true, down: false } }));
    answer = () => Response.json(lists({ open: [row("a"), row("older")], upTo: 600, next: 900 }));
    await click(W.older);
    expect(asked).toEqual(["GET /api/admin/page-reports?upTo=600"]);
    expect(text()).toContain("Idea older");
    expect(buttons(W.older)).toHaveLength(0);
    await click(W.dismiss);
    expect(asked.slice(1)).toEqual(["POST /api/admin/page-reports/a", "GET /api/admin/page-reports?upTo=600"]);
  });

  it("takes no other press until the list read after a decision is in, so an older answer never undoes a newer one", async () => {
    await mount(lists({ open: [row("a"), row("b")], more: { open: true, down: false } }));
    let arrive!: (r: Response) => void;
    answer = () => new Promise((r) => (arrive = r));
    await click(W.dismiss);
    expect(asked).toEqual(["POST /api/admin/page-reports/a", "GET /api/admin/page-reports?upTo=300"]);
    expect([...buttons(W.older), ...buttons(W.dismiss), ...buttons(W.takeDown)].map((b) => b.disabled)).toEqual([true, true, true, true, true]);
    await act(async () => arrive(Response.json(lists({ open: [row("b")], more: { open: true, down: false } }))));
    expect(text()).not.toContain("Idea a");
    expect(buttons(W.older)[0]!.disabled).toBe(false);
  });

  it("can be tried again after a decision that was refused", async () => {
    await mount(lists());
    vi.stubGlobal("fetch", async () => Response.json({ error: "not_open" }, { status: 409 }));
    await click(W.dismiss);
    expect(text()).toContain(PAGE_REPORT_ERRORS.not_open);
    expect(buttons(W.dismiss)[0]!.disabled).toBe(false);
  });

  it("keeps the list and says so when the older ones can't be read", async () => {
    await mount(lists({ more: { open: true, down: false } }));
    answer = () => Response.json({ error: "failed" }, { status: 500 });
    await click(W.older);
    expect(text()).toContain(PAGE_REPORT_ERRORS.failed);
    expect(text()).toContain("Idea a");
    expect(buttons(W.older)[0]!.disabled).toBe(false);
  });

  it("says how far down it goes at the end of a list longer than that", async () => {
    await mount(lists({ more: { open: true, down: false }, upTo: 3_000, next: null }));
    expect(buttons(W.older)).toHaveLength(0);
    expect(text()).toContain("Only the newest 3,000 are listed here.");
  });
});
