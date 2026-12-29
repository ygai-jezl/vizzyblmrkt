import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAILCHIMP_CONNECT_ON } from "@/lib/mailchimp/testing/connectOn";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { AGENT_WORDS, agentNewsletter } from "./agentApi";
import { seedBrand, seedNewsletter } from "./testing/seed";
import { GENERATE_AGAIN_NOTE, ISSUE_GAP_WORDS, SETTINGS_WORDS } from "./words";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

const ctxA = { tenantId: "ten_A", region: "us", source: "agent", userId: "usr_a" } as TenantContext;
const ctxB = { tenantId: "ten_B", region: "us", source: "agent", userId: "usr_b" } as TenantContext;
const CFG = { apiKey: "made-up-test-key-us21", serverPrefix: "us21", audienceId: "abc123", source: "shared" as const };
const CLOCK = () => new Date("2026-12-23T10:00:00.000Z");
const WHATS_NEW = { enabled: true, repos: [{ id: 11, fullPath: "acme-example/app" }], branch: null, skipLabels: [], heading: null };
const sizes = vi.fn(async (_cfg: unknown, names: readonly string[]) => ({ ok: true as const, sizes: Object.fromEntries(names.map((n) => [n, n === "weekly-cmp_a" ? 40 : 3])) }));

function seeded() {
  const db = new FakeFirestore();
  seedNewsletter(db, "ten_A", "ws_nl", { lists: ["cmp_a", "cmp_b"], whatsNew: { productIds: ["pcn_a"], heading: "Shipped" } });
  db.seed("campaigns", "cmp_a", { tenantId: "ten_A", waitlistName: "Beta list" });
  db.seed("campaigns", "cmp_b", { tenantId: "ten_A", waitlistName: "App launch" });
  db.seed("campaigns", "cmp_c", { tenantId: "ten_A", waitlistName: "Shop launch" });
  db.seed("campaigns", "cmp_x", { tenantId: "ten_B", waitlistName: "Other brand's list" });
  db.seed("product_connections", "pcn_a", { tenantId: "ten_A", name: "Example App", kind: "custom", status: "active", whatsNew: WHATS_NEW });
  return db;
}
const deps = (db: FakeFirestore, over: Record<string, unknown> = {}) => ({ db, clock: CLOCK, mailchimp: { config: CFG, sizes }, ...over });

beforeEach(() => {
  sizes.mockClear();
  vi.stubEnv("NEWSLETTER_ONE_PER_BRAND_ENABLED", "true");
  vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("get_newsletter", () => {
  it("says there is no newsletter yet, and how one is made", async () => {
    const db = new FakeFirestore();
    seedBrand(db, "ten_A");
    expect((await agentNewsletter(ctxA, deps(db))).body).toEqual({ newsletter: null, note: AGENT_WORDS.none });
  });

  it("reads who gets it, the sections, What's new and this week's issue, with every count's meaning", async () => {
    const db = seeded();
    const r = await agentNewsletter(ctxA, deps(db));
    expect(r.status).toBe(200);
    const body = r.body as Record<string, unknown>;
    expect(body).toMatchObject({
      newsletter: { id: "ws_nl", name: "Acme weekly", settingsUrl: "/admin/workspace/ws_nl/settings", thisWeekUrl: "/admin/workspace/ws_nl/weekly" },
      whoGetsIt: {
        lists: [
          { launchId: "cmp_a", name: "Beta list", listPeople: 40 },
          { launchId: "cmp_b", name: "App launch", listPeople: 3 },
        ],
        notTicked: [{ launchId: "cmp_c", name: "Shop launch" }],
        newsletterReach: 43,
        counted: "yes",
      },
      sections: [
        { kind: "opening", label: "Opening", on: true },
        { kind: "whats_new", on: true },
        { kind: "from_blog", on: true },
      ],
      whatsNew: { heading: "Shipped", products: [{ id: "pcn_a", name: "Example App", ticked: true, whatsNewOn: true }] },
      thisWeek: { week: "week of 21 Dec 2026", planId: "issue_2026-12-21", issue: { state: "none", leftOut: [], openingFrom: "No clippings with words in them yet, so the opening is yours to write. Save some first and it's written from them." }, send: null },
      lastSent: null,
    });
    expect(Object.keys(body.meanings as object).sort()).toEqual(["listPeople", "newsletterReach"]);
    // Mailchimp is asked once for the whole answer.
    expect(sizes).toHaveBeenCalledTimes(1);
    // Never another brand's list.
    expect(JSON.stringify(body)).not.toContain("cmp_x");
  });

  it("says what the written issue holds and what was left out, apart from the sections switched on", async () => {
    const db = seeded();
    db.seed("workspaces/ws_nl/content_plans", "issue_2026-12-21", {
      id: "issue_2026-12-21",
      tenantId: "ten_A",
      workspaceId: "ws_nl",
      name: "Acme weekly, week of 21 Dec 2026",
      strategy: { objective: "newsletter_signups" },
      scope: {},
      knowledge: {},
      topology: { hubChannel: "newsletter" },
      graph: { nodes: [{ id: "hub", type: "hub", channel: "newsletter", role: "This week's issue", position: { x: 0, y: 0 }, body: "LABEL\n\n# Bakers sell out by ten\n\nHello.", status: "generated", warnings: ["whats_new_none_approved", "from_blog_none_live"] }], edges: [] },
      createdAt: "2026-12-21T09:00:00.000Z",
      updatedAt: "2026-12-21T09:00:00.000Z",
    });
    const body = (await agentNewsletter(ctxA, deps(db))).body as { thisWeek: { issue: unknown }; sectionsNote: string };
    expect(body.thisWeek.issue).toEqual({
      state: "written",
      subject: "Bakers sell out by ten",
      snippet: "Hello.",
      holds: ["Opening"],
      leftOut: [ISSUE_GAP_WORDS.whats_new_none_approved, ISSUE_GAP_WORDS.from_blog_none_live],
      leftOutNote: GENERATE_AGAIN_NOTE,
    });
    expect(body.sectionsNote).toBe(AGENT_WORDS.sections);
  });

  it("says which ticked list gets nobody new, and stays quiet about one that fills", async () => {
    const db = seeded();
    db.seed("journeys", "journey_cmp_a", { tenantId: "ten_A", campaignId: "cmp_a", status: "active", graph: { nodes: [{ id: "end", type: "exit", data: { exitTargetKind: "weekly" } }], edges: [] } });
    const body = (await agentNewsletter(ctxA, deps(db))).body as { whoGetsIt: { lists: Array<Record<string, unknown>> } };
    const [fills, doesNot] = body.whoGetsIt.lists;
    expect(fills).not.toHaveProperty("problem");
    expect(doesNot).toMatchObject({ launchId: "cmp_b", problem: SETTINGS_WORDS.notFilling.neither, journeyUrl: "/admin/launches/cmp_b/journey" });
  });

  it("leaves the counts out, and says why, when Mailchimp isn't connected", async () => {
    const db = seeded();
    const body = (await agentNewsletter(ctxA, deps(db, { mailchimp: { config: null, sizes } }))).body as { whoGetsIt: Record<string, unknown>; meanings: object };
    expect(body.whoGetsIt).toMatchObject({ newsletterReach: null, counted: "no_mailchimp", countsNote: AGENT_WORDS.noMailchimp });
    expect((body.whoGetsIt.lists as Array<{ listPeople: unknown }>).every((l) => l.listPeople === null)).toBe(true);
    expect(Object.keys(body.meanings)).toContain("newsletterReach");
    for (const [name, value] of Object.entries(MAILCHIMP_CONNECT_ON)) vi.stubEnv(name, value);
    const connectable = (await agentNewsletter(ctxA, deps(db, { mailchimp: { config: null, sizes } }))).body as { whoGetsIt: object };
    expect(connectable.whoGetsIt).toMatchObject({ countsNote: AGENT_WORDS.connectMailchimp });
  });

  it("reads the token's brand only", async () => {
    const db = seeded();
    seedBrand(db, "ten_B");
    expect((await agentNewsletter(ctxB, deps(db))).body).toEqual({ newsletter: null, note: AGENT_WORDS.none });
  });

  it("words its notes in house style", () => {
    for (const w of Object.values(AGENT_WORDS)) expect([...dashesIn(w), ...aiTellsIn(w)], w).toEqual([]);
  });
});
