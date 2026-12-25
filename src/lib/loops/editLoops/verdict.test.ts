import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { introLearningOn } from "@/lib/raise/said/testing/env";
import { loopDayId, mergeLoopDay, readLoopDays, runLoopsTransaction, writeBrandPointersTx } from "@/lib/tenant/loops";
import { appendPatternVersion } from "@/lib/tenant/patternVersions";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { VersionTotalsSchema, type BrandPointers } from "@/lib/types/loopDay";
import { goBackReviewItem, learnedReviewItems, openGoBackCards } from "../cards";
import { versionAdds } from "../fold";
import { loopWeekOf } from "../count";
import { sumWeek } from "../testing/sumWeek";
import { armCounts, editOutputs, runEditVerdicts, spread } from "./verdict";

/**
 * The check for intro rules (Work task 32, piece 2): Acme's LinkedIn intros learned rules at
 * version 1, and the team changed far more of the drafts written with them. Made-up brand.
 */

const acme: TenantContext = { tenantId: "ten_acme", region: "us", source: "system" };
const NOW = new Date("2027-02-10T10:00:00.000Z");
const ADOPTED = "2027-01-20T09:00:00.000Z";
const RULES = ["Open with who suggested you get in touch.", "Keep it to three short sentences."];

let db: FakeFirestore;

beforeEach(() => {
  db = new FakeFirestore();
  introLearningOn();
});
afterEach(() => vi.unstubAllEnvs());

async function version(v: number, over: { rules?: string[]; createdBy?: "auto" | "forget" } = {}) {
  const rules = over.rules ?? RULES;
  await appendPatternVersion(
    acme,
    {
      channel: "intro.linkedin",
      version: v,
      directive: null,
      perform: [],
      avoid: [],
      judgeRationale: "",
      evidence: [],
      createdBy: over.createdBy ?? "auto",
      createdAt: ADOPTED,
      loop: "intro",
      setBy: "learned",
      items: rules.map((text, i) => ({ id: `r${i + 1}`, type: "rule" as const, text, trust: "own_content" as const, from: "edits" as const })),
    },
    db,
  );
}

async function point(scopes: BrandPointers["scopes"]) {
  await runLoopsTransaction(acme, async (txn) => writeBrandPointersTx(txn, acme, { scopes }, db), db);
}

/** A version's intro counters (`lv:`) by arm. */
const totals = (v: number, byArm: Record<string, Record<string, number>>) => mergeLoopDay(acme, loopDayId.version(acme.tenantId, "intro.linkedin", v), { c: { raise_intro: byArm } }, db);

/** Before: few drafts changed. After: most changed. Every draft was sent or declined, so none unused. */
async function worseWorld(pointer: Partial<BrandPointers["scopes"][string]> = {}) {
  await version(1);
  await point({ "intro.linkedin": { v: 1, setBy: "learned", adoptedAt: ADOPTED, ...pointer } });
  await totals(0, { none: { made: 40, kept: 34, edited: 6 } });
  await totals(1, { learned: { made: 30, kept: 6, edited: 24 }, holdback: { made: 2, kept: 2 } });
}

describe("the counters as outputs", () => {
  it("lays hits out evenly, never more than the outputs", () => {
    expect(spread(2, 4)).toEqual([false, true, false, true]);
    expect(spread(9, 3)).toEqual([true, true, true]);
    expect(spread(0, 3)).toEqual([false, false, false]);
    expect(spread(1, 0)).toEqual([]);
  });

  it("reads the version before's learned and none arms against this version's learned arm, held back drafts left out", () => {
    const before = VersionTotalsSchema.parse({ c: { raise_intro: { none: { made: 10, kept: 6, edited: 2 }, learned: { made: 4, kept: 1, edited: 1, declined: 1 } } } });
    const after = VersionTotalsSchema.parse({ c: { raise_intro: { learned: { made: 5, kept: 1, edited: 3 }, holdback: { made: 9, kept: 9 } } } });
    expect(armCounts(before, "raise_intro", ["learned", "none"])).toEqual({ made: 14, kept: 7, edited: 3, declined: 1 });
    const o = editOutputs("raise_intro", before, after);
    // Check: changed of sent from a draft. Guard: never sent of made.
    expect([o.check.before.length, o.check.before.filter(Boolean).length]).toEqual([10, 3]);
    expect([o.check.after.length, o.check.after.filter(Boolean).length]).toEqual([4, 3]);
    expect([o.guard.before.length, o.guard.before.filter(Boolean).length]).toEqual([14, 3]);
    expect([o.guard.after.length, o.guard.after.filter(Boolean).length]).toEqual([5, 1]);
  });

  it("counts one turned down as a no where the loop reads choices, and never where it reads edits", () => {
    const before = VersionTotalsSchema.parse({ c: { content_angle: { none: { made: 12, kept: 6, edited: 1, declined: 3 } } } });
    const after = VersionTotalsSchema.parse({ c: { content_angle: { learned: { made: 10, kept: 2, edited: 1, declined: 5 } } } });
    const n = (xs: ArrayLike<unknown>) => [xs.length, Array.from(xs).filter(Boolean).length];
    const choices = editOutputs("content_angle", before, after, true);
    expect([n(choices.check.before), n(choices.check.after)]).toEqual([[10, 4], [8, 6]]);
    const edits = editOutputs("content_angle", before, after);
    expect([n(edits.check.before), n(edits.check.after)]).toEqual([[7, 1], [3, 1]]);
    // Never used is the same either way: one turned down was answered.
    for (const o of [choices, edits]) expect([n(o.guard.before), n(o.guard.after)]).toEqual([[12, 2], [10, 2]]);
  });

  it("folds an intro channel's week into its version, as image looks are", () => {
    const adds = versionAdds({ c: { "intro.linkedin": { raise_intro: { v2: { learned: { made: 3, edited: 1 } } } }, _: { raise_intro: { v0: { none: { made: 1 } } } } } });
    expect([...adds.keys()]).toEqual(["intro.linkedin|2"]);
    expect(adds.get("intro.linkedin|2")).toEqual({ raise_intro: { learned: { made: 3, edited: 1 } } });
  });
});

describe("runEditVerdicts", () => {
  it("reads worse when the team changes more drafts, keeps the read, and offers a Go back card in intro words", async () => {
    await worseWorld();
    const [item] = await runEditVerdicts(acme, { scopes: { "intro.linkedin": { v: 1, setBy: "learned", adoptedAt: ADOPTED } } }, { db, now: NOW });
    expect(item).toMatchObject({ scope: "intro.linkedin", v: 1, read: { call: "worse", decidedBy: "check" }, card: "proposed" });
    const [lv] = await readLoopDays(acme, [loopDayId.version(acme.tenantId, "intro.linkedin", 1)], db);
    const kept = VersionTotalsSchema.parse(lv?.d);
    expect(kept.card?.look).toBe(item!.read.look);
    expect(kept.looks?.[String(item!.read.look)]?.call).toBe("worse");

    const [card] = await openGoBackCards(acme, { db, now: NOW });
    expect(card).toBeDefined();
    expect(card!.signals?.[0]).toMatchObject({ meaning: "editShare", ref: "intro.linkedin.v1" });
    expect(card!.review?.href).toBe("/admin/raise#learned-intros");
    // Counted in the one pool every learner's cards share, so the week's budget and the attention rule hold for intros too.
    expect(sumWeek(db, acme.tenantId, loopWeekOf(NOW))).toMatchObject({ k: { loop_learn: { proposed: 1 } } });
    expect(sumWeek(db, acme.tenantId, loopWeekOf(NOW)).k).not.toHaveProperty("raise_intro");

    const review = goBackReviewItem(card!, "admin");
    expect(review?.title).toBe("LinkedIn intros: your team changes more drafts since version 1");
    // The counts are the look's own: the first 20 drafts with version 1 against the 20 before it.
    expect(review?.details?.join(" ")).toContain("Changed 16 of 20 drafts with version 1, against 3 of 20 before it.");
    expect(review?.details?.join(" ")).toContain("Go back to writing intros without learned rules?");
    expect(review?.goBack).toMatchObject({ scope: "intro.linkedin", to: 0 });
    expect(goBackReviewItem(card!, "member")?.details).toContain("Only admins can go back or keep these rules.");
  });

  it("puts an intro card in Review only while intro learning is on", async () => {
    await worseWorld();
    await runEditVerdicts(acme, { scopes: { "intro.linkedin": { v: 1, setBy: "learned", adoptedAt: ADOPTED } } }, { db, now: NOW });
    expect((await learnedReviewItems({ ...acme, role: "admin" }, { db, now: NOW })).map((i) => i.goBack?.scope)).toEqual(["intro.linkedin"]);
    vi.stubEnv("RAISE_INTRO_LEARNING_ENABLED", "");
    vi.stubEnv("IMAGE_STYLE_VERSIONS_ENABLED", "true");
    expect(await learnedReviewItems({ ...acme, role: "admin" }, { db, now: NOW })).toEqual([]);
  });

  it("never offers a card on rules a person set, under the attention rule, or past the week's budget", async () => {
    await worseWorld({ setBy: "person" });
    const [person] = await runEditVerdicts(acme, { scopes: { "intro.linkedin": { v: 1, setBy: "person", adoptedAt: ADOPTED } } }, { db, now: NOW });
    expect(person?.read.call).toBe("worse");
    expect(person?.card).toBeUndefined();

    const pointers: BrandPointers = { scopes: { "intro.linkedin": { v: 1, setBy: "learned", adoptedAt: ADOPTED } } };
    const [notice] = await runEditVerdicts(acme, pointers, { db, now: NOW, noticeOnly: async () => true });
    expect(notice?.card).toBe("notice");
    const [week] = await runEditVerdicts(acme, pointers, { db, now: NOW, proposedThisWeek: 99 });
    expect(week?.card).toBe("week");
    expect(await openGoBackCards(acme, { db, now: NOW })).toEqual([]);
  });

  it("offers no second card for a read a person kept", async () => {
    await worseWorld();
    const pointers: BrandPointers = { scopes: { "intro.linkedin": { v: 1, setBy: "learned", adoptedAt: ADOPTED, keptAt: NOW.toISOString(), keptLook: 99 } } };
    const [item] = await runEditVerdicts(acme, pointers, { db, now: NOW });
    expect(item?.read.call).toBe("worse");
    expect(item?.card).toBeUndefined();
  });

  it("reads too few on a version just started, and skips a channel with no rules", async () => {
    await version(1);
    await version(2, { rules: [], createdBy: "forget" });
    await totals(0, { none: { made: 40, kept: 34, edited: 6 } });
    await totals(1, { learned: { made: 2, kept: 1, edited: 1 } });
    const pointers: BrandPointers = { scopes: { "intro.linkedin": { v: 1, setBy: "learned", adoptedAt: ADOPTED }, "intro.email": { v: 0, setBy: "learned", adoptedAt: ADOPTED } } };
    const [item, ...rest] = await runEditVerdicts(acme, pointers, { db, now: NOW });
    expect(item?.read.call).toBe("too_few");
    expect(item?.card).toBeUndefined();
    expect(rest).toEqual([]);
    expect(await runEditVerdicts(acme, { scopes: { "intro.linkedin": { v: 2, setBy: "person", adoptedAt: ADOPTED } } }, { db, now: NOW })).toEqual([]);
  });

  it("leaves another brand's counters and cards alone", async () => {
    await worseWorld();
    const other: TenantContext = { tenantId: "ten_other", region: "us", source: "system" };
    expect(await runEditVerdicts(other, { scopes: { "intro.linkedin": { v: 1, setBy: "learned", adoptedAt: ADOPTED } } }, { db, now: NOW })).toEqual([]);
    expect(await openGoBackCards(other, { db, now: NOW })).toEqual([]);
  });
});
