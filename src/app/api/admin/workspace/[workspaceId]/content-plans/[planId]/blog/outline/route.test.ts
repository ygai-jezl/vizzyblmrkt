import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// The article's outline made and changed by a person (CREATE_BLOG_OUTLINE_ENABLED).
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);
const access = vi.hoisted(() => ({ brandCanUse: vi.fn() }));
vi.mock("@/lib/plans/brandAccess", async (orig) => ({ ...(await orig<typeof import("@/lib/plans/brandAccess")>()), ...access }));
const limit = vi.hoisted(() => ({ isRateLimited: vi.fn() }));
vi.mock("@/lib/tenant", async (orig) => ({ ...(await orig<typeof import("@/lib/tenant")>()), ...limit }));
const maker = vi.hoisted(() => ({ makeOutline: vi.fn() }));
vi.mock("@/lib/content/blog/articleOutline", async (orig) => ({ ...(await orig<typeof import("@/lib/content/blog/articleOutline")>()), ...maker }));
const map = vi.hoisted(() => ({ loadArticleMap: vi.fn(async () => null) }));
vi.mock("@/lib/content/blog/mapActions", async (orig) => ({ ...(await orig<typeof import("@/lib/content/blog/mapActions")>()), ...map }));
const review = vi.hoisted(() => ({ reviewHolds: vi.fn() }));
vi.mock("@/lib/content/blog/refreshHold", async (orig) => ({ ...(await orig<typeof import("@/lib/content/blog/refreshHold")>()), ...review }));

import { textMark } from "@/lib/content/blog/brief";
import { samplePlan } from "@/lib/content/blog/testing/samplePlan";
import { BlogOutlineSchema, ContentPlanSchema, type BlogOutline } from "@/lib/types/contentPlan";

const { POST, PUT } = await import("./route");

const member = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_1", role: "member" } as const;
const params = { params: Promise.resolve({ workspaceId: "ws1", planId: "plan_1" }) };
const PATH = "workspaces/ws1/content_plans";
const PROOF = "Our clinics filled 7 of 10 cancelled slots the same day.";
const req = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/admin/workspace/ws1/content-plans/plan_1/blog/outline", {
    method,
    headers: { "content-type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

const kept: BlogOutline = BlogOutlineSchema.parse({
  question: "Do lists beat reminders?",
  answer: "A list does.",
  format: "comparison",
  sections: [{ heading: "One", claim: "First.", evidence: [{ kind: "proof", ref: textMark(PROOF) }] }, { heading: "Two" }],
  missing: ["Slots filled in a day"],
  at: "2026-10-07T10:00:00.000Z",
});
const edit = { question: "Do lists beat calls?", answer: "They do.", format: "guide", sections: [{ ...kept.sections[1]!, heading: "Two, first" }, kept.sections[0]] };

let fake: FakeFirestore;
function seed(over: Record<string, unknown> = {}, outline: BlogOutline | null = kept) {
  const base = samplePlan({ knowledge: { proofAssets: [PROOF] } as never });
  fake.seed(PATH, "plan_1", ContentPlanSchema.parse({ ...base, blog: { ...base.blog, ...(outline ? { outline } : {}) }, ...over }));
}
const stored = () => ContentPlanSchema.parse(fake.raw(PATH, "plan_1")).blog;

beforeEach(() => {
  fake = new FakeFirestore();
  store.db = fake;
  vi.clearAllMocks();
  vi.stubEnv("CREATE_BLOG_CITABLE_ENABLED", "true");
  vi.stubEnv("CREATE_BLOG_OUTLINE_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(member);
  access.brandCanUse.mockResolvedValue(true);
  limit.isRateLimited.mockResolvedValue(false);
  review.reviewHolds.mockResolvedValue(false);
  maker.makeOutline.mockResolvedValue({ ...kept, answer: "Made just now." });
  fake.seed("workspaces", "ws1", { id: "ws1", tenantId: "ten_A", name: "Acme", createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z" });
  seed();
});
afterEach(() => vi.unstubAllEnvs());

/** What both refuse, and that nothing was made or changed. */
async function refused(status: number, error: string) {
  for (const res of [await POST(req("POST"), params), await PUT(req("PUT", edit), params)]) {
    expect(res.status).toBe(status);
    expect(await res.json()).toMatchObject({ error });
  }
  expect(maker.makeOutline).not.toHaveBeenCalled();
}

describe("an article's outline, made and changed by a person", () => {
  it("is off until the switch is on", async () => {
    vi.stubEnv("CREATE_BLOG_OUTLINE_ENABLED", "false");
    await refused(503, "blog_outline_disabled");
    expect(session.getAdminContext).not.toHaveBeenCalled();
  });

  it("refuses another site, someone signed out, and a brand whose plan has no outlines", async () => {
    expect((await POST(req("POST", undefined, { origin: "https://evil.example", host: "localhost" }), params)).status).toBe(403);
    session.getAdminContext.mockResolvedValue(null);
    await refused(401, "unauthorized");
    session.getAdminContext.mockResolvedValue(member);
    access.brandCanUse.mockResolvedValue(false);
    await refused(403, "not_included");
    expect(access.brandCanUse).toHaveBeenCalledWith(member, "article_outline");
    expect(stored()?.outline).toEqual(kept);
  });

  it("finds nothing of another brand's", async () => {
    session.getAdminContext.mockResolvedValue({ ...member, tenantId: "ten_B" });
    await refused(404, "not_found");
    // Even in a workspace of its own with the same id.
    fake.seed("workspaces", "ws1", { id: "ws1", tenantId: "ten_B", name: "Other", createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z" });
    await refused(404, "not_found");
    expect(stored()?.outline).toEqual(kept);
  });

  it("waits while the autopilot or a refresh review works on the article, and is only for blog articles", async () => {
    seed({ autopilot: { runId: "run_x", state: "working", at: "" } });
    await refused(409, "autopilot_running");
    seed();
    review.reviewHolds.mockResolvedValue(true);
    await refused(409, "review_running");
    review.reviewHolds.mockResolvedValue(false);
    seed({ topology: { hubChannel: "newsletter", spokeChannels: [] } });
    await refused(409, "not_a_blog_plan");
    expect(stored()?.outline).toEqual(kept);
  });

  it("makes one over the one there and keeps it, leaving the rest of the brief alone", async () => {
    const before = stored()!;
    const res = await POST(req("POST"), params);
    expect(res.status).toBe(200);
    expect((await res.json()).outline.answer).toBe("Made just now.");
    expect(stored()).toEqual({ ...before, outline: { ...kept, answer: "Made just now." } });
  });

  it("says when it was made without the brand's ideas (IDEA_OFFER_ENABLED)", async () => {
    expect(await (await POST(req("POST"), params)).json()).not.toHaveProperty("ideasUnread");
    maker.makeOutline.mockImplementation(async (_ctx: unknown, _args: unknown, deps: { onIdeasUnread: () => void }) => (deps.onIdeasUnread(), kept));
    expect(await (await POST(req("POST"), params)).json()).toMatchObject({ outline: { answer: "A list does." }, ideasUnread: true });
  });

  it("makes too many in a row wait, and says when one couldn't be made", async () => {
    limit.isRateLimited.mockResolvedValue(true);
    expect((await POST(req("POST"), params)).status).toBe(429);
    expect(maker.makeOutline).not.toHaveBeenCalled();
    limit.isRateLimited.mockResolvedValue(false);
    maker.makeOutline.mockResolvedValue(null);
    const res = await POST(req("POST"), params);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "not_made" });
    expect(stored()?.outline).toEqual(kept);
  });

  it("keeps a person's change as theirs, with the evidence that was there and the missing figures", async () => {
    const sent = { ...edit, by: "model", missing: ["Mine"], sections: [{ ...edit.sections[0]!, evidence: [{ kind: "source", ref: "https://made-up.example/x" }] }, edit.sections[1]] };
    const res = await PUT(req("PUT", sent), params);
    expect(res.status).toBe(200);
    const now = stored()!.outline!;
    expect((await res.json()).outline).toEqual(now);
    expect(now).toMatchObject({ question: "Do lists beat calls?", format: "guide", by: "person", missing: ["Slots filled in a day"] });
    expect(now.sections.map((s) => [s.heading, s.evidence.length])).toEqual([["Two, first", 0], ["One", 1]]);
    expect(Date.parse(now.at)).toBeGreaterThan(Date.parse(kept.at));
    expect(maker.makeOutline).not.toHaveBeenCalled();
  });

  it("refuses a change with one section, a section without a heading, or a format it doesn't know", async () => {
    for (const bad of [null, { ...edit, sections: [edit.sections[0]] }, { ...edit, sections: [{ heading: " " }, edit.sections[1]] }, { ...edit, format: "listing" }, { ...edit, format: undefined }]) {
      const res = await PUT(req("PUT", bad), params);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_input" });
    }
    expect(stored()?.outline).toEqual(kept);
  });

  it("has nothing to change when none was made", async () => {
    seed({}, null);
    const res = await PUT(req("PUT", edit), params);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "no_outline" });
    expect(stored()).not.toHaveProperty("outline");
  });
});
