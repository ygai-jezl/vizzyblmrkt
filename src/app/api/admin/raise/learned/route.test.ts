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
  undoEditRules: vi.fn(async () => ({ ok: true, v: 3, restored: 1 })),
  editEditRules: vi.fn(async () => ({ ok: true, v: 3 })),
  forgetEditRules: vi.fn(async () => ({ ok: true, v: 3 })),
  setEditLearningPaused: vi.fn(async () => ({ ok: true })),
  keepEditRules: vi.fn(async () => ({ ok: true, v: 2 })),
  goBackEditRules: vi.fn(async () => ({ ok: true, v: 3, restored: 1 })),
}));
vi.mock("@/lib/loops/editLoops/actions", () => actions);
const views = vi.hoisted(() => ({ editLearnedView: vi.fn(async () => ({ role: "member", paused: false, channels: [] })) }));
vi.mock("@/lib/loops/editLoops/view", () => views);

const { GET, POST } = await import("./route");
/** The intro loop, as the route passes it to the shared actions. */
const L = expect.objectContaining({ loop: "intro", kind: "raise_intro" });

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
    expect(views.editLearnedView).toHaveBeenCalledWith(member, L);
    session.getAdminContext.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    vi.stubEnv("RAISE_INTRO_LEARNING_ENABLED", "");
    session.getAdminContext.mockResolvedValue(member);
    expect((await get()).status).toBe(404);
  });

  it("gives each channel an empty examples list, for a card page opened before rules only", async () => {
    const channel = { scope: S, name: "LinkedIn", state: "learned", rules: ["Lead with the introducer."] };
    views.editLearnedView.mockResolvedValueOnce({ role: "admin", paused: false, channels: [channel] } as never);
    expect(await (await get()).json()).toEqual({ role: "admin", paused: false, channels: [{ ...channel, examples: [] }] });
  });
});

describe("POST /api/admin/raise/learned", () => {
  it("doesn't exist with What investors said or intro learning off, and changes nothing", async () => {
    vi.stubEnv("RAISE_INTRO_LEARNING_ENABLED", "");
    expect((await post({ op: "undo", scope: S })).status).toBe(404);
    vi.stubEnv("RAISE_REASONS_ENABLED", "");
    expect((await post({ op: "undo", scope: S })).status).toBe(404);
    expect(actions.undoEditRules).not.toHaveBeenCalled();
  });

  it("refuses another site, a signed out person and a member", async () => {
    expect((await post({ op: "pause" }, "https://elsewhere.example.test")).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    expect((await post({ op: "pause" })).status).toBe(401);
    session.getAdminContext.mockResolvedValue(member);
    expect((await post({ op: "pause" })).status).toBe(403);
    expect(actions.setEditLearningPaused).not.toHaveBeenCalled();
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
    expect(actions.editEditRules).not.toHaveBeenCalled();
  });

  it("runs each action for the signed in brand, and reads Review's count afresh", async () => {
    expect(await (await post({ op: "undo", scope: S })).json()).toEqual({ ok: true, v: 3, restored: 1 });
    expect(actions.undoEditRules).toHaveBeenCalledWith(admin, L, S);
    await post({ op: "edit", scope: S, rules: ["Lead with the introducer."] });
    expect(actions.editEditRules).toHaveBeenCalledWith(admin, L, S, { rules: ["Lead with the introducer."] });
    await post({ op: "forget", scope: S });
    await post({ op: "pause" });
    await post({ op: "resume" });
    expect(actions.setEditLearningPaused.mock.calls).toEqual([[admin, L, true], [admin, L, false]]);
    await post({ op: "keep", target: { cardId: "act_1" } });
    expect(actions.keepEditRules).toHaveBeenCalledWith(admin, L, { cardId: "act_1" });
    await post({ op: "go_back", target: { scope: S } });
    expect(actions.goBackEditRules).toHaveBeenCalledWith(admin, L, { scope: S });
    expect(review.forgetReviewCount).toHaveBeenCalledWith("ten_acme");
  });

  it("says a refusal plainly, with its status", async () => {
    actions.undoEditRules.mockResolvedValueOnce({ ok: false, error: "forgotten" } as never);
    const r = await post({ op: "undo", scope: S });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "forgotten", message: "These rules were forgotten, so there is nothing to undo." });
    actions.editEditRules.mockResolvedValueOnce({ ok: false, error: "text_refused", message: "These rules can't be saved." } as never);
    const e = await post({ op: "edit", scope: S, rules: ["x"] });
    expect(e.status).toBe(400);
    expect((await e.json()).message).toBe("These rules can't be saved.");
  });
});
