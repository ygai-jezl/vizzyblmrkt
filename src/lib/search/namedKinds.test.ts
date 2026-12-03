import { afterEach, describe, expect, it, vi } from "vitest";
import { isFamilyRecord, publisherArticleSource } from "./family";
import { groupOf, KIND_GROUPS, KIND_LABEL } from "./labels";
import { MemorySearchIndex } from "./memoryStore";
import { searchBrand, isBrandHit } from "./query";
import { indexSummary } from "./status";
import { isNamedSearchKind, NAMED_SEARCH_KINDS, readIndexKind, readReaderKind, readSearchKind, SEARCH_KINDS, type SearchChunkDoc } from "./types";

/**
 * Kinds found only when a search names them (NAMED_SEARCH_KINDS): what the press wrote, the
 * publisher articles a brand had read. Never in the default kinds, never counted on the Search card,
 * never found by people's search.
 */

const chunk = (kind: string, ref: string, status?: "kept"): SearchChunkDoc =>
  ({ tenantId: "ten_A", kind, ref, sourceKey: `${kind}:${ref}`, chunk: 0, title: `${kind} ${ref}`, text: "Running after 50 is good for knees", url: "/x", lang: "en", updatedAt: "", embedding: [1, 0], ...(status ? { status } : {}) }) as SearchChunkDoc;

function storeWithBoth() {
  const index = new MemorySearchIndex();
  const store = index.storeFor({ tenantId: "ten_A" });
  const put = (c: SearchChunkDoc) => store.putSource({ sourceKey: c.sourceKey, kind: c.kind, ref: c.ref, hash: "h", chunks: 1, embedded: true, indexedAt: "2026-12-02T00:00:00Z", ...(c.status ? { status: c.status } : {}) }, [c], 0);
  return { store, put };
}

describe("named search kinds", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("are their own list: never one of SEARCH_KINDS, read as themselves, labelled, and in no group", () => {
    expect(NAMED_SEARCH_KINDS).toEqual(["publisher"]);
    for (const k of NAMED_SEARCH_KINDS) {
      expect(SEARCH_KINDS as readonly string[]).not.toContain(k);
      expect(readSearchKind(k)).toBeNull();
      expect(readIndexKind(k)).toBe(k);
      expect(readReaderKind(k)).toBe(k);
      expect(isNamedSearchKind(k)).toBe(true);
      expect(KIND_LABEL[k]).toBe("Publisher article");
      expect(groupOf(k)).toBe("other");
      expect(KIND_GROUPS.flatMap((g) => g.kinds)).not.toContain(k);
    }
    expect(readReaderKind("voice_chat")).toBeNull();
  });

  it("keep a publisher article as its own record, with its question and angle, kept for the readers that name it", () => {
    const src = publisherArticleSource({ id: "pub_aaaaaaaaaaaa", name: "The Health Desk" }, { id: "pa_x", title: "Running after 50", summary: "Knees cope.", question: "Is running bad for my knees?", angle: "Rest days help." })!;
    expect(src).toEqual({
      kind: "publisher",
      ref: "pub_aaaaaaaaaaaa/pa_x",
      title: "The Health Desk: Running after 50",
      body: "Knees cope.\n\nAnswers: Is running bad for my knees?\n\nAngle: Rest days help.",
      url: "/admin/brand-kit/publishers/pub_aaaaaaaaaaaa",
      status: "kept",
    });
    expect(publisherArticleSource({ id: "pub_a", name: "X" }, { id: "pa_y", title: "T", summary: "", question: "", angle: "" })).toBeNull();
    // Kept for every brand with the family index, as competitor articles are; never a bare publisher.
    expect(isFamilyRecord("publisher", "pub_aaaaaaaaaaaa/pa_x")).toBe(true);
    expect(isFamilyRecord("publisher", "pub_aaaaaaaaaaaa")).toBe(false);
  });

  it("come back only from a search that names them: never by default, by words, by meaning or from another kind", async () => {
    const { store, put } = storeWithBoth();
    await put(chunk("competitor", "cmp_a/art_1", "kept"));
    await put(chunk("publisher", "pub_a/pa_1", "kept"));
    expect((await store.words("running", { limit: 10 })).map((c) => c.kind)).toEqual(["competitor"]);
    expect((await store.meaning([1, 0], { limit: 10 })).map((c) => c.kind)).toEqual(["competitor"]);
    expect((await store.nearest(["competitor"], [1, 0], { statuses: ["kept"], limit: 10 })).map((h) => h.kind)).toEqual(["competitor"]);
    expect((await store.nearest(SEARCH_KINDS.slice(), [1, 0], { statuses: ["kept"], limit: 10 })).map((h) => h.kind)).toEqual(["competitor"]);
    expect((await store.nearest(["publisher"], [1, 0], { statuses: ["kept"], limit: 10 })).map((h) => [h.kind, h.ref])).toEqual([["publisher", "pub_a/pa_1"]]);
    // People's search with no kinds named never finds one, and a hit of one is no brand hit.
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_ENABLED", "true");
    const found = await searchBrand({ tenantId: "ten_A", region: "us" }, "running", {}, { store, granted: true, embed: async () => [[1, 0]], rerank: async () => null });
    if (!found.ok) throw new Error(found.error);
    expect(found.result.hits.map((h) => h.kind)).toEqual(["competitor"]);
    expect(isBrandHit({ kind: "publisher" } as never)).toBe(false);
    expect(isBrandHit({ kind: "competitor" } as never)).toBe(true);
  });

  it("are never counted on the Search card", async () => {
    const { store, put } = storeWithBoth();
    await put(chunk("competitor", "cmp_a/art_1", "kept"));
    await put(chunk("publisher", "pub_a/pa_1", "kept"));
    const summary = await indexSummary({ tenantId: "ten_A", region: "us" }, { store, people: true });
    expect(summary.records).toBe(1);
    expect(summary.byKind).toEqual({ competitor: 1 });
  });
});
