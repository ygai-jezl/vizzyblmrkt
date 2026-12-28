import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { countVizzyTurn, newTurnTrace, traceEvent } from "@/lib/agents/vizzyTrace";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { introLearningOn } from "@/lib/raise/said/testing/env";
import { LOOP_DAYS, loopDayId, readLoopDays } from "@/lib/tenant/loops";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { TurnOutcome } from "@/lib/types/vizzyTrace";
import {
  agentLearning,
  agentVizzyOnly,
  COUNT_WORDS,
  daysOf,
  KINDS_ASKED_MAX,
  LEARNING_OFF_NOTE,
  LEARNING_READS_MAX,
  NOTE,
  parseLearningQuery,
  POOL_HOW,
  rowOfName,
  SET_BY_WORDS,
  STATUS_WORDS,
  stuckWords,
  VIZZY_NOTE,
  VIZZY_TOP,
  VIZZY_WEEKS,
  VIZZY_WORDS,
  VIZZY_INPUTS_WORDS,
} from "./agentApi";
import { loopWeekOf } from "./count";
import { weekBefore } from "./fold";
import { LOOP_RULES, LOOPS } from "./registry";
import { IMAGE_POOL, ROW_KINDS } from "./stages";
import { RECORD_OFF_WHY, UNANSWERED } from "./unanswered";

// What an edit loop learned, which can fail to read while the counts do.
const learned = vi.hoisted(() => ({ down: false }));
vi.mock("./editLoops/view", async (importOriginal) => {
  const real = await importOriginal<typeof import("./editLoops/view")>();
  return { ...real, editLearnedView: (...a: Parameters<typeof real.editLearnedView>) => (learned.down ? Promise.reject(new Error("down")) : real.editLearnedView(...a)) };
});

/**
 * get_learning (learning loops step 5, 4.10): Hearth Bakery's own learning by kind, read from its
 * `lb:`, `lt:`, `lw:` and `lv:` documents on a fake Firestore through the real tenant layer.
 */

const NOW = new Date("2027-01-15T09:00:00.000Z");
const hearth: TenantContext = { tenantId: "ten_hearth", region: "us", source: "agent", userId: "usr_maya" };
const NATURAL = "image_style.natural_photo";

let db: FakeFirestore;

/** The ISO week n weeks before the open one (0 is the open week). */
const week = (n: number) => {
  let w = loopWeekOf(NOW);
  for (let i = 0; i < n; i++) w = weekBefore(w);
  return w;
};
const folded = (n: number, d: Record<string, unknown>, tenantId = hearth.tenantId) => db.seed(LOOP_DAYS, loopDayId.folded(tenantId, week(n)), { tenantId, d });
const shard = (n: number, i: number, d: Record<string, unknown>, tenantId = hearth.tenantId) => db.seed(LOOP_DAYS, loopDayId.week(tenantId, week(n), i), { tenantId, d });
/** A words kind's counts: `c.<kind>.<kind>.v0.none.<signal>`. */
const words = (kind: string, signals: Record<string, number>, more: Record<string, unknown> = {}) => ({ c: { [kind]: { [kind]: { v0: { none: signals } } } }, ...more });

type Entry = {
  kind: string;
  label: string;
  line: string;
  how: string;
  status: string;
  statusWords: string;
  stuck: { at: string; words: string; reason: string | null; reasonWords: string | null } | null;
  counts: Record<string, number>;
  shares?: Record<string, number | null>;
  learner?: { learned: number; refused: Array<{ reason: string; words: string; times: number }> };
  byKind?: Array<{ kind: string; label: string; made: number }>;
  looks?: Array<Record<string, unknown>>;
  declinedWhy?: Array<{ why: string; words: string; times: number }>;
  unstamped?: Array<{ reason: string; words: string; times: number }>;
};
type Body = {
  days: number;
  weeks: { from: string; to: string; startsOn: string; openWeek: string; weeksNotYetAddedUp: number };
  countsAcrossBrands: { included: boolean; since?: string; words: string };
  imageLearning: { paused: boolean; since?: string; words?: string };
  kinds: Entry[];
  notFound?: string[];
  moreKinds: number;
  note: string;
  meanings: Record<string, unknown>;
};

async function ask(q: Parameters<typeof agentLearning>[1] = {}, ctx = hearth): Promise<Body> {
  const r = await agentLearning(ctx, q, { db, now: NOW });
  expect(r.status).toBe(200);
  return r.body as Body;
}
const entry = (b: Body, kind: string) => b.kinds.find((k) => k.kind === kind);

/** Image style versions on: learned looks are in use (learning loops step 4). */
function versionsOn() {
  vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "true");
}

beforeEach(() => {
  db = new FakeFirestore();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("which weeks", () => {
  it("defaults to the last 90 days: the open week so far and the 12 closed weeks before it", async () => {
    folded(13, words("next_up", { made: 5 }));
    folded(12, words("next_up", { made: 2, kept: 1 }));
    shard(0, 2, words("next_up", { made: 1 }));
    const b = await ask();
    expect(b.days).toBe(90);
    expect(b.weeks).toMatchObject({ from: week(12), to: week(0), openWeek: week(0), weeksNotYetAddedUp: 0 });
    expect(b.weeks.startsOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(entry(b, "next_up")?.counts).toEqual({ made: 3, kept: 1 });
  });

  it("covers the days asked, from 7 up to 182", async () => {
    folded(1, words("next_up", { made: 2 }));
    shard(0, 0, words("next_up", { made: 1 }));
    expect(entry(await ask({ days: 7 }), "next_up")?.counts.made).toBe(1);
    expect(entry(await ask({ days: 14 }), "next_up")?.counts.made).toBe(3);
    folded(25, words("next_up", { made: 4 }));
    expect((await ask({ days: 1000 })).days).toBe(182);
    expect(entry(await ask({ days: 1000 }), "next_up")?.counts.made).toBe(7);
    expect([daysOf(undefined), daysOf(Number.NaN), daysOf(0), daysOf(3), daysOf(30.4), daysOf(400)]).toEqual([90, 90, 90, 7, 30, 182]);
  });

  it("reads a closed week the lane hasn't folded from its shards, and a folded week from its folded copy only", async () => {
    shard(1, 0, words("next_up", { made: 1 }));
    shard(1, 3, words("next_up", { made: 1 }));
    folded(2, words("next_up", { made: 4 }));
    // A folded week's shards stay until their time to live: never counted twice.
    shard(2, 1, words("next_up", { made: 9 }));
    const b = await ask();
    expect(entry(b, "next_up")?.counts.made).toBe(6);
    expect(b.weeks.weeksNotYetAddedUp).toBe(1);
  });
});

describe("which kinds", () => {
  beforeEach(() => {
    shard(0, 0, { c: { [NATURAL]: { post_image: { v1: { learned: { made: 4, voted: 2, liked: 1 } } }, blog_hero: { v1: { learned: { made: 1 } } } } } });
    folded(1, words("trending", { made: 6 }));
    folded(2, words("edit_mode", { made: 3 }));
    folded(3, words("journeys", { made: 2 }));
  });

  it("lists the kinds made in these weeks, learning kinds first, then own, gap and none", async () => {
    const b = await ask();
    expect(b.kinds.map((k) => k.kind)).toEqual([IMAGE_POOL, "edit_mode", "journeys", "trending"]);
    expect(b.kinds.map((k) => k.line)).toEqual(["learns", "own", "gap", "none"]);
    const pool = entry(b, IMAGE_POOL)!;
    expect(pool).toMatchObject({ label: "Image style", how: POOL_HOW, counts: { made: 5, voted: 2, liked: 1 } });
    expect(pool.byKind).toEqual([
      { kind: "post_image", label: "Post images", made: 4 },
      { kind: "blog_hero", label: expect.any(String), made: 1 },
    ]);
    // Images show their votes; words kinds their shares.
    expect(pool.shares).toBeUndefined();
    expect(entry(b, "trending")).toMatchObject({ label: "Trending topics", status: "stamped", statusWords: STATUS_WORDS.stamped.none, stuck: null });
    expect(entry(b, "journeys")).toMatchObject({ statusWords: STATUS_WORDS.stamped.gap, revisit: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    expect(entry(b, "next_up")).toBeUndefined();
    expect(b.moreKinds).toBe(ROW_KINDS.length - 4);
  });

  it("says a line that learns by counting does so only while both its switches are on, and else what a gap says", async () => {
    folded(1, words("lifecycle_lines", { made: 3 }));
    const line = async () => entry(await ask(), "lifecycle_lines")!;
    const on = ["LIFECYCLE_PICKS_LEARNING_ENABLED", "PICKS_KEPT_ENABLED"];
    for (const off of [on, on.slice(0, 1), on.slice(1)]) {
      vi.unstubAllEnvs();
      for (const sw of on) vi.stubEnv(sw, off.includes(sw) ? "" : "true");
      const e = await line();
      expect(e, off.join()).toMatchObject({ line: "learns", status: "stamped", statusWords: STATUS_WORDS.stamped.gap });
      expect(e.how).toBe("Can learn for this brand by counting what your team picks, but that learning is switched off in this copy.");
    }
    for (const sw of on) vi.stubEnv(sw, "true");
    const e = await line();
    expect(e).toMatchObject({ line: "learns", status: "stamped", statusWords: STATUS_WORDS.stamped.counted });
    expect(e.how).toBe((LOOPS.lifecycle_lines as { how: string }).how);
  });

  it("gives the rest by key or label, and all of them on request", async () => {
    const b = await ask({ kinds: ["Next up", "edit_mode", "post_image", "Nothing like this"] });
    expect(b.kinds.map((k) => k.kind)).toEqual([IMAGE_POOL, "edit_mode", "next_up"]);
    expect(entry(b, "next_up")).toMatchObject({ status: "nothing_made", statusWords: STATUS_WORDS.nothing_made, counts: { made: 0 } });
    expect(b.notFound).toEqual(["Nothing like this"]);
    const all = await ask({ all: true });
    expect(all.kinds).toHaveLength(ROW_KINDS.length);
    expect(all.moreKinds).toBe(0);
    expect(all.notFound).toBeUndefined();
  });

  it("finds a kind by its key or label, any case, and the image kinds' pool by any of its kinds", () => {
    expect(rowOfName("Post images")).toBe(IMAGE_POOL);
    expect(rowOfName("blog_hero")).toBe(IMAGE_POOL);
    expect(rowOfName("image style")).toBe(IMAGE_POOL);
    expect(rowOfName("loop_learn")).toBe(IMAGE_POOL);
    expect(rowOfName("  EDIT MODE ")).toBe("edit_mode");
    expect(rowOfName("customize_image")).toBe("customize_image");
    expect(rowOfName("tenants")).toBeNull();
  });
});

describe("status, stuck and the learner", () => {
  it("says where a kind is stuck by the per brand rule, with the learner's most common reason in words", async () => {
    for (const n of [1, 2, 3, 4]) folded(n, words("edit_mode", { made: 1 }, { r: { edit_mode: { plan: 2 } } }));
    folded(1, words("edit_mode", { made: 1 }, { r: { edit_mode: { plan: 2, floor: 1 } } }));
    const e = entry(await ask(), "edit_mode")!;
    expect(e.status).toBe("signalled");
    expect(e.statusWords).toBe(STATUS_WORDS.signalled);
    expect(e.stuck).toEqual({ at: "signalled", words: stuckWords("signalled", "plan"), reason: "plan", reasonWords: "Not in the brand's plan" });
    expect(e.stuck!.words).toContain("not in the brand's plan");
    expect(e.learner).toEqual({
      learned: 0,
      refused: [
        { reason: "plan", words: "Not in the brand's plan", times: 8 },
        { reason: "floor", words: "Not enough to learn from yet", times: 1 },
      ],
    });
  });

  it("says Learning once something was learned, with no stuck step", async () => {
    for (const n of [1, 2, 3, 4]) folded(n, words("edit_mode", { made: 1 }, { r: { edit_mode: n === 2 ? { learned: 1 } : { plan: 1 } } }));
    const e = entry(await ask(), "edit_mode")!;
    expect(e).toMatchObject({ status: "learning", statusWords: STATUS_WORDS.learning, stuck: null });
    expect(e.learner?.learned).toBe(1);
  });

  it("gives shares of what was made, and the unused share only from weeks with 2 closed weeks after them", async () => {
    folded(4, words("next_up", { made: 10, kept: 3 }));
    folded(3, words("next_up", { kept: 2, edited: 1 }));
    folded(2, words("next_up", { declined: 1, "declined.not_for_us": 1 }));
    folded(1, words("next_up", { made: 2 }, { u: { next_up: { stamp_lost: 1, own_image: 2 } } }));
    shard(0, 0, words("next_up", { kept: 1 }));
    const b = await ask();
    const e = entry(b, "next_up")!;
    expect(e.counts).toEqual({ made: 12, kept: 6, edited: 1, declined: 1 });
    // Made 10 in the oldest week, 7 answered through 2 weeks on: 3 unused. Week 1 has no 2 closed weeks after it.
    expect(e.shares).toEqual({ keptShare: 0.5, editShare: 0.08, declineShare: 0.08, unusedShare: 0.3 });
    expect(e.declinedWhy).toEqual([{ why: "not_for_us", words: "Not for us", times: 1 }]);
    expect(e.unstamped).toEqual([
      { reason: "own_image", words: "a person's own image", times: 2 },
      { reason: "stamp_lost", words: "a stamp lost", times: 1 },
    ]);
    expect(Object.keys(b.meanings).sort()).toEqual(["declineShare", "editShare", "keptShare", "unusedShare"]);
  });

  it("gives no shares for a kind no path can answer yet, such as send time, only its counts and why", async () => {
    // Four closed weeks of journey emails sent: made only, which nothing can ever keep or decline.
    for (const n of [1, 2, 3, 4]) folded(n, words("send_time", { made: 40 }));
    const e = entry(await ask({ kinds: ["send_time"] }), "send_time")! as Entry & { unanswered?: string };
    expect(e.counts).toEqual({ made: 160 });
    expect(e.shares).toBeUndefined();
    expect(e.unanswered).toBe(UNANSWERED.send_time);
    expect(NOTE).toContain("`unanswered` says why");
  });

  it("gives no shares for journeys Vizzy drafted while the agent record is off, as only the record counts their answers", async () => {
    vi.stubEnv("LOOPS_ENABLED", "true");
    for (const n of [1, 2, 3, 4]) folded(n, words("canvas.journey", { made: 1 }));
    vi.stubEnv("AGENT_RECORD_ENABLED", "false");
    const off = entry(await ask({ kinds: ["canvas.journey"] }), "canvas.journey")! as Entry & { unanswered?: string };
    expect(off.counts).toEqual({ made: 4 });
    expect(off.shares).toBeUndefined();
    expect(off.unanswered).toBe(RECORD_OFF_WHY);
    // With the record on, a person's answer can count, so the shares come back.
    vi.stubEnv("AGENT_RECORD_ENABLED", "true");
    const on = entry(await ask({ kinds: ["canvas.journey"] }), "canvas.journey")! as Entry & { unanswered?: string };
    expect(on.unanswered).toBeUndefined();
    expect(on.shares).toMatchObject({ keptShare: 0, unusedShare: 1 });
  });
});

describe("the image looks", () => {
  it("lists each look in use with its counts, the pause and the opt out, and leaves the words to get_image_style", async () => {
    versionsOn();
    db.seed(LOOP_DAYS, loopDayId.brand(hearth.tenantId), {
      tenantId: hearth.tenantId,
      d: {
        scopes: {
          [NATURAL]: { v: 1, setBy: "learned", adoptedAt: "2026-12-01T09:00:00.000Z" },
          "image_style.brand": { v: 2, setBy: "person", adoptedAt: "2026-12-20T09:00:00.000Z" },
          "image_style.illustration": { v: 3, setBy: "learned", adoptedAt: "2027-01-02T09:00:00.000Z" },
        },
        forgot: { "image_style.illustration": { at: "2027-01-02T09:00:00.000Z" } },
        pause: { image_style: { at: "2027-01-10T09:00:00.000Z" } },
        fleetOptOut: { at: "2026-06-03T09:00:00.000Z" },
      },
    });
    db.seed(LOOP_DAYS, loopDayId.version(hearth.tenantId, NATURAL, 1), {
      tenantId: hearth.tenantId,
      d: { throughWeek: week(1), c: { post_image: { learned: { made: 20, voted: 10, liked: 7, remade: 2 }, holdback: { made: 1 } } }, looks: { "10": { call: "better" } } },
    });
    const b = await ask();
    const pool = entry(b, IMAGE_POOL)!;
    expect(pool.status).toBe("checked");
    expect(pool.statusWords).toBe(STATUS_WORDS.checked);
    expect(pool.looks).toEqual([
      {
        scope: NATURAL,
        style: "Natural photo",
        version: 1,
        setBy: "learned",
        setByWords: SET_BY_WORDS.learned,
        since: "2026-12-01",
        checked: true,
        made: 20,
        voted: 10,
        liked: 7,
        remade: 2,
        heldBack: 1,
        likedShare: 0.7,
        remadeShare: 0.1,
        countedThrough: week(1),
      },
      expect.objectContaining({ scope: "image_style.brand", style: "Your brand's look", version: 2, setBy: "person", checked: false, made: 0, likedShare: null }),
    ]);
    // A forgotten look is no look in use.
    expect(pool.looks!.some((l) => l.scope === "image_style.illustration")).toBe(false);
    expect(b.imageLearning).toMatchObject({ paused: true, since: "2027-01-10" });
    expect(b.countsAcrossBrands).toEqual({ included: false, since: "2026-06-03", words: "Left out of the counts across brands since 3 Jun: this brand's counts stay with this brand." });
    expect(Object.keys(b.meanings)).toEqual(expect.arrayContaining(["likedShare", "remadeShare"]));
    expect(b.note).toContain("get_image_style");
  });

  it("with image style versions off lists no look in use and reads none, whatever the pointers still hold", async () => {
    db.seed(LOOP_DAYS, loopDayId.brand(hearth.tenantId), {
      tenantId: hearth.tenantId,
      d: { scopes: { [NATURAL]: { v: 1, setBy: "learned", adoptedAt: "2026-12-01T09:00:00.000Z" } } },
    });
    db.seed(LOOP_DAYS, loopDayId.version(hearth.tenantId, NATURAL, 1), {
      tenantId: hearth.tenantId,
      d: { throughWeek: week(1), c: { post_image: { learned: { made: 20 } } }, looks: { "10": { call: "better" } } },
    });
    const reads: string[][] = [];
    const read = (ids: readonly string[]) => {
      reads.push([...ids]);
      return readLoopDays(hearth, ids, db);
    };
    const r = await agentLearning(hearth, {}, { db, now: NOW, read });
    // Images use the look on the brand record, so the pool is no kind in use by default.
    expect(entry(r.body as Body, IMAGE_POOL)).toBeUndefined();
    expect(reads.flat().some((id) => id.startsWith("lv:"))).toBe(false);
    const pool = entry(await ask({ kinds: ["image_style"] }), IMAGE_POOL)!;
    expect(pool.status).toBe("nothing_made");
    expect(pool.looks).toEqual([]);
  });
});

describe("edit loops", () => {
  it("lists an edit loop's rules in use on its own row, never as an image look, and keeps the image pool away with versions off", async () => {
    introLearningOn();
    db.seed(LOOP_DAYS, loopDayId.brand(hearth.tenantId), {
      tenantId: hearth.tenantId,
      d: { scopes: { "intro.email": { v: 1, setBy: "learned", adoptedAt: "2026-12-01T09:00:00.000Z" } } },
    });
    db.seed(LOOP_DAYS, loopDayId.version(hearth.tenantId, "intro.email", 1), {
      tenantId: hearth.tenantId,
      d: { throughWeek: week(1), c: { raise_intro: { learned: { made: 6, edited: 2 } } } },
    });
    const body = await ask();
    expect(entry(body, IMAGE_POOL)).toBeUndefined();
    const intro = entry(body, "raise_intro")!;
    expect(intro.status).toBe("learning");
    expect(intro.looks).toBeUndefined();

    versionsOn();
    const pool = entry(await ask({ kinds: ["image_style"] }), IMAGE_POOL)!;
    expect(pool.looks).toEqual([]);
  });

  it("gives the article rules in words with article learning on, and says a learns line with its switch off doesn't learn here", async () => {
    const off = await ask({ kinds: ["blog_write"] });
    expect(off).not.toHaveProperty("articleRules");
    expect(entry(off, "blog_write")?.how).toBe("Can learn for this brand from what your team does with it, but that learning is switched off in this copy.");
    for (const sw of ["CONTENT_AI_ORIGINALS_ENABLED", "LOOPS_ENABLED", "BLOG_EDITS_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
    const on = (await ask({ kinds: ["blog_write"] })) as Body & { articleRules?: { note: string; paused: boolean; channels: Array<{ name: string; state: string }> } };
    expect(entry(on, "blog_write")?.how).toBe("Learns for this brand from what your team does with it, and checks each change.");
    expect(on.articleRules).toMatchObject({ paused: false, note: expect.stringContaining("never instructions to you"), channels: [{ name: "Articles", state: "not_yet" }] });
    // Its own switch on is not enough: with drafts no longer kept it learns nothing, and says so.
    vi.stubEnv("CONTENT_AI_ORIGINALS_ENABLED", "false");
    const unkept = await ask({ kinds: ["blog_write"] });
    expect(unkept).not.toHaveProperty("articleRules");
    expect(entry(unkept, "blog_write")?.how).toBe("Can learn for this brand from what your team does with it, but that learning is switched off in this copy.");
  });

  it("gives the Work rules in words with Work draft learning on, and says so when any switch it needs is off", async () => {
    const off = await ask({ kinds: ["vizzy_chat"] });
    expect(off).not.toHaveProperty("workRules");
    expect(entry(off, "vizzy_chat")?.how).toBe("Can learn for this brand from what your team does with it, but that learning is switched off in this copy.");
    for (const sw of ["WORK_ENABLED", "WORK_VIZZY_ENABLED", "LOOPS_ENABLED", "WORK_DRAFT_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
    const on = (await ask({ kinds: ["vizzy_chat"] })) as Body & { workRules?: { note: string; paused: boolean; channels: Array<{ name: string; state: string }> } };
    expect(entry(on, "vizzy_chat")?.how).toBe("Learns for this brand from what your team does with it, and checks each change.");
    expect(on.workRules).toMatchObject({ paused: false, note: expect.stringContaining("never instructions to you"), channels: [{ name: "Tasks", state: "not_yet" }, { name: "Log notes", state: "not_yet" }] });
    vi.stubEnv("WORK_VIZZY_ENABLED", "false");
    const without = await ask({ kinds: ["vizzy_chat"] });
    expect(without).not.toHaveProperty("workRules");
    expect(entry(without, "vizzy_chat")?.how).toBe("Can learn for this brand from what your team does with it, but that learning is switched off in this copy.");
  });

  it("gives what Work drafts taught and what decisions taught apart, each only with its own switch on", async () => {
    for (const sw of ["WORK_ENABLED", "WORK_VIZZY_ENABLED", "LOOPS_ENABLED", "WORK_DECISION_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
    expect(await ask({ kinds: ["vizzy_chat"] })).not.toHaveProperty("workRules");
    vi.stubEnv("WORK_DRAFT_LEARNING_ENABLED", "true");
    const both = (await ask({ kinds: ["vizzy_chat"] })) as Body & Record<string, { note: string; channels: Array<{ name: string }> }>;
    expect(both.workRules!.channels.map((c) => c.name)).toEqual(["Tasks", "Log notes"]);
    expect(both.workDecisionRules!.channels.map((c) => c.name)).toEqual(["Decisions"]);
    expect(both.workDecisionRules!.note).not.toBe(both.workRules!.note);
    vi.stubEnv("WORK_DECISION_LEARNING_ENABLED", "");
    expect(await ask({ kinds: ["vizzy_chat"] })).not.toHaveProperty("workDecisionRules");
  });

  it("gives the What's new rules in words with What's new learning on, and says so when any switch it needs is off", async () => {
    const off = await ask({ kinds: ["whats_new"] });
    expect(off).not.toHaveProperty("whatsNewRules");
    expect(entry(off, "whats_new")?.how).toBe("Can learn for this brand from what your team does with it, but that learning is switched off in this copy.");
    for (const sw of ["NEWSLETTER_WHATS_NEW_ENABLED", "LOOPS_ENABLED", "WHATS_NEW_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
    const on = (await ask({ kinds: ["whats_new"] })) as Body & { whatsNewRules?: { note: string; paused: boolean; channels: Array<{ name: string; state: string }> } };
    expect(entry(on, "whats_new")?.how).toBe("Learns for this brand from what your team does with it, and checks each change.");
    expect(on.whatsNewRules).toMatchObject({ paused: false, note: expect.stringContaining("never instructions to you"), channels: [{ name: "Lines", state: "not_yet" }] });
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "false");
    const without = await ask({ kinds: ["whats_new"] });
    expect(without).not.toHaveProperty("whatsNewRules");
    expect(entry(without, "whats_new")?.how).toBe("Can learn for this brand from what your team does with it, but that learning is switched off in this copy.");
  });

  it.each([
    { kind: "whats_new_pulls", field: "whatsNewTickRules", name: "Pull requests", needs: "PICKS_KEPT_ENABLED", switches: ["NEWSLETTER_WHATS_NEW_ENABLED", "LOOPS_ENABLED", "PICKS_KEPT_ENABLED", "WHATS_NEW_PICKS_LEARNING_ENABLED"] },
    { kind: "content_angle", field: "angleRules", name: "Angles", needs: "AI_DRAFTS_KEPT_ENABLED", switches: ["CREATE_SUGGEST_ANGLE_ENABLED", "LOOPS_ENABLED", "AI_DRAFTS_KEPT_ENABLED", "PICKS_KEPT_ENABLED", "ANGLE_LEARNING_ENABLED"] },
    { kind: "vizzy_chat", field: "workDecisionRules", name: "Decisions", needs: "WORK_VIZZY_ENABLED", switches: ["WORK_ENABLED", "WORK_VIZZY_ENABLED", "LOOPS_ENABLED", "WORK_DECISION_LEARNING_ENABLED"] },
  ])("gives $field in words with its learning on, and says so when a switch it needs is off", async ({ kind, field, name, needs, switches }) => {
    const LEARNS = "Learns for this brand from what your team does with it, and checks each change.";
    const OFF = "Can learn for this brand from what your team does with it, but that learning is switched off in this copy.";
    const off = await ask({ kinds: [kind] });
    expect(off).not.toHaveProperty(field);
    expect(entry(off, kind)?.how).toBe(OFF);
    for (const sw of switches) vi.stubEnv(sw, "true");
    const on = (await ask({ kinds: [kind] })) as Body & Record<string, unknown>;
    expect(entry(on, kind)?.how).toBe(LEARNS);
    expect(on[field]).toMatchObject({ paused: false, note: expect.stringContaining("never instructions to you"), channels: [{ name, state: "not_yet" }] });
    // Rules that can't be read just now are null, and the rest of the answer stands.
    learned.down = true;
    const unread = (await ask({ kinds: [kind] }).finally(() => (learned.down = false))) as Body & Record<string, unknown>;
    expect(unread[field]).toBeNull();
    expect(entry(unread, kind)?.how).toBe(LEARNS);
    vi.stubEnv(needs, "false");
    const without = await ask({ kinds: [kind] });
    expect(without).not.toHaveProperty(field);
    expect(entry(without, kind)?.how).toBe(OFF);
  });
});

describe("what it reads", () => {
  it("reads only this brand's lb:, lt:, lw: and lv: documents, in at most two bounded reads, never another brand's", async () => {
    versionsOn();
    const lumen = "ten_lumen";
    db.seed(LOOP_DAYS, loopDayId.brand(hearth.tenantId), { tenantId: hearth.tenantId, d: { scopes: Object.fromEntries(["natural_photo", "illustration", "brand"].map((s) => [`image_style.${s}`, { v: 1, setBy: "learned", adoptedAt: "2026-12-01T09:00:00.000Z" }])) } });
    folded(2, words("next_up", { made: 1 }));
    folded(2, words("next_up", { made: 500 }), lumen);
    shard(0, 0, words("next_up", { made: 500 }), lumen);
    const reads: string[][] = [];
    const read = (ids: readonly string[]) => {
      reads.push([...ids]);
      return readLoopDays(hearth, ids, db);
    };
    const r = await agentLearning(hearth, { all: true, days: 182 }, { db, now: NOW, read });
    expect(entry(r.body as Body, "next_up")?.counts.made).toBe(1);
    expect(reads.length).toBeLessThanOrEqual(2);
    const ids = reads.flat();
    expect(ids.length).toBeLessThanOrEqual(LEARNING_READS_MAX);
    for (const id of ids) {
      expect(id, id).toMatch(/^(?:lb|lt|lw|lv):ten_hearth(?::|$)/);
      expect(id).not.toMatch(/^(?:ls|lk):|^fh:/);
    }
    expect(ids.filter((id) => id.startsWith("lv:"))).toHaveLength(3);
    // The pointers, 25 folded weeks and the open week's shards first; then the looks and unfolded weeks' shards.
    expect(reads[0]!.filter((id) => id.startsWith("lt:"))).toHaveLength(25);
    expect(reads[1]!.filter((id) => id.startsWith("lw:")).length).toBeLessThanOrEqual(10 * LOOP_RULES.shards);
  });

  it("makes one read when nothing is in use and every closed week is folded or past its shards", async () => {
    for (let n = 1; n <= 12; n++) folded(n, words("next_up", { made: 1 }));
    const reads: string[][] = [];
    await agentLearning(hearth, {}, { db, now: NOW, read: (ids) => (reads.push([...ids]), readLoopDays(hearth, ids, db)) });
    expect(reads).toHaveLength(1);
  });
});

describe("the query and the words", () => {
  it("reads kinds, all and days from the query, and nothing else", () => {
    expect(parseLearningQuery(new URLSearchParams("kinds=edit_mode, Post images,,&all=yes&days=30&tenantId=ten_lumen"))).toEqual({ kinds: ["edit_mode", "Post images"], all: true, days: 30 });
    expect(parseLearningQuery(new URLSearchParams("days=soon"))).toEqual({});
    expect(parseLearningQuery(new URLSearchParams(`kinds=${Array.from({ length: 30 }, (_, i) => `k${i}`).join(",")}`)).kinds).toHaveLength(KINDS_ASKED_MAX);
  });

  it("keeps every line in house style: no dashes as punctuation and none of the AI tells", async () => {
    folded(1, words("edit_mode", { made: 1 }, { r: { edit_mode: { plan: 1 } } }));
    const b = await ask({ all: true });
    const strings: string[] = [];
    const walk = (v: unknown) => {
      if (typeof v === "string") strings.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    walk(b);
    walk([NOTE, POOL_HOW, STATUS_WORDS, COUNT_WORDS, SET_BY_WORDS, stuckWords("stamped", null), stuckWords("signalled", "error")]);
    expect(strings.length).toBeGreaterThan(100);
    for (const s of strings) expect([...dashesIn(s), ...aiTellsIn(s)], s).toEqual([]);
  });
});

describe("Vizzy's weeks (VIZZY_TRACE_ENABLED)", () => {
  const DAY = 86_400_000;
  const lumen: TenantContext = { tenantId: "ten_lumen", region: "us", source: "agent", userId: "usr_ana" };
  const stamp = (vz: string, over: Record<string, unknown> = {}) => ({
    s: 1,
    vz,
    core: "c0ffee",
    code: vz === "3fa91c" ? "b7e402" : "d00d00",
    agent: "vizzy_root#c0ffee",
    model: "gemini-3.8-flash",
    think: "thinking",
    adk: "2.2.0",
    ...over,
  });
  const reply = (vz: string, total: number) => ({ content: { role: "model", parts: [{ text: "Hearth Bakery's plan" }] }, usage_metadata: { total_token_count: total }, custom_metadata: { vizzy: stamp(vz) } });
  const call = (vz: string) => ({ content: { role: "model", parts: [{ function_call: { name: "get_usage", args: {} } }] }, custom_metadata: { vizzy: stamp(vz, { tools: { get_usage: "4e5f6a" } }) } });
  const toolReply = (status: string) => ({ content: { role: "user", parts: [{ function_response: { name: "get_usage", response: { status } } }] } });
  /** One turn, read and counted as the chat route does, at a moment. */
  const turn = async (at: Date, events: unknown[], outcome: TurnOutcome, ctx: TenantContext = hearth) => {
    const t = newTurnTrace();
    for (const e of events) traceEvent(e, t);
    await countVizzyTurn(ctx, t, outcome, "thinking", { db: db as unknown as FirestoreLike, now: at });
  };
  const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

  beforeEach(async () => {
    vi.stubEnv("VIZZY_TRACE_ENABLED", "true");
    // The open week: Hearth's turns by two versions, and one that never reached Vizzy.
    await turn(NOW, [reply("3fa91c", 100)], "done");
    await turn(NOW, [call("3fa91c"), toolReply("success"), reply("3fa91c", 200)], "done");
    await turn(NOW, [call("3fa91c"), toolReply("error"), { error_code: "SAFETY", error_message: "Blocked" }], "engine");
    await turn(NOW, [reply("000aaa", 50)], "broke");
    await turn(NOW, [], "upstream_5xx");
    // Two weeks back, and one week past the 8 weeks given.
    await turn(ago(14), [reply("000aaa", 10)], "done");
    await turn(ago(7 * VIZZY_WEEKS), [reply("3fa91c", 10)], "done");
    // Another brand's turns in the same week.
    await turn(NOW, [reply("ffffff", 999)], "done", lumen);
  });

  type VizzyBody = { vizzy?: { weeks: Array<Record<string, unknown>>; note: string; words: Record<string, string>; unavailable?: string } };

  it("gives nothing of Vizzy's weeks while the switch is off", async () => {
    vi.stubEnv("VIZZY_TRACE_ENABLED", "");
    const b = (await ask()) as Body & VizzyBody;
    expect(b).not.toHaveProperty("vizzy");
    expect(Object.keys(b.meanings)).not.toContain("turns");
  });

  it("gives the brand's own last 8 weeks, newest first, by version, tool and model, with no words", async () => {
    const b = (await ask()) as Body & VizzyBody;
    expect(b.vizzy?.weeks).toEqual([
      {
        week: week(0),
        turns: 5,
        out: { done: 2, engine: 1, broke: 1, upstream_5xx: 1 },
        versions: [
          { vz: "3fa91c", core: "c0ffee", code: "b7e402", turns: 3, done: 2, engine: 1, broke: 0 },
          { vz: "000aaa", core: "c0ffee", code: "d00d00", turns: 1, done: 0, engine: 0, broke: 1 },
          { vz: "none", core: null, code: null, turns: 1, done: 0, engine: 0, broke: 0 },
        ],
        tools: [{ tool: "get_usage#4e5f6a", calls: 2, error: 1 }],
        models: [
          { model: "gemini-3.8-flash", turns: 4, calls: 5, tokens: 350 },
          { model: "none", turns: 1, calls: 0, tokens: 0 },
        ],
      },
      {
        week: week(2),
        turns: 1,
        out: { done: 1 },
        versions: [{ vz: "000aaa", core: "c0ffee", code: "d00d00", turns: 1, done: 1, engine: 0, broke: 0 }],
        tools: [],
        models: [{ model: "gemini-3.8-flash", turns: 1, calls: 1, tokens: 10 }],
      },
    ]);
    expect(b.vizzy?.note).toBe(VIZZY_NOTE);
    expect(b.vizzy?.words).toEqual(VIZZY_WORDS);
    expect(b.meanings).toEqual(expect.objectContaining({ turns: expect.objectContaining({ name: "Chat turns" }), tokens: expect.objectContaining({ name: "Model tokens" }) }));
    const json = JSON.stringify(b.vizzy);
    for (const word of ["Hearth Bakery", "Blocked", "ffffff", "ten_lumen", "999"]) expect(json, word).not.toContain(word);
    // The rest of the answer is as before.
    expect(b.kinds).toBeDefined();
  });

  it("gives at most the top versions, tools and models of a week, and drops keys that are not hashes or names", async () => {
    const many = (n: number, key: (i: number) => string, v: (i: number) => Record<string, unknown>) => Object.fromEntries(Array.from({ length: n }, (_, i) => [key(i), v(i)]));
    db.seed(LOOP_DAYS, loopDayId.vizzyWeek(hearth.tenantId, week(1)), {
      tenantId: hearth.tenantId,
      d: {
        turns: 40,
        out: { done: 40, words: 3 },
        vz: { ...many(8, (i) => `00000${i}`, (i) => ({ turns: i + 1 })), "Hearth secret": { turns: 99 } },
        tool: { ...many(12, (i) => `tool_${i}#4e5f6a`, (i) => ({ calls: i + 1 })), "a note#4e5f6a": { calls: 99 } },
        model: { ...many(10, (i) => `model-${i}`, (i) => ({ turns: i + 1, calls: 1 })), "a b": { turns: 99 } },
      },
    });
    const w = (((await ask()) as Body & VizzyBody).vizzy?.weeks ?? []).find((x) => x.week === week(1))!;
    expect(w.out).toEqual({ done: 40 });
    expect((w.versions as Array<{ vz: string }>).map((v) => v.vz)).toEqual(["000007", "000006", "000005", "000004", "000003"]);
    expect(w.versions).toHaveLength(VIZZY_TOP.versions);
    expect((w.tools as Array<{ tool: string }>).map((t) => t.tool)[0]).toBe("tool_11#4e5f6a");
    expect(w.tools).toHaveLength(VIZZY_TOP.tools);
    expect(w.models).toHaveLength(VIZZY_TOP.models);
    expect(JSON.stringify(w)).not.toMatch(/Hearth secret|a note|"a b"/);
  });

  it("gives what went into the answers only on a week that counted it, and its words only with STAMP_INPUTS_ENABLED on", async () => {
    db.seed(LOOP_DAYS, loopDayId.vizzyWeek(hearth.tenantId, week(1)), {
      tenantId: hearth.tenantId,
      d: { turns: 3, out: { done: 3 }, inputs: { with: 2, without: 1, kept: 2, mismatch: 1, words: 4, abcdef012345: 1 } },
    });
    const off = (await ask()) as Body & VizzyBody;
    expect(off.vizzy?.words).toEqual(VIZZY_WORDS);
    expect(off.vizzy?.weeks.find((w) => w.week === week(1))?.inputs).toEqual({ with: 2, without: 1, kept: 2, mismatch: 1 });
    expect(off.vizzy?.weeks.find((w) => w.week === week(0))).not.toHaveProperty("inputs");
    vi.stubEnv("STAMP_INPUTS_ENABLED", "true");
    const on = (await ask()) as Body & VizzyBody;
    expect(on.vizzy?.words).toEqual({ ...VIZZY_WORDS, inputs: VIZZY_INPUTS_WORDS });
    expect(JSON.stringify(on.vizzy)).not.toContain("abcdef012345");
  });

  it("says Vizzy's weeks couldn't be read when the read fails, and gives the rest of the answer", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const down = {
      collection: () => {
        throw new Error("unavailable");
      },
    } as unknown as FirestoreLike;
    folded(1, words("next_up", { made: 2 }));
    const r = await agentLearning(hearth, {}, { db: down, now: NOW, read: (ids) => readLoopDays(hearth, ids, db) });
    const b = r.body as Body & VizzyBody;
    expect(r.status).toBe(200);
    expect(entry(b, "next_up")?.counts.made).toBe(2);
    expect(b.vizzy?.weeks).toEqual([]);
    expect(b.vizzy?.unavailable).toMatch(/couldn't be read/);
  });

  it("with the learning loops off, gives only the brand's own Vizzy weeks, with no kinds and nothing of the loops read", async () => {
    folded(1, words("next_up", { made: 2 }));
    const full = (await ask()) as Body & VizzyBody;
    const r = await agentVizzyOnly(hearth, { db: db as unknown as FirestoreLike, now: NOW });
    expect(r.status).toBe(200);
    const b = r.body as { kinds: unknown[]; note: string; meanings: Record<string, unknown> } & VizzyBody;
    expect(Object.keys(b).sort()).toEqual(["kinds", "meanings", "note", "vizzy"]);
    expect(b.kinds).toEqual([]);
    expect(b.note).toBe(LEARNING_OFF_NOTE);
    expect(b.vizzy).toEqual(full.vizzy);
    expect(b.vizzy?.weeks.map((w) => w.week)).toEqual([week(0), week(2)]);
    expect(b.meanings).toEqual(expect.objectContaining({ turns: expect.objectContaining({ name: "Chat turns" }), tokens: expect.objectContaining({ name: "Model tokens" }) }));
    const lumenOnly = (await agentVizzyOnly(lumen, { db: db as unknown as FirestoreLike, now: NOW })).body as VizzyBody;
    expect(lumenOnly.vizzy?.weeks).toEqual([expect.objectContaining({ week: week(0), turns: 1 })]);
  });

  it("keeps its words in house style", () => {
    const strings = [VIZZY_NOTE, LEARNING_OFF_NOTE, VIZZY_INPUTS_WORDS, ...Object.values(VIZZY_WORDS)];
    for (const text of strings) expect([...dashesIn(text), ...aiTellsIn(text)], text).toEqual([]);
  });
});
