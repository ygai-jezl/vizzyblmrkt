import { FieldValue, type DocumentReference, type QueryDocumentSnapshot, type QuerySnapshot } from "firebase-admin/firestore";
import { getDb } from "./firestore";
import { databaseIdForRegion } from "./region";
import { forTenant } from "./repository";
import type {
  FirestoreLike,
  KnowledgeCollectionLike,
  TenantContext,
} from "./types";
import { EMBEDDING_DIM, EMBEDDING_MODEL, type KnowledgeChunkSource, type KnowledgeOwnerKind } from "@/lib/types/knowledgeBase";

/**
 * Tenant-layer access for a knowledge-base vector subcollection. Ownership is
 * POLYMORPHIC — a knowledge base hangs off either a campaign or a workspace:
 *   {campaigns|workspaces}/{ownerId}/knowledge_bases
 * in the tenant's REGIONAL database.
 *
 * This is the sanctioned place (outside the generic TenantCollection) that
 * reaches a SUBCOLLECTION directly + uses Firestore native vector search.
 *
 * SECURITY: this accessor does NOT itself enforce tenant ownership — the parent
 * owner document is the boundary. Callers MUST first verify ownership with
 * `verifyOwner(ctx, ownerKind, ownerId)` (returns false for a foreign/missing
 * owner), and the retrieval path additionally re-checks each chunk's stamped
 * tenantId/ownerId.
 */
export const KNOWLEDGE_SUBCOLLECTION = "knowledge_bases" as const;
/** One record per crawled page beside the chunks (written by the knowledge-scraper). */
export const KNOWLEDGE_PAGES_SUBCOLLECTION = "knowledge_pages" as const;

const OWNER_COLLECTION: Record<KnowledgeOwnerKind, string> = {
  campaign: "campaigns",
  workspace: "workspaces",
};

export function knowledgeChunksRef(
  ctx: TenantContext,
  ownerKind: KnowledgeOwnerKind,
  ownerId: string,
  /** Test seam: inject a fake vector-capable collection. */
  override?: KnowledgeCollectionLike,
): KnowledgeCollectionLike {
  if (override) return override;
  if (!ownerId) throw new Error("knowledgeChunksRef requires an ownerId");
  const db = getDb(databaseIdForRegion(ctx.region));
  return db
    .collection(OWNER_COLLECTION[ownerKind])
    .doc(ownerId)
    .collection(KNOWLEDGE_SUBCOLLECTION) as unknown as KnowledgeCollectionLike;
}

/**
 * Verify the (tenant-scoped) owner exists before any knowledge access. Returns
 * false for a foreign-tenant or missing owner (TenantCollection.getById is
 * tenant-scoped). `db` is a test seam forwarded to forTenant.
 */
export async function verifyOwner(
  ctx: TenantContext,
  ownerKind: KnowledgeOwnerKind,
  ownerId: string,
  db?: FirestoreLike,
): Promise<boolean> {
  const repo = forTenant(ctx, db);
  const doc =
    ownerKind === "campaign"
      ? await repo.campaigns.getById(ownerId)
      : await repo.workspaces.getById(ownerId);
  return Boolean(doc);
}

/** Raw (real-Firestore) chunk subcollection for an owner. Tenant-layer only. */
function rawChunksCollection(
  ctx: TenantContext,
  ownerKind: KnowledgeOwnerKind,
  ownerId: string,
) {
  return getDb(databaseIdForRegion(ctx.region))
    .collection(OWNER_COLLECTION[ownerKind])
    .doc(ownerId)
    .collection(KNOWLEDGE_SUBCOLLECTION);
}

function rawPagesCollection(ctx: TenantContext, ownerKind: KnowledgeOwnerKind, ownerId: string) {
  return getDb(databaseIdForRegion(ctx.region))
    .collection(OWNER_COLLECTION[ownerKind])
    .doc(ownerId)
    .collection(KNOWLEDGE_PAGES_SUBCOLLECTION);
}

export interface KnowledgeChunkView {
  id: string;
  title: string;
  path: string | null;
  heading: string | null;
  content: string;
  tokenCount: number;
  chunkIndex: number;
  topic: string | null;
  tags: string[];
}

/**
 * List an owner's knowledge chunks (for the Browse view), optionally for one
 * ticket. CALLER MUST have verified owner ownership first (verifyOwner). Returns
 * a lightweight view (no embedding).
 */
export async function listKnowledgeChunks(
  ctx: TenantContext,
  ownerKind: KnowledgeOwnerKind,
  ownerId: string,
  opts: { ticketId?: string; limit?: number } = {},
): Promise<KnowledgeChunkView[]> {
  const col = rawChunksCollection(ctx, ownerKind, ownerId);
  const base = opts.ticketId ? col.where("ticketId", "==", opts.ticketId) : col;
  const snap = await base.limit(Math.min(Math.max(opts.limit ?? 100, 1), 500)).get();
  const rows = snap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id,
      title: typeof x.title === "string" ? x.title : "",
      path: typeof x.path === "string" ? x.path : null,
      heading: typeof x.heading === "string" ? x.heading : null,
      content: typeof x.content === "string" ? x.content : "",
      tokenCount: typeof x.tokenCount === "number" ? x.tokenCount : 0,
      chunkIndex: typeof x.chunkIndex === "number" ? x.chunkIndex : 0,
      topic: typeof x.topic === "string" ? x.topic : null,
      tags: Array.isArray(x.tags) ? (x.tags as string[]) : [],
    };
  });
  rows.sort((a, b) => a.chunkIndex - b.chunkIndex);
  return rows;
}

/** One knowledge chunk's text, for brand search: no embedding, no counts. */
export interface KnowledgeChunkText {
  id: string;
  title: string;
  heading: string | null;
  content: string;
  sourceUri: string;
  chunkIndex: number;
}

/**
 * Every chunk of one source, a page at a time in document-id order, reading only the text
 * fields (never the embedding), up to `max`. For brand search's scheduled check. CALLER MUST
 * have verified ownership first (the check reads the brand's own tickets).
 */
export async function readKnowledgeChunkTexts(
  ctx: TenantContext,
  ownerKind: KnowledgeOwnerKind,
  ownerId: string,
  opts: { ticketId: string; max: number },
): Promise<KnowledgeChunkText[]> {
  const PAGE = 400;
  const base = rawChunksCollection(ctx, ownerKind, ownerId)
    .where("ticketId", "==", opts.ticketId)
    .select("title", "heading", "content", "sourceUri", "chunkIndex");
  const out: KnowledgeChunkText[] = [];
  let last: QueryDocumentSnapshot | null = null;
  while (out.length < opts.max) {
    const snap: QuerySnapshot = await (last ? base.startAfter(last) : base).limit(Math.min(PAGE, opts.max - out.length)).get();
    for (const d of snap.docs) {
      const x = d.data();
      out.push({
        id: d.id,
        title: typeof x.title === "string" ? x.title : "",
        heading: typeof x.heading === "string" ? x.heading : null,
        content: typeof x.content === "string" ? x.content : "",
        sourceUri: typeof x.sourceUri === "string" ? x.sourceUri : "",
        chunkIndex: typeof x.chunkIndex === "number" ? x.chunkIndex : 0,
      });
    }
    if (snap.size < PAGE) break;
    last = snap.docs[snap.docs.length - 1] ?? null;
  }
  return out.sort((a, b) => a.sourceUri.localeCompare(b.sourceUri) || a.chunkIndex - b.chunkIndex);
}

export interface KnowledgePage {
  /** The page's URL (a crawled page) or the file's blob URL (a repo file). */
  sourceUri: string;
  title: string;
  path: string | null;
  source: string;
  /** Its links to its own site, from the page's record; absent for a source read before
   *  page records were kept (it was listed from its chunks). */
  links?: string[];
}

/**
 * The distinct PAGES (crawled pages, or repo files) one source put into an owner's
 * knowledge base — what the programme knows exists, without any of the text. CALLER
 * MUST have verified owner ownership first. Reads only the four fields it returns
 * (`select`), never content or embeddings, and stops at `limit` chunks, so a large
 * source costs a bounded read. A page's title is its first chunk's.
 */
export async function listKnowledgePages(
  ctx: TenantContext,
  ownerKind: KnowledgeOwnerKind,
  ownerId: string,
  /** `records`: prefer the page records a crawl now keeps (a read a page, with its links and
   *  the page's own <title>). Only the brand map asks for them: everyone else lists pages from
   *  the chunks, exactly as before records existed. */
  opts: { ticketId: string; limit?: number; records?: boolean },
): Promise<KnowledgePage[]> {
  const limit = Math.min(Math.max(opts.limit ?? 600, 1), 2000);
  // A source read since pages kept their records: a read a page, with its links.
  const recorded = !opts.records
    ? []
    : await rawPagesCollection(ctx, ownerKind, ownerId)
        .where("ticketId", "==", opts.ticketId)
        .select("url", "title", "path", "source", "links", "pageIndex")
        .limit(limit)
        .get()
        .then((snap) => snap.docs.map((d) => d.data()).filter((x) => typeof x.url === "string" && x.url))
        .catch(() => []);
  if (recorded.length) {
    return recorded
      .sort((a, b) => (Number(a.pageIndex) || 0) - (Number(b.pageIndex) || 0))
      .map((x) => ({
        sourceUri: x.url as string,
        title: typeof x.title === "string" ? x.title : "",
        path: typeof x.path === "string" ? x.path : null,
        source: typeof x.source === "string" ? x.source : "",
        links: Array.isArray(x.links) ? x.links.filter((l): l is string => typeof l === "string") : [],
      }));
  }
  // Read before page records were kept: from its chunks.
  const snap = await rawChunksCollection(ctx, ownerKind, ownerId)
    .where("ticketId", "==", opts.ticketId)
    .select("sourceUri", "title", "path", "source", "chunkIndex")
    .limit(limit)
    .get();
  const rows = snap.docs
    .map((d) => d.data())
    .filter((x) => typeof x.sourceUri === "string" && x.sourceUri)
    .sort((a, b) => (Number(a.chunkIndex) || 0) - (Number(b.chunkIndex) || 0));
  const pages = new Map<string, KnowledgePage>();
  for (const x of rows) {
    if (pages.has(x.sourceUri)) continue;
    pages.set(x.sourceUri, {
      sourceUri: x.sourceUri,
      title: typeof x.title === "string" ? x.title : "",
      path: typeof x.path === "string" ? x.path : null,
      source: typeof x.source === "string" ? x.source : "",
    });
  }
  return [...pages.values()];
}

/**
 * Give every chunk of one source a new set of tags, in place — no re-crawl and no
 * re-embedding, so a source can be re-tagged in a moment. The tags on a chunk are what
 * retrieval filters on, so they have to move with the source's own. CALLER MUST have
 * verified ownership first. Returns the count re-stamped.
 *
 * Pages through refs only (`select()` with no fields), like the delete below, so a large
 * source costs flat memory. With no ordering of its own the query runs in document-id
 * order, which is what lets it carry on from the last one it saw.
 */
export async function setKnowledgeTags(
  ctx: TenantContext,
  ownerKind: KnowledgeOwnerKind,
  ownerId: string,
  opts: { ticketId: string; tags: string[] },
): Promise<number> {
  const PAGE = 400;
  const col = rawChunksCollection(ctx, ownerKind, ownerId);
  const base = col.where("ticketId", "==", opts.ticketId).select();
  let updated = 0;
  let last: QueryDocumentSnapshot | null = null;
  for (;;) {
    const snap: QuerySnapshot = await (last ? base.startAfter(last) : base).limit(PAGE).get();
    if (snap.empty) break;
    const batch = col.firestore.batch();
    for (const d of snap.docs) batch.update(d.ref, { tags: opts.tags });
    await batch.commit();
    updated += snap.size;
    if (snap.size < PAGE) break;
    last = snap.docs[snap.docs.length - 1] ?? null;
  }
  return updated;
}

/** One chunk the app stores for a source it reads itself (a Google Drive file): its text and its vector. */
export interface KnowledgeChunkWrite {
  title: string;
  heading: string | null;
  content: string;
  tokenCount: number;
  /** EMBEDDING_DIM numbers, embedded as RETRIEVAL_DOCUMENT with the chunk's title. */
  embedding: number[];
}

/** Chunks written in one batch: each carries its vector, so a batch stays well under Firestore's 10 MiB. */
/** Firestore's most writes in one transaction. */
const MAX_TRANSACTION_WRITES = 500;
/** Stale chunk refs read a page at a time. */
const STALE_PAGE = 400;

/** What a guarded write did: stored the chunks, or nothing, because the ticket was gone or another read had taken it. */
export type KnowledgeChunkWriteResult = { ok: true; written: number } | { ok: false; why: "gone" | "replaced" };

/**
 * Store one source's chunks as the knowledge worker stores a site's
 * (workers/knowledge-scraper/src/pipeline.ts): the same fields, the same embedding model stamp, and
 * ids `${ticketId}__${index}`, so reading the source again overwrites its chunks in place, and the
 * chunks an earlier read left beyond the new count are removed.
 *
 * One transaction reads the source's ticket and writes only while it is still there, this tenant's,
 * and still carries the read's start mark (`run.startedAt`): a read that lost the race to a newer
 * one, or whose source was deleted meanwhile, writes nothing. The chunks (at most 200 from Drive)
 * and the old ones' deletes stay within Firestore's 500 writes a transaction: from Drive that is at
 * most 200 sets and 199 deletes. Any delete past 500 (never from Drive, whose sources hold at most
 * 200 chunks) runs after it commits.
 * CALLER MUST have verified ownership first.
 */
export async function writeKnowledgeChunks(
  ctx: TenantContext,
  ownerKind: KnowledgeOwnerKind,
  ownerId: string,
  opts: {
    ticketId: string;
    source: KnowledgeChunkSource;
    sourceUri: string;
    topic: string | null;
    tags: string[];
    chunks: KnowledgeChunkWrite[];
    now: Date;
    /** The read's start mark, as its ticket's startedAt. */
    run: { startedAt: string };
  },
): Promise<KnowledgeChunkWriteResult> {
  for (const c of opts.chunks) if (c.embedding.length !== EMBEDDING_DIM) throw new Error("knowledge_chunk_bad_dim");
  if (opts.chunks.length > MAX_TRANSACTION_WRITES) throw new Error("knowledge_chunk_too_many");
  const db = getDb(databaseIdForRegion(ctx.region));
  const col = rawChunksCollection(ctx, ownerKind, ownerId);
  // The source's ticket, read in the transaction only to check the read still owns it.
  const ticketRef = db.collection("ingestion_tickets").doc(opts.ticketId);

  // What an earlier read left beyond the new count: refs and the index only, a page at a time.
  const base = col.where("ticketId", "==", opts.ticketId).select("chunkIndex");
  const stale: DocumentReference[] = [];
  let last: QueryDocumentSnapshot | null = null;
  for (;;) {
    const snap: QuerySnapshot = await (last ? base.startAfter(last) : base).limit(STALE_PAGE).get();
    for (const d of snap.docs) {
      const idx = d.get("chunkIndex");
      if (typeof idx === "number" && idx >= opts.chunks.length) stale.push(d.ref);
    }
    if (snap.size < STALE_PAGE) break;
    last = snap.docs[snap.docs.length - 1] ?? null;
  }
  const room = MAX_TRANSACTION_WRITES - opts.chunks.length;
  const inside = stale.slice(0, room);
  const after = stale.slice(room);

  const createdAt = opts.now.toISOString();
  const outcome = await db.runTransaction(async (tx) => {
    const ticket = await tx.get(ticketRef);
    if (!ticket.exists || ticket.get("tenantId") !== ctx.tenantId) return "gone" as const;
    if (ticket.get("startedAt") !== opts.run.startedAt) return "replaced" as const;
    opts.chunks.forEach((c, chunkIndex) => {
      const id = `${opts.ticketId}__${chunkIndex}`;
      tx.set(col.doc(id), {
        id,
        tenantId: ctx.tenantId,
        ownerKind,
        ownerId,
        ticketId: opts.ticketId,
        source: opts.source,
        sourceUri: opts.sourceUri,
        title: c.title,
        path: null,
        heading: c.heading,
        content: c.content,
        tokenCount: c.tokenCount,
        chunkIndex,
        topic: opts.topic,
        tags: opts.tags,
        embeddingModel: EMBEDDING_MODEL,
        embeddingDim: EMBEDDING_DIM,
        embedding: FieldValue.vector(c.embedding),
        createdAt,
      });
    });
    for (const ref of inside) tx.delete(ref);
    return "ok" as const;
  });
  if (outcome !== "ok") return { ok: false, why: outcome };
  for (let i = 0; i < after.length; i += STALE_PAGE) {
    const batch = db.batch();
    for (const ref of after.slice(i, i + STALE_PAGE)) batch.delete(ref);
    await batch.commit();
  }
  return { ok: true, written: opts.chunks.length };
}

/**
 * Delete an owner's knowledge chunks (all, or just one ticket's). CALLER MUST
 * have verified ownership first. Returns the count deleted.
 *
 * Pages through refs only (`select()` with no fields) so memory stays flat: a
 * full `get()` pulled every chunk's embedding + content and OOM'd the 512 MiB
 * instance on large sources.
 */
export async function deleteOwnerKnowledge(
  ctx: TenantContext,
  ownerKind: KnowledgeOwnerKind,
  ownerId: string,
  opts: { ticketId?: string } = {},
): Promise<number> {
  const PAGE = 400;
  const purge = async (col: ReturnType<typeof rawChunksCollection>): Promise<number> => {
    const base = opts.ticketId ? col.where("ticketId", "==", opts.ticketId) : col;
    let deleted = 0;
    for (;;) {
      const snap = await base.select().limit(PAGE).get();
      if (snap.empty) break;
      const batch = col.firestore.batch();
      for (const d of snap.docs) batch.delete(d.ref);
      await batch.commit();
      deleted += snap.size;
      if (snap.size < PAGE) break;
    }
    return deleted;
  };
  const deleted = await purge(rawChunksCollection(ctx, ownerKind, ownerId));
  // The pages' records go with their chunks (best-effort: the chunks are what is searched).
  await purge(rawPagesCollection(ctx, ownerKind, ownerId)).catch(() => 0);
  return deleted;
}
