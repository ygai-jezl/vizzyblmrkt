import { describe, expect, it } from "vitest";
import type { ModelTokens } from "@/lib/types/usageMeter";
import { addChatUsage, parseUpstreamRecords } from "./agentRuntime";

// Vizzy's chat tokens are counted from the agent's own events (Agent Engine sends ADK events as
// snake_case JSON): only events that aren't partial, by model and by kind.
describe("Vizzy chat tokens", () => {
  it("adds final events' tokens by model, and skips partials", () => {
    const lines = [
      `data: ${JSON.stringify({ content: { parts: [{ text: "Hel" }] }, partial: true, usage_metadata: { total_token_count: 900 }, model_version: "gemini-3.8-flash" })}`,
      `data: ${JSON.stringify({ content: { parts: [{ text: "Hello" }] }, usage_metadata: { total_token_count: 1200 }, model_version: "gemini-3.8-flash" })}`,
      `data: ${JSON.stringify({ content: { parts: [{ function_call: { name: "get_usage" } }] }, usage_metadata: { total_token_count: 300 }, model_version: "gemini-3.8-flash" })}`,
      `data: ${JSON.stringify({ content: { parts: [{ text: "Done." }] }, usageMetadata: { totalTokenCount: 50 }, modelVersion: "gemini-3.1-pro" })}`,
      `data: ${JSON.stringify({ content: { parts: [{ text: "no usage" }] } })}`,
    ];
    const totals = new Map<string, ModelTokens>();
    for (const evt of parseUpstreamRecords(lines)) addChatUsage(evt, totals);
    expect(Object.fromEntries([...totals].map(([m, t]) => [m, t.total]))).toEqual({ "gemini-3.8-flash": 1500, "gemini-3.1-pro": 50 });
  });

  it("splits each model's tokens into input, output, thinking and cached, in either spelling", () => {
    const lines = [
      `data: ${JSON.stringify({
        content: { parts: [{ function_call: { name: "search_brand" } }] },
        usage_metadata: { prompt_token_count: 8000, tool_use_prompt_token_count: 0, candidates_token_count: 40, thoughts_token_count: 300, cached_content_token_count: 6000, total_token_count: 8340 },
        model_version: "gemini-3.8-flash",
      })}`,
      `data: ${JSON.stringify({
        content: { parts: [{ text: "Mostly reading." }] },
        usage_metadata: { prompt_token_count: 9000, candidates_token_count: 200, thoughts_token_count: 100, total_token_count: 9300 },
        model_version: "gemini-3.8-flash",
      })}`,
      `data: ${JSON.stringify({
        content: { parts: [{ text: "Done." }] },
        usageMetadata: { promptTokenCount: 30, toolUsePromptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 50 },
        modelVersion: "gemini-3.1-pro",
      })}`,
      // A partial carries the same usage as its final copy: never counted twice.
      `data: ${JSON.stringify({ content: { parts: [{ text: "Mos" }] }, partial: true, usage_metadata: { prompt_token_count: 9000, total_token_count: 9300 }, model_version: "gemini-3.8-flash" })}`,
    ];
    const totals = new Map<string, ModelTokens>();
    for (const evt of parseUpstreamRecords(lines)) addChatUsage(evt, totals);
    expect(totals.get("gemini-3.8-flash")).toEqual({ total: 17_640, input: 17_000, output: 240, thinking: 400, cached: 6000 });
    expect(totals.get("gemini-3.1-pro")).toEqual({ total: 50, input: 40, output: 10, thinking: 0, cached: 0 });
    const flash = totals.get("gemini-3.8-flash")!;
    expect(flash.input + flash.output + flash.thinking).toBe(flash.total);
  });
});

// AI credits: "Vizzy builds something" counts only a helper's building tool that says success.
describe("Vizzy's helpers' builds (AI credits)", () => {
  it("names only tools the helpers have, so a renamed tool can't stop builds counting unnoticed", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { SUB_AGENT_BUILD_TOOLS } = await import("./agentRuntime");
    const root = join(process.cwd(), "agents", "root_agent", "sub_agents");
    const helpers = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith("_"));
    const lists = helpers.map((d) => readFileSync(join(root, d.name, "agent.py"), "utf8").match(/tools=\[([\s\S]*?)\]/)?.[1] ?? "").join("\n");
    for (const tool of SUB_AGENT_BUILD_TOOLS) expect(lists, tool).toMatch(new RegExp(`\\b${tool}\\b`));
  });

  it("counts a build from a helper's building tool that says success, and nothing else", async () => {
    const { subAgentBuilt } = await import("./agentRuntime");
    const reply = (author: string, name: string, status: string) => ({ author, content: { parts: [{ function_response: { name, response: { status } } }] } });
    expect(subAgentBuilt(reply("content_ops_agent", "draft_content_plan", "success"))).toBe(true);
    expect(subAgentBuilt(reply("lifecycle_ops_agent", "get_raise_pipeline", "success"))).toBe(false);
    expect(subAgentBuilt(reply("raise_ops_agent", "draft_raise_doc", "error"))).toBe(false);
    expect(subAgentBuilt(reply("content_ops_agent", "draft_content_plan", "needs_workspace"))).toBe(false);
    // A press release with nothing written in it, and one the change left as it was (content_client.py).
    expect(subAgentBuilt(reply("content_ops_agent", "draft_content_plan", "needs_writing"))).toBe(false);
    expect(subAgentBuilt(reply("content_ops_agent", "rewrite_content_nodes", "unchanged"))).toBe(false);
    expect(subAgentBuilt(reply("vizzy_root", "draft_content_plan", "success"))).toBe(false);
    expect(subAgentBuilt({ author: "content_ops_agent", content: { parts: [{ text: "Thanks." }] } })).toBe(false);
    // An idea's page: a whole draft is a build; a plan is free, and a block change is its own action.
    expect(subAgentBuilt(reply("campaign_ops_agent", "write_idea_page", "success"))).toBe(true);
    expect(subAgentBuilt(reply("campaign_ops_agent", "write_idea_page", "needs_replace"))).toBe(false);
    expect(subAgentBuilt(reply("campaign_ops_agent", "plan_idea_page", "success"))).toBe(false);
    expect(subAgentBuilt(reply("campaign_ops_agent", "change_idea_page", "success"))).toBe(false);
  });
});
