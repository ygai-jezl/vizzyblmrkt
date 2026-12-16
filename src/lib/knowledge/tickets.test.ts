import { describe, it, expect, afterEach, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { activeIngestionCount, enqueueIngestionTicket, ingestionDedupeKey } from "./tickets";
import type { TenantContext } from "@/lib/tenant/types";
import { forTenant } from "@/lib/tenant";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const input = {
  ownerKind: "workspace" as const,
  ownerId: "ws1",
  source: "github" as const,
  sourceUri: "https://github.com/org/repo",
  ref: null,
  topic: "systems",
  tags: [],
};

afterEach(() => vi.unstubAllEnvs());

describe("ingestionDedupeKey", () => {
  it("is deterministic and tenant-scoped", () => {
    const a = ingestionDedupeKey("ten_A", input);
    const b = ingestionDedupeKey("ten_A", input);
    const other = ingestionDedupeKey("ten_B", input);
    expect(a).toBe(b);
    expect(a).not.toBe(other); // different tenant → different id (no cross-tenant collision)
    expect(a.startsWith("tkt_")).toBe(true);
  });

  it("includes includeGlobs so differently-scoped ingests are distinct tickets", () => {
    const src = ingestionDedupeKey("ten_A", { ...input, includeGlobs: ["src/**"] });
    const docs = ingestionDedupeKey("ten_A", { ...input, includeGlobs: ["docs/**"] });
    const none = ingestionDedupeKey("ten_A", input);
    expect(src).not.toBe(docs);
    expect(src).not.toBe(none);
  });
});

describe("enqueueIngestionTicket", () => {
  it("creates a pending ticket and dedupes a re-post", async () => {
    const db = new FakeFirestore();
    const first = await enqueueIngestionTicket(ctx, input, db);
    expect(first.status).toBe("created");
    const raw = db.raw("ingestion_tickets", first.ticketId!)!;
    expect(raw.tenantId).toBe("ten_A");
    expect(raw.status).toBe("pending");
    expect(raw.region).toBe("us");

    const second = await enqueueIngestionTicket(ctx, input, db);
    expect(second.status).toBe("duplicate");
    expect(second.ticketId).toBe(first.ticketId);
  });

  it("rate-limits when the tenant is at its active cap", async () => {
    vi.stubEnv("KNOWLEDGE_MAX_ACTIVE_INGESTIONS", "2");
    const db = new FakeFirestore();
    db.seed("ingestion_tickets", "t1", { tenantId: "ten_A", status: "pending" });
    db.seed("ingestion_tickets", "t2", { tenantId: "ten_A", status: "running" });
    // A different tenant's active tickets do not count.
    db.seed("ingestion_tickets", "t3", { tenantId: "ten_B", status: "pending" });

    const res = await enqueueIngestionTicket(
      ctx,
      { ...input, sourceUri: "https://github.com/org/another" },
      db,
    );
    expect(res.status).toBe("rate_limited");
  });

  it("does not count finished/failed tickets against the cap", async () => {
    vi.stubEnv("KNOWLEDGE_MAX_ACTIVE_INGESTIONS", "1");
    const db = new FakeFirestore();
    db.seed("ingestion_tickets", "done1", { tenantId: "ten_A", status: "done" });
    db.seed("ingestion_tickets", "failed1", { tenantId: "ten_A", status: "failed" });
    const res = await enqueueIngestionTicket(ctx, input, db);
    expect(res.status).toBe("created");
  });

  it("re-ingests a TERMINAL ticket: resets it to pending and reports 'retried'", async () => {
    const db = new FakeFirestore();
    const first = await enqueueIngestionTicket(ctx, input, db);
    const id = first.ticketId!;
    // Simulate the worker finishing the run.
    db.seed("ingestion_tickets", id, {
      ...db.raw("ingestion_tickets", id)!,
      status: "done",
      chunksWritten: 5,
      finishedAt: "2026-06-29T00:00:00Z",
    });

    const retried = await enqueueIngestionTicket(ctx, input, db);
    expect(retried.status).toBe("retried");
    expect(retried.ticketId).toBe(id);
    const raw = db.raw("ingestion_tickets", id)!;
    expect(raw.status).toBe("pending");
    expect(raw.chunksWritten).toBe(0);
    expect(raw.finishedAt).toBeNull();
  });

  it("returns 'duplicate' (not rate_limited) for an in-flight re-post even at the cap", async () => {
    vi.stubEnv("KNOWLEDGE_MAX_ACTIVE_INGESTIONS", "1");
    const db = new FakeFirestore();
    const first = await enqueueIngestionTicket(ctx, input, db); // 1 active → at cap
    expect(first.status).toBe("created");
    const again = await enqueueIngestionTicket(ctx, input, db); // same in-flight source
    expect(again.status).toBe("duplicate"); // idempotent, not a 429
  });

  it("remembers a source read as one page, and keeps it so on a re-ingest that doesn't say", async () => {
    const db = new FakeFirestore();
    const page = { ...input, source: "docs_url" as const, sourceUri: "https://research.example.org/report" };

    // Not said at all: nothing new is stored, and the job crawls as it always has.
    const crawl = await enqueueIngestionTicket(ctx, { ...page, sourceUri: "https://acme.example" }, db);
    expect(crawl).toMatchObject({ status: "created", onePage: false });
    expect("onePage" in db.raw("ingestion_tickets", crawl.ticketId!)!).toBe(false);

    const first = await enqueueIngestionTicket(ctx, { ...page, onePage: true }, db);
    expect(first).toMatchObject({ status: "created", onePage: true });
    const id = first.ticketId!;
    expect(db.raw("ingestion_tickets", id)!.onePage).toBe(true);

    // Still being read: the answer says what the source is.
    expect(await enqueueIngestionTicket(ctx, page, db)).toMatchObject({ status: "duplicate", onePage: true });

    db.seed("ingestion_tickets", id, { ...db.raw("ingestion_tickets", id)!, status: "done" });
    expect(await enqueueIngestionTicket(ctx, page, db)).toMatchObject({ status: "retried", onePage: true });
    expect(db.raw("ingestion_tickets", id)!.onePage).toBe(true);

    // Said otherwise: it is crawled again from now on.
    db.seed("ingestion_tickets", id, { ...db.raw("ingestion_tickets", id)!, status: "done" });
    expect(await enqueueIngestionTicket(ctx, { ...page, onePage: false }, db)).toMatchObject({ status: "retried", onePage: false });
    expect(db.raw("ingestion_tickets", id)!.onePage).toBe(false);
  });
});

describe("reading a finished source again", () => {
  it("starts a website's count again, and keeps a Drive file's until its new read writes", async () => {
    const db = new FakeFirestore();
    const site = { ...input, source: "website" as const, sourceUri: "https://acme.example.test/" };
    const drive = {
      ...input,
      source: "google_drive" as const,
      sourceUri: "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUv",
      driveFile: { connectionId: "dcn_aaaaaaaaaaaaaaaaaaaa", fileId: "1AbCdEfGhIjKlMnOpQrStUv", name: "Pricing notes", mimeType: "application/vnd.google-apps.document", modifiedTime: null },
    };
    const repo = forTenant(ctx, db).ingestionTickets;
    for (const src of [site, drive]) {
      const first = await enqueueIngestionTicket(ctx, src, db);
      await repo.update(first.ticketId!, { status: "done", chunksWritten: 12 });
      expect((await enqueueIngestionTicket(ctx, src, db)).status).toBe("retried");
    }
    expect((await repo.getById(ingestionDedupeKey("ten_A", site)))!.chunksWritten).toBe(0);
    expect((await repo.getById(ingestionDedupeKey("ten_A", drive)))!.chunksWritten).toBe(12);
  });
});

describe("activeIngestionCount", () => {
  const NOW = new Date("2026-12-14T12:00:00.000Z");
  const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

  it("leaves out a Google Drive read still running after 15 minutes, and counts every other active source", async () => {
    const db = new FakeFirestore();
    db.seed("ingestion_tickets", "tkt_site", { tenantId: "ten_A", status: "running", source: "website", createdAt: ago(240), startedAt: ago(240) });
    db.seed("ingestion_tickets", "tkt_drive_new", { tenantId: "ten_A", status: "embedding", source: "google_drive", createdAt: ago(5), startedAt: ago(5) });
    db.seed("ingestion_tickets", "tkt_drive_old", { tenantId: "ten_A", status: "running", source: "google_drive", createdAt: ago(120), startedAt: ago(120) });
    db.seed("ingestion_tickets", "tkt_drive_never", { tenantId: "ten_A", status: "pending", source: "google_drive", createdAt: ago(60), startedAt: null });
    db.seed("ingestion_tickets", "tkt_done", { tenantId: "ten_A", status: "done", source: "google_drive", createdAt: ago(5), startedAt: ago(5) });
    db.seed("ingestion_tickets", "tkt_other", { tenantId: "ten_B", status: "running", source: "website", createdAt: ago(5), startedAt: ago(5) });
    expect(await activeIngestionCount(ctx, db, NOW)).toBe(2);
  });
});
