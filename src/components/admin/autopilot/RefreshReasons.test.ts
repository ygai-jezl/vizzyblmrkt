// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dashesIn } from "@/lib/content/writingRules";
import { REASON_NAMES, REASON_WORDS } from "@/lib/content/blog/refreshReasonWords";
import { REFRESH_DUE_REASONS } from "@/lib/types/articleRefresh";
import { RefreshReasons, type RefreshReasonRow } from "./RefreshReasons";

// The Refresh clock's reasons, as an admin moves one to look soon and back, and as a member reads them.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROWS: RefreshReasonRow[] = [
  { reason: "losing_clicks", soon: false, offer: null },
  { reason: "old_figure", soon: false, offer: { hits: 8, of: 10 } },
  { reason: "their_new_points", soon: true, offer: null },
  { reason: "newer_source", soon: false, offer: null },
];
let container: HTMLDivElement;
let root: Root;
let sent: unknown[];
let status: number;
const text = () => container.textContent ?? "";
const labels = () => [...container.querySelectorAll("button")].map((b) => b.textContent);
const press = (label: string) => act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
const draw = (reasons: RefreshReasonRow[], isAdmin = true) => act(async () => root.render(createElement(RefreshReasons, { reasons, isAdmin })));

beforeEach(() => {
  sent = [];
  status = 200;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify(status === 200 ? { ok: true } : { message: REASON_WORDS.changed }), { status });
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

describe("the Refresh clock's reasons", () => {
  it("offers a move with its count, and once moved offers the way back", async () => {
    await draw(ROWS);
    expect(text()).toContain("Old figures: due now. 8 of the last 10 needed no change. Move to look soon?");
    expect(text()).toContain("A competitor's new points: look soon.");
    // One due now with nothing to offer isn't listed.
    expect(text()).not.toContain("Losing clicks");
    await press("Move to look soon");
    expect(sent).toEqual([{ reason: "old_figure", answer: "soon" }]);
    expect(text()).toContain("Old figures: look soon.");
    expect(text()).toContain("An article with another strong reason, or past its clock, is still due.");
    expect(labels()).toEqual(["Move back to due now", "Move back to due now"]);
    await act(async () => container.querySelector("button")!.click());
    expect(sent[1]).toEqual({ reason: "old_figure", answer: "now" });
    expect(text()).toContain("Old figures: due now again, from the next daily look.");
  });

  it("keeps the offer when it can't be taken, and says why", async () => {
    await draw(ROWS);
    status = 409;
    await press("Keep due now");
    expect(container.querySelector('[role="alert"]')!.textContent).toBe(REASON_WORDS.changed);
    expect(labels()).toContain("Move to look soon");
  });

  it("shows a member what was moved and nothing to press, and nothing at all when none was", async () => {
    await draw(ROWS, false);
    expect(text()).toContain("A competitor's new points: look soon.");
    expect(text()).not.toContain("Old figures");
    expect(labels()).toEqual([]);
    await act(async () => root.unmount());
    root = createRoot(container);
    await draw(ROWS.slice(0, 2), false);
    expect(container.innerHTML).toBe("");
  });

  it("is written in house style", () => {
    const all = REFRESH_DUE_REASONS.flatMap((r) => [REASON_NAMES[r], REASON_WORDS.moved(r), REASON_WORDS.kept(r), REASON_WORDS.movedBack(r)]);
    for (const line of [...all, REASON_WORDS.asks({ hits: 8, of: 10 }), REASON_WORDS.changed, REASON_WORDS.failed]) expect(dashesIn(line), line).toEqual([]);
  });
});
