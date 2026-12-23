import { describe, expect, it } from "vitest";
import { DEFAULT_FUNNEL, type ContentSlot, type ContentPillar } from "@/lib/types/contentStrategy";
import { entryActionOf, makeRoadmap, ownPages, ownQuestions, repeatingPages, stagesByNeed, weeksFrom, type RepeatPage, type RoadmapInput } from "./roadmap";
import { scoreSlots, slotWhy } from "./scores";

type Slot = RoadmapInput["slots"][number];

function slot(id: string, over: Partial<ContentSlot> = {}): Slot & Pick<ContentSlot, "facts"> {
  return {
    id,
    questionIds: [`q_${id.slice(4)}`],
    stage: "learn",
    kind: "guide",
    pillarId: "pil_aaaaaa01",
    coveredBy: [],
    inProgress: false,
    hub: false,
    scores: { fit: 0, demand: 0, gap: 0, depth: 0, balance: 0, total: 50 },
    facts: { focus: 0, impressions: null, paa: null, theirs: 0, serp: null },
    ...over,
  };
}
const pillar = (id: string, hub: ContentPillar["hub"] = null) => ({ id, hub });
const NOW = new Date("2026-11-26T10:00:00.000Z");

describe("the weeks", () => {
  it("are 12 ISO weeks from the one today falls in", () => {
    const w = weeksFrom(NOW);
    expect(w).toHaveLength(12);
    expect(w[0]).toEqual({ week: "2026-W48", monday: "2026-11-23" });
    expect(w[5]!.week).toBe("2026-W53");
    expect(w[6]!.week).toBe("2027-W01");
  });
});

describe("the roadmap", () => {
  const weeks = weeksFrom(NOW);
  const base: Omit<RoadmapInput, "slots" | "pillars"> = { weeks, perWeek: 1, funnel: DEFAULT_FUNNEL, refreshShare: 0 };

  it("writes the focus pillar's hub first, then its best slots", () => {
    const slots = [slot("slt_aaaaaa01", { scores: { ...slot("x").scores, total: 90 } }), slot("slt_aaaaaa02", { scores: { ...slot("x").scores, total: 10 } }), slot("slt_aaaaaa03", { scores: { ...slot("x").scores, total: 60 } })];
    const { roadmap, blocks } = makeRoadmap({ ...base, slots, pillars: [pillar("pil_aaaaaa01", { kind: "slot", slotId: "slt_aaaaaa02" })] });
    expect(roadmap.slice(0, 3).map((e) => e.slotId)).toEqual(["slt_aaaaaa02", "slt_aaaaaa01", "slt_aaaaaa03"]);
    expect(roadmap[0]).toEqual({ week: "2026-W48", slotId: "slt_aaaaaa02", action: "write" });
    expect(blocks.map((b) => b.month)).toEqual(["2026-11", "2026-12", "2027-01"]);
  });

  it("keeps the funnel mix: half learn, then consider, then choose", () => {
    const slots = [
      ...Array.from({ length: 6 }, (_, i) => slot(`slt_learn0${i}`, { stage: "learn" })),
      ...Array.from({ length: 6 }, (_, i) => slot(`slt_cons0${i}`, { stage: "consider" })),
      ...Array.from({ length: 6 }, (_, i) => slot(`slt_choo0${i}`, { stage: "choose" })),
    ];
    const { roadmap } = makeRoadmap({ ...base, slots, pillars: [pillar("pil_aaaaaa01")] });
    const stage = new Map(slots.map((s) => [s.id, s.stage] as const));
    const mix = roadmap.map((e) => stage.get(e.slotId)!);
    expect(mix.filter((s) => s === "learn")).toHaveLength(6);
    expect(mix.filter((s) => s === "consider")).toHaveLength(4);
    expect(mix.filter((s) => s === "choose")).toHaveLength(2);
    expect(mix.slice(0, 4)).toEqual(["learn", "consider", "choose", "learn"]);
    expect(stagesByNeed({ learn: 0, consider: 0, choose: 0 }, DEFAULT_FUNNEL)[0]).toBe("learn");
  });

  it("fills perWeek entries a week, one per slot, and never a tool page, a video, one in progress or one skipped", () => {
    const slots = [
      ...Array.from({ length: 30 }, (_, i) => slot(`slt_open${String(i).padStart(2, "0")}`)),
      slot("slt_tool0001", { kind: "tool", scores: { ...slot("x").scores, total: 99 } }),
      slot("slt_video001", { kind: "video", scores: { ...slot("x").scores, total: 99 } }),
      slot("slt_busy0001", { inProgress: true, scores: { ...slot("x").scores, total: 99 } }),
      slot("slt_skip0001", { scores: { ...slot("x").scores, total: 99 } }),
    ];
    const { roadmap } = makeRoadmap({ ...base, perWeek: 2, slots, pillars: [pillar("pil_aaaaaa01")], skipped: new Set(["q_skip0001"]) });
    expect(roadmap).toHaveLength(24);
    expect(roadmap.filter((e) => e.week === "2026-W48")).toHaveLength(2);
    expect(new Set(roadmap.map((e) => e.slotId)).size).toBe(24);
    for (const id of ["slt_tool0001", "slt_video001", "slt_busy0001", "slt_skip0001"]) expect(roadmap.some((e) => e.slotId === id)).toBe(false);
  });

  it("gives the refresh share to combines first, then due refreshes, then other refreshes", () => {
    const slots = [
      ...Array.from({ length: 12 }, (_, i) => slot(`slt_open${String(i).padStart(2, "0")}`)),
      slot("slt_refr0001", { kind: "refresh", coveredBy: ["p_plan1"] }),
      slot("slt_refr0002", { kind: "refresh", coveredBy: ["p_plan2"] }),
      slot("slt_comb0001", { kind: "combine", coveredBy: ["p_plan3", "p_plan4"] }),
      slot("slt_comb0002", { kind: "combine", coveredBy: ["p_plan5", "p_plan6"] }),
    ];
    const { roadmap } = makeRoadmap({
      ...base,
      refreshShare: 1 / 3,
      slots,
      pillars: [pillar("pil_aaaaaa01")],
      duePageIds: ["p_plan2"],
      repeatSlotIds: new Set(["slt_comb0002"]),
    });
    const fixes = roadmap.filter((e) => e.action !== "write");
    expect(fixes.map((e) => `${e.action} ${e.slotId}`)).toEqual(["combine slt_comb0002", "combine slt_comb0001", "refresh slt_refr0002", "refresh slt_refr0001"]);
    // About one entry in three, the first one first.
    expect(roadmap[0]!.action).toBe("combine");
    expect(roadmap.slice(0, 6).filter((e) => e.action !== "write")).toHaveLength(2);
  });

  it("leaves out a refresh or combine whose live article's refresh a person skipped in Next up", () => {
    const slots = [
      slot("slt_open0001"),
      slot("slt_refr0001", { kind: "refresh", coveredBy: ["p_plan1"] }),
      slot("slt_refr0002", { kind: "refresh", coveredBy: ["p_plan2"] }),
      slot("slt_comb0001", { kind: "combine", coveredBy: ["p_plan2", "p_plan3"] }),
    ];
    const { roadmap } = makeRoadmap({ ...base, refreshShare: 1, slots, pillars: [pillar("pil_aaaaaa01")], skipped: new Set(["refresh:plan2"]) });
    expect(roadmap.filter((e) => e.action !== "write").map((e) => e.slotId)).toEqual(["slt_refr0001"]);
  });

  it("gives two focus pillars a block when the plan has more than 3, the strongest first", () => {
    const pillars = ["pil_aaaaaa01", "pil_aaaaaa02", "pil_aaaaaa03", "pil_aaaaaa04"].map((id) => pillar(id));
    const slots = pillars.flatMap((p, k) => Array.from({ length: 3 }, (_, i) => slot(`slt_${k}${i}aaaaaa`, { pillarId: p.id, scores: { ...slot("x").scores, total: 10 * (k + 1) } })));
    const { blocks } = makeRoadmap({ ...base, slots, pillars });
    expect(blocks.map((b) => b.pillarIds)).toEqual([
      ["pil_aaaaaa04", "pil_aaaaaa03"],
      ["pil_aaaaaa02", "pil_aaaaaa01"],
      ["pil_aaaaaa04", "pil_aaaaaa03"],
    ]);
  });
});

describe("the scores", () => {
  const scored = (over: Partial<ContentSlot>) => slot("slt_aaaaaa01", over);

  it("takes fit from the questions on the strategy's focus situations", () => {
    const s = scoreSlots([scored({ questionIds: ["q_a", "q_b", "q_c", "q_d"], facts: { focus: 3, impressions: null, paa: null, theirs: 0, serp: null } })], DEFAULT_FUNNEL);
    expect(s.get("slt_aaaaaa01")!.fit).toBe(75);
    const none = scoreSlots([scored({})], DEFAULT_FUNNEL);
    expect(none.get("slt_aaaaaa01")!.fit).toBe(0);
  });

  it("weighs demand against the busiest slot, gap only where nothing live answers it, and depth in a started pillar", () => {
    const slots = [
      slot("slt_aaaaaa01", { facts: { focus: 0, impressions: 1000, paa: null, theirs: 2, serp: null } }),
      slot("slt_aaaaaa02", { facts: { focus: 0, impressions: 30, paa: null, theirs: 2, serp: null }, coveredBy: ["p_plan1"] }),
      slot("slt_aaaaaa03", { facts: { focus: 0, impressions: null, paa: 4, theirs: 0, serp: null } }),
    ];
    const s = scoreSlots(slots, DEFAULT_FUNNEL);
    expect(s.get("slt_aaaaaa01")).toMatchObject({ demand: 100, gap: 70, depth: 33 });
    expect(s.get("slt_aaaaaa02")).toMatchObject({ gap: 0, depth: 0 });
    expect(s.get("slt_aaaaaa02")!.demand).toBeLessThan(60);
    expect(s.get("slt_aaaaaa03")!.demand).toBe(60);
  });

  it("raises the stage the live articles are short of", () => {
    const slots = [slot("slt_aaaaaa01", { stage: "learn", coveredBy: ["p_plan1"] }), slot("slt_aaaaaa02", { stage: "choose" }), slot("slt_aaaaaa03", { stage: "learn" })];
    const s = scoreSlots(slots, DEFAULT_FUNNEL);
    expect(s.get("slt_aaaaaa02")!.balance).toBe(70);
    expect(s.get("slt_aaaaaa03")!.balance).toBe(0);
  });

  it("says why in plain words, from the parts that count", () => {
    const s = { ...slot("slt_aaaaaa01", { questionIds: ["q_a", "q_b"], facts: { focus: 2, impressions: 1200, paa: null, theirs: 3, serp: "same" } }), scores: { fit: 100, demand: 80, gap: 85, depth: 50, balance: 90, total: 80 } };
    expect(slotWhy(s, { name: "Get cited", live: 4 }, DEFAULT_FUNNEL)).toEqual([
      "2 of its 2 questions sit on your focus situations",
      "1,200 Search Console impressions",
      "competitors wrote 3 articles on it in 90 days, and nothing live of yours answers it",
      "it fills Get cited, which has 4 live",
      "you have fewer learn articles than your funnel mix asks for",
      "Google shows the same results for its questions",
    ]);
  });
});

describe("a combine is real only when live articles repeat each other", () => {
  const page = (id: string, primaryRef: string | null, primaryQuestion = ""): RepeatPage => ({ id, primaryRef, primaryQuestion, planId: id.slice(2) });

  it("pairs articles written for the same map question, or with the same main question's words", () => {
    expect(repeatingPages([page("p_a", "q_1"), page("p_b", "q_1")])).toEqual(["p_a", "p_b"]);
    expect(repeatingPages([page("p_a", null, "What is GEO?"), page("p_b", null, "what is GEO")])).toEqual(["p_a", "p_b"]);
  });

  it("never pairs two articles that answer different questions of one slot", () => {
    expect(repeatingPages([page("p_a", "q_1", "How do you measure visibility in ChatGPT?"), page("p_b", "q_2", "How often should a solo founder check?")])).toEqual([]);
    expect(repeatingPages([page("p_a", "q_1")])).toEqual([]);
  });

  it("pairs what Next up's repeat check found by meaning, by their plans", () => {
    const pairs = [{ pages: [{ planId: "a" }, { planId: "c" }] }];
    expect(repeatingPages([page("p_a", "q_1"), page("p_b", "q_2"), page("p_c", "q_3")], pairs)).toEqual(["p_a", "p_c"]);
    // A pair whose other article isn't among these live ones pairs nothing.
    expect(repeatingPages([page("p_a", "q_1"), page("p_b", "q_2")], pairs)).toEqual([]);
  });

  it("gives just the articles that repeat when a third live one answers something else", () => {
    expect(repeatingPages([page("p_x", "q_9"), page("p_a", "q_1"), page("p_b", "q_1")])).toEqual(["p_a", "p_b"]);
  });

  it("counts a repeat only on the slot that holds its question", () => {
    const texts = new Map([
      ["q_1", "What is AI search visibility tracking?"],
      ["q_2", "How does AI visibility tracking differ from rank tracking?"],
      ["q_ctr", "average CTR drop when an AI Overview appears above rank 1"],
    ]);
    const own = ownQuestions(["q_1", "q_2"], (id) => texts.get(id));
    const ctr = ownQuestions(["q_ctr"], (id) => texts.get(id));
    const twins = [page("p_a", "q_1"), page("p_b", "q_2"), page("p_x", "q_ctr")];
    // A pair by meaning: on the slot holding the question it was checking, not on the CTR slot.
    const pairs = [{ question: "What is AI search visibility tracking?", pages: [{ planId: "a" }, { planId: "b" }] }];
    expect(repeatingPages(twins, pairs, own)).toEqual(["p_a", "p_b"]);
    expect(repeatingPages(twins, pairs, ctr)).toEqual([]);
    // With no question it was checking, a pair counts where both articles' main questions are.
    expect(repeatingPages(twins, [{ pages: pairs[0]!.pages }], own)).toEqual(["p_a", "p_b"]);
    expect(repeatingPages(twins, [{ pages: pairs[0]!.pages }], ctr)).toEqual([]);
    // The same main question repeats only on that question's slot.
    expect(repeatingPages([page("p_a", "q_1"), page("p_c", "q_1")], [], own)).toEqual(["p_a", "p_c"]);
    expect(repeatingPages([page("p_a", "q_1"), page("p_c", "q_1")], [], ctr)).toEqual([]);
    expect(repeatingPages([page("p_a", null, "what is AI search visibility tracking"), page("p_c", null, "What is AI search visibility tracking?")], [], ctr)).toEqual([]);
  });

  it("reads a slot as before when none of its questions' words came back", () => {
    expect(ownQuestions(["q_1"], () => undefined)).toBeUndefined();
    const pairs = [{ question: "Something else entirely", pages: [{ planId: "a" }, { planId: "b" }] }];
    expect(repeatingPages([page("p_a", "q_7"), page("p_b", "q_8")], pairs, undefined)).toEqual(["p_a", "p_b"]);
  });

  it("refreshes a slot's own article, else any of them", () => {
    const here = ownQuestions(["q_ctr"], () => "average CTR drop when an AI Overview appears above rank 1");
    const pages = [page("p_a", "q_1"), page("p_b", "q_2"), page("p_x", "q_ctr")];
    expect(ownPages(pages, here).map((p) => p.id)).toEqual(["p_x"]);
    expect(ownPages(pages.slice(0, 2), here).map((p) => p.id)).toEqual(["p_a", "p_b"]);
    expect(ownPages(pages, undefined).map((p) => p.id)).toEqual(["p_a", "p_b", "p_x"]);
  });

  it("leaves out a repeat that isn't the slot's when its own article was written for other words", () => {
    const here = ownQuestions(["q_ctr"], () => "average CTR drop when an AI Overview appears above rank 1");
    // The CTR slot's own article was written for other words, and an old plan stored the tracking pair beside it.
    const pages = [page("p_x", "q_clicks"), page("p_a", "q_1"), page("p_b", "q_2")];
    const pairs = [{ question: "What is AI search visibility tracking?", pages: [{ planId: "a" }, { planId: "b" }] }];
    expect(ownPages(pages, here, pairs).map((p) => p.id)).toEqual(["p_x"]);
    // Written for the same map question, they repeat with no pair at all.
    expect(ownPages([page("p_a", "q_1"), page("p_x", "q_clicks"), page("p_c", "q_1")], here).map((p) => p.id)).toEqual(["p_x"]);
    // Articles that don't repeat each other all stay, and so does a repeat with nothing beside it.
    expect(ownPages(pages, here).map((p) => p.id)).toEqual(["p_x", "p_a", "p_b"]);
    expect(ownPages(pages.slice(1), here, pairs).map((p) => p.id)).toEqual(["p_a", "p_b"]);
    // The slot's questions not read: all of them, as before.
    expect(ownPages(pages, undefined, pairs).map((p) => p.id)).toEqual(["p_x", "p_a", "p_b"]);
  });

  it("puts a combine on the roadmap only for a combine slot; other covered slots refresh or rest", () => {
    expect(entryActionOf({ coveredBy: ["p_a", "p_b"], kind: "combine" })).toBe("combine");
    expect(entryActionOf({ coveredBy: ["p_a", "p_b"], kind: "refresh" })).toBe("refresh");
    expect(entryActionOf({ coveredBy: ["p_a", "p_b"], kind: "guide" })).toBeNull();
    expect(entryActionOf({ coveredBy: ["p_a"], kind: "refresh" })).toBe("refresh");
    expect(entryActionOf({ coveredBy: [], kind: "guide" })).toBe("write");
  });
});
