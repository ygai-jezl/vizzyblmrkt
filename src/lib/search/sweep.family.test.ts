import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// The family-only read with the real readers (ADR-0025): a brand without brand_search, on its
// family turn, reads the brand map, notes and competitors from its own data, and only the family
// reaches the index. Every brand, name and site is made up.
const shared = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => shared.db,
}));
vi.mock("@/lib/tenant/searchIndex", () => ({
  searchStoreFor: () => {
    throw new Error("tests pass their own store");
  },
}));

const { forTenant } = await import("@/lib/tenant");
const { ensureMoved } = await import("@/lib/brandMap/move");
const { addQuestion, createSubject } = await import("@/lib/brandMap/records");
const { monitorCompetitor } = await import("@/lib/competitors/store");
const { indexPublisherArticle } = await import("@/lib/publishers/articleIndex");
const { parsePublisher } = await import("@/lib/types/publisher");
const { readBrandStubs } = await import("./feeders");
const { MemorySearchIndex } = await import("./memoryStore");
const { sweepBrand } = await import("./sweep");

const A = { tenantId: "ten_fernleaf", region: "us" as const, source: "system" as const };
const NOW = Date.parse("2026-11-20T10:00:00.000Z");
const embed = vi.fn(async (items: unknown[]) => items.map(() => [1, 0, 0]));

beforeEach(() => {
  shared.db = new FakeFirestore();
  vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
  vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
  embed.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

/** A plant shop's map: a decided subject with a decided question of the map's own, and a competitor with a summary and one article read. */
async function plantShop() {
  const db = shared.db as FakeFirestore;
  await ensureMoved(A, { db, nowMs: NOW });
  const subject = await createSubject(A, { name: "Repotting figs" }, { db, nowMs: NOW });
  if (!subject.ok) throw new Error("no subject");
  const question = await addQuestion(A, subject.value.id, { text: "When do I repot a fig?" }, { db, nowMs: NOW });
  if (!question.ok) throw new Error("no question");
  const watched = await monitorCompetitor(A, { website: "leafy.example", name: "Leafy" }, { db });
  if (!watched.ok) throw new Error(watched.error);
  const competitorId = watched.value.competitor.id;
  // Only the summary matters to search; the rest of the analysis is left out.
  await forTenant(A, db).competitors.update(competitorId, { analysis: { summary: "A plant shop that writes care guides." } } as never);
  await forTenant(A, db).competitorArticles.create("art_repot", {
    competitorId,
    url: "https://leafy.example/blog/repot",
    title: "How to repot a fig",
    publishedAt: "2026-11-02",
    queuedAt: "2026-11-17T00:00:00.000Z",
    status: "read",
    summary: "When and how to move a fig to a bigger pot.",
    question: "When should I repot a fig?",
    angle: "Spring is best",
    subjectIds: [],
  } as never);
  return { subjectId: subject.value.id, questionId: question.value.id, competitorId };
}

describe("a brand without brand search, on its family turn", () => {
  it("reads only the family: never the map's own questions or a competitor's summary", async () => {
    const { subjectId, questionId, competitorId } = await plantShop();
    const { stubs, complete } = await readBrandStubs(A, { familyOnly: true, familyNow: true });
    expect(stubs.map((st) => `${st.kind}:${st.ref}`).sort()).toEqual([`competitor:${competitorId}/art_repot`, `subject:${subjectId}`]);
    expect(stubs.map((st) => st.ref)).not.toContain(questionId);
    expect(stubs.map((st) => st.ref)).not.toContain(competitorId);
    for (const k of ["subject", "question", "situation", "note", "competitor"] as const) expect(complete.has(k)).toBe(true);
  });

  it("takes out the map's own question and the competitor's summary left from when it had brand search, and fails nothing", async () => {
    const { subjectId, questionId, competitorId } = await plantShop();
    const store = new MemorySearchIndex().storeFor(A);
    const stale = (kind: "question" | "competitor", ref: string) =>
      store.putSource({ sourceKey: `${kind}:${ref}`, kind, ref, hash: "h", chunks: 0, embedded: true, indexedAt: "2026-11-01T00:00:00.000Z" }, [], 0);
    await stale("question", questionId);
    await stale("competitor", competitorId);

    const c = await sweepBrand(A, { familyOnly: true, familyNow: true }, { store, embed });
    expect(c).toMatchObject({ failed: 0, removed: 2, indexed: 2, unread: [] });
    expect(await store.getManifest(`question:${questionId}`)).toBeNull();
    expect(await store.getManifest(`competitor:${competitorId}`)).toBeNull();
    expect((await store.listManifests()).map((m) => `${m.sourceKey}:${m.status}`).sort()).toEqual([`competitor:${competitorId}/art_repot:kept`, `subject:${subjectId}:decided`]);
  });

  it("keeps an article's entry while it is read again, and after a read again that saved nothing new (4 Dec addendum)", async () => {
    const { competitorId } = await plantShop();
    const db = shared.db as FakeFirestore;
    const articles = forTenant(A, db).competitorArticles;
    await articles.update("art_repot", { readAt: "2026-11-17T01:00:00.000Z" } as never);
    const store = new MemorySearchIndex().storeFor(A);
    await sweepBrand(A, { familyOnly: true, familyNow: true }, { store, embed });
    const key = `competitor:${competitorId}/art_repot`;
    expect(await store.getManifest(key)).not.toBeNull();
    // Taken to read again by a newer reader (claimArticle with refresh): `reading`, its earlier read kept.
    await articles.update("art_repot", { status: "reading", leaseId: "lease_1", leaseUntil: "2026-11-20T10:01:30.000Z" } as never);
    const during = await sweepBrand(A, { familyOnly: true, familyNow: true }, { store, embed });
    expect(during).toMatchObject({ removed: 0, failed: 0 });
    expect(await store.getManifest(key)).not.toBeNull();
    // The read again saved nothing new: back to read, and still found, with nothing embedded again.
    await articles.update("art_repot", { status: "read", leaseId: null, leaseUntil: null } as never);
    embed.mockClear();
    expect(await sweepBrand(A, { familyOnly: true, familyNow: true }, { store, embed })).toMatchObject({ changed: 0, removed: 0 });
    expect(embed).not.toHaveBeenCalled();
    // A first read in progress (no earlier read) is not in brand search.
    await articles.create("art_new", { competitorId, url: "https://leafy.example/blog/new", title: "New post", publishedAt: "2026-11-19", queuedAt: "2026-11-19T00:00:00.000Z", status: "reading", readAt: null, summary: "", question: "", angle: "", subjectIds: [] } as never);
    await sweepBrand(A, { familyOnly: true, familyNow: true }, { store, embed });
    expect(await store.getManifest(`competitor:${competitorId}/art_new`)).toBeNull();
  });

  it("reads publisher articles on its family turn: a missed write is put right, as write-through writes it, and a gone publisher's entries go (4 Dec addendum)", async () => {
    const db = shared.db as FakeFirestore;
    const PUB = { id: "pub_aaaaaaaaaaaa", name: "The Garden Desk" };
    const article = { id: "pa_pub_aaaaaaaaaaaa_0123456789abcdef", title: "Repot in spring", summary: "Spring is the time to repot.", question: "When should I repot a fig?", angle: "Roots first" };
    const ref = `${PUB.id}/${article.id}`;
    db.seed("publishers", PUB.id, { tenantId: A.tenantId, name: PUB.name });
    db.seed("publisher_articles", article.id, { tenantId: A.tenantId, publisherId: PUB.id, status: "read", ...article });
    // A first read in progress: nothing to keep yet.
    db.seed("publisher_articles", "pa_pub_aaaaaaaaaaaa_fedcba9876543210", { tenantId: A.tenantId, publisherId: PUB.id, status: "reading", title: "Next one", summary: "" });

    const { stubs, complete } = await readBrandStubs(A, { familyOnly: true, familyNow: true });
    expect(stubs.filter((st) => st.kind === "publisher").map((st) => st.ref)).toEqual([ref]);
    expect(complete.has("publisher")).toBe(true);
    // Off its turn, neither read nor removed.
    expect((await readBrandStubs(A, { familyNow: false })).complete.has("publisher")).toBe(false);

    // The write after the read was missed: the turn writes what write-through would have, version too.
    const store = new MemorySearchIndex().storeFor(A);
    expect(await sweepBrand(A, { familyOnly: true, familyNow: true }, { store, embed })).toMatchObject({ failed: 0, unread: [] });
    const swept = await store.getManifest(`publisher:${ref}`);
    expect(swept).toMatchObject({ kind: "publisher", status: "kept" });
    const through = new MemorySearchIndex().storeFor(A);
    await indexPublisherArticle(A, PUB, article, { search: through, embedSearch: embed });
    expect((await through.getManifest(`publisher:${ref}`))?.version).toBe(swept?.version);
    expect(await sweepBrand(A, { familyOnly: true, familyNow: true }, { store: through, embed })).toMatchObject({ changed: 0 });

    // Its publisher gone, its records left for the daily clean up: its entry goes on the next turn.
    await forTenant(A, db).publishers.delete(PUB.id);
    expect(await sweepBrand(A, { familyOnly: true, familyNow: true }, { store, embed })).toMatchObject({ removed: 1 });
    expect(await store.getManifest(`publisher:${ref}`)).toBeNull();

    // Without the family switch they are never read, as write-through never writes them.
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "false");
    expect((await readBrandStubs(A, {})).complete.has("publisher")).toBe(false);
  });

  it("names a publisher's articles as write-through does when the publisher has no name, so nothing is embedded again (review)", async () => {
    const db = shared.db as FakeFirestore;
    const article = { id: "pa_pub_bbbbbbbbbbbb_0123456789abcdef", title: "Repot in spring", summary: "Spring is the time to repot.", question: "", angle: "" };
    const stored = { id: "pub_bbbbbbbbbbbb", tenantId: A.tenantId, name: "", site: "garden-desk.example" };
    db.seed("publishers", stored.id, stored);
    db.seed("publisher_articles", article.id, { tenantId: A.tenantId, publisherId: stored.id, status: "read", ...article });
    // Write-through gets the publisher as the read lane parses it: no name, so its site.
    const parsed = parsePublisher(stored)!;
    expect(parsed.name).toBe("garden-desk.example");
    const store = new MemorySearchIndex().storeFor(A);
    await indexPublisherArticle(A, parsed, article, { search: store, embedSearch: embed });
    embed.mockClear();
    expect(await sweepBrand(A, { familyOnly: true, familyNow: true }, { store, embed })).toMatchObject({ changed: 0 });
    expect(embed).not.toHaveBeenCalled();
  });
});

