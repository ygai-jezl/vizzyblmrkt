import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { changeDataConnection, forTenant, type TenantContext } from "@/lib/tenant";
import { countEmbedding } from "@/lib/agents/embeddingTally";
import { driveError, driveFile, driveTransport, seedDriveConnection, stubDriveEnv, type DriveExportAnswer } from "@/lib/connectors/testing/drive";
import { CHUNK_CHARS, MAX_CHUNKS_PER_SOURCE } from "@/lib/search/text";
import type { IngestionTicket } from "@/lib/types/ingestionTicket";
import { addDriveFile, csvRows, driveChunks, driveTitle, DRIVE_CHUNK_CHARS, refreshDriveFile, storeDriveRead, type KnowledgeDriveDeps } from "./drive";
import { DRIVE_READ_STALE_MS, driveSourceUri, isReadingNow, isStaleDriveRead, KNOWLEDGE_DRIVE_MESSAGES } from "./driveSource";
import { activeIngestionCount, enqueueIngestionTicket, ingestionDedupeKey } from "./tickets";

// Google Drive files in Knowledge: the app reads a picked Doc, Slides deck or Sheet, cuts it into
// chunks, embeds and stores them. Google is never called: a stub transport answers files.get and
// files.export by file id, a stub embeds, and a stub stores. Every brand, person and file is made up.

const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_admin", role: "admin", email: "founder@example.test" };
const ACME_OTHER_ADMIN: TenantContext = { ...ACME, userId: "usr_sam", email: "sam@example.test" };
const FERNHILL: TenantContext = { tenantId: "ten_fernhill", region: "eu", source: "idtoken", userId: "usr_admin", role: "admin", email: "fern@example.test" };
const NOW = new Date("2026-12-14T10:00:00.000Z");
const HOUR = 3_600_000;
const CONN = "dcn_aaaaaaaaaaaaaaaaaaaa";
const FILE = "1AbCdEfGhIjKlMnOpQrStUv";
const DOC = "application/vnd.google-apps.document";
const SHEET = "application/vnd.google-apps.spreadsheet";
const DOC_TEXT = "# Plans\n\nPro costs 9 dollars a month.\n\n## Support\n\nWe answer within a day.";

let db: FakeFirestore;
let transport: ReturnType<typeof driveTransport>;
let clock: Date;
let embed: ReturnType<typeof vi.fn>;
let write: ReturnType<typeof vi.fn>;
let sleep: ReturnType<typeof vi.fn>;
const vec = (n: number) => Array.from({ length: 768 }, (_, i) => (i === 0 ? n : 0));
const deps = (extra: Partial<KnowledgeDriveDeps> = {}): KnowledgeDriveDeps => ({
  db,
  now: () => clock,
  drive: { transport, limit: async () => false, log: () => {} },
  embed: embed as never,
  embeddingsReady: () => true,
  write: write as never,
  meter: { db, now: () => clock },
  sleep: sleep as never,
  ...extra,
});
const files = (meta: Parameters<typeof driveFile>[1] = { mimeType: DOC, name: "Pricing notes" }, text: DriveExportAnswer = DOC_TEXT) => {
  transport = driveTransport({ [FILE]: driveFile(FILE, meta) }, { [FILE]: text });
};
const add = (over: Record<string, unknown> = {}, ctx = ACME, extra: Partial<KnowledgeDriveDeps> = {}) =>
  addDriveFile(ctx, { ownerKind: "workspace", ownerId: "ws1", connectionId: CONN, fileId: FILE, topic: null, tags: ["pricing"], ...over }, deps(extra));
const ticketId = (ctx = ACME) => ingestionDedupeKey(ctx.tenantId, { ownerKind: "workspace", ownerId: "ws1", source: "google_drive", sourceUri: driveSourceUri(FILE), topic: null, tags: [] });
const ticket = async (ctx = ACME, id = ticketId(ctx)) => (await forTenant(ctx, db).ingestionTickets.getById(id))!;
/** Add a file and expect its text stored, as the request answers once it is. */
const addAndRun = async (over: Record<string, unknown> = {}, ctx = ACME) => {
  const r = await add(over, ctx);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r;
};
/** An embedder that waits until opened: a read held part way, so another can start meanwhile. */
const heldEmbed = () => {
  let open!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  const before = embed.mock.calls.length;
  embed.mockImplementationOnce(async (items: Array<{ content: string }>) => {
    await opened;
    return items.map((_, i) => vec(i + 1));
  });
  return { open, reached: () => vi.waitFor(() => expect(embed.mock.calls.length).toBeGreaterThan(before)) };
};

beforeEach(async () => {
  db = new FakeFirestore();
  clock = NOW;
  stubDriveEnv();
  vi.stubEnv("KNOWLEDGE_GOOGLE_DRIVE_ENABLED", "true");
  vi.stubEnv("USAGE_METER_ENABLED", "");
  files();
  embed = vi.fn(async (items: Array<{ content: string }>) => items.map((_, i) => vec(i + 1)));
  write = vi.fn(async (_ctx: unknown, _kind: unknown, _owner: unknown, opts: { chunks: unknown[] }) => ({ ok: true, written: opts.chunks.length }));
  sleep = vi.fn(async () => {});
  db.seed("workspaces", "ws1", { id: "ws1", tenantId: ACME.tenantId, name: "Newsletter" });
  db.seed("workspaces", "ws1_fern", { id: "ws1_fern", tenantId: FERNHILL.tenantId, name: "Newsletter" });
  // A token that stays fresh all day, so no test needs Google's token endpoint.
  await seedDriveConnection(ACME, db, { id: CONN, now: NOW, tokenValidMs: 24 * HOUR });
});
afterEach(() => vi.unstubAllEnvs());

describe("adding a file from Drive", () => {
  it("reads Drive's details and text, keeps the file as Drive says, and stores the chunks before it answers", async () => {
    const held = heldEmbed();
    const pending = add();
    await held.reached();
    // While it embeds, the source says so.
    expect(await ticket()).toMatchObject({
      source: "google_drive",
      sourceUri: `https://drive.google.com/open?id=${FILE}`,
      status: "embedding",
      startedAt: NOW.toISOString(),
      tags: ["pricing"],
      driveFile: { connectionId: CONN, fileId: FILE, name: "Pricing notes", mimeType: DOC, modifiedTime: "2026-12-12T09:30:00.000Z" },
    });
    held.open();
    expect(await pending).toEqual({ status: 200, body: { ticketId: ticketId(), status: "done", chunksWritten: 1 } });
    expect(await ticket()).toMatchObject({ status: "done", chunksWritten: 1, pagesProcessed: 1, finishedAt: NOW.toISOString(), lastError: null });
    // Embedded with the file's name as the title, and stored under the programme as the worker stores a site.
    expect(embed).toHaveBeenCalledWith([{ content: DOC_TEXT, title: "Pricing notes" }], "us", { signal: expect.any(AbortSignal) });
    expect(write).toHaveBeenCalledWith(ACME, "workspace", "ws1", expect.objectContaining({ ticketId: ticketId(), source: "google_drive", sourceUri: driveSourceUri(FILE), topic: null, tags: ["pricing"] }));
    const stored = write.mock.calls[0]![3] as { chunks: Array<Record<string, unknown>> };
    expect(stored.chunks).toEqual([{ title: "Pricing notes", heading: "Plans", content: DOC_TEXT, tokenCount: Math.ceil(DOC_TEXT.length / 4), embedding: vec(1) }]);
  });

  it("is only for the admin who signed in to the connection", async () => {
    expect(await add({}, ACME_OTHER_ADMIN)).toEqual({ status: 403, body: { error: "not_signer" } });
    expect(transport).not.toHaveBeenCalled();
    expect(db.dump("ingestion_tickets")).toEqual([]);
  });

  it("says your own connection is paused, not that it isn't yours, and asks Drive nothing", async () => {
    await changeDataConnection(ACME, CONN, () => ({ patch: { pausedAt: NOW.toISOString() }, activity: [] }), db);
    expect(await add()).toEqual({ status: 409, body: { error: "drive_paused" } });
    // Someone else's paused connection is still not theirs to pick with.
    expect(await add({}, ACME_OTHER_ADMIN)).toEqual({ status: 403, body: { error: "not_signer" } });
    expect(transport).not.toHaveBeenCalled();
    expect(db.dump("ingestion_tickets")).toEqual([]);
  });

  it("refuses another brand's programme or connection, and leaves that brand's knowledge alone", async () => {
    expect(await add({ ownerId: "ws1_fern" })).toEqual({ status: 404, body: { error: "owner_not_found" } });
    // Fernhill's admin names Acme's connection: it isn't one of Fernhill's.
    expect(await add({ ownerId: "ws1_fern" }, FERNHILL)).toEqual({ status: 403, body: { error: "not_signer" } });
    expect(transport).not.toHaveBeenCalled();
    expect(db.dump("ingestion_tickets")).toEqual([]);
  });

  it("never asks Drive when this copy can't embed", async () => {
    expect(await add({}, ACME, { embeddingsReady: () => false })).toEqual({ status: 503, body: { error: "embeddings_unconfigured" } });
    expect(transport).not.toHaveBeenCalled();
  });

  it("refuses a file that isn't a Doc, Slides deck or Sheet before reading its text", async () => {
    files({ mimeType: "application/pdf", name: "Price list.pdf" });
    expect(await add()).toEqual({ status: 409, body: { error: "not_google_file" } });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(KNOWLEDGE_DRIVE_MESSAGES.not_google_file).toBe("YouGrow reads Google Docs, Slides and Sheets. Other files aren't read yet.");
  });

  it("says when a file has more text than one file gives, or none, and keeps nothing", async () => {
    files(undefined, "x".repeat(512 * 1024 + 1));
    expect(await add()).toEqual({ status: 409, body: { error: "too_large" } });
    files(undefined, "\n \n");
    expect(await add()).toEqual({ status: 409, body: { error: "empty" } });
    files({ mimeType: SHEET, name: "Prices" }, ",,\n,,\n");
    expect(await add()).toEqual({ status: 409, body: { error: "empty" } });
    expect(db.dump("ingestion_tickets")).toEqual([]);
    expect(KNOWLEDGE_DRIVE_MESSAGES.too_large).toBe("This file has more text than YouGrow reads from one file. Split it, or add the parts you need.");
    expect(KNOWLEDGE_DRIVE_MESSAGES.empty).toBe("This file has no text to read.");
  });

  it("answers Drive's trouble with the file as the file's", async () => {
    transport = driveTransport({ [FILE]: () => driveError(403, "appNotAuthorizedToFile") });
    expect(await add()).toEqual({ status: 409, body: { error: "file_no_access" } });
    transport = driveTransport({});
    expect(await add()).toEqual({ status: 409, body: { error: "file_gone" } });
    transport = driveTransport({ [FILE]: () => driveError(429, "rateLimitExceeded") });
    expect(await add()).toEqual({ status: 503, body: { error: "drive_later" } });
    expect(await add({ fileId: "../about?x" })).toEqual({ status: 400, body: { error: "invalid_input" } });
  });

  it("refuses a file in the Drive trash, added or refreshed, and keeps the text read before", async () => {
    files({ mimeType: DOC, name: "Pricing notes", trashed: true });
    expect(await add()).toEqual({ status: 409, body: { error: "file_trashed" } });
    expect(db.dump("ingestion_tickets")).toEqual([]);
    files();
    await addAndRun();
    files({ mimeType: DOC, name: "Pricing notes", trashed: true });
    clock = new Date(NOW.getTime() + HOUR);
    expect(await refreshDriveFile(ACME, ticketId(), deps())).toEqual({ status: 409, body: { error: "file_trashed" } });
    expect(await ticket()).toMatchObject({ status: "done", chunksWritten: 1 });
    expect(KNOWLEDGE_DRIVE_MESSAGES.file_trashed).toBe("This file is in the Drive trash. Its owner, or a manager of its shared drive, can restore it in Drive. Then press Refresh, or add it again.");
  });

  it("reads a file added again, as Refresh does, and says so while a read runs", async () => {
    const held = heldEmbed();
    const first = add();
    await held.reached();
    // The first read hasn't finished: adding again changes nothing.
    expect(await add()).toEqual({ status: 200, body: { ticketId: ticketId(), status: "duplicate" } });
    held.open();
    expect((await first).status).toBe(200);
    clock = new Date(NOW.getTime() + HOUR);
    files({ mimeType: DOC, name: "Pricing notes 2027" }, "# Plans\n\nPro costs 12 dollars a month.");
    // While it is read again, the old text is still live, and the source still says how much there is.
    const again = heldEmbed();
    const second = add({ tags: ["prices"] });
    await again.reached();
    expect(await ticket()).toMatchObject({ status: "embedding", chunksWritten: 1 });
    again.open();
    expect((await second).status).toBe(200);
    expect(await ticket()).toMatchObject({ status: "done", attempts: 2, tags: ["prices"], driveFile: { name: "Pricing notes 2027" } });
    expect(db.dump("ingestion_tickets")).toHaveLength(1);
  });

  it("counts a read still running after 15 minutes as failed, so the file can be added again", async () => {
    const held = heldEmbed();
    const first = add();
    await held.reached();
    clock = new Date(NOW.getTime() + DRIVE_READ_STALE_MS - 1000);
    expect((await add()).body.status).toBe("duplicate");
    clock = new Date(NOW.getTime() + DRIVE_READ_STALE_MS + 1000);
    const again = await add();
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(await ticket()).toMatchObject({ status: "done", startedAt: clock.toISOString() });
    // The first read, finishing late, finds it was replaced and writes nothing more.
    write.mockClear();
    held.open();
    expect(await first).toEqual({ status: 409, body: { error: "source_busy" } });
    expect(write).not.toHaveBeenCalled();
    expect(await ticket()).toMatchObject({ status: "done", startedAt: clock.toISOString() });
  });

  it("stops at the brand's limit of sources being read at once", async () => {
    vi.stubEnv("KNOWLEDGE_MAX_ACTIVE_INGESTIONS", "1");
    db.seed("ingestion_tickets", "tkt_busy", { id: "tkt_busy", tenantId: "ten_acme", status: "running", source: "website", createdAt: NOW.toISOString() });
    expect(await add()).toEqual({ status: 429, body: { error: "too_many_active_ingestions" } });
  });
});

describe("reads that never finished", () => {
  // Ten reads whose request stopped part way (an instance shut down): their tickets still say running.
  const ids = Array.from({ length: 12 }, (_, i) => `1AbCdEfGhIjKlMnOpQrSt${String(i).padStart(2, "0")}`);
  const seedStale = async () => {
    transport = driveTransport(Object.fromEntries(ids.map((f) => [f, driveFile(f, { mimeType: DOC, name: `Notes ${f.slice(-2)}` })])), Object.fromEntries(ids.map((f) => [f, "# Notes\n\nSome text."])));
    const repo = forTenant(ACME, db).ingestionTickets;
    for (const f of ids.slice(0, 10)) {
      const driveFileOf = { connectionId: CONN, fileId: f, name: `Notes ${f.slice(-2)}`, mimeType: DOC, modifiedTime: null };
      const enq = await enqueueIngestionTicket(ACME, { ownerKind: "workspace", ownerId: "ws1", source: "google_drive", sourceUri: driveSourceUri(f), topic: null, tags: [], driveFile: driveFileOf }, db, NOW);
      expect(enq.status).toBe("created");
      await repo.update(enq.ticketId!, { status: "running", startedAt: NOW.toISOString() });
    }
  };
  const staleId = (f: string) => ingestionDedupeKey(ACME.tenantId, { ownerKind: "workspace", ownerId: "ws1", source: "google_drive", sourceUri: driveSourceUri(f), topic: null, tags: [] });

  it("hold the brand's limit only for their first 15 minutes", async () => {
    await seedStale();
    expect(await activeIngestionCount(ACME, db, NOW)).toBe(10);
    clock = new Date(NOW.getTime() + 2 * HOUR);
    expect(await activeIngestionCount(ACME, db, clock)).toBe(0);
    // A website can be read again.
    const site = await enqueueIngestionTicket(ACME, { ownerKind: "workspace", ownerId: "ws1", source: "website", sourceUri: "https://acme.example.test/", topic: null, tags: [] }, db, clock);
    expect(site.status).toBe("created");
  });

  it("don't stop another file being added, or one of them being refreshed, 2 hours later", async () => {
    await seedStale();
    clock = new Date(NOW.getTime() + 2 * HOUR);
    const another = await add({ fileId: ids[10] });
    expect(another.status, JSON.stringify(another.body)).toBe(200);
    const r = await refreshDriveFile(ACME, staleId(ids[0]!), deps());
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await ticket(ACME, staleId(ids[0]!))).toMatchObject({ status: "done", startedAt: clock.toISOString() });
  });

  it("are marked failed when refreshed while the brand is at its limit, so the source says so", async () => {
    await seedStale();
    vi.stubEnv("KNOWLEDGE_MAX_ACTIVE_INGESTIONS", "1");
    db.seed("ingestion_tickets", "tkt_busy", { id: "tkt_busy", tenantId: "ten_acme", status: "running", source: "website", createdAt: NOW.toISOString() });
    clock = new Date(NOW.getTime() + 2 * HOUR);
    expect(await refreshDriveFile(ACME, staleId(ids[0]!), deps())).toEqual({ status: 429, body: { error: "too_many_active_ingestions" } });
    expect(await ticket(ACME, staleId(ids[0]!))).toMatchObject({ status: "failed", lastError: "drive_timed_out" });
  });
});

describe("refreshing a file from Drive", () => {
  it("lets any admin read the file again through the connection it was added with, and keeps its topic and tags", async () => {
    await addAndRun();
    clock = new Date(NOW.getTime() + 2 * HOUR);
    files({ mimeType: DOC, name: "Pricing notes", modifiedTime: "2026-12-14T11:00:00.000Z" }, "# Plans\n\nPro costs 12 dollars a month.");
    const r = await refreshDriveFile(ACME_OTHER_ADMIN, ticketId(), deps());
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await ticket()).toMatchObject({ status: "done", tags: ["pricing"], driveFile: { connectionId: CONN, modifiedTime: "2026-12-14T11:00:00.000Z" }, finishedAt: clock.toISOString() });
    expect((write.mock.calls[1]![3] as { chunks: Array<{ content: string }> }).chunks[0]!.content).toContain("12 dollars");
  });

  it("never keeps the cite tag on a Drive source, added or refreshed, so its address never reaches an article", async () => {
    await addAndRun({ tags: ["cite", "pricing"] });
    expect((await ticket()).tags).toEqual(["pricing"]);
    expect((write.mock.calls[0]![3] as { tags: string[] }).tags).toEqual(["pricing"]);
    // A source that somehow carries it loses it on Refresh.
    await forTenant(ACME, db).ingestionTickets.update(ticketId(), { tags: ["cite", "pricing"] });
    clock = new Date(NOW.getTime() + 2 * HOUR);
    expect((await refreshDriveFile(ACME, ticketId(), deps())).status).toBe(200);
    expect((await ticket()).tags).toEqual(["pricing"]);
    expect((write.mock.calls[1]![3] as { tags: string[] }).tags).toEqual(["pricing"]);
  });

  it("says the Google account is disconnected, and keeps the text read before", async () => {
    await addAndRun();
    await changeDataConnection(ACME, CONN, () => ({ patch: { status: "disconnected" }, activity: [] }), db);
    expect(await refreshDriveFile(ACME, ticketId(), deps())).toEqual({ status: 409, body: { error: "drive_disconnected" } });
    expect(await ticket()).toMatchObject({ status: "done", chunksWritten: 1 });
    expect(KNOWLEDGE_DRIVE_MESSAGES.drive_disconnected).toBe("The Google account this file came from is disconnected. Connect it again to refresh.");
  });

  it("is refused while a read runs, and allowed once it has run for 15 minutes", async () => {
    const held = heldEmbed();
    const first = add();
    await held.reached();
    expect(await refreshDriveFile(ACME, ticketId(), deps())).toEqual({ status: 409, body: { error: "source_busy" } });
    clock = new Date(NOW.getTime() + DRIVE_READ_STALE_MS + 1000);
    expect((await refreshDriveFile(ACME, ticketId(), deps())).status).toBe(200);
    held.open();
    expect(await first).toEqual({ status: 409, body: { error: "source_busy" } });
  });

  it("refuses a source that isn't from Drive, and another brand's source", async () => {
    db.seed("ingestion_tickets", "tkt_site", { id: "tkt_site", tenantId: "ten_acme", ownerKind: "workspace", ownerId: "ws1", source: "website", status: "done", createdAt: NOW.toISOString() });
    expect(await refreshDriveFile(ACME, "tkt_site", deps())).toEqual({ status: 409, body: { error: "not_a_drive_source" } });
    await addAndRun();
    expect(await refreshDriveFile(FERNHILL, ticketId(), deps())).toEqual({ status: 404, body: { error: "not_found" } });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("tries a batch that didn't embed again, after a short wait, so one blip doesn't fail the file", async () => {
    embed.mockResolvedValueOnce([null]).mockResolvedValueOnce([null]);
    expect((await add()).status).toBe(200);
    expect(embed).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    const [first, second] = sleep.mock.calls.map((c) => c[0] as number);
    expect(first).toBeGreaterThanOrEqual(600);
    expect(first).toBeLessThan(850);
    expect(second).toBeGreaterThanOrEqual(1200);
    expect(second).toBeLessThan(1450);
    expect(await ticket()).toMatchObject({ status: "done", chunksWritten: 1 });
  });

  it("marks the read failed when a chunk doesn't embed after its tries, writing nothing and keeping the text read before", async () => {
    await addAndRun();
    embed.mockResolvedValueOnce([null]).mockResolvedValueOnce([null]).mockResolvedValueOnce([null]);
    write.mockClear();
    clock = new Date(NOW.getTime() + HOUR);
    expect(await refreshDriveFile(ACME, ticketId(), deps())).toEqual({ status: 502, body: { ticketId: ticketId(), error: "drive_store_failed" } });
    expect(write).not.toHaveBeenCalled();
    expect(await ticket()).toMatchObject({ status: "failed", lastError: "drive_store_failed", chunksWritten: 1 });
  });

  it("marks the read failed when storing throws, and never throws itself", async () => {
    write.mockRejectedValueOnce(new Error("UNAVAILABLE"));
    expect(await add()).toEqual({ status: 502, body: { ticketId: ticketId(), error: "drive_store_failed" } });
    expect(await ticket()).toMatchObject({ status: "failed", lastError: "drive_store_failed" });
    // Refresh then reads it again.
    expect((await refreshDriveFile(ACME, ticketId(), deps())).status).toBe(200);
  });

  it("writes nothing for a source deleted while its text was embedded", async () => {
    embed.mockImplementationOnce(async (items: unknown[]) => {
      await forTenant(ACME, db).ingestionTickets.delete(ticketId());
      return items.map(() => vec(1));
    });
    expect(await add()).toEqual({ status: 404, body: { error: "not_found" } });
    expect(write).not.toHaveBeenCalled();
  });

  it("answers as the guarded write found it: replaced or deleted between the check and the write, nothing is marked done", async () => {
    write.mockResolvedValueOnce({ ok: false, why: "replaced" });
    expect(await add()).toEqual({ status: 409, body: { error: "source_busy" } });
    expect(await ticket()).toMatchObject({ status: "embedding", chunksWritten: 0 });
    write.mockResolvedValueOnce({ ok: false, why: "gone" });
    clock = new Date(NOW.getTime() + DRIVE_READ_STALE_MS + 1000);
    expect(await refreshDriveFile(ACME, ticketId(), deps())).toEqual({ status: 404, body: { error: "not_found" } });
    // The write is told the read's start mark, to check in its own transaction.
    expect((write.mock.calls[1]![3] as { run: { startedAt: string } }).run).toEqual({ startedAt: clock.toISOString() });
  });

  it("embeds a long file up to 3 requests at once, 8 chunks to a request, keeping the chunks in order", async () => {
    let running = 0;
    let most = 0;
    embed.mockImplementation(async (items: Array<{ content: string }>) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      running -= 1;
      return items.map((it) => vec(it.content.length));
    });
    files(undefined, Array.from({ length: 40 }, (_, i) => `## Part ${i}\n\n${`Part ${i} words. `.repeat(300)}`).join("\n\n"));
    await addAndRun();
    expect(most).toBe(3);
    expect(embed.mock.calls.every((c) => (c[0] as unknown[]).length <= 8)).toBe(true);
    const stored = (write.mock.calls[0]![3] as { chunks: Array<{ content: string; embedding: number[] }> }).chunks;
    expect(stored.length).toBeGreaterThan(16);
    // Each chunk keeps its own vector (here, its length), whatever order the requests came back in.
    for (const c of stored) expect(c.embedding[0]).toBe(c.content.length);
  });
});

describe("time limits on embedding", () => {
  /** An embedder that never answers, and never looks at its signal either. */
  const hangs = () => new Promise<never>(() => {});

  it("fails a read whose embedding hangs by the request's deadline: it answers, and the ticket says failed, not running", async () => {
    embed.mockImplementation(hangs);
    const started = Date.now();
    expect(await add({}, ACME, { timeouts: { callMs: 10_000, deadlineMs: 50 } })).toEqual({ status: 502, body: { ticketId: ticketId(), error: "drive_store_failed" } });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await ticket()).toMatchObject({ status: "failed", lastError: "drive_store_failed" });
    expect(isReadingNow(await ticket(), clock.getTime())).toBe(false);
    // The deadline came during the first try: no try again starts after it, and nothing is written.
    expect(embed).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it("gives each request its own time limit, and one that runs out counts as a failed try", async () => {
    embed.mockImplementationOnce(hangs);
    expect(await add({}, ACME, { timeouts: { callMs: 20, deadlineMs: 10_000 } })).toMatchObject({ status: 200, body: { status: "done" } });
    expect(embed).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    // The embedder is handed a signal that ends the request part way.
    const signal = (embed.mock.calls[0]![2] as { signal: AbortSignal }).signal;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(true);
  });

  it("starts no batch after the deadline", async () => {
    embed.mockImplementation(async (items: Array<{ content: string }>) => {
      await new Promise((r) => setTimeout(r, 30));
      return items.map((_, i) => vec(i + 1));
    });
    // 40 parts make more than 20 batches: about 8 rounds of 30 ms, far past a 50 ms deadline.
    files(undefined, Array.from({ length: 40 }, (_, i) => `## Part ${i}\n\n${`Part ${i} words. `.repeat(300)}`).join("\n\n"));
    expect((await add({}, ACME, { timeouts: { callMs: 10_000, deadlineMs: 50 } })).status).toBe(502);
    const calls = embed.mock.calls.length;
    expect(calls).toBeLessThan(20);
    await new Promise((r) => setTimeout(r, 100));
    expect(embed.mock.calls.length).toBe(calls);
    expect(write).not.toHaveBeenCalled();
    expect(await ticket()).toMatchObject({ status: "failed", lastError: "drive_store_failed" });
  });

  it("keeps 20 seconds a request and 90 from the request's start by default", async () => {
    const { EMBED_CALL_TIMEOUT_MS, DRIVE_STORE_DEADLINE_MS } = await import("./drive");
    expect([EMBED_CALL_TIMEOUT_MS, DRIVE_STORE_DEADLINE_MS]).toEqual([20_000, 90_000]);
  });
});

describe("metering", () => {
  it("counts the embedding under knowledge, once for the read", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    embed.mockImplementation(async (items: Array<{ content: string }>) => {
      countEmbedding("text-embedding-005", 40);
      return items.map(() => vec(1));
    });
    files(undefined, Array.from({ length: 12 }, (_, i) => `## Part ${i}\n\n${"word ".repeat(900)}`).join("\n\n"));
    await addAndRun();
    const meter = db.dump("usage_meters")[0] as { meters: { embedding_tokens: { total: number; calls: number; byPurpose: Record<string, number> } } };
    const calls = embed.mock.calls.length;
    expect(calls).toBeGreaterThan(1);
    expect(embed.mock.calls.every((c) => (c[0] as unknown[]).length <= 8)).toBe(true);
    expect(meter.meters.embedding_tokens).toMatchObject({ total: 40 * calls, calls, byPurpose: { knowledge: 40 * calls } });
  });
});

describe("cutting a file's text", () => {
  it("cuts a Doc at the worker's size, each chunk under the heading it falls in", () => {
    const text = Array.from({ length: 6 }, (_, i) => `## Part ${i}\n\n${`Sentence ${i}. `.repeat(500)}`).join("\n\n");
    const { chunks, whole } = driveChunks(text, "text/markdown");
    expect(whole).toBe(true);
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.every((c) => c.content.length <= DRIVE_CHUNK_CHARS)).toBe(true);
    expect(DRIVE_CHUNK_CHARS).toBeGreaterThan(CHUNK_CHARS);
    expect(chunks[0]!.heading).toBe("Part 0");
    expect(chunks[chunks.length - 1]!.heading).toBe("Part 5");
    expect(chunks.map((c) => c.heading)).toEqual([...chunks.map((c) => c.heading)].sort());
  });

  it("takes a heading's closing marks off, and passes a long run of spaces in one once", () => {
    const heading = (line: string) => driveChunks(`${line}\n\nOur plans`, "text/markdown").chunks[0]!.heading;
    expect(heading("## Plans ##")).toBe("Plans");
    expect(heading("## Plans   ##   ")).toBe("Plans");
    expect(heading("# **Plans** and # prices")).toBe("Plans and # prices");
    const began = performance.now();
    expect(heading(`# a${" ".repeat(50_000)}x`)).toMatch(/^a +$/);
    expect(performance.now() - began).toBeLessThan(1_000);
  });

  it("gives Slides text no headings", () => {
    expect(driveChunks("# Not a heading in Slides\n\nOur plans", "text/plain").chunks).toEqual([{ content: "# Not a heading in Slides\n\nOur plans", heading: null }]);
  });

  it("calls text past the 200 chunks one source holds not whole", () => {
    const text = Array.from({ length: 300 }, (_, i) => `${"word ".repeat(1000)}${i}.`).join("\n\n");
    const { chunks, whole } = driveChunks(text, "text/plain");
    expect(chunks).toHaveLength(MAX_CHUNKS_PER_SOURCE);
    expect(whole).toBe(false);
  });

  it("keeps a Sheet's rows whole, each chunk starting with its header row", () => {
    const header = "Plan,Price,Notes";
    const rows = Array.from({ length: 400 }, (_, i) => `Plan ${i},${i} dollars,"Billed monthly. Cancel any time."`);
    const { chunks, whole } = driveChunks([header, ...rows].join("\n"), "text/csv");
    expect(whole).toBe(true);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      const [first, ...rest] = c.content.split("\n");
      expect(first).toBe(header);
      for (const row of rest) expect(rows).toContain(row);
      expect(c.content.length).toBeLessThanOrEqual(DRIVE_CHUNK_CHARS);
    }
    expect(chunks.flatMap((c) => c.content.split("\n").slice(1))).toEqual(rows);
  });

  it("keeps a line break inside a quoted cell in its row, and leaves out rows with no value", () => {
    expect(csvRows('Plan,Notes\nPro,"Line one\nline two"\n,,\nFree,None')).toEqual(["Plan,Notes", 'Pro,"Line one\nline two"', "Free,None"]);
    expect(driveChunks("Plan,Price", "text/csv").chunks).toEqual([{ content: "Plan,Price", heading: null }]);
  });

  it("cuts only a row longer than a chunk, each piece under the header", () => {
    const long = `Enterprise,"${"Custom terms and support. ".repeat(400)}"`;
    const { chunks, whole } = driveChunks(`Plan,Notes\nPro,9\n${long}\nFree,0`, "text/csv");
    expect(whole).toBe(true);
    expect(chunks[0]!.content).toBe("Plan,Notes\nPro,9");
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks[1]!.content.startsWith("Plan,Notes\nEnterprise,")).toBe(true);
    expect(chunks.slice(1, -1).every((c) => c.content.startsWith("Plan,Notes\n") && !c.content.includes("Pro,9") && !c.content.includes("Free,0"))).toBe(true);
    expect(chunks[chunks.length - 1]!.content).toBe("Plan,Notes\nFree,0");
  });

  it("keeps a file's name to one clean line", () => {
    expect(driveTitle("  Pricing\nnotes\t2027 ")).toBe("Pricing notes 2027");
    expect(driveTitle("\u0000")).toBe("A file from Drive");
    expect(driveTitle("x".repeat(300))).toHaveLength(200);
  });

  it("takes email addresses and links out of a file's name, as the data room does", () => {
    expect(driveTitle("Pricing for sam@example.test")).toBe("Pricing for");
    expect(driveTitle("Notes https://acme.example.test/x and drive.google.com/file/d/abc")).toBe("Notes and");
    expect(driveTitle("www.example.test")).toBe("A file from Drive");
    expect(driveTitle("Plan v1.5, e.g. Pro")).toBe("Plan v1.5, e.g. Pro");
  });
});

describe("a read still running", () => {
  const t = (over: Partial<IngestionTicket>) => ({ source: "google_drive" as const, status: "running" as const, startedAt: NOW.toISOString(), createdAt: NOW.toISOString(), ...over });
  it("counts as failed after 15 minutes, only for Drive, only while it runs", () => {
    const later = NOW.getTime() + DRIVE_READ_STALE_MS + 1;
    expect(isStaleDriveRead(t({}), later)).toBe(true);
    expect(isStaleDriveRead(t({}), NOW.getTime() + DRIVE_READ_STALE_MS)).toBe(false);
    expect(isStaleDriveRead(t({ status: "done" }), later)).toBe(false);
    expect(isStaleDriveRead(t({ source: "website" }), later)).toBe(false);
    expect(isStaleDriveRead(t({ status: "pending", startedAt: null }), later)).toBe(true);
    expect(isReadingNow(t({}), later)).toBe(false);
    expect(isReadingNow(t({ source: "website" }), later)).toBe(true);
  });
});

describe("storeDriveRead", () => {
  it("does nothing for a ticket with no start mark or file", async () => {
    expect(await storeDriveRead(ACME, { id: "tkt_x", startedAt: null } as unknown as IngestionTicket, [{ content: "x", heading: null }], deps())).toEqual({ status: 409, body: { error: "source_busy" } });
    expect(embed).not.toHaveBeenCalled();
  });
});
