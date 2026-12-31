import { createElement, isValidElement, type ComponentType, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { seedBrand } from "@/lib/tenant/testing/brand";
import { failingFirestore } from "@/lib/tenant/testing/failingFirestore";

/**
 * What a launch's Settings tab says turning its welcome emails back on will do, and what it does
 * (src/lib/journey/service.ts). Made up brand and people; no email leaves the test.
 */
vi.hoisted(() => {
  for (const name of ["NEXT_PUBLIC_NAV_V2_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED"]) process.env[name] = "true";
});
const store = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/tenant/firestore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/tenant/firestore")>()), getDb: () => store.db }));
const went = vi.hoisted(() => ({ to: [] as string[] }));
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  sendEmail: async (m: { to: string }) => {
    went.to.push(m.to);
    return { sent: true, provider: "mandrill", id: "m1" };
  },
}));
vi.mock("@/lib/auth/session", () => ({ requireAdminContext: async () => ({ tenantId: "ten_tidewell", region: "us", role: "admin", userId: "u_1", source: "idtoken" }) }));
vi.mock("@/lib/admin/campaignSettings", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/admin/campaignSettings")>()), toCampaignSettings: () => ({}) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), notFound: () => { throw new Error("404"); } }));

const { default: SettingsPage } = await import("./page");
const { ArchiveLaunchSection } = await import("@/components/admin/ArchiveLaunchSection");
const { DeleteLaunchSection } = await import("@/components/admin/DeleteLaunchSection");
const { startBrand } = await import("@/lib/brands/stop");
const { setJourneyState } = await import("@/lib/journey/service");
const { waitlistJourneyId } = await import("@/lib/lifecycle/waitlist/ids");

const NOW = Date.parse("2026-12-28T10:00:00.000Z");
const day = (d: number) => new Date(NOW + d * 86_400_000).toISOString();
const GRAPH = {
  nodes: [
    { id: "trigger", type: "trigger", position: { x: 0, y: 0 }, data: {} },
    { id: "email1", type: "email", position: { x: 0, y: 0 }, data: { subject: "Welcome", body: "Hi" } },
    { id: "wait1", type: "wait", position: { x: 0, y: 0 }, data: { waitHours: 24 } },
    { id: "email2", type: "email", position: { x: 0, y: 0 }, data: { subject: "Next", body: "More" } },
  ],
  edges: [
    { id: "e0", source: "trigger", target: "email1", sourceHandle: null },
    { id: "e1", source: "email1", target: "wait1", sourceHandle: null },
    { id: "e2", source: "wait1", target: "email2", sourceHandle: null },
  ],
};
let db: FakeFirestore;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("ADMIN_BOOTSTRAP_TENANT_ID", "ten_main");
  vi.stubEnv("WAITLIST_JOURNEY_HOLD_ON_PAUSE", "");
  went.to = [];
  db = new FakeFirestore();
  store.db = db;
  seedBrand(db, "ten_main");
  seedBrand(db, "ten_tidewell", { status: "suspended", stoppedAt: day(-3), tenantName: "Tidewell Bike Repairs" });
  db.seed("campaigns", "camp1", { tenantId: "ten_tidewell", waitlistName: "Fernlight", archivedAt: null, createdAt: day(-20), updatedAt: day(-20) });
  db.seed("journeys", "journey_camp1", { tenantId: "ten_tidewell", campaignId: "camp1", status: "active", graph: GRAPH, createdAt: day(-20), updatedAt: day(-20) });
  for (const who of ["ada", "ben"]) {
    db.seed("signups", who, { tenantId: "ten_tidewell", campaignId: "camp1", email: `${who}@example.test`, firstName: who, status: "verified_active", verified: true, amountReferred: 0, score: 0, createdAt: day(-20) });
    for (const [node, status, due] of [["email1", "done", day(-10)], ["email2", "pending", day(-2)]] as const) {
      const id = `journey:journey_camp1:${node}:${who}`;
      db.seed("email_jobs", id, { tenantId: "ten_tidewell", campaignId: "camp1", type: "journey_step", status, dedupeKey: id, scheduledAt: due, attempts: 0, claimedAt: null, payload: { journeyId: "journey_camp1", nodeId: node, signupId: who }, createdAt: day(-20) });
    }
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function find(node: unknown, type: unknown): ReactElement | null {
  if (Array.isArray(node)) return node.map((n) => find(n, type)).find(Boolean) ?? null;
  if (!isValidElement(node)) return null;
  return node.type === type ? node : find((node.props as { children?: unknown }).children, type);
}
/** One part of the tab in words: what it says about its paused welcome emails, unless another is asked for. */
async function says(Part: ComponentType<never> = ArchiveLaunchSection): Promise<string> {
  const section = find(await SettingsPage({ params: Promise.resolve({ campaignId: "camp1" }) }), Part)!;
  return renderToStaticMarkup(createElement(Part, section.props as never)).replace(/<[^>]+>/g, " ").replace(/&rsquo;|&#x27;/g, "'").replace(/\s+/g, " ");
}
const turnOn = () => setJourneyState({ tenantId: "ten_tidewell", region: "us", source: "system" }, "camp1", "activate");

describe("turning welcome emails back on", () => {
  it("after the brand was stopped and started again: says who waits, and sends each their next email", async () => {
    await startBrand("ten_tidewell", { actor: "script:sam" });
    expect(await says()).toContain("2 people are waiting part-way through. Turning it back on sends each of them their next email, and new signups get the welcome.");
    await turnOn();
    expect(went.to.sort()).toEqual(["ada@example.test", "ben@example.test"]);
  });

  it("of a launch switched back to the original engine: counts those finishing on the newer one, unless it was paused on its own page", async () => {
    const id = waitlistJourneyId("camp1");
    Object.assign(db.raw("tenants", "ten_tidewell")!, { status: "active" });
    Object.assign(db.raw("campaigns", "camp1")!, { waitlistEngine: "legacy" });
    Object.assign(db.raw("journeys", "journey_camp1")!, { status: "paused" });
    db.seed("lifecycle_journeys", id, { tenantId: "ten_tidewell", audience: { kind: "waitlist", campaignId: "camp1" }, connectionId: "", status: "paused", pausedWithLaunch: true, publishedVersion: 1, deliveryMode: "live", createdAt: day(-20), updatedAt: day(-3) });
    for (const who of ["cat", "dan", "eve"]) db.seed("waitlist_enrolments", `wle_${who}`, { tenantId: "ten_tidewell", journeyId: id, campaignId: "camp1", signupId: who, status: "active", heldReason: "journey_paused", heldAt: day(-2), nextRunAt: null, createdAt: day(-20) });
    expect(await says()).toContain("3 people are waiting part-way through. Turning it back on sends each of them their next email, and new signups get the welcome.");
    Object.assign(db.raw("lifecycle_journeys", id)!, { pausedWithLaunch: null });
    expect(await says()).not.toContain("waiting part-way through.");
  });

  it("after that, never says that somebody's emails are over, even when nobody waits yet", async () => {
    for (const who of ["ada", "ben"]) Object.assign(db.raw("email_jobs", `journey:journey_camp1:email2:${who}`)!, { status: "processing", claimedAt: new Date(NOW).toISOString() });
    await startBrand("ten_tidewell", { actor: "script:sam" });
    expect(await says()).toContain("Turning it back on sends new signups the welcome, and anyone waiting part-way through their next email.");
  });

  it("on a copy where pausing ends people's sequences: says so only when nobody waits, and never on a guess", async () => {
    Object.assign(db.raw("tenants", "ten_tidewell")!, { status: "active" });
    Object.assign(db.raw("journeys", "journey_camp1")!, { status: "paused" });
    const lost = "People who were part-way through when it paused won't get the rest.";
    expect(await says()).toContain(lost);
    store.db = failingFirestore(db, { counts: true });
    const unsure = await says();
    expect(unsure).not.toContain(lost);
    expect(unsure).toContain("Turning it back on sends new signups the welcome, and anyone waiting part-way through their next email.");
  });
});

describe("deleting a launch", () => {
  const TAGS = "waitlist-camp1 and weekly-camp1";
  const mailchimp = (config: Record<string, unknown>) => Object.assign(db.raw("tenants", "ten_tidewell")!, { mailchimpConfig: config });

  it.each([
    ["with its own key", { requiresOwnApiKey: true, apiKey: "made-up-us21", audienceId: "aud_1" }],
    ["with a key that can't be opened any more", { apiKeyEnc: { ct: "made", iv: "up", tag: "key" } }],
  ])("says its people stay in the brand's own Mailchimp, and how to find them: %s", async (_how, config) => {
    mailchimp(config);
    expect((await says(DeleteLaunchSection)).replace(/ \./g, ".")).toContain(
      `The people it added to your Mailchimp stay there. To take them out too, look there for these tags: ${TAGS}. Check their other tags first: some may be in another launch too.`,
    );
  });

  it("asks for whoever runs the copy where everybody shares its Mailchimp, and says nothing without one", async () => {
    vi.stubEnv("MAILCHIMP_API_KEY", "");
    expect(await says(DeleteLaunchSection)).not.toContain("Mailchimp");
    vi.stubEnv("MAILCHIMP_API_KEY", "made-up-us21");
    vi.stubEnv("MAILCHIMP_AUDIENCE_ID", "aud_shared");
    expect((await says(DeleteLaunchSection)).replace(/ \./g, ".")).toContain(
      `The people it added to Mailchimp stay there. To have them taken out too, give these tags to whoever runs your YouGrow: ${TAGS}.`,
    );
    // A brand that has to bring its own, and hasn't yet, sends nobody to the shared one.
    mailchimp({ requiresOwnApiKey: true });
    expect(await says(DeleteLaunchSection)).not.toContain("Mailchimp");
  });
});
