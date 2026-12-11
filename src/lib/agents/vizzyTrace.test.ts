import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOOP_DAYS, loopDayTtlAt } from "@/lib/tenant/loops";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { TURN_OUTCOMES, type TurnTrace } from "@/lib/types/vizzyTrace";
import { countVizzyTurn, engineClass, newTurnTrace, toolStatusClass, traceEvent, upstreamOutcome, vizzyWeekTree } from "./vizzyTrace";

// VIZZY_TRACE_ENABLED: each chat turn read from the engine's stream and counted for Hearth Bakery
// by the version of Vizzy that answered it, with no words and no person.

const hearth: TenantContext = { tenantId: "ten_hearth", region: "us", source: "idtoken", userId: "usr_maya" };
const lumen: TenantContext = { tenantId: "ten_lumen", region: "us", source: "idtoken", userId: "usr_ana" };
const NOW = new Date("2026-12-03T10:00:00.000Z");
const WEEK = "2026-W49";

/** A valid stamp, as Vizzy sends it. */
const stamp = (over: Record<string, unknown> = {}) => ({
  s: 1,
  vz: "3fa91c",
  core: "f20114",
  code: "b7e402",
  agent: "vizzy_root#f20114",
  model: "gemini-3.8-flash",
  think: "thinking",
  adk: "2.2.0",
  ...over,
});
const usage = (total: number) => ({ total_token_count: total, prompt_token_count: total - 10, candidates_token_count: 10 });
/** A model reply with text, stamped. */
const reply = (text = "Hi", over: Record<string, unknown> = {}, s: Record<string, unknown> | null = stamp()) => ({
  content: { role: "model", parts: [{ text }] },
  usage_metadata: usage(100),
  model_version: "gemini-3.8-flash-001",
  ...(s ? { custom_metadata: { vizzy: s } } : {}),
  ...over,
});
/** A model reply calling a tool, stamped with that tool's hash. */
const call = (name: string, hash: string | null = "4e5f6a", s: Record<string, unknown> = {}) => ({
  content: { role: "model", parts: [{ function_call: { name, args: { brand: "Hearth Bakery", query: "secret plans" } } }] },
  usage_metadata: usage(50),
  custom_metadata: { vizzy: stamp({ ...(hash ? { tools: { [name]: hash } } : {}), ...s }) },
});
const toolReply = (name: string, response: unknown) => ({ content: { role: "user", parts: [{ function_response: { name, response } }] } });

function traceOf(events: unknown[]): TurnTrace {
  const t = newTurnTrace();
  for (const e of events) traceEvent(e, t);
  return t;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("reading the stamp", () => {
  it("reads it from custom_metadata and from customMetadata", () => {
    expect(traceOf([reply()]).stamp).toEqual({ vz: "3fa91c", core: "f20114", code: "b7e402" });
    const camel = { content: { role: "model", parts: [{ text: "Hi" }] }, customMetadata: { vizzy: stamp({ vz: "aaaaaa" }) } };
    expect(traceOf([camel]).stamp).toEqual({ vz: "aaaaaa", core: "f20114", code: "b7e402" });
  });

  it("ignores partial events for stamps, tools and tokens", () => {
    const t = traceOf([{ ...reply(), partial: true }, { ...call("get_usage"), partial: true }]);
    expect(t.stamp).toBeNull();
    expect(t.models.size).toBe(0);
    expect(t.tools.size).toBe(0);
    expect(t.u.unknown_tool).toBe(0);
  });

  it("counts a bad stamp as bad and the event as unstamped", () => {
    const bad = [
      stamp({ s: 2 }),
      stamp({ vz: "3FA91C" }),
      stamp({ core: "f2011" }),
      Object.fromEntries(Object.entries(stamp()).filter(([k]) => k !== "code")),
      stamp({ model: "gemini 3.8 flash" }),
      stamp({ tools: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`tool_${i}`, "4e5f6a"])) }),
      stamp({ think: "deep" }),
      stamp({ agent: "root" }),
      null,
      "3fa91c",
    ];
    for (const s of bad) {
      const t = traceOf([{ content: { role: "model", parts: [{ text: "Hi" }] }, custom_metadata: { vizzy: s } }]);
      expect(t.u.bad_stamp, JSON.stringify(s)).toBe(1);
      expect(t.stamp, JSON.stringify(s)).toBeNull();
    }
  });

  it("keeps the first stamp of a turn, and marks a turn whose stamps name two versions as mixed", () => {
    const t = traceOf([reply("a"), reply("b", {}, stamp({ vz: "000001" })), reply("c")]);
    expect(t.stamp?.vz).toBe("3fa91c");
    expect(t.mixed).toBe(true);
    const tree = vizzyWeekTree(t, "done", "thinking");
    expect(tree.vz).toEqual({ "3fa91c": { turns: 1, out: { done: 1 }, core: { f20114: 1 }, code: { b7e402: 1 } } });
    expect((tree.u as Record<string, number>).mixed).toBe(1);
  });

  it("drops unknown keys from a stamp and accepts a pack of 12 hex with its part tokens", () => {
    const t = traceOf([reply("Hi", {}, stamp({ pack: "abcdef012345", parts: ["0a1b2c3d4e5f", "t:get_usage#4e5f6a"], extra: "words" }))]);
    expect(t.stamp).toEqual({ vz: "3fa91c", core: "f20114", code: "b7e402" });
    expect(t.u.bad_stamp).toBe(0);
    expect([...t.packs]).toEqual([["abcdef012345", ["0a1b2c3d4e5f", "t:get_usage#4e5f6a"]]]);
  });

  it("counts a stamp with a pack or part tokens of another shape as bad, and keeps no pack from it", () => {
    for (const bad of [{ pack: "abcdef" }, { pack: "abcdef012345", parts: ["Hearth Bakery"] }, { pack: "abcdef012345", parts: Array.from({ length: 33 }, () => "0a1b2c3d4e5f") }]) {
      const t = traceOf([reply("Hi", {}, stamp(bad))]);
      expect(t.u.bad_stamp, JSON.stringify(bad).slice(0, 60)).toBe(1);
      expect(t.packs.size).toBe(0);
    }
  });

  it("keeps each pack once, with the first tokens a stamp gives it", () => {
    const t = traceOf([
      reply("Hi", {}, stamp({ pack: "aaaaaaaaaaaa" })),
      reply("Hi", {}, stamp({ pack: "aaaaaaaaaaaa", parts: ["0a1b2c3d4e5f"] })),
      reply("Hi", {}, stamp({ pack: "aaaaaaaaaaaa", parts: ["ffffffffffff"] })),
    ]);
    expect([...t.packs]).toEqual([["aaaaaaaaaaaa", ["0a1b2c3d4e5f"]]]);
    expect(t.packsLeftOut.size).toBe(0);
  });

  it("keeps the last 8 packs a turn names, so the answer's own pack is never the one left out", () => {
    const b = (i: number) => `bbbbbbbbbb${String(i).padStart(2, "0")}`;
    const t = traceOf([
      reply("Hi", {}, stamp({ pack: "aaaaaaaaaaaa", parts: ["0a1b2c3d4e5f"] })),
      ...Array.from({ length: 6 }, (_, i) => reply("Hi", {}, stamp({ pack: b(i), parts: ["0a1b2c3d4e5f", `t:get_usage#${String(i).padStart(6, "0")}`] }))),
      // The first pack named again moves to the end, with the tokens it first had.
      reply("Hi", {}, stamp({ pack: "aaaaaaaaaaaa" })),
      // Past 8, the pack named longest ago goes.
      ...[6, 7, 8].map((i) => reply("Hi", {}, stamp({ pack: b(i) }))),
    ]);
    expect(t.packs.size).toBe(8);
    expect([...t.packs.keys()]).toEqual([b(2), b(3), b(4), b(5), "aaaaaaaaaaaa", b(6), b(7), b(8)]);
    expect(t.packs.get("aaaaaaaaaaaa")).toEqual(["0a1b2c3d4e5f"]);
    expect([...t.packsLeftOut].sort()).toEqual([b(0), b(1)]);
    // No pack or part hash is ever counted on the week.
    expect(JSON.stringify(vizzyWeekTree(t, "done", "thinking"))).not.toMatch(/aaaaaaaaaaaa|bbbbbbbbbb|0a1b2c3d4e5f/);
  });
});

describe("a stream we don't control", () => {
  it("never throws, whatever an event holds, and leaves the trace as it was", () => {
    const odd: unknown[] = [
      null,
      undefined,
      42,
      "data",
      [],
      [reply()],
      true,
      { custom_metadata: "x" },
      { custom_metadata: { vizzy: null } },
      { customMetadata: [] },
      { content: "text" },
      { content: { parts: "not a list" } },
      { content: { parts: [null, 7, "x", { function_response: { name: "get_usage", response: null } }, { function_response: { name: "get_usage", response: "done" } }] } },
      { content: { parts: [{ function_response: null }, { function_call: "x" }] } },
      { usage_metadata: "lots" },
      { usage_metadata: { total_token_count: "100" } },
      { usage_metadata: { total_token_count: Number.NaN } },
      { error_code: 5 },
      { finish_reason: { reason: "STOP" } },
    ];
    const t = newTurnTrace();
    for (const e of odd) expect(() => traceEvent(e, t)).not.toThrow();
    expect(t.stamp).toBeNull();
    expect(t.models.size).toBe(0);
    expect(t.tools.size).toBe(0);
    expect(t.engineErrors).toBe(0);
    expect(t.u).toEqual({ bad_stamp: 1, unknown_tool: 0, trace_error: 0 });
    expect(() => vizzyWeekTree(t, "done", "fast")).not.toThrow();
  });

  it("counts a call with no name as an unknown tool, and a reply to it as nothing", () => {
    const t = traceOf([{ content: { role: "model", parts: [{ function_call: { args: {} } }] }, custom_metadata: { vizzy: stamp({ tools: { get_usage: "4e5f6a" } }) } }, toolReply("", { status: "success" })]);
    expect(t.u.unknown_tool).toBe(1);
    expect(t.tools.size).toBe(0);
  });
});

describe("tools", () => {
  it("counts a call by name and hash only when the same event's stamp names it", () => {
    const t = traceOf([call("get_usage"), call("get_learning", null), call("transfer_to_agent", null)]);
    expect([...t.tools.keys()]).toEqual(["get_usage#4e5f6a"]);
    expect(t.tools.get("get_usage#4e5f6a")?.calls).toBe(1);
    // A name the model made up, which Vizzy's stamp doesn't name.
    expect(t.u.unknown_tool).toBe(1);
    expect(t.hand).toBe(1);
  });

  it("counts a reply by its status class, under its call's hash", () => {
    const statuses: Array<[unknown, string]> = [
      ["success", "ok"],
      ["ok", "ok"],
      ["started", "ok"],
      ["ready", "ok"],
      ["existing", "ok"],
      ["empty", "ok"],
      ["nothing_to_add", "ok"],
      ["error", "error"],
      ["unavailable", "unavailable"],
      ["needs_workspace", "needs"],
      ["needs_choice", "needs"],
      ["queued", "other"],
      [undefined, "other"],
      [3, "other"],
    ];
    for (const [status, cls] of statuses) expect(toolStatusClass(status), String(status)).toBe(cls);
    const t = traceOf([
      call("draft_content_plan", "c0ffee"),
      toolReply("draft_content_plan", { status: "success", planId: "pl_1" }),
      toolReply("draft_content_plan", { status: "needs_workspace", message: "Which programme?" }),
      toolReply("draft_content_plan", { message: "no status" }),
      // A reply to a tool no stamp named this turn is not counted.
      toolReply("get_usage", { status: "error" }),
    ]);
    expect(Object.fromEntries(t.tools)).toEqual({ "draft_content_plan#c0ffee": { calls: 1, ok: 1, error: 0, unavailable: 0, needs: 1, other: 1 } });
  });
});

describe("models and tokens", () => {
  it("counts tokens and calls under the stamp's model, and the thinking setting per call", () => {
    const t = traceOf([reply("a"), reply("b", {}, stamp({ think: "fast" })), reply("c", { model_version: "gemini-3.8-pro" }, stamp({ model: "gemini-3.8-pro", think: "default" }))]);
    expect(Object.fromEntries(t.models)).toEqual({
      "gemini-3.8-flash": { calls: 2, think: { thinking: 1, fast: 1, default: 0, other: 0 }, tok: { total: 200, input: 180, output: 20, thinking: 0, cached: 0 } },
      "gemini-3.8-pro": { calls: 1, think: { thinking: 0, fast: 0, default: 1, other: 0 }, tok: { total: 100, input: 90, output: 10, thinking: 0, cached: 0 } },
    });
    expect(Object.fromEntries(t.agents)).toEqual({ "vizzy_root#f20114": 3 });
  });

  it("without a stamp, keys tokens by the model version only when it reads as a model, else other", () => {
    const t = traceOf([
      reply("a", { model_version: "gemini-3.8-flash-001" }, null),
      reply("b", { model_version: "gemini 3.8 flash" }, null),
      reply("c", { model_version: "g".repeat(200) }, null),
      reply("d", { model_version: "__name__" }, null),
      reply("e", { model_version: undefined, usage_metadata: { totalTokenCount: 7, promptTokenCount: 5, candidatesTokenCount: 2, thoughtsTokenCount: 0, cachedContentTokenCount: 4 } }, null),
    ]);
    expect([...t.models.keys()].sort()).toEqual(["gemini-3.8-flash-001", "other"]);
    expect(t.models.get("other")?.calls).toBe(4);
    expect(t.models.get("other")?.tok).toEqual({ total: 307, input: 275, output: 32, thinking: 0, cached: 4 });
    // Not stamped, so no thinking setting is known.
    expect(t.models.get("other")?.think).toEqual({ thinking: 0, fast: 0, default: 0, other: 0 });
  });
});

describe("what the engine said went wrong", () => {
  it("maps error codes to classes and makes the turn an engine error", () => {
    expect(["SAFETY", "MAX_TOKENS", "MALFORMED_FUNCTION_CALL", "PROHIBITED_CONTENT", "RECITATION", "SOMETHING_NEW"].map(engineClass)).toEqual([
      "safety",
      "max_tokens",
      "malformed_call",
      "safety",
      "other",
      "other",
    ]);
    const t = traceOf([
      { error_code: "SAFETY", error_message: "Blocked for words we never read", finish_reason: "SAFETY" },
      { errorCode: "MAX_TOKENS" },
      { error_code: "MALFORMED_FUNCTION_CALL" },
      { error_code: "SOMETHING_NEW" },
    ]);
    expect(t.eng).toEqual({ max_tokens: 1, safety: 1, malformed_call: 1, stream_error: 0, other: 1 });
    expect(t.engineErrors).toBe(4);
  });

  it("counts a finish reason on a reply with content, and leaves the turn done", () => {
    const t = traceOf([reply("A long answer, cut short", { finish_reason: "MAX_TOKENS" }), reply("ok", { finish_reason: "STOP" })]);
    expect(t.eng.max_tokens).toBe(1);
    expect(t.engineErrors).toBe(0);
  });

  it("counts an error record as a stream error", () => {
    const t = traceOf([{ error: { code: 500, message: "Internal" } }, { error: "boom" }]);
    expect(t.eng.stream_error).toBe(2);
    expect(t.engineErrors).toBe(2);
  });

  it("names the outcome for each engine status", () => {
    expect([429, 403, 400, 404, 500, 503].map(upstreamOutcome)).toEqual(["upstream_429", "upstream_4xx", "upstream_4xx", "upstream_4xx", "upstream_5xx", "upstream_5xx"]);
  });
});

describe("the week's counters", () => {
  it("count a turn under its stamp's parts, its models, agents and tools", () => {
    const t = traceOf([
      reply("Let me look"),
      call("get_usage"),
      toolReply("get_usage", { status: "success", used: 12 }),
      { ...call("transfer_to_agent", null), custom_metadata: { vizzy: stamp() } },
      reply("Done", {}, stamp({ agent: "lifecycle_ops_agent#9c1d2e", think: "default" })),
    ]);
    expect(vizzyWeekTree(t, "done", "thinking")).toEqual({
      turns: 1,
      out: { done: 1 },
      sent: { thinking: 1 },
      core: { f20114: { turns: 1, out: { done: 1 } } },
      code: { b7e402: { turns: 1, out: { done: 1 } } },
      vz: { "3fa91c": { turns: 1, out: { done: 1 }, core: { f20114: 1 }, code: { b7e402: 1 } } },
      model: {
        "gemini-3.8-flash": { turns: 1, out: { done: 1 }, calls: 4, think: { thinking: 3, fast: 0, default: 1, other: 0 }, tok: { total: 300, input: 260, output: 40, thinking: 0, cached: 0 } },
      },
      agent: { "vizzy_root#f20114": { turns: 1, calls: 3 }, "lifecycle_ops_agent#9c1d2e": { turns: 1, calls: 1 } },
      tool: { "get_usage#4e5f6a": { calls: 1, ok: 1, error: 0, unavailable: 0, needs: 0, other: 0 } },
      eng: { max_tokens: 0, safety: 0, malformed_call: 0, stream_error: 0, other: 0 },
      hand: 1,
      u: { bad_stamp: 0, unknown_tool: 0, trace_error: 0, no_stamp: 0, mixed: 0 },
    });
  });

  it("count a turn with no stamp under none, and a turn that never reached Vizzy under the none model", () => {
    const unstamped = vizzyWeekTree(traceOf([reply("Hi", {}, null)]), "done", "fast");
    expect(unstamped.vz).toEqual({ none: { turns: 1, out: { done: 1 } } });
    expect(unstamped.core).toEqual({ none: { turns: 1, out: { done: 1 } } });
    expect(unstamped.code).toEqual({ none: { turns: 1, out: { done: 1 } } });
    expect((unstamped.u as Record<string, number>).no_stamp).toBe(1);
    const never = vizzyWeekTree(newTurnTrace(), "upstream_5xx", "thinking");
    expect(never.model).toEqual({ none: { turns: 1, out: { upstream_5xx: 1 } } });
    expect((never.u as Record<string, number>).no_stamp).toBe(0);
  });

  it("cover every outcome", () => {
    for (const outcome of TURN_OUTCOMES) {
      const tree = vizzyWeekTree(newTurnTrace(), outcome, "thinking");
      expect(tree.out, outcome).toEqual({ [outcome]: 1 });
      expect(tree.vz, outcome).toEqual({ none: { turns: 1, out: { [outcome]: 1 } } });
    }
    expect(TURN_OUTCOMES).toHaveLength(9);
  });

  it("hold no words and no ids, whatever the events carried", () => {
    const t = traceOf([
      { ...reply("Hearth Bakery's secret sourdough plan"), traceId: "trace_123", user_id: "usr_maya", session_id: "sess_9", invocation_id: "e-42" },
      call("get_usage"),
      toolReply("get_usage", { status: "error", message: "maya@example.com has no access" }),
      { error_code: "SAFETY", error_message: "Blocked: sourdough recipe" },
    ]);
    const json = JSON.stringify(vizzyWeekTree(t, "engine", "thinking"));
    for (const word of ["sourdough", "Hearth", "secret", "trace_123", "usr_maya", "sess_9", "e-42", "maya@example.com", "Blocked", "brand", "plans"]) expect(json, word).not.toContain(word);
  });
});

describe("countVizzyTurn", () => {
  let db: FakeFirestore;
  beforeEach(() => {
    db = new FakeFirestore();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  it("touches nothing while the switch is off", async () => {
    await countVizzyTurn(hearth, traceOf([reply()]), "done", "thinking", { db, now: NOW });
    expect(db.collectionCalls(LOOP_DAYS)).toBe(0);
  });

  it("adds each turn to the brand's own week, with its expiry, and never another brand's", async () => {
    vi.stubEnv("VIZZY_TRACE_ENABLED", "true");
    await countVizzyTurn(lumen, traceOf([reply()]), "done", "fast", { db, now: NOW });
    const lumenBefore = structuredClone(db.raw(LOOP_DAYS, `vw:ten_lumen:${WEEK}`));
    await countVizzyTurn(hearth, traceOf([reply()]), "done", "thinking", { db, now: NOW });
    await countVizzyTurn(hearth, traceOf([{ error_code: "SAFETY" }]), "engine", "fast", { db, now: NOW });
    const doc = db.raw(LOOP_DAYS, `vw:ten_hearth:${WEEK}`);
    expect(doc?.tenantId).toBe("ten_hearth");
    expect(doc?.ttlAt).toEqual(loopDayTtlAt("vizzy", WEEK));
    const d = doc?.d as Record<string, Record<string, unknown>>;
    expect(d.turns).toBe(2);
    expect(d.out).toEqual({ done: 1, engine: 1 });
    expect(d.sent).toEqual({ thinking: 1, fast: 1 });
    expect(d.vz).toEqual({ "3fa91c": { turns: 1, out: { done: 1 }, core: { f20114: 1 }, code: { b7e402: 1 } }, none: { turns: 1, out: { engine: 1 } } });
    expect(d.eng).toEqual({ safety: 1 });
    expect(Object.keys(doc ?? {}).sort()).toEqual(["d", "tenantId", "ttlAt"]);
    expect(db.raw(LOOP_DAYS, `vw:ten_lumen:${WEEK}`)).toEqual(lumenBefore);
  });

  it("only warns when the count can't be made: a failing database, a brand with no region, or a trace it can't read", async () => {
    vi.stubEnv("VIZZY_TRACE_ENABLED", "true");
    const down = {
      collection: () => {
        throw new Error("unavailable");
      },
    } as unknown as FirestoreLike;
    await expect(countVizzyTurn(hearth, traceOf([reply()]), "done", "thinking", { db: down, now: NOW })).resolves.toBeUndefined();
    await expect(countVizzyTurn({ ...hearth, region: undefined } as unknown as TenantContext, newTurnTrace(), "done", "thinking", { db, now: NOW })).resolves.toBeUndefined();
    const broken = { ...newTurnTrace(), models: null } as unknown as TurnTrace;
    await expect(countVizzyTurn(hearth, broken, "done", "thinking", { db, now: NOW })).resolves.toBeUndefined();
    expect(console.warn).toHaveBeenCalledTimes(3);
    expect(db.dump(LOOP_DAYS)).toEqual([]);
  });
});
