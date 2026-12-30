import { describe, expect, it } from "vitest";
import { LOOP_RULES } from "../registry";
import { cutoffLadder, cutoffOffer, mostOf, stillShown, type AnswersSince, type CutoffAnswer } from "./cutoff";

/** What a team's answers say about YouGrow's own numbers (Work task 53). Every answer here is made up. */

const OWN = 50;
/** `n` answers at one number, `yes` of them used. */
const at = (number: number, n: number, yes = 0): CutoffAnswer[] => Array.from({ length: n }, (_, i) => ({ at: number, used: i < yes }));
const all = (answers: readonly unknown[], over: Partial<AnswersSince> = {}): AnswersSince => ({ saidNo: null, sinceNo: answers.length, sinceChange: answers.length, ...over });
const offer = (answers: CutoffAnswer[], now = OWN, over: Partial<AnswersSince> = {}) => cutoffOffer(answers, all(answers, over), OWN, now);

/** The mockup's answers: 15 of 16 below 200 dismissed, 4 of 6 from 200 up used. */
const CLEAR = [...at(60, 8), ...at(120, 8, 1), ...at(300, 6, 4)];

describe("a number for a rule, from what a team did with its suggestions", () => {
  it("offers the lowest number nearly everything below was dismissed under", () => {
    expect(offer([...at(60, 11), ...at(300, 9, 5)])).toEqual({ from: 50, to: 100, below: { of: 11, dismissed: 11 }, above: { of: 9, used: 5 } });
    // Too few used from 100 up, so the next one is tried.
    expect(offer([...at(60, 5), ...at(120, 10), ...at(300, 5, 3)])).toEqual({ from: 50, to: 200, below: { of: 15, dismissed: 15 }, above: { of: 5, used: 3 } });
  });

  it("says nothing with too few answers, or with none on one side", () => {
    const enough = [...at(60, 12), ...at(300, 8, 6)];
    expect(offer(enough)).not.toBeNull();
    expect(offer(enough.slice(1))).toBeNull();
    expect(offer(at(60, 40))).toBeNull();
    expect(offer(at(300, 40, 40))).toBeNull();
    expect(offer([...at(60, 9), ...at(300, 11, 11)])).toBeNull();
    expect(offer([...at(60, 26), ...at(300, 4, 4)])).toBeNull();
  });

  it("says nothing when what was used has nothing to do with the number", () => {
    expect(offer([...at(60, 10, 5), ...at(300, 10, 5)])).toBeNull();
    // 2 of 12 below were used: more than 1 in 10.
    expect(offer([...at(60, 12, 2), ...at(300, 8, 6)])).toBeNull();
    // Nearly everything dismissed, whatever its number.
    expect(offer([...at(60, 12), ...at(300, 8, 3)])).toBeNull();
  });

  it("looks after 20 answers and then every 10, at the newest 50", () => {
    expect(offer(CLEAR)).toBeNull();
    // 22 answers are read as they were at 20: the last two, both used, aren't seen until 30.
    const later = [...at(60, 12), ...at(300, 8, 4), ...at(60, 2, 2)];
    expect(offer(later)?.below).toEqual({ of: 12, dismissed: 12 });
    expect(offer([...later, ...at(300, 7, 4)])?.below).toEqual({ of: 12, dismissed: 12 });
    expect(offer([...later, ...at(300, 8, 4)])).toBeNull();
    // Ten old answers that were all used are past the newest 50.
    expect(offer([...at(60, 10, 10), ...at(60, 30), ...at(300, 20, 12)])).toMatchObject({ to: 100, below: { of: 30, dismissed: 30 } });
  });

  it("rests after Keep until 10 more answers", () => {
    const answers = [...at(60, 20), ...at(300, 10, 8)];
    expect(offer(answers, OWN, { saidNo: "2027-01-10", sinceNo: 9 })).toBeNull();
    expect(offer(answers, OWN, { saidNo: "2027-01-10", sinceNo: 10 })).toMatchObject({ to: 100 });
  });

  it("counts only answers since the number last changed, up or back", () => {
    const old = [...at(60, 30), ...at(120, 4), ...at(300, 4), ...at(900, 6, 5)];
    // Counting them all, 38 of 38 below 400 were dismissed. From 200 up it is only 4.
    expect(offer(old, 200, { sinceChange: 20 })).toBeNull();
    const fresh = [...old, ...at(300, 10), ...at(900, 4, 3)];
    expect(offer(fresh, 200, { sinceChange: 14 })).toBeNull();
    expect(offer([...fresh, ...at(900, 6, 3)], 200, { sinceChange: 20 })).toMatchObject({ from: 200, to: 400, below: { of: 10, dismissed: 10 } });
    // Put back to YouGrow's own: the answers that had moved it don't ask for it again.
    const putBack = [...at(60, 22), ...at(300, 8, 5), ...at(60, 4, 2), ...at(300, 16, 8)];
    expect(offer(putBack)).toMatchObject({ to: 100 });
    expect(offer(putBack, OWN, { sinceChange: 20 })).toBeNull();
    // 8 times is the most there is.
    expect(offer([...at(500, 20), ...at(2000, 20, 20)], 400)).toBeNull();
  });

  it("comes back down one step once the smaller ones still shown are used", () => {
    const before = at(120, 25);
    const after = (yes: number) => [...before, ...at(300, 15, 9), ...at(150, 5, yes)];
    expect(offer(after(3), 200, { sinceChange: 20 })).toEqual({ from: 200, to: 100, below: { of: 5, dismissed: 2 }, above: null });
    expect(offer(after(2), 200, { sinceChange: 20 })).toBeNull();
    // Ones used before the number changed say nothing about it now.
    expect(offer([...at(150, 20, 20), ...at(300, 20, 12)], 200, { sinceChange: 20 })).toBeNull();
    // From the first step it comes back to YouGrow's own.
    expect(offer([...at(300, 15, 9), ...at(60, 5, 4)], 100)).toMatchObject({ from: 100, to: OWN });
    // One used among those far below isn't a reason to come one step down.
    expect(offer([...before, ...at(300, 15, 9), ...at(60, 5, 5)], 200, { sinceChange: 20 })).toBeNull();
  });

  it("tries only 2, 4 and 8 times YouGrow's own", () => {
    expect(cutoffLadder(20)).toEqual([20, 40, 80, 160]);
  });
});

describe("8 of the last 10", () => {
  const yes = (n: number, of: number) => Array.from({ length: of }, (_, i) => i < n);
  const need = { of: 10, hits: 8 };
  it("counts the newest ten, all since the last change", () => {
    expect(mostOf(yes(7, 10), all(yes(7, 10)), need)).toBeNull();
    expect(mostOf(yes(8, 10), all(yes(8, 10)), need)).toEqual({ hits: 8, of: 10 });
    expect(mostOf(yes(9, 9), all(yes(9, 9)), need)).toBeNull();
    expect(mostOf([...yes(0, 20), ...yes(8, 10)], all(yes(0, 30)), need)).toEqual({ hits: 8, of: 10 });
    expect(mostOf(yes(20, 20), all(yes(20, 20), { sinceChange: 9 }), need)).toBeNull();
    expect(mostOf(yes(20, 20), all(yes(20, 20), { saidNo: "2027-01-10", sinceNo: 9 }), need)).toBeNull();
  });
});

describe("the smaller ones that still show", () => {
  it("is the same 1 in 5 every time", () => {
    const ids = Array.from({ length: 5000 }, (_, i) => `dsg_${(i * 2_654_435_761).toString(16).padStart(24, "0").slice(-24)}`);
    const shown = ids.filter(stillShown);
    expect(shown.length / ids.length).toBeGreaterThan(0.17);
    expect(shown.length / ids.length).toBeLessThan(0.23);
    expect(ids.filter(stillShown)).toEqual(shown);
    expect(stillShown("not an id")).toBe(false);
  });
});

describe("how often it is wrong, over made up teams", () => {
  /** A fixed run of numbers from 0 to 1, so the same teams answer every time. */
  const random = (seed: number) => {
    let s = seed;
    return () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
  };
  const TEAMS = 2000;
  /** The share of teams offered another number within `total` answers. */
  function offered(total: number, uses: (n: number) => number): number {
    const next = random(53);
    let hit = 0;
    for (let team = 0; team < TEAMS; team++) {
      const answers: CutoffAnswer[] = [];
      for (let i = 1; i <= total; i++) {
        // Most searches sit just over YouGrow's number, a few far above it.
        const number = OWN * Math.exp(-Math.log(1 - next()));
        answers.push({ at: number, used: next() < uses(number) });
        if (i >= LOOP_RULES.cutoffLooks.first && i % LOOP_RULES.cutoffLooks.every === 0 && offer(answers.slice(-LOOP_RULES.signalPicksKept), OWN, { sinceChange: i })) {
          hit += 1;
          break;
        }
      }
    }
    return hit / TEAMS;
  }

  it("offers a team whose answers have nothing to do with the number another one at most 1 time in 20", () => {
    for (const share of [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8]) expect(offered(150, () => share), `used ${share * 100}%`).toBeLessThanOrEqual(0.05);
  });

  it("finds a clear pattern within 50 answers most of the time", () => {
    expect(offered(50, (n) => (n < 100 ? 0.05 : 0.7))).toBeGreaterThan(0.85);
  });

  it("rarely questions a reason to refresh that is right 7 times in 10", () => {
    const next = random(7);
    let hit = 0;
    for (let team = 0; team < TEAMS; team++) {
      const nothing: boolean[] = [];
      for (let i = 1; i <= 40; i++) {
        nothing.push(next() < 0.3);
        if (mostOf(nothing, all(nothing), { of: LOOP_RULES.reasonNothing.of, hits: LOOP_RULES.reasonNothing.nothing })) {
          hit += 1;
          break;
        }
      }
    }
    expect(hit / TEAMS).toBeLessThanOrEqual(0.05);
  });
});
