import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * writeKnowledgeChunks writes to the real subcollection (it is tenant-layer code), so the database
 * handle is stubbed here with just what it uses: doc refs, the ticket's query read a page at a time
 * in id order, one transaction (a read of the source's ticket, then sets and deletes applied
 * together), and batches for deletes past 500. Made-up brands and text only.
 */
type Doc = Record<string, unknown>;
const store = vi.hoisted(() => ({
  docs: new Map<string, Map<string, Doc>>(),
  paths: [] as string[],
  /** Writes applied by each commit: a transaction or a batch. */
  commits: [] as Array<{ kind: "transaction" | "batch"; writes: number }>,
  failCommit: false,
}));

const rowsOf = (path: string) => {
  let m = store.docs.get(path);
  if (!m) store.docs.set(path, (m = new Map()));
  return m;
};
type Ref = { id: string; path: string; col: string };
const refOf = (col: string, id: string): Ref => ({ id, col, path: `${col}/${id}` });

function subcollection(path: string) {
  const query = (field: string, value: unknown, after: string | null, limit: number) => ({
    startAfter: (snap: { id: string }) => query(field, value, snap.id, limit),
    limit: (n: number) => query(field, value, after, n),
    get: async () => {
      const ids = [...rowsOf(path).entries()].filter(([, d]) => d[field] === value).map(([id]) => id).sort();
      const page = ids.filter((id) => after === null || id > after).slice(0, limit);
      return { size: page.length, docs: page.map((id) => ({ id, ref: refOf(path, id), get: (f: string) => rowsOf(path).get(id)?.[f] })) };
    },
  });
  return {
    doc: (id: string) => refOf(path, id),
    where: (field: string, _op: string, value: unknown) => ({ select: () => query(field, value, null, 1000) }),
  };
}

const db = {
  collection: (name: string) => ({
    doc: (id: string) => ({
      ...refOf(name, id),
      collection: (sub: string) => {
        const path = `${name}/${id}/${sub}`;
        store.paths.push(path);
        return subcollection(path);
      },
    }),
  }),
  runTransaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
    const ops: Array<() => void> = [];
    const tx = {
      get: async (r: Ref) => {
        const data = rowsOf(r.col).get(r.id);
        return { exists: data !== undefined, get: (f: string) => data?.[f] };
      },
      set: (r: Ref, data: Doc) => void ops.push(() => rowsOf(r.col).set(r.id, data)),
      delete: (r: Ref) => void ops.push(() => rowsOf(r.col).delete(r.id)),
    };
    const out = await fn(tx);
    if (store.failCommit) throw new Error("UNAVAILABLE");
    if (ops.length) store.commits.push({ kind: "transaction", writes: ops.length });
    for (const op of ops) op();
    return out;
  },
  batch: () => {
    const ops: Array<() => void> = [];
    return {
      delete: (r: Ref) => void ops.push(() => rowsOf(r.col).delete(r.id)),
      commit: async () => {
        store.commits.push({ kind: "batch", writes: ops.length });
        for (const op of ops) op();
      },
    };
  },
};
vi.mock("./firestore", () => ({ getDb: () => db }));

const { writeKnowledgeChunks } = await import("./knowledge");

const ctx = { tenantId: "ten_acme", region: "us", source: "system" } as const;
const NOW = new Date("2026-12-14T10:00:00.000Z");
const MARK = "2026-12-14T09:59:00.000Z";
const vec = (n: number) => Array.from({ length: 768 }, (_, i) => (i === 0 ? n : 0));
const chunk = (i: number) => ({ title: "Pricing notes", heading: i ? "Plans" : null, content: `Part ${i}`, tokenCount: 2, embedding: vec(i + 1) });
const write = (count: number, over: Record<string, unknown> = {}) =>
  writeKnowledgeChunks(ctx, "workspace", "ws1", {
    ticketId: "tkt_1",
    source: "google_drive",
    sourceUri: "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUv",
    topic: null,
    tags: ["pricing"],
    chunks: Array.from({ length: count }, (_, i) => chunk(i)),
    now: NOW,
    run: { startedAt: MARK },
    ...over,
  });
const stored = () => rowsOf("workspaces/ws1/knowledge_bases");
const ticket = (over: Doc = {}) => rowsOf("ingestion_tickets").set("tkt_1", { tenantId: "ten_acme", status: "embedding", startedAt: MARK, ...over });

beforeEach(() => {
  store.docs = new Map();
  store.paths = [];
  store.commits = [];
  store.failCommit = false;
  ticket();
});

describe("writeKnowledgeChunks", () => {
  it("stores each chunk as the knowledge worker does, under its owner, with the pinned model and a vector", async () => {
    expect(await write(2)).toEqual({ ok: true, written: 2 });
    expect(new Set(store.paths)).toEqual(new Set(["workspaces/ws1/knowledge_bases"]));
    const first = stored().get("tkt_1__0")!;
    expect(first).toMatchObject({
      id: "tkt_1__0",
      tenantId: "ten_acme",
      ownerKind: "workspace",
      ownerId: "ws1",
      ticketId: "tkt_1",
      source: "google_drive",
      sourceUri: "https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUv",
      title: "Pricing notes",
      path: null,
      heading: null,
      content: "Part 0",
      tokenCount: 2,
      chunkIndex: 0,
      topic: null,
      tags: ["pricing"],
      embeddingModel: "text-embedding-005",
      embeddingDim: 768,
      createdAt: NOW.toISOString(),
    });
    // A Firestore vector (FieldValue.vector), not a plain array.
    expect(Array.isArray(first.embedding)).toBe(false);
    expect((first.embedding as { toArray(): number[] }).toArray()).toEqual(vec(1));
    expect(stored().get("tkt_1__1")).toMatchObject({ chunkIndex: 1, heading: "Plans" });
  });

  it("overwrites a second read in place and removes what the first left beyond it, other sources untouched", async () => {
    await write(5);
    stored().set("tkt_other__0", { ticketId: "tkt_other", chunkIndex: 0 });
    await write(2);
    expect([...stored().keys()].sort()).toEqual(["tkt_1__0", "tkt_1__1", "tkt_other__0"]);
  });

  it("writes a Drive file's chunks and the old ones' deletes in one transaction", async () => {
    await write(200);
    expect(store.commits).toEqual([{ kind: "transaction", writes: 200 }]);
    store.commits = [];
    // 1 new chunk, 199 left behind: 200 writes, well under Firestore's 500.
    await write(1);
    expect(store.commits).toEqual([{ kind: "transaction", writes: 200 }]);
    expect([...stored().keys()]).toEqual(["tkt_1__0"]);
  });

  it("deletes what doesn't fit in the transaction's 500 writes after it commits", async () => {
    // Left by a source far larger than one from Drive can be.
    for (let i = 0; i < 650; i++) stored().set(`tkt_1__${i}`, { ticketId: "tkt_1", chunkIndex: i });
    await write(100);
    // 100 sets and 400 of the 550 deletes in the transaction, then the last 150 in a batch.
    expect(store.commits).toEqual([{ kind: "transaction", writes: 500 }, { kind: "batch", writes: 150 }]);
    expect(stored().size).toBe(100);
  });

  it("writes nothing for a read that lost the race to a newer one", async () => {
    await write(3);
    store.commits = [];
    ticket({ startedAt: "2026-12-14T10:20:00.000Z" });
    expect(await write(1)).toEqual({ ok: false, why: "replaced" });
    expect(store.commits).toEqual([]);
    expect(stored().size).toBe(3);
  });

  it("writes nothing for a source deleted meanwhile, or another brand's ticket", async () => {
    rowsOf("ingestion_tickets").delete("tkt_1");
    expect(await write(2)).toEqual({ ok: false, why: "gone" });
    ticket({ tenantId: "ten_fernhill" });
    expect(await write(2)).toEqual({ ok: false, why: "gone" });
    expect(stored().size).toBe(0);
    expect(store.commits).toEqual([]);
  });

  it("keeps the old text when the write fails: nothing is removed", async () => {
    await write(3);
    store.failCommit = true;
    await expect(write(1)).rejects.toThrow("UNAVAILABLE");
    expect(stored().size).toBe(3);
  });

  it("refuses a vector of the wrong size before writing anything", async () => {
    await expect(write(1, { chunks: [{ ...chunk(0), embedding: [1, 2, 3] }] })).rejects.toThrow("knowledge_chunk_bad_dim");
    expect(stored().size).toBe(0);
  });
});
