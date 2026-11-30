import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { BrandMapDecidedSchema } from "@/lib/types/brandMap";
import { BrandMapPageFactsSchema, type BrandMapPage } from "@/lib/types/brandMapPage";
import { nextUpDocId, type NextUpDoc, type NextUpPick } from "@/lib/types/autopilot";
import { saveBrandMap } from "@/lib/brandMap/store";
import { ensureMoved } from "@/lib/brandMap/move";
import { recountSubject } from "@/lib/brandMap/recount";
import { withDerivedFacts } from "@/lib/content/blog/pageRow";
import { competitorSubjectFlags, theirArticlesOn } from "@/lib/competitors/coverage";
import { readNextUpApi } from "@/lib/autopilot/adminApi";
import { chipNow, keepNextUpTrue } from "./chips";

/** Next up's chips stay true: their numbers worked out again at most hourly when read. A made-up physio clinic. */

const A: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "u1", role: "member" };
const B: TenantContext = { tenantId: "ten_B", region: "us", source: "idtoken", userId: "u2", role: "member" };
const CHOSEN = "2026-11-27T01:38:00.000Z";
const NOW = new Date("2026-11-30T10:42:00.000Z");
const SWITCHES = ["BRAND_MAP_ENABLED", "BRAND_MAP_PAGES_ENABLED", "BRAND_MAP_NEXT_UP_ENABLED", "NEXT_UP_KEEP_UP_ENABLED"];

const DECIDED = BrandMapDecidedSchema.parse({
  identity: { name: "Acme Physio", site: "https://physio.example" },
  subjects: [
    {
      id: "sub_aaaaaaaa",
      name: "Knees",
      questions: [
        { id: "q_aaaaaaaa", text: "Why does my knee hurt on stairs?", intent: "other" },
        { id: "q_bbbbbbbb", text: "Is running bad for my knees?", intent: "other" },
        { id: "q_cccccccc", text: "Why does my knee click when I squat?", intent: "other" },
        { id: "q_dddddddd", text: "How long does a knee sprain take to heal?", intent: "other" },
      ],
    },
  ],
});

let n = 0;
function row(id: string, over: Record<string, unknown>): BrandMapPage {
  const facts = withDerivedFacts(BrandMapPageFactsSchema.parse({ kind: "article", workspaceId: "ws1", planId: id, title: id, state: "draft", subjectId: "sub_aaaaaaaa", ...over }));
  n += 1;
  return { ...facts, id, tenantId: "ten_A", fingerprint: `f${n}`, updatedAt: "" };
}

const chips = [
  { kind: "map" as const, label: "Brand map", text: "0 of 4 answered, no article yet" },
  { kind: "you" as const, label: "Yours", text: "nothing close yet" },
  { kind: "them" as const, label: "Competitors", text: "31 articles in 90 days" },
];
const pick = (questionId: string, question: string, over: Partial<NextUpPick> = {}): NextUpPick => ({
  questionId,
  question,
  subjectId: "sub_aaaaaaaa",
  subjectName: "Knees",
  because: "Nobody answers it yet.",
  chips,
  from: "gemini",
  numbers: { answered: 0, total: 4, lastArticleAt: null, theirArticles: 31, since: "2026-08-29" },
  ...over,
});

async function seedNextUp(db: FakeFirestore, picks: NextUpPick[], extra: Partial<NextUpDoc> = {}, ctx: TenantContext = A) {
  await forTenant(ctx, db).nextUp.create(nextUpDocId(ctx.tenantId), { picks, notOnMap: [], missing: [], candidates: 4, at: CHOSEN, by: "schedule", checkedAt: CHOSEN, ...extra } as never);
}
const stored = (db: FakeFirestore, ctx: TenantContext = A) => forTenant(ctx, db).nextUp.getById(nextUpDocId(ctx.tenantId));

async function smallMap() {
  const db = new FakeFirestore();
  await saveBrandMap(A, { baseRev: 0, decided: DECIDED }, { db, nowMs: NOW.getTime() });
  // Written since the pick: one live article on the subject, and a draft of the second pick's question.
  db.seed("brand_map_pages", "p_live", row("p_live", { state: "live", primaryRef: "q_aaaaaaaa", url: "https://physio.example/blog/stairs", liveAt: "2026-11-28T20:35:00.000Z" }) as never);
  db.seed("brand_map_pages", "p_run", row("p_run", { state: "draft", primaryRef: "q_bbbbbbbb" }) as never);
  await seedNextUp(db, [pick("q_cccccccc", "Why does my knee click when I squat?"), pick("q_bbbbbbbb", "Is running bad for my knees?")]);
  return db;
}

beforeEach(() => {
  for (const s of SWITCHES) vi.stubEnv(s, "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the Them chip: their articles on the pick's own question (COMPETITOR_COVERAGE_ENABLED)", () => {
  it("stays as chosen when the numbers are checked again, beside the subject's count", async () => {
    const db = await smallMap();
    const them = { kind: "them" as const, label: "Them", text: "4 articles answer this, newest 12 Nov" };
    const picked = pick("q_cccccccc", "Why does my knee click when I squat?", { chips: [chips[0]!, chips[1]!, them], theirOnQuestion: { articles: 4, newestAt: "2026-11-12" } });
    await forTenant(A, db).nextUp.update(nextUpDocId("ten_A"), { picks: [picked] } as never);
    const doc = await keepNextUpTrue(A, await stored(db), { db, now: () => NOW, theirs: async () => new Map([["sub_aaaaaaaa", 9]]) });
    expect(doc!.picks[0]!.chips).toEqual([{ kind: "map", label: "Brand map", text: "1 of 4 answered, last article 1 days ago" }, chips[1], them]);
    expect(doc!.picks[0]!.theirOnQuestion).toEqual({ articles: 4, newestAt: "2026-11-12" });
    // The subject's count is still worked out for the numbers, never written over the Them chip.
    expect(doc!.picks[0]!.numbers?.theirArticles).toBe(9);
    expect(chipNow(them, doc!.picks[0]!.numbers!, NOW)).toEqual(them);
  });
});

describe("the chips, checked again when read", () => {
  it("says today's numbers, retires a pick whose question now has an article, and keeps Yours as chosen", async () => {
    const db = await smallMap();
    const theirs = vi.fn(async () => new Map([["sub_aaaaaaaa", 4]]));
    const doc = await keepNextUpTrue(A, await stored(db), { db, now: () => NOW, theirs });
    expect(doc!.picks.map((p) => p.questionId)).toEqual(["q_cccccccc"]);
    expect(doc!.picks[0]!.chips).toEqual([
      { kind: "map", label: "Brand map", text: "1 of 4 answered, last article 1 days ago" },
      { kind: "you", label: "Yours", text: "nothing close yet" },
      { kind: "them", label: "Competitors", text: "4 articles in 90 days" },
    ]);
    expect(doc!.picks[0]!.numbers).toEqual({ answered: 1, total: 4, lastArticleAt: "2026-11-28T20:35:00.000Z", theirArticles: 4, since: "2026-09-01" });
    expect(doc!.checkedAt).toBe(NOW.toISOString());
    // The article that answers it is named, so deleting it takes the entry off again.
    expect(doc!.done).toEqual([{ questionId: "q_bbbbbbbb", question: "Is running bad for my knees?", planId: "p_run", workspaceId: "ws1", state: "writing", url: null, at: NOW.toISOString() }]);
    expect(theirs).toHaveBeenCalledWith(A, ["sub_aaaaaaaa"], NOW.getTime(), { db });
    expect(await stored(db)).toMatchObject({ checkedAt: NOW.toISOString(), picks: [{ questionId: "q_cccccccc", chips: doc!.picks[0]!.chips }] });
  });

  it("works them out at most hourly", async () => {
    const db = await smallMap();
    const theirs = vi.fn(async () => new Map([["sub_aaaaaaaa", 4]]));
    await keepNextUpTrue(A, await stored(db), { db, now: () => NOW, theirs });
    const writes = db.writeCountFor("next_up", nextUpDocId("ten_A"));
    const later = new Date(NOW.getTime() + 59 * 60_000);
    await keepNextUpTrue(A, await stored(db), { db, now: () => later, theirs });
    expect(db.writeCountFor("next_up", nextUpDocId("ten_A"))).toBe(writes);
    expect(theirs).toHaveBeenCalledTimes(1);
    const hourOn = new Date(NOW.getTime() + 61 * 60_000);
    expect((await keepNextUpTrue(A, await stored(db), { db, now: () => hourOn, theirs }))!.checkedAt).toBe(hourOn.toISOString());
    expect(db.writeCountFor("next_up", nextUpDocId("ten_A"))).toBe(writes + 1);
  });

  it("is what the card reads, and leaves another brand's Next up alone", async () => {
    const db = await smallMap();
    await seedNextUp(db, [pick("q_cccccccc", "Why does my knee click when I squat?")], {}, B);
    const r = await readNextUpApi(A, { db, canUse: async () => true });
    const body = r.body as { nextUp: NextUpDoc };
    expect(body.nextUp.picks.map((p) => p.questionId)).toEqual(["q_cccccccc"]);
    // Competitor articles aren't on here, so their count stays as chosen.
    expect(body.nextUp.picks[0]!.chips[2]!.text).toBe("31 articles in 90 days");
    expect(body.nextUp.done).toHaveLength(1);
    expect(await stored(db, B)).toMatchObject({ checkedAt: CHOSEN, picks: [{ chips }] });
  });

  it("leaves refresh and combine picks, and a question no longer on the map, as chosen", async () => {
    const db = await smallMap();
    const others = [
      pick("refresh:plan_1", "Knee pain on stairs", { kind: "refresh", planId: "plan_1", workspaceId: "ws1", numbers: undefined }),
      pick("combine:q_aaaaaaaa", "Why does my knee hurt on stairs?", { kind: "combine", numbers: undefined }),
      pick("q_gone0001", "A question removed from the map?"),
    ];
    await forTenant(A, db).nextUp.update(nextUpDocId("ten_A"), { picks: others } as never);
    const doc = await keepNextUpTrue(A, await stored(db), { db, now: () => NOW, theirs: async () => new Map() });
    expect(doc!.picks).toEqual(others);
    // None of the question picks was found, so nothing counts as checked.
    expect(doc!.checkedAt).toBe(CHOSEN);
    // With only refresh and combine picks there is nothing to read, and the check is saved.
    await forTenant(A, db).nextUp.update(nextUpDocId("ten_A"), { picks: others.slice(0, 2) } as never);
    expect((await keepNextUpTrue(A, await stored(db), { db, now: () => NOW, theirs: async () => new Map() }))!.checkedAt).toBe(NOW.toISOString());
  });

  it("never saves a check when the map couldn't be read", async () => {
    const db = await smallMap();
    const theirs = vi.fn(async () => new Map<string, number>());
    const doc = await keepNextUpTrue(A, await stored(db), { db, now: () => NOW, theirs, questions: async () => new Map() });
    expect(doc!.checkedAt).toBe(CHOSEN);
    expect(theirs).not.toHaveBeenCalled();
    expect(db.writeCountFor("next_up", nextUpDocId("ten_A"))).toBe(1);
  });

  it("names the article that answers a pick found written on a moved map too", async () => {
    vi.stubEnv("BRAND_MAP_SCALE_ENABLED", "true");
    const db = new FakeFirestore();
    await saveBrandMap(A, { baseRev: 0, decided: DECIDED }, { db, nowMs: NOW.getTime() });
    await ensureMoved(A, { db, nowMs: NOW.getTime() });
    db.seed("brand_map_pages", "p_ap_9", row("p_ap_9", { state: "draft", primaryRef: "q_bbbbbbbb", workspaceId: "ws2" }) as never);
    db.seed("brand_map_pages", "p_ap_8", row("p_ap_8", { state: "planned", primaryRef: "q_bbbbbbbb" }) as never);
    await recountSubject(A, "sub_aaaaaaaa", { db });
    await seedNextUp(db, [pick("q_bbbbbbbb", "Is running bad for my knees?")]);
    const doc = await keepNextUpTrue(A, await stored(db), { db, now: () => NOW, theirs: async () => null });
    expect(doc!.done).toEqual([expect.objectContaining({ questionId: "q_bbbbbbbb", planId: "p_ap_9", workspaceId: "ws2", state: "writing" })]);
  });

  it("with the switch off, returns Next up as stored and reads nothing", async () => {
    vi.stubEnv("NEXT_UP_KEEP_UP_ENABLED", "false");
    const db = await smallMap();
    const before = await stored(db);
    const theirs = vi.fn(async () => new Map<string, number>());
    expect(await keepNextUpTrue(A, before, { db, now: () => NOW, theirs })).toBe(before);
    expect(theirs).not.toHaveBeenCalled();
    expect(await stored(db)).toEqual(before);
    expect((await readNextUpApi(A, { db, canUse: async () => true })).body).toMatchObject({ nextUp: before });
  });

  it("says a pick chosen before numbers were kept again, from its chips, on a small map", async () => {
    const db = await smallMap();
    await forTenant(A, db).nextUp.update(nextUpDocId("ten_A"), { picks: [pick("q_cccccccc", "Why does my knee click when I squat?", { numbers: undefined })], checkedAt: null } as never);
    const doc = await keepNextUpTrue(A, await stored(db), { db, now: () => NOW, theirs: async () => new Map([["sub_aaaaaaaa", 2]]) });
    expect(doc!.picks[0]!.chips.map((c) => c.text)).toEqual(["1 of 4 answered, last article 1 days ago", "nothing close yet", "2 articles in 90 days"]);
  });

  it("still checks a pick whose question moved to another subject since it was chosen", async () => {
    const db = await smallMap();
    await forTenant(A, db).nextUp.update(nextUpDocId("ten_A"), { picks: [pick("q_cccccccc", "Why does my knee click when I squat?", { subjectId: "sub_bbbbbbbb", subjectName: "Old subject" })] } as never);
    const doc = await keepNextUpTrue(A, await stored(db), { db, now: () => NOW, theirs: async () => new Map([["sub_aaaaaaaa", 4]]) });
    expect(doc!.picks[0]!.chips[0]!.text).toBe("1 of 4 answered, last article 1 days ago");
    expect(doc!.picks[0]!.numbers).toMatchObject({ answered: 1, total: 4, theirArticles: 4 });
  });

  it("never writes over a list chosen again while it was checking", async () => {
    const db = await smallMap();
    const read = await stored(db);
    const chosenAgain = { ...pick("q_cccccccc", "Why does my knee click when I squat?"), chips: [{ kind: "map" as const, label: "Brand map", text: "1 of 4 answered, last article 1 days ago" }], because: "Chosen again." };
    // Choose again saves a new list, with the same question first, between the read and the write.
    const questions = vi.fn(async (...args: Parameters<typeof import("@/lib/contentStrategy/questions").questionsNow>) => {
      await forTenant(A, db).nextUp.update(nextUpDocId("ten_A"), { picks: [chosenAgain], at: "2026-11-30T10:41:00.000Z", checkedAt: "2026-11-30T10:41:00.000Z" } as never);
      const { questionsNow } = await import("@/lib/contentStrategy/questions");
      return questionsNow(...args);
    });
    await keepNextUpTrue(A, read, { db, now: () => NOW, questions, theirs: async () => new Map([["sub_aaaaaaaa", 9]]) });
    const after = await stored(db);
    expect(after!.picks.map((p) => [p.questionId, p.because, p.chips])).toEqual([["q_cccccccc", "Chosen again.", chosenAgain.chips]]);
    expect(after!.checkedAt).toBe("2026-11-30T10:41:00.000Z");
  });

  it("says a chip again only when it is the number it was made from", () => {
    const numbers = { answered: 3, total: 9, lastArticleAt: null, theirArticles: null, since: null };
    expect(chipNow({ kind: "them", label: "Competitors", text: "Rival: Knee clicks explained" }, { ...numbers, theirArticles: 2 }, NOW).text).toBe("Rival: Knee clicks explained");
    expect(chipNow({ kind: "them", label: "Competitors", text: "31 articles in 90 days" }, numbers, NOW).text).toBe("31 articles in 90 days");
    expect(chipNow({ kind: "map", label: "Content plan", text: "Knees · Guide · decide" }, numbers, NOW).text).toBe("Knees · Guide · decide");
    expect(chipNow({ kind: "map", label: "Brand map", text: "old" }, numbers, NOW).text).toBe("3 of 9 answered, no article yet");
  });
});

describe("on a moved map", () => {
  beforeEach(() => vi.stubEnv("BRAND_MAP_SCALE_ENABLED", "true"));

  it("reads the last live article from the subject record, kept by the recount", async () => {
    const db = new FakeFirestore();
    await saveBrandMap(A, { baseRev: 0, decided: DECIDED }, { db, nowMs: NOW.getTime() });
    await ensureMoved(A, { db, nowMs: NOW.getTime() });
    db.seed("brand_map_pages", "p_live", row("p_live", { state: "live", primaryRef: "q_aaaaaaaa", url: "https://physio.example/blog/stairs", liveAt: "2026-11-28T20:35:00.000Z" }) as never);
    await seedNextUp(db, [pick("q_cccccccc", "Why does my knee click when I squat?", { numbers: undefined })]);
    // Before the recount keeps it, a pick with no numbers is left as chosen.
    expect((await keepNextUpTrue(A, await stored(db), { db, now: () => NOW, theirs: async () => null }))!.picks[0]!.chips[0]!.text).toBe("0 of 4 answered, no article yet");
    await recountSubject(A, "sub_aaaaaaaa", { db });
    await forTenant(A, db).nextUp.update(nextUpDocId("ten_A"), { checkedAt: CHOSEN } as never);
    expect((await keepNextUpTrue(A, await stored(db), { db, now: () => NOW, theirs: async () => null }))!.picks[0]!.chips[0]!.text).toBe("1 of 4 answered, last article 1 days ago");
  });
});

describe("their articles on a subject", () => {
  it("counts exactly as Next up does when it picks, topic matched articles too, and is null without competitor articles", async () => {
    for (const s of ["COMPETITORS_ENABLED", "COMPETITOR_ARTICLES_ENABLED"]) vi.stubEnv(s, "true");
    const db = new FakeFirestore();
    await saveBrandMap(A, { baseRev: 0, decided: DECIDED }, { db, nowMs: NOW.getTime() });
    db.seed("competitors", "cmp_rival0001", { tenantId: "ten_A", name: "Knee Co", createdAt: "2026-10-01T00:00:00.000Z" } as never);
    const article = (id: string, over: Record<string, unknown>) =>
      db.seed("competitor_articles", id, { tenantId: "ten_A", competitorId: "cmp_rival0001", subjectIds: ["sub_aaaaaaaa"], status: "read", publishedAt: "2026-11-12", readAt: "2026-11-13T00:00:00.000Z", queuedAt: "2026-11-12T00:00:00.000Z", summary: "Long words", ...over } as never);
    article("a1", {});
    article("a2", { publishedAt: "2026-08-01" });
    article("a3", { status: "failed" });
    article("a4", { competitorId: "cmp_gone0001" });
    article("a5", { publishedAt: null, readAt: "2026-11-20T00:00:00.000Z" });
    article("a6", { tenantId: "ten_B" });
    // Fitted no subject when read, and its topic is the subject's name now: it counts there.
    article("a7", { subjectIds: [], newTopic: "knees" });
    const deps = { db, canUse: async () => true, now: () => NOW };
    const counted = await theirArticlesOn(A, ["sub_aaaaaaaa", "sub_bbbbbbbb"], NOW.getTime(), deps);
    expect(counted).toEqual(
      new Map([
        ["sub_aaaaaaaa", 3],
        ["sub_bbbbbbbb", 0],
      ]),
    );
    // The same number the pick's chip was made from: nothing changed, so nothing drops.
    expect((await competitorSubjectFlags(A, deps))!.sub_aaaaaaaa!.they).toBe(counted!.get("sub_aaaaaaaa"));
    expect(await theirArticlesOn(A, ["sub_aaaaaaaa"], NOW.getTime(), { db, canUse: async () => false })).toBeNull();
  });
});
