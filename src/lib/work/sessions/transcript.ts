import { pipeline, Readable } from "node:stream";
import { createGunzip, createGzip } from "node:zlib";
import { addWorkKeyTranscriptBytes, changeWorkSession, getOrganisation, getWorkSession, noteWorkKeyHook, sumWorkTranscriptBytes, transcriptStoreOf, type TranscriptStore } from "@/lib/tenant";
import type { Region } from "@/lib/types/tenant";
import { isWorkTranscriptsEnabled } from "../flags";
import { keepsTranscripts, type WorkKey } from "../keys/types";
import { KEY_CALL_MESSAGES } from "../keys/words";
import { dayIn } from "../schedule";
import { nowOf, type WorkScope } from "../scope";
import { cutTranscriptLine, itemsOfLine, readTranscriptLine, TRANSCRIPT_LINE_MAX, type LineRefusal, type LineScanState, type TranscriptItem, type TranscriptItemKind } from "./lines";
import { regionName } from "./link";
import { addRemoved, removedTotal, SCAN_VERSION_MIN, type RemovedCounts } from "./scan";
import type { SessionCall } from "./service";
import { hookOldLine, TRANSCRIPT_LIMITS, TRANSCRIPT_MESSAGES, transcriptOffLine, type TranscriptOffWhy, type TranscriptRefusal } from "./transcriptWords";
import type { WorkSession, WorkSessionTranscript } from "./types";
import { opensSession } from "./who";

/**
 * Coding session transcripts (K's Work slice, decisions S10 to S15): whether a session's transcript
 * is kept, taking a part from the hook, and reading a transcript back a page at a time.
 *
 * A part streams through and is never held whole: the request's gzipped bytes (at most 4 MiB) are
 * unzipped (stopping past 16 MiB), split into lines (a line over 1 MiB is cut to a label), each line
 * kept or left out and scanned (src/lib/work/sessions/lines.ts and scan.ts), zipped again, and
 * written to the region's store create only. A refusal part way stops the write, so nothing is
 * kept until both scans have run. An instance takes 2 parts at once; a third waits 30 seconds.
 *
 * Who reads one: decision S13's people only (src/lib/work/sessions/who.ts). Every line comes back
 * quoted, from a coding session, as data.
 */

// --- Whether a transcript is kept --------------------------------------------------------------

/** A region in words: "the United States", "Europe", "Asia" (src/lib/work/sessions/link.ts). */
export { regionName };

/** Why a key's sessions keep no transcript now, or null when they do: this copy, the region, the organisation, then the key. */
export async function transcriptOffFor(call: Pick<SessionCall, "scope" | "key" | "brand" | "deps">, store: TranscriptStore = transcriptStoreOf(call.deps)): Promise<TranscriptOffWhy | null> {
  if (!isWorkTranscriptsEnabled()) return "copy";
  if (!store.ready(call.brand.region)) return "region";
  if (call.scope.standalone) return "standalone";
  if (!(await organisationKeeps(call.scope.organisationId, call.deps))) return "organisation";
  if (!keepsTranscripts(call.key)) return "key";
  return null;
}

/** Whether the organisation's owners turned Keep full transcripts on. */
export async function organisationKeeps(organisationId: string, deps: Pick<SessionCall["deps"], "controlDb">): Promise<boolean> {
  const org = await getOrganisation(organisationId, deps.controlDb).catch(() => null);
  return org?.workTranscripts?.on === true;
}

/** Why off, in words, for this key's brand. */
export function offWords(why: TranscriptOffWhy, scope: Pick<WorkScope, "organisationName" | "session">, region: Region): string {
  return transcriptOffLine(why, { region: regionName(region), organisation: scope.organisationName });
}

/** What the hook's answers say about the transcript: the part to send next and where it starts, or why none is kept. */
export type TranscriptAnswer = { on: true; nextPart: number; offset: number; minScan: number } | { on: false; why: TranscriptOffWhy | "full"; message: string };

export async function transcriptAnswer(call: SessionCall, s: Pick<WorkSession, "transcript">): Promise<TranscriptAnswer> {
  const off = await transcriptOffFor(call);
  if (off) return { on: false, why: off, message: offWords(off, call.scope, call.brand.region) };
  const t = s.transcript;
  if (t && t.storedBytes >= TRANSCRIPT_LIMITS.sessionBytes) return { on: false, why: "full", message: TRANSCRIPT_MESSAGES.session_full };
  // The key's day or the organisation's month at its cap: the hook stops sending until it ends,
  // rather than read, scan and send a part each minute that Work refuses.
  const full = await capReached(call, t);
  if (full) return { on: false, why: "full", message: TRANSCRIPT_MESSAGES[full] };
  return { on: true, nextPart: (t?.parts ?? 0) + 1, offset: t?.offset ?? 0, minScan: SCAN_VERSION_MIN };
}

/**
 * Whether the key has kept its 1 GB today or the organisation its 20 GB this month: from the key's
 * own day counter, from a part of this session refused for it today (the key the call holds may
 * be a minute old), and from the organisation's month total, read at most once a minute.
 */
async function capReached(call: SessionCall, t: WorkSession["transcript"]): Promise<"key_day_full" | "organisation_month_full" | null> {
  const now = nowOf(call.deps);
  const tz = call.scope.session.timeZone;
  const day = dayIn(now, tz);
  const month = now.toISOString().slice(0, 7);
  const today = call.key.today;
  if (today && today.day === day && (today.transcriptBytes ?? 0) >= TRANSCRIPT_LIMITS.keyDayBytes) return "key_day_full";
  if (t?.why === "key_day_full" && t.refused && dayIn(t.refused.at, tz) === day) return "key_day_full";
  if (t?.why === "organisation_month_full" && t.refused?.at.slice(0, 7) === month) return "organisation_month_full";
  const kept = await monthBytes(call.scope.organisationId, month, call.deps).catch(() => 0);
  return kept >= TRANSCRIPT_LIMITS.organisationMonthBytes ? "organisation_month_full" : null;
}

// --- Taking a part -----------------------------------------------------------------------------

/** A part's refusal part way through: nothing is kept. */
class PartRefused extends Error {
  constructor(readonly why: TranscriptRefusal) {
    super(why);
  }
}

export const emptyTranscript = (): WorkSessionTranscript => ({
  on: false,
  why: null,
  parts: 0,
  storedBytes: 0,
  keptBytes: 0,
  lines: 0,
  removed: {},
  serverCaught: 0,
  refused: null,
  scanVersion: null,
  deleteAfter: null,
  offset: 0,
  month: null,
  monthBytes: 0,
  firstAt: null,
  lastAt: null,
  secretCalls: [],
});

let uploading = 0;
/** Parts this instance is taking now. */
export const uploadsNow = () => uploading;

const monthCache = new Map<string, { at: number; bytes: number }>();
const MONTH_CACHE_MS = 60_000;

/** For tests: forget the organisations' month totals. */
export function __resetTranscriptCaches(): void {
  monthCache.clear();
}

/** An organisation's transcript bytes this month, read at most once a minute on each instance. */
async function monthBytes(organisationId: string, month: string, deps: SessionCall["deps"]): Promise<number> {
  const k = `${organisationId}:${month}`;
  const now = Date.now();
  const hit = monthCache.get(k);
  if (hit && now - hit.at < MONTH_CACHE_MS) return hit.bytes;
  const r = await sumWorkTranscriptBytes(organisationId, month, deps);
  monthCache.set(k, { at: now, bytes: r.bytes });
  return r.bytes;
}

function addMonthBytes(organisationId: string, month: string, bytes: number): void {
  const hit = monthCache.get(`${organisationId}:${month}`);
  if (hit) hit.bytes += bytes;
}

interface Tally {
  lines: number;
  keptBytes: number;
  hook: RemovedCounts;
  server: RemovedCounts;
  state: LineScanState;
}

/** The request's bytes, counted: past the cap the part is refused. */
async function* capped(source: AsyncIterable<Uint8Array>, max: number): AsyncGenerator<Buffer> {
  let n = 0;
  for await (const chunk of source) {
    n += chunk.length;
    if (n > max) throw new PartRefused("part_too_big");
    yield Buffer.from(chunk.buffer, chunk.byteOffset, chunk.length);
  }
}

/** Unzip a stream of gzipped bytes; a stream that isn't gzip reads as not transcript lines. */
function unzipped(source: AsyncIterable<Buffer>): Readable {
  const gunzip = createGunzip();
  pipeline(Readable.from(source), gunzip, () => {});
  return gunzip;
}

/** Whole lines out of a stream of bytes, never more than `max` of one at once: a longer line comes back cut, with its first bytes. */
async function* linesOf(source: AsyncIterable<Buffer>, o: { max: number; total?: number }): AsyncGenerator<{ text: string } | { cut: string; bytes: number }> {
  let pending: Buffer[] = [];
  let pendingLen = 0;
  let over = false;
  let head = "";
  let total = 0;
  const done = (): { text: string } | { cut: string; bytes: number } => {
    const out = over ? { cut: head, bytes: pendingLen } : { text: Buffer.concat(pending).toString("utf8") };
    pending = [];
    pendingLen = 0;
    over = false;
    head = "";
    return out;
  };
  for await (const chunk of source) {
    total += chunk.length;
    if (o.total !== undefined && total > o.total) throw new PartRefused("part_too_big");
    let start = 0;
    while (start <= chunk.length) {
      const nl = chunk.indexOf(10, start);
      const end = nl === -1 ? chunk.length : nl;
      const piece = chunk.subarray(start, end);
      if (!over && pendingLen + piece.length > o.max) {
        over = true;
        head = Buffer.concat([...pending, piece.subarray(0, 4096)]).subarray(0, 4096).toString("utf8");
        pending = [];
      }
      if (!over) pending.push(piece);
      pendingLen += piece.length;
      if (nl === -1) break;
      yield done();
      start = nl + 1;
    }
  }
  if (pendingLen > 0) yield done();
}

const OUT_CHUNK = 64 * 1024;

/** The part's kept lines, as JSON lines ready to zip, with what they held counted in `tally`. */
async function* keptLines(body: AsyncIterable<Uint8Array>, agentSessionId: string, tally: Tally): AsyncGenerator<Buffer> {
  let out: string[] = [];
  let outLen = 0;
  const gz = unzipped(capped(body, TRANSCRIPT_LIMITS.partBytes));
  try {
    for await (const l of linesOf(gz, { max: TRANSCRIPT_LINE_MAX, total: TRANSCRIPT_LIMITS.unzippedBytes })) {
      const r = "cut" in l ? cutTranscriptLine(l.cut, l.bytes, agentSessionId) : readTranscriptLine(l.text, { agentSessionId, state: tally.state });
      if (r.kind === "refused") throw new PartRefused(r.why satisfies LineRefusal);
      if (r.kind === "left_out") continue;
      tally.lines += 1;
      tally.keptBytes += Buffer.byteLength(r.json) + 1;
      tally.hook = addRemoved(tally.hook, r.hookRemoved);
      tally.server = addRemoved(tally.server, r.removed);
      out.push(r.json, "\n");
      outLen += r.json.length + 1;
      if (outLen >= OUT_CHUNK) {
        yield Buffer.from(out.join(""), "utf8");
        out = [];
        outLen = 0;
      }
    }
  } catch (err) {
    if (err instanceof PartRefused) throw err;
    // zlib's own errors: the bytes weren't gzip.
    if ((err as { code?: unknown })?.code && String((err as { code?: unknown }).code).startsWith("Z_")) throw new PartRefused("not_transcript");
    throw err;
  } finally {
    gz.destroy();
  }
  if (outLen) yield Buffer.from(out.join(""), "utf8");
}

/** The kept lines, zipped, as one stream; an error in the lines destroys it, so the store keeps nothing. */
function zippedKept(body: AsyncIterable<Uint8Array>, agentSessionId: string, tally: Tally): Readable {
  const gzip = createGzip();
  pipeline(Readable.from(keptLines(body, agentSessionId, tally)), gzip, () => {});
  return gzip;
}

export interface PartInput {
  n: number;
  /** How far into Claude Code's own file this part reaches (X-Work-Offset). */
  offset: number;
  /** The hook's scan version (X-Work-Scan). */
  scan: number;
  /** The request's bytes, gzipped, read as they come. */
  body: AsyncIterable<Uint8Array>;
  /** The request's own Content-Length, when it sent one. */
  declared: number | null;
  /** This copy's address, for the line that updates the hook. */
  origin: string | null;
}

export type PartResult =
  | { ok: true; status: 200 | 201; value: { part: number; kept: boolean; nextPart: number; offset: number; lines: number; removed: RemovedCounts; serverCaught: number } }
  | { ok: false; status: 400 | 403 | 404 | 409 | 413 | 429; error: string; message: string; retryAfter?: number; nextPart?: number; offset?: number };

const refusedPart = (status: Extract<PartResult, { ok: false }>["status"], error: string, message: string, more: Partial<Extract<PartResult, { ok: false }>> = {}): PartResult => ({ ok: false, status, error, message, ...more });

const STATUS_OF: Record<TranscriptRefusal, Extract<PartResult, { ok: false }>["status"]> = {
  not_transcript: 400,
  other_session: 400,
  part_too_big: 413,
  part_order: 409,
  part_offset: 409,
  session_full: 409,
  key_day_full: 409,
  organisation_month_full: 409,
  uploads_busy: 429,
  transcripts_app: 403,
};

/** Note on the session that a part was refused, and why (a failure is logged, never thrown). */
async function noteRefused(s: WorkSession, why: string, at: string, deps: SessionCall["deps"]): Promise<void> {
  try {
    await changeWorkSession(
      s.organisationId,
      s.id,
      s.region,
      (cur) => {
        if (!cur) return null;
        const t = cur.transcript ?? emptyTranscript();
        return { ...cur, transcript: { ...t, why, refused: { n: (t.refused?.n ?? 0) + 1, why, at } }, updatedAt: at };
      },
      deps,
    );
  } catch (err) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[work_transcripts] a refusal wasn't noted on the session", sessionId: s.id, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
  }
}

/** Note on the key that its hook needs updating, or that it doesn't now (decision S18). Never throws. */
async function noteHook(key: WorkKey, hook: WorkKey["hook"], deps: SessionCall["deps"]): Promise<void> {
  if (hook === null && (key.hook ?? null) === null) return;
  try {
    await noteWorkKeyHook(key.id, hook, deps.controlDb);
  } catch (err) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "[work_transcripts] the hook's note wasn't kept on its key", keyId: key.id, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
  }
}

const addDays = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86_400_000).toISOString();

/**
 * PUT /api/v2/work/sessions/{id}/transcript/{part}: one part from the hook, for a session its key
 * recorded. The key path (src/lib/work/keys/http.ts) has checked the key records sessions and may
 * write. Answers 201 when kept, 200 when the part was kept already, or a refusal; the session
 * notes each refusal and why.
 */
export async function keepTranscriptPart(call: SessionCall, sessionId: string, input: PartInput): Promise<PartResult> {
  const { key, deps } = call;
  const store = transcriptStoreOf(deps);
  const now = nowOf(deps);
  const at = now.toISOString();
  const region = call.brand.region;
  const s = await getWorkSession(call.scope.organisationId, sessionId, region, deps);
  if (!s || s.keyId !== key.id) return refusedPart(404, "session_unknown", KEY_CALL_MESSAGES.session_unknown);

  const off = await transcriptOffFor(call, store);
  if (off) {
    await noteRefused(s, `off_${off}`, at, deps);
    return refusedPart(403, "transcripts_off", offWords(off, call.scope, region));
  }
  if (!Number.isInteger(input.scan) || input.scan < SCAN_VERSION_MIN) {
    await noteRefused(s, "hook_old", at, deps);
    await noteHook(key, { alert: "old_scan", at, scan: Number.isInteger(input.scan) && input.scan >= 0 ? input.scan : null }, deps);
    return refusedPart(409, "hook_old", hookOldLine(input.origin));
  }
  const t = s.transcript ?? emptyTranscript();
  const next = t.parts + 1;
  if (input.n < next) return { ok: true, status: 200, value: { part: input.n, kept: false, nextPart: next, offset: t.offset, lines: 0, removed: {}, serverCaught: 0 } };
  const refuse = async (why: TranscriptRefusal, more: Partial<Extract<PartResult, { ok: false }>> = {}): Promise<PartResult> => {
    if (why !== "part_order" && why !== "part_offset" && why !== "uploads_busy") await noteRefused(s, why, at, deps);
    return refusedPart(STATUS_OF[why], why, TRANSCRIPT_MESSAGES[why], more);
  };
  if (input.n > next) return refuse("part_order", { nextPart: next, offset: t.offset });
  if (!Number.isInteger(input.offset) || input.offset <= t.offset) return refuse("part_offset", { nextPart: next, offset: t.offset });
  if (input.declared !== null && input.declared > TRANSCRIPT_LIMITS.partBytes) return refuse("part_too_big");
  if (t.storedBytes >= TRANSCRIPT_LIMITS.sessionBytes) return refuse("session_full");
  const day = dayIn(now, call.scope.session.timeZone);
  // The month this part is kept in: the organisation's cap and its count are this month's.
  const month = at.slice(0, 7);
  const keyDay = await addWorkKeyTranscriptBytes(key.id, 0, TRANSCRIPT_LIMITS.keyDayBytes, day, deps.controlDb);
  if (!keyDay.ok) return keyDay.why === "full" ? refuse("key_day_full") : refusedPart(404, "session_unknown", KEY_CALL_MESSAGES.session_unknown);
  if ((await monthBytes(s.organisationId, month, deps)) >= TRANSCRIPT_LIMITS.organisationMonthBytes) return refuse("organisation_month_full");
  if (uploading >= TRANSCRIPT_LIMITS.uploadsAtOnce) return refuse("uploads_busy", { retryAfter: TRANSCRIPT_LIMITS.retryAfterSeconds });

  uploading += 1;
  const tally: Tally = { lines: 0, keptBytes: 0, hook: {}, server: {}, state: { secretCalls: t.secretCalls.map((c) => ({ ...c })) } };
  let written: { created: boolean; bytes: number };
  try {
    written = await store.writePart(region, s.id, input.n, zippedKept(input.body, s.agentSessionId, tally), { offset: input.offset, scan: input.scan });
  } catch (err) {
    if (err instanceof PartRefused) return refuse(err.why);
    throw err;
  } finally {
    uploading -= 1;
  }

  // Kept at the same moment by a retry, or before a crash: count it from what the store holds.
  const info = written.created ? null : await store.partInfo(region, s.id, input.n);
  // Kept before this record was made, so never its own: a session of the same id was removed (its
  // parts' delete failed, or a part landed after), and this chat was resumed. That part goes, and
  // the hook sends this one again, so removed words never come back as a new session's.
  if (info && Date.parse(info.createdAt) < Date.parse(s.createdAt)) {
    await store.deletePart(region, s.id, input.n);
    console.warn(JSON.stringify({ severity: "WARNING", message: "[work_transcripts] a removed session's part was found and deleted", sessionId: s.id, part: input.n }));
    return refuse("part_order", { nextPart: next, offset: t.offset });
  }
  const bytes = written.created ? written.bytes : (info?.bytes ?? 0);
  const serverCaught = removedTotal(tally.server);
  const changed = await changeWorkSession(
    s.organisationId,
    s.id,
    region,
    (cur) => {
      if (!cur) return null;
      const c = cur.transcript ?? emptyTranscript();
      if (c.parts !== input.n - 1) return null;
      const firstAt = c.firstAt ?? at;
      return {
        ...cur,
        transcript: {
          ...c,
          on: true,
          why: null,
          parts: input.n,
          storedBytes: c.storedBytes + bytes,
          keptBytes: c.keptBytes + (written.created ? tally.keptBytes : 0),
          lines: c.lines + (written.created ? tally.lines : 0),
          removed: written.created ? addRemoved(c.removed as RemovedCounts, tally.hook) : c.removed,
          serverCaught: c.serverCaught + (written.created ? serverCaught : 0),
          scanVersion: input.scan,
          offset: written.created ? input.offset : (info?.offset ?? input.offset),
          month,
          monthBytes: (c.month === month ? c.monthBytes : 0) + bytes,
          firstAt,
          lastAt: at,
          deleteAfter: addDays(firstAt, TRANSCRIPT_LIMITS.keepDays),
          secretCalls: written.created ? tally.state.secretCalls : c.secretCalls,
        },
        updatedAt: at,
      };
    },
    deps,
  );
  if (bytes) {
    addMonthBytes(s.organisationId, month, bytes);
    await addWorkKeyTranscriptBytes(key.id, bytes, TRANSCRIPT_LIMITS.keyDayBytes, day, deps.controlDb).catch(() => null);
  }
  if (written.created) await noteHook(key, serverCaught > 0 ? { alert: "caught", at, scan: input.scan } : null, deps);
  const after = changed.ok ? changed.session.transcript! : t;
  return {
    ok: true,
    status: written.created ? 201 : 200,
    value: { part: input.n, kept: written.created, nextPart: after.parts + 1, offset: after.offset, lines: written.created ? tally.lines : 0, removed: tally.hook, serverCaught },
  };
}

// --- Reading -----------------------------------------------------------------------------------

export const TRANSCRIPT_INCLUDES = ["tool_calls", "tool_results"] as const;
export type TranscriptInclude = (typeof TRANSCRIPT_INCLUDES)[number];

export interface TranscriptPageInput {
  part?: number;
  page?: number;
  include?: readonly TranscriptInclude[];
  find?: string | null;
}

export interface TranscriptPage {
  part: number;
  parts: number;
  page: number;
  pages: number;
  /** Items in this part that show with these choices. */
  shown: number;
  items: TranscriptItem[];
  /** The part was deleted after 180 days (or by the bucket's rule). */
  gone: boolean;
  find: string | null;
  include: TranscriptInclude[];
}

export type TranscriptRead = { ok: true; value: TranscriptPage } | { ok: false; status: 403 | 404; error: "transcript_forbidden" | "transcript_none" | "part_missing" };

const SHOWN_BY_DEFAULT = new Set<TranscriptItemKind>(["person", "claude", "compaction", "cut"]);

/** The items of one stored part, in order, read as they stream. */
async function* itemsOfPart(body: Readable): AsyncGenerator<TranscriptItem> {
  const gz = createGunzip();
  pipeline(body, gz, () => {});
  let n = 0;
  try {
    for await (const l of linesOf(gz, { max: 2 * TRANSCRIPT_LINE_MAX })) {
      n += 1;
      if (!("text" in l) || !l.text.trim()) continue;
      let line: unknown;
      try {
        line = JSON.parse(l.text);
      } catch {
        continue;
      }
      if (line && typeof line === "object") yield* itemsOfLine(line as Record<string, unknown>, n);
    }
  } finally {
    gz.destroy();
  }
}

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/**
 * One page of a session's transcript (decision S16): 200 items or 40,000 characters of one part,
 * messages unless `include` adds tool calls and results, or the items that hold `find`. Only for
 * the people decision S13 allows; the caller has checked the reader sees the session at all.
 * With WORK_TRANSCRIPTS_ENABLED off nobody reads one, through any door: parts still kept answer as
 * none.
 */
export async function readTranscript(scope: WorkScope, s: WorkSession, input: TranscriptPageInput, deps: SessionCall["deps"]): Promise<TranscriptRead> {
  if (!isWorkTranscriptsEnabled()) return { ok: false, status: 404, error: "transcript_none" };
  if (!opensSession(scope, s)) return { ok: false, status: 403, error: "transcript_forbidden" };
  const t = s.transcript;
  if (!t || t.parts === 0) return { ok: false, status: 404, error: "transcript_none" };
  const part = input.part ?? 1;
  if (!Number.isInteger(part) || part < 1 || part > t.parts) return { ok: false, status: 404, error: "part_missing" };
  const want = Math.max(1, input.page ?? 1);
  const include = [...new Set(input.include ?? [])].filter((x): x is TranscriptInclude => (TRANSCRIPT_INCLUDES as readonly string[]).includes(x));
  const find = input.find?.trim() ? input.find.trim().slice(0, TRANSCRIPT_LIMITS.findChars).toLowerCase() : null;
  const base: TranscriptPage = { part, parts: t.parts, page: want, pages: 1, shown: 0, items: [], gone: false, find, include };
  const now = nowOf(deps);
  const read = await transcriptStoreOf(deps).readPart(s.region, s.id, part);
  if (!read || now.getTime() - Date.parse(read.info.createdAt) > TRANSCRIPT_LIMITS.keepDays * 86_400_000) {
    read?.body.destroy();
    return { ok: true, value: { ...base, gone: true } };
  }
  const shows = (i: TranscriptItem) =>
    (SHOWN_BY_DEFAULT.has(i.kind) || (i.kind === "tool_call" && include.includes("tool_calls")) || (i.kind === "tool_result" && include.includes("tool_results"))) &&
    (!find || i.text.toLowerCase().includes(find) || (i.tool ?? "").toLowerCase().includes(find));
  let page = 1;
  let count = 0;
  let chars = 0;
  let shown = 0;
  const items: TranscriptItem[] = [];
  for await (const raw of itemsOfPart(read.body)) {
    if (!shows(raw)) continue;
    const item = { ...raw, text: clip(raw.text, TRANSCRIPT_LIMITS.pageChars) };
    if (count > 0 && (count >= TRANSCRIPT_LIMITS.pageItems || chars + item.text.length > TRANSCRIPT_LIMITS.pageChars)) {
      page += 1;
      count = 0;
      chars = 0;
    }
    count += 1;
    chars += item.text.length;
    shown += 1;
    if (page === want) items.push(item);
  }
  return { ok: true, value: { ...base, pages: shown ? page : 1, shown, items } };
}
