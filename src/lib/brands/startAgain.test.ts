import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { seedBrand } from "@/lib/tenant/testing/brand";

// What Start again does before it opens a brand, on made up brands. Nothing reaches a project, a
// mailbox or a social account: the database is the test's own, and so is anything that would send.
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()),
  getDb: () => store.db,
}));
/** Who was emailed, and what happens as the next email goes. */
const went = vi.hoisted(() => ({ emails: [] as string[], as: null as null | (() => Promise<unknown>) }));
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  sendEmail: async (m: { to: string }) => {
    went.emails.push(m.to);
    const as = went.as;
    went.as = null;
    await as?.();
    return { sent: true, provider: "mandrill", messageId: "m1" };
  },
}));

import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { processScheduledPosts } from "@/lib/distribute/scheduler";
import { processEmailJobs } from "@/lib/email/delivery";
import { setJourneyState } from "@/lib/journey/service";
import { forTenant, setBrandStopped, type TenantContext } from "@/lib/tenant";
import { ContentPlanSchema } from "@/lib/types/contentPlan";
import { holdBackOverdue, heldBackWords, StartCutShort, whatIsOverdue, type HeldBack } from "./startAgain";
import { checkStart, startBrand } from "./stop";

const NOW = Date.parse("2026-12-28T10:00:00.000Z");
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
const DUE = at(-24 * 60);
const LATER = at(3 * 24 * 60);
const TIDEWELL: TenantContext = { tenantId: "ten_tidewell", region: "us", source: "system" };
const QUEUES = ["campaign_scheduled_posts", "email_jobs", "broadcasts", "invites", "invite_waves", "raise_docs", "journeys", "lifecycle_journeys"];
const PLANS = "workspaces/ws_1/content_plans";

let db: FakeFirestore;
const everything = () => structuredClone(Object.fromEntries([...QUEUES, PLANS, "tenants", "organisation_changes"].map((c) => [c, db.dump(c)])));
const NOTHING: HeldBack = { posts: 0, newsletters: 0, invites: 0, updates: 0, unsure: 0, comments: 0, offboarding: 0, journeys: 0, apps: 0 };

function post(id: string, over: Record<string, unknown> = {}) {
  db.seed("campaign_scheduled_posts", id, {
    tenantId: "ten_tidewell", workspaceId: "ws_1", contentPlanId: "plan_1", nodeId: id, channel: "linkedin", format: null, jobKind: "publish", status: "pending", dedupeKey: id,
    scheduledAt: DUE, attempts: 0, claimedAt: null, body: "Free safety checks this Saturday.", publishedRef: null, lastError: null, createdAt: DUE, processedAt: null, ...over,
  });
  return id;
}
const postNow = (id: string) => db.raw("campaign_scheduled_posts", id);

function job(id: string, type: string, payload: Record<string, unknown>, over: Record<string, unknown> = {}) {
  db.seed("email_jobs", id, { tenantId: "ten_tidewell", campaignId: "lau_1", type, status: "pending", dedupeKey: id, scheduledAt: DUE, attempts: 0, claimedAt: null, payload, createdAt: DUE, ...over });
  return id;
}
const jobNow = (id: string) => db.raw("email_jobs", id);

function newsletter(id: string, over: Record<string, unknown> = {}, jobOver: Record<string, unknown> = {}) {
  db.seed("broadcasts", id, { tenantId: "ten_tidewell", campaignId: "lau_1", name: "June rides", subject: "June rides", body: "<p>Hi</p>", status: "scheduled", scheduledAt: DUE, createdAt: DUE, ...over });
  return job(`broadcast:${id}`, "broadcast", { broadcastId: id }, jobOver);
}

function invite(id: string, over: Record<string, unknown> = {}, jobOver: Record<string, unknown> = {}) {
  db.seed("invites", id, { tenantId: "ten_tidewell", campaignId: "lau_1", waveId: "wave_1", signupId: `su_${id}`, connectionId: "pcn_1", code: "x", status: "queued", invited: false, signedUp: false, activated: false, createdAt: DUE, updatedAt: DUE, ...over });
  return job(`invite:${id}`, "invite", { inviteId: id }, jobOver);
}

const UPDATE = "ru_aaaaaaaaaaaa";
/** An update sent to `to`, with an email still waiting for each of `waiting`. */
function update(to: string[], waiting: string[]) {
  db.seed("raise_docs", UPDATE, {
    tenantId: "ten_tidewell", kind: "update", status: "sent", month: "2026-11", title: "November", intro: "A good month.", numbers: [], wins: [], hard: [], help: [], version: 3,
    createdAt: DUE, createdBy: "u_ana", updatedAt: DUE, updatedBy: "u_ana",
    sent: { at: DUE, by: "u_ana", recipients: to.length, queued: to.length, to, subject: "November", html: "<p>x</p>", text: "x", from: "Tidewell <hello@tidewell.test>" },
  });
  return waiting.map((id) => job(`raise_update:${UPDATE}:${id}`, "raise_update", { updateId: UPDATE, signupId: id }));
}
const updateNow = () => db.raw("raise_docs", UPDATE)?.sent as { recipients: number; queued: number; stopped?: true; unsure?: number };

/** A running journey on the original engine, with the steps people are waiting for. */
function journey(launch: string, steps: Record<string, Record<string, unknown>> = {}, status = "active") {
  const id = `journey_${launch}`;
  db.seed("journeys", id, { tenantId: "ten_tidewell", campaignId: launch, status, graph: { nodes: [], edges: [] }, createdAt: DUE, updatedAt: DUE });
  for (const [who, over] of Object.entries(steps)) job(`journey:${id}:email1:${who}`, "journey_step", { journeyId: id, nodeId: "email1", signupId: who }, { campaignId: launch, ...over });
  return id;
}
const lifecycle = (id: string, over: Record<string, unknown> = {}) =>
  db.seed("lifecycle_journeys", id, { tenantId: "ten_tidewell", name: id, status: "active", createdAt: DUE, updatedAt: DUE, ...over });

/** A journey's mark that going live has looked for new users (src/lib/lifecycle/goLive.ts), so it won't again. */
const LOOKED = { status: "done", cursor: null, enrolled: 3, updatedAt: DUE };
const connection = (id: string, over: Record<string, unknown> = {}) => db.seed("product_connections", id, { tenantId: "ten_tidewell", name: "Tidewell app", kind: "custom", status: "active", ...over });

/** A bike shop stopped with one of everything due, and one of each to come. */
function busyShop() {
  post("p_due");
  post("p_later", { scheduledAt: LATER });
  // Its post went out four days ago, a day longer than it had to earn the comment.
  post("c_due", { jobKind: "auto_plug_comment", createdAt: at(-4 * 24 * 60) });
  newsletter("b_due");
  newsletter("b_later", { scheduledAt: LATER }, { scheduledAt: LATER });
  invite("i_due");
  invite("i_later", {}, { scheduledAt: LATER });
  update(["su_ann", "su_ben", "su_cal"], ["su_ben", "su_cal"]);
  job("off_due", "lifecycle", { signupId: "su_dee" });
  journey("lau_1", { su_eve: {}, su_fay: { scheduledAt: LATER } });
  lifecycle("lj_1", { audience: { kind: "product", connectionId: "pcn_1" }, goLiveSweep: LOOKED });
  connection("pcn_1");
  connection("pcn_old", { status: "revoked" });
}
const BUSY: HeldBack = { posts: 1, newsletters: 1, invites: 1, updates: 2, unsure: 0, comments: 1, offboarding: 1, journeys: 2, apps: 1 };

/** A fresh database with the shop in it, stopped two days ago. */
function stoppedShop() {
  db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_main");
  seedBrand(db, "ten_tidewell", { status: "suspended", stoppedAt: at(-48 * 60), tenantName: "Tidewell Bike Repairs" });
  db.seed("invite_waves", "wave_1", { tenantId: "ten_tidewell", campaignId: "lau_1", status: "sent" });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "ten_main");
  went.emails = [];
  went.as = null;
  stoppedShop();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("what came due while a brand was stopped", () => {
  it("is held back by kind, with the reason, and what is due later keeps its time", async () => {
    busyShop();
    await expect(holdBackOverdue(TIDEWELL)).resolves.toEqual(BUSY);

    expect(postNow("p_due")).toMatchObject({ status: "failed", lastError: "brand_stopped", processedAt: at(0), publishedRef: null });
    expect(postNow("c_due")).toMatchObject({ status: "failed", lastError: "brand_stopped" });
    expect(postNow("p_later")).toMatchObject({ status: "pending", scheduledAt: LATER, lastError: null });

    expect(db.raw("broadcasts", "b_due")).toMatchObject({ status: "failed", lastError: "brand_stopped", scheduledAt: null });
    expect(jobNow("broadcast:b_due")).toMatchObject({ status: "failed", lastError: "brand_stopped" });
    expect(db.raw("broadcasts", "b_later")).toMatchObject({ status: "scheduled", scheduledAt: LATER });
    expect(jobNow("broadcast:b_later")).toMatchObject({ status: "pending", scheduledAt: LATER });

    expect(db.raw("invites", "i_due")).toMatchObject({ status: "skipped", skipReason: "brand_stopped", invited: false });
    // Its job is gone, so a later wave can queue it again.
    expect(jobNow("invite:i_due")).toBeUndefined();
    expect(db.raw("invites", "i_later")).toMatchObject({ status: "queued" });
    expect(jobNow("invite:i_later")).toMatchObject({ status: "pending" });

    // One of three had it. Finish sending on its page queues the two it says haven't.
    expect(updateNow()).toMatchObject({ recipients: 3, queued: 1, stopped: true });
    expect(updateNow()).not.toHaveProperty("unsure");
    expect(jobNow(`raise_update:${UPDATE}:su_ben`)).toBeUndefined();
    expect(jobNow(`raise_update:${UPDATE}:su_cal`)).toBeUndefined();

    expect(jobNow("off_due")).toMatchObject({ status: "done", endedReason: "brand_stopped" });
  });

  it.each([["an hour behind", -60], ["an hour ahead", 60]])("goes by Google's clock, also on a computer that is %s", async (_off, minutes) => {
    post("p_half_hour_ago", { scheduledAt: at(-30) });
    post("p_in_half_an_hour", { scheduledAt: at(30) });
    db.readsAt = () => NOW;
    vi.setSystemTime(NOW + minutes * 60_000);
    await expect(whatIsOverdue(TIDEWELL)).resolves.toEqual({ ...NOTHING, posts: 1 });
    await expect(holdBackOverdue(TIDEWELL)).resolves.toEqual({ ...NOTHING, posts: 1 });
    expect(postNow("p_half_hour_ago")).toMatchObject({ status: "failed", lastError: "brand_stopped", processedAt: at(0) });
    expect(postNow("p_in_half_an_hour")).toMatchObject({ status: "pending", scheduledAt: at(30) });
  });

  it("brings its running journeys back paused with everyone's place kept, on both engines", async () => {
    const id = journey("lau_1", { su_eve: {}, su_fay: { scheduledAt: LATER } });
    journey("lau_2", { su_gus: {} }, "paused");
    lifecycle("lj_on", { audience: { kind: "product", connectionId: "pcn_1" }, goLiveSweep: LOOKED });
    lifecycle("lj_draft", { status: "draft" });
    lifecycle("lj_paused", { status: "paused", goLiveSweep: LOOKED });
    await expect(holdBackOverdue(TIDEWELL)).resolves.toEqual({ ...NOTHING, journeys: 2 });
    expect(db.raw("journeys", id)).toMatchObject({ status: "paused" });
    // Both wait, each since it came due: nobody's sequence ends because the brand was stopped.
    expect(jobNow(`journey:${id}:email1:su_eve`)).toMatchObject({ status: "held", heldReason: "journey_paused", heldAt: DUE, scheduledAt: DUE });
    expect(jobNow(`journey:${id}:email1:su_fay`)).toMatchObject({ status: "held", heldAt: LATER, scheduledAt: LATER });
    // Turned on again, it looks for the new users who came meanwhile.
    expect(db.raw("lifecycle_journeys", "lj_on")).toMatchObject({ status: "paused", updatedAt: at(0), goLiveSweep: null });
    expect(db.raw("lifecycle_journeys", "lj_on")).not.toHaveProperty("pausedWithLaunch");
    expect(db.raw("lifecycle_journeys", "lj_draft")).toMatchObject({ status: "draft", updatedAt: DUE });
    // One that was paused already is as it was.
    expect(db.raw("journeys", "journey_lau_2")).toMatchObject({ status: "paused", updatedAt: DUE });
    expect(db.raw("lifecycle_journeys", "lj_paused")).toMatchObject({ status: "paused", updatedAt: DUE, goLiveSweep: LOOKED });
    expect(jobNow("journey:journey_lau_2:email1:su_gus")).toMatchObject({ status: "pending" });
  });

  it("counts a launch that moved engines as the one journey its page shows", async () => {
    journey("lau_1");
    lifecycle("lj_moved", { audience: { kind: "waitlist", campaignId: "lau_1" } });
    lifecycle("lj_other", { audience: { kind: "waitlist", campaignId: "lau_9" } });
    await expect(whatIsOverdue(TIDEWELL)).resolves.toMatchObject({ journeys: 2 });
    await expect(holdBackOverdue(TIDEWELL)).resolves.toMatchObject({ journeys: 2 });
    expect(db.raw("lifecycle_journeys", "lj_moved")).toMatchObject({ status: "paused", pausedWithLaunch: true });
  });

  it("names the brand's own apps, one it had paused there too, and never a Sandbox or one it disconnected", async () => {
    connection("pcn_box", { kind: "sandbox" });
    await expect(whatIsOverdue(TIDEWELL)).resolves.toEqual(NOTHING);
    connection("pcn_old", { status: "revoked" });
    connection("pcn_1");
    connection("pcn_2", { status: "paused" });
    db.seed("product_connections", "pcn_harbour", { ...db.raw("product_connections", "pcn_1"), tenantId: "ten_harbour" });
    await expect(whatIsOverdue(TIDEWELL)).resolves.toEqual({ ...NOTHING, apps: 2 });
  });

  it("marks the post's place in its content plan, as its own worker does when one fails", async () => {
    const plan = ContentPlanSchema.parse({
      id: "plan_1", tenantId: "ten_tidewell", workspaceId: "ws_1", name: "June", strategy: { objective: "product_launch" }, scope: {}, knowledge: {}, topology: {},
      graph: { nodes: [{ id: "p_due", type: "spoke", channel: "linkedin", role: "LinkedIn post", position: { x: 0, y: 0 }, body: "x", status: "approved", distributionStatus: "scheduled", scheduledAt: DUE }], edges: [] },
      createdAt: DUE, updatedAt: DUE,
    });
    db.seed(PLANS, "plan_1", plan);
    post("p_due");
    await holdBackOverdue(TIDEWELL);
    const kept = db.raw(PLANS, "plan_1") as { graph: { nodes: unknown[] }; "graph.nodes"?: unknown[] };
    // The fake keeps an update of one field under its path.
    expect(kept["graph.nodes"] ?? kept.graph.nodes).toMatchObject([{ id: "p_due", distributionStatus: "failed" }]);
  });

  it("lets a comment go on waiting under a post that still has time to earn it, however short the stop", async () => {
    post("c_looks", { jobKind: "auto_plug_comment", channel: "x", createdAt: at(-3 * 24 * 60) });
    post("c_over", { jobKind: "auto_plug_comment", channel: "x", createdAt: at(-3 * 24 * 60 - 1) });
    post("c_unknown", { jobKind: "auto_plug_comment", channel: "x", createdAt: "" });
    await expect(holdBackOverdue(TIDEWELL)).resolves.toEqual({ ...NOTHING, comments: 2 });
    expect(postNow("c_looks")).toMatchObject({ status: "pending", scheduledAt: DUE, lastError: null });
  });

  it("says something its worker was on may have gone out, where it goes out for real", async () => {
    const cut = { status: "processing", claimedAt: at(-60) };
    post("p_x", { channel: "x", ...cut });
    post("p_li", cut);
    // On these a person posts it by hand, so it can't have gone.
    post("p_blog", { channel: "blog", ...cut });
    newsletter("b_cut", { status: "sending", mailchimpCampaignId: "mc_1" }, cut);
    newsletter("b_early", { status: "sending" }, cut);
    // The same for emails to one person. A comment waiting under a post is only a look at the post.
    invite("i_cut", {}, cut);
    invite("i_due");
    update(["su_ann", "su_ben", "su_cal"], ["su_ben", "su_cal"]);
    Object.assign(jobNow(`raise_update:${UPDATE}:su_ben`)!, cut);
    post("c_cut", { jobKind: "auto_plug_comment", channel: "x", createdAt: at(-5 * 24 * 60), ...cut });
    await expect(holdBackOverdue(TIDEWELL)).resolves.toEqual({ ...NOTHING, posts: 3, newsletters: 2, invites: 2, updates: 2, unsure: 5, comments: 1 });
    expect(postNow("c_cut")?.lastError).toBe("brand_stopped");
    expect(["p_x", "p_li", "p_blog"].map((id) => postNow(id)?.lastError)).toEqual(["brand_stopped_as_it_went", "brand_stopped_as_it_went", "brand_stopped"]);
    expect(["b_cut", "b_early"].map((id) => db.raw("broadcasts", id)?.lastError)).toEqual(["brand_stopped_as_it_went", "brand_stopped"]);
    expect(["i_cut", "i_due"].map((id) => db.raw("invites", id))).toMatchObject([
      { status: "skipped", skipReason: "brand_stopped_as_it_went" },
      { status: "skipped", skipReason: "brand_stopped" },
    ]);
    expect(updateNow()).toMatchObject({ recipients: 3, queued: 1, stopped: true, unsure: 1 });
  });

  it("counts everyone who hasn't had an update its Send was still queueing", async () => {
    const people = Array.from({ length: 100 }, (_, i) => `su_${i}`);
    // Fifty were queued before the Send was cut off. Twenty of those had it.
    update(people, people.slice(0, 50));
    Object.assign(updateNow(), { queued: 0 });
    for (const who of people.slice(0, 20)) Object.assign(jobNow(`raise_update:${UPDATE}:${who}`)!, { status: "done", emailSentAt: DUE });
    // Last month's went to all of them.
    for (const who of people) job(`raise_update:ru_bbbbbbbbbbbb:${who}`, "raise_update", { updateId: "ru_bbbbbbbbbbbb", signupId: who }, { status: "done", emailSentAt: DUE });
    await expect(holdBackOverdue(TIDEWELL)).resolves.toEqual({ ...NOTHING, updates: 30 });
    expect(updateNow()).toMatchObject({ recipients: 100, queued: 20, stopped: true });
    expect(db.dump("email_jobs")).toHaveLength(20 + 100);
  });

  it("leaves what went out, what was cancelled, what a worker is on now, and what sends nothing", async () => {
    post("p_out", { status: "processing", claimedAt: at(-60), publishedRef: { platform: "x", remoteId: "1", publishedAt: DUE } });
    post("p_on_it", { status: "processing", claimedAt: at(-1) });
    post("p_done", { status: "done" });
    post("p_numbers", { jobKind: "performance_fetch" });
    newsletter("b_out", { status: "sent", sentAt: DUE });
    job("broadcast:gone", "broadcast", { broadcastId: "gone" });
    invite("i_out", { status: "sent", invited: true });
    invite("i_out_job", {}, { emailSentAt: DUE });
    db.seed("invite_waves", "wave_off", { tenantId: "ten_tidewell", campaignId: "lau_1", status: "cancelled" });
    invite("i_cancelled", { waveId: "wave_off" });
    invite("i_left", { status: "skipped", skipReason: "left_waitlist" });
    job("ru_gone", "raise_update", { updateId: "ru_bbbbbbbbbbbb", signupId: "su_ann" });
    job("off_out", "lifecycle", {}, { status: "processing", claimedAt: at(-60), emailSentAt: DUE });
    for (const type of ["contact_enrich", "contact_erase", "person_repoint"]) job(type, type, {});
    const before = everything();
    await expect(whatIsOverdue(TIDEWELL)).resolves.toMatchObject({ ...NOTHING, updates: 1 });
    await expect(holdBackOverdue(TIDEWELL)).resolves.toEqual(NOTHING);
    expect(everything()).toEqual(before);
  });

  it("leaves an email a slow worker sends as this runs", async () => {
    const id = job("off_slow", "lifecycle", {}, { status: "processing", claimedAt: at(-60) });
    // Between this reading the job and marking it, as the worker that has it would.
    db.onBeforeCommit = async () => void (await forTenant(TIDEWELL).emailJobs.update(id, { emailSentAt: at(0) }));
    await expect(holdBackOverdue(TIDEWELL)).resolves.toEqual(NOTHING);
    expect(jobNow(id)).toMatchObject({ status: "processing", emailSentAt: at(0) });
    expect(jobNow(id)).not.toHaveProperty("endedReason");
  });

  it("never reaches another brand's queue", async () => {
    busyShop();
    for (const c of QUEUES) for (const row of db.dump(c)) db.seed(c, `h_${String(row.id)}`, { ...row, tenantId: "ten_harbour" });
    const theirs = () => JSON.stringify(QUEUES.map((c) => db.dump(c).filter((r) => r.tenantId === "ten_harbour")));
    const before = theirs();
    await expect(holdBackOverdue(TIDEWELL)).resolves.toEqual(BUSY);
    expect(theirs()).toBe(before);
  });

  it("goes through a queue longer than it reads at a time, changing rows on the way", async () => {
    for (let i = 0; i < 650; i += 1) job(`off_${i}`, "lifecycle", {}, i % 100 === 7 ? { scheduledAt: LATER } : {});
    await expect(whatIsOverdue(TIDEWELL)).resolves.toMatchObject({ offboarding: 643 });
    await expect(holdBackOverdue(TIDEWELL)).resolves.toEqual({ ...NOTHING, offboarding: 643 });
    expect(db.dump("email_jobs").filter((j) => j.status === "pending")).toHaveLength(7);
  });

  it("that fails part way says how much it held back, once whatever was under way is done", async () => {
    for (let i = 0; i < 90; i += 1) job(`off_${i}`, "lifecycle", {});
    const dropped = () => db.dump("email_jobs").filter((j) => j.status === "done").length;
    let writes = 0;
    db.writeFails = () => (writes += 1) === 30;
    const cut = (await holdBackOverdue(TIDEWELL).catch((err: unknown) => err)) as StartCutShort;
    const then = dropped();
    db.writeFails = undefined;
    expect(cut).toBeInstanceOf(StartCutShort);
    expect(cut.message).toContain("turned down");
    expect(cut.held).toEqual({ ...NOTHING, offboarding: then });
    // It began no more once one had failed, and none of the others went on behind its back.
    expect(then).toBeGreaterThanOrEqual(29);
    expect(then).toBeLessThan(60);
    await new Promise((r) => setImmediate(r));
    expect(dropped()).toBe(then);
    await expect(holdBackOverdue(TIDEWELL)).resolves.toEqual({ ...NOTHING, offboarding: 90 - then });
  });
});

describe("Start again", () => {
  const status = () => db.raw("tenants", "ten_tidewell")?.status;
  const start = () => startBrand("ten_tidewell", { actor: "script:sam" });

  it("opens the brand with nothing for its workers to send, and what is due later goes at its time", async () => {
    busyShop();
    await expect(start()).resolves.toMatchObject({ ok: true, brand: { id: "ten_tidewell" }, held: BUSY });
    expect(status()).toBe("active");
    await expect(processEmailJobs(TIDEWELL, 100)).resolves.toMatchObject({ processed: 0 });
    await expect(processScheduledPosts(TIDEWELL, 100)).resolves.toMatchObject({ processed: 0 });
    expect(went.emails).toEqual([]);
    // Three days on: the post, the newsletter and the invite that weren't due until now.
    vi.setSystemTime(Date.parse(LATER) + 60_000);
    await expect(processEmailJobs(TIDEWELL, 100)).resolves.toMatchObject({ processed: 2 });
    await expect(processScheduledPosts(TIDEWELL, 100)).resolves.toMatchObject({ processed: 1 });
  });

  it("would have sent the lot without it", async () => {
    // The same shop, opened by its status alone: what the test above would miss if it looked at nothing.
    busyShop();
    await expect(processEmailJobs(TIDEWELL, 100)).resolves.toMatchObject({ processed: 6 });
    await expect(processScheduledPosts(TIDEWELL, 100)).resolves.toMatchObject({ processed: 2 });
  });

  it("wherever it fails the brand stays stopped, and running it again ends in the same place", async () => {
    // A post's badge in its plan is only marked if it can be: that failing isn't in the way.
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const busier = () => {
      busyShop();
      const cut = { status: "processing", claimedAt: at(-60) };
      post("p_cut", { channel: "x", ...cut });
      newsletter("b_cut", { status: "sending", mailchimpCampaignId: "mc_1" }, cut);
      invite("i_cut", {}, cut);
      Object.assign(jobNow(`raise_update:${UPDATE}:su_cal`)!, cut);
      // The journey's launch moved engines, so it has one there too.
      lifecycle("lj_moved", { audience: { kind: "waitlist", campaignId: "lau_1" } });
    };
    const all: HeldBack = { ...BUSY, posts: 2, newsletters: 2, invites: 2, unsure: 4 };
    busier();
    await expect(start()).resolves.toMatchObject({ held: all });
    const clean = everything();
    let failed = 0;
    for (let n = 1; ; n += 1) {
      stoppedShop();
      busier();
      let writes = 0;
      db.writeFails = () => (writes += 1) === n;
      const first = await start().catch((err: unknown) => err);
      db.writeFails = undefined;
      if (writes < n) break;
      if (first instanceof Error) {
        failed += 1;
        expect(status(), `failed at write ${n}`).toBe("suspended");
        expect(first, `at write ${n}`).toBeInstanceOf(StartCutShort);
        const { held } = first as StartCutShort;
        const again = await start();
        if (!again.ok) throw new Error(`it wouldn't start after write ${n}`);
        // Between them the two runs say all of it, and nothing twice. What its app has to do is said by the one that opens it.
        const both = Object.fromEntries(Object.entries(again.held).map(([kind, m]) => [kind, m + (kind === "apps" ? 0 : held[kind as keyof HeldBack])]));
        expect(both, `said after write ${n}`).toEqual(all);
      }
      expect(everything(), `after write ${n}`).toEqual(clean);
    }
    // Three posts, two newsletters and their jobs, two invites and theirs, the update and its two emails,
    // the offboarding email, the other journey twice, the moved one, two steps, their journey, and opening the brand.
    expect(failed).toBe(22);
  });

  it("asked again, says it's open and changes nothing", async () => {
    busyShop();
    await start();
    const before = everything();
    await expect(start()).resolves.toEqual({ ok: false, why: "open" });
    await expect(checkStart("ten_tidewell")).resolves.toEqual({ ok: false, why: "open" });
    await expect(holdBackOverdue(TIDEWELL)).resolves.toEqual({ ...NOTHING, apps: 1 });
    expect(everything()).toEqual(before);
    await expect(startBrand("ten_nobody", { actor: "script:sam" })).resolves.toEqual({ ok: false, why: "no_brand" });
    await expect(checkStart("ten_nobody")).resolves.toEqual({ ok: false, why: "no_brand" });
  });

  it("a look first says the same and writes nothing", async () => {
    busyShop();
    const before = everything();
    await expect(checkStart("ten_tidewell")).resolves.toMatchObject({ ok: true, held: BUSY });
    expect(everything()).toEqual(before);
  });
});

describe("a step a worker is on as the brand is stopped and started again at once", () => {
  const FIRST = "journey:journey_lau_1:email1:su_eve";
  const NEXT = "journey:journey_lau_1:email2:su_eve";
  const MIN = 60_000;
  const DAY = 24 * 60 * MIN;
  const node = (id: string, type: string, data: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data });
  const work = () => processEmailJobs(TIDEWELL, 25);
  const press = (action: "activate" | "pause") => setJourneyState(TIDEWELL, "lau_1", action);
  const stopAndStart = async () => {
    await setBrandStopped("ten_tidewell", { stopped: true, actor: "script:sam" });
    await expect(startBrand("ten_tidewell", { actor: "script:sam" })).resolves.toMatchObject({ ok: true, held: { journeys: 1 } });
  };

  // On a copy where pausing a journey ends its people's sequences, as every copy does unless it says otherwise.
  beforeEach(() => {
    vi.stubEnv("WAITLIST_JOURNEY_HOLD_ON_PAUSE", "");
    seedBrand(db, "ten_tidewell", { tenantName: "Tidewell Bike Repairs", privacyPolicyUrl: "https://tidewell.test/privacy" });
    db.seed("campaigns", "lau_1", { tenantId: "ten_tidewell", waitlistName: "Tidewell", archivedAt: null });
    db.seed("signups", "su_eve", { tenantId: "ten_tidewell", campaignId: "lau_1", status: "verified_active", email: "eve@example.test", createdAt: DUE });
    journey("lau_1", { su_eve: {} });
    Object.assign(db.raw("journeys", "journey_lau_1")!, {
      graph: {
        nodes: [node("trigger", "trigger"), node("email1", "email", { subject: "Welcome", body: "Hi" }), node("wait1", "wait", { waitHours: 24 }), node("email2", "email", { subject: "Next", body: "More" })],
        edges: [["trigger", "email1"], ["email1", "wait1"], ["wait1", "email2"]].map(([source, target]) => ({ id: `${source}_${target}`, source, target, sourceHandle: null })),
      },
    });
  });

  it("keeps the place of somebody whose email was just going out: the next one waits for the journey", async () => {
    went.as = stopAndStart;
    await work();
    expect(went.emails).toEqual(["eve@example.test"]);
    expect(jobNow(NEXT)).toMatchObject({ status: "pending" });
    vi.setSystemTime(NOW + DAY + MIN);
    await work();
    expect(jobNow(NEXT)).toMatchObject({ status: "held", heldReason: "journey_paused" });
    expect(went.emails).toHaveLength(1);
    await expect(press("activate")).resolves.toMatchObject({ ok: true, held: { released: 1 } });
    expect(went.emails).toEqual(["eve@example.test", "eve@example.test"]);
  });

  it("keeps the place of somebody whose worker died on their email", async () => {
    Object.assign(jobNow(FIRST)!, { status: "processing", claimedAt: at(-2), attempts: 1 });
    await stopAndStart();
    vi.setSystemTime(NOW + 10 * MIN);
    await work();
    expect(jobNow(FIRST)).toMatchObject({ status: "held", heldReason: "journey_paused" });
    await expect(press("activate")).resolves.toMatchObject({ ok: true, held: { released: 1 } });
    expect(went.emails).toEqual(["eve@example.test"]);
  });

  it("goes by the copy's own rule again once somebody has turned it on", async () => {
    await stopAndStart();
    await press("activate");
    expect(went.emails).toEqual(["eve@example.test"]);
    await press("pause");
    vi.setSystemTime(NOW + DAY + MIN);
    await work();
    expect(jobNow(NEXT)).toMatchObject({ status: "done" });
    expect(went.emails).toHaveLength(1);
  });
});

describe("the words", () => {
  it("name each kind, one or many, and what happens next", () => {
    expect(heldBackWords({ ...BUSY, newsletters: 2, invites: 1_200 })).toEqual([
      "Due while it was stopped, so marked not sent: 1 post, 2 newsletters or emails to a list, 1,200 invites and 2 investor update emails. Someone in the brand can send them again if they're still wanted.",
      "Too late now, so dropped: 1 comment waiting under a post and 1 offboarding email. Nothing can send them again.",
      "2 journeys come back paused, with everyone's place kept. Someone in the brand turns them on again. Whoever has waited too long by then leaves instead.",
      "What its app sent while it was stopped was refused, so people who were active can look quiet. Wait a minute after it opens, then have the app send every user's current state again, before anyone turns a journey on. Have it send them once more when the journeys are on, so whoever signed up meanwhile is taken in. A journey leaves out sign-ups older than its settings say, 72 hours unless changed, so after a longer stop raise \"Ignore events older than (hours)\" and publish it first.",
    ]);
    expect(heldBackWords({ ...NOTHING, apps: 2 }).at(-1)).toBe(
      "What its 2 apps sent while it was stopped was refused, so people who were active can look quiet. Wait a minute after it opens, then have each app send every user's current state again, before anyone turns a journey on. Have each send them once more when the journeys are on, so whoever signed up meanwhile is taken in. A journey leaves out sign-ups older than its settings say, 72 hours unless changed, so after a longer stop raise \"Ignore events older than (hours)\" and publish it first.",
    );
    expect(heldBackWords({ ...NOTHING, posts: 1, journeys: 1 })).toEqual([
      "Due while it was stopped, so marked not sent: 1 post. Someone in the brand can send it again if it's still wanted.",
      "1 journey comes back paused, with everyone's place kept. Someone in the brand turns it on again. Whoever has waited too long by then leaves it instead.",
    ]);
    expect(heldBackWords(NOTHING)).toEqual(["Nothing is waiting that came due while it was stopped.", "It has no running journeys to pause."]);
    expect(heldBackWords({ ...NOTHING, offboarding: 1 })[0]).toBe("Too late now, so dropped: 1 offboarding email. Nothing can send it again.");
    expect(heldBackWords({ ...NOTHING, posts: 1, unsure: 1 })[0]).toContain("It was on its way as the brand stopped, so check whether it went first.");
    expect(heldBackWords({ ...NOTHING, posts: 2, unsure: 1 })[0]).toContain("1 of them was on its way as the brand stopped, so check whether it went first.");
    expect(heldBackWords({ ...NOTHING, posts: 9, unsure: 2 })[0]).toContain("2 of them were on their way as the brand stopped, so check whether they went first.");
  });

  it("after a run that failed say only what it did", () => {
    const [sent, dropped, journeys] = heldBackWords(BUSY);
    expect(heldBackWords(BUSY, { cutShort: true })).toEqual([sent, dropped, journeys]);
    expect(heldBackWords({ ...NOTHING, journeys: 1, apps: 1 }, { cutShort: true })).toEqual([heldBackWords({ ...NOTHING, journeys: 1 })[1]]);
    expect(heldBackWords({ ...NOTHING, apps: 1 }, { cutShort: true })).toEqual([]);
  });

  it("keep the house rules", () => {
    for (const held of [NOTHING, BUSY, { ...NOTHING, posts: 1, journeys: 1 }, { ...NOTHING, comments: 3, updates: 1, offboarding: 4, apps: 2 }, { ...NOTHING, invites: 3, unsure: 2 }])
      for (const line of heldBackWords(held)) {
        expect(dashesIn(line)).toEqual([]);
        expect(aiTellsIn(line)).toEqual([]);
      }
  });
});
