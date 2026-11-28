import { describe, expect, it } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { AGENT_STEPS, agentGuideText } from "./agentGuide";
import { KEY_TOOLS } from "./keyTools";

// The steps every coding agent gets (K's Work slice, plan section 6) are for any repo and any
// business: they name nothing that only YouGrow's own repo has. YouGrow's conventions live in its
// work-a-task skill (group 6), whose test checks it names every step here.

/** YouGrow's own skills, branch, files and conventions: none belongs in the generic steps. */
const YOUGROW_ONLY = [/\bdev\b/i, /build-a-feature/, /add-a-switch/, /check-my-change/, /run-locally/, /deploy-your-own/, /work-a-task/, /apphosting/i, /Learning line/i, /pull_request_template/, /\bmain\b/i, /YouGrow/];

describe("the generic steps for coding agents", () => {
  const text = agentGuideText();

  it("name no skill, branch or file of YouGrow's own", () => {
    for (const re of YOUGROW_ONLY) expect(text, String(re)).not.toMatch(re);
  });

  it("name only tools the Work MCP server has", () => {
    const named = new Set([...text.matchAll(/\b([a-z]+(?:_[a-z]+)+|whoami)\b/g)].map((m) => m[1]!));
    const tools = new Set(KEY_TOOLS.map((t) => t.name));
    for (const name of named) expect(tools.has(name as never), name).toBe(true);
    // Every write that matters to the loop is named.
    for (const t of ["whoami", "get_task", "save_plan", "ask_plan_approval", "get_plan", "link_pull_request", "add_log_entry", "draft_decision", "suggest_task"]) expect(named.has(t), t).toBe(true);
  });

  it("keep the gates with people, and never ask for a key in the chat", () => {
    expect(text).toContain("Never ask for a key in the chat.");
    expect(text).toContain("Ask your person before you push.");
    expect(text).toMatch(/Never set Must have, approve, choose, close a task, merge, deploy or turn a switch on/);
    expect(text).toContain("never wait in a loop for an approval");
  });

  it("are numbered, in the house style", () => {
    expect(AGENT_STEPS).toHaveLength(11);
    expect(text.split("\n")[1]).toMatch(/^1\. Check the tools\. /);
    expect(dashesIn(text)).toEqual([]);
    expect(aiTellsIn(text)).toEqual([]);
  });
});
