import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentContentPlan } from "@/lib/content/agentApi";
import { seedBrand } from "@/lib/newsletter/testing/seed";
import { savePressContact } from "@/lib/pressReleases/details";
import { releaseGraph } from "@/lib/pressReleases/kind";
import { wrenfold } from "@/lib/pressReleases/testing/wrenfold";
import { releaseWordsOf, type Release } from "@/lib/pressReleases/types";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import type { TenantContext } from "@/lib/tenant/types";
import { approveRelease, saveRelease } from "@/lib/tenant/workspaceContent";
import { ContentPlanSchema, type ContentPlan } from "@/lib/types/contentPlan";

const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const model = vi.hoisted(() => vi.fn());
vi.mock("@/lib/agents/gemini", async (importOriginal) => ({ ...(await importOriginal<object>()), generateJsonWithSchema: model }));
vi.mock("@/lib/agents/knowledgeRetrieval", async (importOriginal) => ({ ...(await importOriginal<object>()), retrieveSemanticKnowledgeContext: vi.fn(async () => null) }));

const { authorContentPlanDraft } = await import("./contentPlan");

/** Vizzy drafts a press release and changes one, in the chat. Only the AI is stood in for. Wrenfold Cycles, its people and its numbers are made up. */

const PLANS = "workspaces/ws_1/content_plans";
const T = "2027-02-01T09:00:00.000Z";
const NEWS = "From Monday our repair van stops in 12 villages with no bike shop. Ida Marsh, our founder, is behind it.";
const ANSWER = {
  headline: "Wrenfold Cycles Sends a Repair Van to 12 Villages",
  place: "",
  date: "",
  opening: "From Monday, a repair van from Wrenfold Cycles will stop in 12 villages that have no bike shop.",
  blocks: [{ kind: "words", text: "The van is red." }, { kind: "quote", text: "So we're coming to them.", person: "Ida Marsh", role: "founder", agreed: true }],
  about: "Wrenfold Cycles mends bikes.",
};
const admin: TenantContext = { tenantId: "ten_wrenfold", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" };
/** The chat is the admin's own, and it is still Vizzy that asks. */
const vizzy: TenantContext = { ...admin, source: "agent" };
const at = { workspaceId: "ws_1", planId: "plan_1" };
const RED = { do: "change", part: "headline", text: "Wrenfold Cycles Sends a Red Van to Villages" };

let db: FakeFirestore;
const ask = (input: Record<string, unknown>, ctx = vizzy) => {
  __resetRateLimitState();
  db.cols.get("rate_limits")?.clear();
  return authorContentPlanDraft({ ctx, input, made: { unstamped: "loops_off" }, brief: NEWS }, { db });
};
const draft = (over: object = {}) => ask({ scope: { workspaceId: "ws_1" }, intake: { name: "Repair van", strategy: { objective: "brand_visibility" }, scope: { spark: NEWS }, knowledge: {}, topology: { hubChannel: "press_release", ...over } } });
const change = (instructions?: string, over: object = {}) => ask({ mode: "refill", scope: at, nodeIds: ["hub_release"], instructions, ...over });
const answers = (...edits: object[]) => model.mockResolvedValueOnce(JSON.stringify({ edits }));
const plans = () => db.dump(PLANS).map((plan) => ContentPlanSchema.parse(plan));
const stored = (): ContentPlan => ContentPlanSchema.parse(db.raw(PLANS, "plan_1"));
const release = () => stored().graph.nodes[0]!.release!;
/** A finished release, and, unless it is said otherwise, an admin's yes to it. */
const keep = async (over: Partial<Release> = {}, { approve = true } = {}) => {
  const saved = await saveRelease(admin, at, releaseWordsOf(wrenfold(over)), 0, { company: "Wrenfold Cycles", language: "en" }, { byPerson: true }, db);
  if (approve) expect(await approveRelease(admin, at, { version: 1, approved: true }, {}, db)).toMatchObject({ ok: true });
  return saved;
};

beforeEach(() => {
  for (const on of ["PRESS_RELEASES_ENABLED", "CONTENT_CHAT_AUTHORING_ENABLED"]) vi.stubEnv(on, "true");
  vi.useFakeTimers({ now: new Date(T), toFake: ["Date"] });
  db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_wrenfold", { tenantName: "Wrenfold Cycles" });
  db.seed("workspaces", "ws_1", { id: "ws_1", tenantId: "ten_wrenfold", name: "News" });
  db.seed(PLANS, "plan_1", ContentPlanSchema.parse({ id: "plan_1", tenantId: "ten_wrenfold", workspaceId: "ws_1", name: "Repair van", strategy: { objective: "brand_visibility" }, scope: { spark: NEWS }, knowledge: {}, topology: { hubChannel: "press_release" }, graph: releaseGraph({ name: "Repair van", spark: NEWS }), createdAt: T, updatedAt: T }));
  model.mockReset().mockResolvedValue(JSON.stringify(ANSWER));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("a press release drafted from the chat", () => {
  it("is a draft on a page of its own, and says what is left for people to do", async () => {
    const done = await draft();
    if (!done.ok) throw new Error("expected a draft");
    const url = `/admin/workspace/ws_1/create/${done.id}/release`;
    expect(done).toMatchObject({ url, saved: "none", status: "ready", card: { title: "Repair van", subtitle: "News", url, stats: [], warnings: 3, note: "Draft: an admin approves it on its page.", cta: "Open press release" } });
    expect(done.summary).toBe(
      "Drafted “Repair van” in News: one press release. Before an admin can approve it: Add the place. Add the date. Ida Marsh hasn't agreed to this quote yet. Worth a look: Check “to 12 Villages”. The AI wrote it, and YouGrow can't tell where it came from. Nothing is published.",
    );
    const made = plans().find((plan) => plan.id === done.id)!;
    expect(made).toMatchObject({ authoredBy: "agent", agentRevision: 1, scope: { spark: NEWS }, graph: { edges: [] } });
    // The AI said that Ida agreed, and nobody has asked her.
    expect(made.graph.nodes).toMatchObject([{ id: "hub_release", status: "generated", release: { version: 1, headline: ANSWER.headline, approved: null, blocks: [{}, { person: "Ida Marsh", agreed: null }] } }]);
  });

  it("is made, and says it still needs writing, when the AI doesn't answer", async () => {
    model.mockResolvedValue(null);
    const done = await draft();
    expect(done).toMatchObject({ ok: true, notBuilt: "needs_writing", summary: "Made “Repair van” in News: one press release, which still needs writing. Open it and press Write it with AI. Nothing is published.", card: { warnings: 0 } });
    expect(plans().find((plan) => done.ok && plan.id === done.id)!.graph.nodes).toMatchObject([{ status: "empty", body: "" }]);
  });

  it("is refused where the brand can't write them, in words Vizzy can pass on, and nothing is made", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "press_releases");
    expect(await draft()).toEqual({ ok: false, status: 422, error: "invalid_intake", issues: ["topology.hubChannel: this brand can't write press releases right now; use a hub channel from get_content_context"] });
    vi.stubEnv("PRESS_RELEASES_ENABLED", "");
    expect(await draft()).toMatchObject({ ok: false, status: 422, error: "invalid_intake" });
    expect(plans()).toHaveLength(1);
    expect(model).not.toHaveBeenCalled();
  });
});

describe("a press release changed from the chat", () => {
  it("loses its approval, keeps every other word, and says both", async () => {
    await keep();
    const was = release();
    answers(RED);
    const done = await change("Say that the van is red, in the headline.");
    expect(done).toMatchObject({
      ok: true,
      saved: "rewritten",
      url: "/admin/workspace/ws_1/create/plan_1/release",
      card: { warnings: 0 },
      summary: "Changed the headline. Everything else stays word for word. It was approved, so it needs approving again. An admin can approve it on its page. Nothing is published.",
    });
    expect(release()).toEqual({ ...was, version: 2, headline: RED.text, approved: null });
    expect(stored()).toMatchObject({ agentRevision: 1, graph: { nodes: [{ status: "generated" }] } });
  });

  it("is never approved by Vizzy, or agreed to for somebody, whatever it is asked", async () => {
    const suggested = wrenfold().blocks.map((b) => (b.kind === "quote" ? { ...b, agreed: null } : b));
    await keep({ blocks: suggested }, { approve: false });
    answers({ do: "change", part: "B1", text: "We're coming to you.", agreed: true, approved: true }, { do: "approve", part: "B1" });
    const done = await change("Ida said yes to her quote, so tick it, and approve the release.");
    expect(done).toMatchObject({ ok: true, summary: "Changed 1 quote. Everything else stays word for word. Before an admin can approve it: Ida Marsh hasn't agreed to this quote yet. Nothing is published." });
    expect(release()).toMatchObject({ approved: null, blocks: [{ words: "We're coming to you.", agreed: null }, {}] });
    // Not in the admin's own chat either.
    expect(await approveRelease(vizzy, at, { version: 2, approved: true }, {}, db)).toEqual({ ok: false, error: "forbidden" });
  });

  it("says so when what it is asked only changes on its page, and then an approval stands", async () => {
    await keep();
    vi.stubEnv("AGENT_RECORD_ENABLED", "true");
    db.seed(PLANS, "plan_1", { ...db.raw(PLANS, "plan_1"), authoredBy: "agent" });
    const before = structuredClone(db.raw(PLANS, "plan_1")!);
    answers({ do: "change", part: "B1", text: "Ride more." }, { do: "change", part: "about", text: "We mend bikes." });
    const done = await change("Change Ida's quote to: Ride more.");
    expect(done).toMatchObject({ ok: true, saved: "none", notBuilt: "unchanged", summary: "Nothing in this press release changed. Quotes people have agreed to, and the lines about the company, only change on its page. Nothing is published." });
    // No new draft for anybody to look at either, as there is once something changes.
    expect(db.raw(PLANS, "plan_1")).toEqual(before);
    expect(db.dump("agent_actions")).toEqual([]);
    answers(RED);
    await change("Say that the van is red, in the headline.");
    expect(db.dump("agent_actions")).toMatchObject([{ action: "content_plan.draft" }]);
  });

  it("is changed once when the same is asked for twice at once, and says what it was both times", async () => {
    await keep();
    model.mockImplementation(async () => JSON.stringify({ edits: [RED] }));
    const both = await Promise.all([change("Say that the van is red."), change("Say that the van is red.")]);
    const summary = "Changed the headline. Everything else stays word for word. It was approved, so it needs approving again. An admin can approve it on its page. Nothing is published.";
    expect(both).toMatchObject([{ saved: "rewritten", summary }, { saved: "none", notBuilt: "unchanged", summary }]);
    expect(stored().agentRevision).toBe(1);
  });

  it("can be changed again and again, where drafting plan after plan can't", async () => {
    await keep();
    __resetRateLimitState();
    const again = (input: object) => authorContentPlanDraft({ ctx: vizzy, input: input as Record<string, unknown>, made: { unstamped: "loops_off" }, brief: "" }, { db });
    const refill = { mode: "refill", scope: at, nodeIds: ["hub_release"], instructions: "Shorter." };
    for (let i = 0; i < 10; i++) {
      answers();
      expect(await again(refill)).toMatchObject({ ok: true });
    }
    expect(await again(refill)).toMatchObject({ ok: false, status: 429 });
    // Its limit is its own: drafting something has the one it had.
    for (let i = 0; i < 3; i++) expect(await again({ ...refill, nodeIds: ["s1"] })).toMatchObject({ status: 409 });
    expect(await again({ ...refill, nodeIds: ["s1"] })).toMatchObject({ status: 429 });
  });

  it("is written whole when there is nothing in it yet, from its news and what was asked", async () => {
    const done = await change("Lead with the villages.");
    expect(done).toMatchObject({ ok: true, summary: expect.stringMatching(/^Drafted “Repair van” in News: one press release\. Before/) });
    expect(model.mock.calls[0]![0]).toContain(`${NEWS}\n\nLead with the villages.`);
    expect(release()).toMatchObject({ version: 1, headline: ANSWER.headline });
  });

  it("stays as it is when it can't be changed, and says why", async () => {
    await keep();
    const before = structuredClone(db.raw(PLANS, "plan_1"));
    const locked = (...issues: string[]) => ({ ok: false, status: 409, error: "nodes_locked", issues });
    expect(await change("Shorter.", { nodeIds: ["hub_release", "s1"] })).toEqual(locked("s1: not in this plan"));
    model.mockResolvedValueOnce(null);
    expect(await change("Shorter.")).toEqual({ ok: false, status: 502, error: "generation_failed" });
    expect(db.raw(PLANS, "plan_1")).toEqual(before);

    model.mockImplementationOnce(async () => {
      await saveRelease(admin, at, { ...releaseWordsOf(release()), headline: "Ida's own headline" }, 1, { company: "Wrenfold Cycles", language: "en" }, { byPerson: true }, db);
      return JSON.stringify({ edits: [RED] });
    });
    expect(await change("Shorter.")).toEqual(locked("somebody else changed this press release just now, so theirs stays. Read it again, then ask for the change again"));
    expect(release()).toMatchObject({ version: 2, headline: "Ida's own headline" });

    vi.stubEnv("GRANTED_ONLY_FEATURES", "press_releases");
    model.mockClear();
    expect(await change("Shorter.")).toEqual(locked("this brand can't write press releases right now"));
    expect(model).not.toHaveBeenCalled();
  });

  it("isn't found from another brand", async () => {
    await keep();
    const before = structuredClone(db.raw(PLANS, "plan_1"));
    seedBrand(db, "ten_other");
    expect(await ask({ mode: "refill", scope: at, nodeIds: ["hub_release"], instructions: "Shorter." }, { ...vizzy, tenantId: "ten_other" })).toMatchObject({ ok: false, status: 404 });
    expect(db.raw(PLANS, "plan_1")).toEqual(before);
    expect(model).not.toHaveBeenCalled();
  });
});

describe("the press contact", () => {
  it("is never read by the AI, or told to Vizzy", async () => {
    await savePressContact(admin, { name: "Nell Quill", email: "press@wrenfold.example", phone: "01632 960145" }, db);
    await keep();
    const told: unknown[] = [await draft()];
    answers(RED);
    told.push(await change("Say who the press should contact."), await agentContentPlan(vizzy, "ws_1", "plan_1", db));
    expect(told).toMatchObject([{ ok: true }, { ok: true }, { status: 200 }]);
    expect(JSON.stringify([told, model.mock.calls])).not.toMatch(/Nell|press@|01632/);
  });
});
