import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { dashesIn, aiTellsIn } from "@/lib/content/writingRules";
import type { NextUpDone } from "@/lib/types/autopilot";
import { checkedLabel, DoneLately, NEW_PICKS_SOON } from "./AutopilotPanel";

/** Next up's Done lately, as the card shows it (NEXT_UP_KEEP_UP_ENABLED). A made-up physio clinic; times at midday, so the day is the same in any time zone. */

const done: NextUpDone[] = [
  { questionId: "q_knee0002", question: "Is running bad for my knees?", planId: "plan_2", workspaceId: "ws1", state: "writing", url: null, at: "2026-11-29T12:00:00.000Z", writtenAt: "2026-11-29T12:00:00.000Z" },
  { questionId: "q_knee0001", question: "Why does my knee hurt on stairs?", planId: "plan_1", workspaceId: "ws1", state: "live", url: "https://physio.example/blog/stairs", at: "2026-11-28T12:00:00.000Z", writtenAt: "2026-11-28T12:00:00.000Z", liveAt: "2026-11-28T12:30:00.000Z" },
  { questionId: "q_knee0003", question: "How long does a sprain take to heal?", planId: null, workspaceId: null, state: "writing", url: null, at: "2026-11-30T12:00:00.000Z" },
];

describe("Done lately", () => {
  it("says writing with a way to open the article, and live with its address", () => {
    const html = renderToStaticMarkup(createElement(DoneLately, { done }));
    const text = html.replace(/<[^>]+>/g, "").replace(/&quot;|&#x27;/g, "'");
    expect(text).toContain("Done lately");
    expect(text).toContain("“Is running bad for my knees?” · writing since 29 Nov · Open");
    expect(text).toContain("“Why does my knee hurt on stairs?” · written 28 Nov · live 28 Nov");
    expect(html).toContain('href="/admin/workspace/ws1/create/plan_2"');
    expect(html).toContain('href="https://physio.example/blog/stairs"');
    // Found answered on read, with no article named: when it was found, and no Open.
    expect(text).toContain("“How long does a sprain take to heal?” · done 30 Nov");
    expect(text).not.toContain("30 Nov · Open");
    expect(text).not.toContain("written 30 Nov");
    expect(renderToStaticMarkup(createElement(DoneLately, { done: [] }))).toBe("");
  });

  it("says the day it was checked when that isn't today", () => {
    const now = new Date("2026-11-30T12:30:00.000Z");
    expect(checkedLabel("2026-11-30T12:10:00.000Z", now)).toMatch(/^checked \d\d:\d\d$/);
    expect(checkedLabel("2026-11-28T12:10:00.000Z", now)).toMatch(/^checked 2[89] Nov \d\d:\d\d$/);
  });

  it("keeps to house style", () => {
    for (const line of [NEW_PICKS_SOON, "Done lately", "writing since", "written", "live"]) {
      expect(dashesIn(line)).toEqual([]);
      expect(aiTellsIn(line)).toEqual([]);
    }
  });
});
