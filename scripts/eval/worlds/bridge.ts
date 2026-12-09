import type { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { MemorySearchIndex } from "@/lib/search/memoryStore";
import type { CanvasContextClaims } from "@/lib/canvas/auth";
import type { KnowledgeCollectionLike, VectorQueryOptionsLike } from "@/lib/tenant/types";

/**
 * What the mocks in worlds.test.ts reach while a world is built: the fake databases, the canvas
 * tokens, brand search's store, the knowledge chunks and the seeded random numbers. This module
 * imports nothing at run time (types only), so a mock factory can import it without pulling in
 * the app, which would import the mocked module back and never finish loading.
 */

/** The databases the app opens, by id: (default) is the control plane and the United States data. */
export type DbMap = Record<string, FakeFirestore>;

export interface Bridge {
  dbs: DbMap;
  /** Canvas tokens the fake auth accepts, each with the claims it stands for. */
  tokens: Map<string, CanvasContextClaims>;
  /** Brand search's in-memory store (the fake database has no pipelines). */
  search: MemorySearchIndex;
  /** Knowledge chunks per `<tenantId>/<launchId>`, nearest first, for the fake vector search. */
  chunks: Map<string, Array<Record<string, unknown>>>;
  /** Every network call tried while building, which fails the build. */
  network: string[];
  /** The made-up team, as Firebase Auth would name them for the team names lookup. */
  users: Map<string, { displayName: string; email: string }>;
}

let current: Bridge | null = null;

export function setBridge(b: Bridge | null): void {
  current = b;
}

export function bridge(): Bridge {
  if (!current) throw new Error("no world is being built: the world builder sets the bridge first");
  return current;
}

// -- seeded random numbers -------------------------------------------------------------------

/** FNV-1a, 32 bits: a seed from a name. */
export function seedOf(name: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i += 1) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32: small, seeded, the same on every machine. */
function generator(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let next = generator(seedOf("worlds"));

/** Start the random numbers again from a name, so one reply's ids never move another's. */
export function reseed(name: string): void {
  next = generator(seedOf(name));
}

export function random(): number {
  return next();
}

export function randomBytes(size: number): Buffer {
  const out = Buffer.alloc(size);
  for (let i = 0; i < size; i += 1) out[i] = Math.floor(next() * 256);
  return out;
}

export function randomUUID(): `${string}-${string}-${string}-${string}-${string}` {
  const b = randomBytes(16);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = b.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` as `${string}-${string}-${string}-${string}-${string}`;
}

// -- the made-up embedder and vector search --------------------------------------------------

/** A made-up embedding: the same text always gives the same unit vector, and no call leaves. */
export function fakeVector(text: string, dims = 8): number[] {
  const v: number[] = [];
  for (let i = 0; i < dims; i += 1) v.push(((seedOf(`${i}:${text}`) % 2001) - 1000) / 1000);
  const n = Math.hypot(...v) || 1;
  return v.map((x) => Math.round((x / n) * 1e6) / 1e6);
}

/**
 * The knowledge chunks of one launch, as the vector store would give them back. The fake
 * database has no findNearest, so they come in the order the seed wrote them, nearest first.
 */
export function knowledgeChunks(key: string): KnowledgeCollectionLike {
  const self: KnowledgeCollectionLike = {
    where: () => self,
    findNearest: (opts: VectorQueryOptionsLike) => ({
      get: async () => {
        const docs = (bridge().chunks.get(key) ?? []).slice(0, opts.limit);
        return {
          empty: docs.length === 0,
          size: docs.length,
          docs: docs.map((d, i) => ({ id: `kc_${i + 1}`, exists: true, data: () => ({ ...d, _distance: 0.1 + i * 0.05 }) })),
        };
      },
    }),
  };
  return self;
}
