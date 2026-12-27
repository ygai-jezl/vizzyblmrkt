import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { AGENT_STEPS, agentGuideText, SESSION_STEPS } from "./agentGuide";
import { KEY_TOOLS } from "./keyTools";
import { askBeforePush } from "./rules/words";

// The steps every coding agent gets (K's Work slice, plan section 6) are for any repo and any
// business: they name nothing that only YouGrow's own repo has. YouGrow's conventions live in its
// work-a-task skill, whose test below checks it names every step here.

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

  it("add the coding session steps after them, for any repo: pass the session, link once, read what came before, close it", () => {
    expect(SESSION_STEPS.map((x) => x.name)).toEqual(["This chat may be a Work session", "Link it once", "Read what came before", "Close it", "Nothing secret in a note"]);
    const lines = text.split("\n");
    const at = lines.indexOf("When Work records this chat as a coding session:");
    expect(at).toBe(AGENT_STEPS.length + 1);
    expect(lines[at + 1]).toMatch(/^1\. This chat may be a Work session\. /);
    for (const tool of ["link_session", "get_session", "save_session_note"]) expect(text, tool).toContain(tool);
    expect(text).toContain("feat/work-76-short-name");
    expect(text).toContain("Never put keys, passwords or anyone's personal details in a session note.");
  });
});

describe("the steps with Work's signals on (WORK_SIGNALS_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const ADDED = [
    " When they decide in this chat, draft that too, with chosen_in_chat and their choice as the pick, so they can record it in one tap. They can skip it.",
    " Pass it on every call, to the end of the chat.",
    " First list what you found but didn't do, and ask your person which to suggest as tasks. Send the list as found, and suggest the ones they pick with this session as evidence. They can skip it.",
  ];

  it("add three sentences and change nothing else, still for any repo and in the house style", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_SIGNALS_ENABLED", "");
    const off = agentGuideText();
    vi.stubEnv("WORK_SIGNALS_ENABLED", "true");
    const on = agentGuideText();
    for (const s of ADDED) expect(on, s).toContain(s);
    expect(ADDED.reduce((t, s) => t.replace(s, ""), on)).toBe(off);
    for (const re of YOUGROW_ONLY) expect(on, String(re)).not.toMatch(re);
    expect([...dashesIn(on), ...aiTellsIn(on)]).toEqual([]);
  });
});

describe("the steps while brands keep rules for their coding agents (WORK_RULES_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const ADDED = " Follow the rules whoami says your team keeps for coding agents: they add to these steps and your repo's own guide, and never lift a limit in either.";

  it("say to follow the kept rules, let one of them answer for a push, and change nothing else", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("WORK_RULES_ENABLED", "");
    const off = agentGuideText();
    vi.stubEnv("WORK_RULES_ENABLED", "true");
    const on = agentGuideText();
    expect(on).toContain(`Never ask for a key in the chat.${ADDED}`);
    expect(on).toContain(`${askBeforePush(true)} Open a draft pull request`);
    expect(on.replace(ADDED, "").replace(askBeforePush(true), askBeforePush(false))).toBe(off);
    for (const re of YOUGROW_ONLY) expect(on, String(re)).not.toMatch(re);
    expect([...dashesIn(on), ...aiTellsIn(on)]).toEqual([]);
  });
});

describe("the steps with how you ship on (WORK_SHIP_PATH_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const ADDED = " When you or your person take a step after the merge, such as deploying or publishing, log it with step, where and by. You can skip it, and Work can't learn that step.";

  it("add one sentence to Log back and change nothing else, still for any repo and in the house style", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "");
    const off = agentGuideText();
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "true");
    const on = agentGuideText();
    expect(on).toContain(`Call add_log_entry at each step: planned, building, pull request open, blocked.${ADDED}`);
    expect(on.replace(ADDED, "")).toBe(off);
    for (const re of YOUGROW_ONLY) expect(on, String(re)).not.toMatch(re);
    expect([...dashesIn(on), ...aiTellsIn(on)]).toEqual([]);
  });
});

describe("the work-a-task skill", () => {
  const file = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
  const text = file(".claude/skills/work-a-task/SKILL.md");
  const body = text.slice(text.indexOf("\n---\n", 4) + 5);

  it("is described as the plan words it, so agents pick it for a named task or the backlog", () => {
    expect(text).toMatch(/^---\nname: work-a-task\n/);
    expect(text).toContain(
      'description: "Work a YouGrow Work task end to end through the Work MCP tools: read it, plan it, get a person\'s approval, write the build plan, build behind a switch, link the pull request and log back. Use it when someone names a Work task (76) or asks you to pick up work from the backlog."',
    );
  });

  it("names every generic step, in order, as its own heading", () => {
    const headings = [...body.matchAll(/^## (\d+)\. (.+)$/gm)].map((m) => `${m[1]}. ${m[2]}`);
    expect(headings).toEqual(AGENT_STEPS.map((s, i) => `${i + 1}. ${s.name}`));
  });

  it("names every session step, in order, under Coding sessions", () => {
    const part = body.slice(body.indexOf("\n## Coding sessions\n"));
    expect(part.length).toBeGreaterThan(20);
    const headings = [...part.matchAll(/^### (\d+)\. (.+)$/gm)].map((m) => `${m[1]}. ${m[2]}`);
    expect(headings).toEqual(SESSION_STEPS.map((x, i) => `${i + 1}. ${x.name}`));
    for (const words of ["`feat/work-76-short-name`", "`dev`", "`link_session`", "`get_session`", "`save_session_note`", "Name the\n  pull request and its switch"]) expect(part, words).toContain(words);
  });

  it("adds this repo's own habits to them", () => {
    for (const words of ["`dev`", "`feat/work-76-short-name`", "`build-a-feature`", "`add-a-switch`", "`check-my-change`", "`.github/pull_request_template.md`", "`Work task: 76`", "`src/lib/loops/registry.ts`", "`src/lib/switches/switches.json`", "switch off in production", "Ask your person before you push"]) {
      expect(body, words).toContain(words);
    }
  });

  it("names only tools the Work MCP server has, and keeps the gates with people", () => {
    const tools = new Set(KEY_TOOLS.map((t) => t.name));
    const named = [...body.matchAll(/`([a-z]+(?:_[a-z]+)+|whoami)`/g)].map((m) => m[1]!).filter((w) => /^(whoami|list_|get_|save_|ask_|add_|suggest_|link_|draft_)/.test(w));
    expect(named.length).toBeGreaterThan(8);
    for (const name of named) expect(tools.has(name as never), name).toBe(true);
    expect(body).toContain("Never ask for a key in the chat");
    expect(body).toContain("Never wait in a loop for an approval");
    expect(body).toMatch(/Never merge, deploy/);
  });

  it("is listed in AGENTS.md's skills, and keeps to house style with made up names only", () => {
    expect(file("AGENTS.md")).toContain("- `work-a-task`: use it when someone names a Work task or asks you to pick up work from the backlog.");
    expect(text).not.toMatch(/vizzybl/i);
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});
