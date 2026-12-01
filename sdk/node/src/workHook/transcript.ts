import * as fs from "node:fs";
import { gzipSync } from "node:zlib";
import { addRemoved, labelsIn, removedLabel, scanText, secretFileOfCall, secretFileName, SCAN_VERSION, type RemovedCounts } from "./scan.js";
import { keepNotice, lockFile, readState, takeLock, updateState, type HookPaths, type SessionState } from "./state.js";

/**
 * A coding session's transcript, read and sent from the person's computer (K's Work slice,
 * decision S10). The hook reads only new complete lines of Claude Code's own file, from where it
 * stopped; keeps what Work keeps, as Work keeps it, after the scan; gzips the kept lines into parts
 * of at most 4 MiB; and sends each to `PUT /api/v2/work/sessions/{id}/transcript/{part}`, where
 * Work scans it again before it is kept.
 *
 * Kept: every message, tool call and tool result, and every compaction summary. Left out, so they
 * never leave the computer: Claude Code's own bookkeeping (request caches, file history backups,
 * queue and screen state, the folder on each line), thinking signatures, images, and subagents'
 * own lines. A tool result that read a secret file (.env.local, a key file) goes whole. A line
 * longer than Work keeps goes as its label: its ids and size, none of its words.
 *
 * The line reader below, to the next rule, is the same as the app's src/lib/work/sessions/lines.ts:
 * change both together. test/workHook.transcript.test.ts holds both to the same answers.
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

// --- Reading new lines, building parts, sending them ---------------------------------------------

/** A part as sent, gzipped, at most; and its kept lines before gzip, aimed at. */
export const PART_MAX_BYTES = 4 * 1024 * 1024;
export const PART_TARGET_BYTES = 6 * 1024 * 1024;
/** Raw bytes one part reads at most: a stretch of bookkeeping lines never makes it read on and on. */
export const PART_READ_BYTES = 48 * 1024 * 1024;
/** A raw line longer than this is cut from its first bytes, without being read whole. */
export const RAW_LINE_MAX = 16 * 1024 * 1024;
const HEAD_BYTES = 4096;
const CHUNK = 1024 * 1024;

/** One complete line of the file: its words (or, when too long to read, its first bytes) and where it ends. */
export interface RawLine {
  text: string | null;
  head: string;
  bytes: number;
  /** The offset just past its newline: where the next line starts. */
  end: number;
}

/** The file's complete lines from `from`, as they come; a last line with no newline yet is Claude Code still writing it, and waits. */
export function* completeLines(file: string, from: number, maxRead = PART_READ_BYTES): Generator<RawLine> {
  let fd: number;
  try {
    fd = fs.openSync(file, "r");
  } catch {
    return;
  }
  try {
    const buf = Buffer.alloc(CHUNK);
    let pos = from;
    let pending: Buffer[] = [];
    let pendingLen = 0;
    let head: Buffer | null = null;
    // Past `maxRead`, only to finish the line it is in: a line too long to keep still reaches its end.
    while (pos - from < maxRead || pendingLen > 0) {
      const n = fs.readSync(fd, buf, 0, CHUNK, pos);
      if (n <= 0) return;
      let start = 0;
      while (start < n) {
        const nl = buf.indexOf(10, start);
        const stop = nl === -1 || nl >= n ? n : nl;
        const piece = buf.subarray(start, stop);
        if (head === null && pendingLen + piece.length > RAW_LINE_MAX) {
          head = Buffer.concat([...pending, piece]).subarray(0, HEAD_BYTES);
          pending = [];
        }
        if (head === null) pending.push(Buffer.from(piece));
        pendingLen += piece.length;
        if (stop === n) break;
        const end = pos + nl + 1;
        const whole = head === null ? Buffer.concat(pending) : null;
        yield { text: whole ? whole.toString("utf8") : null, head: (whole ?? head!).subarray(0, HEAD_BYTES).toString("utf8"), bytes: pendingLen, end };
        pending = [];
        pendingLen = 0;
        head = null;
        start = nl + 1;
      }
      pos += n;
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** One line as the hook sends it: kept (as JSON), or left out. A line Work would refuse is left out here, so a part is never refused for it. */
export function sendableLine(raw: RawLine, agentSessionId: string, state: LineScanState): string | null {
  if (raw.text === null) {
    const r = cutTranscriptLine(raw.head, raw.bytes, agentSessionId);
    return r.kind === "kept" ? r.json : null;
  }
  const r = readTranscriptLine(raw.text, { agentSessionId, state });
  if (r.kind !== "kept") return null;
  if (Buffer.byteLength(r.json) <= TRANSCRIPT_LINE_MAX) return r.json;
  // Longer than Work keeps even without its bookkeeping: its label, with the ids and size only.
  const cut = cutTranscriptLine(raw.head, Math.max(raw.bytes, TRANSCRIPT_LINE_MAX + 1), agentSessionId);
  return cut.kind === "kept" ? cut.json : null;
}

export interface BuiltPart {
  /** The kept lines, gzipped; empty when the stretch held nothing Work keeps. */
  body: Buffer;
  lines: number;
  /** Where the part ends in Claude Code's file: X-Work-Offset. */
  end: number;
  /** The scan's running state after this part, kept once Work has the part. */
  scan: LineScanState;
}

/** The next part from `from`, aiming at `target` kept bytes; null when no new complete line is there. */
export function buildPart(file: string, from: number, scan: LineScanState, o: { agentSessionId: string; target?: number }): BuiltPart | null {
  const target = o.target ?? PART_TARGET_BYTES;
  const state: LineScanState = { secretCalls: scan.secretCalls.map((c) => ({ ...c })) };
  const kept: string[] = [];
  let keptBytes = 0;
  let end = from;
  for (const raw of completeLines(file, from)) {
    const json = sendableLine(raw, o.agentSessionId, state);
    end = raw.end;
    if (json !== null) {
      kept.push(json);
      keptBytes += Buffer.byteLength(json) + 1;
    }
    if (keptBytes >= target) break;
  }
  if (end === from) return null;
  return { body: kept.length ? gzipSync(Buffer.from(`${kept.join("\n")}\n`, "utf8")) : Buffer.alloc(0), lines: kept.length, end, scan: state };
}

/** What Work answered a request: its status and JSON body; 0 when it didn't answer. */
export interface HttpAnswer {
  status: number;
  body: Record<string, unknown> | null;
  retryAfter: number | null;
}

export type PartSender = (o: { session: string; part: number; offset: number; scan: number; body: Buffer }) => Promise<HttpAnswer>;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);
const text = (v: unknown, fallback: string): string => (typeof v === "string" && v ? v.slice(0, 600) : fallback);

/** What is left to send of a chat's transcript, in bytes of Claude Code's file. */
export function unsentBytes(s: Pick<SessionState, "transcriptPath" | "offset">): number {
  if (!s.transcriptPath) return 0;
  try {
    return Math.max(0, fs.statSync(s.transcriptPath).size - s.offset);
  } catch {
    return 0;
  }
}

export type SendOutcome = "sent" | "nothing" | "off" | "busy" | "failed";

/** What the next start prints when Work took no part from this hook's scan, before Work's own words. */
export const HOOK_OLD_LINE = "Work isn't keeping this chat's transcript: the hook on this computer is out of date.";

/**
 * Send a chat's new transcript lines, at most `maxParts` parts and until `deadline`, with its lock
 * held so two hooks never send the same chat at once. Every answer moves the state on: a kept part
 * moves the offset, a part Work kept already or a part out of order takes Work's own place, and a
 * refusal that won't change by sending again turns sending off until Work's next answer.
 */
export async function sendTranscript(o: { paths: HookPaths; agentSessionId: string; put: PartSender; now: () => number; maxParts: number; deadline: number }): Promise<SendOutcome> {
  const first = readState(o.paths, o.agentSessionId);
  if (!first?.session || !first.transcriptPath || first.transcript?.on !== true) return "nothing";
  const release = takeLock(lockFile(o.paths, o.agentSessionId), o.now());
  if (!release) return "busy";
  let outcome: SendOutcome = "nothing";
  try {
    let resyncs = 0;
    let target = PART_TARGET_BYTES;
    for (let sent = 0; sent < o.maxParts && o.now() < o.deadline; ) {
      const s = readState(o.paths, o.agentSessionId);
      if (!s?.session || !s.transcriptPath || s.transcript?.on !== true) break;
      const part = buildPart(s.transcriptPath, s.offset, s.scan, { agentSessionId: s.agentSessionId, target });
      if (!part) break;
      const set = (change: Partial<SessionState>) => updateState(o.paths, o.agentSessionId, o.now(), (cur) => ({ ...cur, ...change }));
      if (part.lines === 0) {
        // Nothing Work keeps in this stretch: move on without a part.
        set({ offset: part.end, scan: part.scan });
        continue;
      }
      if (part.body.length > PART_MAX_BYTES) {
        if (target <= 64 * 1024) break;
        target = Math.floor(target / 2);
        continue;
      }
      const a = await o.put({ session: s.session, part: s.nextPart, offset: part.end, scan: SCAN_VERSION, body: part.body });
      const b = a.body ?? {};
      const error = typeof b.error === "string" ? b.error : null;
      if (a.status === 201 || a.status === 200) {
        const nextPart = num(b.nextPart) ?? s.nextPart + 1;
        const offset = num(b.offset);
        if (a.status === 201 || offset === part.end) set({ offset: part.end, scan: part.scan, nextPart, lastPartAt: o.now() });
        else set({ offset: Math.max(s.offset, offset ?? s.offset), nextPart });
        sent += 1;
        outcome = "sent";
        target = PART_TARGET_BYTES;
        continue;
      }
      if (a.status === 409 && (error === "part_order" || error === "part_offset") && resyncs < 3) {
        resyncs += 1;
        set({ nextPart: num(b.nextPart) ?? s.nextPart, offset: Math.max(s.offset, num(b.offset) ?? 0) });
        continue;
      }
      if (a.status === 409 && error === "hook_old") {
        // Work takes no part from this hook's scan: the next start says so, once, and no chat sends again.
        const message = text(b.message, "Update the hook.");
        keepNotice(o.paths, `${HOOK_OLD_LINE} ${message}`);
        set({ transcript: { on: false, why: "hook_old", message } });
        return "off";
      }
      if (a.status === 400 && (error === "not_transcript" || error === "other_session")) {
        // Work won't take these lines however often they come: move past them.
        set({ offset: part.end, scan: part.scan, refusedParts: s.refusedParts + 1 });
        continue;
      }
      if (a.status === 413 && target > 64 * 1024) {
        target = Math.floor(target / 2);
        continue;
      }
      if (a.status === 429 || a.status === 0 || a.status >= 500) return outcome === "sent" ? "sent" : "failed";
      // Off for this key, this organisation or this copy, the session gone or full, or the key stopped.
      set({ transcript: { on: false, why: error ?? `status_${a.status}`, message: text(b.message, "Work isn't keeping this transcript now.") } });
      return "off";
    }
  } finally {
    release();
  }
  return outcome;
}

/** Whether a Stop should send now: half a megabyte waiting, or anything waiting for ten minutes. */
export function partDue(s: Pick<SessionState, "transcriptPath" | "offset" | "lastPartAt" | "startedAt" | "transcript">, now: number): boolean {
  if (s.transcript?.on !== true) return false;
  const waiting = unsentBytes(s);
  if (waiting <= 0) return false;
  return waiting >= 512 * 1024 || now - (s.lastPartAt ?? s.startedAt) >= 10 * 60_000;
}
