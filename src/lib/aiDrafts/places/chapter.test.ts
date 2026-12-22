import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { EbookChapter, EbookDoc } from "@/lib/types/contentPlan";
import { chapterDraftId } from "@/lib/types/aiDraft";
import type { LoopStamp } from "@/lib/types/loopStamp";
import type { EbookOp } from "@/lib/content/create/ebookOps";
import { loopWeekOf } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import { keepDraft, readDraft } from "../keep";
import { chapterParts, noteChapterChatEdits, settleChapters } from "./chapter";

// An eBook chapter the AI wrote, kept until it is confirmed (Work task 56). Made up Hearth Bakery book.

const TENANT = "ten_A";
const PLAN = "plan_1";
const T = "2026-12-22T10:00:00.000Z";
const person: TenantContext = { tenantId: TENANT, region: "us", source: "idtoken", userId: "uid_1" };
let clock = 0;
const deps = (db: FakeFirestore) => ({ db, now: () => new Date(Date.parse(T) + clock++ * 60_000) });

const chapter = (id: string, status: EbookChapter["status"], body: string, title = "Why sourdough"): EbookChapter =>
  ({ id, title, summary: "", bodyHtml: body, status, images: [] }) as EbookChapter;
const book = (chapters: EbookChapter[]): EbookDoc => ({ title: "Bread at home", subtitle: "", industryLens: "", tocConfirmed: true, chapters }) as EbookDoc;
const AI_BODY = "<p>Sourdough keeps longer because the starter makes it a little sour.</p>";
const TEAM_BODY = "<p>Sourdough keeps longer because the starter makes it gently sour.</p>";

async function write(db: FakeFirestore, id: string) {
  const made = (await learnedFor(person, "ebook")).stamp as LoopStamp;
  return keepDraft(person, { id: chapterDraftId(PLAN, id), kind: "ebook", parts: chapterParts(chapter(id, "generated", AI_BODY)), made, workspaceId: "ws_1", planId: PLAN, chapterId: id }, deps(db));
}
const edited = (id: string): EbookOp => ({ op: "replace_chapter_body", chapterId: id, bodyHtml: TEAM_BODY });

beforeEach(() => {
  clock = 0;
  vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
  vi.stubEnv("LOOPS_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("chapterParts", () => {
  it("reads a chapter's title and its body's words", () => {
    expect(chapterParts(chapter("c1", "generated", AI_BODY))).toEqual([
      { key: "chapter:c1:title", kind: "title", text: "Why sourdough" },
      { key: "chapter:c1:body", kind: "body", text: "Sourdough keeps longer because the starter makes it a little sour." },
    ]);
  });
});

describe("an eBook chapter the AI wrote", () => {
  it("counts its chat edits, and is paired once when confirmed, with the words changed, counted edited", async () => {
    const db = new FakeFirestore();
    expect(await write(db, "c1")).toBe(true);
    // Two chat turns change its body; one only moves an image slot, which isn't its words.
    expect(await noteChapterChatEdits(person, { planId: PLAN, ops: [edited("c1"), edited("c1")] }, deps(db))).toBe(1);
    expect(await noteChapterChatEdits(person, { planId: PLAN, ops: [edited("c1")] }, deps(db))).toBe(1);
    expect(await noteChapterChatEdits(person, { planId: PLAN, ops: [{ op: "remove_image_slot", chapterId: "c1", slotId: "s1" } as EbookOp] }, deps(db))).toBe(0);
    expect((await readDraft(person, chapterDraftId(PLAN, "c1"), { db }))!.chatEdits).toBe(2);

    const before = book([chapter("c1", "generated", TEAM_BODY)]);
    const after = book([chapter("c1", "confirmed", TEAM_BODY)]);
    expect(await settleChapters(person, { planId: PLAN, before, after }, deps(db))).toEqual({ paired: 1, forgotten: 0 });
    const doc = (await readDraft(person, chapterDraftId(PLAN, "c1"), { db }))!;
    expect(doc.pairs[0]).toMatchObject({ trigger: "confirm", measures: { changed: 1, chatEdits: 2, keptAsMade: false } });
    expect(doc.pairs[0]!.measures.wordsChanged).toBeGreaterThan(0);
    expect(doc.chatEdits).toBe(0);
    // Confirmed again later, or a chat turn after: nothing more.
    expect(await settleChapters(person, { planId: PLAN, before: after, after }, deps(db))).toEqual({ paired: 0, forgotten: 0 });
    expect(await noteChapterChatEdits(person, { planId: PLAN, ops: [edited("c1")] }, deps(db))).toBe(0);
    const counts = (sumWeek(db, TENANT, loopWeekOf(new Date())) as { c: Record<string, Record<string, { v0: { none: Record<string, number> } }>> }).c.ebook!.ebook!.v0.none;
    expect(counts).toEqual({ edited: 1 });
  });

  it("is never paired by a studio chat turn, which only forgets the chapters it took out", async () => {
    const db = new FakeFirestore();
    await write(db, "c1");
    await write(db, "c2");
    // A confirm saved while the chat turn ran: the turn's own before is older than it.
    const before = book([chapter("c1", "generated", AI_BODY), chapter("c2", "generated", AI_BODY)]);
    const after = book([chapter("c1", "confirmed", TEAM_BODY)]);
    expect(await settleChapters(person, { planId: PLAN, before, after, onlyForget: true }, deps(db))).toEqual({ paired: 0, forgotten: 1 });
    expect((await readDraft(person, chapterDraftId(PLAN, "c1"), { db }))!.pairs).toEqual([]);
    expect(db.raw("ai_drafts", chapterDraftId(PLAN, "c2"))).toBeUndefined();
  });

  it("loses its record when the chapter is taken out, even with the switch off", async () => {
    const db = new FakeFirestore();
    await write(db, "c1");
    await write(db, "c2");
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    const before = book([chapter("c1", "generated", AI_BODY), chapter("c2", "generated", AI_BODY)]);
    expect(await settleChapters(person, { planId: PLAN, before, after: book([chapter("c2", "confirmed", AI_BODY)]) }, deps(db))).toEqual({ paired: 0, forgotten: 1 });
    expect(db.raw("ai_drafts", chapterDraftId(PLAN, "c1"))).toBeUndefined();
    expect((await readDraft(person, chapterDraftId(PLAN, "c2"), { db }))!.pairs).toEqual([]);
  });
});
