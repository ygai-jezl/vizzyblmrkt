import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { bridge, random, randomBytes, randomUUID, setBridge } from "./bridge";
import { buildWorlds, worldText, type Worlds } from "./build";
import { guardNetwork, makeBridge, WORLD_NOW, worldSettings } from "./harness";

/**
 * The golden test for Vizzy's worlds (agents/evals/vizzy/worlds): it builds every made-up brand's
 * world from the app's own code and fails when one differs from the committed files. So a route
 * change that changes what Vizzy reads shows up in the same pull request, at no cost. The test
 * set's runner (agents/evals) serves these files to Vizzy's tool clients.
 *
 * After a change that moves a world on purpose:
 *
 *   UPDATE_WORLDS=1 npx vitest run scripts/eval/worlds
 *
 * rewrites them; commit the generated files in their own last commit. A changed world needs a
 * `pr` scorecard (agents/evals/README.md).
 *
 * The app's modules reach the fakes through the mocks below: the database, the signed canvas
 * token, the rate limit, the team names lookup, the embedders, brand search's store, knowledge's
 * vector search and node:crypto's random ids. Each mock reads the bridge, which imports nothing.
 */

vi.mock("@/lib/tenant/firestore", async (orig) => {
  const real = await orig<typeof import("@/lib/tenant/firestore")>();
  const { bridge } = await import("./bridge");
  return {
    ...real,
    getDb: (id = "(default)") => {
      const db = bridge().dbs[id];
      if (!db) throw new Error(`the world builder has no database ${id}`);
      return db;
    },
  };
});
vi.mock("@/lib/canvas/auth", async (orig) => {
  const real = await orig<typeof import("@/lib/canvas/auth")>();
  const { bridge } = await import("./bridge");
  return {
    ...real,
    isCanvasAuthConfigured: () => true,
    verifyCanvasContext: (token: string) => {
      const claims = bridge().tokens.get(token);
      return claims ? { ok: true as const, claims } : { ok: false as const, error: "bad_signature" as const };
    },
  };
});
vi.mock("@/lib/tenant/rateLimit", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant/rateLimit")>()), isRateLimited: async () => false }));
// Firebase Auth knows the made-up team only. Vitest can hand one of two imports of a mocked module
// made at the same moment the real module (Work looks names up for several brands at once), so the
// names code gets its lookup here, as the Work page tests do, and never imports Firebase Auth.
vi.mock("@/lib/team/names", async (orig) => {
  const real = await orig<typeof import("@/lib/team/names")>();
  const { bridge } = await import("./bridge");
  const lookup = async (uids: string[]) => uids.flatMap((uid) => {
    const u = bridge().users.get(uid);
    return u ? [{ uid, displayName: u.displayName, email: u.email, tenantId: null }] : [];
  });
  return {
    ...real,
    teamMemberNames: (...[ctx, ids, opts]: Parameters<typeof real.teamMemberNames>) => real.teamMemberNames(ctx, ids, { ...opts, lookup: opts?.lookup ?? lookup }),
    teamMembersNow: (...[ctx, ids, opts]: Parameters<typeof real.teamMembersNow>) => real.teamMembersNow(ctx, ids, { ...opts, lookup: opts?.lookup ?? lookup }),
  };
});
vi.mock("@/lib/agents/embeddings", async (orig) => {
  const real = await orig<typeof import("@/lib/agents/embeddings")>();
  const { fakeVector } = await import("./bridge");
  return {
    ...real,
    isEmbeddingsConfigured: () => true,
    embedQuery: async (text: string) => fakeVector(text),
    embedForSearch: async (items: Array<{ content: string }>) => items.map((i) => fakeVector(i.content)),
  };
});
vi.mock("@/lib/tenant/searchIndex", async (orig) => {
  const real = await orig<typeof import("@/lib/tenant/searchIndex")>();
  const { bridge } = await import("./bridge");
  return { ...real, searchStoreFor: (ctx: { tenantId: string }) => bridge().search.storeFor(ctx) };
});
vi.mock("@/lib/agents/knowledgeRetrieval", async (orig) => {
  const real = await orig<typeof import("@/lib/agents/knowledgeRetrieval")>();
  const { fakeVector, knowledgeChunks } = await import("./bridge");
  type Req = Parameters<typeof real.retrieveSemanticKnowledgeContext>[0];
  type Deps = Parameters<typeof real.retrieveSemanticKnowledgeContext>[1];
  return {
    ...real,
    // The route passes no deps: the builder injects the made-up embedder and vector search.
    retrieveSemanticKnowledgeContext: (req: Req, deps: Deps = {}) =>
      real.retrieveSemanticKnowledgeContext(req, { ...deps, embed: async (t: string) => fakeVector(t), chunks: knowledgeChunks(`${req.ctx.tenantId}/${req.ownerId}`) }),
  };
});
vi.mock("node:crypto", async (orig) => {
  const real = await orig<typeof import("node:crypto")>();
  const b = await import("./bridge");
  const randomUUID = () => b.randomUUID();
  const randomBytes = (n: number) => b.randomBytes(n);
  const randomInt = (min: number, max?: number) => (max === undefined ? Math.floor(b.random() * min) : min + Math.floor(b.random() * (max - min)));
  return { ...real, default: { ...real, randomUUID, randomBytes, randomInt }, randomUUID, randomBytes, randomInt };
});

/** Read before the build clears the settings: the one setting this file reads. */
const UPDATE = process.env.UPDATE_WORLDS === "1";

const WORLDS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "agents", "evals", "vizzy", "worlds");

function committed(): Map<string, string> {
  const out = new Map<string, string>();
  if (!existsSync(WORLDS_DIR)) return out;
  for (const brand of readdirSync(WORLDS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const f of readdirSync(join(WORLDS_DIR, brand.name)).filter((n) => n.endsWith(".json"))) {
      out.set(`${brand.name}/${f}`, readFileSync(join(WORLDS_DIR, brand.name, f), "utf8"));
    }
  }
  return out;
}

describe("Vizzy's worlds", () => {
  let worlds: Worlds;
  const undo: Array<() => void> = [];

  beforeAll(async () => {
    const b = makeBridge();
    setBridge(b);
    undo.push(worldSettings());
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(WORLD_NOW));
    // Every random id the app draws comes from the seeded generator: Math.random, Web Crypto and
    // node:crypto (mocked above), so a world is the same on every run and every machine.
    const spies = [
      vi.spyOn(Math, "random").mockImplementation(random),
      vi.spyOn(globalThis.crypto, "randomUUID").mockImplementation(randomUUID),
      vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(<T extends ArrayBufferView | null>(array: T): T => {
        if (array) new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(randomBytes(array.byteLength));
        return array;
      }),
    ];
    undo.push(() => spies.forEach((spy) => spy.mockRestore()));
    // The routes' own progress lines (usage counted, a person's brief read) say nothing a world
    // keeps; warnings and errors still show.
    const quiet = [vi.spyOn(console, "log").mockImplementation(() => undefined), vi.spyOn(console, "info").mockImplementation(() => undefined)];
    undo.push(() => quiet.forEach((q) => q.mockRestore()));
    undo.push(guardNetwork(b));
    worlds = await buildWorlds({ at: (iso) => vi.setSystemTime(new Date(iso)), reset: () => vi.setSystemTime(new Date(WORLD_NOW)) });
  }, 120_000);

  afterAll(() => {
    for (const u of undo.reverse()) u();
    vi.useRealTimers();
    setBridge(null);
  });

  it("are built with no network call", () => {
    expect(bridge().network).toEqual([]);
    expect(worlds.size).toBeGreaterThan(0);
  });

  it("match the committed files (UPDATE_WORLDS=1 npx vitest run scripts/eval/worlds rewrites them)", () => {
    const built = new Map([...worlds.entries()].map(([path, file]) => [path, worldText(file)]));
    if (UPDATE) {
      rmSync(WORLDS_DIR, { recursive: true, force: true });
      for (const [path, text] of built) {
        mkdirSync(dirname(join(WORLDS_DIR, path)), { recursive: true });
        writeFileSync(join(WORLDS_DIR, path), text);
      }
    }
    const have = committed();
    expect([...have.keys()].sort(), "the world files: UPDATE_WORLDS=1 npx vitest run scripts/eval/worlds").toEqual([...built.keys()].sort());
    for (const [path, text] of built) {
      expect(have.get(path), `${path} differs from what the app's routes now answer: UPDATE_WORLDS=1 npx vitest run scripts/eval/worlds`).toBe(text);
    }
  });
});
