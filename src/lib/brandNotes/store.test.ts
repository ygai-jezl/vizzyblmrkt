import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Removals from brand search are forced whatever the switches say (ADR-0025): an in-memory index stands in.
vi.mock("@/lib/tenant/searchIndex", async (original) => (await import("@/lib/search/testing/memorySearch")).withMemorySearch(await original<object>()));
import { MemorySearchIndex } from "@/lib/search/memoryStore";
import { forTenant } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { BRAND_NOTE_LIMITS, type BrandNote, type BrandNoteInput } from "@/lib/types/brandNote";
import {
  addAskedFor,
  answerQuestion,
  askQuestions,
  createNote,
  getNote,
  holdNotes,
  keepTakenOut,
  listNotes,
  markNotesUsed,
  nearestNotes,
  nearestOpenQuestions,
  noteVectors,
  alreadyOnFile,
  notesById,
  notesForSubjects,
  QUESTION_HEADROOM,
  releaseHolds,
  removeNote,
  summariseNotes,
  updateNote,
  type NotesDeps,
} from "./store";

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "idtoken" };

const note = (over: Partial<BrandNoteInput> = {}): BrandNoteInput => ({
  text: "A software brand dropped out of answers for two weeks after a rival's comparison page.",
  kind: "customer_story",
  subjectIds: [],
  canName: false,
  ...over,
});

const unit = (v: number[]) => {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};
/** Brand search's model as a test sees it: what is about checking points one way, the rest another. */
const fresh = () =>
  vi.fn(async (items: Array<{ content: string; title?: string }>, _region: string, _task: string): Promise<Array<number[] | null>> =>
    items.map((i) => (/check|track/i.test(i.content) ? unit([1, 0.1]) : unit([0, 1]))),
  );

/** A brand's notes with the family in brand search (ADR-0025), each test its own index. */
function deps(db = new FakeFirestore()) {
  let t = Date.parse("2026-10-18T09:00:00.000Z");
  const index = new MemorySearchIndex();
  const notes = { db, now: () => new Date((t += 1000)), search: index.storeFor(A), embedSearch: fresh() } satisfies NotesDeps;
  return { ...notes, index };
}
const entry = async (d: ReturnType<typeof deps>, kind: "note" | "question", id: string) => d.search.getManifest(kind === "note" ? `note:${id}` : `question:note_${id}`);

/** Every brand_notes create numbered (from 1) where `fails` says so is turned down by the database. */
function failCreates(db: FakeFirestore, fails: (n: number) => boolean): void {
  let n = 0;
  db.createFails = (collection) => collection === "brand_notes" && fails((n += 1));
}

beforeEach(() => {
  vi.stubEnv("SEARCH_INDEX_ENABLED", "true");
  vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("What we've seen: the brand's notes", () => {
  it("are added, listed newest first, changed and removed, each brand only ever seeing its own", async () => {
    const d = deps();
    const first = await createNote(A, note(), { source: "typed" }, d);
    const second = await createNote(A, note({ text: "We ran the same question every day for a week.", kind: "tested" }), { source: "paste" }, d);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.value).toMatchObject({ status: "kept", source: "typed", createdBy: "u1", usedBy: [] });
    expect((await listNotes(A, d)).map((n) => n.id)).toEqual([second.value.id, first.value.id]);
    expect(await listNotes(B, d)).toEqual([]);
    expect(await getNote(B, first.value.id, d)).toBeNull();
    expect((await updateNote(B, first.value.id, { kind: "mistake" }, d)).ok).toBe(false);
    expect((await removeNote(B, first.value.id, d)).ok).toBe(false);

    const changed = await updateNote(A, first.value.id, { kind: "mistake", subjectIds: ["s1", "s1"] }, d);
    expect(changed.ok && changed.value).toMatchObject({ kind: "mistake", subjectIds: ["s1"] });
    expect(await entry(d, "note", first.value.id)).toMatchObject({ status: "kept" });
    expect((await removeNote(A, first.value.id, d)).ok).toBe(true);
    expect(await entry(d, "note", first.value.id)).toBeNull();
    expect((await listNotes(A, d)).map((n) => n.id)).toEqual([second.value.id]);
  });

  it("keeps a note in brand search once it is kept, and again when its words change", async () => {
    const d = deps();
    const made = await createNote(A, note(), { source: "chat", status: "suggested" }, d);
    if (!made.ok) throw new Error("not made");
    // A suggestion waits for a person: no article finds it yet.
    expect(await entry(d, "note", made.value.id)).toBeNull();
    await updateNote(A, made.value.id, { status: "kept" }, d);
    expect(await entry(d, "note", made.value.id)).toMatchObject({ status: "kept" });
    expect(d.embedSearch).toHaveBeenCalledTimes(1);
    await updateNote(A, made.value.id, { text: "A software brand dropped out of answers for three weeks after a rival's page." }, d);
    expect(d.embedSearch).toHaveBeenCalledTimes(2);
    await updateNote(A, made.value.id, { canName: true }, d);
    expect(d.embedSearch).toHaveBeenCalledTimes(2);
    expect(await entry(d, "note", made.value.id)).toBeNull();
  });

  it("still saves a note when embeddings are down", async () => {
    const d = { ...deps(), embedSearch: vi.fn(async () => [null]) };
    const made = await createNote(A, note(), { source: "typed" }, d);
    expect(made.ok).toBe(true);
  });

  it("refuses a note past the backstop", async () => {
    const d = deps();
    const notes = forTenant(A, d.db).brandNotes;
    await Promise.all(
      Array.from({ length: BRAND_NOTE_LIMITS.MAX_NOTES }, (_, i) =>
        notes.create(`bn_fill${String(i).padStart(6, "0")}`, { status: "kept" } as never),
      ),
    );
    const r = await createNote(A, note(), { source: "typed" }, d);
    expect(r).toEqual({ ok: false, status: 409, error: "too_many_notes" });
  });

  it("records the articles that used a note, once each", async () => {
    const d = deps();
    const made = await createNote(A, note(), { source: "typed" }, d);
    if (!made.ok) throw new Error("not made");
    await markNotesUsed(A, [made.value.id, made.value.id], "ws1/p1", d);
    await markNotesUsed(A, [made.value.id], "ws1/p1", d);
    await markNotesUsed(A, [made.value.id], "ws1/p2", d);
    expect((await getNote(A, made.value.id, d))?.usedBy).toEqual(["ws1/p1", "ws1/p2"]);
  });

  it("finds kept notes by subject, and by meaning", async () => {
    const d = deps();
    const linked = await createNote(A, note({ subjectIds: ["sub_1"] }), { source: "typed" }, d);
    await createNote(A, note({ subjectIds: ["sub_1"] }), { source: "chat", status: "suggested" }, d);
    await createNote(B, note({ subjectIds: ["sub_1"] }), { source: "typed" }, { ...d, search: d.index.storeFor(B) });
    if (!linked.ok) throw new Error("not made");
    expect((await notesForSubjects(A, ["sub_1"], d)).map((n) => n.id)).toEqual([linked.value.id]);

    // Brand search answers with the note and one that is gone since.
    const hit = (ref: string, score: number) => ({ sourceKey: `note:${ref}`, kind: "note" as const, ref, status: "kept" as const, score });
    const search = { ...d.search, nearest: async () => [hit("bn_gone00000000", 0.9), hit(linked.value.id, 0.8)] };
    const near = await nearestNotes(A, "how often to check", { limit: 5 }, { ...d, search });
    expect(near.map((n) => [n.note.id, n.sim])).toEqual([[linked.value.id, 0.8]]);
    expect(await nearestNotes(A, "x", { limit: 5 }, { ...d, search, embedSearch: vi.fn(async () => [null]) })).toEqual([]);
  });

  it("sums up the kept notes by kind and by the subjects they cover", () => {
    const base: Omit<BrandNote, "id" | "text" | "kind" | "subjectIds" | "status"> = {
      tenantId: "t",
      canName: false,
      source: "typed",
      sourceRef: null,
      usedBy: [],
      createdBy: null,
      createdAt: "",
      updatedAt: "",
    };
    const s = summariseNotes([
      { ...base, id: "1", text: "a", kind: "tested", subjectIds: ["s1"], status: "kept" },
      { ...base, id: "2", text: "b", kind: "tested", subjectIds: ["s1", "s2"], status: "kept" },
      { ...base, id: "3", text: "c", kind: "mistake", subjectIds: ["s3"], status: "suggested" },
    ]);
    expect(s).toMatchObject({ total: 3, kept: 2, suggested: 1, asked: 0, subjectIds: ["s1", "s2"] });
    expect(s.kinds).toMatchObject({ tested: 2, mistake: 0, disagree: 0 });
  });

  it("counts open questions apart, and in nothing else", () => {
    const base: Omit<BrandNote, "id" | "text" | "kind" | "subjectIds" | "status" | "source"> = {
      tenantId: "t",
      canName: false,
      sourceRef: null,
      usedBy: [],
      createdBy: null,
      createdAt: "",
      updatedAt: "",
    };
    const s = summariseNotes([
      { ...base, id: "1", text: "a", kind: "tested", subjectIds: ["s1"], status: "kept", source: "typed" },
      { ...base, id: "2", text: "", kind: "tested", subjectIds: ["s2"], status: "asked", source: "question", question: "Which test surprised you?" },
      { ...base, id: "3", text: "c", kind: "mistake", subjectIds: [], status: "suggested", source: "chat" },
    ]);
    expect(s).toMatchObject({ total: 2, kept: 1, suggested: 1, asked: 1, subjectIds: ["s1"] });
    expect(s.kinds.tested).toBe(1);
  });
});

describe("What we've seen: open questions", () => {
  const article = { ref: "ws1/p1", title: "Finding buyer prompts in Search Console" };

  it("keeps an article's questions as open questions, linked to it, with one embedding call", async () => {
    const d = deps();
    const made = await askQuestions(A, { questions: ["Which test surprised you most?", "  Which test surprised you most? ", "When did a rival's page beat yours?"], article }, d);
    expect(made).toHaveLength(2);
    expect(made[0]).toMatchObject({
      text: "",
      status: "asked",
      source: "question",
      sourceRef: null,
      subjectIds: [],
      question: "Which test surprised you most?",
      askedFor: [article],
      createdBy: "u1",
    });
    expect(d.embedSearch).toHaveBeenCalledTimes(1);
    expect(await entry(d, "question", made[0]!.id)).toMatchObject({ kind: "question", status: "asked" });
    expect(await entry(d, "note", made[0]!.id)).toBeNull();
    expect(await listNotes(B, d)).toEqual([]);
    expect(await notesById(B, [made[0]!.id], d)).toEqual([]);
    expect((await notesById(A, [made[1]!.id, made[0]!.id], d)).map((n) => n.id)).toEqual([made[1]!.id, made[0]!.id]);
  });

  it("keeps and writes to brand search the questions it saved when one can't be saved, and throws when none can", async () => {
    const d = deps();
    failCreates(d.db, (n) => n === 2);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const made = await askQuestions(A, { questions: ["Which test surprised you most?", "What did daily checks cost you?", "When did a rival's page beat yours?"], article }, d);
    expect(made.map((n) => n.question)).toEqual(["Which test surprised you most?", "When did a rival's page beat yours?"]);
    expect((await listNotes(A, d)).map((n) => n.id).sort()).toEqual(made.map((n) => n.id).sort());
    for (const n of made) expect(await entry(d, "question", n.id)).toMatchObject({ kind: "question", status: "asked" });
    expect(warn.mock.calls.map(([l]) => String(l)).join("\n")).toContain("1 of 3 questions not saved");
    failCreates(d.db, () => true);
    await expect(askQuestions(A, { questions: ["Which page did buyers read first?"], article }, d)).rejects.toThrow("UNAVAILABLE");
    warn.mockRestore();
  });

  it("keeps no questions when the brand is near its backstop", async () => {
    const d = deps();
    const notes = forTenant(A, d.db).brandNotes;
    await Promise.all(
      Array.from({ length: BRAND_NOTE_LIMITS.MAX_NOTES - QUESTION_HEADROOM }, (_, i) => notes.create(`bn_fill${String(i).padStart(6, "0")}`, { status: "kept" } as never)),
    );
    expect(await askQuestions(A, { questions: ["Which test surprised you most?"], article }, d)).toEqual([]);
  });

  it("links a question to each article that asks it, once", async () => {
    const d = deps();
    const [q] = await askQuestions(A, { questions: ["Which test surprised you most?"], article }, d);
    const other = { ref: "ws1/p2", title: "Tracking AI referral traffic" };
    await addAskedFor(A, q!.id, other, d);
    await addAskedFor(A, q!.id, other, d);
    expect((await getNote(A, q!.id, d))?.askedFor).toEqual([article, other]);
    expect(await addAskedFor(B, q!.id, other, d)).toBeNull();
    const typed = await createNote(A, note(), { source: "typed" }, d);
    if (!typed.ok) throw new Error("not made");
    expect((await addAskedFor(A, typed.value.id, other, d))?.askedFor).toBeUndefined();
  });

  it("becomes a kept note once answered, and an open question again once cleared", async () => {
    const d = deps();
    const [q] = await askQuestions(A, { questions: ["What did you test first?"], article }, d);
    const id = q!.id;

    const short = await answerQuestion(A, id, "We ran", { subjectId: "sub_1" }, d);
    expect(short.ok && short.value).toMatchObject({ status: "asked", text: "We ran", subjectIds: [] });
    expect(d.embedSearch).toHaveBeenCalledTimes(1);

    const answered = await answerQuestion(A, id, "We ran the same question every day for a week.", { subjectId: "sub_1" }, d);
    expect(answered.ok && answered.value).toMatchObject({ status: "kept", kind: "tested", subjectIds: ["sub_1"], answeredBy: "u1" });
    expect(await entry(d, "question", id)).toMatchObject({ status: "answered" });
    expect(await entry(d, "note", id)).toMatchObject({ status: "kept" });
    // Only the note is embedded: the question's text didn't change, so it moved its status alone.
    expect(d.embedSearch).toHaveBeenCalledTimes(2);
    expect(d.embedSearch.mock.calls[1]![0]).toEqual([
      { content: "Asked: What did you test first?\n\nWe ran the same question every day for a week.", title: "We ran the same question every day for a week." },
    ]);

    await answerQuestion(A, id, "We ran the same question every day for a week, twice.", {}, d);
    expect(d.embedSearch).toHaveBeenCalledTimes(2);
    await answerQuestion(A, id, "We ran the same question every day for a week, twice.", { done: true }, d);
    expect(d.embedSearch).toHaveBeenCalledTimes(3);

    const cleared = await answerQuestion(A, id, "  ", {}, d);
    expect(cleared.ok && cleared.value).toMatchObject({ status: "asked", text: "", subjectIds: [] });
    expect(await entry(d, "question", id)).toMatchObject({ status: "asked" });
    expect(await entry(d, "note", id)).toBeNull();

    expect((await answerQuestion(B, id, "We ran the same question every day.", {}, d)).ok).toBe(false);
    const typed = await createNote(A, note(), { source: "typed" }, d);
    if (!typed.ok) throw new Error("not made");
    expect(await answerQuestion(A, typed.value.id, "We ran the same question every day.", {}, d)).toEqual({ ok: false, status: 404, error: "not_found" });
  });

  it("is kept on the page only by answering it, and removed with both of its entries", async () => {
    const d = deps();
    const [q] = await askQuestions(A, { questions: ["What did you test first?"], article }, d);
    expect(await updateNote(A, q!.id, { status: "kept" }, d)).toEqual({ ok: false, status: 409, error: "unanswered_question" });
    const kept = await updateNote(A, q!.id, { text: "We ran the same question every day for a week." }, d);
    expect(kept.ok && kept.value).toMatchObject({ status: "kept", answeredBy: "u1" });
    expect(await entry(d, "question", q!.id)).toMatchObject({ status: "answered" });
    expect(await entry(d, "note", q!.id)).toMatchObject({ status: "kept" });
    expect((await removeNote(A, q!.id, d)).ok).toBe(true);
    expect(await entry(d, "question", q!.id)).toBeNull();
    expect(await entry(d, "note", q!.id)).toBeNull();
  });

  it("finds open questions close in meaning, leaving out the ones asked for", async () => {
    const d = deps();
    const [a, b] = await askQuestions(A, { questions: ["What did you test first?", "Which rival page beat yours?"], article }, d);
    await answerQuestion(A, b!.id, "A rival's comparison page outranked ours for a month.", {}, d);
    // Brand search answers with both, and a brand map question of the same kind, which never comes back here.
    const hit = (ref: string, score: number) => ({ sourceKey: `question:${ref}`, kind: "question" as const, ref, status: "asked" as const, score });
    const search = { ...d.search, nearest: async () => [hit(`note_${a!.id}`, 0.9), hit(`note_${b!.id}`, 0.85), hit("q_onthemap0001", 0.95)] };
    // b is answered now: an open question no longer.
    expect((await nearestOpenQuestions(A, [1, 0], { limit: 3 }, { ...d, search })).map((n) => n.note.id)).toEqual([a!.id]);
    expect(await nearestOpenQuestions(A, [1, 0], { limit: 3, exclude: [a!.id] }, { ...d, search })).toEqual([]);
  });
});

describe("What we've seen: drafts holding notes, and dated uses (BRAND_NOTES_REST_ENABLED)", () => {
  const P1 = { ref: "ws1/p1", title: "How often to check prompts" };
  const P2 = { ref: "ws1/p2", title: "Share of voice for local shops" };
  async function made(d: ReturnType<typeof deps>) {
    const r = await createNote(A, note(), { source: "typed" }, d);
    if (!r.ok) throw new Error("not made");
    return r.value.id;
  }

  it("a draft holds a note, and a second draft is turned away until the first lets it go", async () => {
    const d = deps();
    const id = await made(d);
    expect(await holdNotes(A, [id, id], P1, {}, d)).toEqual([id]);
    expect((await getNote(A, id, d))?.uses).toEqual([expect.objectContaining({ ref: "ws1/p1", title: P1.title, written: false })]);
    expect(await holdNotes(A, [id], P2, {}, d)).toEqual([]);
    // Its own draft taking it again only moves the date.
    expect(await holdNotes(A, [id], P1, {}, d)).toEqual([id]);
    expect((await getNote(A, id, d))?.uses).toHaveLength(1);

    await releaseHolds(A, [id], P1.ref, d);
    expect((await getNote(A, id, d))?.uses).toEqual([]);
    expect(await holdNotes(A, [id], P2, {}, d)).toEqual([id]);
  });

  it("of two drafts taking the same note at once, only one holds it", async () => {
    const d = deps();
    const id = await made(d);
    const [one, two] = await Promise.all([holdNotes(A, [id], P1, {}, d), holdNotes(A, [id], P2, {}, d)]);
    expect([...one, ...two]).toEqual([id]);
    expect((await getNote(A, id, d))?.uses).toHaveLength(1);
  });

  it("a person choosing a resting note holds it anyway", async () => {
    const d = deps();
    const id = await made(d);
    await holdNotes(A, [id], P1, {}, d);
    expect(await holdNotes(A, [id], P2, { force: true }, d)).toEqual([id]);
    expect((await getNote(A, id, d))?.uses?.map((u) => u.ref)).toEqual(["ws1/p1", "ws1/p2"]);
  });

  it("a note taken out of 2 articles is turned away from a third, and a person choosing it holds it anyway", async () => {
    const d = deps();
    const id = await made(d);
    for (const ref of ["ws1/p8", "ws1/p9"]) await keepTakenOut(A, { out: [id], back: [] }, ref, d);
    const rest = { restDays: 30, maxUses: 3, takenOut: 2 };
    expect(await holdNotes(A, [id], P1, { rest }, d)).toEqual([]);
    expect(await holdNotes(A, [id], P1, { rest, force: true }, d)).toEqual([id]);
    await releaseHolds(A, [id], P1.ref, d);
    // Put back in one of the two, it is free again. So it is with the switch off, when the rules leave the number out.
    expect(await holdNotes(A, [id], P1, { rest: { restDays: 30, maxUses: 3 } }, d)).toEqual([id]);
    await releaseHolds(A, [id], P1.ref, d);
    await keepTakenOut(A, { out: [], back: [id] }, "ws1/p9", d);
    expect(await holdNotes(A, [id], P1, { rest }, d)).toEqual([id]);
  });

  it("writing the article turns its hold into a dated use that a later check never moves", async () => {
    const d = deps();
    const id = await made(d);
    await holdNotes(A, [id], P1, {}, d);
    await markNotesUsed(A, [id], P1.ref, d, { title: P1.title });
    const first = (await getNote(A, id, d))!;
    expect(first.usedBy).toEqual(["ws1/p1"]);
    expect(first.uses).toEqual([expect.objectContaining({ ref: "ws1/p1", written: true })]);
    await markNotesUsed(A, [id], P1.ref, d, { title: "Renamed" });
    await holdNotes(A, [id], P1, {}, d);
    await releaseHolds(A, [id], P1.ref, d);
    expect((await getNote(A, id, d))?.uses).toEqual(first.uses);
    // Written recently, it rests for other drafts.
    expect(await holdNotes(A, [id], P2, { rest: { restDays: 30 } }, d)).toEqual([]);
    expect(await holdNotes(A, [id], P2, { rest: { restDays: 0 } }, d)).toEqual([id]);
  });

  it("an undated use from before gets its date when the article is checked again", async () => {
    const d = deps();
    const id = await made(d);
    await markNotesUsed(A, [id], P1.ref, d);
    expect((await getNote(A, id, d))?.uses).toBeUndefined();
    await markNotesUsed(A, [id], P1.ref, d, { title: P1.title });
    expect((await getNote(A, id, d))?.uses).toEqual([expect.objectContaining({ ref: "ws1/p1", written: true })]);
    expect((await getNote(A, id, d))?.usedBy).toEqual(["ws1/p1"]);
  });

  it("never holds an open question or another brand's note", async () => {
    const d = deps();
    const id = await made(d);
    const [q] = await askQuestions(A, { questions: ["Which prompt did you stop tracking, and why?"], article: P1 }, d);
    expect(await holdNotes(A, [q!.id], P1, {}, d)).toEqual([]);
    expect(await holdNotes(B, [id], P1, { force: true }, d)).toEqual([]);
    await releaseHolds(B, [id], P1.ref, d);
    await markNotesUsed(B, [id], P1.ref, d, { title: P1.title });
    expect((await getNote(A, id, d))?.uses).toBeUndefined();
  });
});

describe("What we've seen in brand search (ADR-0025)", () => {
  const entries = async (d: ReturnType<typeof deps>) => (await d.search.listManifests()).map((m) => `${m.sourceKey} ${m.status ?? "none"}`).sort();

  it("keeps notes and questions there with their statuses as they are written, asked and answered", async () => {
    const d = deps();
    const made = await createNote(A, note({ text: "We check visibility weekly; daily checks were noise." }), { source: "typed" }, d);
    if (!made.ok) throw new Error("not made");
    const [q] = await askQuestions(A, { questions: ["How often do you check?"], article: { ref: "ws1/p1", title: "Cadence" } }, d);
    expect(await entries(d)).toEqual([`note:${made.value.id} kept`, `question:note_${q!.id} asked`]);
    const before = d.embedSearch.mock.calls.length;
    await answerQuestion(A, q!.id, "Weekly, after the Monday report.", { done: true }, d);
    expect(await entries(d)).toEqual([`note:${made.value.id} kept`, `note:${q!.id} kept`, `question:note_${q!.id} answered`].sort());
    // The question's text didn't change: only the note was embedded.
    expect(d.embedSearch.mock.calls.slice(before).flatMap((c) => c[0]).map((i) => i.content)).toEqual(["Asked: How often do you check?\n\nWeekly, after the Monday report."]);
    await answerQuestion(A, q!.id, "", {}, d);
    expect(await entries(d)).toEqual([`note:${made.value.id} kept`, `question:note_${q!.id} asked`]);
  });

  it("never keeps a note that may name a customer, and takes one out at once, even with indexing off", async () => {
    const d = deps();
    const named = await createNote(A, note({ canName: true }), { source: "typed" }, d);
    const plain = await createNote(A, note(), { source: "typed" }, d);
    if (!named.ok || !plain.ok) throw new Error("not made");
    expect(await entries(d)).toEqual([`note:${plain.value.id} kept`]);
    vi.stubEnv("SEARCH_INDEX_ENABLED", "false");
    await updateNote(A, plain.value.id, { canName: true }, d);
    expect(await entries(d)).toEqual([]);
  });

  it("removes a note's entries at once with indexing off", async () => {
    const d = deps();
    const [q] = await askQuestions(A, { questions: ["How often do you check?"], article: { ref: "ws1/p1", title: "Cadence" } }, d);
    await answerQuestion(A, q!.id, "Weekly, after the Monday report.", { done: true }, d);
    vi.stubEnv("SEARCH_INDEX_ENABLED", "false");
    expect((await removeNote(A, q!.id, d)).ok).toBe(true);
    expect(await entries(d)).toEqual([]);
  });

  it("reads with each reader's task type, and never finds a note that names a customer", async () => {
    const d = deps();
    const kept = await createNote(A, note({ text: "We check visibility weekly; daily checks were noise." }), { source: "typed" }, d);
    const [open] = await askQuestions(A, { questions: ["How often do you check?"], article: { ref: "ws1/p1", title: "Cadence" } }, d);
    if (!kept.ok) throw new Error("not made");

    expect((await nearestNotes(A, "How often should we check?", { limit: 5 }, d)).map((n) => n.note.id)).toEqual([kept.value.id]);
    expect(d.embedSearch.mock.calls.at(-1)?.[2]).toBe("RETRIEVAL_QUERY");
    const [query] = await noteVectors(A, ["How often should we check?"], "query", d);
    expect((await nearestOpenQuestions(A, query!, { limit: 3 }, d)).map((n) => n.note.id)).toEqual([open!.id]);
    const [asked] = await noteVectors(A, ["How often do you check visibility?"], "question", d);
    expect(d.embedSearch.mock.calls.at(-1)?.[0]).toEqual([{ content: "How often do you check visibility?", title: "How often do you check visibility?" }]);
    expect(d.embedSearch.mock.calls.at(-1)?.[2]).toBe("RETRIEVAL_DOCUMENT");
    expect(await alreadyOnFile(A, asked!, { questionSim: 0.9, noteSim: 0.9 }, d)).toBe(true);
    expect(await alreadyOnFile(A, asked!, { questionSim: 1.01, noteSim: 1.01 }, d)).toBe(false);
    // A note ticked as naming a customer: found through its subject only.
    await updateNote(A, kept.value.id, { canName: true }, d);
    expect(await nearestNotes(A, "How often should we check?", { limit: 5 }, d)).toEqual([]);
  });
});

describe("What we've seen without the family in brand search (decision 43)", () => {
  it("embeds and writes nothing, and finds notes through their subject only", async () => {
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "false");
    const d = deps();
    const kept = await createNote(A, note({ text: "We check visibility weekly; daily checks were noise.", subjectIds: ["sub_1"] }), { source: "typed" }, d);
    const [open] = await askQuestions(A, { questions: ["How often do you check?"], article: { ref: "ws1/p1", title: "Cadence" } }, d);
    if (!kept.ok || !open) throw new Error("not made");
    await answerQuestion(A, open.id, "Weekly, after the Monday report.", { done: true }, d);
    expect(await d.search.listManifests()).toEqual([]);
    expect(await noteVectors(A, ["How often should we check?"], "query", d)).toEqual([null]);
    expect(await nearestNotes(A, "How often should we check?", { limit: 5 }, d)).toEqual([]);
    expect(await nearestOpenQuestions(A, [1, 0], { limit: 3 }, d)).toEqual([]);
    expect(await alreadyOnFile(A, [1, 0], { questionSim: 0, noteSim: 0 }, d)).toBe(false);
    expect(d.embedSearch).not.toHaveBeenCalled();
    expect((await notesForSubjects(A, ["sub_1"], d)).map((n) => n.id)).toEqual([kept.value.id]);
  });
});
