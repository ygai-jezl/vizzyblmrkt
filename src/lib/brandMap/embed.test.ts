import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Writers that pass no store reach brand search through this in-memory index (ADR-0025).
vi.mock("@/lib/tenant/searchIndex", async (original) => (await import("@/lib/search/testing/memorySearch")).withMemorySearch(await original<object>()));
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { brandMapRecords } from "@/lib/tenant/brandMapRecords";
import { MemorySearchIndex } from "@/lib/search/memoryStore";
import { brandMapStubs } from "@/lib/search/feeders";
import { indexSource } from "@/lib/search/indexer";
import { embedSituations, embedSubjects, LOOKS_LIKE, looksLikeByWords, nearestSituations, nearestSubjects, nearestSubjectsMany } from "./embed";
import { ensureMoved } from "./move";
import { addQuestion, createSubject } from "./records";
import { createSituation } from "./situations";
import { fileSuggestions } from "./filing";
import { proposedQuestion } from "./proposals";
import { withdrawProposedBy } from "@/lib/connectors/signals/reconcile";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "admin" };
const NOW = Date.parse("2026-10-15T10:00:00.000Z");

beforeEach(() => {
  vi.stubEnv("BRAND_MAP_ENABLED", "true");
  vi.stubEnv("BRAND_MAP_SCALE_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the map's duplicate checks without brand search (decision 43)", () => {
  // SEARCH_FAMILY_INDEX_ENABLED off, as on any copy without the search add-on.
  const neverEmbeds = () => vi.fn(async (items: Array<{ content: string }>) => items.map(() => [1, 0, 0]));

  it("embeds nothing, and marks a proposal whose name is close in wording to a subject on the map", async () => {
    const db = new FakeFirestore();
    await ensureMoved(ctx, { db, nowMs: NOW });
    const made = await createSubject(ctx, { name: "Share of voice" }, { db, nowMs: NOW });
    const onMap = made.ok ? made.value.id : "";
    await fileSuggestions(ctx, { from: "research", items: [{ change: { type: "add_subject", name: "Voice share" } }, { change: { type: "add_subject", name: "Pricing for agencies" } }] }, { db, nowMs: NOW });
    const proposals = await brandMapRecords(ctx, db).find("sub", { where: [["status", "==", "proposed"]] });
    const byName = (name: string) => proposals.find((p) => p.name === name)!;
    expect(byName("Voice share")).toMatchObject({ status: "proposed", looksLike: onMap });
    expect(byName("Pricing for agencies")).toMatchObject({ looksLike: null });

    const embedSearch = neverEmbeds();
    const search = new MemorySearchIndex().storeFor(ctx);
    expect(await embedSubjects(ctx, proposals.map((p) => p.id), { db, search, embedSearch })).toBe(0);
    expect(embedSearch).not.toHaveBeenCalled();
    expect(await search.listManifests()).toEqual([]);
  });

  it("picks the closest name, never a proposal, and never the subject itself", () => {
    const names = [
      { id: "sub_b", name: "Repotting figs in spring", status: "decided" },
      { id: "sub_a", name: "Repotting figs", status: "decided" },
      { id: "sub_p", name: "Repotting fig trees", status: "proposed" },
    ];
    expect(looksLikeByWords({ id: "sub_new", name: "Repotting figs indoors" }, names)).toBe("sub_a");
    expect(looksLikeByWords({ id: "sub_a", name: "Repotting figs" }, names)).toBe("sub_b");
    // One meaning word is too few to call two names the same.
    expect(looksLikeByWords({ id: "sub_new", name: "Figs" }, [{ id: "sub_f", name: "Figs", status: "decided" }])).toBeNull();
  });

  it("finds the nearest subjects by shared words, and says so", async () => {
    const db = new FakeFirestore();
    await ensureMoved(ctx, { db, nowMs: NOW });
    for (const name of ["AI Overviews and click-through", "Citation gaps", "GEO audits"]) await createSubject(ctx, { name }, { db, nowMs: NOW });
    const embedSearch = neverEmbeds();
    const byWords = await nearestSubjects(ctx, "How do AI Overviews change click-through?", { limit: 2 }, { db, embedSearch });
    const names = await brandMapRecords(ctx, db).getMany("sub", byWords.map((n) => n.ref));
    expect(names.map((s) => s.name)).toEqual(["AI Overviews and click-through"]);
    // A match by words says so, for readers that cut words apart (detect.ts).
    expect(byWords.map((n) => n.byWords)).toEqual([true]);
    expect(embedSearch).not.toHaveBeenCalled();
  });

  it("for placing, lets the rest of a small map follow the ones sharing a word", async () => {
    const db = new FakeFirestore();
    await ensureMoved(ctx, { db, nowMs: NOW });
    for (const name of ["AI Overviews and click-through", "Citation gaps", "GEO audits"]) await createSubject(ctx, { name }, { db, nowMs: NOW });
    const name = async (ids: string[]) => (await brandMapRecords(ctx, db).getMany("sub", ids)).map((s) => s.name);
    const placing = await nearestSubjects(ctx, "Our board asked how often AI Overviews name us", { limit: 25, fill: true }, { db });
    expect(await name(placing.map((n) => n.ref))).toEqual(expect.arrayContaining(["AI Overviews and click-through", "Citation gaps", "GEO audits"]));
    expect(await name([placing[0]!.ref])).toEqual(["AI Overviews and click-through"]);
    // Without it, only what shares a word.
    expect(await nearestSubjects(ctx, "Our board asked how often AI Overviews name us", { limit: 25 }, { db })).toHaveLength(1);
    const many = await nearestSubjectsMany(ctx, ["What should our board see?"], { limit: 25, fill: true }, { db });
    expect(many[0]).toHaveLength(3);
  });

  it("finds no buying situation, and writes none", async () => {
    const db = new FakeFirestore();
    await ensureMoved(ctx, { db, nowMs: NOW });
    const embedSearch = neverEmbeds();
    const search = new MemorySearchIndex().storeFor(ctx);
    const sit = await createSituation(ctx, { text: "My fig has outgrown its pot" }, { db, nowMs: NOW, embed: { search, embedSearch } });
    expect(sit.ok).toBe(true);
    expect(await nearestSituations(ctx, "Which pot for a fig?", { limit: 3 }, { db, search, embedSearch })).toEqual([]);
    expect(embedSearch).not.toHaveBeenCalled();
    expect(await search.listManifests()).toEqual([]);
  });
});

describe("the map's meaning in brand search (ADR-0025)", () => {
  beforeEach(() => {
    vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
  });

  const unit = (v: number[]) => {
    const n = Math.hypot(...v);
    return v.map((x) => x / n);
  };
  /** gemini-embedding-001 as a test sees it: figs point one way, citations another. */
  const fresh = () =>
    vi.fn(async (items: Array<{ content: string; title?: string }>, _region: string, _task: string) =>
      items.map((i) => (/fig/i.test(i.content) ? unit([1, 0.05, 0]) : /citation/i.test(i.content) ? unit([0, 1, 0]) : unit([0, 0, 1]))),
    );

  async function mapWithFigs() {
    const db = new FakeFirestore();
    await ensureMoved(ctx, { db, nowMs: NOW });
    const made = await createSubject(ctx, { name: "Repotting figs" }, { db, nowMs: NOW });
    const id = made.ok ? made.value.id : "";
    await addQuestion(ctx, id, { text: "When do I repot a fig?" }, { db, nowMs: NOW });
    return { db, id };
  }

  it("writes the text the sweep makes, with the status", async () => {
    const { db, id } = await mapWithFigs();
    const search = new MemorySearchIndex().storeFor(ctx);
    const embedSearch = fresh();
    expect(await embedSubjects(ctx, [id], { db, search, embedSearch })).toBe(1);
    expect(await search.getManifest(`subject:${id}`)).toMatchObject({ status: "decided", chunks: 1 });
    // The same text from the sweep's read of the map and from write-through, so nothing is embedded twice.
    const [swept] = await brandMapStubs(brandMapRecords(ctx, db), [], { family: true });
    expect(swept?.ref).toBe(id);
    const fromSweep = await swept!.load();
    await indexSource(ctx, fromSweep!, { store: search, embed: embedSearch, granted: true });
    expect(embedSearch).toHaveBeenCalledTimes(1);
    expect(embedSearch.mock.calls[0]![0]).toEqual([{ content: "Repotting figs\n\nWhen do I repot a fig?", title: "Repotting figs" }]);
    expect(embedSearch.mock.calls[0]![2]).toBe("RETRIEVAL_DOCUMENT");
  });

  it("checks 'looks like' by meaning, not by words", async () => {
    const { db, id } = await mapWithFigs();
    const search = new MemorySearchIndex().storeFor(ctx);
    const embedSearch = fresh();
    await embedSubjects(ctx, [id], { db, search, embedSearch });
    // No word in common with "Repotting figs", but the same meaning.
    await fileSuggestions(ctx, { from: "research", items: [{ change: { type: "add_subject", name: "Moving a fig to a bigger pot" } }] }, { db, nowMs: NOW });
    const [proposal] = await brandMapRecords(ctx, db).find("sub", { where: [["status", "==", "proposed"]] });
    await embedSubjects(ctx, [proposal!.id], { db, search, embedSearch });
    expect(await brandMapRecords(ctx, db).get("sub", proposal!.id)).toMatchObject({ status: "proposed", looksLike: id });
    expect(await search.getManifest(`subject:${proposal!.id}`)).toMatchObject({ status: "proposed" });
  });

  it("marks 'looks like' at LOOKS_LIKE", async () => {
    const { db, id } = await mapWithFigs();
    const search = new MemorySearchIndex().storeFor(ctx);
    // The subject points one way; the proposal sits just under, then just over, the cut-off from it.
    const at = (score: number) => vi.fn(async (items: Array<{ content: string }>) => items.map((i) => (/^Fig repotting/.test(i.content) ? [score, Math.sqrt(1 - score * score), 0] : [1, 0, 0])));
    await embedSubjects(ctx, [id], { db, search, embedSearch: at(0) });
    await fileSuggestions(ctx, { from: "research", items: [{ change: { type: "add_subject", name: "Fig repotting" } }] }, { db, nowMs: NOW });
    const [proposal] = await brandMapRecords(ctx, db).find("sub", { where: [["status", "==", "proposed"]] });
    const looksLike = async () => (await brandMapRecords(ctx, db).get("sub", proposal!.id))?.looksLike ?? null;

    await embedSubjects(ctx, [proposal!.id], { db, search, embedSearch: at(LOOKS_LIKE - 0.02) });
    expect(await looksLike()).toBeNull();
    // A new text (one more question), so it is embedded again.
    await addQuestion(ctx, proposal!.id, { text: "How deep should the pot be?" }, { db, nowMs: NOW });
    await embedSubjects(ctx, [proposal!.id], { db, search, embedSearch: at(LOOKS_LIKE + 0.02) });
    expect(await looksLike()).toBe(id);
  });

  it("reads nearest subjects and situations with each reader's task type", async () => {
    const { db, id } = await mapWithFigs();
    const search = new MemorySearchIndex().storeFor(ctx);
    const embedSearch = fresh();
    await embedSubjects(ctx, [id], { db, search, embedSearch });
    const sit = await createSituation(ctx, { text: "My fig has outgrown its pot" }, { db, nowMs: NOW, embed: { search, embedSearch } });
    const deps = { db, search, embedSearch };
    embedSearch.mockClear();

    expect((await nearestSubjects(ctx, "Why won't my fig grow?", { limit: 3 }, deps)).map((n) => n.ref)).toEqual([id]);
    expect(embedSearch.mock.calls[0]?.[0]).toEqual([{ content: "Why won't my fig grow?" }]);
    expect(embedSearch.mock.calls[0]?.[2]).toBe("RETRIEVAL_QUERY");

    const many = await nearestSubjectsMany(ctx, ["repot fig"], { limit: 3 }, deps);
    expect(many[0]?.map((n) => n.ref)).toEqual([id]);
    expect(many[0]?.every((n) => n.byWords === undefined)).toBe(true);
    expect(embedSearch.mock.calls[1]?.[0]).toEqual([{ content: "repot fig", title: "Question" }]);
    expect(embedSearch.mock.calls[1]?.[2]).toBe("RETRIEVAL_DOCUMENT");

    expect((await nearestSituations(ctx, "Which pot for a fig?", { limit: 3 }, deps)).map((n) => n.ref)).toEqual([sit.ok ? sit.value.id : ""]);
    expect(embedSearch.mock.calls[2]?.[2]).toBe("RETRIEVAL_QUERY");
  });

  it("falls back to shared words for subjects, and finds no situation, when brand search can't answer", async () => {
    const { db } = await mapWithFigs();
    const broken = { ...new MemorySearchIndex().storeFor(ctx), nearest: async () => Promise.reject(new Error("unavailable")) };
    const deps = { db, search: broken, embedSearch: fresh() };
    const words = await nearestSubjects(ctx, "How do I start repotting figs?", { limit: 3 }, deps);
    expect(await brandMapRecords(ctx, db).getMany("sub", words.map((n) => n.ref))).toMatchObject([{ name: "Repotting figs" }]);
    expect(words.map((n) => n.byWords)).toEqual([true]);
    expect(await nearestSituations(ctx, "Which pot for a fig?", { limit: 3 }, deps)).toEqual([]);
  });

  it("leaves a proposal's mark as it is when brand search can't answer", async () => {
    const { db, id } = await mapWithFigs();
    await fileSuggestions(ctx, { from: "research", items: [{ change: { type: "add_subject", name: "Fig repotting" } }] }, { db, nowMs: NOW });
    const [proposal] = await brandMapRecords(ctx, db).find("sub", { where: [["status", "==", "proposed"]] });
    await brandMapRecords(ctx, db).claim("sub", proposal!.id, () => ({ looksLike: id }));
    const broken = { ...new MemorySearchIndex().storeFor(ctx), nearest: async () => Promise.reject(new Error("unavailable")) };
    await embedSubjects(ctx, [proposal!.id], { db, search: broken, embedSearch: fresh() });
    expect(await brandMapRecords(ctx, db).get("sub", proposal!.id)).toMatchObject({ looksLike: id });
  });

  it("takes a dismissed situation out", async () => {
    const db = new FakeFirestore();
    await ensureMoved(ctx, { db, nowMs: NOW });
    const search = new MemorySearchIndex().storeFor(ctx);
    const sit = await createSituation(ctx, { text: "My fig has outgrown its pot" }, { db, nowMs: NOW, embed: { search, embedSearch: fresh() } });
    const s = sit.ok ? sit.value : null;
    expect(await search.getManifest(`situation:${s!.id}`)).toMatchObject({ status: "decided" });
    expect(await embedSituations(ctx, [{ ...s!, status: "dismissed" }], { search, embedSearch: fresh() })).toBe(0);
    expect(await search.getManifest(`situation:${s!.id}`)).toBeNull();
  });

  it("keeps a search a connection proposed out of its subject's text, so erasing the connection leaves none of it in brand search", async () => {
    const { db, id } = await mapWithFigs();
    const index = new MemorySearchIndex();
    const search = index.storeFor(ctx);
    const store = brandMapRecords(ctx, db);
    const connection = "dcn_aaaaaaaaaaaaaaaaaaaa";
    const now = new Date(NOW).toISOString();
    await proposedQuestion(ctx, store, { subjectId: id, text: "fig repotting soil mix", from: "search_console", reason: "Rising search", evidence: "fig repotting soil mix", now, fromConnectionId: connection, order: 1 });
    await proposedQuestion(ctx, store, { subjectId: id, text: "Which pot suits a fig?", from: "research", reason: "Research", evidence: "", now, order: 2 });
    const text = () => [...(index.chunks.get("ten_A")?.values() ?? [])].filter((c) => c.ref === id).map((c) => c.text).join("\n");

    await embedSubjects(ctx, [id], { db, search, embedSearch: fresh() });
    // A decided subject is shown to people: neither proposal is in its text, the search least of all.
    expect(text()).toBe("Repotting figs\n\nWhen do I repot a fig?");
    const [swept] = await brandMapStubs(store, [], { family: true });
    expect((await swept!.load())?.body).toBe(text());

    // Erasing the connection withdraws its question and rewrites no subject: there was nothing to take out.
    expect(await withdrawProposedBy(ctx, connection, "all", { db })).toBe(1);
    expect(text()).not.toContain("soil mix");
  });
});
