import { describe, expect, it } from "vitest";
import { logWords } from "./agentView";
import type { LogDayView } from "./log";
import type { WorkLogRowOf } from "./types";

// get_work's Log with Work's delivery line (ADR-0038): a move on the line names its pull request by
// number, never by title, and a measure's check the line moved says it looks from On for users.
// Made-up repos and tasks only.

const TASK = `wt_${"a".repeat(20)}`;
const base = { organisationId: "org_ten_lumen", brandId: "ten_lumen", region: "us" as const, day: "2026-11-24", at: "2026-11-24T16:25:00.000Z", taskId: TASK };
const system = { who: { kind: "system" as const, id: null }, tool: "delivery_lane", session: null };
const merged: WorkLogRowOf<"delivery"> = { ...base, id: `wl_${"1".repeat(24)}`, source: system, kind: "delivery", moment: "merged", before: "open", after: "merged", detail: { pr: { provider: "github", repo: "acme/yougrow", number: 118 } } };
const on: WorkLogRowOf<"delivery"> = { ...merged, id: `wl_${"2".repeat(24)}`, moment: "on_for_users", before: "off", after: "on", detail: { pr: null, forSomeBrands: true } };
const moved: WorkLogRowOf<"change"> = { ...base, id: `wl_${"3".repeat(24)}`, source: system, kind: "change", field: "check", before: null, after: { kind: "date", at: "2026-12-05T13:00:00.000Z" } };

const day: LogDayView = {
  day: "2026-11-24",
  entries: [],
  inFlight: [],
  moved: [{ taskId: TASK, rows: [merged, on, moved], at: base.at }],
  decisions: [],
  rail: [],
  today: false,
  timeZone: "America/New_York",
  tasks: { [TASK]: { ref: 41, title: "Shared notebooks", status: "done", brandId: "ten_lumen" } },
  planTitles: {},
  checks: [],
  regionsDown: [],
  capped: false,
  carry: 0,
  drafts: null,
  draftsAtLeast: false,
};

describe("get_work's Log with the delivery line", () => {
  it("says what Work saw, by pull request number, and the check it moved", () => {
    const words = logWords(day, { names: {}, brandName: () => undefined, multiBrand: false, checks: [] });
    expect(words.moved).toEqual([
      { task: "#41 Shared notebooks", what: "Work saw pull request 118 merged; Work saw it go on for users, for brands that have it; Work moved the check to 5 Dec: it looks from On for users" },
    ]);
  });
});
