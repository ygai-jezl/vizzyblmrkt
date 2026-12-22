import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

// Vizzy's journey canvas and the activate route read and write without an injected database:
// every repository and agent record writer falls back to this test's fake one.
let fake: FakeFirestore;
vi.mock("@/lib/tenant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/tenant")>();
  return {
    ...actual,
    forTenant: (ctx: Parameters<typeof actual.forTenant>[0], db?: Parameters<typeof actual.forTenant>[1]) => actual.forTenant(ctx, db ?? fake),
    proposeAgentAction: (ctx: Parameters<typeof actual.proposeAgentAction>[0], p: Parameters<typeof actual.proposeAgentAction>[1], opts: { db?: FakeFirestore } = {}) =>
      actual.proposeAgentAction(ctx, p, { db: opts.db ?? fake }),
    transitionAgentAction: (ctx: Parameters<typeof actual.transitionAgentAction>[0], id: string, t: Parameters<typeof actual.transitionAgentAction>[2], opts: { db?: FakeFirestore } = {}) =>
      actual.transitionAgentAction(ctx, id as never, t, { db: opts.db ?? fake }),
  };
});
vi.mock("@/lib/agents/creative", () => ({
  draftCopy: vi.fn(async () => ({ variants: [{ subject: "Welcome aboard", body: "Hi {{first_name}}" }], source: "agent3" })),
}));
vi.mock("@/lib/content/create/activeBrandVoice", () => ({ activeBrandVoiceText: vi.fn(async () => null) }));
const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);

import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { __resetRateLimitState } from "@/lib/tenant/rateLimit";
import { journeyCanvasKind } from "@/lib/canvas/kinds/journey";
import { authorLifecycleDraft } from "@/lib/canvas/kinds/lifecycle";
import { publishJourney, saveDraft } from "@/lib/lifecycle/adminApi";
import { upsertJourneyDraft } from "@/lib/journey/service";
import { waitlistJourneyId } from "@/lib/lifecycle/waitlist/ids";
import { CAMPAIGN_ID, ctx as admin, publishWaitlist, seedLaunch } from "@/lib/lifecycle/waitlist/testing/fixtures";
import { CONNECTION_ID, publishOnboarding, seedWorld } from "@/lib/lifecycle/testing/fixtures";
import { loopWeekOf } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import type { LoopKind } from "@/lib/loops/registry";
import { sumWeek } from "@/lib/loops/testing/sumWeek";
import type { LoopStamp } from "@/lib/types/loopStamp";
import type { JourneyGraph } from "@/lib/types/journey";
import type { LifecycleDraft } from "@/lib/types/lifecycle";
import { launchDraftId, lifecycleDraftId } from "@/lib/types/aiDraft";
import { readDraft } from "../keep";

const { POST: activate } = await import("@/app/api/admin/campaigns/[campaignId]/journey/activate/route");

// Vizzy's product journeys and launch emails kept beside what the team publishes or turns on
// (AI_DRAFTS_KEPT_ENABLED, Work task 56). The agent record counts these kept or edited when they
// go live, so the pair here counts nothing. Made up launch (Fernlight) and product (Sandbox).

/** Vizzy, in a chat with the admin. */
const agent: TenantContext = { ...admin, source: "agent" };
/** Another admin who edits and turns it on. */
const other: TenantContext = { ...admin, userId: "usr_2", email: "other@example.test" };

const graph = (label = "Welcome") => ({
  nodes: [
    { id: "trigger", type: "trigger", position: { x: 0, y: 0 }, data: {} },
    { id: "e1", type: "email", position: { x: 0, y: 100 }, data: { label } },
  ],
  edges: [{ id: "a", source: "trigger", target: "e1", sourceHandle: null }],
});
const generate = async () => JSON.stringify({ subject: "Hi {{user.first_name|there}}", previewText: "Quick note", body: "<p>Hello {{user.first_name|there}}</p>" });

/** The stamp the canvas route hands a kind, with LOOPS_ENABLED on. */
async function vizzyStamp(kind: LoopKind): Promise<LoopStamp> {
  const { stamp } = await learnedFor(agent, kind, { by: "vizzy" });
  if ("unstamped" in stamp) throw new Error(`no stamp: ${stamp.unstamped}`);
  return stamp;
}
/** Every kept or edited count for one kind this week, whatever version or arm. */
function outcomes(kind: string): number {
  const tree = sumWeek(fake, admin.tenantId, loopWeekOf(new Date())) as { c?: Record<string, Record<string, Record<string, Record<string, Record<string, number>>>>> };
  let n = 0;
  for (const arms of Object.values(tree.c?.[kind]?.[kind] ?? {})) for (const counts of Object.values(arms)) n += (counts.kept ?? 0) + (counts.edited ?? 0);
  return n;
}
const turnOn = (action: "activate" | "pause" = "activate") =>
  activate(
    new Request(`http://localhost/api/admin/campaigns/${CAMPAIGN_ID}/journey/activate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }) }),
    { params: Promise.resolve({ campaignId: CAMPAIGN_ID }) },
  );

beforeEach(() => {
  __resetRateLimitState();
  fake = new FakeFirestore();
  vi.stubEnv("AGENT_RECORD_ENABLED", "true");
  vi.stubEnv("LOOPS_ENABLED", "true");
  vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
  vi.stubEnv("EMAIL_LINK_ORIGIN", "https://mk.test");
  session.getAdminContext.mockResolvedValue(other);
});
afterEach(() => vi.unstubAllEnvs());

describe("a launch's welcome emails Vizzy drafts on the original engine", () => {
  it("keeps Vizzy's emails, pairs them once when they're turned on, and the agent record alone counts them", async () => {
    seedLaunch(fake);
    const made = await vizzyStamp("canvas.journey");
    const r = await journeyCanvasKind.authorDraft({ ctx: agent, input: { scope: { campaignId: CAMPAIGN_ID }, graph: graph() }, made, brief: "Warm welcome" });
    expect(r).toMatchObject({ ok: true, id: `journey_${CAMPAIGN_ID}` });
    const id = launchDraftId(`journey_${CAMPAIGN_ID}`);
    const kept = (await readDraft(admin, id))!;
    expect(kept).toMatchObject({ kind: "canvas.journey", campaignId: CAMPAIGN_ID, pairs: [], original: { by: "vizzy", made: { kind: "canvas.journey" } } });
    expect(kept.original.parts).toEqual([
      { key: "email:e1:subject", kind: "subject", text: "Welcome aboard" },
      { key: "email:e1:body", kind: "body", text: "Hi {{first_name}}" },
    ]);

    // A person changes the subject before turning the emails on.
    const journey = (await forTenant(admin).journeys.getById(`journey_${CAMPAIGN_ID}`))!;
    const edited: JourneyGraph = { ...journey.graph, nodes: journey.graph.nodes.map((n) => (n.type === "email" ? { ...n, data: { ...n.data, subject: "You're in" } } : n)) as JourneyGraph["nodes"] };
    expect((await upsertJourneyDraft(other, CAMPAIGN_ID, edited)).ok).toBe(true);
    expect((await turnOn()).status).toBe(200);
    const paired = (await readDraft(admin, id))!;
    expect(paired.pairs).toHaveLength(1);
    expect(paired.pairs[0]).toMatchObject({ trigger: "turn_on", final: { userId: "usr_2" }, measures: { parts: 2, changed: 1, kept: 1, keptAsMade: false } });
    // Paused and on again: the same draft is paired only once.
    expect((await turnOn("pause")).status).toBe(200);
    expect((await turnOn()).status).toBe(200);
    expect((await readDraft(admin, id))!.pairs).toHaveLength(1);
    // One answer for one draft: the agent record's, never a second one from here.
    expect(outcomes("canvas.journey")).toBe(1);
  });

  it("keeps nothing with the switch off", async () => {
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    seedLaunch(fake);
    const r = await journeyCanvasKind.authorDraft({ ctx: agent, input: { scope: { campaignId: CAMPAIGN_ID }, graph: graph() }, made: { unstamped: "loops_off" }, brief: "Warm welcome" });
    expect(r.ok).toBe(true);
    expect((await turnOn()).status).toBe(200);
    expect(fake.dump("ai_drafts")).toEqual([]);
  });
});

describe("a launch's welcome emails Vizzy drafts on the new engine", () => {
  it("keeps them as the launch's lifecycle journey, and Publish pairs them", async () => {
    vi.stubEnv("WAITLIST_ENGINE_ENABLED", "true");
    seedLaunch(fake, { waitlistEngine: "lifecycle" });
    const { journey } = await publishWaitlist(fake);
    const made = await vizzyStamp("canvas.journey");
    const r = await journeyCanvasKind.authorDraft({ ctx: agent, input: { scope: { campaignId: CAMPAIGN_ID }, graph: graph() }, made, brief: "Warm welcome" });
    expect(r).toMatchObject({ ok: true, id: waitlistJourneyId(CAMPAIGN_ID) });
    const id = lifecycleDraftId(journey.id);
    expect(await readDraft(admin, id)).toMatchObject({ kind: "canvas.journey", journeyId: journey.id, campaignId: CAMPAIGN_ID, pairs: [] });
    expect((await publishJourney(other, journey.id, undefined, fake)).status).toBe(200);
    const paired = (await readDraft(admin, id))!;
    expect(paired.pairs).toHaveLength(1);
    expect(paired.pairs[0]).toMatchObject({ trigger: "publish", measures: { keptAsMade: true } });
    expect(outcomes("canvas.journey")).toBe(1);
  });
});

describe("a product journey Vizzy drafts", () => {
  it("is kept as canvas.lifecycle and paired when a person publishes it, counted only by the agent record", async () => {
    vi.stubEnv("LIFECYCLE_ENABLED", "true");
    vi.stubEnv("LIFECYCLE_CHAT_AUTHORING_ENABLED", "true");
    seedWorld(fake);
    const { journey } = await publishOnboarding(fake);
    const made = await vizzyStamp("canvas.lifecycle");
    const draft = structuredClone(journey.draft) as LifecycleDraft;
    draft.pools[0]!.items[0]!.subject = "Vizzy's first subject";
    const r = await authorLifecycleDraft(
      { ctx: agent, input: { scope: { connectionId: CONNECTION_ID, journeyId: journey.id }, mode: "graph", ...draft }, made, brief: "warmer" },
      { db: fake, generate },
    );
    if (!r.ok) throw new Error(r.error);
    const id = lifecycleDraftId(journey.id);
    const kept = (await readDraft(admin, id, { db: fake }))!;
    expect(kept).toMatchObject({ kind: "canvas.lifecycle", journeyId: journey.id, original: { by: "vizzy" } });
    expect(kept.original.parts.find((p) => p.kind === "subject")!.text).toBe("Vizzy's first subject");

    const now = (await forTenant(admin, fake).lifecycleJourneys.getById(journey.id))!.draft as LifecycleDraft;
    now.pools[0]!.items[0]!.subject = "The team's subject";
    expect((await saveDraft(other, journey.id, now, fake)).status).toBe(200);
    expect((await publishJourney(other, journey.id, undefined, fake)).status).toBe(200);
    const paired = (await readDraft(admin, id, { db: fake }))!;
    expect(paired.pairs).toHaveLength(1);
    expect(paired.pairs[0]!.measures).toMatchObject({ changed: 1, keptAsMade: false });
    expect(outcomes("canvas.lifecycle")).toBe(1);
  });
});
