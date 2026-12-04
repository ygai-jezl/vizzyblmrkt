import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Removals from brand search are forced whatever the switches say (ADR-0025): an in-memory index stands in.
vi.mock("@/lib/tenant/searchIndex", async (original) => (await import("@/lib/search/testing/memorySearch")).withMemorySearch(await original<object>()));
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { brandMapRecords } from "@/lib/tenant/brandMapRecords";
import { MemorySearchIndex } from "@/lib/search/memoryStore";
import { afterRecordsChange } from "./afterChange";
import { fileSuggestions } from "./filing";
import { ensureMoved } from "./move";
import { decideProposals } from "./proposals";
import { createSubject, mergeSubjects, removeSubject } from "./records";

const ctx: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "admin" };
const NOW = Date.parse("2026-10-15T10:00:00.000Z");
const works = async (items: Array<{ content: string }>) => items.map(() => [1, 0, 0]);
// An embeddings outage: no vectors come back.
const down = async (items: Array<{ content: string }>) => items.map(() => null);

beforeEach(() => {
  vi.stubEnv("BRAND_MAP_ENABLED", "true");
  vi.stubEnv("BRAND_MAP_SCALE_ENABLED", "true");
  vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
  vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("after a change to the map's records", () => {
  it("a subject's meaning in brand search follows its status even when embedding it again fails", async () => {
    const db = new FakeFirestore();
    const search = new MemorySearchIndex().storeFor(ctx);
    await ensureMoved(ctx, { db, nowMs: NOW });
    await fileSuggestions(ctx, { from: "research", items: [{ change: { type: "add_subject", name: "Audits" } }] }, { db, nowMs: NOW });
    const [proposal] = await brandMapRecords(ctx, db).find("sub", { where: [["status", "==", "proposed"]] });
    await afterRecordsChange(ctx, { subjects: [proposal!.id] }, { db, nowMs: NOW, search, embedSearch: works });
    expect(await search.getManifest(`subject:${proposal!.id}`)).toMatchObject({ status: "proposed" });

    const r = await decideProposals(ctx, { accept: { subjects: [proposal!.id] } }, { db, nowMs: NOW });
    await afterRecordsChange(ctx, { subjects: r.touched, groups: r.groups }, { db, nowMs: NOW, search, embedSearch: down });
    // Found by an article's nearest lookup (decided only): a status alone needs no embedding.
    expect(await search.getManifest(`subject:${proposal!.id}`)).toMatchObject({ status: "decided" });
  });

  it("takes a subject dismissed, removed or merged away out of brand search", async () => {
    const db = new FakeFirestore();
    const search = new MemorySearchIndex().storeFor(ctx);
    await ensureMoved(ctx, { db, nowMs: NOW });
    const ids: string[] = [];
    for (const name of ["Share of voice", "Voice share", "Citations"]) {
      const made = await createSubject(ctx, { name }, { db, nowMs: NOW });
      ids.push(made.ok ? made.value.id : "");
    }
    const held = async () => Promise.all(ids.map(async (id) => Boolean(await search.getManifest(`subject:${id}`))));
    await afterRecordsChange(ctx, { subjects: ids }, { db, nowMs: NOW, search, embedSearch: works });
    expect(await held()).toEqual([true, true, true]);

    const merged = await mergeSubjects(ctx, { from: ids[1]!, into: ids[0]! }, { db, nowMs: NOW });
    const removed = await removeSubject(ctx, ids[2]!, { db, nowMs: NOW });
    const touched = [...(merged.ok ? merged.touched : []), ...(removed.ok ? removed.touched : [])];
    // Forced, whatever SEARCH_INDEX_ENABLED says.
    vi.stubEnv("SEARCH_INDEX_ENABLED", "false");
    await afterRecordsChange(ctx, { subjects: touched }, { db, nowMs: NOW, search, embedSearch: down });
    expect(await held()).toEqual([true, false, false]);
  });
});
