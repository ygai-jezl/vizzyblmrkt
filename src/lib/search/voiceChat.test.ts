import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { voiceChatSource, voiceChatStubs } from "./feeders";
import { removeFromIndex } from "./indexer";
import { MemorySearchIndex } from "./memoryStore";
import { findsPeopleKinds, isBrandHit, searchBrand, type SearchViewer } from "./query";
import { indexSummary } from "./status";
import { sweepBrand } from "./sweep";
import { isPeopleSearchKind, PEOPLE_SEARCH_KINDS, SEARCH_KINDS, type SearchChunkDoc } from "./types";
import { indexVoiceChat, removeLaunchVoiceChats } from "@/lib/voiceInsights/searchKind";

vi.mock("@/lib/tenant/searchIndex", () => ({
  searchStoreFor: () => {
    throw new Error("tests pass their own store");
  },
}));

/**
 * Voice chats in brand search (SEARCH_KIND_VOICE_CHAT_ENABLED, ADR-0032): a people kind, kept out of
 * SEARCH_KINDS, found by a human admin only, never sent to rerank, and taken out on an erase. Made-up
 * people only.
 */

const ctx: TenantContext = { tenantId: "ten_fernhill", region: "us", source: "system" };
const unit = (v: number[]) => {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};
const chunk = (ref: string, kind: SearchChunkDoc["kind"], title: string, text: string, v: number[]): SearchChunkDoc => ({
  tenantId: ctx.tenantId,
  kind,
  ref,
  sourceKey: `${kind}:${ref}`,
  chunk: 0,
  title,
  text,
  url: `/admin/${ref}`,
  lang: "en",
  updatedAt: "2026-11-28T00:00:00Z",
  embedding: unit(v),
  embeddingModel: "gemini-embedding-001@768",
});

async function seeded() {
  const index = new MemorySearchIndex();
  const store = index.storeFor(ctx);
  const put = (d: SearchChunkDoc) => store.putSource({ sourceKey: d.sourceKey, kind: d.kind, ref: d.ref, hash: "h", chunks: 1, embedded: true, indexedAt: "2026-11-28T00:00:00Z" }, [d], 0);
  await put(chunk("a1", "article", "Balcony herbs", "Grow herbs on a small balcony in pots.", [1, 0, 0]));
  await put(chunk("su1", "voice_chat", "Voice chat on the Spring sale sign-up page", "Grows herbs on a balcony and buys plants at a Saturday market.", [0.95, 0.1, 0]));
  return store;
}

const embed = vi.fn(async () => [unit([1, 0.05, 0])]);
const admin: SearchViewer = { role: "admin", uid: "u_admin" };
const member: SearchViewer = { role: "member", uid: "u_member" };
const vizzy: SearchViewer = { agent: "vizzy", forRole: "admin" };
const kinds = async (viewer: SearchViewer | undefined, opts: { kinds?: Array<"voice_chat" | "article"> } = {}, rerank = vi.fn(async () => null)) => {
  const out = await searchBrand(ctx, "balcony herbs", { ...opts, ...(viewer ? { viewer } : {}) }, { store: await seeded(), embed, rerank, granted: true });
  if (!out.ok) throw new Error(out.error);
  return out.result.hits.map((h) => h.kind);
};

beforeEach(() => {
  for (const k of ["SEARCH_INDEX_ENABLED", "SEARCH_ENABLED", "VOICE_INSIGHTS_ENABLED", "SEARCH_KIND_VOICE_CHAT_ENABLED"]) vi.stubEnv(k, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the voice chat kind", () => {
  it("is a people kind, kept out of SEARCH_KINDS", () => {
    expect(PEOPLE_SEARCH_KINDS).toEqual(["voice_chat"]);
    expect(SEARCH_KINDS as readonly string[]).not.toContain("voice_chat");
    expect(isPeopleSearchKind("voice_chat")).toBe(true);
    expect(isPeopleSearchKind("article")).toBe(false);
  });

  it("is never in Vizzy's own list of kinds", () => {
    const client = readFileSync(join(process.cwd(), "agents", "root_agent", "tools", "search_client.py"), "utf8");
    const block = client.match(/^KINDS = \(([\s\S]*?)^\)/m)?.[1] ?? "";
    for (const k of PEOPLE_SEARCH_KINDS) expect(block).not.toContain(`"${k}"`);
  });
});

describe("who finds voice chats", () => {
  it("a person in the app whose role is admin, while the switches are on", async () => {
    expect(await kinds(admin)).toEqual(["article", "voice_chat"]);
    expect(await kinds(admin, { kinds: ["voice_chat"] })).toEqual(["voice_chat"]);
    expect(findsPeopleKinds(admin)).toBe(true);
  });

  it("never a member, Vizzy or a search with no viewer, even asking for the kind by name", async () => {
    for (const viewer of [member, vizzy, undefined]) {
      expect(await kinds(viewer)).toEqual(["article"]);
      expect(await kinds(viewer, { kinds: ["voice_chat"] })).toEqual([]);
      expect(findsPeopleKinds(viewer)).toBe(false);
    }
  });

  it("nobody while any of its switches is off", async () => {
    for (const k of ["VOICE_INSIGHTS_ENABLED", "SEARCH_KIND_VOICE_CHAT_ENABLED"]) {
      vi.stubEnv(k, "false");
      expect(await kinds(admin)).toEqual(["article"]);
      vi.stubEnv(k, "true");
    }
  });

  it("never the brand context, Next up or the autopilot: they search with no viewer and keep brand hits only", () => {
    for (const file of ["lib/brandContext/pack.ts", "lib/nextUp/pick.ts", "lib/autopilot/find.ts"]) {
      const code = readFileSync(join(process.cwd(), "src", file), "utf8");
      expect(code, file).toContain("isBrandHit");
      // Each calls searchBrand with options that name no viewer.
      for (const m of code.matchAll(/searchBrand\(c, \w, o\)/g)) expect(m[0], file).not.toContain("viewer");
      expect(code, file).not.toMatch(/viewer\s*:/);
    }
    expect(isBrandHit({ kind: "voice_chat" } as never)).toBe(false);
    expect(isBrandHit({ kind: "article" } as never)).toBe(true);
  });
});

describe("rerank", () => {
  it("never gets a voice chat: the rest is reranked around it, and it keeps its place", async () => {
    const rerank = vi.fn(async (_q: string, records: Array<{ id: string }>) => records.map((r) => r.id).reverse());
    const out = await searchBrand(ctx, "balcony herbs", { viewer: admin }, { store: await seeded(), embed, rerank, granted: true });
    if (!out.ok) throw new Error(out.error);
    const sent = (rerank.mock.calls[0]?.[1] ?? []) as Array<{ id: string; content: string }>;
    expect(sent.map((r) => r.id)).toEqual(["article:a1"]);
    expect(JSON.stringify(sent)).not.toContain("Saturday market");
    expect(out.result.hits.map((h) => h.sourceKey)).toEqual(["article:a1", "voice_chat:su1"]);
  });
});

describe("the Search card's counts", () => {
  it("count voice chats only for a viewer who may find them", async () => {
    const store = await seeded();
    expect((await indexSummary(ctx, { store })).byKind).toEqual({ article: 1 });
    expect((await indexSummary(ctx, { store, people: true })).byKind).toEqual({ article: 1, voice_chat: 1 });
  });
});

describe("feeding and removing", () => {
  const signup = {
    id: "su1",
    email: "alex@example.com",
    aiConversation: {
      completed: true,
      transcript: [{ role: "user" as const, text: "I grow herbs on my balcony and nobody else should read this sentence." }],
      capturedAt: "2026-11-28T09:00:00.000Z",
      bonusApplied: false,
      notice: "v1",
      insight: { summary: "Grows herbs on a balcony.", topics: ["What they grow"], model: "m", promptVersion: 1, at: "2026-11-28T09:05:00.000Z", state: "done" as const, tries: 1 },
    },
  };

  it("indexes the summary and topics, never what was said or who said it", () => {
    const src = voiceChatSource(ctx.tenantId, signup, "Spring sale");
    expect(src).toMatchObject({ kind: "voice_chat", ref: "su1", title: "Voice chat on the Spring sale sign-up page", body: "Grows herbs on a balcony.\n\nTopics: What they grow" });
    expect(src?.url).toMatch(/^\/admin\/crm\/people\/ct_/);
    expect(JSON.stringify(src)).not.toMatch(/nobody else|alex|example\.com/);
    // No notice, or no summary done: nothing to index.
    expect(voiceChatSource(ctx.tenantId, { ...signup, aiConversation: { ...signup.aiConversation, notice: undefined } }, "Spring sale")).toBeNull();
    expect(voiceChatSource(ctx.tenantId, { ...signup, aiConversation: { ...signup.aiConversation, insight: { ...signup.aiConversation.insight, state: "failed" as const } } }, null)).toBeNull();
  });

  it("lists the brand's summed up chats while on and granted, and none otherwise", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", ctx.tenantId, { tenantName: "Fernhill", region: "us" });
    db.seed("campaigns", "spring", { tenantId: ctx.tenantId, waitlistName: "Spring sale" });
    db.seed("signups", "su1", { tenantId: ctx.tenantId, campaignId: "spring", ...signup });
    db.seed("signups", "su2", { tenantId: ctx.tenantId, campaignId: "spring", email: "sam@example.com", aiConversation: { ...signup.aiConversation, insight: { ...signup.aiConversation.insight, state: "pending" } } });
    db.seed("signups", "other", { tenantId: "ten_other", campaignId: "spring", ...signup });
    const stubs = await voiceChatStubs(ctx, { db: db as never });
    expect(stubs.map((s) => `${s.kind}:${s.ref}`)).toEqual(["voice_chat:su1"]);
    expect((await stubs[0]!.load())?.title).toBe("Voice chat on the Spring sale sign-up page");
    vi.stubEnv("SEARCH_KIND_VOICE_CHAT_ENABLED", "false");
    expect(await voiceChatStubs(ctx, { db: db as never })).toEqual([]);
    vi.stubEnv("SEARCH_KIND_VOICE_CHAT_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "voice_insights");
    const load = async () => ({ id: ctx.tenantId, region: "us" }) as never;
    expect(await voiceChatStubs(ctx, { db: db as never, load })).toEqual([]);
    expect(await voiceChatStubs(ctx, { db: db as never, load: async () => ({ id: ctx.tenantId, region: "us", grantedFeatures: ["voice_insights"] }) as never })).toHaveLength(1);
  });

  it("a summary is written through as soon as it is done, while the kind is on", async () => {
    const index = new MemorySearchIndex();
    const store = index.storeFor(ctx);
    const db = new FakeFirestore();
    db.seed("signups", "su1", { tenantId: ctx.tenantId, campaignId: "spring", ...signup });
    const vectors = vi.fn(async (inputs: unknown[]) => inputs.map(() => unit([1, 0, 0])));
    vi.stubEnv("SEARCH_KIND_VOICE_CHAT_ENABLED", "false");
    await indexVoiceChat(ctx, signup, "Spring sale", { store, embed: vectors as never, db: db as never });
    expect(await store.listManifests()).toEqual([]);
    vi.stubEnv("SEARCH_KIND_VOICE_CHAT_ENABLED", "true");
    await indexVoiceChat(ctx, signup, "Spring sale", { store, embed: vectors as never, db: db as never });
    expect((await store.listManifests()).map((m) => m.sourceKey)).toEqual(["voice_chat:su1"]);
  });

  it("a summary written through as its person is erased comes straight back out", async () => {
    const index = new MemorySearchIndex();
    const store = index.storeFor(ctx);
    // The erase deleted the sign-up while the summary was being written.
    const db = new FakeFirestore();
    const vectors = vi.fn(async (inputs: unknown[]) => inputs.map(() => unit([1, 0, 0])));
    await indexVoiceChat(ctx, signup, "Spring sale", { store, embed: vectors as never, db: db as never });
    expect(vectors).toHaveBeenCalled();
    expect(await store.listManifests()).toEqual([]);
  });

  it("each stub reads its sign-up again when it loads, so an erased one loads as nothing", async () => {
    const db = new FakeFirestore();
    db.seed("tenants", ctx.tenantId, { tenantName: "Fernhill", region: "us" });
    db.seed("campaigns", "spring", { tenantId: ctx.tenantId, waitlistName: "Spring sale" });
    db.seed("signups", "su1", { tenantId: ctx.tenantId, campaignId: "spring", ...signup });
    const [stub] = await voiceChatStubs(ctx, { db: db as never });
    const { forTenant } = await import("@/lib/tenant");
    await forTenant(ctx, db as never).signups.delete("su1");
    expect(await stub!.load()).toBeNull();
  });

  it("the scheduled check takes a chat back out when its person was erased while it was embedded", async () => {
    const index = new MemorySearchIndex();
    const store = index.storeFor(ctx);
    const source = voiceChatSource(ctx.tenantId, signup, "Spring sale")!;
    let loads = 0;
    const stub = { kind: "voice_chat" as const, ref: "su1", version: "v1", load: async () => (++loads === 1 ? source : null) };
    const read = vi.fn(async () => ({ stubs: [stub], complete: new Set(["voice_chat" as const]) }));
    const counts = await sweepBrand(ctx, {}, { store, read, embed: (async (inputs: unknown[]) => inputs.map(() => unit([1, 0, 0]))) as never });
    expect(loads).toBe(2);
    expect(counts).toMatchObject({ removed: 1, indexed: 0 });
    expect(await store.listManifests()).toEqual([]);
  });

  it("the scheduled check removes what was indexed once the kind is off", async () => {
    const store = await seeded();
    vi.stubEnv("SEARCH_KIND_VOICE_CHAT_ENABLED", "false");
    const read = vi.fn(async () => ({ stubs: [], complete: new Set(["voice_chat" as const]) }));
    const counts = await sweepBrand(ctx, {}, { store, read });
    expect(counts.removed).toBe(1);
    expect((await store.listManifests()).map((m) => m.sourceKey)).toEqual(["article:a1"]);
  });

  it("an erase takes a chat out, whatever SEARCH_INDEX_ENABLED says", async () => {
    const store = await seeded();
    vi.stubEnv("SEARCH_INDEX_ENABLED", "false");
    expect(await removeFromIndex(ctx, "voice_chat", "su1", { force: true, store })).toBe("removed");
    expect((await store.listManifests()).map((m) => m.sourceKey)).toEqual(["article:a1"]);
  });

  it("deleting a launch takes its chats out first, and only its own", async () => {
    const store = await seeded();
    const db = new FakeFirestore();
    db.seed("signups", "su1", { tenantId: ctx.tenantId, campaignId: "spring", ...signup });
    db.seed("signups", "su9", { tenantId: ctx.tenantId, campaignId: "autumn", ...signup, id: "su9" });
    await store.putSource({ sourceKey: "voice_chat:su9", kind: "voice_chat", ref: "su9", hash: "h", chunks: 1, embedded: true, indexedAt: "" }, [chunk("su9", "voice_chat", "Voice chat", "Autumn.", [0, 1, 0])], 0);
    expect(await removeLaunchVoiceChats(ctx, "spring", { db: db as never, store })).toBe(1);
    expect((await store.listManifests()).map((m) => m.sourceKey).sort()).toEqual(["article:a1", "voice_chat:su9"]);
  });

  it("deleting a launch stops when a chat can't be taken out, so its sign-ups still name it", async () => {
    const store = await seeded();
    const db = new FakeFirestore();
    db.seed("signups", "su1", { tenantId: ctx.tenantId, campaignId: "spring", ...signup });
    const failing = { ...store, removeSource: async () => Promise.reject(new Error("search database unavailable")) };
    await expect(removeLaunchVoiceChats(ctx, "spring", { db: db as never, store: failing as never })).rejects.toThrow("voice_chat_search_remove_failed");
    expect(db.raw("signups", "su1")).toBeDefined();
  });
});
