import { z } from "zod";
import type { ModelTokens } from "./usageMeter";

/**
 * Vizzy's version stamp and one chat turn's trace (VIZZY_TRACE_ENABLED, src/lib/agents/vizzyTrace.ts).
 *
 * Vizzy writes the stamp into each model response's `custom_metadata.vizzy` while it is deployed
 * with VIZZY_STAMP_ENABLED=true (agents/root_agent). It holds short hashes and names only:
 * which version of Vizzy answered (vz, and its prompt and code parts), the agent and its hash, the
 * model actually sent, the thinking setting actually applied, the ADK version and the tools the
 * response called. With STAMP_INPUTS_ENABLED, when the turn's envelope carried `packEnv`, it also
 * names the pack of inputs in force at that call (`pack`, 12 hex), and the first time a pack shows in
 * the turn, its part tokens (`parts`: src/lib/agents/inputs.ts). Never words. The app reads it only
 * through VizzyStampSchema.safeParse, which is closed: every part has a strict shape, and anything
 * else is dropped.
 *
 * Pure: shapes only.
 */

/** A short hash: 6 lower case hex digits. */
export const HASH_RE = /^[0-9a-f]{6}$/;
/** An agent's or a tool's name. */
export const NAME_RE = /^[a-z][a-z0-9_]{0,63}$/;
/** An agent and its hash: `lifecycle_ops_agent#9c1d2e`. */
export const AGENT_RE = /^[a-z][a-z0-9_]{0,63}#[0-9a-f]{6}$/;
/** A model id as sent, such as `gemini-3.8-flash`; it starts with a letter or digit, so it is never a reserved field name. */
export const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
/** The ADK version, such as `2.2.0`. */
export const ADK_RE = /^[0-9][0-9A-Za-z.+_-]{0,31}$/;

/** The thinking setting a model call carried: budget -1, budget 0, none, or anything else. */
export const THINK = ["thinking", "fast", "default", "other"] as const;
export type Think = (typeof THINK)[number];

/** The most tools one stamp names. */
export const STAMP_TOOLS_MAX = 32;

/** A pack of inputs: 12 lower case hex digits. */
export const PACK_RE = /^[0-9a-f]{12}$/;
/** A part token: a part's hash, or a tool reply with no part as `<name>#<hash>` after `t:`. */
export const PART_TOKEN_RE = /^(?:[0-9a-f]{12}|t:[a-z][a-z0-9_]{0,63}#[0-9a-f]{6})$/;
/** The most part tokens one stamp names. */
export const STAMP_PARTS_MAX = 32;
/** The most packs a turn keeps. */
export const TURN_PACKS_MAX = 8;

const Hash = z.string().regex(HASH_RE);

export const VizzyStampSchema = z.object({
  /** The stamp's own shape version. */
  s: z.literal(1),
  /** The whole version: the ADK version, core, code, every agent and every tool. */
  vz: Hash,
  /** The root's prompt and context texts. */
  core: Hash,
  /** Every shipped .py file of Vizzy. */
  code: Hash,
  agent: z.string().regex(AGENT_RE),
  model: z.string().regex(MODEL_RE),
  think: z.enum(THINK),
  adk: z.string().regex(ADK_RE),
  /** The tools this response called, by name, each with its hash. */
  tools: z
    .record(z.string().regex(NAME_RE), Hash)
    .refine((t) => Object.keys(t).length <= STAMP_TOOLS_MAX)
    .optional(),
  /** The hash of the inputs in force at this call (STAMP_INPUTS_ENABLED): the envelope's part and the parts read so far this turn. */
  pack: z.string().regex(PACK_RE).optional(),
  /** The pack's part tokens, sent the first time a pack shows in a turn, and only when there are at most STAMP_PARTS_MAX. */
  parts: z.array(z.string().regex(PART_TOKEN_RE)).max(STAMP_PARTS_MAX).optional(),
});
export type VizzyStamp = z.infer<typeof VizzyStampSchema>;

/**
 * How a chat turn ended, one per turn:
 * - done: the stream ended with no engine error;
 * - engine: the stream ended, but an event carried an error code or an error record;
 * - broke: it failed after the stream started;
 * - start: it failed before the stream started;
 * - upstream_429, upstream_4xx, upstream_5xx: the engine answered with that status;
 * - ended: the chat had ended (VIZZY_CHAT_EXPIRY_ENABLED);
 * - no_session: no chat of our own could be made (VIZZY_CHAT_EXPIRY_ENABLED).
 */
export const TURN_OUTCOMES = ["done", "engine", "broke", "start", "upstream_429", "upstream_4xx", "upstream_5xx", "ended", "no_session"] as const;
export type TurnOutcome = (typeof TURN_OUTCOMES)[number];

/** Classes of what the engine said went wrong, from an event's error code or finish reason, or an error record. */
export const ENGINE_CODES = ["max_tokens", "safety", "malformed_call", "stream_error", "other"] as const;
export type EngineCode = (typeof ENGINE_CODES)[number];

/** Classes of a tool's reply status. */
export const TOOL_STATUS = ["ok", "error", "unavailable", "needs", "other"] as const;
export type ToolStatus = (typeof TOOL_STATUS)[number];

/**
 * What a turn's inputs came to (STAMP_INPUTS_ENABLED), counted on Vizzy's week:
 * - with: the turn's stamps named a pack; without: it was stamped with none;
 * - kept: packs kept as lists (written now or there already); failed: packs whose write failed;
 * - mismatch: packs that didn't add up from the envelope part and their tokens, never kept;
 * - over: packs never kept for size: their tokens never came (over STAMP_PARTS_MAX), or older than the last TURN_PACKS_MAX.
 */
export const INPUTS_COUNTS = ["with", "without", "kept", "failed", "mismatch", "over"] as const;
export type InputsCounts = Record<(typeof INPUTS_COUNTS)[number], number>;

/** What the trace keeps of things it could not count as they came. */
export const TRACE_UNCOUNTED = ["no_stamp", "bad_stamp", "mixed", "unknown_tool", "trace_error"] as const;
export type TraceUncounted = (typeof TRACE_UNCOUNTED)[number];

/** One model's calls in a turn. */
export interface ModelCalls {
  calls: number;
  think: Record<Think, number>;
  tok: ModelTokens;
}

/** One tool's calls and replies in a turn. */
export type ToolCalls = { calls: number } & Record<ToolStatus, number>;

/**
 * One chat turn as the app read it from the engine's stream: counts by hashes and names only.
 * Never message text, tool arguments or replies, error messages, or any id of a person, chat or trace.
 */
export interface TurnTrace {
  /** The parts of the turn's first valid stamp; null when no event carried one. */
  stamp: { vz: string; core: string; code: string } | null;
  /** Model calls by the stamp's model, else a model version that reads as one, else "other". */
  models: Map<string, ModelCalls>;
  /** Model calls by `agent#hash`. */
  agents: Map<string, number>;
  /** Tool calls and replies by `name#hash`. */
  tools: Map<string, ToolCalls>;
  /** Each tool name the turn's stamps named, to its hash, so a reply finds its call's hash. */
  toolHash: Map<string, string>;
  eng: Record<EngineCode, number>;
  /** Events that make the turn read as an engine error: an error code or an error record. */
  engineErrors: number;
  /** Hand offs between Vizzy's agents (transfer_to_agent calls). */
  hand: number;
  /** A later stamp named another vz than the first. */
  mixed: boolean;
  u: Record<Exclude<TraceUncounted, "no_stamp" | "mixed">, number>;
  /** The last TURN_PACKS_MAX packs the turn's stamps named, oldest first, each with the first part tokens a stamp gave it (null until one does). */
  packs: Map<string, string[] | null>;
  /** Packs named before those, left out: counted, never kept. */
  packsLeftOut: Set<string>;
  /** What the turn's inputs came to, once the chat route kept them (src/lib/agents/inputs.ts keepTurnInputs). */
  inputs?: InputsCounts;
}
