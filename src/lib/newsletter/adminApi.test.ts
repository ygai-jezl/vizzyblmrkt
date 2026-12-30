import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { samplePlan } from "@/lib/content/blog/testing/samplePlan";
import { MAILCHIMP_CONNECT_ON } from "@/lib/mailchimp/testing/connectOn";
import type { TenantContext } from "@/lib/tenant/types";
import { getNewsletter, newsletterGate, postNewsletter, putNewsletterSettings, type NewsletterApiDeps, type NewsletterView } from "./adminApi";

const ctxA: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_admin", role: "admin" } as TenantContext;
const NOW = "2026-12-22T10:00:00.000Z";
const WHATS_NEW = { enabled: true, repos: [{ id: 11, fullPath: "acme-example/app" }], branch: null, skipLabels: [], heading: null };
const CFG = { apiKey: "made-up-test-key-us21", serverPrefix: "us21", audienceId: "abc123", source: "shared" as const };

function brand(db: FakeFirestore, id: string, name: string, over: Record<string, unknown> = {}) {
  db.seed("tenants", id, {
    tenantName: name,
    rootDomain: `${id.toLowerCase()}.test`,
    status: "active",
    region: "us",
    allowedOrigins: [`https://${id.toLowerCase()}.test`],
    ownerId: "usr_owner",
    createdAt: "2026-09-01T00:00:00.000Z",
    updatedAt: "2026-09-01T00:00:00.000Z",
    ...over,
  });
}

function programme(db: FakeFirestore, tenantId: string, id: string, over: Record<string, unknown> = {}) {
  db.seed("workspaces", id, {
    tenantId,
    name: `Programme ${id}`,
    description: null,
    topics: [],
    defaultTags: [],
    templateGroups: [],
    createdAt: "2026-10-01T00:00:00.000Z",
    updatedAt: "2026-10-01T00:00:00.000Z",
    archivedAt: null,
    ...over,
  });
}

function seeded(): FakeFirestore {
  const db = new FakeFirestore();
  brand(db, "ten_A", "Example Co");
  brand(db, "ten_B", "Other Co");
  db.seed("campaigns", "cmp_a1", { tenantId: "ten_A", waitlistName: "Beta list" });
  db.seed("campaigns", "cmp_a2", { tenantId: "ten_A", waitlistName: "App launch" });
  db.seed("campaigns", "cmp_a_link", { tenantId: "ten_A", waitlistName: "Link only", linkOnly: true });
  db.seed("campaigns", "cmp_a_old", { tenantId: "ten_A", waitlistName: "Old launch", archivedAt: "2026-11-01T00:00:00.000Z" });
  db.seed("campaigns", "cmp_b1", { tenantId: "ten_B", waitlistName: "Other list" });
  db.seed("launch_site_keys", "cmp_a2", { tenantId: "ten_A", campaignId: "cmp_a2", keyId: "sk_1", status: "active", secretEnc: null, secretPrefix: "made" });
  db.seed("product_connections", "pcn_a", { tenantId: "ten_A", name: "Example App", kind: "custom", status: "active", whatsNew: WHATS_NEW });
  db.seed("product_connections", "pcn_a_off", { tenantId: "ten_A", name: "Example Shop", kind: "custom", status: "active" });
  db.seed("product_connections", "pcn_b", { tenantId: "ten_B", name: "Other App", kind: "custom", status: "active", whatsNew: WHATS_NEW });
  programme(db, "ten_A", "blog-a");
  programme(db, "ten_B", "blog-b");
  return db;
}

const sizes = vi.fn(async (_cfg: unknown, names: readonly string[]) => ({ ok: true as const, sizes: Object.fromEntries(names.map((n) => [n, n === "weekly-cmp_a1" ? 40 : 3])) }));
const deps = (db: FakeFirestore, over: Partial<NewsletterApiDeps> = {}): NewsletterApiDeps => ({ db, now: NOW, mailchimp: { config: CFG, sizes }, ...over });
const view = (r: { body: unknown }) => r.body as NewsletterView;

beforeEach(() => {
  sizes.mockClear();
  vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
  vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("the switch", () => {
  it("answers 503 while off", () => {
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "false");
    expect(newsletterGate()).toEqual({ status: 503, body: { error: "newsletter_disabled" } });
    vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
    expect(newsletterGate()).toBeNull();
  });
});

describe("reading the newsletter", () => {
  it("with none yet: the brand's own launches and products, no counts asked, and the name it would get", async () => {
    const db = seeded();
    const r = await getNewsletter(ctxA, deps(db));
    expect(r.status).toBe(200);
    const v = view(r);
    expect(v.newsletter).toBeNull();
    expect(v.defaultName).toBe("Example Co weekly");
    expect(v.launches.map((l) => l.id)).toEqual(["cmp_a2", "cmp_a1", "cmp_a_old"]);
    expect(v.launches.find((l) => l.id === "cmp_a2")).toMatchObject({ siteSignups: true, archived: false });
    expect(v.launches.find((l) => l.id === "cmp_a_old")).toMatchObject({ archived: true });
    expect(v.products).toEqual([
      { id: "pcn_a", name: "Example App", whatsNewOn: true },
      { id: "pcn_a_off", name: "Example Shop", whatsNewOn: false },
    ]);
    expect(v.pick).toBeNull();
    expect(sizes).not.toHaveBeenCalled();
    expect(JSON.stringify(v)).not.toContain("ten_B");
  });

  it("offers the programme with the newest newsletter hub, once, while there is no newsletter", async () => {
    const db = seeded();
    programme(db, "ten_A", "letters-a", { name: "Letters" });
    db.seed("workspaces/blog-a/content_plans", "p1", samplePlan({ id: "p1", tenantId: "ten_A", workspaceId: "blog-a", createdAt: "2026-11-01T00:00:00.000Z", topology: { hubChannel: "newsletter", spokeChannels: [] } }));
    db.seed("workspaces/letters-a/content_plans", "p2", samplePlan({ id: "p2", tenantId: "ten_A", workspaceId: "letters-a", createdAt: "2026-12-01T00:00:00.000Z", topology: { hubChannel: "newsletter", spokeChannels: [] } }));
    db.seed("workspaces/letters-a/content_plans", "p3", samplePlan({ id: "p3", tenantId: "ten_A", workspaceId: "letters-a", createdAt: "2026-12-10T00:00:00.000Z", topology: { hubChannel: "blog", spokeChannels: [] } }));
    const v = view(await getNewsletter(ctxA, deps(db)));
    expect(v.pick?.suggested).toBe("letters-a");
    expect(v.pick?.programmes).toEqual(
      expect.arrayContaining([
        { id: "letters-a", name: "Letters", newsletterHubs: 1, newestAt: "2026-12-01T00:00:00.000Z" },
        { id: "blog-a", name: "Programme blog-a", newsletterHubs: 1, newestAt: "2026-11-01T00:00:00.000Z" },
      ]),
    );

    await postNewsletter(ctxA, { kind: "pick", workspaceId: "letters-a" }, deps(db));
    expect(view(await getNewsletter(ctxA, deps(db))).pick).toBeNull();
  });

  it("with a newsletter: its Settings with defaults, and each weekly list's count", async () => {
    const db = seeded();
    await postNewsletter(ctxA, { kind: "new" }, deps(db));
    const v = view(await getNewsletter(ctxA, deps(db)));
    expect(v.newsletter).toMatchObject({ name: "Example Co weekly", settings: { lists: [], whatsNew: { productIds: [], heading: "What's new" } } });
    expect(v.counts).toEqual({ ok: true });
    expect(v.mailchimpProblem).toBeNull();
    expect(v.launches.find((l) => l.id === "cmp_a1")?.count).toBe(40);
    expect(v.launches.find((l) => l.id === "cmp_a2")?.count).toBe(3);
    expect(sizes.mock.calls[0]![1]).toEqual(["weekly-cmp_a2", "weekly-cmp_a1", "weekly-cmp_a_old"]);
  });

  it("says why there are no counts: no Mailchimp, or Mailchimp couldn't be read", async () => {
    const db = seeded();
    await postNewsletter(ctxA, { kind: "new" }, deps(db));
    const none = view(await getNewsletter(ctxA, deps(db, { mailchimp: { config: null, sizes } })));
    expect(none.counts).toEqual({ ok: false, why: "no_mailchimp" });
    expect(none.mailchimpProblem).toBe("mailchimp_config:shared_not_configured");
    expect(none.launches.every((l) => l.count === null)).toBe(true);
    // Settings offers to connect Mailchimp only where an admin can (its key is kept sealed).
    expect(none.mailchimpConnect).toBe(false);
    for (const [name, value] of Object.entries(MAILCHIMP_CONNECT_ON)) vi.stubEnv(name, value);
    // Then the answer is to connect it, as a refused send says.
    expect(view(await getNewsletter(ctxA, deps(db, { mailchimp: { config: null, sizes } })))).toMatchObject({ mailchimpConnect: true, mailchimpProblem: "mailchimp_config:not_connected" });
    const failing = vi.fn(async () => ({ ok: false as const, reason: "API Key Invalid" }));
    expect(view(await getNewsletter(ctxA, deps(db, { mailchimp: { config: CFG, sizes: failing } }))).counts).toEqual({ ok: false, why: "unreadable" });
    const throwing = vi.fn(async () => {
      throw new Error("network");
    });
    expect(view(await getNewsletter(ctxA, deps(db, { mailchimp: { config: CFG, sizes: throwing } }))).counts).toEqual({ ok: false, why: "unreadable" });
  });

  it("says who issues come from, from the brand's email settings", async () => {
    const db = seeded();
    expect(view(await getNewsletter(ctxA, deps(db))).sendsAs).toEqual({ name: null, replyTo: null });
    brand(db, "ten_A", "Example Co", { emailSenderConfig: { senderName: "Example Co", replyTo: "hello@example.com", domains: [] } });
    expect(view(await getNewsletter(ctxA, deps(db))).sendsAs).toEqual({ name: "Example Co", replyTo: "hello@example.com" });
  });

  it("says which lists get nobody new, and where to put it right", async () => {
    const db = seeded();
    const exit = (target: Record<string, unknown>) => ({ nodes: [{ id: "end", type: "exit", data: target }], edges: [] });
    db.seed("journeys", "journey_cmp_a1", { tenantId: "ten_A", campaignId: "cmp_a1", status: "active", graph: exit({ exitTargetKind: "weekly" }) });
    const feeds = async () => Object.fromEntries(view(await getNewsletter(ctxA, deps(db))).launches.map((l) => [l.id, l.feed]));
    // Nothing to tick a list for yet, so nothing is asked.
    expect(await feeds()).toEqual({ cmp_a1: null, cmp_a2: null, cmp_a_old: null });

    await postNewsletter(ctxA, { kind: "new" }, deps(db));
    expect(await feeds()).toEqual({
      cmp_a1: { state: "ok", href: "/admin/launches/cmp_a1/journey" },
      cmp_a2: { state: "neither", href: "/admin/launches/cmp_a2/journey" },
      cmp_a_old: null,
    });
    db.seed("journeys", "journey_cmp_a1", { ...db.raw("journeys", "journey_cmp_a1"), status: "paused" });
    db.seed("journeys", "journey_cmp_a2", { tenantId: "ten_A", campaignId: "cmp_a2", status: "active", graph: exit({}) });
    expect(await feeds()).toMatchObject({ cmp_a1: { state: "not_running" }, cmp_a2: { state: "no_step" } });
  });

  it("says so when a list's journey can't be read, and still shows the rest", async () => {
    const db = seeded();
    await postNewsletter(ctxA, { kind: "new" }, deps(db));
    // A journey with nothing in it to read.
    db.seed("journeys", "journey_cmp_a1", { tenantId: "ten_A", campaignId: "cmp_a1", status: "active", graph: null });
    const launches = view(await getNewsletter(ctxA, deps(db))).launches;
    expect(launches).toHaveLength(3);
    expect(launches.find((l) => l.id === "cmp_a1")!.feed).toEqual({ state: "unreadable", href: "/admin/launches/cmp_a1/journey" });
  });

  it("shows no products to a brand without What's new", async () => {
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "false");
    expect(view(await getNewsletter(ctxA, deps(seeded()))).products).toEqual([]);
  });
});

describe("making the newsletter", () => {
  it("makes it with the brand's name, then refuses a second with the one there is", async () => {
    const db = seeded();
    const first = await postNewsletter(ctxA, { kind: "new" }, deps(db));
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ newsletter: { name: "Example Co weekly" } });
    const again = await postNewsletter(ctxA, { kind: "pick", workspaceId: "blog-a" }, deps(db));
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: "newsletter_exists", newsletter: { name: "Example Co weekly" } });
  });

  it("takes a name, picks only the brand's own programme, and refuses bad input", async () => {
    const db = seeded();
    expect((await postNewsletter(ctxA, { kind: "pick", workspaceId: "blog-b" }, deps(db))).status).toBe(404);
    expect(db.raw("tenants", "ten_A")!.newsletterId).toBeUndefined();
    for (const bad of [null, {}, { kind: "copy" }, { kind: "new", name: "" }, { kind: "pick" }, { kind: "new", tenantId: "ten_B" }]) {
      expect((await postNewsletter(ctxA, bad, deps(db))).status, JSON.stringify(bad)).toBe(400);
    }
    const named = await postNewsletter(ctxA, { kind: "new", name: "Example notes" }, deps(db));
    expect(named.body).toMatchObject({ newsletter: { name: "Example notes" } });
  });
});

describe("saving Settings", () => {
  async function made(db: FakeFirestore): Promise<string> {
    const r = await postNewsletter(ctxA, { kind: "new" }, deps(db));
    return (r.body as { newsletter: { id: string } }).newsletter.id;
  }
  const body = (workspaceId: string, over: Record<string, unknown> = {}) => ({
    workspaceId,
    lists: ["cmp_a1", "cmp_a1", "cmp_a2"],
    sections: [
      { kind: "whats_new", on: true },
      { kind: "opening", on: false },
      { kind: "from_blog", on: false },
    ],
    whatsNew: { productIds: ["pcn_a"], heading: " New this week " },
    ...over,
  });

  it("saves the brand's own lists and products, each once, with the opening kept on", async () => {
    const db = seeded();
    const id = await made(db);
    const r = await putNewsletterSettings(ctxA, body(id, { name: "Example notes" }), deps(db));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      newsletter: {
        name: "Example notes",
        settings: {
          lists: ["cmp_a1", "cmp_a2"],
          sections: [
            { kind: "whats_new", on: true },
            { kind: "opening", on: true },
            { kind: "from_blog", on: false },
          ],
          whatsNew: { productIds: ["pcn_a"], heading: "New this week" },
        },
        updatedAt: NOW,
      },
    });
    expect(db.raw("workspaces", id)!.newsletter).toMatchObject({ updatedBy: "usr_admin" });
  });

  it("refuses another brand's launch or product, a product without What's new, and a link only list", async () => {
    const db = seeded();
    const id = await made(db);
    expect(await putNewsletterSettings(ctxA, body(id, { lists: ["cmp_b1"] }), deps(db))).toEqual({ status: 400, body: { error: "unknown_list", detail: "cmp_b1" } });
    expect((await putNewsletterSettings(ctxA, body(id, { lists: ["cmp_a_link"] }), deps(db))).status).toBe(400);
    expect(await putNewsletterSettings(ctxA, body(id, { whatsNew: { productIds: ["pcn_b"] } }), deps(db))).toEqual({ status: 400, body: { error: "unknown_product", detail: "pcn_b" } });
    expect((await putNewsletterSettings(ctxA, body(id, { whatsNew: { productIds: ["pcn_a_off"] } }), deps(db))).status).toBe(400);
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "false");
    expect((await putNewsletterSettings(ctxA, body(id), deps(db))).status).toBe(400);
    expect(db.raw("workspaces", id)!.newsletter).toEqual({});
  });

  it("refuses bad input, and a programme that isn't the newsletter", async () => {
    const db = seeded();
    const id = await made(db);
    for (const bad of [null, { workspaceId: id }, body(id, { sections: [{ kind: "ads", on: true }] }), body(id, { extra: 1 }), body(id, { lists: Array.from({ length: 51 }, (_, i) => `c${i}`) })]) {
      expect((await putNewsletterSettings(ctxA, bad, deps(db))).status).toBe(400);
    }
    expect(await putNewsletterSettings(ctxA, body("blog-a"), deps(db))).toEqual({ status: 404, body: { error: "not_newsletter" } });
  });
});
