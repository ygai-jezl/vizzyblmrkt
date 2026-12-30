// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChangedCutoffs } from "@/components/admin/connectors/ChangedCutoffs";
import { cutoffLine, CUTOFF_WORDS, offerLines, offerTitle } from "@/lib/connectors/signals/cutoffWords";
import { DATA_SIGNAL_RULES, type DataSignalRule } from "@/lib/types/dataSignal";
import { CutoffRow } from "./CutoffRow";

// Review's offer of another number for a suggestion, and Put back on Connected, as an admin presses them.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OFFER = { from: 50, to: 200, below: { of: 16, dismissed: 15 }, above: { of: 6, used: 4 } };
const ITEM = { id: "cutoff:rising_search", kind: "data_signal" as const, title: offerTitle("rising_search", OFFER), detail: "", details: offerLines("rising_search", OFFER), href: "/admin/account/connections/connected", action: "Open", cutoff: { rule: "rising_search" as const, from: 50, to: 200 } };

let container: HTMLDivElement;
let root: Root;
let calls: Array<{ url: string; method: string; body: unknown }>;
let status: number;
const text = () => container.textContent ?? "";
const press = (label: string) => act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
const draw = (el: ReturnType<typeof createElement>) => act(async () => root.render(el));

beforeEach(() => {
  calls = [];
  status = 200;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method ?? "GET", body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify(status === 200 ? { ok: true } : { error: "changed", message: CUTOFF_WORDS.changed }), { status, headers: { "content-type": "application/json" } });
    }),
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("Review's offer", () => {
  it("asks with its counts, and Use sends what the person saw", async () => {
    await draw(createElement(CutoffRow, { item: ITEM }));
    expect(text()).toContain("Only suggest rising searches with 200 impressions or more?");
    expect(text()).toContain("Your team dismissed 15 of 16 below 200, and used 4 of 6 above it. YouGrow suggests them from 50 now. 1 in 5 of the smaller ones will still show, so this can change back.");
    await press("Use 200");
    expect(calls).toEqual([{ url: "/api/admin/data-signals/cutoffs", method: "POST", body: { rule: "rising_search", from: 50, to: 200, answer: "use" } }]);
    expect(text()).toBe("Done. YouGrow suggests rising searches from 200 impressions now. Connected has it, if you change your mind.");
  });

  it("Keep says when it asks again, and a refusal leaves the row with why", async () => {
    await draw(createElement(CutoffRow, { item: ITEM }));
    status = 409;
    await press("Keep 50");
    expect(container.querySelector('[role="alert"]')!.textContent).toBe(CUTOFF_WORDS.changed);
    status = 200;
    await press("Keep 50");
    expect(text()).toBe("Kept as it is. YouGrow won't ask again until your team has answered 10 more.");
  });
});

describe("Connected", () => {
  it("says each changed number, and Put back sends the one shown", async () => {
    const cutoffs = [{ rule: "losing_page" as const, own: 20, now: 80 }];
    const onBack = vi.fn();
    await draw(createElement(ChangedCutoffs, { cutoffs, back: new Set<DataSignalRule>(), onBack }));
    expect(text()).toContain("Pages losing clicks are suggested from 80 clicks lost. YouGrow starts from 20.");
    await press("Put back");
    expect(calls).toEqual([{ url: "/api/admin/data-signals/cutoffs", method: "DELETE", body: { rule: "losing_page", now: 80 } }]);
    expect(onBack).toHaveBeenCalledWith("losing_page");
    // The screen keeps it, so it still says so after another connection was picked.
    await act(async () => root.unmount());
    root = createRoot(container);
    await draw(createElement(ChangedCutoffs, { cutoffs, back: new Set<DataSignalRule>(["losing_page"]), onBack }));
    expect(text()).toContain("Pages losing clicks are suggested from 20 clicks lost again.");
    expect(container.querySelector("button")).toBeNull();
  });

  it("shows nothing when no number was changed", async () => {
    await draw(createElement(ChangedCutoffs, { cutoffs: [], back: new Set<DataSignalRule>(), onBack: vi.fn() }));
    expect(container.innerHTML).toBe("");
  });
});

describe("the words", () => {
  const lower = { from: 200, to: 100, below: { of: 6, dismissed: 2 }, above: null };

  it("send nobody to Connected for YouGrow's own number, which isn't listed there", () => {
    expect(CUTOFF_WORDS.used("rising_search", 50)).toBe("Done. YouGrow suggests rising searches from 50 impressions now.");
    expect(CUTOFF_WORDS.used("rising_search", 100)).toContain("Connected has it");
  });

  it("say what a lower number follows from, and what a page's number does to refreshes", () => {
    expect(offerTitle("rising_search", lower)).toBe("Suggest rising searches from 100 impressions again?");
    expect(offerLines("rising_search", lower)).toEqual(["Your team used 4 of the 6 smaller ones it was still shown. YouGrow suggests them from 200 now."]);
    expect(offerLines("losing_page", OFFER, { refresh: true })[1]).toBe("Fewer of your articles will be due a refresh for losing clicks too.");
    expect(offerLines("losing_page", lower, { refresh: true })[1]).toBe("More of your articles will be due a refresh for losing clicks too.");
    expect(offerLines("losing_page", OFFER)).toHaveLength(1);
    expect(offerLines("rising_search", OFFER, { refresh: true })).toHaveLength(1);
  });

  it("are plain, with no dashes", () => {
    const all = DATA_SIGNAL_RULES.flatMap((r) => [offerTitle(r, OFFER), offerTitle(r, lower), ...offerLines(r, OFFER, { refresh: true }), ...offerLines(r, lower, { refresh: true }), cutoffLine({ rule: r, own: 50, now: 200 }), CUTOFF_WORDS.used(r, 200), CUTOFF_WORDS.putBack(r, 50)]);
    for (const line of [...all, CUTOFF_WORDS.kept, CUTOFF_WORDS.changed, CUTOFF_WORDS.changedBack, CUTOFF_WORDS.failed]) expect(line).not.toMatch(/[\u2013\u2014]| - /);
  });
});
