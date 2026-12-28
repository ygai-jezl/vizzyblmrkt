import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";

// The cards of the two loops that read choices (Work task 54), end to end on the brand's own store:
// Acme's team ticks pull requests and turns angles down, the learner learns, the card says what, and
// Undo, Edit, Forget and Pause each hold on the learner's next visit. The brand, its customer, the
// pull requests and the angles are made up; only the model's answer is stubbed.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
vi.mock("@/lib/brandMap/store", () => ({ readBrandMap: vi.fn(async () => ({ state: "missing" })) }));
vi.mock("@/lib/auth/adminAuth", () => ({ adminAuth: () => ({ getUsers: async () => ({ users: [] }) }) }));

const { GET, POST } = await import("./route");
const { declineAngle, keepAngle, pairUsedAngle } = await import("@/lib/aiDrafts/places/angle");
const { EditsLearnedCard } = await import("@/components/admin/learned/EditsLearnedCard");
const { ANGLE_CARD_WORDS } = await import("@/lib/loops/editLoops/angleWords");
const { WHATS_NEW_PICKS_CARD_WORDS } = await import("@/lib/loops/editLoops/whatsNewPicksWords");
const { editLoopOfScope } = await import("@/lib/loops/editLoops/registry");
const { runEditsLearner } = await import("@/lib/loops/learners/edits");
const { newLearnRun } = await import("@/lib/loops/learners/votes");
const { getPatternVersion } = await import("@/lib/tenant/patternVersions");
const { ContentPlanSchema } = await import("@/lib/types/contentPlan");
const { whatsNewDraftRow } = await import("@/lib/whatsNew/testing/drafts");
type View = import("@/lib/loops/editLoops/view").EditLearnedView;

const admin: TenantContext = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_maya", role: "admin" };
const START = Date.parse("2027-01-04T09:00:00.000Z");
const DAY = 86_400_000;
let db: FakeFirestore;
let n = 0;

/** A What's new draft approved that day, with one of its two pull requests ticked out. Each draft has pull requests of its own, as each period does. */
async function ticks(day: number): Promise<string> {
  const pull = (number: number, title: string, over: Record<string, unknown> = {}) => ({
    ...{ key: `acme-example/app#${number}`, repo: "acme-example/app", number, title, url: `https://example.test/${number}`, labels: [], kind: "feature", off: false, sortedBy: "ai", reason: null, why: "", evidence: "" },
    ...{ written: true, ticked: null, byDefault: true, ...over },
  });
  const id = `wnd_${++n}`;
  const pulls = [pull(n * 10 + 1, "Fill cancelled visits"), pull(n * 10 + 2, "A new table for staff", { written: false, ticked: "out" })];
  db.seed("whats_new_drafts", id, { ...whatsNewDraftRow({ tenantId: admin.tenantId, connectionId: "pcn_1", status: "approved", lines: [], approvedAt: at(day), approvedBy: "usr_maya" } as never), pulls, id });
  return id;
}

/** A workflow made that day after one angle was turned down. */
async function angles(day: number): Promise<string> {
  const deps = { db, now: () => new Date(at(day)) };
  const made = { made: "content_angle@v0:none" } as never;
  const ask = { questionId: null, subjectId: null };
  const first = await keepAngle(admin, { workspaceId: "ws_1", spark: "No shows cost clinics more than rent.", made, ask: { ...ask, after: null } }, deps);
  await declineAngle(admin, first, deps);
  const spark = "The front desk is where no shows are won.";
  const second = await keepAngle(admin, { workspaceId: "ws_1", spark, made, ask: { ...ask, after: first } }, deps);
  const planId = `wfp_${++n}`;
  const plan = { id: planId, tenantId: admin.tenantId, workspaceId: "ws_1", name: "No shows", strategy: { objective: "product_launch" }, scope: {}, knowledge: {}, topology: {}, graph: { nodes: [], edges: [] }, createdAt: at(day), updatedAt: at(day) };
  db.seed("workspaces/ws_1/content_plans", planId, ContentPlanSchema.parse(plan));
  await pairUsedAngle(admin, { id: second, spark, planId }, deps);
  return second!;
}

const at = (day: number) => new Date(START + day * DAY).toISOString();

const LOOPS = [
  { loop: "whats_new_pulls", scope: "whats_new.pulls", choose: ticks, words: WHATS_NEW_PICKS_CARD_WORDS, rule: "Leave out what only staff see.", from: "2 What's new drafts whose ticks you changed", floor: "After 2 What's new drafts whose ticks you changed, on 2 different days, Vizzy learns from them." },
  { loop: "angle", scope: "content_angle", choose: angles, words: ANGLE_CARD_WORDS, rule: "Start where the work happens.", from: "2 workflows whose angle you turned down or changed", floor: "After 2 workflows whose angle you turned down or changed, on 2 different days, Vizzy learns from them." },
];

const url = (loop: string) => `http://localhost/api/admin/loops/learned?loop=${loop}`;
const card = async (loop: string) => (await (await GET(new Request(url(loop)))).json()) as View;
const act = async (loop: string, body: unknown) => {
  const r = await POST(new Request(url(loop), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
};
/** One visit of the learner that day, with the model saying the rule held in every choice it was shown. */
async function visit(day: number, scope: string, rule: string) {
  vi.setSystemTime(new Date(at(day)));
  const synthesize = vi.fn(async (prompt: string) => JSON.stringify({ learnings: [{ text: rule, pairs: [...prompt.matchAll(/^Pair (\d+)$/gm)].map((m) => Number(m[1])) }] }));
  const r = await runEditsLearner(admin, newLearnRun({ deadlineMs: Number.MAX_SAFE_INTEGER }), { db, now: new Date(at(day)), clock: () => 0, log: vi.fn(), loadTenant: async () => null, loops: [editLoopOfScope(scope)!], synthesize });
  return { outcome: r.outcomes[0], calls: synthesize.mock.calls.length };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  db = new FakeFirestore();
  store.db = db;
  n = 0;
  session.getAdminContext.mockResolvedValue(admin);
  for (const sw of ["NEWSLETTER_WHATS_NEW_ENABLED", "CREATE_SUGGEST_ANGLE_ENABLED", "LOOPS_ENABLED", "AI_DRAFTS_KEPT_ENABLED", "PICKS_KEPT_ENABLED", "WHATS_NEW_LEARNING_ENABLED", "WHATS_NEW_PICKS_LEARNING_ENABLED", "ANGLE_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe.each(LOOPS)("the $loop card", ({ loop, scope, choose, words, rule, from, floor }) => {
  /** Two choices on two days, and the learner's visit on the third. */
  async function learned() {
    await choose(1);
    await choose(2);
    expect(await visit(3, scope, rule)).toEqual({ outcome: { scope, outcome: "learned", v: 1 }, calls: 1 });
  }

  it("says how far it is from learning, then what it learned and from how many choices", async () => {
    expect((await card(loop)).channels).toEqual([expect.objectContaining({ scope, state: "not_yet", rules: [], pendingLine: `${floor} 0 so far.`, canUndo: false, canForget: false })]);
    await choose(1);
    expect((await card(loop)).channels[0]!.pendingLine).toBe(`${floor} 1 so far.`);
    expect((await visit(1, scope, rule)).outcome).toEqual({ scope, outcome: "waiting", why: "floor", have: 1, need: 2 });
    await choose(2);
    expect((await card(loop)).channels[0]!.pendingLine).toMatch(/^On its next run, Vizzy learns from/);
    expect((await visit(3, scope, rule)).outcome).toEqual({ scope, outcome: "learned", v: 1 });
    const view = await card(loop);
    expect(view.channels[0]).toMatchObject({ state: "in_use", v: 1, rules: [rule], versionLine: `Version 1, learned 7 Jan from ${from}`, seen: [expect.stringMatching(/^Seen in 2 of the 2 /)], pendingLine: null, canUndo: true, canForget: true });
    const html = renderToStaticMarkup(createElement(EditsLearnedCard, { initial: view, words, id: "learned" })).replace(/&#x27;/g, "'");
    for (const shown of [words.title, words.lead, words.foot, rule, "In use", ">Undo<", ">More<"]) expect(html).toContain(shown);
    // Another brand sees none of it.
    session.getAdminContext.mockResolvedValue({ ...admin, tenantId: "ten_other" });
    expect((await card(loop)).channels[0]).toMatchObject({ state: "not_yet", rules: [], pendingLine: `${floor} 0 so far.` });
  });

  it("Undo takes the rules out of use, and the same choices never teach them again", async () => {
    await learned();
    expect(await act(loop, { op: "undo", scope })).toMatchObject({ status: 200, body: { ok: true, v: 2, restored: 0 } });
    expect((await card(loop)).channels[0]).toMatchObject({ state: "not_yet", rules: [], pendingLine: `${floor} 0 so far.` });
    expect(await visit(20, scope, rule)).toEqual({ outcome: { scope, outcome: "waiting", why: "floor", have: 0, need: 2 }, calls: 0 });
    // Two new ones do.
    await choose(21);
    await choose(22);
    expect((await visit(23, scope, rule)).outcome).toEqual({ scope, outcome: "learned", v: 3 });
  });

  it("Edit sets the team's own rules, which the learner leaves alone, and refuses a link", async () => {
    await learned();
    expect(await act(loop, { op: "edit", scope, rules: ["See https://example.test/how"] })).toMatchObject({ status: 400, body: { error: "text_refused" } });
    expect(await act(loop, { op: "edit", scope, rules: ["Say it our way."] })).toMatchObject({ status: 200, body: { ok: true, v: 2 } });
    expect((await card(loop)).channels[0]).toMatchObject({ state: "set_by_team", rules: ["Say it our way."], versionLine: "Version 2, set by your team 7 Jan" });
    for (const day of [21, 22, 23]) await choose(day);
    expect(await visit(24, scope, rule)).toEqual({ outcome: { scope, outcome: "waiting", why: "set_by_person" }, calls: 0 });
  });

  it("Forget takes the words out of every version, and never learns from those choices again", async () => {
    await learned();
    expect(await act(loop, { op: "forget", scope })).toMatchObject({ status: 200, body: { ok: true, v: 2 } });
    expect((await card(loop)).channels[0]).toMatchObject({ state: "forgotten", rules: [], canUndo: false, canForget: false });
    expect(JSON.stringify(await getPatternVersion(admin, scope, 1, db))).not.toContain(rule);
    expect(await visit(20, scope, rule)).toEqual({ outcome: { scope, outcome: "waiting", why: "floor", have: 0, need: 2 }, calls: 0 });
    expect((await act(loop, { op: "undo", scope })).status).toBe(409);
  });

  it("Pause keeps the rules in use and learns nothing new until Resume, and never pauses another loop, not even the What's new lines beside the ticks", async () => {
    await learned();
    expect((await act(loop, { op: "pause" })).status).toBe(200);
    for (const day of [21, 22, 23]) await choose(day);
    expect(await visit(24, scope, "Another rule.")).toMatchObject({ outcome: undefined, calls: 0 });
    expect(await card(loop)).toMatchObject({ paused: true, channels: [{ state: "in_use", rules: [rule] }] });
    for (const other of ["whats_new", ...LOOPS.map((l) => l.loop)].filter((l) => l !== loop)) expect(await card(other), other).toMatchObject({ loop: other, paused: false });
    expect((await act(loop, { op: "resume" })).status).toBe(200);
    expect((await visit(25, scope, "Another rule.")).outcome).toEqual({ scope, outcome: "learned", v: 2 });
    expect(await card(loop)).toMatchObject({ paused: false, channels: [{ rules: ["Another rule."] }] });
  });
});
