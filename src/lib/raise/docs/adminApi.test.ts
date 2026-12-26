import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";

const session = vi.hoisted(() => ({ getAdminContext: vi.fn() }));
vi.mock("@/lib/auth/session", () => session);

const { byLabel, deckView, newDeckEvidence, raiseAdmin, raiseReader, readFromRequest, refreshFromRequest, saveFromRequest, slidesFromInput } = await import("./adminApi");
const { WHERE_WORDS } = await import("./words");
const { pendingServerBlock, saveBody } = await import("./edit");
const { besideStripe, chartmogulCatalog, chartmogulLive, disconnected, madeUpChartMogul, seedChartMogul } = await import("@/lib/connectors/testing/chartmogul");
const { STRIPE_CONNECTION, seedStripe, stripeCatalog, stripeLive } = await import("@/lib/connectors/testing/stripeMonths");
const { fillBlock, metricReader, typedBlock } = await import("./metrics");
const { chartSource } = await import("@/components/admin/raise-deck/DeckChart");
const { createRaiseDoc, readRaiseDoc, saveRaiseVersion } = await import("./store");
const { ACME, ACME_MEMBER, FERNHILL, NOW, block, preSeedSlides, weeksOf } = await import("./testing/fixtures");
type RaiseDoc = import("./types").RaiseDoc;

const req = (headers: Record<string, string> = {}) => new Request("http://localhost/api/admin/raise/docs", { headers });
const theme = { loadTenant: async () => null, logos: async () => [], fonts: async () => [] };
const metrics = { now: () => NOW, weekly: async () => weeksOf(Array(12).fill(2)), launches: async () => null };

let db: FakeFirestore;
beforeEach(() => {
  vi.clearAllMocks();
  db = new FakeFirestore();
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  session.getAdminContext.mockResolvedValue(ACME);
});
afterEach(() => vi.unstubAllEnvs());

async function deck(): Promise<RaiseDoc> {
  const slides = preSeedSlides();
  slides[3] = { ...slides[3]!, section: "traction", headline: "{{mb_aaaaaaaa}} joined in twelve weeks", blocks: [block({ value: 8, display: "8" })], needs: [{ id: "nd_aaaaaaaa", text: "a number that shows demand" }] };
  slides[3]!.ai = { headline: slides[3]!.headline, points: [], notes: "", at: NOW.toISOString(), prompt: "raise.deck_draft@1" };
  const r = await createRaiseDoc(ACME, { audience: "investor", stage: "pre_seed", title: "Acme pre-seed", slides, sources: [{ id: "P1", text: "Acme counts stock.", label: "brand_map" }], outline: "investor_pre_seed", by: "vizzy", note: "First draft by Vizzy." }, { db, now: () => NOW });
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

describe("the Raise kit's gates", () => {
  it("check the origin, then the switch, then sign-in, then the role", async () => {
    expect((await raiseReader(req({ "sec-fetch-site": "cross-site" }))).ok).toBe(false);
    expect(session.getAdminContext).not.toHaveBeenCalled();
    vi.stubEnv("RAISE_KIT_ENABLED", "false");
    const off = await raiseAdmin(req());
    expect(off.ok ? 0 : off.response.status).toBe(503);
    expect(off.ok ? null : await off.response.json()).toEqual({ error: "raise_kit_disabled" });
    expect(session.getAdminContext).not.toHaveBeenCalled();
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    session.getAdminContext.mockResolvedValue(null);
    const out = await raiseReader(req());
    expect(out.ok ? 0 : out.response.status).toBe(401);
    session.getAdminContext.mockResolvedValue(ACME_MEMBER);
    expect((await raiseReader(req())).ok).toBe(true);
    const member = await raiseAdmin(req());
    expect(member.ok ? 0 : member.response.status).toBe(403);
    expect(member.ok ? "" : member.response.headers.get("cache-control")).toBe("no-store");
  });
});

describe("the deck view", () => {
  it("carries checks, talk time, Needs, every version with who made it, and the meanings of its numbers", async () => {
    const doc = await deck();
    const edited = doc.current.slides.map((s, i) => (i === 1 ? { ...s, notes: "Stock day takes a whole Sunday for most shop owners we met." } : s));
    const saved = await saveRaiseVersion(ACME, doc.id, { baseVersion: 1, slides: edited, by: "usr_admin" }, { db });
    if (!saved.ok) throw new Error(saved.error);
    const view = await deckView(ACME, saved.value.doc, { db, theme, metrics, granted: async () => true });
    expect(view).toMatchObject({ id: doc.id, kindLabel: "Investor deck, pre-seed", version: 2, needs: 1, canEdit: true, canDraft: false });
    expect(view.versions).toEqual([
      { n: 2, note: "Changed slide 2 notes.", by: "You", at: expect.any(String), kept: true },
      { n: 1, note: "First draft by Vizzy.", by: "Vizzy", at: NOW.toISOString(), kept: true },
    ]);
    expect(view.talk.perSlide[1]).toEqual({ slideId: edited[1]!.id, words: 12, talkSeconds: 5 });
    expect(Object.keys(view.meanings).sort()).toEqual(["talkSeconds", "waitlistSignups"]);
    expect(view.numberOptions.waitlist.hasData).toBe(true);
    expect(view.theme.accent).toBe("#2F5BEA");
    vi.stubEnv("VIZZY_RAISE_ENABLED", "true");
    expect((await deckView(ACME, saved.value.doc, { db, theme, metrics, granted: async () => true })).canDraft).toBe(true);
    expect((await deckView(ACME, saved.value.doc, { db, theme, metrics, granted: async () => false })).canDraft).toBe(false);
    expect((await deckView(ACME_MEMBER, saved.value.doc, { db, theme, metrics, granted: async () => true })).canDraft).toBe(false);
    expect(byLabel("usr_admin", ACME_MEMBER)).toBe("A teammate");
  });
});

describe("a person's slides", () => {
  it("keep a stored server number frozen, fill a new one, and restamp a typed one only when it changed", async () => {
    const doc = await deck();
    const reader = metricReader(ACME, { ...metrics, weekly: async () => weeksOf(Array(12).fill(5)) });
    const input = doc.current.slides.map((s) => ({ ...s, blocks: s.blocks.map((b) => ({ id: b.id, meaning: b.meaning as "waitlistSignups", grain: "total" as const, weeks: 12 as const })) }));
    input[5] = {
      ...input[5]!,
      headline: "{{mb_newnew01}} and {{mb_gonegone}} in the market",
      blocks: [
        { meaning: "signupGrowth", grain: "total" } as never,
        { id: "mb_newnew01", meaning: "typed", name: "Shops in the UK", value: 200000, unit: "count", from: "a trade body" } as never,
      ],
      sources: ["P1", "P7"],
    };
    const slides = await slidesFromInput({ ...ACME, userId: "usr_admin" }, doc, input as never, reader);
    expect(slides[3]!.blocks[0]).toEqual(doc.current.slides[3]!.blocks[0]);
    expect(slides[3]!.ai).toBeUndefined();
    const [growth, typed] = slides[5]!.blocks;
    expect(growth).toMatchObject({ meaning: "signupGrowth", value: 0, asOf: NOW.toISOString() });
    expect(typed).toMatchObject({ id: "mb_newnew01", display: "200,000", source: { kind: "typed", from: "a trade body", typedBy: "usr_admin" } });
    // A token for a block the slide no longer has goes.
    expect(slides[5]!.headline).toBe("{{mb_newnew01}} and in the market");
    expect(slides[5]!.sources).toEqual(["P1"]);

    const stored = { ...doc, current: { ...doc.current, slides } };
    const again = await slidesFromInput({ ...ACME_MEMBER, userId: "usr_other" }, stored, input as never, metricReader(ACME, { ...metrics, now: () => new Date("2026-12-01T00:00:00Z") }));
    expect(again[5]!.blocks[1]).toEqual(typed);
    const changed = structuredClone(input) as typeof input;
    (changed[5]!.blocks[1] as unknown as { value: number }).value = 210000;
    const restamped = await slidesFromInput({ ...ACME, userId: "usr_other" }, stored, changed as never, reader);
    expect(restamped[5]!.blocks[1]).toMatchObject({ value: 210000, source: { typedBy: "usr_other" } });
  });
});

describe("a chart by month from Stripe's month rows (CONNECTOR_MONTHS_ENABLED)", () => {
  beforeEach(() => {
    vi.stubEnv("RAISE_NUMBERS_ENABLED", "true");
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "true");
  });

  it("saves recurring revenue and paying customers inserted by month as a series, the figure the last month's", async () => {
    await seedStripe(ACME, db);
    const doc = await deck();
    const reader = metricReader(ACME, { db, now: () => NOW, catalog: stripeCatalog, live: stripeLive({ now: NOW }) });
    const slides = doc.current.slides.map((s, i) =>
      i === 3 ? { ...s, layout: "chart" as const, headline: "Recurring revenue", blocks: [pendingServerBlock({ meaning: "mrr", grain: "month", months: 12 }, true), pendingServerBlock({ meaning: "payingCustomers", grain: "month", months: 6 }, true)] } : s,
    );
    const saved = await slidesFromInput(ACME, doc, saveBody(doc.version, doc.title, slides).slides as never, reader);
    const [mrr, customers] = saved[3]!.blocks;
    // The figure is where it stood in the last month, named for that month; the chart spans the 12.
    expect(mrr).toMatchObject({ meaning: "mrr", grain: "month", months: 12, value: 610, currency: "GBP", connectionId: STRIPE_CONNECTION, periodWords: "Oct 2026", source: { kind: "connected", connector: "Stripe" } });
    expect(chartSource(mrr!)).toBe("Monthly recurring revenue, 12 months to Oct 2026. Seen by YouGrow.");
    expect(mrr!.series!.map((p) => p.value)).toEqual(Array.from({ length: 12 }, (_, i) => 500 + i * 10));
    expect(customers).toMatchObject({ meaning: "payingCustomers", grain: "month", months: 6, value: 15, periodWords: "Oct 2026" });
    expect(chartSource(customers!)).toBe("Paying customers, 6 months to Oct 2026. Seen by YouGrow.");
    expect(customers!.series!.map((p) => p.label)).toEqual(["May", "Jun", "Jul", "Aug", "Sep", "Oct"]);
  });

  it("keeps a stored 12 months figure as it was on save when month reads are turned off", async () => {
    await seedStripe(FERNHILL, db);
    const reader = metricReader(FERNHILL, { db, now: () => NOW, catalog: stripeCatalog, live: stripeLive({ now: NOW }) });
    // Filled while on, and stored with the Need still there, as a deck saved before the Need rule.
    const year = (await fillBlock(reader, { meaning: "monthlyRevenue", grain: "month", months: 12 })).block;
    expect(year).toMatchObject({ months: 12, value: 12 * 1000 + 100 * 66 });
    const want = { id: "nd_sales001", text: "sales for each of the last 12 months", evidence: "monthly_revenue" };
    const slides = preSeedSlides().slice(0, 5);
    slides[1] = { ...slides[1]!, section: "sales", layout: "chart", headline: "Sales", blocks: [year], needs: [want] };
    const r = await createRaiseDoc(FERNHILL, { audience: "lender", stage: "pre_seed", title: "Fernhill loan", slides, sources: [], outline: "lender_loan", by: "vizzy", note: "First draft by Vizzy." }, { db, now: () => NOW });
    if (!r.ok) throw new Error(r.error);
    vi.stubEnv("CONNECTOR_MONTHS_ENABLED", "false");
    const saved = (await slidesFromInput(FERNHILL, r.value, saveBody(r.value.version, r.value.title, r.value.current.slides).slides as never, reader))[1]!;
    // The stored figure stays frozen, and a save settles no Need, as before.
    expect(saved.blocks[0]).toMatchObject({ id: year.id, months: 12, value: 12 * 1000 + 100 * 66 });
    expect(saved.needs.map((n) => n.evidence)).toEqual(["monthly_revenue"]);
  });
});

describe("a subscriptions tool's numbers inserted by hand (ChartMogul)", () => {
  beforeEach(() => {
    for (const k of ["RAISE_NUMBERS_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_MONTHS_ENABLED"]) vi.stubEnv(k, "true");
  });
  const inserting = async (doc: RaiseDoc, over: Parameters<typeof madeUpChartMogul>[0] = {}) => {
    const slides = doc.current.slides.map((s, i) => (i === 5 ? { ...s, blocks: (["arr", "customerChurn", "netRevenueRetention"] as const).map((meaning) => pendingServerBlock({ meaning, grain: "total" }, true)) } : s));
    const body = saveBody(doc.version, doc.title, slides);
    const res = await saveFromRequest(ACME, doc.id, body, { db, theme, granted: async () => true, metrics: { ...metrics, catalog: chartmogulCatalog, live: chartmogulLive(madeUpChartMogul(over), NOW) } });
    return { status: res.status, body: (await res.json()) as { saved?: boolean; warnings?: string[]; doc?: { slides: Array<{ blocks: Array<{ meaning: string; display: string }> }> } } };
  };

  it("fill on the save, and say nothing more when each has a figure", async () => {
    await seedChartMogul(ACME, db);
    const r = await inserting(await deck());
    expect(r.status).toBe(200);
    expect(r.body.doc!.slides[5]!.blocks.map((b) => [b.meaning, b.display])).toEqual([["arr", "£89,300"], ["customerChurn", "3.1%"], ["netRevenueRetention", "108%"]]);
    expect(r.body).not.toHaveProperty("warnings");
  });

  it("say why one has nothing to show, once", async () => {
    await seedChartMogul(ACME, db);
    const r = await inserting(await deck(), { first: "2026-06-01", customers: (i) => 5 + i, currency: "JPY" });
    expect(r.body.saved).toBe(true);
    expect(r.body.warnings).toEqual([
      "ChartMogul gives annual recurring revenue in JPY. Decks show pounds, dollars and euros for now, so type it in one of those.",
      "Monthly customer churn needs at least 10 customers at the start of the month, and Oct 2026 started with 8, so it's left out.",
      "ChartMogul gave no net revenue retention for Oct 2026, or fewer than 10 customers were paying a year before, so it's left out.",
    ]);
  });

  describe("beside Stripe", () => {
    type Blocks = Array<{ id: string; meaning: string; display: string; source: { connector?: string } }>;
    type Answer = { saved?: boolean; warnings?: string[]; changed?: unknown[]; doc?: { version: number; slides: Array<{ blocks: Blocks }>; checks: Array<{ code: string }> } };
    const deps = (over: Parameters<typeof besideStripe>[1] = {}) => ({ db, theme, granted: async () => true, limited: async () => false, metrics: { ...metrics, ...besideStripe(NOW, over) } });
    /** A deck whose slide 6 holds `blocks`, saved as the page saves it. */
    const saving = async (doc: RaiseDoc, blocks: unknown[]) => {
      const slides = doc.current.slides.map((s, i) => (i === 5 ? { ...s, blocks: blocks as never } : s));
      const res = await saveFromRequest(ACME, doc.id, saveBody(doc.version, doc.title, slides), deps());
      expect(res.status).toBe(200);
      return { answer: (await res.json()) as Answer, doc: (await readRaiseDoc(ACME, doc.id, { db }))! };
    };
    const shown = (doc: RaiseDoc) => doc.current.slides[5]!.blocks.map((b) => [b.meaning, b.source.kind === "connected" ? b.source.connector : null]);
    const mrr = (over: object = {}) => pendingServerBlock({ meaning: "mrr", grain: "total", ...over }, true);

    /** Made while Stripe was the only tool, so its recurring revenue is Stripe's. ChartMogul came after. */
    const stripesDeck = async () => {
      await seedStripe(ACME, db);
      const { doc } = await saving(await deck(), [mrr()]);
      expect(shown(doc)).toEqual([["mrr", "Stripe"]]);
      await seedChartMogul(ACME, db);
      return doc;
    };

    it("takes another figure of a number the deck shows from the same tool, and one inserted again from today's", async () => {
      const doc = await stripesDeck();
      const stored = doc.current.slides[5]!.blocks[0]!;
      const more = await saving(doc, [stored, mrr({ grain: "month", months: 6 })]);
      expect(shown(more.doc)).toEqual([["mrr", "Stripe"], ["mrr", "Stripe"]]);
      expect(more.answer.doc!.checks.map((c) => c.code)).not.toContain("two_tools");
      // ChartMogul alone gives churn: two tools' subscription numbers, and the deck's checks say so.
      const churn = await saving(more.doc, [stored, pendingServerBlock({ meaning: "customerChurn", grain: "total" }, true)]);
      expect(shown(churn.doc)).toEqual([["mrr", "Stripe"], ["customerChurn", "ChartMogul"]]);
      expect(churn.answer.doc!.checks.map((c) => c.code)).toContain("two_tools");
      // Both of Stripe's taken out and recurring revenue inserted again: the tool YouGrow reads now.
      const again = await saving(churn.doc, [churn.doc.current.slides[5]!.blocks[1]!, mrr()]);
      expect(shown(again.doc)).toEqual([["customerChurn", "ChartMogul"], ["mrr", "ChartMogul"]]);
      expect(again.answer.doc!.checks.map((c) => c.code)).not.toContain("two_tools");
    });

    it("says on a save which tool couldn't be read for a number just inserted, and on a refresh while it still can't be", async () => {
      await seedStripe(ACME, db);
      const made = await deck();
      const slides = made.current.slides.map((s, i) => (i === 5 ? { ...s, blocks: [mrr()] as never } : s));
      const line = "Stripe couldn't be read just now, so there's no figure yet for monthly recurring revenue.";
      const saved = (await (await saveFromRequest(ACME, made.id, saveBody(made.version, made.title, slides), deps({ down: true }))).json()) as Answer;
      expect(saved.warnings).toEqual([line]);
      expect(saved.doc!.slides[5]!.blocks[0]).toMatchObject({ meaning: "mrr", value: null, display: "" });
      const refresh = async (version: number, over: Parameters<typeof deps>[0] = {}) => (await (await refreshFromRequest(ACME, made.id, { baseVersion: version }, deps(over))).json()) as Answer;
      const { version } = saved.doc!;
      const still = await refresh(version, { down: true });
      expect(still.warnings).toEqual([line]);
      const filled = await refresh(still.doc!.version);
      expect(filled.warnings).toEqual([]);
      expect(filled.doc!.slides[5]!.blocks[0]).toMatchObject({ meaning: "mrr", display: "£6,200", source: { connector: "Stripe" } });
    });

    it("answers a refresh with what changed and what to say about it, and with no change when a tool only fails", async () => {
      const doc = await stripesDeck();
      const refresh = async (version: number, over: Parameters<typeof deps>[0] = {}) => (await (await refreshFromRequest(ACME, doc.id, { baseVersion: version }, deps(over))).json()) as Answer;
      // The deck's own sign-ups first, so only the tool's number is left to move.
      const { version } = (await refresh(doc.version)).doc!;
      const failing = await refresh(version, { down: true });
      expect(failing).toMatchObject({ changed: [], warnings: ["Stripe couldn't be read, so slide 6 keeps its 26 Nov figure."], doc: { version } });
      expect(await refresh(version)).toMatchObject({ changed: [], warnings: [], doc: { version } });
      await disconnected(ACME, db, STRIPE_CONNECTION);
      const moved = await refresh(version);
      expect(moved.doc!.version).toBe(version + 1);
      expect(moved.doc!.slides[5]!.blocks[0]).toMatchObject({ meaning: "mrr", display: "£7,400", source: { connector: "ChartMogul" } });
      expect(moved.warnings).toEqual(["Slide 6's monthly recurring revenue now comes from ChartMogul, as Stripe is no longer connected and shared with your team and Vizzy."]);
      expect((await readRaiseDoc(ACME, doc.id, { db }))!.changes[0]!.note).toContain("slide 6 monthly recurring revenue £6,200 from Stripe to £7,400 from ChartMogul");
    });
  });
});

describe("saving a deck's Needs", () => {
  it("keeps a Need's evidence and the tool the person named through a save round trip, and never takes them from the client", async () => {
    const doc = await deck();
    // As the server sets them (evidence at draft, the tool from the pick card): stored on the Need.
    const slides = doc.current.slides.map((s, i) => (i === 3 ? { ...s, needs: [{ id: "nd_aaaaaaaa", text: "monthly recurring revenue", evidence: "recurring_revenue", wanted: "Paddle" }] } : s));
    const stored = await saveRaiseVersion(ACME, doc.id, { baseVersion: 1, slides, by: "vizzy" }, { db });
    if (!stored.ok) throw new Error(stored.error);
    expect(stored.value.doc.current.slides[3]!.needs[0]).toEqual({ id: "nd_aaaaaaaa", text: "monthly recurring revenue", evidence: "recurring_revenue", wanted: "Paddle" });

    // The studio sends the slides back as they are, with a new Need the client dressed up as evidence.
    const body = saveBody(2, doc.title, stored.value.doc.current.slides) as unknown as { slides: Array<{ needs: unknown[] }> };
    body.slides[3]!.needs = [
      { id: "nd_aaaaaaaa", text: "monthly recurring revenue", evidence: "retention", wanted: "Something else" },
      { text: "burn and runway", evidence: "burn_runway", wanted: "Xero" },
    ];
    const res = await saveFromRequest(ACME, doc.id, { ...body, note: "Kept the Needs." }, { db, theme, metrics, granted: async () => true, limited: async () => false });
    expect(res.status).toBe(200);
    const after = (await readRaiseDoc(ACME, doc.id, { db }))!.current.slides[3]!.needs;
    expect(after[0]).toEqual({ id: "nd_aaaaaaaa", text: "monthly recurring revenue", evidence: "recurring_revenue", wanted: "Paddle" });
    expect(after[1]).toEqual({ id: expect.stringMatching(/^nd_[a-z0-9]{8}$/), text: "burn and runway" });
  });

  it("leaves out a new typed number's about, month and none with the switch off, and keeps a stored one's", async () => {
    const doc = await deck();
    const opts = { db, theme, metrics, granted: async () => true, limited: async () => false };
    const body = saveBody(1, doc.title, doc.current.slides) as unknown as { slides: Array<{ blocks: unknown[] }> };
    body.slides[9]!.blocks = [{ meaning: "typed", name: "Loan repayments", value: 0, unit: "money", currency: "GBP", about: "debtRepayments", period: "2026-10", none: true }];
    expect((await saveFromRequest(ACME, doc.id, body, opts)).status).toBe(200);
    const typed = (await readRaiseDoc(ACME, doc.id, { db }))!.current.slides[9]!.blocks[0]!;
    expect(typed).toMatchObject({ meaning: "typed", value: 0, display: "£0", currency: "GBP" });
    for (const k of ["about", "period", "none", "periodWords"] as const) expect(typed[k]).toBeUndefined();

    // A typed number saved while the switch was on keeps what it says through a save with it off.
    const mrr = typedBlock({ name: "MRR", value: 6200, unit: "money", currency: "GBP", about: "mrr", period: "2026-10" }, { typedBy: "usr_admin" }, NOW);
    const now = (await readRaiseDoc(ACME, doc.id, { db }))!;
    const stored = await saveRaiseVersion(ACME, doc.id, { baseVersion: now.version, slides: now.current.slides.map((x, i) => (i === 9 ? { ...x, blocks: [mrr] } : x)), by: "usr_admin" }, { db });
    if (!stored.ok) throw new Error(stored.error);
    const again = await saveFromRequest(ACME, doc.id, { ...saveBody(stored.value.doc.version, doc.title, stored.value.doc.current.slides), note: "Kept." }, opts);
    expect(again.status).toBe(200);
    expect((await readRaiseDoc(ACME, doc.id, { db }))!.current.slides[9]!.blocks[0]).toEqual(mrr);
  });

  it("reads a stored S1 deck, whose Needs have only an id and its words, unchanged", async () => {
    const doc = await deck();
    expect(doc.current.slides[3]!.needs).toEqual([{ id: "nd_aaaaaaaa", text: "a number that shows demand" }]);
    expect(await readRaiseDoc(ACME, doc.id, { db })).toEqual(doc);
  });
});

describe("with real numbers (RAISE_NUMBERS_ENABLED)", () => {
  const months = async () => ["2025-11", "2025-12", ...Array.from({ length: 10 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`)].map((m, i) => ({ start: `${m}-01`, signups: 10 * (i + 1) }));
  const onMetrics = { ...metrics, monthly: months };
  beforeEach(() => vi.stubEnv("RAISE_NUMBERS_ENABLED", "true"));

  it("keeps a typed number's about and month, and a month by month block, through a save round trip", async () => {
    const doc = await deck();
    const reader = metricReader(ACME, { db, ...onMetrics });
    const monthly = (await (await import("./metrics")).fillBlock(reader, { meaning: "waitlistSignups", grain: "month", months: 3 })).block;
    const mrr = typedBlock({ name: "MRR", value: 6200, unit: "money", currency: "GBP", about: "mrr", period: "2026-10", from: "Stripe" }, { typedBy: "usr_admin" }, NOW);
    const slides = doc.current.slides.map((s, i) => (i === 3 ? { ...s, blocks: [monthly, mrr] } : s));
    const stored = await saveRaiseVersion(ACME, doc.id, { baseVersion: 1, slides, by: "usr_admin" }, { db });
    if (!stored.ok) throw new Error(stored.error);
    expect(stored.value.doc.current.slides[3]!.blocks[1]).toMatchObject({ about: "mrr", period: "2026-10", periodWords: "Oct 2026", display: "£6,200" });

    const later = { ...onMetrics, now: () => new Date("2026-12-02T00:00:00.000Z") };
    const res = await saveFromRequest({ ...ACME, userId: "usr_other" }, doc.id, { ...saveBody(2, doc.title, stored.value.doc.current.slides), note: "Kept." }, { db, theme, metrics: later, granted: async () => true, limited: async () => false });
    expect(res.status).toBe(200);
    const after = (await readRaiseDoc(ACME, doc.id, { db }))!.current.slides[3]!.blocks;
    // Both kept as stored: the month block frozen, the typed one with its stamps.
    expect(after).toEqual(stored.value.doc.current.slides[3]!.blocks);
    expect(after[0]).toMatchObject({ grain: "month", months: 3, value: 330 });
  });

  it("asks which currency for an amount on a deck with none, and takes the deck's when it has one", async () => {
    const doc = await deck();
    const body = saveBody(1, doc.title, doc.current.slides) as unknown as { slides: Array<{ blocks: unknown[] }> };
    body.slides[9]!.blocks = [{ meaning: "typed", name: "Net burn", value: 18000, unit: "money", about: "netBurn", period: "2026-10" }];
    const opts = { db, theme, metrics: onMetrics, granted: async () => true, limited: async () => false };
    const res = await saveFromRequest(ACME, doc.id, body, opts);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "currency_needed" });
    // A typed number of something that can't be typed is refused.
    body.slides[9]!.blocks = [{ meaning: "typed", name: "Sign-ups", value: 3, unit: "count", about: "waitlistSignups" }];
    expect((await saveFromRequest(ACME, doc.id, body, opts)).status).toBe(400);
    // One that says what it is takes that number's unit, as Vizzy's does.
    body.slides[9]!.blocks = [{ meaning: "typed", name: "MRR", value: 6200, unit: "count", about: "mrr" }];
    const wrongUnit = await saveFromRequest(ACME, doc.id, body, opts);
    expect(wrongUnit.status).toBe(400);
    expect(await wrongUnit.json()).toEqual({ error: "invalid_input", issues: [{ path: "slides.9.blocks.0.unit", message: "that number takes the unit money" }] });
    // A number that can only be typed can't be asked of the server.
    body.slides[9]!.blocks = [{ meaning: "netBurn", grain: "total" }];
    expect((await saveFromRequest(ACME, doc.id, body, opts)).status).toBe(400);
  });

  it("lists the menu on opening a deck only, and never while the switch is off", async () => {
    const doc = await deck();
    const opened = (await (await readFromRequest(ACME, doc.id, { db, theme, metrics: onMetrics, granted: async () => true, loadTenant: async () => null })).json()) as { doc: { menu: Array<{ ref: string; key: string }> | null } };
    expect(opened.doc.menu!.map((l) => [l.ref, l.key])).toEqual([
      ["N1", "waitlistSignups"],
      ["N2", "signupGrowth"],
    ]);
    expect((await deckView(ACME, doc, { db, theme, metrics: onMetrics, granted: async () => true })).menu).toBeNull();
    vi.stubEnv("RAISE_NUMBERS_ENABLED", "false");
    const off = (await (await readFromRequest(ACME, doc.id, { db, theme, metrics: onMetrics, granted: async () => true })).json()) as { doc: { menu: unknown; evidence: unknown } };
    expect(off.doc.menu).toBeNull();
    expect(off.doc.evidence).toBeNull();
  });

  type Ev = { rows: Array<{ key: string; section: string; state: string; actions: unknown[]; member?: string }> } | null;

  it("opens a deck with what its readers look for, and answers ?evidence=1 with the rows only", async () => {
    const doc = await deck();
    const deps = { db, theme, metrics: onMetrics, granted: async () => true, loadTenant: async () => null };
    const opened = (await (await readFromRequest(ACME, doc.id, deps)).json()) as { doc: { evidence: Ev } };
    const demand = opened.doc.evidence!.rows.find((r) => r.key === "demand")!;
    expect(demand).toMatchObject({ section: "traction", state: "held", actions: [] });
    // Burn and runway can only be typed: an admin gets Type it.
    expect(opened.doc.evidence!.rows.find((r) => r.key === "burn_runway")!.actions).toEqual([{ kind: "type", label: "Type it" }]);

    const only = (await (await readFromRequest(ACME, doc.id, deps, { evidenceOnly: true })).json()) as Record<string, unknown>;
    expect(Object.keys(only)).toEqual(["evidence"]);
    expect((only.evidence as Ev)!.rows).toEqual(opened.doc.evidence!.rows);

    // A member reads who to ask, never the buttons.
    const member = (await (await readFromRequest(ACME_MEMBER, doc.id, deps, { evidenceOnly: true })).json()) as { evidence: Ev };
    expect(member.evidence!.rows.every((r) => r.actions.length === 0)).toBe(true);
    expect(member.evidence!.rows.find((r) => r.key === "burn_runway")!.member).toBe("Ask an admin to add it.");

    vi.stubEnv("RAISE_NUMBERS_ENABLED", "false");
    expect(await (await readFromRequest(ACME, doc.id, deps, { evidenceOnly: true })).json()).toEqual({ evidence: null });
  });

  it("works out New deck's card for all three outlines from one read", async () => {
    const out = (await newDeckEvidence(ACME, { db, metrics: onMetrics, loadTenant: async () => null }))!;
    expect(Object.keys(out.byOutline).sort()).toEqual(["investor_pre_seed", "investor_seed", "lender_loan"]);
    expect(out.noProfile).toBe(true);
    expect(out.byOutline.lender_loan!.words.map((w) => w.label)).toEqual(["When you started trading", "Your own money going in"]);
    expect(out.byOutline.lender_loan!.rows.some((r) => r.key === "demand")).toBe(false);
    vi.stubEnv("RAISE_NUMBERS_ENABLED", "false");
    expect(await newDeckEvidence(ACME, { db, metrics: onMetrics, loadTenant: async () => null })).toBeNull();
  });

  it("keeps the tool a person names on a Need, logs its slug once, refuses a key, and never takes evidence from the client", async () => {
    const doc = await deck();
    const slides = doc.current.slides.map((s, i) => (i === 3 ? { ...s, needs: [{ id: "nd_aaaaaaaa", text: "monthly recurring revenue", evidence: "recurring_revenue" }] } : s));
    const stored = await saveRaiseVersion(ACME, doc.id, { baseVersion: 1, slides, by: "vizzy" }, { db });
    if (!stored.ok) throw new Error(stored.error);
    const lines: Record<string, unknown>[] = [];
    const opts = { db, theme, metrics: onMetrics, granted: async () => true, limited: async () => false, log: (l: Record<string, unknown>) => lines.push(l) };
    const send = async (needs: unknown[]) => {
      const now = (await readRaiseDoc(ACME, doc.id, { db }))!;
      const body = saveBody(now.version, doc.title, now.current.slides) as unknown as { slides: Array<{ needs: unknown[] }> };
      body.slides[3]!.needs = needs;
      return saveFromRequest(ACME, doc.id, { ...body, note: "Named the tool." }, opts);
    };

    expect((await send([{ id: "nd_aaaaaaaa", text: "monthly recurring revenue", evidence: "retention", wanted: "We use Chargebee" }])).status).toBe(200);
    expect((await readRaiseDoc(ACME, doc.id, { db }))!.current.slides[3]!.needs[0]).toEqual({ id: "nd_aaaaaaaa", text: "monthly recurring revenue", evidence: "recurring_revenue", wanted: "We use Chargebee" });
    expect(lines).toEqual([{ severity: "INFO", message: "[raise] a tool someone wants", event: "raise_tool_wanted", evidence: "recurring_revenue", tool: "chargebee" }]);

    // Sent back unchanged, or with no tool field, it is kept and not logged again.
    expect((await send([{ id: "nd_aaaaaaaa", text: "monthly recurring revenue" }])).status).toBe(200);
    expect((await readRaiseDoc(ACME, doc.id, { db }))!.current.slides[3]!.needs[0]!.wanted).toBe("We use Chargebee");
    expect(lines).toHaveLength(1);

    const key = await send([{ id: "nd_aaaaaaaa", text: "monthly recurring revenue", wanted: "sk_live_51Hxyz" }]);
    expect(key.status).toBe(400);
    expect(await key.json()).toEqual({ error: "invalid_input", issues: [{ path: "slides.3.needs.0.wanted", message: WHERE_WORDS.key }] });
    expect(lines).toHaveLength(1);

    // An empty tool clears it.
    expect((await send([{ id: "nd_aaaaaaaa", text: "monthly recurring revenue", wanted: "" }])).status).toBe(200);
    expect((await readRaiseDoc(ACME, doc.id, { db }))!.current.slides[3]!.needs[0]).toEqual({ id: "nd_aaaaaaaa", text: "monthly recurring revenue", evidence: "recurring_revenue" });
  });
});

describe("more currencies (RAISE_MORE_CURRENCIES_ENABLED)", () => {
  const opts = () => ({ db, theme, metrics, granted: async () => true, limited: async () => false });
  const typedAmount = (currency: string) => ({ meaning: "typed", name: "Monthly sales", value: 14200, unit: "money", currency });
  const withAmount = (doc: RaiseDoc, currency: string) => {
    const body = saveBody(doc.version, doc.title, doc.current.slides) as unknown as { slides: Array<{ blocks: unknown[] }> };
    body.slides[9]!.blocks = [typedAmount(currency)];
    return body;
  };

  it("off: offers pounds, dollars and euros, and refuses a typed amount in another", async () => {
    const doc = await deck();
    expect((await deckView(ACME, doc, { db, theme, metrics, granted: async () => true })).currencies).toEqual(["GBP", "USD", "EUR"]);
    const res = await saveFromRequest(ACME, doc.id, withAmount(doc, "CAD"), opts());
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_input", issues: [{ path: "slides.9.blocks.0.currency", message: "amounts here can't be in CAD: use GBP, USD or EUR" }] });
    expect((await readRaiseDoc(ACME, doc.id, { db }))!.version).toBe(1);
    expect((await saveFromRequest(ACME, doc.id, withAmount(doc, "USD"), opts())).status).toBe(200);
  });

  it("on: offers all eight, and saves a typed amount with its own sign", async () => {
    vi.stubEnv("RAISE_MORE_CURRENCIES_ENABLED", "true");
    const doc = await deck();
    expect((await deckView(ACME, doc, { db, theme, metrics, granted: async () => true })).currencies).toEqual(["GBP", "USD", "EUR", "CAD", "AUD", "NZD", "INR", "SGD"]);
    const res = await saveFromRequest(ACME, doc.id, withAmount(doc, "INR"), opts());
    expect(res.status).toBe(200);
    expect((await readRaiseDoc(ACME, doc.id, { db }))!.current.slides[9]!.blocks[0]).toMatchObject({ value: 14200, unit: "money", currency: "INR", display: "₹14,200" });
  });

  it("off again, a deck already in CAD still opens, shows C$, offers CAD and saves", async () => {
    vi.stubEnv("RAISE_MORE_CURRENCIES_ENABLED", "true");
    const doc = await deck();
    expect((await saveFromRequest(ACME, doc.id, withAmount(doc, "CAD"), opts())).status).toBe(200);
    vi.stubEnv("RAISE_MORE_CURRENCIES_ENABLED", "false");
    const read = (await readRaiseDoc(ACME, doc.id, { db }))!;
    expect(read.current.slides[9]!.blocks[0]).toMatchObject({ currency: "CAD", display: "C$14,200" });
    const view = await deckView(ACME, read, { db, theme, metrics, granted: async () => true });
    expect(view.currencies).toEqual(["GBP", "USD", "EUR", "CAD"]);
    // Saved back unchanged, and a changed figure in CAD, are both fine; another new currency isn't.
    expect((await saveFromRequest(ACME, doc.id, { ...saveBody(2, read.title, read.current.slides), note: "Same." }, opts())).status).toBe(200);
    const again = (await readRaiseDoc(ACME, doc.id, { db }))!;
    const changed = withAmount(again, "CAD") as unknown as { slides: Array<{ blocks: Array<{ value: number }> }> };
    changed.slides[9]!.blocks[0]!.value = 15100;
    expect((await saveFromRequest(ACME, doc.id, changed, opts())).status).toBe(200);
    const latest = (await readRaiseDoc(ACME, doc.id, { db }))!;
    expect(latest.current.slides[9]!.blocks[0]).toMatchObject({ display: "C$15,100" });
    expect((await saveFromRequest(ACME, doc.id, withAmount(latest, "AUD"), opts())).status).toBe(400);
  });
});
