import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { EbookChapter, EbookDoc } from "@/lib/types/contentPlan";

// The eBook studio's save: confirming a chapter pairs what the AI wrote, and taking one out deletes
// its record (AI_DRAFTS_KEPT_ENABLED, Work task 56). Made up Hearth Bakery book.
let fake: FakeFirestore;
vi.mock("@/lib/tenant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant")>();
  return { ...actual, forTenant: (ctx: Parameters<typeof actual.forTenant>[0], db?: Parameters<typeof actual.forTenant>[1]) => actual.forTenant(ctx, db ?? fake) };
});
const guard = vi.hoisted(() => ({ guardEbookRoute: vi.fn() }));
vi.mock("@/lib/content/create/ebookRoute", () => guard);
const content = vi.hoisted(() => ({ updateContentPlanEbook: vi.fn(async (_c: unknown, _w: string, _p: string, ebook: EbookDoc) => ebook) }));
vi.mock("@/lib/tenant/workspaceContent", () => content);

import { keepDraft, readDraft } from "@/lib/aiDrafts/keep";
import { chapterParts } from "@/lib/aiDrafts/places/chapter";
import { chapterDraftId } from "@/lib/types/aiDraft";

const { PATCH } = await import("./route");

const admin = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" } as const;
const params = { params: Promise.resolve({ workspaceId: "ws1", planId: "p1" }) };
const chapter = (id: string, status: EbookChapter["status"], body = "<p>Rye needs more water than wheat.</p>"): EbookChapter =>
  ({ id, title: `Chapter ${id}`, summary: "", bodyHtml: body, status, images: [] }) as EbookChapter;
const book = (chapters: EbookChapter[]): EbookDoc => ({ title: "Bread at home", subtitle: "", industryLens: "", tocConfirmed: true, chapters }) as EbookDoc;
const save = (ebook: EbookDoc) =>
  new Request("http://localhost/api/admin/workspace/ws1/content-plans/p1/ebook", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ ebook }) });
const keep = (id: string) => keepDraft(admin, { id: chapterDraftId("p1", id), kind: "ebook", parts: chapterParts(chapter(id, "generated")), made: null, workspaceId: "ws1", planId: "p1", chapterId: id });

beforeEach(() => {
  fake = new FakeFirestore();
  vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
  guard.guardEbookRoute.mockResolvedValue({ ok: { ctx: admin, ws: { id: "ws1" }, plan: { id: "p1", ebookDraft: book([chapter("c1", "generated"), chapter("c2", "generated")]) } } });
});
afterEach(() => vi.unstubAllEnvs());

describe("PATCH the eBook", () => {
  it("pairs a chapter confirmed in this save, and deletes the record of one taken out", async () => {
    await keep("c1");
    await keep("c2");
    const res = await PATCH(save(book([chapter("c1", "confirmed", "<p>Rye needs much more water than wheat.</p>")])), params);
    expect(res.status).toBe(200);
    expect((await readDraft(admin, chapterDraftId("p1", "c1")))!.pairs[0]).toMatchObject({ trigger: "confirm", final: { userId: "usr_admin" }, measures: { changed: 1 } });
    expect(fake.raw("ai_drafts", chapterDraftId("p1", "c2"))).toBeUndefined();
  });

  it("pairs nothing with the switch off, and saves as before", async () => {
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    fake.seed("ai_drafts", chapterDraftId("p1", "c1"), { tenantId: "ten_A", kind: "ebook", original: { parts: [], at: "2026-12-22T10:00:00.000Z" }, pairs: [], regenerations: 0 });
    const res = await PATCH(save(book([chapter("c1", "confirmed"), chapter("c2", "generated")])), params);
    expect(res.status).toBe(200);
    expect(content.updateContentPlanEbook).toHaveBeenCalled();
    expect((fake.raw("ai_drafts", chapterDraftId("p1", "c1")) as { pairs: unknown[] }).pairs).toEqual([]);
  });
});
