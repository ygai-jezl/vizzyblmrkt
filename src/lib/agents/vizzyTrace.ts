import { isoWeekOf } from "@/lib/connectors/period";
import { addToVizzyWeek } from "@/lib/tenant/loops";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { CounterTree } from "@/lib/types/loopDay";
import { ENGINE_CODES, MODEL_RE, THINK, TOOL_STATUS, TURN_PACKS_MAX, VizzyStampSchema, type EngineCode, type ModelCalls, type ToolCalls, type ToolStatus, type TurnOutcome, type TurnTrace, type VizzyStamp } from "@/lib/types/vizzyTrace";
import type { VertexEvent } from "./agentRuntime";
import { isStampInputsEnabled, isVizzyTraceEnabled } from "./flags";

/**
 * Each Vizzy chat turn counted for its brand by the version of Vizzy that answered it
 * (VIZZY_TRACE_ENABLED). The chat route reads each event of the engine's stream into a TurnTrace
 * with traceEvent, then countVizzyTurn adds the turn to the brand's `vw:` week in loop_days, in the
 * brand's own region, through forTenant (src/lib/tenant/loops.ts).
 *
 * What is counted: the turn and how it ended, by the hashes of Vizzy's prompt (core), its code and
 * the whole version (vz), as Vizzy's stamp names them (src/lib/types/vizzyTrace.ts); its model
 * calls by model, with the thinking setting each carried and the tokens; its calls by agent; its
 * tool calls and replies by tool; what the engine said went wrong; and hand offs between agents.
 * A turn with no stamp counts under "none". With STAMP_INPUTS_ENABLED, also what the turn's inputs
 * came to (src/lib/agents/inputs.ts): counts only, never a pack or part hash. Never message text,
 * tool arguments or replies, error messages, or any id of a person, chat or trace.
 *
 * Reading an event never throws, whatever the stream sends, and the count never throws either, so
 * a bad event or a failed write can never break a person's turn. Server only.
 */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const amount = (...values: unknown[]): number => {
  const n = values.find((v) => typeof v === "number" && Number.isFinite(v));
  return typeof n === "number" && n > 0 ? Math.floor(n) : 0;
};
const zeros = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

/** A fresh trace for one turn. */
export function newTurnTrace(): TurnTrace {
  return {
    stamp: null,
    models: new Map(),
    agents: new Map(),
    tools: new Map(),
    toolHash: new Map(),
    eng: zeros(ENGINE_CODES),
    engineErrors: 0,
    hand: 0,
    mixed: false,
    u: { bad_stamp: 0, unknown_tool: 0, trace_error: 0 },
    packs: new Map(),
    packsLeftOut: new Set(),
  };
}

/** Finish reasons that are a normal end. */
const NORMAL_FINISH = new Set(["STOP", "FINISH_REASON_UNSPECIFIED"]);
/** Finish and block reasons the model's safety filters give. */
const SAFETY = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT"]);

/** An error code or finish reason's class. */
export function engineClass(code: string): EngineCode {
  const c = code.trim().toUpperCase();
  if (c === "MAX_TOKENS") return "max_tokens";
  if (SAFETY.has(c)) return "safety";
  if (c === "MALFORMED_FUNCTION_CALL") return "malformed_call";
  return "other";
}

/** Reply statuses that mean the tool did its work. */
const OK_STATUS = new Set(["success", "ok", "started", "ready", "existing", "empty", "nothing_to_add"]);

/** A tool reply's status class. */
export function toolStatusClass(status: unknown): ToolStatus {
  const s = str(status);
  if (OK_STATUS.has(s)) return "ok";
  if (s === "error") return "error";
  if (s === "unavailable") return "unavailable";
  if (s.startsWith("needs_")) return "needs";
  return "other";
}

/** The outcome for an engine that answered with this status. */
export function upstreamOutcome(status: number): TurnOutcome {
  if (status === 429) return "upstream_429";
  if (status >= 400 && status < 500) return "upstream_4xx";
  return "upstream_5xx";
}

/** A model call's key: the stamp's model, else a model version that reads as one, else "other". */
const modelKey = (stamp: VizzyStamp | null, version: unknown): string => {
  if (stamp) return stamp.model;
  const v = str(version);
  return MODEL_RE.test(v) ? v : "other";
};

function modelCalls(trace: TurnTrace, key: string): ModelCalls {
  let m = trace.models.get(key);
  if (!m) {
    m = { calls: 0, think: zeros(THINK), tok: { total: 0, input: 0, output: 0, thinking: 0, cached: 0 } };
    trace.models.set(key, m);
  }
  return m;
}

function toolCalls(trace: TurnTrace, key: string): ToolCalls {
  let t = trace.tools.get(key);
  if (!t) {
    t = { calls: 0, ...zeros(TOOL_STATUS) };
    trace.tools.set(key, t);
  }
  return t;
}

/**
 * Read one stream event into the turn's trace. Total: it returns at once for anything that isn't a
 * plain object or is a partial event, and guards every nested read, so no event can make it throw.
 * The stamp is read only through VizzyStampSchema.safeParse.
 */
export function traceEvent(evt: unknown, trace: TurnTrace): void {
  if (!isObj(evt)) return;
  const e = evt as VertexEvent & Obj;
  if (e.partial === true) return;

  // What the engine said went wrong: an error record, or an error code (a model call that ended
  // with no content) make the turn an engine error; a finish reason on a reply with content is
  // only counted.
  if (e.error !== undefined && e.error !== null && e.error !== false) {
    trace.eng.stream_error += 1;
    trace.engineErrors += 1;
  }
  const code = str(e.error_code) || str(e.errorCode);
  if (code) {
    trace.eng[engineClass(code)] += 1;
    trace.engineErrors += 1;
  } else {
    const finish = str(e.finish_reason) || str(e.finishReason);
    if (finish && !NORMAL_FINISH.has(finish.trim().toUpperCase())) trace.eng[engineClass(finish)] += 1;
  }

  // The stamp, if this event carries one.
  let stamp: VizzyStamp | null = null;
  const meta = isObj(e.custom_metadata) ? e.custom_metadata : isObj(e.customMetadata) ? e.customMetadata : null;
  if (meta && Object.prototype.hasOwnProperty.call(meta, "vizzy")) {
    const parsed = VizzyStampSchema.safeParse(meta.vizzy);
    if (parsed.success) stamp = parsed.data;
    else trace.u.bad_stamp += 1;
  }
  if (stamp) {
    if (!trace.stamp) trace.stamp = { vz: stamp.vz, core: stamp.core, code: stamp.code };
    else if (trace.stamp.vz !== stamp.vz) trace.mixed = true;
    for (const [name, hash] of Object.entries(stamp.tools ?? {})) trace.toolHash.set(name, hash);
    // The pack of inputs in force at this call, with its part tokens the first time a stamp gives them.
    // The turn keeps the TURN_PACKS_MAX packs named last: a turn's tokens only add up, so the pack
    // the answer was written with is the last one named, and the one left out is the oldest.
    if (stamp.pack) {
      const had = trace.packs.get(stamp.pack);
      trace.packs.delete(stamp.pack);
      trace.packs.set(stamp.pack, had ?? (stamp.parts ? [...stamp.parts] : null));
      trace.packsLeftOut.delete(stamp.pack);
      if (trace.packs.size > TURN_PACKS_MAX) {
        const oldest = trace.packs.keys().next().value as string;
        trace.packs.delete(oldest);
        trace.packsLeftOut.add(oldest);
      }
    }
  }

  // A model call: a stamped response, or one that reported tokens.
  const usage = isObj(e.usage_metadata) ? e.usage_metadata : isObj(e.usageMetadata) ? e.usageMetadata : null;
  const total = usage ? amount(usage.total_token_count, usage.totalTokenCount) : 0;
  if (stamp || total > 0) {
    const m = modelCalls(trace, modelKey(stamp, e.model_version ?? e.modelVersion));
    m.calls += 1;
    if (stamp) {
      m.think[stamp.think] += 1;
      trace.agents.set(stamp.agent, (trace.agents.get(stamp.agent) ?? 0) + 1);
    }
    if (usage && total > 0) {
      m.tok.total += total;
      m.tok.input += amount(usage.prompt_token_count, usage.promptTokenCount) + amount(usage.tool_use_prompt_token_count, usage.toolUsePromptTokenCount);
      m.tok.output += amount(usage.candidates_token_count, usage.candidatesTokenCount);
      m.tok.thinking += amount(usage.thoughts_token_count, usage.thoughtsTokenCount);
      m.tok.cached += amount(usage.cached_content_token_count, usage.cachedContentTokenCount);
    }
  }

  // Tool calls, by the hash the same event's stamp gives them, and replies, by their call's hash.
  const content = isObj(e.content) ? e.content : null;
  const parts = content && Array.isArray(content.parts) ? (content.parts as unknown[]) : [];
  for (const part of parts) {
    if (!isObj(part)) continue;
    const call = isObj(part.function_call) ? part.function_call : isObj(part.functionCall) ? part.functionCall : null;
    if (call) {
      const name = str(call.name);
      const hash = stamp?.tools && Object.prototype.hasOwnProperty.call(stamp.tools, name) ? stamp.tools[name] : undefined;
      if (name === "transfer_to_agent") trace.hand += 1;
      else if (hash) toolCalls(trace, `${name}#${hash}`).calls += 1;
      else trace.u.unknown_tool += 1;
    }
    const reply = isObj(part.function_response) ? part.function_response : isObj(part.functionResponse) ? part.functionResponse : null;
    if (reply) {
      const name = str(reply.name);
      const hash = trace.toolHash.get(name);
      if (hash) toolCalls(trace, `${name}#${hash}`)[toolStatusClass(isObj(reply.response) ? reply.response.status : undefined)] += 1;
    }
  }
}

/** The counters one turn adds to its brand's week. Only what the trace holds: no words and no ids. */
export function vizzyWeekTree(trace: TurnTrace, outcome: TurnOutcome, mode: "thinking" | "fast"): CounterTree {
  const turn = (): CounterTree => ({ turns: 1, out: { [outcome]: 1 } });
  const s = trace.stamp;
  const model: CounterTree = {};
  for (const [key, m] of trace.models) model[key] = { ...turn(), calls: m.calls, think: { ...m.think }, tok: { ...m.tok } };
  if (trace.models.size === 0) model.none = turn();
  const agent: CounterTree = {};
  for (const [key, calls] of trace.agents) agent[key] = { turns: 1, calls };
  const tool: CounterTree = {};
  for (const [key, t] of trace.tools) tool[key] = { ...t };
  return {
    turns: 1,
    out: { [outcome]: 1 },
    sent: { [mode]: 1 },
    core: { [s?.core ?? "none"]: turn() },
    code: { [s?.code ?? "none"]: turn() },
    // Each version also names its core and code, so a reader can say which prompt and code it ran.
    vz: { [s?.vz ?? "none"]: s ? { ...turn(), core: { [s.core]: 1 }, code: { [s.code]: 1 } } : turn() },
    model,
    agent,
    tool,
    eng: { ...trace.eng },
    hand: trace.hand,
    // What the turn's inputs came to, once kept (STAMP_INPUTS_ENABLED): counts only, zeros left out by the write.
    ...(trace.inputs && isStampInputsEnabled() ? { inputs: { ...trace.inputs } } : {}),
    u: {
      ...trace.u,
      // A turn Vizzy answered with model calls but no stamp; a turn that never reached Vizzy isn't one.
      no_stamp: !s && trace.models.size > 0 ? 1 : 0,
      mixed: trace.mixed ? 1 : 0,
    },
  };
}

export interface CountVizzyTurnDeps {
  db?: FirestoreLike;
  now?: Date;
}

/**
 * Add one turn to its brand's week, while VIZZY_TRACE_ENABLED is on. Never throws: a count that
 * fails is let go with a warning, so it never fails the turn it counts (the meter's rule).
 */
export async function countVizzyTurn(ctx: TenantContext, trace: TurnTrace, outcome: TurnOutcome, mode: "thinking" | "fast", deps: CountVizzyTurnDeps = {}): Promise<void> {
  if (!isVizzyTraceEnabled()) return;
  try {
    const week = isoWeekOf((deps.now ?? new Date()).toISOString().slice(0, 10));
    await addToVizzyWeek(ctx, week, vizzyWeekTree(trace, outcome, mode), deps.db);
  } catch (err) {
    console.warn("[vizzy-trace] counting the turn failed", err instanceof Error ? err.message.slice(0, 200) : "error");
  }
}
