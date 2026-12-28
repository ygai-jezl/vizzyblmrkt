import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { introLearningOn } from "@/lib/raise/said/testing/env";

// What an edit loop learned, by the loop's name: the loop on, same origin, a session, the admin
// role for any change, then a strict body. The brand and the member come from the session.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const review = vi.hoisted(() => ({ forgetReviewCount: vi.fn() }));
vi.mock("@/lib/review/summary", () => review);
const actions = vi.hoisted(() => ({
  undoEditRules: vi.fn(async () => ({ ok: true, v: 3, restored: 1 })),
  editEditRules: vi.fn(async () => ({ ok: true, v: 3 })),
  forgetEditRules: vi.fn(async () => ({ ok: true, v: 3 })),
  setEditLearningPaused: vi.fn(async () => ({ ok: true })),
  keepEditRules: vi.fn(async () => ({ ok: true, v: 2 })),
  goBackEditRules: vi.fn(async () => ({ ok: true, v: 3, restored: 1 })),
}));
vi.mock("@/lib/loops/editLoops/actions", () => actions);
const views = vi.hoisted(() => ({ editLearnedView: vi.fn(async () => ({ loop: "intro", role: "member", paused: false, channels: [] })) }));
vi.mock("@/lib/loops/editLoops/view", () => views);

const { GET, POST } = await import("./route");

const admin = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_maya", role: "admin" };
const member = { ...admin, userId: "usr_sam", role: "member" };
const L = expect.objectContaining({ loop: "intro", kind: "raise_intro" });
const S = "intro.linkedin";
const url = (loop = "intro") => `http://localhost/api/admin/loops/learned?loop=${loop}`;
const get = (loop?: string) => GET(new Request(url(loop)));
const post = (body: unknown, opts: { loop?: string; origin?: string } = {}) =>
  POST(new Request(url(opts.loop), { method: "POST", headers: { "content-type": "application/json", ...(opts.origin ? { origin: opts.origin } : {}) }, body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  introLearningOn();
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/admin/loops/learned", () => {
  it("gives any signed in member a loop's card, from the session's brand", async () => {
    session.getAdminContext.mockResolvedValue(member);
    const r = await get();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ loop: "intro", role: "member", paused: false, channels: [] });
    expect(views.editLearnedView).toHaveBeenCalledWith(member, L);
    session.getAdminContext.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
  });

  it("doesn't exist for an unknown loop, or one whose switch is off", async () => {
    expect((await get("image_style")).status).toBe(404);
    vi.stubEnv("RAISE_INTRO_LEARNING_ENABLED", "");
    expect((await get()).status).toBe(404);
    expect(views.editLearnedView).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/loops/learned", () => {
  it("doesn't exist for an unknown loop or one that is off, and refuses another site, a signed out person and a member", async () => {
    expect((await post({ op: "pause" }, { loop: "nope" })).status).toBe(404);
    expect((await post({ op: "pause" }, { origin: "https://elsewhere.example.test" })).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await post({ op: "pause" })).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await post({ op: "pause" })).status).toBe(403);
    vi.stubEnv("RAISE_INTRO_LEARNING_ENABLED", "");
    session.getAdminContext.mockResolvedValue(admin);
    expect((await post({ op: "pause" })).status).toBe(404);
    expect(actions.setEditLearningPaused).not.toHaveBeenCalled();
  });

  it("400s a body it doesn't know: another loop's scope, a tenant id, an unknown op, an unknown key", async () => {
    for (const body of [{ op: "undo", scope: "image_style.brand" }, { op: "undo", scope: S, tenantId: "ten_other" }, { op: "rename" }, { op: "edit", scope: S, rules: "Keep it short." }, { op: "keep", target: { scope: "article" } }, null]) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(actions.undoEditRules).not.toHaveBeenCalled();
  });

  it("runs each action on the named loop for the signed in brand, and reads Review's count afresh", async () => {
    expect(await (await post({ op: "undo", scope: S })).json()).toEqual({ ok: true, v: 3, restored: 1 });
    expect(actions.undoEditRules).toHaveBeenCalledWith(admin, L, S);
    await post({ op: "edit", scope: S, rules: ["Lead with the introducer."] });
    expect(actions.editEditRules).toHaveBeenCalledWith(admin, L, S, { rules: ["Lead with the introducer."] });
    await post({ op: "pause" });
    expect(actions.setEditLearningPaused).toHaveBeenCalledWith(admin, L, true);
    await post({ op: "go_back", target: { cardId: "act_1" } });
    expect(actions.goBackEditRules).toHaveBeenCalledWith(admin, L, { cardId: "act_1" });
    expect(review.forgetReviewCount).toHaveBeenCalledWith("ten_acme");
  });

  it("says a refusal plainly, with its status", async () => {
    actions.undoEditRules.mockResolvedValueOnce({ ok: false, error: "words_removed" } as never);
    const r = await post({ op: "undo", scope: S });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "words_removed", message: "The rules before these were forgotten, so there is nothing to go back to." });
  });
});

describe("the article loop (BLOG_EDITS_LEARNING_ENABLED)", () => {
  const A = expect.objectContaining({ loop: "article", kind: "blog_write" });
  const articlesOn = () => {
    for (const sw of ["CONTENT_AI_ORIGINALS_ENABLED", "LOOPS_ENABLED", "BLOG_EDITS_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
  };

  it("gives its card and runs its actions on its own scope, only with its own switch on", async () => {
    expect((await get("article")).status).toBe(404);
    expect((await post({ op: "undo", scope: "article" }, { loop: "article" })).status).toBe(404);
    // Kept drafts and the loops on are not enough: it needs its own switch.
    articlesOn();
    vi.stubEnv("BLOG_EDITS_LEARNING_ENABLED", "");
    expect((await get("article")).status).toBe(404);
    expect(views.editLearnedView).not.toHaveBeenCalled();
    articlesOn();
    expect((await get("article")).status).toBe(200);
    expect(views.editLearnedView).toHaveBeenCalledWith(admin, A);
    await post({ op: "undo", scope: "article" }, { loop: "article" });
    expect(actions.undoEditRules).toHaveBeenCalledWith(admin, A, "article");
    // Another loop's scope is refused, either way round.
    expect((await post({ op: "undo", scope: S }, { loop: "article" })).status).toBe(400);
    expect((await post({ op: "undo", scope: "article" })).status).toBe(400);
  });
});

describe("the What's new loop (WHATS_NEW_LEARNING_ENABLED)", () => {
  const W = expect.objectContaining({ loop: "whats_new", kind: "whats_new" });
  const whatsNewOn = () => {
    for (const sw of ["NEWSLETTER_WHATS_NEW_ENABLED", "LOOPS_ENABLED", "WHATS_NEW_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
  };

  it("gives its card and runs its actions on its own scope, only with every switch it needs on", async () => {
    expect((await get("whats_new")).status).toBe(404);
    whatsNewOn();
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "false");
    expect((await get("whats_new")).status).toBe(404);
    whatsNewOn();
    expect((await get("whats_new")).status).toBe(200);
    expect(views.editLearnedView).toHaveBeenCalledWith(admin, W);
    await post({ op: "undo", scope: "whats_new.line" }, { loop: "whats_new" });
    expect(actions.undoEditRules).toHaveBeenCalledWith(admin, W, "whats_new.line");
    expect((await post({ op: "undo", scope: "article" }, { loop: "whats_new" })).status).toBe(400);
  });
});

describe("the Work loop (WORK_DRAFT_LEARNING_ENABLED)", () => {
  const W = expect.objectContaining({ loop: "work", kind: "vizzy_chat" });
  const workOn = () => {
    for (const sw of ["WORK_ENABLED", "WORK_VIZZY_ENABLED", "LOOPS_ENABLED", "WORK_DRAFT_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
  };

  it("gives its card and runs its actions on its own scopes, only with every switch it needs on", async () => {
    expect((await get("work")).status).toBe(404);
    workOn();
    vi.stubEnv("WORK_VIZZY_ENABLED", "false");
    expect((await get("work")).status).toBe(404);
    workOn();
    expect((await get("work")).status).toBe(200);
    expect(views.editLearnedView).toHaveBeenCalledWith(admin, W);
    await post({ op: "undo", scope: "work_log" }, { loop: "work" });
    expect(actions.undoEditRules).toHaveBeenCalledWith(admin, W, "work_log");
    expect((await post({ op: "undo", scope: "whats_new.line" }, { loop: "work" })).status).toBe(400);
  });
});

describe("the loops that read choices (Work task 54)", () => {
  const LOOPS = [
    { loop: "whats_new_pulls", kind: "whats_new_pulls", scope: "whats_new.pulls", switches: ["NEWSLETTER_WHATS_NEW_ENABLED", "LOOPS_ENABLED", "PICKS_KEPT_ENABLED", "WHATS_NEW_PICKS_LEARNING_ENABLED"] },
    { loop: "angle", kind: "content_angle", scope: "content_angle", switches: ["CREATE_SUGGEST_ANGLE_ENABLED", "LOOPS_ENABLED", "AI_DRAFTS_KEPT_ENABLED", "PICKS_KEPT_ENABLED", "ANGLE_LEARNING_ENABLED"] },
    { loop: "work_decisions", kind: "vizzy_chat", scope: "work_decision", switches: ["WORK_ENABLED", "WORK_VIZZY_ENABLED", "LOOPS_ENABLED", "WORK_DECISION_LEARNING_ENABLED"] },
  ];

  it.each(LOOPS)("$loop gives its card and runs its actions on its own scope, only with every switch it needs on", async ({ loop, kind, scope, switches }) => {
    const mine = expect.objectContaining({ loop, kind });
    for (const missing of [...switches]) {
      for (const sw of switches) vi.stubEnv(sw, sw === missing ? "false" : "true");
      expect((await get(loop)).status, `without ${missing}`).toBe(404);
      expect((await post({ op: "undo", scope }, { loop })).status, `without ${missing}`).toBe(404);
    }
    expect(views.editLearnedView).not.toHaveBeenCalled();
    expect(actions.undoEditRules).not.toHaveBeenCalled();
    for (const sw of switches) vi.stubEnv(sw, "true");
    expect((await get(loop)).status).toBe(200);
    expect(views.editLearnedView).toHaveBeenCalledWith(admin, mine);
    await post({ op: "undo", scope }, { loop });
    expect(actions.undoEditRules).toHaveBeenCalledWith(admin, mine, scope);
    await post({ op: "edit", scope, rules: ["Start where the work happens."] }, { loop });
    expect(actions.editEditRules).toHaveBeenCalledWith(admin, mine, scope, { rules: ["Start where the work happens."] });
    await post({ op: "forget", scope }, { loop });
    expect(actions.forgetEditRules).toHaveBeenCalledWith(admin, mine, scope);
    await post({ op: "resume" }, { loop });
    expect(actions.setEditLearningPaused).toHaveBeenCalledWith(admin, mine, false);
    // Another loop's scope is refused, and a member changes nothing.
    expect((await post({ op: "undo", scope: "article" }, { loop })).status).toBe(400);
    session.getAdminContext.mockResolvedValue(member);
    expect((await post({ op: "forget", scope }, { loop })).status).toBe(403);
    expect(actions.forgetEditRules).toHaveBeenCalledTimes(1);
  });

  it("never lets What's new's two loops act on each other's rules", async () => {
    for (const sw of ["NEWSLETTER_WHATS_NEW_ENABLED", "LOOPS_ENABLED", "PICKS_KEPT_ENABLED", "WHATS_NEW_LEARNING_ENABLED", "WHATS_NEW_PICKS_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
    expect((await post({ op: "forget", scope: "whats_new.line" }, { loop: "whats_new_pulls" })).status).toBe(400);
    expect((await post({ op: "forget", scope: "whats_new.pulls" }, { loop: "whats_new" })).status).toBe(400);
    expect(actions.forgetEditRules).not.toHaveBeenCalled();
  });

  it("never lets Work's two loops, which learn for the same kind, act on each other's rules", async () => {
    for (const sw of ["WORK_ENABLED", "WORK_VIZZY_ENABLED", "LOOPS_ENABLED", "WORK_DRAFT_LEARNING_ENABLED", "WORK_DECISION_LEARNING_ENABLED"]) vi.stubEnv(sw, "true");
    for (const scope of ["work_task", "work_log"]) expect((await post({ op: "forget", scope }, { loop: "work_decisions" })).status, scope).toBe(400);
    expect((await post({ op: "forget", scope: "work_decision" }, { loop: "work" })).status).toBe(400);
    expect(actions.forgetEditRules).not.toHaveBeenCalled();
  });
});
