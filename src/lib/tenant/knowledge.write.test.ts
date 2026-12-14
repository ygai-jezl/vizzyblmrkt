import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * writeKnowledgeChunks writes to the real subcollection (it is tenant-layer code), so the database
 * handle is stubbed here with just what it uses: doc refs, batches, and the ticket's query read a
 * page at a time in id order. Made-up brands and text only.
 */
type Doc = Record<string, unknown>;
const store = vi.hoisted(() => ({
  docs: new Map<string, Map<string, Doc>>(),
  paths: [] as string[],
  commits: [] as number[],
  failAfterCommits: null as number | null,
}));

function subcollection(path: string) {
  const rows = () => {
    let m = store.docs.get(path);
    if (!m) store.docs.set(path, (m = new Map()));
    return m;
  };
  const ref = (id: string) => ({ id, path: `${path}/${id}` });
  const query = (field: string, value: unknown, after: string | null, limit: number) => ({
    startAfter: (snap: { id: string }) => query(field, value, snap.id, limit),
    limit: (n: number) => query(field, value, after, n),
    get: async () => {
      const ids = [...rows().entries()].filter(([, d]) => d[field] === value).map(([id]) => id).sort();
      const page = ids.filter((id) => after === null || id > after).slice(0, limit);
      return { size: page.length, docs: page.map((id) => ({ id, ref: ref(id), get: (f: string) => rows().get(id)?.[f] })) };
    },
  });
  return {
    doc: ref,
    where: (field: string, _op: string, value: unknown) => ({ select: () => query(field, value, null, 1000) }),
    firestore: {
      batch: () => {
        const ops: Array<() => void> = [];
        return {
          set: (r: { id: string }, data: Doc) => void ops.push(() => rows().set(r.id, data)),
          delete: (r: { id: string }) => void ops.push(() => rows().delete(r.id)),
          commit: async () => {
            if (store.failAfterCommits !== null && store.commits.length >= store.failAfterCommits) throw new Error("UNAVAILABLE");
            store.commits.push(ops.length);
            for (const op of ops) op();
          },
        };
      },
    },
  };
}
const db = {
  collection: (owner: string) => ({
    doc: (ownerId: string) => ({
      collection: (sub: string) => {
        const path = `${owner}/${ownerId}/${sub}`;
        store.paths.push(path);
        return subcollection(path);
      },
    }),
  }),
};
vi.mock("./firestore", () => ({ getDb: () => db }));

const { writeKnowledgeChunks } = await import("./knowledge");

const ctx = { tenantId: "ten_acme", region: "us", source: "system" } as const;
const NOW = new Date("2026-12-14T10:00:00.000Z");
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
    ...over,
  });
const stored = () => store.docs.get("workspaces/ws1/knowledge_bases") ?? new Map<string, Doc>();

beforeEach(() => {
  store.docs = new Map();
  store.paths = [];
  store.commits = [];
  store.failAfterCommits = null;
});

describe("writeKnowledgeChunks", () => {
  it("stores each chunk as the knowledge worker does, under its owner, with the pinned model and a vector", async () => {
    expect(await write(2)).toBe(2);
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

  it("writes in batches of 100 and pages through a long source to prune it", async () => {
    await write(450);
    expect(store.commits).toEqual([100, 100, 100, 100, 50]);
    store.commits = [];
    await write(1);
    // One batch of the new chunk, then 449 left behind, in batches of 400.
    expect(store.commits).toEqual([1, 400, 49]);
    expect([...stored().keys()]).toEqual(["tkt_1__0"]);
  });

  it("keeps the old text when a write fails part way: nothing is removed", async () => {
    await write(3);
    store.failAfterCommits = store.commits.length;
    await expect(write(1)).rejects.toThrow("UNAVAILABLE");
    expect(stored().size).toBe(3);
  });

  it("refuses a vector of the wrong size before writing anything", async () => {
    await expect(write(1, { chunks: [{ ...chunk(0), embedding: [1, 2, 3] }] })).rejects.toThrow("knowledge_chunk_bad_dim");
    expect(stored().size).toBe(0);
  });
});
