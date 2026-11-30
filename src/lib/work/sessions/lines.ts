import { addRemoved, labelsIn, removedLabel, removedTotal, scanText, secretFileOfCall, secretFileName, type RemovedCounts } from "./scan";

/**
 * Which lines of a Claude Code transcript Work keeps, and how a kept line reads (K's Work slice,
 * decision S10). Pure: the server's part route and the session page use it, and the hook keeps the
 * same rules.
 *
 * Kept: every message, tool call and tool result, and every compaction summary, as Claude Code
 * wrote them, after the scan. Left out: Claude Code's own bookkeeping (lines of any other type,
 * request and file history state, the folder and version on each line), thinking signatures,
 * images, and a subagent's own lines (its answer is in the main transcript as its tool result).
 * A tool result that read a secret file (.env.local, a key file) goes whole.
 *
 * Refused, so the whole part is: a line that isn't a Claude Code transcript line, or one that
 * names another session. Claude Code's format isn't documented, so only types it knows are kept,
 * and a change shows as fewer kept lines, never a failure.
 *
 * A line longer than Work keeps is cut to a label: here when it reaches the server whole, and on
 * the computer by the hook, which then sends only the label's ids and size (`type: "cut"`). Work
 * rebuilds that label from those, never from words the hook sent.
 */

/** The longest line Work keeps; a longer one is cut to a label. */
export const TRANSCRIPT_LINE_MAX = 1024 * 1024;

/** The line types kept: messages, and the system line that marks a compaction. */
const KEPT_TYPES = new Set(["user", "assistant", "system", "summary"]);
/** The fields a kept line keeps; the rest is Claude Code's own bookkeeping, a full path among it. */
const LINE_FIELDS = ["type", "subtype", "uuid", "parentUuid", "logicalParentUuid", "sessionId", "timestamp", "isCompactSummary", "isMeta", "compactMetadata", "summary", "leafUuid", "content", "message"] as const;
const MESSAGE_FIELDS = ["role", "model", "content"] as const;
/** Fields that hold ids and fixed words, never text anyone wrote: not scanned. */
const NOT_SCANNED = new Set(["type", "subtype", "uuid", "parentUuid", "logicalParentUuid", "sessionId", "timestamp", "tool_use_id", "role", "model", "leafUuid", "trigger"]);
/** How many tool calls that read a secret file a session remembers until their results come. */
const SECRET_CALLS_KEPT = 50;

/** What carries from one part to the next: the tool calls that read a secret file, waiting for their results. */
export interface LineScanState {
  secretCalls: Array<{ id: string; file: string }>;
}

export const emptyScanState = (): LineScanState => ({ secretCalls: [] });

export type LineRefusal = "not_transcript" | "other_session";

export type LineOutcome =
  | { kind: "kept"; line: Record<string, unknown>; json: string; removed: RemovedCounts; hookRemoved: RemovedCounts }
  | { kind: "left_out" }
  | { kind: "refused"; why: LineRefusal };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

type Counts = { server: RemovedCounts; hook: RemovedCounts; done: WeakSet<object> };

/** Every string in a value through the scan; ids, fixed words and the labels put in already are left as they are. */
function scanDeep(v: unknown, removed: Counts, key: string | null, depth = 0): unknown {
  if (typeof v === "string") {
    if (key !== null && NOT_SCANNED.has(key)) return v;
    removed.hook = addRemoved(removed.hook, labelsIn(v));
    const r = scanText(v);
    removed.server = addRemoved(removed.server, r.removed);
    return r.text;
  }
  if (depth > 40) return null;
  if (Array.isArray(v)) return v.map((x) => scanDeep(x, removed, null, depth + 1));
  if (isObject(v)) {
    if (removed.done.has(v)) return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = scanDeep(x, removed, k, depth + 1);
    return out;
  }
  return v;
}

/** A block Work put in itself: kept as it is, never scanned or counted again. */
function final<T extends object>(counts: Counts, block: T): T {
  counts.done.add(block);
  return block;
}

function remember(state: LineScanState, id: string, file: string): void {
  state.secretCalls = [...state.secretCalls.filter((c) => c.id !== id), { id, file }].slice(-SECRET_CALLS_KEPT);
}

/** A tool result's content, whole, as the label for the secret file it read. */
function secretResult(block: Record<string, unknown>, file: string, counts: Counts): Record<string, unknown> {
  const label = removedLabel("secret_file", file);
  // The hook replaced it already: count its label, not a second removal.
  const already = typeof block.content === "string" && block.content === label;
  if (already) counts.hook = addRemoved(counts.hook, { secret_file: 1 });
  else counts.server = addRemoved(counts.server, { secret_file: 1 });
  const out = { type: "tool_result", tool_use_id: block.tool_use_id, ...(block.is_error === true ? { is_error: true } : {}), content: label };
  counts.done.add(out);
  return out;
}

/** A message's blocks as kept: images to their label, thinking without its signature, unknown blocks left out. */
function keptBlocks(blocks: unknown[], state: LineScanState, counts: Counts, secretOfLine: string | null): unknown[] {
  const out: unknown[] = [];
  for (const b of blocks) {
    if (typeof b === "string") {
      out.push(b);
      continue;
    }
    if (!isObject(b) || typeof b.type !== "string") continue;
    switch (b.type) {
      case "text":
        if (typeof b.text === "string") out.push({ type: "text", text: b.text });
        break;
      case "thinking":
        if (typeof b.thinking === "string" && b.thinking) out.push({ type: "thinking", thinking: b.thinking });
        break;
      case "image":
        counts.server = addRemoved(counts.server, { image: 1 });
        out.push(final(counts, { type: "text", text: removedLabel("image") }));
        break;
      case "tool_use": {
        const name = typeof b.name === "string" ? b.name : "";
        const id = typeof b.id === "string" ? b.id : "";
        const file = secretFileOfCall(name, b.input);
        if (file && id) remember(state, id, file);
        out.push({ type: "tool_use", id, name, input: b.input ?? {} });
        break;
      }
      case "tool_result": {
        const id = typeof b.tool_use_id === "string" ? b.tool_use_id : "";
        const call = state.secretCalls.find((c) => c.id === id);
        const file = call?.file ?? secretOfLine;
        if (file) {
          out.push(secretResult(b, file, counts));
          if (call) state.secretCalls = state.secretCalls.filter((c) => c.id !== id);
          break;
        }
        const content = Array.isArray(b.content) ? keptBlocks(b.content, state, counts, null) : typeof b.content === "string" ? b.content : "";
        out.push({ type: "tool_result", tool_use_id: id, ...(b.is_error === true ? { is_error: true } : {}), content });
        break;
      }
      default:
        // Redacted thinking, documents and anything new: data with no words Work needs.
        break;
    }
  }
  return out;
}

/**
 * One line as Claude Code wrote it, parsed: kept (picked, scanned, as one line of JSON), left out,
 * or refused. `state` carries the tool calls that read a secret file to their results, across
 * lines and parts; it is changed in place.
 */
export function readTranscriptLine(text: string, o: { agentSessionId: string; state: LineScanState }): LineOutcome {
  if (!text.trim()) return { kind: "left_out" };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: "refused", why: "not_transcript" };
  }
  if (!isObject(raw) || typeof raw.type !== "string") return { kind: "refused", why: "not_transcript" };
  if (typeof raw.sessionId === "string" && raw.sessionId !== o.agentSessionId) return { kind: "refused", why: "other_session" };
  if (raw.type === "cut") return cutByHook(raw);
  if (!KEPT_TYPES.has(raw.type) || raw.isSidechain === true) return { kind: "left_out" };
  if (raw.type === "system" && raw.subtype !== "compact_boundary") return { kind: "left_out" };

  const counts: Counts = { server: {}, hook: {}, done: new WeakSet() };
  const picked: Record<string, unknown> = {};
  for (const f of LINE_FIELDS) if (raw[f] !== undefined && f !== "message") picked[f] = raw[f];
  // A Read of a secret file, as Claude Code's own result notes it, even if its call was in a part Work never saw.
  const used = isObject(raw.toolUseResult) && isObject(raw.toolUseResult.file) && typeof raw.toolUseResult.file.filePath === "string" ? secretFileName(raw.toolUseResult.file.filePath) : null;
  if (isObject(raw.message)) {
    const m: Record<string, unknown> = {};
    for (const f of MESSAGE_FIELDS) if (raw.message[f] !== undefined) m[f] = raw.message[f];
    if (Array.isArray(m.content)) m.content = keptBlocks(m.content, o.state, counts, used);
    picked.message = m;
  }
  const line = scanDeep(picked, counts, null) as Record<string, unknown>;
  return { kind: "kept", line, json: JSON.stringify(line), removed: counts.server, hookRemoved: counts.hook };
}

/** "2.1 MB", for a cut line's label. */
function mb(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/** A cut line's ids, as its first bytes or the hook say them. */
const CUT_FIELD = /^[A-Za-z0-9_:.+-]{1,80}$/;

function cutLine(f: { cutType: string | null; uuid: string | null; timestamp: string | null }, bytes: number): LineOutcome {
  const line: Record<string, unknown> = {
    type: "cut",
    cutType: f.cutType,
    uuid: f.uuid,
    timestamp: f.timestamp,
    bytes,
    text: `[cut: this line was ${mb(bytes)}, more than the ${mb(TRANSCRIPT_LINE_MAX)} a line Work keeps]`,
  };
  return { kind: "kept", line, json: JSON.stringify(line), removed: {}, hookRemoved: {} };
}

/**
 * A line longer than Work keeps, as the label that takes its place: its type, id and time when its
 * first bytes say them, and how long it was. None of its words are kept, since a cut line can't be
 * read whole to be scanned. Refused when its first bytes name another session.
 */
export function cutTranscriptLine(head: string, bytes: number, agentSessionId: string): LineOutcome {
  const field = (name: string) => new RegExp(`"${name}"\\s*:\\s*"([A-Za-z0-9_:.+-]{1,80})"`).exec(head)?.[1] ?? null;
  const sessionId = field("sessionId");
  if (sessionId && sessionId !== agentSessionId) return { kind: "refused", why: "other_session" };
  return cutLine({ cutType: field("type"), uuid: field("uuid"), timestamp: field("timestamp") }, bytes);
}

/** A line the hook cut on the computer: its label rebuilt from the ids and size alone. One that isn't longer than Work keeps is left out. */
function cutByHook(raw: Record<string, unknown>): LineOutcome {
  const id = (v: unknown) => (typeof v === "string" && CUT_FIELD.test(v) ? v : null);
  const bytes = raw.bytes;
  if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes <= TRANSCRIPT_LINE_MAX) return { kind: "left_out" };
  return cutLine({ cutType: id(raw.cutType), uuid: id(raw.uuid), timestamp: id(raw.timestamp) }, bytes);
}

// --- How a kept line reads --------------------------------------------------------------------

export const TRANSCRIPT_ITEM_KINDS = ["person", "claude", "tool_call", "tool_result", "compaction", "cut"] as const;
export type TranscriptItemKind = (typeof TRANSCRIPT_ITEM_KINDS)[number];

/** One thing a reader sees in a transcript: a message, a tool call or result, a compaction, or a cut line. */
export interface TranscriptItem {
  /** The line's number in its part, from 1. */
  line: number;
  kind: TranscriptItemKind;
  at: string | null;
  /** A tool call's tool. */
  tool?: string;
  /** A compaction: Claude Code compacted on its own, or someone ran /compact. */
  trigger?: "auto" | "manual";
  /** The words, as kept. A compaction's marker has none. */
  text: string;
}

const textOf = (v: unknown): string => {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((b) => (typeof b === "string" ? b : isObject(b) && typeof b.text === "string" ? b.text : "")).filter(Boolean).join("\n");
  return "";
};

/** A tool call's input in a few words: its path or command when it has one, else its JSON. */
function callWords(input: unknown): string {
  if (!isObject(input)) return "";
  for (const k of ["command", "file_path", "path", "pattern", "url", "query", "description"]) if (typeof input[k] === "string" && input[k]) return input[k] as string;
  const json = JSON.stringify(input);
  return json === "{}" ? "" : json;
}

/** What a kept line shows: none, one or several items. */
export function itemsOfLine(line: Record<string, unknown>, n: number): TranscriptItem[] {
  const at = typeof line.timestamp === "string" ? line.timestamp : null;
  if (line.type === "cut") return [{ line: n, kind: "cut", at, text: typeof line.text === "string" ? line.text : "" }];
  if (line.type === "system") {
    const trigger = isObject(line.compactMetadata) && line.compactMetadata.trigger === "manual" ? "manual" : "auto";
    return [{ line: n, kind: "compaction", at, trigger, text: "" }];
  }
  if (line.type !== "user" && line.type !== "assistant") return [];
  if (line.isMeta === true) return [];
  const m = isObject(line.message) ? line.message : {};
  if (line.type === "user" && line.isCompactSummary === true) return [{ line: n, kind: "compaction", at, text: textOf(m.content) }];
  const who: TranscriptItemKind = line.type === "user" ? "person" : "claude";
  if (typeof m.content === "string") return m.content.trim() ? [{ line: n, kind: who, at, text: m.content }] : [];
  const out: TranscriptItem[] = [];
  for (const b of Array.isArray(m.content) ? m.content : []) {
    if (!isObject(b)) continue;
    if (b.type === "text" && typeof b.text === "string" && b.text.trim()) out.push({ line: n, kind: who, at, text: b.text });
    else if (b.type === "tool_use") out.push({ line: n, kind: "tool_call", at, tool: typeof b.name === "string" ? b.name : "", text: callWords(b.input) });
    else if (b.type === "tool_result") out.push({ line: n, kind: "tool_result", at, text: textOf(b.content) });
  }
  return out;
}

// --- Notes ---------------------------------------------------------------------------------------

/**
 * A compaction summary or a note through the server's scan (decision S11), before it is kept:
 * its text with what was found replaced (cut back to `max` if the labels made it longer), what the
 * text held removed by kind (the hook's labels and the server's own), and how many the server
 * found that the hook missed.
 */
export function scanNoteText(text: string, max: number): { text: string; removed: RemovedCounts; serverCaught: number } {
  const hook = labelsIn(text);
  const r = scanText(text);
  let kept = r.text;
  if (kept.length > max) {
    kept = kept.slice(0, max - 1);
    const code = kept.charCodeAt(kept.length - 1);
    if (code >= 0xd800 && code <= 0xdbff) kept = kept.slice(0, -1);
    kept += "…";
  }
  return { text: kept, removed: addRemoved(hook, r.removed), serverCaught: removedTotal(r.removed) };
}
