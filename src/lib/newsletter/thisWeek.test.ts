import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { ContentPlanSchema } from "@/lib/types/contentPlan";
import type { NewsletterLaunch } from "./adminApi";
import { issueBroadcastOf, issueStateOf, lastSentOf, loadThisWeek, sendWarningsOf, whatsNewProductsOf } from "./thisWeek";
import { normalizeNewsletterSettings } from "./settings";
import { seedClipping, seedNewsletter, seedProgramme } from "./testing/seed";
import { ISSUE_GAP_WORDS, THIS_WEEK_WORDS, issueSendError } from "./words";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

const ctxA: TenantContext = { tenantId: "ten_A", region: "us", source: "idtoken", userId: "usr_a", role: "admin" } as TenantContext;
const CLOCK = () => new Date("2026-12-23T10:00:00.000Z");
const PLAN_ID = "issue_2026-12-21";

function plan(id: string, body: string, status = "generated", warnings: string[] = [], brief = "") {
  return ContentPlanSchema.parse({
    id,
    tenantId: "ten_A",
    workspaceId: "ws_nl",
    name: "Acme weekly, week of 21 Dec 2026",
    strategy: { objective: "newsletter_signups" },
    scope: {},
    knowledge: {},
    topology: { hubChannel: "newsletter" },
    graph: { nodes: [{ id: "hub", type: "hub", channel: "newsletter", role: "Hub: Newsletter", position: { x: 0, y: 0 }, body, status, warnings, brief }], edges: [] },
    createdAt: "2026-12-21T09:00:00.000Z",
    updatedAt: "2026-12-21T09:00:00.000Z",
  });
}

const bc = (id: string, over: Record<string, unknown>) => ({
  id,
  audienceMode: "newsletter" as const,
  newsletterId: "ws_nl",
  subject: `Subject ${id}`,
  status: "draft" as const,
  sourcePlanId: PLAN_ID,
  createdAt: "2026-12-21T10:00:00.000Z",
  ...over,
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the This week page's states", () => {
  it("says where this week's issue is: not started, laid out, or written", () => {
    expect(issueStateOf(null, null)).toEqual({ kind: "none" });
    expect(issueStateOf({ graph: { nodes: [], edges: [] } } as never, null)).toEqual({ kind: "none" });
    expect(issueStateOf(plan(PLAN_ID, "", "empty"), null)).toEqual({ kind: "laid_out" });
    expect(issueStateOf(plan(PLAN_ID, "x"), { subject: "Hi", snippet: "Hello" })).toEqual({ kind: "written", subject: "Hi", snippet: "Hello" });
  });

  it("finds this issue's broadcast and the last issue sent, from this newsletter only", () => {
    const list = [
      bc("b_old", { createdAt: "2026-12-21T08:00:00.000Z" }),
      bc("b_new", { status: "scheduled", scheduledAt: "2026-12-24T09:00:00.000Z" }),
      bc("b_launch", { audienceMode: "weekly", newsletterId: null }),
      bc("b_other", { newsletterId: "ws_other", createdAt: "2026-12-22T00:00:00.000Z" }),
      bc("b_sent1", { status: "sent", sentAt: "2026-12-07T09:00:00.000Z", sourcePlanId: "issue_2026-12-07" }),
      bc("b_sent2", { status: "sent", sentAt: "2026-12-14T09:00:00.000Z", sourcePlanId: "issue_2026-12-14" }),
      bc("b_sent_other", { status: "sent", sentAt: "2026-12-20T09:00:00.000Z", newsletterId: "ws_other" }),
    ];
    expect(issueBroadcastOf(list, "ws_nl", PLAN_ID)).toEqual({
      id: "b_new",
      status: "scheduled",
      subject: "Subject b_new",
      scheduledAt: "2026-12-24T09:00:00.000Z",
      sentAt: null,
      lastError: null,
    });
    expect(issueBroadcastOf(list, "ws_nl", "issue_2026-11-30")).toBeNull();
    expect(lastSentOf(list, "ws_nl")).toEqual({ subject: "Subject b_sent2", sentAt: "2026-12-14T09:00:00.000Z" });
    expect(lastSentOf([], "ws_nl")).toBeNull();
  });

  it("shows What's new cards only for products ticked, still on, with the section on", () => {
    const products = [
      { id: "pc_a", name: "App", whatsNewOn: true },
      { id: "pc_b", name: "Site", whatsNewOn: false },
    ];
    const settings = normalizeNewsletterSettings({ whatsNew: { productIds: ["pc_a", "pc_b", "pc_gone"] } });
    expect(whatsNewProductsOf({ products, newsletter: { settings } })).toEqual([{ id: "pc_a", name: "App" }]);
    const off = { ...settings, sections: settings.sections.map((s) => (s.kind === "whats_new" ? { ...s, on: false } : s)) };
    expect(whatsNewProductsOf({ products, newsletter: { settings: off } })).toEqual([]);
  });

  it("says beside Send now what stands in the way: no Mailchimp, and ticked lists that get nobody new", () => {
    const list = (id: string, state: NonNullable<NewsletterLaunch["feed"]>["state"] | null, name = `List ${id}`): NewsletterLaunch => ({
      id, name, archived: state === null, siteSignups: false, count: null, feed: state ? { state, href: `/admin/lifecycle/${id}` } : null,
    });
    const launches = [list("ok", "ok"), list("paused", "not_running", "Beta list"), list("ends", "no_step", "App launch"), list("odd", "unreadable"), list("old", null), list("off", "neither")];
    const said = (lists: string[], over: { mailchimpProblem?: string; mailchimpConnect?: boolean } = {}) =>
      sendWarningsOf({ launches, mailchimpConnect: false, mailchimpProblem: null, ...over, newsletter: { id: "ws_nl", settings: normalizeNewsletterSettings({ lists }) } });
    const why = { label: "See why in Settings", href: "/admin/workspace/ws_nl/settings" };

    // Ready to send: a list that fills, and an archived launch, whose row in Settings says so already.
    expect(said(["ok", "old"])).toEqual([]);
    expect(said(["ok", "paused"])).toEqual([{ text: THIS_WEEK_WORDS.notFilling(["Beta list"]), link: why }]);
    expect(said(["paused", "ends"])).toEqual([{ text: THIS_WEEK_WORDS.notFilling(["Beta list", "App launch"]), link: why }]);
    // A check that couldn't run is said too, never taken for a list that fills.
    expect(said(["odd"])).toEqual([{ text: THIS_WEEK_WORDS.notChecked(["List odd"]), link: null }]);

    // Mailchimp comes first, in the words a refused send uses, with the way there only where an admin can connect it.
    expect(said(["ok"], { mailchimpProblem: "mailchimp_config:not_connected", mailchimpConnect: true })).toEqual([
      { text: issueSendError("mailchimp_config:not_connected"), link: { label: "Open Connections", href: "/admin/account/connections" } },
    ]);
    const both = said(["paused"], { mailchimpProblem: "mailchimp_config:shared_not_configured" });
    expect(both.map((w) => w.link)).toEqual([null, why]);
    expect(both[0]!.text).toContain("Mailchimp isn't set up on this YouGrow");
  });

  it("names up to three lists, then counts the rest", () => {
    expect(THIS_WEEK_WORDS.notFilling(["A"])).toBe("New people don't reach this sign-up list: A. Anyone already on it still gets the issue.");
    expect(THIS_WEEK_WORDS.notFilling(["A", "B"])).toContain("these sign-up lists: A and B.");
    expect(THIS_WEEK_WORDS.notFilling(["A", "B", "C"])).toContain(": A, B and C.");
    expect(THIS_WEEK_WORDS.notFilling(["A", "B", "C", "D", "E"])).toContain(": A, B, C and 2 more.");
    expect(THIS_WEEK_WORDS.notChecked(["A", "B"])).toContain("reach these sign-up lists: A and B.");
  });

  it("words every message in house style", () => {
    const texts = [
      ...Object.values(THIS_WEEK_WORDS).filter((v) => v !== THIS_WEEK_WORDS.notFilling && v !== THIS_WEEK_WORDS.notChecked).map((v) => (typeof v === "function" ? (v as (a: string, b: string) => string)("Hello", "23 Dec 2026") : v)),
      ...["already_sent", "issue_not_ready", "too_far_ahead", "already_sending", "not_scheduled", "invalid_input", "forbidden", "no_newsletter", "newsletter_nobody", undefined].map(issueSendError),
    ];
    texts.push(...[null, 0, 1, 4].flatMap((n) => [true, false].flatMap((first) => [true, false].map((brief) => THIS_WEEK_WORDS.clippings(n, first, brief)))), ...[1, 2].map(THIS_WEEK_WORDS.wordless));
    texts.push(...[["A"], ["A", "B"], ["A", "B", "C", "D", "E"]].flatMap((names) => [THIS_WEEK_WORDS.notFilling(names), THIS_WEEK_WORDS.notChecked(names)]));
    for (const t of texts) expect([...dashesIn(t), ...aiTellsIn(t)], t).toEqual([]);
    expect(issueSendError("newsletter_nobody")).toContain("Nobody is on the sign-up lists");
  });
});

describe("loading This week", () => {
  function seeded() {
    const db = new FakeFirestore();
    seedNewsletter(db, "ten_A", "ws_nl", { lists: ["cmp_a"] });
    seedProgramme(db, "ten_A", "ws_prog");
    db.seed("campaigns", "cmp_a", { tenantId: "ten_A", waitlistName: "Beta list" });
    return db;
  }
  const deps = (db: FakeFirestore) => ({ db, clock: CLOCK, mailchimp: { config: null } });

  it("is for the brand's newsletter only", async () => {
    const db = seeded();
    expect(await loadThisWeek(ctxA, { id: "ws_prog" }, deps(db))).toBeNull();
    expect(await loadThisWeek({ ...ctxA, tenantId: "ten_B" } as TenantContext, { id: "ws_nl" }, deps(db))).toBeNull();
  });

  it("has nothing started, then the written issue and its broadcast", async () => {
    const db = seeded();
    const empty = await loadThisWeek(ctxA, { id: "ws_nl" }, deps(db));
    expect(empty).toMatchObject({
      newsletter: { id: "ws_nl", name: "Acme weekly" },
      weekLabel: "week of 21 Dec 2026",
      planId: PLAN_ID,
      href: `/admin/workspace/ws_nl/create/${PLAN_ID}`,
      issue: { kind: "none" },
      broadcast: null,
      lastSent: null,
      reach: { listCount: 1, people: null },
      canSend: true,
    });
    // No Mailchimp, and a list whose launch has no welcome emails running.
    expect(empty!.warnings.map((w) => w.text)).toEqual([issueSendError("mailchimp_config:shared_not_configured"), THIS_WEEK_WORDS.notFilling(["Beta list"])]);
    // Until it is written: the sections switched on, and what the opening has to go on.
    expect(empty).toMatchObject({ chips: ["Opening", "From the blog"], leftOut: [], clippings: { count: 0, wordless: 0, firstIssue: true, hasBrief: false } });

    db.seed("workspaces/ws_nl/content_plans", PLAN_ID, plan(PLAN_ID, "# This week at Acme\n\nHello all."));
    db.seed("broadcasts", "b_1", { tenantId: "ten_A", ...bc("b_1", { status: "failed", lastError: "newsletter_nobody" }), campaignId: null });
    db.seed("broadcasts", "b_0", { tenantId: "ten_A", ...bc("b_0", { status: "sent", sentAt: "2026-12-14T09:00:00.000Z", sourcePlanId: "issue_2026-12-14" }), campaignId: null });
    const written = await loadThisWeek({ ...ctxA, role: "member" } as TenantContext, { id: "ws_nl" }, deps(db));
    expect(written).toMatchObject({
      issue: { kind: "written", subject: "This week at Acme", snippet: "Hello all." },
      clippings: null,
      broadcast: { id: "b_1", status: "failed", lastError: "newsletter_nobody" },
      lastSent: { subject: "Subject b_0" },
      canSend: false,
    });
  });

  it("shows the sections the written issue really holds, and why each other one was left out", async () => {
    const db = seeded();
    const body = "# Hi\n\nHello.\n\n## From the blog\n\n[How we price](https://acme.example.com/blog/pricing)";
    db.seed("workspaces/ws_nl/content_plans", PLAN_ID, plan(PLAN_ID, body, "generated", ["whats_new_none_approved"]));
    expect(await loadThisWeek(ctxA, { id: "ws_nl" }, deps(db))).toMatchObject({ chips: ["Opening", "From the blog"], leftOut: [ISSUE_GAP_WORDS.whats_new_none_approved] });
    // A person took the section out by hand: it isn't claimed any more.
    db.seed("workspaces/ws_nl/content_plans", PLAN_ID, plan(PLAN_ID, "# Hi\n\nHello."));
    expect(await loadThisWeek(ctxA, { id: "ws_nl" }, deps(db))).toMatchObject({ chips: ["Opening"], leftOut: [] });
  });

  it("names a written section alone, not the products Settings tick now", async () => {
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
    const db = seeded();
    seedNewsletter(db, "ten_A", "ws_nl", { whatsNew: { productIds: ["pcn_a"] } });
    db.seed("product_connections", "pcn_a", { tenantId: "ten_A", name: "Example App", kind: "custom", status: "active", whatsNew: { enabled: true, repos: [{ id: 11, fullPath: "acme-example/app" }], branch: null, skipLabels: [], heading: null } });
    expect((await loadThisWeek(ctxA, { id: "ws_nl" }, deps(db)))!.chips.join()).toContain("Example App");
    db.seed("workspaces/ws_nl/content_plans", PLAN_ID, plan(PLAN_ID, "# Hi\n\nHello.\n\n## What's new\n\n- A thing"));
    expect((await loadThisWeek(ctxA, { id: "ws_nl" }, deps(db)))!.chips).toEqual(["Opening", "What's new"]);
  });

  it("never takes sent issues it couldn't read for a first issue", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const db = seeded();
    seedClipping(db, "ten_A", "ws_nl", "c1");
    const real = db.collection.bind(db);
    vi.spyOn(db, "collection").mockImplementation((name: string) => {
      if (name === "broadcasts") throw new Error("down");
      return real(name);
    });
    expect((await loadThisWeek(ctxA, { id: "ws_nl" }, deps(db)))!.clippings).toMatchObject({ count: null });
  });

  it("says what the opening will be written from: how things are now, not the last try", async () => {
    const db = seeded();
    db.seed("broadcasts", "b_0", { tenantId: "ten_A", ...bc("b_0", { status: "sent", sentAt: "2026-12-14T09:00:00.000Z", createdAt: "2026-12-14T08:00:00.000Z", sourcePlanId: "issue_2026-12-14" }), campaignId: null });
    db.seed("workspaces/ws_nl/content_plans", PLAN_ID, plan(PLAN_ID, "", "empty", ["opening_no_clippings", "from_blog_none_live"]));
    const none = await loadThisWeek(ctxA, { id: "ws_nl" }, deps(db));
    expect(none).toMatchObject({ issue: { kind: "laid_out" }, leftOut: [], clippings: { count: 0, firstIssue: false, hasBrief: false } });
    db.seed("workspaces/ws_nl/content_plans", PLAN_ID, plan(PLAN_ID, "", "empty", [], "Say hello to bakers."));
    expect(await loadThisWeek(ctxA, { id: "ws_nl" }, deps(db))).toMatchObject({ clippings: { count: 0, hasBrief: true } });
    expect(THIS_WEEK_WORDS.clippings(0, false, true)).toContain("written from the issue's brief");
    expect(THIS_WEEK_WORDS.clippings(1, true, false)).toContain("your newest clipping.");
    expect(THIS_WEEK_WORDS.clippings(1, false, false)).toContain("the clipping saved since");
    expect(THIS_WEEK_WORDS.clippings(4, true, false)).toContain("your newest 4 clippings.");
    seedClipping(db, "ten_A", "ws_nl", "c1");
    seedClipping(db, "ten_A", "ws_nl", "c2", { text: null, url: "https://acme.example.com" });
    expect(await loadThisWeek(ctxA, { id: "ws_nl" }, deps(db))).toMatchObject({ clippings: { count: 1, wordless: 1, firstIssue: false } });
  });
});
