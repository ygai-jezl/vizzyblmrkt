import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { forTenant, getTenantById } from "@/lib/tenant";
import { setTenantEmailStyle } from "@/lib/tenant/control";
import { resolveEmailStyle, resolveJourneyEmailStyle } from "@/lib/email/resolveEmailStyle";
import { journeyPreviewStyle } from "@/components/admin/lifecycle/journeyStyleForm";
import {
  enrolByHand,
  generateJourneyDraft,
  getJourneyDetail,
  journeyAnalytics,
  listEnrolments,
  listJourneys,
  previewJourney,
  runNow,
  saveDraft,
  stopEnrolment,
} from "./adminApi";
import { enrolmentDocId } from "./enrol";
import { personIdForProductUser } from "@/lib/ontology/personRef";
import { createConnection } from "@/lib/connect/keys";
import { __resetConnectionCaches as __resetIngestCaches } from "@/lib/connect/connectionAuth";
import { productUserDocId } from "@/lib/connect/profile";
import { SANDBOX_CATALOG } from "@/lib/connect/sandbox";
import { processEnrolment } from "./runner";
import { CONNECTION_ID, T0, TENANT_ID, contextStub, ctx, productContext, publishOnboarding, seedUser, seedWorld, sendStub, system } from "./testing/fixtures";
import { CAMPAIGN_ID, publishWaitlist, seedLaunch } from "./waitlist/testing/fixtures";

const iso = (ms: number) => new Date(ms).toISOString();

beforeEach(() => {
  process.env.EMAIL_LINK_ORIGIN = "https://mk.test";
  process.env.LIFECYCLE_MODE_CEILING = "live";
});
afterEach(() => {
  delete process.env.EMAIL_LINK_ORIGIN;
  delete process.env.LIFECYCLE_MODE_CEILING;
});

async function setup() {
  const db = new FakeFirestore();
  seedWorld(db);
  const user = seedUser(db, "alex");
  const { journey } = await publishOnboarding(db, { mode: "test", testUserIds: ["alex"] });
  return { db, user, journey };
}

describe("lifecycle admin API", () => {
  it("lists journeys with their product's name, and the products to build on", async () => {
    const { db, journey } = await setup();
    const r = await listJourneys(ctx, {}, db);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      journeys: [{ id: journey.id, connectionName: "Sandbox", status: "active", deliveryMode: "test", publishedVersion: 1 }],
      connections: [{ id: CONNECTION_ID, stepCount: 3 }],
    });
  });

  it("returns the journey with its catalog, sender status and no issues", async () => {
    const { db, journey } = await setup();
    const r = await getJourneyDetail(ctx, journey.id, db);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      connection: { id: CONNECTION_ID, contextConfigured: true },
      version: { version: 1 },
      issues: [],
      sender: { verified: true, fromEmail: "jez@sandbox.test" },
      postalAddress: "1 High Street, London",
      modeCeiling: "live",
    });
    expect(JSON.stringify(r.body)).not.toContain("secretEnc");
  });

  it("offers the What's new block to a product journey's editor only while both switches are on", async () => {
    const { db, journey } = await setup();
    const features = async () => ((await getJourneyDetail(ctx, journey.id, db)).body as { features: Record<string, boolean> }).features;
    expect((await features()).whatsNewBlock).toBeUndefined();
    vi.stubEnv("LIFECYCLE_WHATS_NEW_BLOCK_ENABLED", "true");
    expect((await features()).whatsNewBlock).toBeUndefined();
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
    expect((await features()).whatsNewBlock).toBe(true);
    vi.unstubAllEnvs();
  });

  it("keeps the What's new block from the editor of a brand without whats_new", async () => {
    const { db, journey } = await setup();
    vi.stubEnv("LIFECYCLE_WHATS_NEW_BLOCK_ENABLED", "true");
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
    vi.stubEnv("GRANTED_ONLY_FEATURES", "whats_new");
    const features = async () => ((await getJourneyDetail(ctx, journey.id, db)).body as { features: Record<string, boolean> }).features;
    expect((await features()).whatsNewBlock).toBeUndefined();
    db.seed("tenants", TENANT_ID, { ...(db.raw("tenants", TENANT_ID) ?? {}), grantedFeatures: ["whats_new"] });
    expect((await features()).whatsNewBlock).toBe(true);
    vi.unstubAllEnvs();
  });

  it("enrols a known user by hand, once", async () => {
    const { db, journey, user } = await setup();
    const r = await enrolByHand(ctx, journey.id, { userId: "alex" }, db, T0);
    expect(r).toEqual({ status: 201, body: { enrolmentId: enrolmentDocId(journey.id, user.id) } });
    expect(await enrolByHand(ctx, journey.id, { userId: "alex" }, db, T0)).toMatchObject({ status: 409, body: { error: "already_enrolled" } });
    expect(await enrolByHand(ctx, journey.id, { userId: "nobody" }, db, T0)).toMatchObject({ status: 404, body: { error: "user_not_found" } });
    const list = await listEnrolments(ctx, journey.id, {}, db);
    expect(list.body).toMatchObject({ enrolments: [{ externalUserId: "alex", source: "manual", user: { email: "alex@customer.test" } }] });
  });

  it("stops an active enrolment", async () => {
    const { db, journey } = await setup();
    const r = await enrolByHand(ctx, journey.id, { userId: "alex" }, db, T0);
    const id = (r.body as { enrolmentId: string }).enrolmentId;
    const stopped = await stopEnrolment(ctx, id, db, T0 + 1000);
    expect(stopped).toMatchObject({ status: 200, body: { enrolment: { status: "exited", stopReason: "stopped_by_admin" } } });
    expect(await stopEnrolment(ctx, id, db, T0 + 2000)).toMatchObject({ status: 409, body: { error: "not_active" } });
  });

  it("previews the draft's timeline for an imagined user", async () => {
    const { db, journey } = await setup();
    const r = await previewJourney(ctx, journey.id, { timezone: "Europe/London", anchorAt: iso(T0), stepsDoneAfterHours: { create_brand: 1, run_audit: 20, monitor_prompts: 30 } }, db, T0);
    expect(r.status).toBe(200);
    const body = r.body as { timezone: string; steps: Array<{ kind: string; label: string; day: number }> };
    expect(body.timezone).toBe("Europe/London");
    const sends = body.steps.filter((s) => s.kind === "send").map((s) => s.label);
    expect(sends[0]).toBe("W · Welcome");
    expect(sends).toContain("E1 · Reading your results");
    expect(body.steps.at(-1)?.kind).toMatch(/complete|exit/);
  });

  it("run-now works through the API for a test enrolment", async () => {
    const { db, journey } = await setup();
    const { enrolmentId } = (await enrolByHand(ctx, journey.id, { userId: "alex" }, db, T0)).body as { enrolmentId: string };
    const sends = sendStub();
    const r = await runNow(system, enrolmentId, { db, now: () => T0 + 60_000, send: sends.send, fetchContext: contextStub(() => productContext()).fetchContext });
    // A fresh enrolment is parked at the welcome's 15-minute wait: run-now skips it.
    expect(r).toEqual({ status: 200, body: { outcome: "sent" } });
    expect(sends.sent.map((m) => m.subject)).toEqual(["Welcome to Sandbox, Alex"]);
  });

  it("reports per-email sends and the onboarding goal", async () => {
    const { db, journey, user } = await setup();
    await enrolByHand(ctx, journey.id, { userId: "alex" }, db, T0);
    const id = enrolmentDocId(journey.id, user.id);
    const sends = sendStub();
    const deps = { db, send: sends.send, fetchContext: contextStub(() => productContext()).fetchContext };
    await processEnrolment(system, id, { ...deps, now: () => T0 });
    await processEnrolment(system, id, { ...deps, now: () => T0 + 15 * 60_000 });
    await forTenant(system, db).productUsers.update(user.id, {
      steps: { create_brand: { doneAt: iso(T0 + 3600_000) }, run_audit: { doneAt: iso(T0 + 7200_000) }, monitor_prompts: { doneAt: iso(T0 + 10 * 3600_000) } },
    });
    const r = await journeyAnalytics(ctx, journey.id, db);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      enrolments: { total: 1, active: 1 },
      items: [{ poolId: "welcome", itemId: "w", label: "W · Welcome", sent: 1, byMode: { test: 1 } }],
      goal: { eligible: 1, reached: 1, rate: 1, medianHoursToOnboarded: 10 },
    });
  });

  it("is tenant-scoped", async () => {
    const { db, journey } = await setup();
    const other = { ...ctx, tenantId: "ten_other" };
    expect((await getJourneyDetail(other, journey.id, db)).status).toBe(404);
    expect((await enrolByHand(other, journey.id, { userId: "alex" }, db)).status).toBe(404);
    expect((await journeyAnalytics(other, journey.id, db)).status).toBe(404);
  });

  it("enrols a Sandbox test user the Sandbox hasn't sent yet, via the real API v2 write path", async () => {
    process.env.CONNECT_SECRET_ENC_KEY = "unit-test-connect-root-key-rotate-me";
    __resetIngestCaches();
    const db = new FakeFirestore();
    seedWorld(db);
    const { connection } = await createConnection(
      ctx,
      {
        name: "Sandbox",
        kind: "sandbox",
        catalog: SANDBOX_CATALOG,
        sandboxUsers: [{ userId: "sandbox_alex", email: "jez@sandbox.test", firstName: "Alex", timezone: "Europe/London", steps: {}, facts: [], insights: [] }],
      },
      db,
    );
    const { journey } = await publishOnboarding(db, { mode: "test", testUserIds: ["sandbox_alex"], connectionId: connection.id });

    // Not a product user yet: nothing has been sent from the Sandbox.
    expect(await forTenant(ctx, db).productUsers.getById(productUserDocId(connection.id, "sandbox_alex"))).toBeNull();

    const r = await enrolByHand(ctx, journey.id, { userId: "sandbox_alex" }, db, T0);
    expect(r.status).toBe(201);
    expect(await forTenant(ctx, db).productUsers.getById(productUserDocId(connection.id, "sandbox_alex"))).toMatchObject({
      email: "jez@sandbox.test",
    });
    // Anyone who isn't one of the Sandbox's test users is still refused.
    expect(await enrolByHand(ctx, journey.id, { userId: "stranger" }, db, T0)).toMatchObject({ status: 404, body: { error: "user_not_found" } });
  });
});

describe("the person on an enrolment made by hand (ONTOLOGY_PERSON_IDS_ENABLED)", () => {
  beforeEach(() => {
    vi.stubEnv("AUDIENCE_PERSON_LINKS_ENABLED", "true");
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("reads the journey's connection once and writes the person", async () => {
    const { db, journey, user } = await setup();
    const connection = await forTenant(system, db).productConnections.getById(CONNECTION_ID);
    const before = db.collectionCalls("product_connections");
    expect((await enrolByHand(ctx, journey.id, { userId: "alex" }, db, T0)).status).toBe(201);
    expect(db.collectionCalls("product_connections")).toBe(before + 1);
    const e = await forTenant(system, db).lifecycleEnrolments.getById(enrolmentDocId(journey.id, user.id));
    expect(e?.personId).toBe(personIdForProductUser(system.tenantId, user, connection));
  });

  it("reads no connection for a known user while the switch is off", async () => {
    vi.stubEnv("ONTOLOGY_PERSON_IDS_ENABLED", "false");
    const { db, journey, user } = await setup();
    const before = db.collectionCalls("product_connections");
    expect((await enrolByHand(ctx, journey.id, { userId: "alex" }, db, T0)).status).toBe(201);
    expect(db.collectionCalls("product_connections")).toBe(before);
    expect(await forTenant(system, db).lifecycleEnrolments.getById(enrolmentDocId(journey.id, user.id))).not.toHaveProperty("personId");
  });
});

describe("journey detail: what the previews need to match the send", () => {
  const FILE = "0f8fad5b-d9cb-469f-a165-70867728950e.png";
  const STYLE = {
    logo: { id: "logo_1", filename: FILE, width: 120, height: 40 },
    companyName: null,
    headerColor: "#0b1f3a",
    accentColor: "#1d4ed8",
  };
  type Detail = { emailStyle: unknown; footerBrand: string; features: { emailStyle: boolean } };

  it("the style the send resolves, logo and all", async () => {
    const { db, journey } = await setup();
    await setTenantEmailStyle(TENANT_ID, STYLE, db);
    const detail = (await getJourneyDetail(ctx, journey.id, db)).body as Detail;
    expect(detail.features.emailStyle).toBe(true);
    expect(detail.emailStyle).toEqual(resolveEmailStyle(await getTenantById(TENANT_ID, db)));
    expect(detail.emailStyle).toMatchObject({ headerColor: "#0b1f3a", logo: { url: `https://mk.test/api/brand-logo/${TENANT_ID}/${FILE}` } });
  });

  it("footerBrand: the sending name, else the workspace name — never a placeholder", async () => {
    const { db, journey } = await setup();
    expect(((await getJourneyDetail(ctx, journey.id, db)).body as Detail).footerBrand).toBe("Jez at Sandbox");
    const tenant = db.raw("tenants", TENANT_ID)!;
    const { senderName, ...unnamed } = tenant.emailSenderConfig as Record<string, unknown>;
    db.seed("tenants", TENANT_ID, { ...tenant, emailSenderConfig: unnamed });
    expect(((await getJourneyDetail(ctx, journey.id, db)).body as Detail).footerBrand).toBe("Sandbox Co");
  });

  it("a launch's welcome journey: the launch's sender name and the style", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, { emailFromName: "The Fernlight team" });
    const { journey } = await publishWaitlist(db);
    await setTenantEmailStyle(TENANT_ID, STYLE, db);
    const detail = (await getJourneyDetail(ctx, journey.id, db)).body as Detail;
    expect(detail).toMatchObject({ footerBrand: "The Fernlight team", features: { emailStyle: true }, emailStyle: { headerColor: "#0b1f3a" } });
  });

  it("a launch's welcome journey carries the launch's idea, so its newsletter step can name the product", async () => {
    const db = new FakeFirestore();
    seedLaunch(db, { idea: { status: "launched", productConnectionId: "pcn_app" } });
    const { journey } = await publishWaitlist(db);
    const detail = (await getJourneyDetail(ctx, journey.id, db)).body as { launch: { idea: unknown } };
    expect(detail.launch.idea).toMatchObject({ status: "launched", productConnectionId: "pcn_app" });

    const bare = new FakeFirestore();
    seedLaunch(bare);
    const { journey: plain } = await publishWaitlist(bare);
    expect(((await getJourneyDetail(ctx, plain.id, bare)).body as { launch: { idea: unknown } }).launch.idea).toBeNull();
  });
});

describe("journey detail: the brand's one newsletter (Work task 57)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("names the newsletter for the End step while the switch is on, and nothing while it is off", async () => {
    const db = new FakeFirestore();
    seedLaunch(db);
    const { journey } = await publishWaitlist(db);
    const tenant = db.raw("tenants", TENANT_ID)!;
    db.seed("tenants", TENANT_ID, { ...tenant, newsletterId: "ws_nl" });
    db.seed("workspaces", "ws_nl", {
      tenantId: TENANT_ID,
      name: "Fernlight weekly",
      description: null,
      topics: [],
      defaultTags: [],
      templateGroups: [],
      kind: "newsletter",
      newsletter: { lists: [CAMPAIGN_ID] },
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-01T00:00:00.000Z",
      archivedAt: null,
    });
    type WithNewsletter = { launch: { newsletter?: unknown } };
    expect(((await getJourneyDetail(ctx, journey.id, db)).body as WithNewsletter).launch.newsletter).toBeUndefined();
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
    expect(((await getJourneyDetail(ctx, journey.id, db)).body as WithNewsletter).launch.newsletter).toEqual({
      newsletter: { id: "ws_nl", name: "Fernlight weekly", listed: true },
    });
  });
});

describe("journey detail: the name people see", () => {
  it("says via for a brand made with a sign-up link until a domain of theirs is verified, in both kinds of journey", async () => {
    const db = new FakeFirestore();
    seedLaunch(db);
    const ids = [(await publishOnboarding(db)).journey.id, (await publishWaitlist(db)).journey.id];
    vi.stubEnv("EMAIL_FROM", "YouGrow <hello@example.com>");
    const names = async () => Promise.all(ids.map(async (id) => ((await getJourneyDetail(ctx, id, db)).body as { sender: { fromName: string | null } }).sender.fromName));
    const brand = db.raw("tenants", TENANT_ID)!;
    expect(await names()).toEqual(["Jez at Sandbox", "Jez at Sandbox"]);
    db.seed("tenants", TENANT_ID, { ...brand, signupLink: { id: `sul_${"a".repeat(20)}` } });
    expect(await names()).toEqual(["Jez at Sandbox", "Jez at Sandbox"]);
    db.seed("tenants", TENANT_ID, { ...brand, signupLink: { id: `sul_${"a".repeat(20)}` }, emailSenderConfig: { senderName: "Jez at Sandbox" } });
    expect(await names()).toEqual(["Jez at Sandbox via YouGrow", "Jez at Sandbox via YouGrow"]);
    vi.unstubAllEnvs();
  });
});

describe("journey detail: the journey's own Email style section", () => {
  const STYLE = { logo: null, companyName: null, headerColor: "#0b1f3a", accentColor: "#1d4ed8" };
  const PALETTE = [{ hex: "#0B1F3A", name: "Navy" }, { hex: "#ff6b35" }];
  type Detail = {
    audience: string;
    emailStyle: Parameters<typeof journeyPreviewStyle>[0];
    features: Record<string, boolean>;
    journeyStyle?: { palette: Array<{ hex: string; name: string }>; fallbackName: string };
  };

  /** A product journey and a launch's welcome journey, in one workspace with a palette. */
  async function bothKinds() {
    const db = new FakeFirestore();
    seedLaunch(db, { emailFromName: "The Fernlight team" });
    const { journey: product } = await publishOnboarding(db);
    const { journey: welcome } = await publishWaitlist(db);
    db.seed("tenants", TENANT_ID, { ...db.raw("tenants", TENANT_ID)!, brandKit: { palette: PALETTE } });
    await setTenantEmailStyle(TENANT_ID, STYLE, db);
    const details = async () =>
      [(await getJourneyDetail(ctx, product.id, db)).body, (await getJourneyDetail(ctx, welcome.id, db)).body] as Detail[];
    return { db, details };
  }

  it("both kinds have the brand's colours, the band's fallback name and the header options flag", async () => {
    const { details } = await bothKinds();
    expect((await details()).map((d) => d.audience)).toStrictEqual(["product", "waitlist"]);
    for (const detail of await details()) {
      expect(detail.features).toMatchObject({ emailStyle: true, journeyEmailStyle: true, emailHeaderOptions: true });
      expect(detail.journeyStyle).toStrictEqual({
        palette: [
          { hex: "#0b1f3a", name: "Navy" },
          { hex: "#ff6b35", name: "#ff6b35" },
        ],
        // The workspace's sending name, as the send falls back on for a launch's journey too.
        fallbackName: "Jez at Sandbox",
      });
    }
  });

  it("the editor's preview of a draft style is what the send draws once it's published", async () => {
    const { db, details } = await bothKinds();
    const tenant = await getTenantById(TENANT_ID, db);
    const drafts = [
      undefined,
      null,
      { headerColor: "#1e3a8a", accentColor: "#f97316" },
      { headerColor: "#1e3a8a", accentColor: "#f97316", headerGradientColor: "#4f46e5", headerText: "white" },
      { headerColor: "navy", accentColor: "#f97316" },
    ];
    for (const detail of await details()) {
      for (const draftStyle of drafts) {
        const preview = journeyPreviewStyle(detail.emailStyle, draftStyle, {
          fallbackName: detail.journeyStyle!.fallbackName,
          headerOptions: detail.features.emailHeaderOptions!,
        });
        expect(preview).toStrictEqual(resolveJourneyEmailStyle(tenant, draftStyle));
      }
    }
    // …with no brand style saved too: the journey's colours on the name band.
    db.seed("tenants", TENANT_ID, { ...db.raw("tenants", TENANT_ID)!, emailStyle: null });
    const bare = await getTenantById(TENANT_ID, db);
    for (const detail of await details()) {
      const custom = drafts[2];
      const preview = journeyPreviewStyle(detail.emailStyle, custom, { fallbackName: detail.journeyStyle!.fallbackName, headerOptions: true });
      expect(preview).toStrictEqual(resolveJourneyEmailStyle(bare, custom));
      expect(preview).toMatchObject({ logo: null, altName: "Jez at Sandbox", headerColor: "#1e3a8a" });
    }
  });
});

describe("the journey's own email style in the editor's draft save", () => {
  const NAVY = { headerColor: "#0b1f3a", accentColor: "#ff6b35" };
  afterEach(() => vi.unstubAllEnvs());

  type RawDraft = { draft: { settings: Record<string, unknown>; pools: Array<{ items: Array<{ subject: string }> }> } };
  const stored = (db: FakeFirestore, id: string) => (db.raw("lifecycle_journeys", id) as RawDraft).draft;
  async function draftOf(db: FakeFirestore, id: string) {
    return structuredClone((await forTenant(system, db).lifecycleJourneys.getById(id))!.draft);
  }
  const withStyle = (draft: Awaited<ReturnType<typeof draftOf>>, emailStyle: unknown) => ({ ...draft, settings: { ...draft.settings, emailStyle } });

  it("sets a valid style, keeps it when the body has none, and goes back to the brand's on null", async () => {
    const { db, journey } = await setup();
    const draft = await draftOf(db, journey.id);

    const set = await saveDraft(ctx, journey.id, withStyle(draft, { headerColor: "#0B1F3A", accentColor: "#FF6B35", headerGradientColor: "#4F46E5" }), db);
    expect(set.status).toBe(200);
    expect(stored(db, journey.id).settings.emailStyle).toStrictEqual({ ...NAVY, headerGradientColor: "#4f46e5" });

    draft.pools[0]!.items[0]!.subject = "Edited";
    expect((await saveDraft(ctx, journey.id, draft, db)).status).toBe(200);
    expect(stored(db, journey.id).pools[0]!.items[0]!.subject).toBe("Edited");
    expect(stored(db, journey.id).settings.emailStyle).toStrictEqual({ ...NAVY, headerGradientColor: "#4f46e5" });

    expect((await saveDraft(ctx, journey.id, withStyle(draft, null), db)).status).toBe(200);
    expect(stored(db, journey.id).settings).not.toHaveProperty("emailStyle");
  });

  it("refuses a bad style with a 400 naming the field, and writes nothing", async () => {
    const { db, journey } = await setup();
    const draft = await draftOf(db, journey.id);
    await saveDraft(ctx, journey.id, withStyle(draft, NAVY), db);
    const before = structuredClone(stored(db, journey.id));

    draft.pools[0]!.items[0]!.subject = "Not saved";
    const cases: Array<[unknown, string]> = [
      [{ ...NAVY, headerColor: "navy" }, "settings.emailStyle.headerColor"],
      [{ headerColor: "#0b1f3a" }, "settings.emailStyle.accentColor"],
      [{ ...NAVY, headerText: "auto" }, "settings.emailStyle.headerText"],
      [{ ...NAVY, logo: null }, "settings.emailStyle"],
      ["navy", "settings.emailStyle"],
    ];
    for (const [bad, field] of cases) {
      const r = await saveDraft(ctx, journey.id, withStyle(draft, bad), db);
      expect(r).toMatchObject({ status: 400, body: { error: "invalid_draft" } });
      expect((r.body as { detail: string }).detail.startsWith(`${field}: `)).toBe(true);
    }
    expect(stored(db, journey.id)).toEqual(before);
  });

  it("the AI rebuild keeps the style", async () => {
    const { db, journey } = await setup();
    await saveDraft(ctx, journey.id, withStyle(await draftOf(db, journey.id), NAVY), db);
    const generate = async () =>
      JSON.stringify({ subject: "Rebuilt {{user.first_name|there}}", previewText: "Quick note", body: "<p>Hello {{user.first_name|there}}</p>" });
    const r = await generateJourneyDraft(ctx, journey.id, { brief: "Shorter" }, { db, generate });
    expect(r.status).toBe(200);
    expect(stored(db, journey.id).pools[0]!.items[0]!.subject).toBe("Rebuilt {{user.first_name|there}}");
    expect(stored(db, journey.id).settings.emailStyle).toStrictEqual(NAVY);
  });

  it("counts each email the model wrote in a journey drafted with AI, once it is saved (AI credits)", async () => {
    vi.stubEnv("USAGE_METER_ENABLED", "true");
    vi.stubEnv("PLANS_ENABLED", "true");
    vi.stubEnv("AI_CREDITS_ENABLED", "true");
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const { meterMonth, usageMeterId } = await import("@/lib/plans/meter");
    const { forTenant } = await import("@/lib/tenant");
    const actions = async (db: Parameters<typeof forTenant>[1]) => (await forTenant(ctx, db).usageMeters.getById(usageMeterId(ctx.tenantId, meterMonth(new Date()))))?.actions;
    const { db, journey } = await setup();
    // The model writes every email but the second, which keeps its template copy.
    let calls = 0;
    const generate = async () => (++calls === 2 ? null : JSON.stringify({ subject: "Rebuilt {{user.first_name|there}}", previewText: "Quick note", body: "<p>Hello {{user.first_name|there}}</p>" }));
    const r = await generateJourneyDraft(ctx, journey.id, { brief: "Shorter" }, { db, generate });
    expect(r.status).toBe(200);
    const emails = stored(db, journey.id).pools.reduce((n, p) => n + p.items.length, 0);
    expect(emails).toBeGreaterThan(1);
    expect(await actions(db)).toEqual({ journey_email: emails - 1 });
    // Nothing written by the model: nothing counted.
    const none = await setup();
    expect((await generateJourneyDraft(ctx, none.journey.id, { brief: "Shorter" }, { db: none.db, generate: async () => null })).status).toBe(200);
    expect(await actions(none.db)).toBeUndefined();
    vi.restoreAllMocks();
  });
});
