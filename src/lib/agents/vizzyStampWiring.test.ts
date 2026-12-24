import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Vizzy's version stamp (agents/root_agent/harness/turn_stamp.py) must be wired on all 5 agents,
// or the app counts their model calls under "none" (src/lib/agents/vizzyTrace.ts), and so must
// collect_inputs, or a tool reply's packPart reaches the model (src/lib/agents/inputs.ts). This
// reads the agent files themselves, in the app's own test run; tests/test_agent_stamp_wiring.py
// checks the same on the built agents in CI's "Vizzy tests" job.

const VIZZY = join(process.cwd(), "agents", "root_agent");
const ROOT = join(VIZZY, "agent.py");
const SUB_AGENTS = join(VIZZY, "sub_agents");

/** The file without its comment lines, so a callback that is commented out doesn't count. */
const code = (path: string) =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");

/** The arguments of the file's one LlmAgent( call, up to its closing ")" at the start of a line. */
function llmAgentArgs(text: string): string {
  const calls = text.match(/LlmAgent\(\n/g) ?? [];
  expect(calls).toHaveLength(1);
  const args = text.match(/LlmAgent\(\n([\s\S]*?)\n\)/)?.[1];
  expect(args).toBeTruthy();
  return args!;
}

/** The names in the agent's before_model_callback list. */
function beforeCallbacks(args: string): string[] {
  const list = args.match(/^ {4}before_model_callback=\[([^\]]*)\],?$/m)?.[1] ?? "";
  return list
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

const subAgentFiles = () =>
  readdirSync(SUB_AGENTS, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("_"))
    .map((d) => join(SUB_AGENTS, d.name, "agent.py"))
    .filter((p) => existsSync(p));

describe("Vizzy's version stamp wiring", () => {
  it("has the root and 4 sub-agents", () => {
    expect(existsSync(ROOT)).toBe(true);
    expect(subAgentFiles()).toHaveLength(4);
  });

  it.each([ROOT, ...subAgentFiles()].map((p) => [p.slice(VIZZY.length + 1), p]))("%s carries both callbacks", (_name, path) => {
    const text = code(path);
    expect(text).toMatch(/^from \.+harness\.turn_stamp import [^\n]*\bnote_model_call\b[^\n]*$/m);
    expect(text).toMatch(/^from \.+harness\.turn_stamp import [^\n]*\bstamp_model_response\b[^\n]*$/m);
    const args = llmAgentArgs(text);
    expect(args).toMatch(/^ {4}after_model_callback=stamp_model_response,$/m);
    expect(beforeCallbacks(args)).toContain("note_model_call");
  });

  it.each([ROOT, ...subAgentFiles()].map((p) => [p.slice(VIZZY.length + 1), p]))("%s takes packPart off every tool reply", (_name, path) => {
    const text = code(path);
    expect(text).toMatch(/^from \.+harness\.turn_stamp import [^\n]*\bcollect_inputs\b[^\n]*$/m);
    expect(llmAgentArgs(text)).toMatch(/^ {4}after_tool_callback=collect_inputs,$/m);
  });

  it("runs note_model_call last on the root, after the mode is applied", () => {
    const before = beforeCallbacks(llmAgentArgs(code(ROOT)));
    expect(before.slice(0, 4)).toEqual(["strip_context_envelope", "apply_chat_mode", "apply_business_profile", "apply_brand_skills"]);
    expect(before[before.length - 1]).toBe("note_model_call");
  });

  // callbacks/context_envelope.py: this turn's envelope is read before the instruction is built, and
  // the app's prefix (with its token) comes off every message first, on every agent a turn can reach.
  it.each([ROOT, ...subAgentFiles()].map((p) => [p.slice(VIZZY.length + 1), p]))("%s reads the envelope first and strips it first", (_name, path) => {
    const text = code(path);
    expect(text).toMatch(/^from \.+callbacks\.context_envelope import apply_context_envelope, strip_context_envelope$/m);
    const args = llmAgentArgs(text);
    expect(args).toMatch(/^ {4}before_agent_callback=apply_context_envelope,$/m);
    expect(beforeCallbacks(args)[0]).toBe("strip_context_envelope");
  });

  it("sets the stamp up in agent.py once root_agent is built", () => {
    const text = code(ROOT);
    const built = text.match(/^root_agent = LlmAgent\(\n[\s\S]*?\n\)$/m);
    expect(built?.index).toBeGreaterThanOrEqual(0);
    const setup = text.search(/^setup_stamp\(root_agent, core_modules=STAMP_CORE_MODULES\)$/m);
    expect(setup).toBeGreaterThan(built!.index! + built![0].length);
    expect(text).toMatch(/^STAMP_CORE_MODULES = \(_core_system_instruction, _core_brand_context, _core_language, _core_business_profile, _core_brand_skills\)$/m);
  });

  it("is off unless the engine says exactly true", () => {
    const text = code(join(VIZZY, "harness", "turn_stamp.py"));
    expect(text).toContain('return os.environ.get("VIZZY_STAMP_ENABLED") == "true"');
  });
});
