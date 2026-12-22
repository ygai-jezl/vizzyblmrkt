import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INTRO_PAGE_OLD } from "@/lib/loops/introWords";
import { introLearningOn } from "@/lib/raise/said/testing/env";

// What Vizzy learned from your intros, changed by a person: What investors said's gate, intro
// learning on, then a strict body; the member comes from the session.
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const review = vi.hoisted(() => ({ forgetReviewCount: vi.fn() }));
vi.mock("@/lib/review/summary", () => review);
const actions = vi.hoisted(() => ({
  undoIntroRules: vi.fn(async () => ({ ok: true, v: 3, restored: 1 })),
  editIntroRules: vi.fn(async () => ({ ok: true, v: 3 })),
  forgetIntroRules: vi.fn(async () => ({ ok: true, v: 3 })),
  setIntroLearningPaused: vi.fn(async () => ({ ok: true })),
  keepIntroRules: vi.fn(async () => ({ ok: true, v: 2 })),
  goBackIntroRules: vi.fn(async () => ({ ok: true, v: 3, restored: 1 })),
}));
vi.mock("@/lib/loops/introActions", () => actions);
const views = vi.hoisted(() => ({ introLearnedView: vi.fn(async () => ({ role: "member", paused: false, channels: [] })) }));
vi.mock("@/lib/loops/introView", () => views);

const { GET, POST } = await import("./route");

const admin = { tenantId: "ten_acme", region: "us", source: "idtoken", userId: "usr_maya", role: "admin" };
const member = { ...admin, userId: "usr_sam", role: "member" };
const S = "intro.linkedin";
const post = (body: unknown, origin?: string) =>
  POST(new Request("http://localhost/api/admin/raise/learned", { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  introLearningOn();
  session.getAdminContext.mockResolvedValue(admin);
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/admin/raise/learned", () => {
  const get = () => GET(new Request("http://localhost/api/admin/raise/learned"));

  it("gives any signed in member the card, and doesn't exist with intro learning off", async () => {
    session.getAdminContext.mockResolvedValue(member);
    const r = await get();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ role: "member", paused: false, channels: [] });
    expect(views.introLearnedView).toHaveBeenCalledWith(member);
    session.getAdminContext.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    vi.stubEnv("RAISE_INTRO_LEARNING_ENABLED", "");
    session.getAdminContext.mockResolvedValue(member);
    expect((await get()).status).toBe(404);
  });

  it("gives each channel an empty examples list, for a card page opened before rules only", async () => {
    const channel = { scope: S, name: "LinkedIn", state: "learned", rules: ["Lead with the introducer."] };
    views.introLearnedView.mockResolvedValueOnce({ role: "admin", paused: false, channels: [channel] } as never);
    expect(await (await get()).json()).toEqual({ role: "admin", paused: false, channels: [{ ...channel, examples: [] }] });
  });
});

describe("POST /api/admin/raise/learned", () => {
  it("doesn't exist with What investors said or intro learning off, and changes nothing", async () => {
    vi.stubEnv("RAISE_INTRO_LEARNING_ENABLED", "");
    expect((await post({ op: "undo", scope: S })).status).toBe(404);
    vi.stubEnv("RAISE_REASONS_ENABLED", "");
    expect((await post({ op: "undo", scope: S })).status).toBe(404);
    expect(actions.undoIntroRules).not.toHaveBeenCalled();
  });

  it("refuses another site, a signed out person and a member", async () => {
    expect((await post({ op: "pause" }, "https://elsewhere.example.test")).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await post({ op: "pause" })).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await post({ op: "pause" })).status).toBe(403);
    expect(actions.setIntroLearningPaused).not.toHaveBeenCalled();
  });

  it("400s a body it doesn't know: an image scope, a tenant id, an unknown op, an unknown key", async () => {
    for (const body of [{ op: "undo", scope: "image_style.brand" }, { op: "undo", scope: S, tenantId: "ten_other" }, { op: "rename" }, { op: "edit", scope: S, rules: "Keep it short." }, { op: "edit", scope: S, rules: ["Keep it short."], note: "x" }, null]) {
      expect((await post(body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("asks a card page opened before rules only to reload when it saves, and keeps nothing it sent", async () => {
    for (const examples of [[], ["Hi [name], open to a call?"]]) {
      const r = await post({ op: "edit", scope: S, rules: ["Keep it short."], examples });
      expect(r.status).toBe(409);
      expect(await r.json()).toEqual({ error: "page_old", message: INTRO_PAGE_OLD });
    }
    session.getAdminContext.mockResolvedValue(member);
    expect((await post({ op: "edit", scope: S, rules: ["Keep it short."], examples: [] })).status).toBe(403);
    expect(actions.editIntroRules).not.toHaveBeenCalled();
  });

  it("runs each action for the signed in brand, and reads Review's count afresh", async () => {
    expect(await (await post({ op: "undo", scope: S })).json()).toEqual({ ok: true, v: 3, restored: 1 });
    expect(actions.undoIntroRules).toHaveBeenCalledWith(admin, S);
    await post({ op: "edit", scope: S, rules: ["Lead with the introducer."] });
    expect(actions.editIntroRules).toHaveBeenCalledWith(admin, S, { rules: ["Lead with the introducer."] });
    await post({ op: "forget", scope: S });
    await post({ op: "pause" });
    await post({ op: "resume" });
    expect(actions.setIntroLearningPaused.mock.calls).toEqual([[admin, true], [admin, false]]);
    await post({ op: "keep", target: { cardId: "act_1" } });
    expect(actions.keepIntroRules).toHaveBeenCalledWith(admin, { cardId: "act_1" });
    await post({ op: "go_back", target: { scope: S } });
    expect(actions.goBackIntroRules).toHaveBeenCalledWith(admin, { scope: S });
    expect(review.forgetReviewCount).toHaveBeenCalledWith("ten_acme");
  });

  it("says a refusal plainly, with its status", async () => {
    actions.undoIntroRules.mockResolvedValueOnce({ ok: false, error: "forgotten" } as never);
    const r = await post({ op: "undo", scope: S });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "forgotten", message: "These rules were forgotten, so there is nothing to undo." });
    actions.editIntroRules.mockResolvedValueOnce({ ok: false, error: "text_refused", message: "These rules can't be saved." } as never);
    const e = await post({ op: "edit", scope: S, rules: ["x"] });
    expect(e.status).toBe(400);
    expect((await e.json()).message).toBe("These rules can't be saved.");
  });
});
