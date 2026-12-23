import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { signCanvasContext } from "@/lib/canvas/auth";
import { EVIDENCE_NOTE, agentRaiseDocs, agentRaiseEvidence, numberOut, raiseAgentGate } from "./agentApi";
import { createRaiseDoc, recordDeckExport, saveRaiseVersion, saveScript } from "./store";
import { slidesFileUrl } from "./types";
import { seedStripe, stripeCatalog, stripeLive } from "@/lib/connectors/testing/stripeMonths";
import { typedBlock } from "./metrics";
import { ACME, ACME_MEMBER, FERNHILL, NOW, block, preSeedSlides, weeksOf } from "./testing/fixtures";
import type { RaiseDoc, Slide } from "./types";

let db: FakeFirestore;
const metrics = { weekly: async () => weeksOf(Array(12).fill(10)), launches: async () => null };
const deps = () => ({ db, now: () => NOW, metrics });

async function make(ctx = ACME, title = "Acme pre-seed", over: (s: Slide[]) => Slide[] = (s) => s, at: Date = NOW): Promise<RaiseDoc> {
  const slides = preSeedSlides();
  slides[3] = { ...slides[3]!, layout: "chart", headline: "{{mb_aaaaaaaa}} sign-ups in {{mb_aaaaaaaa:period}}", blocks: [block()] };
  const r = await createRaiseDoc(ctx, { audience: "investor", stage: "pre_seed", title, slides: over(slides), sources: [], outline: "investor_pre_seed", by: "vizzy", note: "First draft by Vizzy." }, { db, now: () => at });
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

const req = (token: string) => new Request("http://localhost/api/agent/raise/docs", { headers: { "x-canvas-context": token } });

beforeEach(() => {
  db = new FakeFirestore();
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
  vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-signing-key");
});
afterEach(() => vi.unstubAllEnvs());

describe("the agent gate", () => {
  it("is unavailable while either switch is off", async () => {
    vi.stubEnv("VIZZY_RAISE_ENABLED", "false");
    expect(await raiseAgentGate(req(signCanvasContext(ACME)))).toMatchObject({ ok: false, result: { status: 503, body: { error: "unavailable" } } });
    vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
    vi.stubEnv("RAISE_KIT_ENABLED", "");
    expect(await raiseAgentGate(req(signCanvasContext(ACME)))).toMatchObject({ ok: false, result: { status: 503 } });
  });

  it("needs the canvas key and a good token, and a member may read", async () => {
    const token = signCanvasContext(ACME_MEMBER);
    vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "");
    expect(await raiseAgentGate(req(token))).toMatchObject({ ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } });
    vi.stubEnv("CANVAS_CONTEXT_SIGNING_KEY", "test-signing-key");
    expect(await raiseAgentGate(req(`${token}x`))).toMatchObject({ ok: false, result: { status: 401, body: { error: "unauthorized" } } });
    const ok = await raiseAgentGate(req(token), { limited: async () => false });
    expect(ok).toMatchObject({ ok: true, ctx: { tenantId: "ten_acme", role: "member" } });
    expect(await raiseAgentGate(req(token), { limited: async () => true })).toMatchObject({ ok: false, result: { status: 429, body: { error: "rate_limited" } } });
  });
});

describe("reading decks for Vizzy", () => {
  it("says there are none yet", async () => {
    expect(await agentRaiseDocs(ACME, null, deps())).toEqual({ status: 200, body: { docs: [], note: expect.stringContaining("No decks yet") } });
  });

  it("lists the decks when there are several, newest first", async () => {
    const a = await make(ACME, "First");
    const b = await make(ACME, "Second", undefined, new Date("2026-11-27T10:00:00.000Z"));
    const r = await agentRaiseDocs(ACME, null, deps());
    expect(r.status).toBe(200);
    expect((r.body as { docs: Array<{ id: string; link: string }> }).docs.map((d) => [d.id, d.link])).toEqual([
      [b.id, `/admin/raise/${b.id}`],
      [a.id, `/admin/raise/${a.id}`],
    ]);
  });

  it("reads the only deck, or one by id, with each number rendered from its block, its label and its meaning", async () => {
    const doc = await make(ACME, "Acme pre-seed", (s) =>
      s.map((x, i) =>
        i === 9 ? { ...x, layout: "ask", headline: "Raising {{mb_bbbbbbbb}} to reach 40 shops", blocks: [typedBlock({ id: "mb_bbbbbbbb", name: "Raising", value: 250000, unit: "money" }, { typedBy: "usr_admin", saidInChat: true, quote: "£250,000" }, NOW)] } : x,
      ),
    );
    const only = await agentRaiseDocs(ACME, null, deps());
    const byId = await agentRaiseDocs(ACME, doc.id, deps());
    expect(only).toEqual(byId);
    const body = byId.body as { doc: { slides: Array<Record<string, unknown>>; link: string; status: string; checks: string[]; talk: unknown; versions: unknown[]; olderVersions: number }; meanings: Record<string, unknown>; numbers: unknown; note: string };
    expect(body.doc).toMatchObject({ id: doc.id, kindLabel: "Investor deck, pre-seed", status: "draft", version: 1, link: `/admin/raise/${doc.id}` });
    expect(body.doc.slides[3]).toMatchObject({
      n: 4,
      headline: "4,310 sign-ups in 12 weeks to 26 Nov",
      blocks: [{ id: "mb_aaaaaaaa", meaning: "waitlistSignups", display: "4,310", value: 4310, label: "Seen by YouGrow, 26 Nov", source: "insights" }],
    });
    expect(body.doc.slides[9]).toMatchObject({ headline: "Raising £250,000 to reach 40 shops", blocks: [{ label: "Typed by you, 26 Nov", source: "typed", saidInChat: true, currency: "GBP" }] });
    // A figure typed straight into the words is a check Vizzy can see.
    expect(body.doc.slides[9]!.checks).toEqual(['A number with no source: "40". Insert a number or type it as Typed by you.']);
    expect(body.doc.versions).toEqual([{ n: 1, note: "First draft by Vizzy.", by: "Vizzy", at: NOW.toISOString() }]);
    // None left out yet: Vizzy says so when the deck has more changes than it is shown.
    expect(body.doc.olderVersions).toBe(0);
    // No Google Slides copies yet: the list is left out.
    expect(body.doc).not.toHaveProperty("slidesCopies");
    const fileId = "1AbCdEfGhIjKlMnOp";
    await recordDeckExport(ACME, doc.id, { kind: "google_slides", fileId, url: slidesFileUrl(fileId), version: 1, at: NOW.toISOString(), by: "usr_admin" }, { db, now: () => NOW });
    const copied = (await agentRaiseDocs(ACME, doc.id, deps())).body as { doc: { slidesCopies: unknown } };
    expect(copied.doc.slidesCopies).toEqual([{ version: 1, at: NOW.toISOString(), by: "You", link: slidesFileUrl(fileId) }]);
    // Vizzy names Save to Google Slides only where the deck page has it: the switch on and the plan allowing it.
    expect(copied.doc).not.toHaveProperty("slidesSave");
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "true");
    vi.stubEnv("RAISE_SLIDES_EXPORT_ENABLED", "true");
    const on = (await agentRaiseDocs(ACME, doc.id, { ...deps(), granted: async () => true })).body as { doc: Record<string, unknown> };
    expect(on.doc.slidesSave).toBe(true);
    const notInPlan = (await agentRaiseDocs(ACME, doc.id, { ...deps(), granted: async () => false })).body as { doc: Record<string, unknown> };
    expect(notInPlan.doc).not.toHaveProperty("slidesSave");
    vi.stubEnv("RAISE_SLIDES_EXPORT_ENABLED", "false");
    // RAISE_MORE_CURRENCIES_ENABLED: only then does Vizzy read which currencies this deck takes.
    expect(body.doc).not.toHaveProperty("currencies");
    vi.stubEnv("RAISE_MORE_CURRENCIES_ENABLED", "true");
    expect(((await agentRaiseDocs(ACME, doc.id, deps())).body as { doc: { currencies: string[] } }).doc.currencies).toEqual(["GBP", "USD", "EUR", "CAD", "AUD", "NZD", "INR", "SGD"]);
    vi.stubEnv("RAISE_MORE_CURRENCIES_ENABLED", "false");
    // Off, a deck already holding CAD still says so, since it can take CAD.
    const cad = await make(ACME, "Acme in CAD", (s) => s.map((x, i) => (i === 9 ? { ...x, blocks: [typedBlock({ id: "mb_cccccccc", name: "Raising", value: 250000, unit: "money", currency: "CAD" }, { typedBy: "usr_admin" }, NOW)] } : x)));
    expect(((await agentRaiseDocs(ACME, cad.id, deps())).body as { doc: { currencies: string[] } }).doc.currencies).toEqual(["GBP", "USD", "EUR", "CAD"]);
    expect(Object.keys(body.meanings).sort()).toEqual(["talkSeconds", "waitlistSignups"]);
    expect(body.numbers).toEqual({ signups: true, growth: true, launches: null });
    expect(body.note).toMatch(/never write a figure yourself/);
  });

  it("never finds another brand's deck", async () => {
    const theirs = await make(FERNHILL, "Fernhill lender pack");
    expect(await agentRaiseDocs(ACME, theirs.id, deps())).toEqual({ status: 404, body: { error: "doc_not_found" } });
    expect(await agentRaiseDocs(ACME, "not-an-id", deps())).toEqual({ status: 404, body: { error: "doc_not_found" } });
    expect(await agentRaiseDocs(ACME, null, deps())).toMatchObject({ body: { docs: [] } });
  });

  it("gives each number its noun, the tool it came from, and what a typed one is and its month, with the meaning of each", async () => {
    const visits = block({ id: "mb_visits01", meaning: "ga4Sessions", name: "Visits to your website", value: 2140, display: "2,140", days: 28, weeks: undefined, noun: "visits", connectionId: "dcn_ga", periodWords: "28 days to 24 Nov", source: { kind: "connected", connector: "Google Analytics" } });
    const mrr = typedBlock({ id: "mb_mrrmrr01", name: "MRR", value: 6200, unit: "money", currency: "GBP", about: "mrr", period: "2026-10", from: "Stripe" }, { typedBy: "usr_admin" }, NOW);
    const doc = await make(ACME, "Acme seed", (s) => s.map((x, i) => (i === 3 ? { ...x, blocks: [block({ noun: "sign-ups" }), visits, mrr] } : x)));
    const body = (await agentRaiseDocs(ACME, doc.id, deps())).body as { doc: { slides: Array<{ blocks: Array<Record<string, unknown>> }> }; meanings: Record<string, unknown> };
    const [signups, tool, typed] = body.doc.slides[3]!.blocks;
    expect(signups).toMatchObject({ meaning: "waitlistSignups", noun: "sign-ups" });
    expect(tool).toMatchObject({ meaning: "ga4Sessions", noun: "visits", source: "connected", connector: "Google Analytics", label: "Seen by YouGrow, from Google Analytics, 26 Nov" });
    expect(typed).toMatchObject({ meaning: "typed", about: "mrr", period: "2026-10", periodWords: "Oct 2026", from: "Stripe", display: "£6,200" });
    expect(typed!.noun).toBeUndefined();
    // Every block's meaning, and what a typed one says it is.
    expect(Object.keys(body.meanings).sort()).toEqual(["ga4Sessions", "mrr", "talkSeconds", "waitlistSignups"]);
  });
});

describe("with real numbers (RAISE_NUMBERS_ENABLED)", () => {
  beforeEach(() => vi.stubEnv("RAISE_NUMBERS_ENABLED", "true"));
  const on = () => ({ ...deps(), loadTenant: async () => null });

  it("gives Vizzy the numbers a slide can ask for, never their figures, and what the deck's readers look for", async () => {
    const doc = await make(ACME, "Acme pre-seed", (s) => s.map((x, i) => (i === 3 ? { ...x, needs: [{ id: "nd_mrrmrr01", text: "monthly recurring revenue", evidence: "recurring_revenue", wanted: "Paddle" }] } : x)));
    const body = (await agentRaiseDocs(ACME, doc.id, on())).body as { doc: { slides: Array<{ needs: unknown[] }> }; numbers: Array<Record<string, unknown>>; evidence: Array<Record<string, unknown>>; alsoHeld: string[]; note: string };
    expect(body.numbers[0]).toEqual({ ref: "N1", key: "waitlistSignups", name: "Sign-ups to your launches", noun: "sign-ups", scope: "brand", grains: expect.any(Array), windows: expect.any(Object), band: "hundreds" });
    for (const n of body.numbers) expect(Object.keys(n)).not.toContain("value");
    const demand = body.evidence.find((e) => e.key === "demand")!;
    expect(demand).toMatchObject({ section: "traction", state: "held", says: expect.stringMatching(/^Sign-ups to your launches: 120, /) });
    expect(body.evidence.find((e) => e.key === "burn_runway")).toMatchObject({ state: "type_only", typeAs: "netBurn" });
    expect(body.doc.slides[3]!.needs).toEqual([{ text: "monthly recurring revenue", evidence: "recurring_revenue", wanted: "Paddle" }]);
    expect(body.note).toContain(EVIDENCE_NOTE);
  });

  it("answers what investors or lenders look for before a deck exists, and says when that isn't on", async () => {
    const seed = await agentRaiseEvidence(ACME, "investor_seed", on());
    expect(seed.status).toBe(200);
    const body = seed.body as { kindLabel: string; ready: Array<{ key: string }>; toAdd: Array<{ key: string; priority: string }>; note: string };
    expect(body.kindLabel).toBe("Investor deck, seed");
    expect(body.ready.map((r) => r.key)).toContain("demand");
    expect(body.toAdd.map((r) => r.key)).toContain("burn_runway");
    expect(body.note).toBe(EVIDENCE_NOTE);
    const lender = (await agentRaiseEvidence(ACME, "lender_loan", on())).body as { ready: Array<{ key: string }>; words: Array<{ label: string }> };
    expect(lender.ready.map((r) => r.key)).not.toContain("demand");
    expect(lender.words.map((w) => w.label)).toEqual(["When you started trading", "Your own money going in"]);
    expect(await agentRaiseEvidence(ACME, "lender", on())).toMatchObject({ status: 400, body: { error: "invalid_input" } });
    vi.stubEnv("RAISE_NUMBERS_ENABLED", "false");
    expect(await agentRaiseEvidence(ACME, "investor_seed", on())).toEqual({ status: 200, body: { evidence: null, note: expect.stringContaining("isn't on here") } });
    const plain = (await agentRaiseDocs(ACME, (await make()).id, on())).body as Record<string, unknown>;
    expect(plain.numbers).toEqual({ signups: true, growth: true, launches: null });
    expect(plain.evidence).toBeUndefined();
  });

  it("tells Vizzy the months a lender's sales slide wants, and what to ask for, only with month rows on", async () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    await seedStripe(FERNHILL, db);
    const r = await createRaiseDoc(FERNHILL, { audience: "lender", stage: "pre_seed", title: "Fernhill loan", slides: preSeedSlides().slice(0, 5), sources: [], outline: "lender_loan", by: "vizzy", note: "First draft by Vizzy." }, { db, now: () => NOW });
    if (!r.ok) throw new Error(r.error);
    const stripe = { ...on(), metrics: { ...metrics, catalog: stripeCatalog, live: stripeLive({ now: NOW }) } };
    const rows = async () => ((await agentRaiseDocs(FERNHILL, r.value.id, stripe)).body as { evidence: Array<Record<string, unknown>> }).evidence;
    vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
    const on12 = await rows();
    expect(on12.find((e) => e.key === "monthly_revenue")).toMatchObject({ section: "sales", state: "held", wants: { meaning: "monthlyRevenue", months: 12 } });
    // Only the item that wants whole months says so.
    expect(on12.filter((e) => e.wants).map((e) => e.key)).toEqual(["monthly_revenue"]);
    // Off, Stripe's days reach 3 months: nothing says to ask for 12.
    vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "false");
    const off = await rows();
    expect(off.find((e) => e.key === "monthly_revenue")).toMatchObject({ state: "type_only" });
    expect(off.some((e) => "wants" in e)).toBe(false);
  });

  it("gives a member who to ask, never a link to connect", async () => {
    const body = (await agentRaiseEvidence(ACME_MEMBER, "investor_seed", on())).body as { toAdd: Array<Record<string, unknown>> };
    const burn = body.toAdd.find((r) => r.key === "burn_runway")!;
    expect(burn.member).toBe("Ask an admin to add it.");
    expect(body.toAdd.every((r) => r.link === undefined && r.tools === undefined)).toBe(true);
  });
});

describe("a number's windows for Vizzy, with a tool's month rows (CONNECTOR_MONTHS_ENABLED)", () => {
  const line = (key: "mrr" | "payingCustomers" | "monthlyRevenue", monthRows: boolean) => ({ ref: "N1", key, section: "traction" as const, item: "recurring_revenue" as const, connectionId: "dcn_stripe", band: "thousands" as const, ...(monthRows ? { monthRows: true as const } : {}) });

  it("gives a level its months only as a chart, never as one figure's window", () => {
    const mrr = numberOut(line("mrr", true));
    expect(mrr).toMatchObject({ key: "mrr", grains: ["total", "month"], chartMonths: [3, 6, 12] });
    expect(mrr).not.toHaveProperty("windows");
    expect(numberOut(line("payingCustomers", true))).toMatchObject({ grains: ["total", "month"], chartMonths: [3, 6, 12] });
    // A flow's months are one total or a chart alike.
    const revenue = numberOut(line("monthlyRevenue", true));
    expect(revenue).toMatchObject({ grains: ["total", "month"], windows: { months: [3, 6, 12] } });
    expect(revenue).not.toHaveProperty("chartMonths");
    // Without month rows, as before.
    const off = numberOut(line("mrr", false));
    expect(off).toMatchObject({ grains: ["total"] });
    expect(off).not.toHaveProperty("windows");
    expect(off).not.toHaveProperty("chartMonths");
  });
});

describe("a deck's pitch scripts for Vizzy (RAISE_SCRIPTS_ENABLED)", () => {
  const script = (fromVersion: number) => ({
    minutes: 1 as const,
    fromVersion,
    parts: [
      { key: "hook" as const, text: "Small teams lose a day a week to busywork.", slideIds: [] },
      { key: "proof" as const, text: "{{mb_aaaaaaaa}} sign-ups so far.", slideIds: [] },
    ],
    blocks: [block()],
    words: 140,
    at: NOW.toISOString(),
    by: "vizzy",
  });

  it("reads each script with its words filled in, and whether the deck moved on since; none while off", async () => {
    const doc = await make();
    const kept = await saveScript(ACME, doc.id, script(1), { db, now: () => NOW });
    expect(kept.ok).toBe(true);
    const off = (await agentRaiseDocs(ACME, doc.id, deps())).body as { doc: Record<string, unknown> };
    expect(off.doc).not.toHaveProperty("scripts");
    vi.stubEnv("RAISE_SCRIPTS_ENABLED", "true");
    const on = (await agentRaiseDocs(ACME, doc.id, deps())).body as { doc: { scripts: Array<Record<string, unknown>> } };
    expect(on.doc.scripts).toEqual([
      { minutes: 1, fromVersion: 1, stale: false, words: 140, seconds: 56, text: "Small teams lose a day a week to busywork.\n\n4,310 sign-ups so far.", checks: [], by: "Vizzy", at: NOW.toISOString() },
    ]);
    const next = await saveRaiseVersion(ACME, doc.id, { baseVersion: 1, slides: doc.current.slides, title: "Acme pre-seed, again", note: "Retitled.", by: "usr_admin" }, { db, now: () => NOW });
    expect(next.ok).toBe(true);
    const moved = (await agentRaiseDocs(ACME, doc.id, deps())).body as { doc: { scripts: Array<{ stale: boolean }> } };
    expect(moved.doc.scripts[0]!.stale).toBe(true);
  });
});
