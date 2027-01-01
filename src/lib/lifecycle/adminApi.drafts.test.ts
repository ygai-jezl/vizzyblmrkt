import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant } from "@/lib/tenant";
import { readDraft } from "@/lib/aiDrafts/keep";
import { lifecycleDraftId } from "@/lib/types/aiDraft";
import type { LifecycleDraft } from "@/lib/types/lifecycle";
import { generateJourneyDraft, publishJourney, saveDraft } from "./adminApi";
import { ctx, publishOnboarding, seedUser, seedWorld } from "./testing/fixtures";

// Generate's draft kept beside the journey the team publishes (AI_DRAFTS_KEPT_ENABLED, Work task 56).
// The made up Sandbox product from the lifecycle fixtures.

const generate = async () => JSON.stringify({ subject: "Rebuilt {{user.first_name|there}}", previewText: "Quick note", body: "<p>Hello {{user.first_name|there}}</p>" });

async function setup() {
  const db = new FakeFirestore();
  seedWorld(db);
  seedUser(db, "alex");
  const { journey } = await publishOnboarding(db, { mode: "test", testUserIds: ["alex"] });
  return { db, journey };
}
const draftOf = async (db: FakeFirestore, id: string) => (await forTenant(ctx, db).lifecycleJourneys.getById(id))!.draft as LifecycleDraft;
/** The draft with its first email's subject changed, as a person edits it on the canvas. */
const withSubject = (d: LifecycleDraft, subject: string): LifecycleDraft => ({
  ...d,
  pools: d.pools.map((p, i) => (i === 0 ? { ...p, items: p.items.map((it, j) => (j === 0 ? { ...it, subject } : it)) } : p)),
});

beforeEach(() => {
  process.env.EMAIL_LINK_ORIGIN = "https://mk.test";
  process.env.LIFECYCLE_MODE_CEILING = "live";
  vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "true");
  vi.stubEnv("LOOPS_ENABLED", "true");
});
afterEach(() => {
  delete process.env.EMAIL_LINK_ORIGIN;
  delete process.env.LIFECYCLE_MODE_CEILING;
  vi.unstubAllEnvs();
});

describe("a journey drafted with Generate", () => {
  it("keeps Generate's draft as parts, and Publish pairs it once with what the team changed", async () => {
    const { db, journey } = await setup();
    expect((await generateJourneyDraft(ctx, journey.id, { brief: "Shorter" }, { db, generate })).status).toBe(200);
    const kept = await readDraft(ctx, lifecycleDraftId(journey.id), { db });
    expect(kept).toMatchObject({ kind: "journeys", journeyId: journey.id, regenerations: 0, pairs: [], original: { by: "person", made: { kind: "journeys" } } });
    const subjects = kept!.original.parts.filter((p) => p.kind === "subject");
    expect(subjects.length).toBeGreaterThan(0);
    expect(subjects.every((p) => p.text === "Rebuilt {{user.first_name|there}}")).toBe(true);
    // Bodies are kept as plain words, without their markup.
    const body = kept!.original.parts.find((p) => p.kind === "body")!.text;
    expect(body.startsWith("Hello {{user.first_name|there}}")).toBe(true);
    expect(body).not.toContain("<p>");

    expect((await saveDraft(ctx, journey.id, withSubject(await draftOf(db, journey.id), "Welcome aboard {{user.first_name|there}}"), db)).status).toBe(200);
    expect((await publishJourney(ctx, journey.id, undefined, db)).status).toBe(200);
    const paired = (await readDraft(ctx, lifecycleDraftId(journey.id), { db }))!;
    expect(paired.pairs).toHaveLength(1);
    expect(paired.pairs[0]).toMatchObject({ trigger: "publish", measures: { changed: 1, removed: 0, added: 0, keptAsMade: false } });
    expect(paired.pairs[0]!.changes.filter((c) => c.state === "changed")).toEqual([expect.objectContaining({ kind: "subject" })]);

    // Published again after more edits: the team's own work, not paired again.
    await saveDraft(ctx, journey.id, withSubject(await draftOf(db, journey.id), "Hello again"), db);
    await publishJourney(ctx, journey.id, undefined, db);
    expect((await readDraft(ctx, lifecycleDraftId(journey.id), { db }))!.pairs).toHaveLength(1);
  });

  it("replaces the kept draft when Generate runs again before a publish", async () => {
    const { db, journey } = await setup();
    await generateJourneyDraft(ctx, journey.id, { brief: "Shorter" }, { db, generate });
    await generateJourneyDraft(ctx, journey.id, { brief: "Warmer" }, { db, generate });
    expect((await readDraft(ctx, lifecycleDraftId(journey.id), { db }))!.regenerations).toBe(1);
  });

  it("keeps and pairs nothing with the switch off, and publishes as before", async () => {
    vi.stubEnv("AI_DRAFTS_KEPT_ENABLED", "false");
    const { db, journey } = await setup();
    await generateJourneyDraft(ctx, journey.id, { brief: "Shorter" }, { db, generate });
    expect((await publishJourney(ctx, journey.id, undefined, db)).status).toBe(200);
    expect(db.dump("ai_drafts")).toEqual([]);
  });

  it("pairs nothing for a journey the AI never drafted", async () => {
    const { db, journey } = await setup();
    expect((await publishJourney(ctx, journey.id, undefined, db)).status).toBe(200);
    expect(db.dump("ai_drafts")).toEqual([]);
  });
});

describe("Generate on a journey from before getting started emails were service emails (ADR-0069)", () => {
  it("leaves its marketing emails marketing, so nobody new is emailed until the brand says so", async () => {
    const db = new FakeFirestore();
    seedWorld(db);
    const { journey } = await publishOnboarding(db, { marketing: true, settings: { entry: { requireMarketingConsent: true } } });
    expect((await generateJourneyDraft(ctx, journey.id, { brief: "Shorter" }, { db, generate })).status).toBe(200);
    const draft = await draftOf(db, journey.id);
    expect(draft.pools[0]!.items[0]!).toMatchObject({ subject: "Rebuilt {{user.first_name|there}}", messageClass: "service" });
    expect(draft.pools.slice(1).flatMap((p) => p.items.map((i) => i.messageClass))).toEqual(Array(8).fill("marketing"));
    expect(draft.settings.entry).toMatchObject({ requireMarketingConsent: true });
  });
});
