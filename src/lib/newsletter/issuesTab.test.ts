import { describe, expect, it } from "vitest";
import type { ContentNode } from "@/lib/types/contentPlan";
import { issuePlanId, issueWeek } from "./issue";
import { isIssuePlan, issueWritten } from "./issuesTab";

const node = (type: string, channel: string, status = "empty") => ({ id: `${type}_${channel}`, type, channel, status }) as ContentNode;
const plan = (...nodes: ContentNode[]) => ({ id: "plan_made_up", graph: { nodes, edges: [] } });
const issue = (...nodes: ContentNode[]) => ({ ...plan(...nodes), id: issuePlanId("2026-12-21") });

describe("issueWritten", () => {
  it("says whether an issue is written", () => {
    expect(issueWritten(plan(node("hub", "newsletter")))).toBe(false);
    expect(issueWritten(plan(node("hub", "newsletter", "error")))).toBe(false);
    expect(issueWritten(plan(node("hub", "newsletter", "generated")))).toBe(true);
    expect(issueWritten(plan(node("hub", "newsletter", "approved")))).toBe(true);
  });

  it("leaves every other draft as it was: a blog, one with more pieces, and one not built yet", () => {
    expect(issueWritten(plan(node("hub", "blog", "generated")))).toBeNull();
    expect(issueWritten(plan(node("hub", "newsletter", "generated"), node("promo_pre", "linkedin")))).toBeNull();
    expect(issueWritten(plan())).toBeNull();
  });

  it("knows a week's issue by its id, whatever else is on its canvas", () => {
    expect(isIssuePlan(issuePlanId(issueWeek(new Date("2026-12-28T10:00:00.000Z"))))).toBe(true);
    expect(isIssuePlan("plan_made_up")).toBe(false);
    expect(isIssuePlan("issue_someday")).toBe(false);
    expect(issueWritten(issue(node("hub", "newsletter", "generated"), node("promo_pre", "linkedin")))).toBe(true);
    expect(issueWritten(issue(node("promo_pre", "linkedin", "generated"), node("hub", "newsletter")))).toBe(false);
    expect(issueWritten(issue())).toBe(false);
  });
});
