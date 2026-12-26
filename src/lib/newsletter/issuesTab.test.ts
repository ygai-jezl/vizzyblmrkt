import { describe, expect, it } from "vitest";
import type { ContentNode } from "@/lib/types/contentPlan";
import { issueWritten } from "./issuesTab";

const node = (type: string, channel: string, status = "empty") => ({ id: `${type}_${channel}`, type, channel, status }) as ContentNode;
const plan = (...nodes: ContentNode[]) => ({ graph: { nodes, edges: [] } });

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
});
