import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({
  brandMap: vi.fn(async (): Promise<unknown> => ({
    state: "ok",
    map: {
      rev: 2,
      identity: { name: "Acme", category: "clinic scheduling", avoid: [] },
      names: [{ name: "Acme Studio", aliases: [] }],
      subjects: [{ name: "no shows", questions: [{ id: "q_1", text: "How do clinics stop no shows?", intent: "how_to" }] }],
    },
  })),
}));
vi.mock("@/lib/brandMap/store", () => ({ readBrandMap: reads.brandMap }));
const team = vi.hoisted(() => ({ names: vi.fn(async (): Promise<string[] | null> => ["Nina Rossi"]) }));
vi.mock("@/lib/team/names", async (real) => ({ ...(await real<typeof import("@/lib/team/names")>()), namesToHide: team.names }));

import { renderPrompt } from "@/lib/agents/prompts/registry";
import { declineAngle, keepAngle, pairUsedAngle } from "@/lib/aiDrafts/places/angle";
import { loopDayId, mergeLoopDay, readBrandPointers, runLoopsTransaction, writeBrandPointersTx } from "@/lib/tenant/loops";
import { appendPatternVersion, getPatternVersion } from "@/lib/tenant/patternVersions";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { ContentPlanSchema } from "@/lib/types/contentPlan";
import type { LoopStamp } from "@/lib/types/loopStamp";
import { goBackReviewItem, openGoBackCards } from "../cards";
import { newLearnRun } from "../learners/votes";
import { runEditsLearner } from "../learners/edits";
import { learnedFor } from "../read";
import { LOOP_RULES } from "../registry";
import { ANGLE_LOOP, shownAngles } from "./angle";
import { articleNames } from "./articleText";
import { editLoopOfKind, editLoopOfScope, editLoopsOn } from "./registry";
import { runEditVerdicts } from "./verdict";

/**
 * Article angles as a loop that reads choices (Work task 54): what Suggest an angle offered Acme's
 * team in Create, the ones they turned down and the one they used, kept by the wizard's own calls
 * (src/lib/aiDrafts/places/angle.ts). The brand, its customer and the angles are made up.
 */

const TENANT = "ten_A";
const WS = "ws_1";
const ctx: TenantContext = { tenantId: TENANT, region: "us", source: "idtoken", userId: "uid_1" };
const other: TenantContext = { tenantId: "ten_B", region: "us", source: "idtoken", userId: "uid_9" };
const T = "2027-01-10T10:00:00.000Z";
const at = (day: number) => new Date(Date.parse(T) + day * 86_400_000).toISOString();
const SCOPE = "content_angle";
const SWITCHES = ["CREATE_SUGGEST_ANGLE_ENABLED", "LOOPS_ENABLED", "AI_DRAFTS_KEPT_ENABLED", "PICKS_KEPT_ENABLED", "ANGLE_LEARNING_ENABLED"];

const FIRST = "Clinics lose more to no shows than to rent, and a reminder text alone won't fix it.";
const SECOND = "Stop chasing patients: Okafor Dental cut no shows by 40% once Acme Studio filled the gaps.";
const THIRD = "The front desk is where no shows are won, so start with the phone script.";

let db: FakeFirestore;
let n = 0;

function seedPlan(id: string, over: { question?: string; name?: string; tenantId?: string } = {}) {
  db.seed(
    `workspaces/${WS}/content_plans`,
    id,
    ContentPlanSchema.parse({
      id,
      tenantId: over.tenantId ?? TENANT,
      workspaceId: WS,
      name: over.name ?? "No shows article",
      strategy: { objective: "product_launch" },
      scope: {},
      knowledge: {},
      topology: {},
      graph: { nodes: [], edges: [] },
      ...(over.question ? { blog: { primaryQuestion: over.question } } : {}),
      createdAt: T,
      updatedAt: T,
    }),
  );
}

/** One wizard: each angle turned down with Suggest another but the last, which Create uses with `spark` ("" = emptied), or nobody does when it is null. */
async function wizard(angles: readonly string[], spark: string | null, over: { day?: number; ctx?: TenantContext; plan?: string; questions?: Array<string | null> } = {}): Promise<string> {
  const who = over.ctx ?? ctx;
  const deps = { db, now: () => new Date(at(over.day ?? 1)) };
  const planId = over.plan ?? `wfp_${++n}`;
  let shown: string | null = null;
  for (const [i, spark] of angles.entries()) {
    const after: string | null = (await declineAngle(who, shown, deps)) ? shown : null;
    const made = (await learnedFor(who, "content_angle", {}, { db })).stamp as LoopStamp;
    shown = await keepAngle(who, { workspaceId: WS, spark, made, ask: { questionId: over.questions?.[i] ?? null, subjectId: null, after } }, deps);
  }
  if (spark !== null) {
    if (!over.plan) seedPlan(planId, { question: "How do clinics stop no shows?", tenantId: who.tenantId });
    await pairUsedAngle(who, { id: shown, spark, planId }, deps);
  }
  return shown!;
}

beforeEach(() => {
  db = new FakeFirestore();
  n = 0;
  for (const sw of [...SWITCHES, "BRAND_MAP_ENABLED"]) vi.stubEnv(sw, "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  reads.brandMap.mockClear();
  team.names.mockClear();
});

describe("the angle loop", () => {
  it("is found by its scope and its kind, and reads choices", () => {
    expect(editLoopOfScope(SCOPE)).toBe(ANGLE_LOOP);
    expect(editLoopOfKind("content_angle")).toBe(ANGLE_LOOP);
    expect(ANGLE_LOOP.scopes).toEqual([SCOPE]);
    expect(ANGLE_LOOP.choice).toBeDefined();
  });

  it("is on only with Suggest an angle, the loops, drafts kept, picks kept and its own switch all on", () => {
    expect(editLoopsOn()).toContain(ANGLE_LOOP);
    for (const sw of SWITCHES) {
      vi.stubEnv(sw, "1");
      expect(ANGLE_LOOP.isOn(), sw).toBe(false);
      expect(editLoopsOn(), sw).not.toContain(ANGLE_LOOP);
      vi.stubEnv(sw, "true");
    }
  });

  it("reads this brand's workflows whose angle a person turned down or changed, newest Create first, and nothing from a wizard closed without Create", async () => {
    const down = await wizard([FIRST, THIRD], THIRD, { day: 1 });
    const changed = await wizard([FIRST], "Clinics lose more to no shows than to rent. Start with the phone.", { day: 3 });
    const emptied = await wizard([FIRST], "", { day: 2 });
    // Closed without Create, whatever was turned down in it.
    await wizard([FIRST, SECOND, THIRD], null, { day: 4 });
    // The first one offered, used as written.
    await wizard([FIRST], FIRST, { day: 5 });
    await wizard([FIRST, THIRD], THIRD, { day: 6, ctx: other });
    // Another kind's kept draft.
    db.seed("ai_drafts", "ad_wf_1", { ...db.raw("ai_drafts", down), id: "ad_wf_1", kind: "architect" });
    const got = await ANGLE_LOOP.readPairs(ctx, SCOPE, db);
    expect(got.map((p) => p.id)).toEqual([changed, emptied, down]);
    expect(got[2]).toMatchObject({ at: at(1), workspaceId: WS, suggested: THIRD, used: THIRD, wordsChanged: 0, after: expect.stringMatching(/^ad_an_/) });
    expect(got.map((p) => ANGLE_LOOP.changedEnough(p))).toEqual([true, true, true]);
    expect(await ANGLE_LOOP.readPairs(ctx, "article", db)).toEqual([]);
  });

  it("learns nothing from a word changed in the only angle offered", async () => {
    await wizard([FIRST], FIRST.replace("Clinics", "Practices"));
    const [p] = await ANGLE_LOOP.readPairs(ctx, SCOPE, db);
    expect(p).toMatchObject({ wordsChanged: 1, after: null });
    expect(ANGLE_LOOP.changedEnough(p!)).toBe(false);
  });

  it("keeps no chain, so teaches nothing from it, while picks aren't kept", async () => {
    vi.stubEnv("PICKS_KEPT_ENABLED", "false");
    await wizard([FIRST, THIRD], THIRD);
    vi.stubEnv("PICKS_KEPT_ENABLED", "true");
    expect(await ANGLE_LOOP.readPairs(ctx, SCOPE, db)).toEqual([]);
  });

  it("shows the learner what the piece is about and every angle in order, with the customer and figures out and the brand's names in", async () => {
    await wizard([FIRST, SECOND, THIRD], `${THIRD} Then fill the gaps.`);
    const prepared = await ANGLE_LOOP.prepare(ctx, await ANGLE_LOOP.readPairs(ctx, SCOPE, db), db);
    expect(prepared.shown).toEqual([
      {
        draft: [
          "For: How do clinics stop no shows?",
          "(1) Clinics lose more to no shows than to rent, and a reminder text alone won't fix it.",
          "(2) Stop chasing patients: [name] [name] cut no shows by [figure] once Acme Studio filled the gaps.",
          "(3) The front desk is where no shows are won, so start with the phone script.",
        ].join("\n"),
        sent: "Turned down: (1), (2)\nUsed: (3), changed to: The front desk is where no shows are won, so start with the phone script. Then fill the gaps.",
      },
    ]);
    // Refused wherever a learning has the name, as the angles write it inside a sentence.
    for (const named of ["Never write about Okafor Dental", "Okafor opens the story."]) expect(prepared.namesSomeone(named), named).toBe(true);
    expect(prepared.namesSomeone("Say what the front desk does, and name Acme Studio")).toBe(false);
  });

  it("shows the word an angle opens with, and never learns a name by itself there", async () => {
    const angles = ["Preview Acme Studio with one clinic.", "Reminders alone won't fix no shows. Deposits might.", "Okafor cut no shows, but patients forget for other reasons."];
    const id = await wizard(angles, `${angles[2]} Receptionists know them.`);
    const prepared = await ANGLE_LOOP.prepare(ctx, await ANGLE_LOOP.readPairs(ctx, SCOPE, db), db);
    expect(prepared.shown[0]!.draft).toContain(angles.map((a, i) => `(${i + 1}) ${a}`).join("\n"));
    expect(prepared.shown[0]!.sent).toContain("Receptionists know them.");
    const evidence = await ANGLE_LOOP.readEvidence(ctx, SCOPE, [id], db);
    if ("code" in evidence) throw new Error("expected evidence");
    for (const read of [prepared, evidence]) {
      expect(read.namesSomeone("Write about Okafor first.")).toBe(true);
      for (const plain of ["Reminders come first.", "Say what receptionists know."]) expect(read.namesSomeone(plain), plain).toBe(false);
    }
  });

  it("takes a teammate out wherever an angle names one, and never learns one by name", async () => {
    const id = await wizard([FIRST, THIRD], "Nina says it best: patients forget. Ask nina's front desk.");
    const prepared = await ANGLE_LOOP.prepare(ctx, await ANGLE_LOOP.readPairs(ctx, SCOPE, db), db);
    expect(prepared.shown[0]!.sent).toContain("changed to: [person] says it best: patients forget. Ask [person]'s front desk.");
    expect(prepared.namesSomeone("Nina opens the story.")).toBe(true);
    // Whoever used it is looked up, as someone whose first brand this is has no membership row.
    expect((team.names.mock.calls as unknown as Array<[unknown, Array<string | null | undefined>]>)[0]![1]).toContain("uid_1");
    team.names.mockResolvedValueOnce(null);
    await expect(ANGLE_LOOP.readEvidence(ctx, SCOPE, [id], db)).rejects.toThrow("team_names_unread");
  });

  it("says what was used as written, and what was emptied", async () => {
    const written = shownAngles({ topic: "No shows", turnedDown: [FIRST], suggested: THIRD, used: THIRD }, articleNames([], [], []));
    expect(written.sent).toBe("Turned down: (1)\nUsed: (2)");
    const emptied = shownAngles({ topic: "No shows", turnedDown: [FIRST], suggested: THIRD, used: "" }, articleNames([], [], []));
    expect(emptied.sent).toBe("Turned down: (1), (2)\nUsed: (nothing)");
    const alone = shownAngles({ topic: "No shows", turnedDown: [], suggested: THIRD, used: FIRST }, articleNames([], [], []));
    expect(alone).toEqual({ draft: `For: No shows\n(1) ${THIRD}`, sent: `Turned down: (nothing)\nUsed: (1), changed to: ${FIRST}` });
  });

  it("keeps the newest angles turned down when a long chain doesn't all fit, and cuts a long one", () => {
    const down = Array.from({ length: 9 }, (_, i) => `the ${"abcdefghi"[i]} angle ${"word ".repeat(60)}`);
    const shown = shownAngles({ topic: "No shows", turnedDown: down, suggested: THIRD, used: "word ".repeat(300) }, articleNames([], [], []));
    expect(shown.draft.length).toBeLessThanOrEqual(LOOP_RULES.anglesShownChars + 60);
    expect(shown.draft).toContain("the i angle");
    expect(shown.draft).not.toContain("the a angle");
    expect(shown.draft.split("\n").at(-1)).toMatch(new RegExp(`^\\(\\d\\) ${THIRD}$`));
    expect(shown.sent).toMatch(/\[…\]$/);
    expect(shown.sent.length).toBeLessThan(460);
  });

  it("stops at an angle it can't read, and never follows a chain round and round", async () => {
    const id = await wizard([FIRST, THIRD], THIRD);
    const first = (db.raw("ai_drafts", id)!.angle as { after: string }).after;
    // The one turned down points back at the one used.
    db.seed("ai_drafts", first, { ...db.raw("ai_drafts", first), angle: { questionId: null, subjectId: null, after: id } });
    const pairs = await ANGLE_LOOP.readPairs(ctx, SCOPE, db);
    expect((await ANGLE_LOOP.prepare(ctx, pairs, db)).shown[0]!.sent).toBe("Turned down: (1)\nUsed: (2)");
    // Two turned down that point at each other are each shown once.
    const second = await wizard([SECOND], null);
    await declineAngle(ctx, second, { db });
    for (const [one, after] of [[first, second], [second, first]] as const) db.seed("ai_drafts", one, { ...db.raw("ai_drafts", one), angle: { questionId: null, subjectId: null, after } });
    expect((await ANGLE_LOOP.prepare(ctx, pairs, db)).shown[0]!.sent).toBe("Turned down: (1), (2)\nUsed: (3)");
    // Another brand's record reads as missing, and an angle used as written says nothing alone.
    db.seed("ai_drafts", first, { ...db.raw("ai_drafts", first), tenantId: "ten_B" });
    expect((await ANGLE_LOOP.prepare(ctx, pairs, db)).kept).toEqual([]);
  });

  it("stops at an angle for another question: it wasn't turned down for this one", async () => {
    await wizard([FIRST, SECOND, THIRD], THIRD, { questions: ["q_1", "q_2", "q_2"] });
    const pairs = await ANGLE_LOOP.readPairs(ctx, SCOPE, db);
    const shown = (await ANGLE_LOOP.prepare(ctx, pairs, db)).shown[0]!;
    expect(shown.draft).not.toContain("than to rent");
    expect(shown.sent).toBe("Turned down: (1)\nUsed: (2)");
    // With only that one before it, the angle used says nothing alone.
    db = new FakeFirestore();
    await wizard([FIRST, THIRD], THIRD, { questions: ["q_1", "q_2"] });
    expect((await ANGLE_LOOP.prepare(ctx, await ANGLE_LOOP.readPairs(ctx, SCOPE, db), db)).kept).toEqual([]);
  });

  it("reads what the piece is about from its plan as it is now, and leaves out one whose plan is gone", async () => {
    seedPlan("wfp_named", { name: "The winter campaign" });
    await wizard([FIRST, THIRD], THIRD, { day: 2, plan: "wfp_named" });
    await wizard([FIRST, THIRD], THIRD, { day: 1, plan: "wfp_deleted" });
    const pairs = await ANGLE_LOOP.readPairs(ctx, SCOPE, db);
    expect(pairs).toHaveLength(2);
    const prepared = await ANGLE_LOOP.prepare(ctx, pairs, db);
    expect(prepared.kept.map((p) => p.planId)).toEqual(["wfp_named"]);
    expect(prepared.shown[0]!.draft).toMatch(/^For: The winter campaign\n/);
  });

  it("reads as a choice in the learning prompt, with nothing said about what to look for", () => {
    const p = renderPrompt("loops.choice_learnings", { draft_words: ANGLE_LOOP.words(SCOPE), current: "(nothing yet)", pairs: "", max_items: 8, max_chars: 200 });
    expect(p).toContain("Below are choices this team made, about the angle a new piece takes: what YouGrow offered says what the piece is about");
    for (const steer of ["prefer", "for example", "such as", "usually", "should", "tone", "length"]) expect(ANGLE_LOOP.words(SCOPE), steer).not.toContain(steer);
  });

  it("checks a learning's evidence: this brand's angles showing at Create that a person turned down or changed", async () => {
    const a = await wizard([SECOND, THIRD], THIRD, { day: 1 });
    const b = await wizard([FIRST, THIRD], THIRD, { day: 4 });
    const got = await ANGLE_LOOP.readEvidence(ctx, SCOPE, [a, b], db);
    expect(got).toMatchObject({ changed: 2, newestAt: at(4) });
    if ("code" in got) throw new Error("expected evidence");
    // A name in an angle they turned down counts too.
    expect(got.namesSomeone("Leave out what Okafor did")).toBe(true);
    expect(got.namesSomeone("Say what the front desk does")).toBe(false);

    const evidence = { code: "evidence" };
    const turnedDown = (db.raw("ai_drafts", a)!.angle as { after: string }).after;
    expect(await ANGLE_LOOP.readEvidence(ctx, "article", [a, b], db)).toEqual(evidence);
    expect(await ANGLE_LOOP.readEvidence(ctx, SCOPE, [a, "ad_an_missing"], db)).toEqual(evidence);
    expect(await ANGLE_LOOP.readEvidence(ctx, SCOPE, [a, turnedDown], db)).toEqual(evidence);
    expect(await ANGLE_LOOP.readEvidence(ctx, SCOPE, [a, await wizard([FIRST], FIRST)], db)).toEqual(evidence);
    expect(await ANGLE_LOOP.readEvidence(ctx, SCOPE, [a, await wizard([FIRST, THIRD], THIRD, { plan: "wfp_deleted" })], db)).toEqual(evidence);
    // Another brand reads none of Acme's.
    expect(await ANGLE_LOOP.readEvidence(other, SCOPE, [a, b], db)).toEqual(evidence);
    // A read that fails throws, so the learner tries again instead of remembering a refusal.
    reads.brandMap.mockRejectedValueOnce(new Error("map down"));
    await expect(ANGLE_LOOP.readEvidence(ctx, SCOPE, [a, b], db)).rejects.toThrow("map down");
  });

  it("says when each of this brand's workflows was made, and nothing of another's", async () => {
    const a = await wizard([FIRST, THIRD], THIRD, { day: 2 });
    const theirs = await wizard([FIRST, THIRD], THIRD, { ctx: other });
    expect(await ANGLE_LOOP.readAt(ctx, [a, theirs], db)).toEqual([{ id: a, at: at(2) }]);
  });
});

describe("learning from angles", () => {
  const NOW = new Date(at(10));

  it("learns once two workflows on two days bear it out, and keeps only the rules both show, naming nobody", async () => {
    const a = await wizard([FIRST, THIRD], THIRD, { day: 6 });
    const answer = JSON.stringify({ learnings: [{ text: "Start where the work happens, not with the cost.", pairs: [1, 2] }, { text: "Name Okafor Dental.", pairs: [1, 2] }, { text: "Seen once.", pairs: [1] }] });
    const prompts: string[] = [];
    const learn = () =>
      runEditsLearner(ctx, newLearnRun({ deadlineMs: 60_000 }), { db, now: NOW, clock: () => 0, log: vi.fn(), loadTenant: async () => null, loops: [ANGLE_LOOP], synthesize: async (p) => (prompts.push(p), answer) });
    expect((await learn()).outcomes).toEqual([{ scope: SCOPE, outcome: "waiting", why: "floor", have: 1, need: 2 }]);
    const b = await wizard([SECOND, THIRD], THIRD, { day: 8 });
    expect((await learn()).outcomes).toEqual([{ scope: SCOPE, outcome: "learned", v: 1 }]);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("Say what this team consistently chooses, so the next suggestion is closer to it.");
    expect(prompts[0]).toContain("What the team chose:\nTurned down: (1)\nUsed: (2)");
    expect(prompts[0]).not.toContain("Okafor");
    const row = await getPatternVersion(ctx, SCOPE, 1, db);
    expect(row).toMatchObject({ loop: "angle", setBy: "learned", editCounts: { changed: 2, newestAt: at(8) } });
    expect(row?.items?.map((i) => i.text)).toEqual(["Start where the work happens, not with the cost."]);
    expect(row?.evidenceIds?.sort()).toEqual([a, b].sort());
    expect((await readBrandPointers(ctx, db)).scopes[SCOPE]).toMatchObject({ v: 1, setBy: "learned" });
  });

  it("offers Go back when the team turns down more angles after a learning", async () => {
    const adoptedAt = at(-20);
    await appendPatternVersion(
      ctx,
      { channel: SCOPE, version: 1, directive: null, perform: [], avoid: [], judgeRationale: "", evidence: [], createdBy: "auto", createdAt: adoptedAt, loop: "angle", setBy: "learned", items: [{ id: "r1", type: "rule", text: "Start with the cost.", trust: "own_content", from: "edits" }] },
      db,
    );
    const pointers = { scopes: { [SCOPE]: { v: 1, setBy: "learned" as const, adoptedAt } } };
    await runLoopsTransaction(ctx, async (txn) => writeBrandPointersTx(txn, ctx, pointers, db), db);
    // Nearly every angle used is used as written on both sides: only Suggest another says the learning made them worse.
    await mergeLoopDay(ctx, loopDayId.version(TENANT, SCOPE, 0), { c: { content_angle: { none: { made: 44, kept: 38, edited: 1, declined: 5 } } } }, db);
    await mergeLoopDay(ctx, loopDayId.version(TENANT, SCOPE, 1), { c: { content_angle: { learned: { made: 32, kept: 6, edited: 0, declined: 26 } } } }, db);
    const [item] = await runEditVerdicts(ctx, pointers, { db, now: NOW, loops: [ANGLE_LOOP] });
    expect(item).toMatchObject({ scope: SCOPE, v: 1, read: { call: "worse", decidedBy: "check" }, card: "proposed" });
    const [card] = await openGoBackCards(ctx, { db, now: NOW });
    expect(card!.review?.href).toBe("/admin/brand-kit/voice#learned-angles");
    const review = goBackReviewItem(card!, "admin");
    expect(review?.title).toBe("Angles: your team turns down or changes more angles since version 1");
    expect(review?.details?.join(" ")).toContain("Go back to suggesting angles without learned rules?");
  });
});
