import { DRIVE_TEXT_EXPORTS, exportPickedFile, ownFilesConnections, pickedFileMeta, type DriveExportWhy, type DriveFileMeta } from "@/lib/connectors/files";
import type { ServiceDeps } from "@/lib/connectors/service";
import { embedDocuments, isEmbeddingsConfigured } from "@/lib/agents/embeddings";
import { embeddingBatch, type MeterDeps } from "@/lib/plans/meter";
import { chunkText, MAX_CHUNKS_PER_SOURCE } from "@/lib/search/text";
import { withoutEmailsOrLinks } from "@/lib/content/withoutEmailsOrLinks";
import { trimEndOf } from "@/lib/text/trimEndOf";
import { forTenant, verifyOwner, writeKnowledgeChunks, type KnowledgeChunkWrite, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { IngestionTicket } from "@/lib/types/ingestionTicket";
import type { DriveKnowledgeFile, KnowledgeOwnerKind } from "@/lib/types/knowledgeBase";
import { withCiteTag } from "./cite";
import { driveSourceUri, isReadingNow, isStaleDriveRead } from "./driveSource";
import { activeIngestionCount, enqueueIngestionTicket, ingestionDedupeKey, maxActiveIngestions } from "./tickets";

/**
 * Google Drive files in Knowledge (isKnowledgeDriveEnabled, Google Drive plan piece 5b2). The app
 * reads a picked Google Doc, Slides deck or Sheet itself, never the knowledge worker:
 *
 * 1. Drive's details for the file (files.get) and its text (files.export, src/lib/connectors/files.ts),
 *    at most the connector's 512 KB, on the brand's own Google Drive and Slides connection. What the
 *    browser sent is never kept: only the file's id and the connection come from it.
 * 2. The text cut into chunks with the app's chunkText, at the knowledge worker's size; a Sheet's rows
 *    are kept whole, each chunk starting with its header row.
 * 3. The chunks embedded with the same model and vectors as website knowledge (text-embedding-005,
 *    RETRIEVAL_DOCUMENT, the file's name as each chunk's title), metered under `knowledge`.
 * 4. Stored by writeKnowledgeChunks (src/lib/tenant/knowledge.ts) beside the website's chunks, so they
 *    reach a prompt only through the same knowledge guard, as data, never instructions.
 *
 * All four run in the request, which answers once the text is stored: on App Hosting an instance
 * gets CPU only while it serves a request, so nothing is left to run after the response. Embedding
 * stops 90 seconds after the request started (DRIVE_STORE_DEADLINE_MS), so it always answers. A file that
 * can't be read says why at once and changes nothing. The ticket says how the read goes (running,
 * embedding, done or failed), and a read whose request stopped part way still says running: after
 * 15 minutes it counts as failed (isStaleDriveRead), so it can be tried again. Adding needs the
 * Picker, so only the connection's signer adds a file; any admin can Refresh one through the
 * connection it was added with. A failed read keeps the text read before.
 */

/** Characters per chunk: the knowledge worker's (about 1,200 tokens), so 200 chunks hold more than 512 KB of text. */
export const DRIVE_CHUNK_CHARS = 4800;
/** Characters a chunk repeats from the one before, as the worker's 15%. */
export const DRIVE_CHUNK_OVERLAP = 720;
/**
 * Chunks embedded in one request. The model keeps at most 2,048 tokens of each text (autoTruncate)
 * and takes 20,000 a request, so 8 always fit.
 */
const EMBED_BATCH = 8;
/** Embedding requests at once, so a 200 chunk file waits for about 9 rounds, not 25. */
const EMBED_CONCURRENCY = 3;
/**
 * A batch that didn't embed is tried again twice, after 600 ms then 1.2 s and a little jitter: the
 * knowledge worker's backoff for rate limits and server errors. embedDocuments doesn't say which
 * error it met, so any failed batch is tried again.
 */
const EMBED_RETRIES = 2;
const EMBED_BACKOFF_MS = 600;
/** An embedding request that hasn't answered in 20 seconds stops, and counts as a failed try. */
export const EMBED_CALL_TIMEOUT_MS = 20_000;
/**
 * Embedding stops 90 seconds after the request started: no batch, and no try again, starts after
 * that, and the read fails at once (drive_store_failed). The route's own limit (maxDuration) isn't
 * kept by every server, so the request keeps this one itself and always answers.
 */
export const DRIVE_STORE_DEADLINE_MS = 90_000;
/** The most a file's name is kept to, as each chunk's title. */
const NAME_MAX = 200;

/** One chunk of a file's text, before it is embedded. */
export interface DriveChunk {
  content: string;
  heading: string | null;
}

/** A Markdown heading line: its level marks, then its words with any closing marks. */
const HEADING = /^#{1,6}[ \t]+(.+)$/gm;

/** A heading's words without its closing marks and Markdown's emphasis marks. */
const headingWords = (raw: string) => trimEndOf(raw.trimEnd(), "#").replace(/(\*\*|__|\*|_|`)/g, "").trim().slice(0, NAME_MAX);

/** Text chunks, each with the last heading at or before where it starts (Markdown only). */
function textChunks(text: string, markdown: boolean): { chunks: DriveChunk[]; whole: boolean } {
  const pieces = chunkText(text, DRIVE_CHUNK_CHARS, DRIVE_CHUNK_OVERLAP);
  const last = pieces[pieces.length - 1];
  // chunkText stops at 200 chunks: then the text ran past what one source holds.
  const whole = !last || text.trimEnd().endsWith(last);
  const headings = markdown ? [...text.matchAll(HEADING)].map((m) => ({ at: m.index ?? 0, words: headingWords(m[1]!) })).filter((h) => h.words) : [];
  let cursor = 0;
  const chunks = pieces.map((content) => {
    const found = text.indexOf(content, cursor);
    const at = found === -1 ? cursor : found;
    cursor = at + 1;
    let heading: string | null = null;
    for (const h of headings) {
      if (h.at > at) break;
      heading = h.words;
    }
    return { content, heading };
  });
  return { chunks, whole };
}

/** A CSV's rows, a line break inside a quoted cell kept in its row; rows with no value left out. */
export function csvRows(csv: string): string[] {
  const rows: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i];
    if (c === '"') quoted = !quoted;
    else if (c === "\n" && !quoted) {
      rows.push(csv.slice(start, i));
      start = i + 1;
    }
  }
  rows.push(csv.slice(start));
  return rows.filter((r) => r.replace(/[",\s]/g, "") !== "");
}

/**
 * A Sheet's chunks: its rows kept whole, packed up to the chunk size, each chunk starting with the
 * header row, so every chunk says what its columns are. Only a row longer than a chunk is cut, by
 * chunkText, each piece under the header too.
 */
function sheetChunks(csv: string): { chunks: DriveChunk[]; whole: boolean } {
  const rows = csvRows(csv);
  if (!rows.length) return { chunks: [], whole: true };
  const header = rows[0]!;
  const body = rows.slice(1);
  if (!body.length) return { chunks: [{ content: header, heading: null }], whole: true };
  // A very wide header still leaves room for rows: a chunk may then run past the size a little.
  const room = Math.max(DRIVE_CHUNK_CHARS - header.length - 1, Math.floor(DRIVE_CHUNK_CHARS / 2));
  const chunks: DriveChunk[] = [];
  let packed: string[] = [];
  let size = 0;
  const flush = () => {
    if (packed.length) chunks.push({ content: `${header}\n${packed.join("\n")}`, heading: null });
    packed = [];
    size = 0;
  };
  for (const row of body) {
    if (row.length > room) {
      flush();
      const pieces = chunkText(row, room, Math.floor(room * 0.15));
      for (const piece of pieces) chunks.push({ content: `${header}\n${piece}`, heading: null });
      if (!row.trimEnd().endsWith(pieces[pieces.length - 1] ?? "")) return { chunks, whole: false };
      continue;
    }
    if (size + row.length + 1 > room) flush();
    packed.push(row);
    size += row.length + 1;
  }
  flush();
  return chunks.length > MAX_CHUNKS_PER_SOURCE ? { chunks: chunks.slice(0, MAX_CHUNKS_PER_SOURCE), whole: false } : { chunks, whole: true };
}

/**
 * A file's text as chunks, by the format it was read in: a Sheet's CSV by rows, a Doc's Markdown
 * with the heading each chunk falls under, any other text as it comes. `whole` is false when the
 * text runs past the most chunks one source holds (200): the file then counts as too large.
 */
export function driveChunks(text: string, as: string): { chunks: DriveChunk[]; whole: boolean } {
  const clean = text.trim();
  if (!clean) return { chunks: [], whole: true };
  if (as === "text/csv") return sheetChunks(clean);
  return textChunks(clean, as === "text/markdown");
}

/**
 * A file's name as each chunk's title and the card's: one line, no control characters, and no email
 * address or link, as the data room keeps a file's name, capped.
 */
export function driveTitle(name: string): string {
  return withoutEmailsOrLinks(name.replace(/[\u0000-\u001f\u007f]+/g, " ")).replace(/\s+/g, " ").trim().slice(0, NAME_MAX) || "A file from Drive";
}

/** The file as a Drive source keeps it, from what Drive said: never what the browser sent. */
export function knowledgeFileOf(connectionId: string, meta: DriveFileMeta): DriveKnowledgeFile {
  return { connectionId, fileId: meta.fileId, name: driveTitle(meta.name), mimeType: meta.mimeType, modifiedTime: meta.modifiedTime };
}

export interface KnowledgeDriveDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** The connectors' transport, limits and log (tests pass a Drive stub). */
  drive?: Pick<ServiceDeps, "transport" | "limit" | "log">;
  /** Embeds document chunks (tests pass their own); the app's embedDocuments by default. */
  embed?: typeof embedDocuments;
  /** Whether this copy can embed (tests pass their own). */
  embeddingsReady?: () => boolean;
  /** Stores the chunks (tests pass their own); writeKnowledgeChunks by default. */
  write?: typeof writeKnowledgeChunks;
  /** The usage meter's store (tests pass the fake one). */
  meter?: MeterDeps;
  /** Waits before a batch is tried again (tests pass their own). */
  sleep?: (ms: number) => Promise<void>;
  /** The time limits (tests pass short ones): EMBED_CALL_TIMEOUT_MS and DRIVE_STORE_DEADLINE_MS by default. */
  timeouts?: { callMs?: number; deadlineMs?: number };
}

/** A route's answer. */
export interface KnowledgeDriveResult {
  status: number;
  body: Record<string, unknown>;
}

const refused = (status: number, error: string): KnowledgeDriveResult => ({ status, body: { error } });

/** What each reason a file couldn't be read answers. */
const DRIVE_REFUSED: Record<DriveExportWhy, KnowledgeDriveResult> = {
  gone: refused(409, "file_gone"),
  no_access: refused(409, "file_no_access"),
  paused: refused(409, "drive_paused"),
  disconnected: refused(409, "drive_disconnected"),
  signin_ended: refused(409, "drive_signin_ended"),
  vault_unconfigured: refused(503, "drive_vault_unconfigured"),
  signin_unconfigured: refused(503, "drive_signin_unconfigured"),
  held: refused(503, "drive_held"),
  later: refused(503, "drive_later"),
  busy: refused(503, "drive_later"),
  off: refused(503, "knowledge_drive_disabled"),
  bad_file: refused(400, "invalid_input"),
  not_google_file: refused(409, "not_google_file"),
  too_large: refused(409, "too_large"),
  empty: refused(409, "empty"),
};

/** A file read in the request: Drive's details, and its text in chunks. */
type FileRead = { ok: true; file: DriveKnowledgeFile; chunks: DriveChunk[] } | { ok: false; result: KnowledgeDriveResult };

/** Drive's details for a file, then its text, cut into chunks: on the connection given, for `uid`. */
async function readFile(ctx: TenantContext, connectionId: string, fileId: string, uid: string, deps: KnowledgeDriveDeps, now: Date): Promise<FileRead> {
  const driveDeps = { ...deps.drive, db: deps.db, now };
  const meta = await pickedFileMeta(ctx, connectionId, fileId, uid, driveDeps);
  if (!meta.ok) return { ok: false, result: DRIVE_REFUSED[meta.why] };
  if (!DRIVE_TEXT_EXPORTS[meta.file.mimeType]) return { ok: false, result: DRIVE_REFUSED.not_google_file };
  // A file in the Drive trash isn't read: whoever can restore it does that first.
  if (meta.file.trashed) return { ok: false, result: refused(409, "file_trashed") };
  const text = await exportPickedFile(ctx, connectionId, fileId, meta.file.mimeType, uid, driveDeps);
  if (!text.ok) return { ok: false, result: DRIVE_REFUSED[text.why] };
  const { chunks, whole } = driveChunks(text.text, text.as);
  if (!whole) return { ok: false, result: DRIVE_REFUSED.too_large };
  if (!chunks.length) return { ok: false, result: DRIVE_REFUSED.empty };
  return { ok: true, file: knowledgeFileOf(connectionId, meta.file), chunks };
}

/**
 * Take the ticket for a new read, in one transaction: refused while another read runs (one past 15
 * minutes doesn't count). The read's start time is its own mark: a read finds out it was replaced
 * when the ticket's start time is no longer its own.
 */
async function claimRead(ctx: TenantContext, ticketId: string, file: DriveKnowledgeFile, startedAt: string, nowMs: number, db?: FirestoreLike): Promise<IngestionTicket | null> {
  return forTenant(ctx, db).ingestionTickets.claim(ticketId, (cur) => {
    if (cur.source !== "google_drive") return null;
    if ((cur.status === "running" || cur.status === "embedding") && !isStaleDriveRead(cur, nowMs)) return null;
    // A file from Drive is never a cite source: its address never reaches a draft.
    return { status: "running", startedAt, claimedAt: startedAt, finishedAt: null, lastError: null, attempts: (cur.attempts ?? 0) + 1, driveFile: file, tags: withCiteTag(cur.tags, false) };
  });
}

/** Mark a Drive read still running after 15 minutes failed (drive_timed_out); anything else stays as it is. */
async function failStaleRead(ctx: TenantContext, ticketId: string, now: Date, db?: FirestoreLike): Promise<void> {
  await forTenant(ctx, db).ingestionTickets.claim(ticketId, (cur) => (isStaleDriveRead(cur, now.getTime()) ? { status: "failed", lastError: "drive_timed_out", finishedAt: now.toISOString() } : null));
}

export interface DriveAddInput {
  ownerKind: KnowledgeOwnerKind;
  ownerId: string;
  connectionId: string;
  fileId: string;
  topic: string | null;
  tags: string[];
}

const embeddingsReadyOf = (deps: KnowledgeDriveDeps) => (deps.embeddingsReady ?? isEmbeddingsConfigured)();

/** The request's deadline for embedding, from when the request started. */
const deadlineOf = (deps: KnowledgeDriveDeps): AbortSignal => AbortSignal.timeout(deps.timeouts?.deadlineMs ?? DRIVE_STORE_DEADLINE_MS);

/**
 * The work's answer, or null once `signal` aborts first or the work fails: a call that hangs stops
 * counting even if it never looks at the signal it was given.
 */
function unlessAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const stop = () => resolve(null);
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, () => resolve(null)).finally(() => signal.removeEventListener("abort", stop));
  });
}

/**
 * Add a file picked in Google's Picker to a programme's knowledge: only on a Drive connection this
 * admin signed in to. The file's details and text come from Drive. Adding a file that is already a
 * source reads it again, as Refresh does.
 */
export async function addDriveFile(ctx: TenantContext, input: DriveAddInput, deps: KnowledgeDriveDeps = {}): Promise<KnowledgeDriveResult> {
  const deadline = deadlineOf(deps);
  if (!(await verifyOwner(ctx, input.ownerKind, input.ownerId, deps.db))) return refused(404, "owner_not_found");
  const uid = ctx.userId ?? "";
  // Their own paused connections too, so one of theirs that is paused says so, not "not yours".
  const own = (await ownFilesConnections(ctx, uid, { db: deps.db }, { paused: true })).find((c) => c.id === input.connectionId);
  if (!own) return refused(403, "not_signer");
  if (own.paused) return refused(409, "drive_paused");
  if (!embeddingsReadyOf(deps)) return refused(503, "embeddings_unconfigured");
  const now = deps.now?.() ?? new Date();
  const read = await readFile(ctx, input.connectionId, input.fileId, uid, deps, now);
  if (!read.ok) return read.result;

  // Never the cite tag: an article cites a web page, and a Drive file's address never reaches one.
  const tags = withCiteTag(input.tags, false);
  const source = { ownerKind: input.ownerKind, ownerId: input.ownerId, source: "google_drive" as const, sourceUri: driveSourceUri(read.file.fileId), topic: input.topic, tags };
  // A read still running after 15 minutes counts as failed, so the file can be added again.
  await failStaleRead(ctx, ingestionDedupeKey(ctx.tenantId, source), now, deps.db);
  const enq = await enqueueIngestionTicket(ctx, { ...source, driveFile: read.file }, deps.db, now);
  if (enq.status === "rate_limited") return refused(429, "too_many_active_ingestions");
  if (enq.status === "duplicate") return { status: 200, body: { ticketId: enq.ticketId, status: "duplicate" } };
  const startedAt = now.toISOString();
  const claimed = await claimRead(ctx, enq.ticketId, read.file, startedAt, now.getTime(), deps.db);
  if (!claimed) return { status: 200, body: { ticketId: enq.ticketId, status: "duplicate" } };
  return storeDriveRead(ctx, claimed, read.chunks, deps, deadline);
}

/**
 * Read a Drive source's file again, through the connection it was added with: any admin. Its topic
 * and tags stay. Refused while a read runs; one past 15 minutes counts as failed.
 */
export async function refreshDriveFile(ctx: TenantContext, ticketId: string, deps: KnowledgeDriveDeps = {}): Promise<KnowledgeDriveResult> {
  const deadline = deadlineOf(deps);
  const repo = forTenant(ctx, deps.db).ingestionTickets;
  const ticket = await repo.getById(ticketId);
  if (!ticket) return refused(404, "not_found");
  const was = ticket.driveFile;
  if (ticket.source !== "google_drive" || !was) return refused(409, "not_a_drive_source");
  const now = deps.now?.() ?? new Date();
  if (isReadingNow(ticket, now.getTime())) return refused(409, "source_busy");
  if (!(await verifyOwner(ctx, ticket.ownerKind, ticket.ownerId, deps.db))) return refused(404, "owner_not_found");
  if (!embeddingsReadyOf(deps)) return refused(503, "embeddings_unconfigured");
  // A read of this file that never finished is failed first, so it says so even if this one is refused.
  await failStaleRead(ctx, ticketId, now, deps.db);
  if ((await activeIngestionCount(ctx, deps.db, now)) >= maxActiveIngestions()) return refused(429, "too_many_active_ingestions");
  const read = await readFile(ctx, was.connectionId, was.fileId, ctx.userId ?? "", deps, now);
  if (!read.ok) return read.result;
  const claimed = await claimRead(ctx, ticketId, read.file, now.toISOString(), now.getTime(), deps.db);
  if (!claimed) return refused(409, "source_busy");
  return storeDriveRead(ctx, claimed, read.chunks, deps, deadline);
}

/**
 * Embed a file's chunks, 8 to a request and up to 3 requests at once, with its name as each one's
 * title, metered under `knowledge`. Each request has 20 seconds, and nothing starts after the
 * request's deadline. Null when any chunk didn't embed: nothing is then stored.
 */
async function embedChunks(ctx: TenantContext, chunks: DriveChunk[], title: string, deps: KnowledgeDriveDeps, deadline: AbortSignal): Promise<number[][] | null> {
  const embed = deps.embed ?? embedDocuments;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const callMs = deps.timeouts?.callMs ?? EMBED_CALL_TIMEOUT_MS;
  const batches: DriveChunk[][] = [];
  for (let i = 0; i < chunks.length; i += EMBED_BATCH) batches.push(chunks.slice(i, i + EMBED_BATCH));
  /**
   * One batch's vectors, tried again after a short wait when any didn't come back or the request ran
   * out of time; null if none of the tries worked, or the deadline came first.
   */
  const embedBatch = async (batch: DriveChunk[]): Promise<number[][] | null> => {
    for (let attempt = 0; ; attempt++) {
      if (deadline.aborted) return null;
      const signal = AbortSignal.any([deadline, AbortSignal.timeout(callMs)]);
      const vectors = await unlessAborted(embed(batch.map((c) => ({ content: c.content, title })), ctx.region, { signal }), signal);
      if (vectors && vectors.length === batch.length && vectors.every((v) => v)) return vectors as number[][];
      if (attempt >= EMBED_RETRIES || deadline.aborted) return null;
      await sleep(EMBED_BACKOFF_MS * 2 ** attempt + Math.floor(Math.random() * 250));
    }
  };
  return embeddingBatch(
    ctx,
    "knowledge",
    async () => {
      const out: Array<number[][] | null> = batches.map(() => null);
      let next = 0;
      let failed = false;
      const worker = async () => {
        while (!failed && next < batches.length) {
          const at = next++;
          const batch = batches[at]!;
          const vectors = await embedBatch(batch);
          if (!vectors) {
            failed = true;
            return;
          }
          out[at] = vectors;
        }
      };
      await Promise.all(Array.from({ length: Math.min(EMBED_CONCURRENCY, batches.length) }, worker));
      if (failed || out.some((b) => !b)) return null;
      return out.flatMap((b) => b!);
    },
    deps.meter,
  );
}

/**
 * The second half of a read, still in the request: embed the chunks, store them, and say done on the
 * ticket; or failed, keeping the text read before. A read another one replaced (the ticket's start
 * time is no longer its own) stops and writes nothing more, as does one whose source was deleted.
 * Embedding past the request's deadline fails the read at once. Answers as the route does; never throws.
 */
export async function storeDriveRead(ctx: TenantContext, ticket: IngestionTicket, chunks: DriveChunk[], deps: KnowledgeDriveDeps = {}, deadline: AbortSignal = deadlineOf(deps)): Promise<KnowledgeDriveResult> {
  const repo = forTenant(ctx, deps.db).ingestionTickets;
  const mark = ticket.startedAt;
  const file = ticket.driveFile;
  if (!mark || !file) return refused(409, "source_busy");
  const ours = (patch: Partial<IngestionTicket>) => repo.claim(ticket.id, (cur) => (cur.startedAt === mark ? patch : null));
  const finishedAt = () => (deps.now?.() ?? new Date()).toISOString();
  const failed = { status: 502, body: { ticketId: ticket.id, error: "drive_store_failed" } };
  try {
    if (!(await ours({ status: "embedding", pagesProcessed: 1 }))) return replacedOrGone(repo, ticket.id);
    const vectors = await embedChunks(ctx, chunks, file.name, deps, deadline);
    if (!vectors) {
      await ours({ status: "failed", lastError: "drive_store_failed", finishedAt: finishedAt() });
      return failed;
    }
    // Replaced, or the source deleted, while it embedded: nothing is written. The write checks again,
    // in the same transaction as the chunks, so one that loses the race in between writes nothing too.
    const still = await repo.getById(ticket.id);
    if (!still || still.startedAt !== mark) return still ? refused(409, "source_busy") : refused(404, "not_found");
    const rows: KnowledgeChunkWrite[] = chunks.map((c, i) => ({ title: file.name, heading: c.heading, content: c.content, tokenCount: Math.ceil(c.content.length / 4), embedding: vectors[i]! }));
    const stored = await (deps.write ?? writeKnowledgeChunks)(ctx, ticket.ownerKind, ticket.ownerId, {
      ticketId: ticket.id,
      source: "google_drive",
      sourceUri: ticket.sourceUri,
      topic: still.topic ?? null,
      tags: withCiteTag(still.tags, false),
      chunks: rows,
      now: deps.now?.() ?? new Date(),
      run: { startedAt: mark },
    });
    if (!stored.ok) return stored.why === "gone" ? refused(404, "not_found") : refused(409, "source_busy");
    if (!(await ours({ status: "done", chunksWritten: stored.written, finishedAt: finishedAt(), lastError: null }))) return replacedOrGone(repo, ticket.id);
    return { status: 200, body: { ticketId: ticket.id, status: "done", chunksWritten: stored.written } };
  } catch (err) {
    console.warn("[knowledge] a Drive read didn't finish:", err instanceof Error ? err.message.slice(0, 200) : "error");
    await ours({ status: "failed", lastError: "drive_store_failed", finishedAt: finishedAt() }).catch(() => null);
    return failed;
  }
}

/** Why a read found its ticket no longer its own: another read took it, or the source was deleted. */
async function replacedOrGone(repo: ReturnType<typeof forTenant>["ingestionTickets"], ticketId: string): Promise<KnowledgeDriveResult> {
  return (await repo.getById(ticketId)) ? refused(409, "source_busy") : refused(404, "not_found");
}
