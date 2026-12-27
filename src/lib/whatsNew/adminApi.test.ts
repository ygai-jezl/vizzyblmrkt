import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import { ContentPlanSchema } from "@/lib/types/contentPlan";
import type { Tenant } from "@/lib/types/tenant";
import type { WhatsNewDraft } from "@/lib/types/whatsNew";

const drafted = vi.hoisted(() => ({ inputs: [] as unknown[] }));
vi.mock("./draft", () => ({
  draftWhatsNew: vi.fn(async (_ctx: unknown, input: unknown) => {
    drafted.inputs.push(input);
    return { ok: false, status: 409, error: "nothing_merged", window: { from: "a", to: "b" } };
  }),
}));

import { addToNewsletter, applyPatch, approve, choicesOf, decline, getRepos, getWhatsNew, patchDraft, postDraft } from "./adminApi";
import type { ProductRead } from "./read";
import { WHATS_NEW_EXAMPLES } from "./testing/examples";

const A: TenantContext = { tenantId: "ten_A", region: "eu", source: "idtoken", email: "admin@example.com", role: "admin", userId: "usr_a" };
const B: TenantContext = { ...A, tenantId: "ten_B" };
const T = "2026-12-18T09:00:00.000Z";
const SETTINGS = { enabled: true, repos: [{ id: 11, fullPath: "acme-example/app" }], branch: null, skipLabels: [], heading: null };

const pull = (key: string, over: Partial<WhatsNewDraft["pulls"][number]> = {}): WhatsNewDraft["pulls"][number] => ({
  key,
  repo: "acme-example/app",
  number: Number(key.split("#")[1]),
  title: "feat: x",
  url: "https://github.com/acme-example/app/pull/1",
  labels: [],
  kind: "feature",
  off: false,
  sortedBy: "ai",
  reason: null,
  why: "",
  evidence: "",
  written: true,
  ticked: null,
  ...over,
});
const line = (id: string, title: string, text: string): WhatsNewDraft["lines"][number] => ({ id, pulls: ["acme-example/app#1"], title, text, check: "passed", problems: [], note: "" });
const DRAFT = (over: Partial<WhatsNewDraft> = {}): Record<string, unknown> => ({
  tenantId: "ten_A",
  connectionId: "pcn_1",
  status: "draft",
  window: { from: "2026-12-11T09:00:00.000Z", to: T },
  repos: ["acme-example/app"],
  pulls: [pull("acme-example/app#1"), pull("acme-example/app#2", { kind: "fix", written: false })],
  groups: [],
  ai: [],
  lines: [line("L1", "CSV export", "Download any report as a CSV file.")],
  heading: "What's new",
  markdown: "## What's new\n\n- **CSV export**: Download any report as a CSV file.",
  left: { repos: [], filesLeft: 0, notAnalysed: 0, notSorted: false, notWritten: false, uncited: 0 },
  made: null,
  createdAt: T,
  createdBy: "usr_a",
  updatedAt: T,
  updatedBy: "usr_a",
  ...over,
});

function seed() {
  const db = new FakeFirestore();
  db.seed("product_connections", "pcn_1", { tenantId: "ten_A", name: "Acme Reports", kind: "custom", status: "active", whatsNew: SETTINGS, catalog: {} });
  db.seed("product_connections", "pcn_sandbox", { tenantId: "ten_A", name: "Sandbox", kind: "sandbox", status: "active" });
  db.seed("whats_new_drafts", "wnd_1", DRAFT());
  return db;
}

beforeEach(() => {
  drafted.inputs = [];
});

describe("a brand without whats_new", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is refused every read and change here, as its draft is, and a granted brand isn't", async () => {
    vi.stubEnv("GRANTED_ONLY_FEATURES", "whats_new");
    const db = new FakeFirestore();
    const without = { db, loadTenant: async () => ({ grantedFeatures: [] }) as unknown as Tenant };
    const calls = [
      getWhatsNew(A, "pcn_1", { preview: false }, without),
      getRepos(A, "pcn_1", without),
      patchDraft(A, "pcn_1", "wnd_1", { lines: [] }, without),
      approve(A, "pcn_1", "wnd_1", without),
      decline(A, "pcn_1", "wnd_1", without),
      addToNewsletter(A, "pcn_1", "wnd_1", { planId: "plan_1", nodeId: "node_1" }, without),
    ];
    for (const r of await Promise.all(calls)) expect(r).toEqual({ status: 403, body: { error: "plan" } });
    const granted = { db, loadTenant: async () => ({ grantedFeatures: ["whats_new"] }) as unknown as Tenant };
    expect((await getWhatsNew(A, "pcn_1", { preview: false }, granted)).status).toBe(404);
  });
});

describe("reading a product's What's new", () => {
  it("gives the setting, the latest draft and the newest in brief, and nothing of another brand's or the sandbox", async () => {
    const db = seed();
    const r = await getWhatsNew(A, "pcn_1", { preview: false }, { db });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ setting: SETTINGS, latest: { id: "wnd_1" }, drafts: [{ id: "wnd_1", status: "draft", lines: 1, pulls: 2 }] });
    expect((r.body as { preview?: unknown }).preview).toBeUndefined();
    expect((await getWhatsNew(B, "pcn_1", { preview: false }, { db })).status).toBe(404);
    expect((await getWhatsNew(A, "pcn_sandbox", { preview: false }, { db })).status).toBe(404);
  });

  it("previews a fresh read with the fixed rules only, never asking for file names", async () => {
    const db = seed();
    const readPulls = vi.fn(async (): Promise<ProductRead> => ({
      ok: true,
      window: { from: "2026-12-11T09:00:00.000Z", to: T },
      pulls: WHATS_NEW_EXAMPLES.map((e) => e.pull),
      repos: [{ repo: "acme-example/app", found: 12, cut: null }],
      filesLeft: 0,
      slowDownUntil: null,
    }));
    const r = await getWhatsNew(A, "pcn_1", { preview: true }, { db, readPulls, loadTenant: async () => ({}) as Tenant });
    expect((r.body as { preview: unknown }).preview).toEqual({ ok: true, window: { from: "2026-12-11T09:00:00.000Z", to: T }, merged: 12, leftOut: 1, cut: false });
    const [input] = readPulls.mock.calls[0] as unknown as [{ needsFiles: (p: unknown) => boolean }];
    expect(input.needsFiles(WHATS_NEW_EXAMPLES[0]!.pull)).toBe(false);
  });
});

describe("drafting", () => {
  it("refuses a body it doesn't know, and carries a person's choices over from an earlier draft", async () => {
    const db = seed();
    expect((await postDraft(A, "pcn_1", { model: "x" }, { db })).status).toBe(400);
    expect((await postDraft(A, "pcn_1", { ticks: { "not a key": "in" } }, { db })).status).toBe(400);
    expect((await postDraft(A, "pcn_1", { from: "wnd_9" }, { db })).status).toBe(404);
    db.seed("whats_new_drafts", "wnd_2", DRAFT({ pulls: [pull("acme-example/app#2", { ticked: "in" }), pull("acme-example/app#3", { kind: "improvement", sortedBy: "person" })] }));
    const r = await postDraft(A, "pcn_1", { from: "wnd_2", ticks: { "acme-example/app#4": "out" } }, { db });
    expect(r).toEqual({ status: 409, body: { error: "nothing_merged", window: { from: "a", to: "b" } } });
    expect(drafted.inputs[0]).toEqual({
      connectionId: "pcn_1",
      by: "usr_a",
      ticks: { "acme-example/app#2": "in", "acme-example/app#4": "out" },
      kinds: { "acme-example/app#3": "improvement" },
      // The draft they chose on goes with their choices, for the defaults they chose over.
      chosenOn: expect.objectContaining({ id: "wnd_2" }),
    });
    await postDraft(A, "pcn_1", { ticks: { "acme-example/app#4": "out" } }, { db });
    expect(drafted.inputs[1]).toEqual({ connectionId: "pcn_1", by: "usr_a", ticks: { "acme-example/app#4": "out" } });
    expect(choicesOf({ pulls: [pull("acme-example/app#1")] })).toEqual({ ticks: {}, kinds: {} });
  });
});

describe("the repositories a product may read", () => {
  it("lists the App's repositories, Learn from repo's picks on the install first, or says what's connected", async () => {
    const db = seed();
    db.seed("repo_analyses", "ra_1", {
      tenantId: "ten_A",
      connectionId: "pcn_1",
      status: "done",
      createdAt: T,
      map: { version: 1, summary: "A reporting app.", onboardingSteps: [], events: [], traits: [], facts: [], glossary: [], hooks: [], entityKinds: [], warnings: [] },
      repos: [
        { provider: "github", url: "https://github.com/acme-example/app.git", ref: null, label: "app" },
        { provider: "github", url: "https://github.com/acme-example/private-thing", ref: null, label: "x" },
      ],
    });
    const app = { gitConnections: { github: { kind: "app", installationId: 7, seenRepos: { repos: [{ id: 11, fullPath: "acme-example/app" }, { id: 12, fullPath: "acme-example/site" }] } } } } as unknown as Tenant;
    expect((await getRepos(A, "pcn_1", { db, loadTenant: async () => app })).body).toEqual({
      connection: "app",
      repos: [
        { id: 11, fullPath: "acme-example/app" },
        { id: 12, fullPath: "acme-example/site" },
      ],
      suggested: ["acme-example/app"],
    });
    const classic = { gitConnections: { github: { kind: "oauth" } } } as unknown as Tenant;
    expect((await getRepos(A, "pcn_1", { db, loadTenant: async () => classic })).body).toMatchObject({ connection: "classic", repos: [] });
    expect((await getRepos(A, "pcn_1", { db, loadTenant: async () => ({}) as Tenant })).body).toMatchObject({ connection: "none" });
  });
});

describe("changing a draft", () => {
  it("applies ticks, a person's kind, edited lines and the heading, and remakes the section", () => {
    const d = DRAFT({ lines: [line("L1", "CSV export", "Download any report."), line("L2", "Faster", "Opens faster.")] }) as unknown as WhatsNewDraft;
    const out = applyPatch(d, {
      ticks: { "acme-example/app#2": "in", "acme-example/app#1": null },
      kinds: { "acme-example/app#2": "improvement" },
      lines: [
        { id: "L2", title: "A faster dashboard", text: "The dashboard  opens faster." },
        { id: "L9", title: "Made up", text: "Not a line of this draft." },
      ],
      heading: "New this week",
    });
    expect(out.pulls[1]).toMatchObject({ ticked: "in", kind: "improvement", sortedBy: "person", reason: null });
    expect(out.pulls[0]!.ticked).toBeNull();
    expect(out.lines).toEqual([expect.objectContaining({ id: "L2", title: "A faster dashboard", text: "The dashboard opens faster.", edited: true })]);
    expect(out.markdown).toBe("## New this week\n\n- **A faster dashboard**: The dashboard opens faster.");
    // The section as a person wrote it in the editor is kept as it is.
    expect(applyPatch(d, { markdown: "## Mine\n\nWritten by hand. " }).markdown).toBe("## Mine\n\nWritten by hand.");
    expect(applyPatch(d, {}).markdown).toBe(d.markdown);
  });

  it("refuses an unknown field, another product's draft, and an approved one", async () => {
    const db = seed();
    expect((await patchDraft(A, "pcn_1", "wnd_1", { status: "approved" }, { db })).status).toBe(400);
    expect((await patchDraft(A, "pcn_2", "wnd_1", { heading: "x" }, { db })).status).toBe(404);
    expect((await patchDraft(B, "pcn_1", "wnd_1", { heading: "x" }, { db })).status).toBe(404);
    expect((await patchDraft(A, "pcn_1", "wnd_1", { heading: "New" }, { db })).body).toMatchObject({ draft: { heading: "New", updatedBy: "usr_a" } });
    expect((await approve(A, "pcn_1", "wnd_1", { db })).status).toBe(200);
    expect(await patchDraft(A, "pcn_1", "wnd_1", { heading: "Again" }, { db })).toEqual({ status: 409, body: { error: "not_a_draft" } });
  });
});

describe("adding an approved section to a newsletter", () => {
  const WS = "ws_1";
  const PATH = `workspaces/${WS}/content_plans`;
  const hub = (over: Record<string, unknown> = {}) => ({ id: "hub", type: "hub", channel: "newsletter", role: "Newsletter", position: { x: 0, y: 0 }, body: "# Weekly\n\nHello all.\n\n## Articles\n\nRead this.", status: "generated", ...over });
  function withPlan(over: Record<string, unknown> = {}, hubOver: Record<string, unknown> = {}) {
    const db = seed();
    db.seed("workspaces", WS, { tenantId: "ten_A", name: "Main" });
    db.seed(
      PATH,
      "plan_1",
      ContentPlanSchema.parse({
        id: "plan_1",
        tenantId: "ten_A",
        workspaceId: WS,
        name: "Weekly",
        status: "ready",
        strategy: { objective: "product_launch" },
        scope: {},
        knowledge: {},
        topology: { hubChannel: "newsletter" },
        graph: { nodes: [hub(hubOver)], edges: [] },
        createdAt: T,
        updatedAt: T,
        ...over,
      }),
    );
    return db;
  }
  const bodyOf = (db: FakeFirestore) => {
    const raw = db.raw(PATH, "plan_1") as Record<string, unknown>;
    const nodes = ((raw["graph.nodes"] as unknown[]) ?? (raw.graph as { nodes: unknown[] }).nodes) as Array<{ body: string }>;
    return nodes[0]!.body;
  };
  const target = { workspaceId: WS, planId: "plan_1" };

  it("refuses a draft that isn't approved", async () => {
    const db = withPlan();
    expect(await addToNewsletter(A, "pcn_1", "wnd_1", target, { db })).toEqual({ status: 409, body: { error: "not_approved" } });
  });

  it("puts the section after the opener, word for word", async () => {
    const db = withPlan();
    await approve(A, "pcn_1", "wnd_1", { db });
    expect((await addToNewsletter(A, "pcn_1", "wnd_1", target, { db })).status).toBe(200);
    expect(bodyOf(db)).toBe("# Weekly\n\nHello all.\n\n## What's new\n\n- **CSV export**: Download any report as a CSV file.\n\n## Articles\n\nRead this.");
  });

  it("refuses a blog, a plan the autopilot holds, a scheduled newsletter, one with no words and one that would get too long", async () => {
    const cases: Array<[Record<string, unknown>, Record<string, unknown>, string]> = [
      [{ topology: { hubChannel: "blog" } }, {}, "not_a_newsletter"],
      [{ autopilot: { runId: "r1", state: "working", at: T } }, {}, "autopilot_working"],
      [{}, { scheduledAt: "2026-12-20T09:00:00.000Z" }, "newsletter_scheduled"],
      [{}, { body: "" }, "newsletter_not_ready"],
      [{}, { body: "x".repeat(19_990) }, "too_long"],
    ];
    for (const [plan, hubOver, error] of cases) {
      const db = withPlan(plan, hubOver);
      await approve(A, "pcn_1", "wnd_1", { db });
      expect(await addToNewsletter(A, "pcn_1", "wnd_1", target, { db }), error).toEqual({ status: 409, body: { error } });
    }
  });

  it("finds no newsletter in another brand's workspace, and refuses a bad body", async () => {
    const db = withPlan();
    await approve(A, "pcn_1", "wnd_1", { db });
    expect((await addToNewsletter(A, "pcn_1", "wnd_1", { workspaceId: "ws_other", planId: "plan_1" }, { db })).status).toBe(404);
    expect((await addToNewsletter(A, "pcn_1", "wnd_1", { planId: "plan_1" }, { db })).status).toBe(400);
  });
});
