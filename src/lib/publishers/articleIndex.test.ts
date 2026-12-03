import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemorySearchIndex } from "@/lib/search/memoryStore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { publisherArticleId } from "@/lib/types/publisher";
import { indexPublisherArticle, removePublisherArticles } from "./articleIndex";
import { claimPublisherArticle, finishPublisherArticle } from "./articleStore";
import { removePublisher } from "./store";

/**
 * Publisher articles in brand search: their own kind, found only when named, written with the
 * switches competitor articles follow and removed with their publisher whatever the switches say.
 */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "system" };
const PUB = { id: "pub_aaaaaaaaaaaa", name: "The Health Desk" };
const T = Date.parse("2026-12-02T12:00:00Z");
const ARTICLE = { id: publisherArticleId(PUB.id, "0123456789abcdef"), title: "Running after 50", summary: "Knees cope with running.", question: "Is running bad for my knees after 50?", angle: "Rest days help." };

let index: MemorySearchIndex;
let embedSearch: ReturnType<typeof vi.fn>;
const deps = () => ({ search: index.storeFor(A), embedSearch: embedSearch as never });

beforeEach(() => {
  index = new MemorySearchIndex();
  embedSearch = vi.fn(async (items: unknown[]) => items.map(() => [1, 0]));
});
afterEach(() => vi.unstubAllEnvs());

describe("publisher articles in brand search", () => {
  it("are written only with the search index and its family on, under the publisher kind, kept", async () => {
    expect(await indexPublisherArticle(A, PUB, ARTICLE, deps())).toBe(false);
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
    // The family on, the index off: the indexer writes nothing.
    expect(await indexPublisherArticle(A, PUB, ARTICLE, deps())).toBe(false);
    expect(await index.storeFor(A).listManifests()).toEqual([]);
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    expect(await indexPublisherArticle(A, PUB, ARTICLE, deps())).toBe(true);
    const manifests = await index.storeFor(A).listManifests();
    expect(manifests.map((m) => [m.kind, m.ref, m.status])).toEqual([["publisher", `${PUB.id}/${ARTICLE.id}`, "kept"]]);
    // Never under competitor, and another brand's index is untouched.
    expect(await index.storeFor({ tenantId: "ten_B" }).listManifests()).toEqual([]);
  });

  it("go with their publisher, entries and records, whatever the switches say", async () => {
    const db = new FakeFirestore();
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
    db.seed("publishers", PUB.id, { tenantId: "ten_A", name: PUB.name, address: "https://www.health-desk.example/", site: "health-desk.example", status: "watching", createdAt: "2026-11-01T00:00:00Z" });
    const post = { publisherId: PUB.id, hash: "0123456789abcdef", day: "2026-12-01", url: "https://www.health-desk.example/running/knees", title: ARTICLE.title };
    await claimPublisherArticle(A, post, "l", { db, clock: () => T });
    await finishPublisherArticle(A, ARTICLE.id, "l", { status: "read", readMonth: "2026-12", summary: ARTICLE.summary }, { db, clock: () => T });
    await claimPublisherArticle(A, { ...post, hash: "fedcba9876543210" }, "m", { db, clock: () => T });
    await indexPublisherArticle(A, PUB, ARTICLE, deps());
    vi.unstubAllEnvs();
    expect(await removePublisher(A, PUB.id, { db, ...deps() } as never)).toEqual({ ok: true, value: null });
    expect(await index.storeFor(A).listManifests()).toEqual([]);
    expect(db.dump("publisher_articles")).toEqual([]);
    expect(await removePublisherArticles(A, PUB.id, { db, ...deps() })).toBe(0);
  });
});
