import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { BlogBriefSchema, type ContentPlan } from "@/lib/types/contentPlan";
import { answerQuestion, askQuestions, createNote, listNotes } from "@/lib/brandNotes/store";
import { MemorySearchIndex } from "@/lib/search/memoryStore";
import type { SearchKind, SearchStore } from "@/lib/search/types";
import { CANDIDATE_MIN_SIM, DUP_NOTE_SIM, DUP_QUESTION_SIM, matchSeen, uniqueQuestions, type SeenDeps } from "./seen";

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1" };
const plan = { name: "Visibility", scope: { spark: "Weekly is enough for most teams.", topics: [], industryLens: "" } } as unknown as ContentPlan;
const P1 = { ref: "ws1/p1", title: "How often to check" };
const REST = { restDays: 30, maxUses: 3 };
const brief = (over: Record<string, unknown> = {}) =>
  BlogBriefSchema.parse({ primaryQuestion: "How often should you check your AI search visibility?", subjectId: null, ...over });

const cos = (x: number[], y: number[]) => {
  const dot = x.reduce((s, v, i) => s + v * (y[i] ?? 0), 0);
  const n = Math.sqrt(x.reduce((s, v) => s + v * v, 0) * y.reduce((s, v) => s + v * v, 0));
  return n ? dot / n : 0;
};
/** Unit vectors that sit at a chosen similarity to the article's question ([1, 0, …]). */
const at = (sim: number, tilt = 0) => [sim, Math.sqrt(1 - sim * sim) * Math.cos(tilt), Math.sqrt(1 - sim * sim) * Math.sin(tilt), 0, 0, 0, 0, 0, 0, 0, 0, 0];
const QUERY = at(1);
/** Anything else embedded points its own way, unrelated to all the rest. */
const apart = (k: number) => Array.from({ length: 12 }, (_, i) => (i === 3 + (k % 9) ? 1 : 0));

type Row = { kind: string; ref: string; status: string; embedding: number[] };

/**
 * The rows as brand search holds them (ADR-0025): its writes go to an in-memory index, and its
 * nearest scores the rows by cosine, an open question under note_{id}.
 */
function searchByMeaning(rows: Row[]): SearchStore {
  return {
    ...new MemorySearchIndex().storeFor(A),
    nearest: async (kinds, vector, opts) =>
      rows
        .filter((r) => (kinds as string[]).includes(r.kind) && (opts.statuses as string[]).includes(r.status))
        .map((r) => {
          const ref = r.kind === "question" ? `note_${r.ref}` : r.ref;
          return { sourceKey: `${r.kind}:${ref}`, kind: r.kind as SearchKind, ref, status: r.status as "kept", score: Math.max(0, Math.min(1, cos(vector, r.embedding))) };
        })
        .sort((x, y) => y.score - x.score)
        .slice(0, opts.limit),
  };
}

const CANDIDATES = [
  "When did a monitoring result change what a client published that week?",
  "Which prompt did you stop tracking, and why?",
  "Which prompt did you drop, and what made you decide?",
  "What did a client expect monitoring to show that it couldn't?",
  "When did checking less often miss something that mattered?",
];

function setup(meaning: Record<string, number[]> = {}) {
  const db = new FakeFirestore();
  const rows: Row[] = [];
  const generate = vi.fn(async (prompt: string) =>
    prompt.includes("[1]") && !prompt.includes("<open>") ? "[1]: STRONG" : CANDIDATES.map((q) => `ASK: ${q}`).join("\n"),
  );
  let k = 0;
  const deps: SeenDeps & { db: FakeFirestore } = {
    db,
    now: () => new Date("2026-10-29T12:00:00.000Z"),
    // Brand search's model: a query is the article's question; anything else points its own way unless given a meaning.
    embedSearch: vi.fn(async (items: Array<{ content: string; title?: string }>, _region: string, task: string) =>
      items.map((i) => (task === "RETRIEVAL_QUERY" ? QUERY : (meaning[i.content] ?? apart(k++)))),
    ),
    search: searchByMeaning(rows),
    generate,
  };
  return { db, deps, rows, generate };
}

beforeEach(() => {
  for (const v of ["BRAND_NOTES_ENABLED", "BRAND_NOTES_QUESTIONS_ENABLED", "BRAND_NOTES_REST_ENABLED"]) vi.stubEnv(v, "true");
  // The note readers find by meaning in brand search (ADR-0025).
  for (const v of ["SEARCH_INDEX_ENABLED", "SEARCH_FAMILY_INDEX_ENABLED"]) vi.stubEnv(v, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("every article asks its team for something new, when notes rest after use", () => {
  it("asks three new questions even when a note matched, shown what the brand already has", async () => {
    const { deps, rows, generate } = setup();
    const made = await createNote(A, { text: "A brand dropped out of answers for two weeks.", kind: "tested", subjectIds: [], canName: false }, { source: "typed" }, deps);
    if (!made.ok) throw new Error("not made");
    rows.push({ kind: "note", ref: made.value.id, status: "kept", embedding: at(0.8) });

    const seen = await matchSeen(A, { plan, brief: brief(), brandName: "Acme", article: P1, rest: REST }, deps);
    expect(seen.notes.map((n) => n.id)).toEqual([made.value.id]);
    expect(seen.questions?.map((q) => q.question)).toEqual(CANDIDATES.slice(0, 3));
    expect(seen.asks).toEqual([]);
    const prompt = String(generate.mock.calls.at(-1)![0]);
    expect(prompt).toContain("Write 5 questions");
    expect(prompt).toMatch(/<have>\n- A brand dropped out of answers for two weeks\.\n<\/have>/);
    expect(prompt).toContain("<open>\n(none)\n</open>");
    expect((await listNotes(A, deps)).filter((n) => n.status === "asked")).toHaveLength(3);
  });

  it("drops a question that repeats, by meaning, one asked before or another it wrote, and fills from the spares", async () => {
    const twin = at(0.1, 2);
    const { deps, rows } = setup({ [CANDIDATES[0]!]: at(0.2, 1), [CANDIDATES[1]!]: twin, [CANDIDATES[2]!]: twin });
    const [old] = await askQuestions(A, { questions: ["When did a result make a client change what they published?"], article: { ref: "ws1/p9", title: "Older" } }, deps);
    await answerQuestion(A, old!.id, "In March a client rewrote a pricing page the same week.", {}, deps);
    rows.push({ kind: "question", ref: old!.id, status: "answered", embedding: at(0.2, 1) });

    const seen = await matchSeen(A, { plan, brief: brief(), brandName: "Acme", article: P1, rest: REST }, deps);
    expect(seen.questions?.map((q) => q.question)).toEqual([CANDIDATES[1], CANDIDATES[3], CANDIDATES[4]]);
  });

  it("doesn't offer again an open question already asked for as many articles as a note may go into", async () => {
    const { deps, rows, generate } = setup();
    const [busy, quiet] = await askQuestions(
      A,
      { questions: ["Which change was worth catching the same day?", "What did daily checks cost you?"], article: { ref: "ws1/p7", title: "Seven" } },
      deps,
    );
    await forTenant(A, deps.db).brandNotes.update(busy!.id, {
      askedFor: ["ws1/p7", "ws1/p8", "ws1/p9"].map((ref) => ({ ref, title: ref })),
    });
    rows.push({ kind: "question", ref: busy!.id, status: "asked", embedding: at(0.7) }, { kind: "question", ref: quiet!.id, status: "asked", embedding: at(0.6) });
    await matchSeen(A, { plan, brief: brief(), brandName: "Acme", article: P1, rest: REST }, deps);
    const prompt = String(generate.mock.calls.at(-1)![0]);
    expect(prompt).toContain("<open>\n[1] What did daily checks cost you?\n</open>");
    expect(prompt).toContain("- Asked already: Which change was worth catching the same day?");
  });

  it("asks nothing new on Look again", async () => {
    const { deps, generate } = setup();
    const first = await matchSeen(A, { plan, brief: brief(), brandName: "Acme", article: P1, rest: REST }, deps);
    const calls = generate.mock.calls.length;
    const again = await matchSeen(A, { plan, brief: brief({ seen: first }), brandName: "Acme", article: P1, rest: REST }, deps);
    expect(again.questions).toEqual(first.questions);
    expect(generate.mock.calls.length).toBe(calls);
  });
});

describe("uniqueQuestions", () => {
  it("keeps the first ones when embeddings are down, and embeds them as brand search's indexer does otherwise", async () => {
    const { deps } = setup();
    expect(await uniqueQuestions(A, CANDIDATES, 2, { ...deps, embedSearch: vi.fn(async () => Promise.reject(new Error("down"))) })).toEqual({ questions: CANDIDATES.slice(0, 2) });
    const r = await uniqueQuestions(A, CANDIDATES, 3, deps);
    expect(r.questions).toEqual(CANDIDATES.slice(0, 3));
    expect(deps.embedSearch).toHaveBeenCalledWith(CANDIDATES.map((content) => ({ content, title: content })), "us", "RETRIEVAL_DOCUMENT");
  });

  it("treats two questions as the same from the cut-off up, and keeps them apart below it", async () => {
    const { deps } = setup({ a: at(1), b: at(DUP_QUESTION_SIM + 0.001), c: at(DUP_QUESTION_SIM - 0.05) });
    expect((await uniqueQuestions(A, ["a", "b", "c"], 3, deps)).questions).toEqual(["a", "c"]);
  });

  it("drops a question a kept note answers from DUP_NOTE_SIM up", async () => {
    const above = setup({ a: at(1) });
    above.rows.push({ kind: "note", ref: "bn_answers0001", status: "kept", embedding: at(DUP_NOTE_SIM + 0.01) });
    expect((await uniqueQuestions(A, ["a"], 1, above.deps)).questions).toEqual([]);
    const below = setup({ a: at(1) });
    below.rows.push({ kind: "note", ref: "bn_answers0001", status: "kept", embedding: at(DUP_NOTE_SIM - 0.01) });
    expect((await uniqueQuestions(A, ["a"], 1, below.deps)).questions).toEqual(["a"]);
  });

  it("without the family in brand search, drops a question close in wording to one asked before or another it wrote (decision 43)", async () => {
    vi.stubEnv("SEARCH_FAMILY_INDEX_ENABLED", "false");
    const { deps } = setup();
    const [asked] = await askQuestions(A, { questions: ["What did a client expect monitoring to show that it couldn't?"], article: { ref: "ws1/p9", title: "Older" } }, deps);
    await answerQuestion(A, asked!.id, "They expected it to say why a rival was named.", {}, deps);
    const candidates = [
      "Which prompt did you stop tracking, and why?",
      "Why did you stop tracking that prompt?",
      "What did a client expect monitoring to show?",
      "When did checking less often miss something that mattered?",
    ];
    expect((await uniqueQuestions(A, candidates, 3, deps)).questions).toEqual([candidates[0], candidates[3]]);
    expect(deps.embedSearch).not.toHaveBeenCalled();
  });
});

describe("each cut-off on brand search (ADR-0025)", () => {
  it("offers a note from CANDIDATE_MIN_SIM up", async () => {
    const look = async (sim: number) => {
      const { deps, rows } = setup();
      const made = await createNote(A, { text: "Weekly checks caught every change that mattered.", kind: "tested", subjectIds: [], canName: false }, { source: "typed" }, deps);
      if (!made.ok) throw new Error("not made");
      rows.push({ kind: "note", ref: made.value.id, status: "kept", embedding: at(sim) });
      const seen = await matchSeen(A, { plan, brief: brief(), brandName: "Acme", article: P1, rest: REST }, deps);
      return seen.notes.map((n) => n.id).length;
    };
    expect(await look(CANDIDATE_MIN_SIM + 0.01)).toBe(1);
    expect(await look(CANDIDATE_MIN_SIM - 0.01)).toBe(0);
  });
});
