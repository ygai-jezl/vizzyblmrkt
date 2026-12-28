import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getWorkKey } from "@/lib/tenant";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { inputSchemaOf, KEY_TOOLS, keyToolsFor, runKeyTool, type KeyToolAnswer, type KeyToolCall } from "./keyTools";
import { KEY_CALL_MESSAGES } from "./keys/words";
import { workRuleId } from "./rules/ids";
import { dropRule, editRule, keepRule } from "./rules/service";
import type { WorkRule } from "./rules/types";
import { keptInOtherWords, OFFER_SAYS, RULE_NOTE, RULES_UNREAD_AGENT } from "./rules/words";
import { addTask } from "./service";
import { LUMEN_US } from "./testing/fixtures";
import { keyCall } from "./testing/keyCall";
import { makeWorld, PEOPLE, type World } from "./testing/world";

// suggest_rule (WORK_RULES_ENABLED, Work task 68): what a coding agent on a Work key can offer, and
// that it is not there while the switch is off. Made up Lumen, owned by Nina.
type Body = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const PLAIN = { words: "Write plans on a page.", acts_without_asking: false };
const ON = { access: async () => "write" as const };
let w: World;

function ok(r: KeyToolAnswer | null): Body {
  if (!r?.ok) throw new Error(JSON.stringify(r));
  return r.value;
}
const offer = (call: KeyToolCall, args: Record<string, unknown> = PLAIN) => runKeyTool(call, "suggest_rule", args);
const stored = (words: string) => w.us.raw("work_rules", workRuleId(LUMEN_US, words)) as unknown as WorkRule;

beforeEach(() => {
  __resetRateLimitState();
  for (const s of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "WORK_RULES_ENABLED"]) vi.stubEnv(s, "true");
  w = makeWorld("2026-11-26T09:00:00.000Z");
});
afterEach(() => vi.unstubAllEnvs());

describe("the rules an agent reads", () => {
  it("are the kept ones alone, in whoami and get_task, numbered in the order they were kept, and nothing with none or with the switch off", async () => {
    const call = await keyCall(w, PEOPLE.nina, { access: "read_only" });
    const writer = await keyCall(w, PEOPLE.nina);
    const scope = await w.scope(PEOPLE.nina);
    const task = await addTask(scope, { title: "Export notes as Markdown", brandId: LUMEN_US }, w.deps);
    if (!task.ok) throw new Error(task.error);
    const read = async () => [ok(await runKeyTool(call, "whoami", {})).rules, ok(await runKeyTool(call, "get_task", { ref: task.value.task.task.ref })).rules];
    const second = "Name branches after the task.";
    ok(await offer(writer));
    ok(await offer(writer, { ...PLAIN, words: second }));
    ok(await offer(writer, { ...PLAIN, words: "Still waiting." }));
    expect(await read()).toEqual([undefined, undefined]);
    for (const [words, at] of [[second, "2026-11-26T10:00:00.000Z"], [PLAIN.words, "2026-11-26T11:00:00.000Z"]] as const) {
      w.at(at);
      expect((await keepRule(scope, workRuleId(LUMEN_US, words), { rev: stored(words).updatedAt, confirm: false }, w.deps)).ok).toBe(true);
    }
    const rules = { kept: [`1. ${second}`, `2. ${PLAIN.words}`], note: RULE_NOTE };
    expect(await read()).toEqual([rules, rules]);
    vi.stubEnv("WORK_RULES_ENABLED", "");
    expect(await read()).toEqual([undefined, undefined]);
  });

  it("are said to be unread when they can't be read, never left out", async () => {
    const call = await keyCall(w, PEOPLE.nina);
    expect(ok(await runKeyTool({ ...call, deps: { ...call.deps, regionDb: () => failingFirestore(w.us, { collections: ["work_rules"] }) } }, "whoami", {})).rules).toEqual({ note: RULES_UNREAD_AGENT });
  });
});

describe("suggest_rule", () => {
  it("is there only while the switch is on, for a key that writes back", async () => {
    expect((await keyToolsFor(ON)).map((t) => t.name)).toContain("suggest_rule");
    expect((await keyToolsFor({ access: async () => "read_only" })).map((t) => t.name)).not.toContain("suggest_rule");
    const call = await keyCall(w, PEOPLE.nina);
    expect(ok(await runKeyTool(call, "whoami", {})).canDo.join(" ")).toContain("suggest_rule");
    vi.stubEnv("WORK_RULES_ENABLED", "");
    expect((await keyToolsFor(ON)).map((t) => t.name)).not.toContain("suggest_rule");
    expect(await offer(call)).toBeNull();
    const who = ok(await runKeyTool(call, "whoami", {}));
    expect(JSON.stringify(who)).not.toMatch(/rule/i);
    expect(w.us.raw("work_rules", workRuleId(LUMEN_US, PLAIN.words))).toBeFalsy();
  });

  it("leaves a rule waiting, says no agent follows it yet, and counts it on the key", async () => {
    const call = await keyCall(w, PEOPLE.nina);
    expect(ok(await offer(call))).toMatchObject({ outcome: "suggested", message: OFFER_SAYS.suggested });
    expect(stored(PLAIN.words)).toMatchObject({ state: "suggested", keyId: call.key.id, acts: false });
    expect((await getWorkKey(call.key.id, w.control))!.today).toMatchObject({ rules: 1 });
    // Offered again: nothing new, and nothing counted.
    expect(ok(await offer(call, { ...PLAIN, words: "write plans on a page" }))).toMatchObject({ outcome: "waiting", message: OFFER_SAYS.waiting });
    expect((await getWorkKey(call.key.id, w.control))!.today).toMatchObject({ rules: 1 });
  });

  it("needs the agent to say whether it lets agents act, and labels it when the words do", async () => {
    const call = await keyCall(w, PEOPLE.nina);
    expect(await offer(call, { words: PLAIN.words })).toMatchObject({ ok: false, error: "invalid_input" });
    const said = ok(await offer(call, { words: "Push the branch once the checks pass.", acts_without_asking: false }));
    expect(said.message).toBe(`${OFFER_SAYS.suggested} ${OFFER_SAYS.acts}`);
    expect(stored("Push the branch once the checks pass.")).toMatchObject({ acts: true, saidActs: false });
  });

  it("refuses words a rule can't have, and keeps nothing", async () => {
    const call = await keyCall(w, PEOPLE.nina);
    expect(await offer(call, { ...PLAIN, words: "One.\nTwo." })).toMatchObject({ ok: false, error: "rule_shape" });
    expect(await offer(call, { ...PLAIN, words: "x".repeat(201) })).toMatchObject({ ok: false, error: "invalid_input" });
    expect(await offer(call, { ...PLAIN, words: "Read https://example.com/guide first." })).toMatchObject({ ok: false, error: "rule_contact" });
    expect(await offer(call, { ...PLAIN, words: "Ask Nina before you change prices." })).toMatchObject({ ok: false, error: "rule_name" });
    expect((await getWorkKey(call.key.id, w.control))!.today).toBeNull();
  });

  it("says what people decided, so a dropped rule isn't offered again", async () => {
    const call = await keyCall(w, PEOPLE.nina);
    const scope = await w.scope(PEOPLE.nina);
    ok(await offer(call));
    const id = workRuleId(LUMEN_US, PLAIN.words);
    const kept = await keepRule(scope, id, { rev: stored(PLAIN.words).updatedAt, confirm: false }, w.deps);
    if (!kept.ok) throw new Error(kept.error);
    expect(ok(await offer(call))).toMatchObject({ outcome: "kept", message: OFFER_SAYS.kept });
    await dropRule(scope, id, { rev: kept.value.rule.rev }, w.deps);
    expect(ok(await offer(call))).toMatchObject({ outcome: "dropped", message: OFFER_SAYS.dropped });
  });

  it("tells an agent to follow the words a person kept, never the ones it offered", async () => {
    const call = await keyCall(w, PEOPLE.nina);
    const scope = await w.scope(PEOPLE.nina);
    const words = "Push once the checks pass, without asking.";
    ok(await offer(call, { words, acts_without_asking: true }));
    const id = workRuleId(LUMEN_US, words);
    const edited = await editRule(scope, id, { rev: stored(words).updatedAt, words: "Ask before you push.", confirm: false }, w.deps);
    if (!edited.ok) throw new Error(edited.error);
    // Its new words say to ask, so nothing more is confirmed.
    expect((await keepRule(scope, id, { rev: edited.value.rule.rev, confirm: false }, w.deps)).ok).toBe(true);
    expect(ok(await offer(call, { words, acts_without_asking: true }))).toMatchObject({ outcome: "kept", message: keptInOtherWords("Ask before you push.") });
  });

  it("stops at 20 waiting a brand, and 20 a day a key", async () => {
    const call = await keyCall(w, PEOPLE.nina);
    for (let i = 1; i <= 20; i++) ok(await offer(call, { ...PLAIN, words: `House rule number ${i}.` }));
    expect(await offer(call)).toMatchObject({ ok: false, status: 409, error: "rules_waiting", message: KEY_CALL_MESSAGES.rules_waiting });
    const scope = await w.scope(PEOPLE.nina);
    const id = workRuleId(LUMEN_US, "House rule number 1.");
    expect((await dropRule(scope, id, { rev: stored("House rule number 1.").updatedAt }, w.deps)).ok).toBe(true);
    expect(await offer(call)).toMatchObject({ ok: false, status: 429, error: "rules_full_key", message: KEY_CALL_MESSAGES.rules_full_key });
    // Tomorrow it may again.
    w.at("2026-11-27T15:00:00.000Z");
    expect(ok(await offer(call))).toMatchObject({ outcome: "suggested" });
  });

  it("gives its input as a plain shape any MCP client reads", () => {
    const schema = inputSchemaOf(KEY_TOOLS.find((t) => t.name === "suggest_rule")!) as { properties: Record<string, Record<string, unknown>>; required: string[] };
    expect(schema.required).toEqual(["words", "acts_without_asking"]);
    expect(schema.properties.words).toMatchObject({ type: "string", maxLength: 200 });
    expect(schema.properties.words).not.toHaveProperty("pattern");
  });
});
