import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { agentLifecycleContext, agentLifecycleJourney } from "./agentApi";
import { CONNECTION_ID, TENANT_ID, publishOnboarding, seedUser, seedWorld } from "./testing/fixtures";

/**
 * What Lifecycle Ops reads, pinned whole. The context says whether an Email style is saved and
 * that a journey can wear its own style; a draft's settings carry an `emailStyle` only once one
 * is set. Without one, both answers must stay exactly this.
 */

const agent: TenantContext = { tenantId: TENANT_ID, region: "eu", userId: "usr_1", role: "admin", source: "agent" };

beforeEach(() => {
  vi.stubEnv("LIFECYCLE_ENABLED", "true");
  vi.stubEnv("LIFECYCLE_CHAT_AUTHORING_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

async function world() {
  const db = new FakeFirestore();
  seedWorld(db);
  seedUser(db, "alex", { steps: { create_brand: { doneAt: "2026-09-21T09:00:00.000Z" } } });
  seedUser(db, "bea");
  const { journey } = await publishOnboarding(db);
  return { db, journey };
}

describe("Lifecycle Ops' context, as read today", () => {
  it("pins the whole answer", async () => {
    const { db, journey } = await world();
    const r = await agentLifecycleContext(agent, db);
    expect(r.status).toBe(200);
    expect(JSON.parse(JSON.stringify(r.body).replaceAll(journey.id, "<journeyId>"))).toMatchInlineSnapshot(`
      {
        "connections": [
          {
            "catalog": {
              "entityKinds": [],
              "events": [],
              "facts": [],
              "glossary": [],
              "onboardingSteps": [
                {
                  "completion": "",
                  "id": "create_brand",
                  "kind": null,
                  "label": "Add your brand",
                  "url": "https://app.example.com/brand",
                },
                {
                  "completion": "",
                  "id": "run_audit",
                  "kind": null,
                  "label": "Run an audit",
                  "url": "https://app.example.com/audits?new=1",
                },
                {
                  "completion": "",
                  "id": "monitor_prompts",
                  "kind": null,
                  "label": "Monitor prompts",
                  "url": "https://app.example.com/prompts",
                },
              ],
              "traits": [
                {
                  "description": "",
                  "key": "plan",
                  "label": "Plan",
                  "type": "string",
                },
              ],
            },
            "contextConfigured": true,
            "id": "pcn_life",
            "kind": "custom",
            "name": "Sandbox",
            "stats": {
              "sampled": false,
              "steps": [
                {
                  "completedShare": 0.5,
                  "id": "create_brand",
                  "label": "Add your brand",
                  "medianHoursToComplete": 2,
                },
                {
                  "completedShare": 0,
                  "id": "run_audit",
                  "label": "Run an audit",
                  "medianHoursToComplete": null,
                },
                {
                  "completedShare": 0,
                  "id": "monitor_prompts",
                  "label": "Monitor prompts",
                  "medianHoursToComplete": null,
                },
              ],
              "users": 2,
            },
            "status": "active",
          },
        ],
        "emailStyle": {
          "configured": false,
        },
        "journeyStyle": {
          "enabled": true,
        },
        "journeys": [
          {
            "authoredBy": "human",
            "connectionId": "pcn_life",
            "deliveryMode": "test",
            "id": "<journeyId>",
            "name": "Onboarding",
            "publishedVersion": 1,
            "status": "active",
            "updatedAt": "2026-09-21T06:00:00.000Z",
          },
        ],
        "senderName": "Jez at Sandbox",
        "verifiedSendingDomains": [
          "sandbox.test",
        ],
        "workspaces": [],
      }
    `);
  });

  it("says whether a style is saved, and changes nothing else when one is", async () => {
    const { db } = await world();
    const unstyled = (await agentLifecycleContext(agent, db)).body as Record<string, unknown>;
    expect(unstyled).toMatchObject({ emailStyle: { configured: false }, journeyStyle: { enabled: true } });
    db.seed("tenants", TENANT_ID, {
      ...db.raw("tenants", TENANT_ID),
      emailStyle: { logo: null, companyName: null, headerColor: "#0b1f3a", accentColor: "#ff6b35" },
    });
    expect((await agentLifecycleContext(agent, db)).body).toEqual({ ...unstyled, emailStyle: { configured: true } });
  });
});

describe("Lifecycle Ops' context: the What's new block (Work task 39)", () => {
  it("says an email can carry it only while both switches are on", async () => {
    const { db } = await world();
    const has = async () => "whatsNewBlock" in ((await agentLifecycleContext(agent, db)).body as Record<string, unknown>);
    expect(await has()).toBe(false);
    vi.stubEnv("LIFECYCLE_WHATS_NEW_BLOCK_ENABLED", "true");
    expect(await has()).toBe(false);
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
    expect(((await agentLifecycleContext(agent, db)).body as Record<string, unknown>).whatsNewBlock).toEqual({ enabled: true });
  });

  it("never tells Vizzy about it for a brand without whats_new", async () => {
    const { db } = await world();
    vi.stubEnv("LIFECYCLE_WHATS_NEW_BLOCK_ENABLED", "true");
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "whats_new");
    const has = async () => "whatsNewBlock" in ((await agentLifecycleContext(agent, db)).body as Record<string, unknown>);
    expect(await has()).toBe(false);
    db.seed("tenants", TENANT_ID, { ...(db.raw("tenants", TENANT_ID) ?? {}), grantedFeatures: ["whats_new"] });
    expect(await has()).toBe(true);
  });
});

describe("Lifecycle Ops' journey read, as today", () => {
  it("pins the whole answer: the journey, its draft as stored, its issues and its product", async () => {
    const { db, journey } = await world();
    const r = await agentLifecycleJourney(agent, journey.id, db);
    expect(r).toEqual({
      status: 200,
      body: {
        journey: {
          id: journey.id,
          name: "Onboarding",
          connectionId: CONNECTION_ID,
          status: "active",
          deliveryMode: "test",
          publishedVersion: 1,
          authoredBy: "human",
          draft: journey.draft,
        },
        issues: [],
        connection: {
          id: CONNECTION_ID,
          name: "Sandbox",
          onboardingSteps: [
            { id: "create_brand", label: "Add your brand" },
            { id: "run_audit", label: "Run an audit" },
            { id: "monitor_prompts", label: "Monitor prompts" },
          ],
        },
      },
    });
    const { draft } = (r.body as { journey: { draft: typeof journey.draft } }).journey;
    expect(Object.keys(draft)).toEqual(["graph", "pools", "settings"]);
    expect(Object.keys(draft.settings).sort()).toMatchInlineSnapshot(`
      [
        "about",
        "category",
        "entry",
        "sendPolicy",
        "sender",
        "tracking",
        "trigger",
      ]
    `);
  });

  it("a journey that isn't there is 404", async () => {
    const { db } = await world();
    expect(await agentLifecycleJourney(agent, "lcj_missing", db)).toEqual({ status: 404, body: { error: "not_found" } });
  });
});
