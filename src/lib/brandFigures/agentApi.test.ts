import { beforeEach, describe, expect, it } from "vitest";
import { dashesIn } from "@/lib/content/writingRules";
import { MEANINGS, numberKeys } from "@/lib/metrics/meanings";
import type { TenantContext } from "@/lib/tenant";
import { FakeFirestore } from "@/lib/tenant/testing/fakeFirestore";
import { AGENT_WORDS, agentFigures } from "./agentApi";
import { forgetTotals } from "./offers";
import { ACME_APP, FIGURES_NOW, acmeApp, madeUpBrand, monthOf, seedEvents, seedFigure, seedUsers } from "./testing/product";

/** What Vizzy is told the brand can say: the tab's lists, without who approved, and only this brand's. */

const ACME: TenantContext = { tenantId: "ten_acme", region: "us", source: "agent", userId: "usr_member" };
const OTHER: TenantContext = { ...ACME, tenantId: "ten_other" };

let db: FakeFirestore;
type Row = Record<string, unknown>;
type Product = Row & { approved: Row[]; waitingForAnAdmin: { figures: Row[]; more?: string }; notYet: { figures: Row[] } };
const read = async (ctx = ACME) => (await agentFigures(ctx, { db, now: () => FIGURES_NOW })) as { status: number; refs?: string[]; body: { products: Product[]; note: string; meanings?: object } };

beforeEach(() => {
  db = new FakeFirestore();
  forgetTotals();
  db.seed("tenants", "ten_acme", madeUpBrand("Acme"));
  db.seed("tenants", "ten_other", madeUpBrand("Other"));
  db.seed("product_connections", ACME_APP, acmeApp() as unknown as Record<string, unknown>);
  db.seed("connection_diagnostics", ACME_APP, { tenantId: "ten_acme", observedEvents: { booking_made: { count: 90, lastAt: "x" }, "waiting_list.opened": { count: 7, lastAt: "x" }, report_shared: { count: 30, lastAt: "x" } } });
  seedEvents(db, [
    { event: "booking_made", person: 900, clinic: 900, at: "2026-10-05T10:00:00.000Z" },
    { event: "report_shared", person: 900, at: "2026-10-05T10:00:00.000Z" },
    { event: "waiting_list.opened", person: 900, clinic: 900, at: "2026-10-05T10:00:00.000Z" },
    { event: "booking_made", person: 900, clinic: 900, at: "2026-12-05T10:00:00.000Z" },
    { event: "report_shared", person: 900, at: "2026-12-05T10:00:00.000Z" },
    ...monthOf("booking_made", "2026-11", 24),
    ...monthOf("report_shared", "2026-11", 15, { clinics: false }),
    ...monthOf("waiting_list.opened", "2026-11", 7),
  ]);
  seedUsers(db, [{ person: 900, signedUpAt: "2026-06-01T09:00:00.000Z" }]);
});

describe("what Vizzy reads", () => {
  it("says what may be used and how, what waits for an admin, and why the rest can't be offered", async () => {
    seedFigure(db, { articles: [{ ref: "ws_1/plan_1", title: "Online booking", at: "2026-12-20T09:00:00.000Z" }] });
    seedFigure(db, { id: "bfg_old", kind: "often", thing: null, thingKind: null, words: "bookings were made", value: 4310, period: { from: "2025-10-01", to: "2025-10-31" } });
    const r = await read();
    const [p] = r.body.products;
    expect(p).toMatchObject({ product: "Acme app", url: `/admin/products/${ACME_APP}?tab=figures` });
    const [who, often] = [p!.approved.find((f) => f.figurePeople), p!.approved.find((f) => f.figureTimes)];
    expect(who).toEqual({
      figure: "1,437 clinics took a booking in November 2026",
      figurePeople: 1437,
      sayItAs: "1,437 clinics took a booking (Acme's own data, November 2026).",
      counted: "Different clinics with a booking_made event, 1 to 30 November 2026 (UTC). Deleted accounts aren't counted.",
      approvedOn: "2026-12-20",
      mayBeUsed: true,
      usableUntil: "2027-11-30",
      statedIn: [{ title: "Online booking", url: "/admin/workspace/ws_1/create/plan_1" }],
      newerWaiting: null,
    });
    // Too old for a new article, with this month's count waiting for its own yes.
    expect(often).toMatchObject({ mayBeUsed: false, newerWaiting: { figureTimes: 24 } });
    expect(p!.waitingForAnAdmin.figures).toContainEqual({ figure: "15 people did “Report shared” in November 2026", figurePeople: 15, counted: "Different people with a report_shared event, 1 to 30 November 2026 (UTC). Deleted accounts aren't counted." });
    expect(p!.notYet.figures).toContainEqual({ name: "“Waiting list opened”", why: "It happened only 7 times in November 2026. YouGrow offers a figure from 10." });
    expect(r.body.note).toBe(AGENT_WORDS.readOnly);
    expect(r.refs).toEqual(expect.arrayContaining(["fig:bfg_clinics_nov"]));
  });

  it("says which articles still state one the brand withdrew, apart from what may be used", async () => {
    seedFigure(db);
    expect((await read()).body.products[0]).not.toHaveProperty("withdrawnButStillInArticles");
    seedFigure(db, { status: "withdrawn", withdrawnBy: "usr_admin", withdrawnAt: "2026-12-21T09:00:00.000Z", articles: [{ ref: "ws_1/plan_1", title: "Online booking", at: "2026-12-20T09:00:00.000Z" }] });
    const [p] = (await read()).body.products;
    expect(p!.approved).toEqual([]);
    expect(p!.withdrawnButStillInArticles).toEqual({
      figures: [{ figure: "1,437 clinics took a booking in November 2026", withdrawnOn: "2026-12-21", stillStatedIn: [{ title: "Online booking", url: "/admin/workspace/ws_1/create/plan_1" }] }],
    });
  });

  it("explains every number it gives, and names nobody", async () => {
    seedFigure(db);
    seedFigure(db, { id: "bfg_back", kind: "often", thing: null, thingKind: null, words: "bookings were made", status: "withdrawn", withdrawnBy: "usr_admin", withdrawnAt: "2026-12-21T09:00:00.000Z", articles: [{ ref: "ws_1/plan_1", title: "Online booking", at: "2026-12-20T09:00:00.000Z" }] });
    const { body } = await read();
    const { meanings, ...rest } = body;
    expect([...numberKeys(rest)].filter((k) => !(k in MEANINGS))).toEqual([]);
    expect(Object.keys(meanings!)).toEqual([...numberKeys(rest)]);
    expect(JSON.stringify(body)).not.toMatch(/usr_|user-\d|pu_|example\.com|Robin|Made-up|clinic_\d|approvedBy/);
  });

  it("is the token's brand only, and says when no product is connected", async () => {
    seedFigure(db);
    expect(await read(OTHER)).toEqual({ status: 200, body: { products: [], note: AGENT_WORDS.noProduct } });
  });

  it("leaves long lists to the tab", async () => {
    const events = Array.from({ length: 12 }, (_, i) => ({ name: `thing_${i}`, label: `Thing ${i}`, description: "", kind: null }));
    db.seed("product_connections", ACME_APP, acmeApp({ catalog: { ...acmeApp().catalog, events } } as never) as unknown as Record<string, unknown>);
    db.seed("connection_diagnostics", ACME_APP, { tenantId: "ten_acme", observedEvents: Object.fromEntries(events.map((e, i) => [e.name, { count: 50 - i, lastAt: "x" }])) });
    seedEvents(db, events.flatMap((e) => [...["10", "12"].map((m) => ({ event: e.name, person: 900, at: `2026-${m}-05T10:00:00.000Z` })), ...monthOf(e.name, "2026-11", 12, { clinics: false }), ...monthOf(e.name, "2026-11", 12, { clinics: false })]));
    const { body } = await read();
    expect(body.products[0]!.waitingForAnAdmin.figures).toHaveLength(15);
    expect(body.products[0]!.waitingForAnAdmin.more).toBe("9 more on the tab.");
  });

  it("keeps to house style", () => {
    for (const w of [AGENT_WORDS.readOnly, AGENT_WORDS.noProduct, AGENT_WORDS.unread, AGENT_WORDS.more(2), AGENT_WORDS.moreProducts(1), AGENT_WORDS.moreProducts(2)]) expect(dashesIn(w), w).toEqual([]);
  });
});
