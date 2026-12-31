import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOOP_RULES } from "@/lib/loops/registry";
import { LOOP_DAYS, picksTtlAt } from "@/lib/tenant/loops";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { PICK_PLACES, type PickPlace } from "@/lib/types/loopPicks";
import { answerQuietOffer, countFollowUpPick, forgetPicks, keepPick, keepQuietAnswer, pickHash, readKept, readPicks, readQuietAnswers, sayNo, startAgain } from "./keep";

// Keeping what people pick (PICKS_KEPT_ENABLED). Made-up brands Hearth and Lumen.
const hearth: TenantContext = { tenantId: "ten_hearth", region: "eu", source: "idtoken", userId: "usr_h", role: "admin", email: "admin@example.com" };
const lumen: TenantContext = { tenantId: "ten_lumen", region: "eu", source: "idtoken", userId: "usr_l", role: "admin" };
const day = (n: number) => new Date(Date.UTC(2026, 11, n, 9));
const task = (n: number) => pickHash("task", String(n));

beforeEach(() => vi.stubEnv("PICKS_KEPT_ENABLED", "true"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Everything logged, an error's own words included (JSON alone turns an error into {}). */
const logged = (warn: { mock: { calls: unknown[][] } }) => warn.mock.calls.flat().map((a) => `${String(a)} ${JSON.stringify(a)}`).join("\n");

/** One choice that fits each place. */
const FITS: { [P in PickPlace]: { situation: string; pick: Record<string, unknown> } } = {
  work_measure_kind: { situation: "legal", pick: { offered: "done", picked: "moves", piece: task(1) } },
  image_style_pick: { situation: "linkedin", pick: { offered: "headline_card", picked: "paper_collage", piece: task(1) } },
  image_style_suggestion: { situation: "brand", pick: { offered: { default: "line_art", channels: { x: "data_story" } }, picked: "dismissed" } },
  lifecycle_lines: { situation: pickHash("lcj_1", "itm_1"), pick: { picked: "swapped" } },
  data_signals: { situation: "rising_search", pick: { picked: "planned", numbers: { searchImpressions: 90, searchClicks: 4 }, before: { searchImpressions: 30 } } },
  refresh_due: { situation: "old_figure", pick: { picked: "nothing", piece: task(1) } },
};
const PLACES = Object.keys(PICK_PLACES) as PickPlace[];

describe("keeping what people pick", () => {
  it("keeps one that fits in every place, with the day and never the time, and lets it go 400 days on", async () => {
    for (const place of PLACES) {
      const db = new FakeFirestore();
      const { situation, pick } = FITS[place];
      expect(await keepPick(hearth, place, situation as never, pick as never, { db, now: day(3) }), place).toBe(true);
      const id = `lp:ten_hearth:${place}:${situation}`;
      expect(db.raw(LOOP_DAYS, id), place).toEqual({ tenantId: "ten_hearth", ttlAt: picksTtlAt(day(3)), d: { picks: [{ ...pick, on: "2026-12-03" }] } });
      expect(await readPicks(hearth, place, [situation] as never, db)).toEqual([[{ ...pick, on: "2026-12-03" }]]);
    }
    // Midnight, whatever the hour of the choice: a time to the second would lead to the decision it came from.
    for (const at of [day(3), new Date("2026-12-03T23:59:59.999Z")]) expect(picksTtlAt(at)).toEqual(new Date("2028-01-07T00:00:00.000Z"));
  });

  it("refuses free text and unknown fields in every place, and never logs them", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const db = new FakeFirestore();
    const words = "how much does Sam Rivers charge";
    for (const place of PLACES) {
      const { situation, pick } = FITS[place];
      // Every field in turn holding words, an extra field holding them, and the situation itself.
      for (const k of Object.keys(pick)) expect(await keepPick(hearth, place, situation as never, { ...pick, [k]: words } as never, { db }), `${place}.${k}`).toBe(false);
      expect(await keepPick(hearth, place, situation as never, { ...pick, note: words } as never, { db }), place).toBe(false);
      expect(await keepPick(hearth, place, words as never, pick as never, { db }), place).toBe(false);
    }
    // Nor a number by any name but Search Console's own, another connection's included.
    for (const name of [words, "ga4Sessions"]) expect(await keepPick(hearth, "data_signals", "rising_search", { picked: "planned", numbers: { [name]: 3 } as never, before: null }, { db }), name).toBe(false);
    expect(db.dump(LOOP_DAYS)).toEqual([]);
    expect(logged(warn)).toContain("didn't fit its shape");
    expect(logged(warn)).not.toContain("Sam");
  });

  it("keeps the newest choices of a situation, one for each thing chosen for", async () => {
    const db = new FakeFirestore();
    for (let i = 1; i <= LOOP_RULES.picksKept + 2; i++) await keepPick(hearth, "work_measure_kind", "runs", { offered: "runs_better", picked: "done", piece: task(i) }, { db, now: day(i) });
    const [first] = await readPicks(hearth, "work_measure_kind", ["runs"], db);
    expect(first!.map((p) => p.piece)).toEqual(Array.from({ length: LOOP_RULES.picksKept }, (_, i) => task(i + 3)));
    // Task 5 chosen again: its newer choice is the last, and it is there once.
    await keepPick(hearth, "work_measure_kind", "runs", { offered: "runs_better", picked: "used", piece: task(5) }, { db, now: day(20) });
    const [again] = await readPicks(hearth, "work_measure_kind", ["runs"], db);
    expect(again).toHaveLength(LOOP_RULES.picksKept);
    expect(again!.filter((p) => p.piece === task(5))).toEqual([{ offered: "runs_better", picked: "used", piece: task(5), on: "2026-12-20" }]);
    expect(again!.at(-1)!.piece).toBe(task(5));
  });

  it("keeps the newest 60 of a suggestion from collected numbers, as a cut off needs the spread", async () => {
    const db = new FakeFirestore();
    for (let i = 1; i <= 62; i++) await keepPick(hearth, "data_signals", "rising_search", { picked: "dismissed", numbers: { searchImpressions: i }, before: null }, { db, now: day(1) });
    const [kept] = await readPicks(hearth, "data_signals", ["rising_search"], db);
    expect(kept!.map((p) => p.numbers.searchImpressions)).toEqual(Array.from({ length: 60 }, (_, i) => i + 3));
  });

  it("keeps a default only in place of a choice for the same thing, and one a person made either way", async () => {
    const db = new FakeFirestore();
    const pick = (n: number, picked: string, onlyReplaces?: boolean) =>
      keepPick(hearth, "image_style_pick", "x", { offered: "line_art", picked, piece: task(n) } as never, { db, now: day(n) }, onlyReplaces === undefined ? undefined : { onlyReplaces });
    expect(await pick(1, "line_art", true)).toBe(false);
    expect(db.dump(LOOP_DAYS)).toEqual([]);
    expect(await pick(1, "soft_3d", false)).toBe(true);
    expect(await pick(2, "soft_3d")).toBe(true);
    expect(await pick(3, "line_art", true)).toBe(false);
    expect(await pick(1, "line_art", true)).toBe(true);
    const [kept] = await readPicks(hearth, "image_style_pick", ["x"], db);
    expect(kept!.map((p) => [p.piece, p.picked])).toEqual([[task(2), "soft_3d"], [task(1), "line_art"]]);
    // A default that says what is kept already isn't a new choice: that one keeps its day and its place.
    const again = { offered: "line_art", picked: "soft_3d", piece: task(2) } as const;
    expect(await keepPick(hearth, "image_style_pick", "x", again, { db, now: day(9) }, { onlyReplaces: true })).toBe(false);
    expect(await readPicks(hearth, "image_style_pick", ["x"], db)).toEqual([kept]);
    expect(kept![0]!.on).toBe("2026-12-02");
  });

  it("lets two choices at once both land", async () => {
    const db = new FakeFirestore();
    await Promise.all([1, 2, 3, 4].map((n) => keepPick(hearth, "work_measure_kind", "idea", { offered: "moves", picked: "used", piece: task(n) }, { db, now: day(n) })));
    const [kept] = await readPicks(hearth, "work_measure_kind", ["idea"], db);
    expect(kept!.map((p) => p.piece).sort()).toEqual([1, 2, 3, 4].map(task).sort());
  });

  it("keeps nothing with the switch off, and never shows another brand's choices", async () => {
    const db = new FakeFirestore();
    await keepPick(lumen, "work_measure_kind", "legal", { offered: "done", picked: "moves", piece: task(1) }, { db });
    expect(await readPicks(hearth, "work_measure_kind", ["legal"], db)).toEqual([[]]);
    vi.stubEnv("PICKS_KEPT_ENABLED", "");
    expect(await keepPick(hearth, "work_measure_kind", "legal", { offered: "done", picked: "moves", piece: task(1) }, { db })).toBe(false);
    expect(await countFollowUpPick(hearth, { stage: "opt_ab12cd34", due: "quiet", days: 15, pick: "dismissed" }, { db })).toBe(false);
    expect(db.dump(LOOP_DAYS)).toHaveLength(1);
  });

  it("never throws when the write fails, and logs no choice", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const broken = new FakeFirestore();
    broken.runTransaction = (async () => {
      throw new Error("lines about Sam Rivers");
    }) as never;
    expect(await keepPick(hearth, "work_measure_kind", "legal", { offered: "done", picked: "moves", piece: task(1) }, { db: broken })).toBe(false);
    const down = failingFirestore(new FakeFirestore(), { collections: [LOOP_DAYS] });
    expect(await countFollowUpPick(hearth, { stage: "opt_ab12cd34", due: "quiet", days: 15, pick: "dismissed" }, { db: down })).toBe(false);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(logged(warn)).not.toMatch(/Sam|opt_|lp:/);
  });

  it("drops a stored choice that no longer fits, and keeps the rest", async () => {
    const db = new FakeFirestore();
    const good = { offered: "done", picked: "moves", piece: task(1), on: "2026-12-01" };
    db.seed(LOOP_DAYS, "lp:ten_hearth:work_measure_kind:legal", { tenantId: "ten_hearth", d: { picks: [{ offered: "gone", picked: "moves", piece: task(2), on: "2026-12-01" }, good, "x"] } });
    expect(await readPicks(hearth, "work_measure_kind", ["legal"], db)).toEqual([[good]]);
  });
});

describe("saying no to what the choices suggest", () => {
  it("keeps the day beside the choices, through the next choice, and moves nothing else", async () => {
    const db = new FakeFirestore();
    const pick = (n: number) => keepPick(hearth, "image_style_pick", "linkedin", { offered: "line_art", picked: "soft_3d", piece: task(n) }, { db, now: day(n) });
    await pick(1);
    await pick(2);
    await sayNo(hearth, "image_style_pick", "linkedin", { db, now: day(9) });
    const id = "lp:ten_hearth:image_style_pick:linkedin";
    const choice = (n: number) => ({ offered: "line_art", picked: "soft_3d", piece: task(n), on: `2026-12-0${n}` });
    // Gone 400 days after the last choice still, not after the no.
    expect(db.raw(LOOP_DAYS, id)).toEqual({ tenantId: "ten_hearth", ttlAt: picksTtlAt(day(2)), d: { picks: [choice(1), choice(2)], saidNo: "2026-12-09" } });
    // Answers weren't counted yet when it was said, so the ones on a later day are what came after it.
    expect((await readKept(hearth, "image_style_pick", ["linkedin"], db))[0]).toMatchObject({ answers: 2, sinceNo: 0 });
    await keepPick(hearth, "image_style_pick", "linkedin", { offered: "line_art", picked: "soft_3d", piece: task(3) }, { db, now: day(10) });
    expect(await readKept(hearth, "image_style_pick", ["linkedin", "x"], db)).toEqual([
      { picks: [choice(1), choice(2), { ...choice(3), on: "2026-12-10" }], saidNo: "2026-12-09", answers: 3, sinceNo: 1, sinceChange: 3 },
      { picks: [], saidNo: null, answers: 0, sinceNo: 0, sinceChange: 0 },
    ]);
  });

  it("has nothing to hold back with no choices kept, and never reaches another brand's", async () => {
    const db = new FakeFirestore();
    await keepPick(lumen, "image_style_pick", "x", { offered: null, picked: "soft_3d", piece: task(1) }, { db, now: day(1) });
    const theirs = db.dump(LOOP_DAYS);
    await sayNo(hearth, "image_style_pick", "x", { db, now: day(2) });
    expect(db.dump(LOOP_DAYS)).toEqual(theirs);
  });

  it("throws when it can't be saved, as a person pressed a button for it, and on a situation no list has", async () => {
    const down = failingFirestore(new FakeFirestore(), { collections: [LOOP_DAYS] });
    await expect(sayNo(hearth, "image_style_pick", "x", { db: down })).rejects.toThrow();
    await expect(sayNo(hearth, "image_style_pick", "Sam Rivers" as never, { db: new FakeFirestore() })).rejects.toThrow();
  });

  it("reads a day that isn't one as no answer", async () => {
    const db = new FakeFirestore();
    db.seed(LOOP_DAYS, "lp:ten_hearth:lifecycle_lines:0123456789ab", { tenantId: "ten_hearth", d: { picks: [{ picked: "kept", on: "2026-12-01" }], saidNo: "soon" } });
    expect(await readKept(hearth, "lifecycle_lines", ["0123456789ab"], db)).toEqual([{ picks: [{ picked: "kept", on: "2026-12-01" }], saidNo: null, answers: 1, sinceNo: 1, sinceChange: 1 }]);
  });
});

describe("answers to quiet follow-ups, in order (RULE_RESULTS_KEPT_ENABLED)", () => {
  beforeEach(() => vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "true"));

  it("keeps the newest 50 and how many there have been, two at once included", async () => {
    const db = new FakeFirestore();
    for (let i = 1; i <= 51; i++) await keepQuietAnswer(hearth, { days: i, pick: "dismissed" }, { db, now: day(1) });
    await Promise.all([200, 14].map((days) => keepQuietAnswer(hearth, { days, pick: "followed_up" }, { db, now: day(2) })));
    const { picks, answers } = await readQuietAnswers(hearth, db);
    expect(picks).toHaveLength(LOOP_RULES.quietAnswersKept);
    expect(picks[0]).toEqual({ days: 4, picked: "dismissed" });
    // Anything over 90 days counts as 90.
    expect(picks.slice(-2).map((p) => p.days).sort()).toEqual([14, 90]);
    expect(answers).toBe(53);
    expect(await readQuietAnswers(lumen, db)).toEqual({ picks: [], answers: 0, saidNo: null, sinceNo: 0, sinceChange: 0 });
  });

  it("refuses days that aren't a whole number, never throws, and keeps nothing with either switch off", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const db = new FakeFirestore();
    for (const days of [-1, 2.5, Number.NaN]) expect(await keepQuietAnswer(hearth, { days, pick: "dismissed" }, { db })).toBe(false);
    expect(await keepQuietAnswer(hearth, { days: 15, pick: "Sam" as never }, { db })).toBe(false);
    expect(await keepQuietAnswer(hearth, { days: 15, pick: "dismissed" }, { db: failingFirestore(db, { collections: [LOOP_DAYS] }) })).toBe(false);
    expect(logged(warn)).not.toMatch(/Sam|lp:/);
    for (const off of ["PICKS_KEPT_ENABLED", "RULE_RESULTS_KEPT_ENABLED"]) {
      vi.stubEnv(off, "");
      expect(await keepQuietAnswer(hearth, { days: 15, pick: "dismissed" }, { db }), off).toBe(false);
      vi.stubEnv(off, "true");
    }
    expect(db.dump(LOOP_DAYS)).toEqual([]);
  });
});

describe("how many answers a rule has had (RULE_RESULTS_KEPT_ENABLED)", () => {
  const ID = "lp:ten_hearth:data_signals:rising_search";
  const answer = (db: FakeFirestore, n: number) => keepPick(hearth, "data_signals", "rising_search", { picked: "dismissed", numbers: { searchImpressions: n }, before: null }, { db, now: day(1) });
  const counts = async (db: FakeFirestore) => {
    const [k] = await readKept(hearth, "data_signals", ["rising_search"], db);
    return [k!.answers, k!.sinceNo];
  };
  beforeEach(() => vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "true"));

  it("goes on past what is kept, and counts what came after the last no", async () => {
    const db = new FakeFirestore();
    for (let i = 1; i <= 65; i++) await answer(db, i);
    expect(await counts(db)).toEqual([65, 65]);
    await sayNo(hearth, "data_signals", "rising_search", { db, now: day(2) });
    expect(await counts(db)).toEqual([65, 0]);
    await answer(db, 66);
    expect(await counts(db)).toEqual([66, 1]);
    expect(db.raw(LOOP_DAYS, ID)).toMatchObject({ d: { n: 66, nAtNo: 65, saidNo: "2026-12-02" } });
  });

  it("starts the count again when what the answers suggest changes, and an earlier no is over", async () => {
    const db = new FakeFirestore();
    const kept = async () => (await readKept(hearth, "data_signals", ["rising_search"], db))[0]!;
    for (let i = 1; i <= 3; i++) await answer(db, i);
    await sayNo(hearth, "data_signals", "rising_search", { db, now: day(2) });
    await startAgain(hearth, "data_signals", "rising_search", { db, now: day(3) });
    expect(await kept()).toMatchObject({ answers: 3, saidNo: null, sinceChange: 0 });
    // The answers stay, and go on the day they were going to.
    expect(db.raw(LOOP_DAYS, ID)).toMatchObject({ ttlAt: picksTtlAt(day(1)), d: { n: 3, nAtChange: 3 } });
    await answer(db, 4);
    await sayNo(hearth, "data_signals", "rising_search", { db, now: day(4) });
    await answer(db, 5);
    expect(await kept()).toMatchObject({ answers: 5, saidNo: "2026-12-04", sinceNo: 1, sinceChange: 2 });
    expect((await kept()).picks).toHaveLength(5);
    // None kept: every answer from here on is a new one.
    await startAgain(hearth, "data_signals", "losing_page", { db, now: day(3) });
    expect(db.dump(LOOP_DAYS)).toHaveLength(1);
    await expect(startAgain(hearth, "data_signals", "rising_search", { db: failingFirestore(db, { collections: [LOOP_DAYS] }) })).rejects.toThrow();
  });

  it("counts an answer given again for the same thing once after a no or a change, and never twice", async () => {
    const db = new FakeFirestore();
    const about = (i: number) => keepPick(hearth, "refresh_due", "old_figure", { picked: "nothing", piece: pickHash(`plan_${i}`) }, { db, now: day(1) });
    const kept = async () => (await readKept(hearth, "refresh_due", ["old_figure"], db))[0]!;
    for (let i = 1; i <= 4; i++) await about(i);
    await about(4);
    expect(await kept()).toMatchObject({ answers: 4, sinceNo: 4, sinceChange: 4 });
    await startAgain(hearth, "refresh_due", "old_figure", { db, now: day(2) });
    await about(1);
    await about(1);
    expect(await kept()).toMatchObject({ answers: 4, sinceChange: 1 });
    await sayNo(hearth, "refresh_due", "old_figure", { db, now: day(3) });
    await about(1);
    await about(5);
    expect(await kept()).toMatchObject({ answers: 5, sinceNo: 2, sinceChange: 2 });
    for (const i of [2, 3, 4, 5]) await about(i);
    expect(await kept()).toMatchObject({ answers: 5, sinceNo: 5, sinceChange: 5 });
    // Past what is kept, an article answered long ago is a new one again.
    for (let i = 6; i <= 30; i++) await about(i);
    await about(1);
    expect(await kept()).toMatchObject({ answers: 31, sinceNo: 31, sinceChange: 31 });
  });

  it("does the same for quiet investors' answers", async () => {
    const db = new FakeFirestore();
    const say = (days: number) => keepQuietAnswer(hearth, { days, pick: "dismissed" }, { db, now: day(1) });
    await say(15);
    await say(16);
    await answerQuietOffer(hearth, "change", { db, now: day(2) });
    await say(22);
    await answerQuietOffer(hearth, "no", { db, now: day(3) });
    expect(await readQuietAnswers(hearth, db)).toEqual({ picks: [15, 16, 22].map((days) => ({ days, picked: "dismissed" })), answers: 3, saidNo: "2026-12-03", sinceNo: 0, sinceChange: 1 });
    await answerQuietOffer(lumen, "no", { db, now: day(3) });
    expect(db.dump(LOOP_DAYS)).toHaveLength(1);
  });

  it("counts two answers at once, both of them", async () => {
    const db = new FakeFirestore();
    await Promise.all([1, 2, 3].map((n) => answer(db, n)));
    expect(await counts(db)).toEqual([3, 3]);
  });

  it("starts an older record from the answers it kept, and an answer changed on one thing counts once", async () => {
    const db = new FakeFirestore();
    const pick = (n: number, picked: string) => keepPick(hearth, "image_style_pick", "x", { offered: "line_art", picked, piece: task(n) } as never, { db, now: day(n) });
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "");
    await pick(1, "soft_3d");
    await pick(2, "soft_3d");
    expect(db.raw(LOOP_DAYS, "lp:ten_hearth:image_style_pick:x")).not.toHaveProperty("d.n");
    vi.stubEnv("RULE_RESULTS_KEPT_ENABLED", "true");
    await pick(3, "soft_3d");
    await pick(3, "line_art");
    await pick(1, "line_art");
    expect(db.raw(LOOP_DAYS, "lp:ten_hearth:image_style_pick:x")).toHaveProperty("d.n", 3);
  });

  it("goes with the answers when what they came from is erased", async () => {
    const db = new FakeFirestore();
    await answer(db, 1);
    await forgetPicks(hearth, "data_signals", ["rising_search"], db);
    expect(db.raw(LOOP_DAYS, ID)).toBeUndefined();
    expect(await counts(db)).toEqual([0, 0]);
  });

  it("reads a count that isn't one from what is kept", async () => {
    const db = new FakeFirestore();
    db.seed(LOOP_DAYS, ID, { tenantId: "ten_hearth", d: { picks: [{ picked: "dismissed", numbers: {}, before: null, on: "2026-12-01" }], n: -4, nAtNo: "x" } });
    expect(await counts(db)).toEqual([1, 1]);
  });
});

describe("counting investor follow-ups", () => {
  it("adds one by stage and quiet days, with nothing that says whose or when", async () => {
    const db = new FakeFirestore();
    const at = { db, now: day(4) };
    await countFollowUpPick(hearth, { stage: "opt_ab12cd34", due: "quiet", days: 15, pick: "dismissed" }, at);
    await countFollowUpPick(hearth, { stage: "opt_ab12cd34", due: "quiet", days: 15, pick: "dismissed" }, at);
    await countFollowUpPick(hearth, { stage: "opt_ab12cd34", due: "quiet", days: 400, pick: "followed_up" }, at);
    await countFollowUpPick(hearth, { stage: "opt_zz99yy88", due: "next_step", days: 0, pick: "followed_up" }, at);
    expect(db.raw(LOOP_DAYS, "lp:ten_hearth:investor_quiet:counts")).toEqual({
      tenantId: "ten_hearth",
      // The start of a month: even the day a count goes would lead to the follow-up decided 400 days before.
      ttlAt: new Date("2028-01-01T00:00:00.000Z"),
      d: { n: { opt_ab12cd34: { quiet: { d15: { dismissed: 2 }, d90: { followed_up: 1 } } }, opt_zz99yy88: { next_step: { d0: { followed_up: 1 } } } } },
    });
  });

  it("refuses a stage that isn't an option id, and days that aren't a whole number", async () => {
    const db = new FakeFirestore();
    expect(await countFollowUpPick(hearth, { stage: "First meeting with Fernhill", due: "quiet", days: 15, pick: "dismissed" }, { db })).toBe(false);
    expect(await countFollowUpPick(hearth, { stage: "opt_ab12cd34", due: "quiet", days: -1, pick: "dismissed" }, { db })).toBe(false);
    expect(await countFollowUpPick(hearth, { stage: "opt_ab12cd34", due: "quiet", days: 1.5, pick: "dismissed" }, { db })).toBe(false);
    expect(db.dump(LOOP_DAYS)).toEqual([]);
  });
});
