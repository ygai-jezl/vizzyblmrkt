import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signCanvasContext } from "@/lib/canvas/auth";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import type { TenantContext } from "@/lib/tenant/types";
import type { WhatsNewDraft } from "@/lib/types/whatsNew";

const drafted = vi.hoisted(() => ({ inputs: [] as Array<{ connectionId: string; by: string; ticks?: unknown; kinds?: unknown }> }));
vi.mock("./draft", () => ({
  draftWhatsNew: vi.fn(async (_ctx: unknown, input: { connectionId: string; by: string }) => {
    drafted.inputs.push(input);
    return input.connectionId === "pcn_quiet"
      ? { ok: false, status: 409, error: "nothing_merged", window: { from: "a", to: "b" } }
      : { ok: true, draft: draftRow({ id: "wnd_new", createdBy: "vizzy" }) };
  }),
}));

import { agentDraftWhatsNew, agentWhatsNew, draftOut, whatsNewAgentGate, WHATS_NEW_NONE_NOTE, WHATS_NEW_PICK_NOTE } from "./agentApi";

const A: TenantContext = { tenantId: "ten_A", region: "eu", source: "agent", role: "admin", userId: "usr_a" };
const MEMBER: TenantContext = { ...A, role: "member", userId: "usr_m" };
const B: TenantContext = { ...A, tenantId: "ten_B" };
const T = "2026-12-18T09:00:00.000Z";
const ON = { enabled: true, repos: [{ id: 11, fullPath: "acme-example/app" }], branch: null, skipLabels: [], heading: null };

function draftRow(over: Partial<WhatsNewDraft> = {}): WhatsNewDraft {
  return {
    id: "wnd_1",
    tenantId: "ten_A",
    connectionId: "pcn_1",
    status: "draft",
    window: { from: "2026-12-11T09:00:00.000Z", to: T },
    repos: ["acme-example/app"],
    pulls: [
      { key: "acme-example/app#1", repo: "acme-example/app", number: 1, title: "feat: CSV export", url: "https://github.com/acme-example/app/pull/1", labels: [], kind: "feature", off: false, sortedBy: "ai", reason: null, why: "A new download.", evidence: "CSV export", written: true, ticked: "in" },
      { key: "acme-example/app#2", repo: "acme-example/app", number: 2, title: "chore(deps): bump", url: "https://github.com/acme-example/app/pull/2", labels: ["dependencies"], kind: "internal", off: false, sortedBy: "code", reason: "skip_label", why: "", evidence: "", written: false, ticked: null },
    ],
    groups: [],
    ai: [],
    lines: [{ id: "L1", pulls: ["acme-example/app#1"], title: "CSV export", text: "Download any report as a CSV file.", check: "passed", problems: [], note: "" }],
    heading: "What's new",
    markdown: "## What's new\n\n- **CSV export**: Download any report as a CSV file.",
    left: { repos: [], filesLeft: 2, notAnalysed: 0, notSorted: false, notWritten: false, uncited: 0 },
    made: null,
    createdAt: T,
    createdBy: "usr_a",
    updatedAt: T,
    updatedBy: "usr_a",
    ...over,
  };
}

const product = (id: string, over: Record<string, unknown> = {}) => ({ tenantId: "ten_A", name: `Product ${id}`, kind: "custom", status: "active", whatsNew: ON, catalog: {}, ...over });

function seed(products: Record<string, Record<string, unknown>> = { pcn_1: product("pcn_1") }) {
  const db = new FakeFirestore();
  for (const [id, data] of Object.entries(products)) db.seed("product_connections", id, data);
  db.seed("product_connections", "pcn_off", product("pcn_off", { whatsNew: { ...ON, enabled: false } }));
  db.seed("product_connections", "pcn_sandbox", product("pcn_sandbox", { kind: "sandbox" }));
  db.seed("product_connections", "pcn_gone", product("pcn_gone", { status: "revoked" }));
  db.seed("whats_new_drafts", "wnd_1", draftRow() as unknown as Record<string, unknown>);
  return db;
}

beforeEach(() => {
  drafted.inputs = [];
  vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-only-signing-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("Vizzy's What's new gate", () => {
  const req = (token?: string) => new Request("http://localhost/api/agent/whats-new", { headers: token ? { "x-canvas-context": token } : {} });

  it("answers 503 with the switch off, before the token", async () => {
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "false");
    const r = await whatsNewAgentGate(req(signCanvasContext(A)));
    expect(r).toEqual({ ok: false, result: { status: 503, body: { error: "unavailable" } } });
  });

  it("refuses a missing token, and takes the brand and member from a signed one", async () => {
    const none = await whatsNewAgentGate(req());
    expect(none.ok).toBe(false);
    if (!none.ok) expect(none.result.status).toBe(401);
    const ok = await whatsNewAgentGate(req(signCanvasContext(MEMBER)), { limited: async () => false });
    expect(ok.ok && ok.ctx).toMatchObject({ tenantId: "ten_A", userId: "usr_m", role: "member", source: "agent" });
  });

  it("answers as if the switch were off for a brand without whats_new, so Vizzy treats it as off", async () => {
    const canUse = vi.fn(async () => false);
    const r = await whatsNewAgentGate(req(signCanvasContext(A)), { limited: async () => false, canUse });
    expect(r).toEqual({ ok: false, result: { status: 503, body: { error: "unavailable" } } });
    expect(canUse).toHaveBeenCalledWith(expect.objectContaining({ tenantId: "ten_A" }));
  });

  it("answers 429 past the limit", async () => {
    const r = await whatsNewAgentGate(req(signCanvasContext(A)), { limited: async () => true });
    expect(r).toEqual({ ok: false, result: { status: 429, body: { error: "rate_limited" } } });
  });
});

describe("get_whats_new", () => {
  it("reads the only product with it on: lines with their check and source, pulls with what they are, never a description", async () => {
    const r = await agentWhatsNew(A, null, { db: seed() });
    expect(r.status).toBe(200);
    const body = r.body as { product: { productId: string; url: string }; latest: ReturnType<typeof draftOut>; canDraft: boolean };
    expect(body.product).toEqual({ productId: "pcn_1", name: "Product pcn_1", url: "/admin/products/pcn_1?tab=settings#whats-new" });
    expect(body.canDraft).toBe(true);
    expect(body.latest.lines).toEqual([{ title: "CSV export", text: "Download any report as a CSV file.", check: "Checked against its pull request", from: ["feat: CSV export"] }]);
    expect(body.latest.pulls[1]).toEqual({ title: "chore(deps): bump", kind: "Not for users", written: false, why: "Has a label you leave out" });
    expect(body.latest.left).toEqual(["2 pull requests were sorted without their file names."]);
    expect(JSON.stringify(body)).not.toMatch(/evidence|"A new download\."|github\.com/);
  });

  it("asks which product when several have it on, and says when none do", async () => {
    const two = await agentWhatsNew(A, null, { db: seed({ pcn_1: product("pcn_1"), pcn_2: product("pcn_2") }) });
    expect(two.body).toMatchObject({ note: WHATS_NEW_PICK_NOTE });
    expect((two.body as { products: unknown[] }).products).toHaveLength(2);
    const picked = await agentWhatsNew(A, "pcn_2", { db: seed({ pcn_1: product("pcn_1"), pcn_2: product("pcn_2") }) });
    expect(picked.body).toMatchObject({ product: { productId: "pcn_2" }, latest: null });
    const none = await agentWhatsNew(A, null, { db: seed({}) });
    expect(none.body).toEqual({ products: [], note: WHATS_NEW_NONE_NOTE });
  });

  it("never reads a product that's off, a sandbox, revoked or another brand's", async () => {
    for (const id of ["pcn_off", "pcn_sandbox", "pcn_gone"]) {
      const r = await agentWhatsNew(A, id, { db: seed() });
      expect(r.status, id).toBe(404);
      expect(r.body).toMatchObject({ error: "off" });
    }
    const other = await agentWhatsNew(B, "pcn_1", { db: seed() });
    expect(other.status).toBe(404);
  });
});

describe("draft_whats_new", () => {
  it("drafts as vizzy for an admin, carrying the ticks and kinds from the open draft", async () => {
    const r = await agentDraftWhatsNew(A, {}, { db: seed() });
    expect(r.status).toBe(201);
    expect(drafted.inputs).toEqual([{ connectionId: "pcn_1", by: "vizzy", ticks: { "acme-example/app#1": "in" }, kinds: {}, chosenOn: expect.objectContaining({ id: "wnd_1" }) }]);
    expect(r.body).toMatchObject({ product: { productId: "pcn_1" }, draft: { id: "wnd_new" } });
  });

  it("is admins only, checks its input, and says why a draft wasn't made", async () => {
    expect((await agentDraftWhatsNew(MEMBER, {}, { db: seed() })).status).toBe(403);
    expect((await agentDraftWhatsNew(A, { productId: 7 }, { db: seed() })).status).toBe(400);
    expect((await agentDraftWhatsNew(A, { productId: "pcn_1", extra: true }, { db: seed() })).status).toBe(400);
    const quiet = await agentDraftWhatsNew(A, { productId: "pcn_quiet" }, { db: seed({ pcn_quiet: product("pcn_quiet") }) });
    expect(quiet).toEqual({ status: 409, body: { error: "nothing_merged", message: "No pull requests were merged since the last approved draft.", window: { from: "a", to: "b" } } });
    expect(drafted.inputs.map((i) => i.connectionId)).toEqual(["pcn_quiet"]);
  });

  it("never drafts for another brand's product", async () => {
    const r = await agentDraftWhatsNew(B, { productId: "pcn_1" }, { db: seed() });
    expect(r.status).toBe(404);
    expect(drafted.inputs).toEqual([]);
  });
});
