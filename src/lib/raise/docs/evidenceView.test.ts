import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { AvailableMeasure } from "@/lib/metrics/measureReader";
import { resolveEvidence, type BusinessKind } from "./evidence";
import { evidenceView, typeAsOf, uniqueRows, whereTitle, type EvidenceView } from "./evidenceView";
import { NOW } from "./testing/fixtures";
import { FERNHILL, acme, notConnected, notShared, row } from "./testing/evidence";
import type { OutlineId } from "./types";
import { EVIDENCE_WORDS, NEW_DECK_WORDS, WHERE_WORDS } from "./words";

afterEach(() => vi.unstubAllEnvs());

function view(measures: AvailableMeasure[], outline: OutlineId = "investor_seed", kind: BusinessKind = "app", canEdit = true): EvidenceView {
  return evidenceView(resolveEvidence({ outline, kind, measures }), measures, { now: NOW, canEdit });
}
const at = (v: EvidenceView, key: string, section?: string) => v.rows.find((r) => r.key === key && (!section || r.section === section))!;

describe("what a deck can show, as a person sees it", () => {
  it("asks to connect the one tool that gives revenue, with Type it beside it", () => {
    const mrr = at(view(acme()), "recurring_revenue");
    expect(mrr.state).toBe("not_connected");
    expect(mrr.says).toBe("Connect Stripe to show monthly recurring revenue.");
    expect(mrr.actions).toEqual([
      { kind: "connect", label: "Connect Stripe", href: "/admin/account/connections/stripe" },
      { kind: "type", label: "Type it" },
    ]);
    expect(mrr.where).toBe("Where do your revenue numbers live?");
    expect(mrr.tiles).toEqual([{ connectorId: "stripe", name: "Stripe", href: "/admin/account/connections/stripe", state: "could", shows: "Monthly recurring revenue, revenue by month and paying customers" }]);
    expect(mrr.typeAs).toEqual({ about: "mrr", unit: "money", series: false });
    expect(mrr.toAdd).toBe(true);
  });

  it("says nothing reads revenue yet when no tool here gives it, and offers Where does it live? and Type it", () => {
    const mrr = at(view(acme(false)), "recurring_revenue");
    expect(mrr.state).toBe("type_only");
    expect(mrr.says).toBe(EVIDENCE_WORDS.nothingReads("revenue"));
    expect(mrr.actions.map((a) => a.kind)).toEqual(["where", "type"]);
    expect(mrr.tiles).toEqual([]);
  });

  it("asks to share a tool that is connected but not shared, and lists it under To add though it only helps", () => {
    const visits = at(view(acme()), "visits");
    expect(visits.priority).toBe("helps");
    expect(visits.says).toBe("Share Google Analytics with your team and Vizzy to show visits to your website.");
    expect(visits.actions).toEqual([{ kind: "share", label: "Share Google Analytics", href: "/admin/account/connections/connected?c=dcn_ga" }]);
    // The pick card puts the connected tool first, then the ones this copy offers.
    expect(visits.tiles.map((t) => [t.name, t.state])).toEqual([
      ["Google Analytics", "not_shared"],
      ["Cloudflare", "could"],
    ]);
    expect(visits.toAdd).toBe(true);
  });

  it("says a held number in words, with where a tool's comes from, and no actions", () => {
    const v = view(acme());
    const search = at(v, "search");
    expect(search.state).toBe("held");
    expect(search.says).toMatch(/^Clicks from Google Search: 2,140, .*from Search Console$/);
    expect(search.actions).toEqual([]);
    expect(at(v, "active_users", "traction").says).toMatch(/^Active people on Acme app: 188, /);
    // A helping item no tool here can give is left off To add: it shows as a Needs only if expected.
    expect(at(v, "paying_customers", "traction").toAdd).toBe(false);
  });

  it("counts each item once, ready and to add", () => {
    const v = view(acme());
    const ready = new Set(v.rows.filter((r) => r.state === "held").map((r) => r.key));
    expect(v.ready).toBe(ready.size);
    const toAdd = new Set(uniqueRows(v).filter((r) => r.toAdd).map((r) => r.key));
    expect([...toAdd].sort()).toEqual(["burn_runway", "recurring_revenue", "retention", "visits"]);
    expect(v.toAdd).toBe(4);
    expect(v.words).toEqual([]);
    expect(uniqueRows(v).filter((r) => r.key === "active_users")).toHaveLength(1);
  });

  it("says how a tool connects when the server knows, and offers a lender no tool that can't reach 12 months", () => {
    const measures = acme();
    const v = evidenceView(resolveEvidence({ outline: "investor_seed", kind: "app", measures }), measures, { now: NOW, canEdit: true, methodOf: (id) => (id === "stripe" ? "API token" : null) });
    expect(at(v, "recurring_revenue").tiles[0]).toMatchObject({ name: "Stripe", method: "API token" });
    expect(at(v, "visits").tiles[1]).not.toHaveProperty("method");
    // Stripe is offered, but revenue by month reaches 3 months and lenders want 12.
    const fernhill = FERNHILL.map((a) => (a.key === "monthlyRevenue" ? { ...a, coverage: { kind: a.key, state: "not_connected" as const, could: [{ connectorId: "stripe", name: "Stripe", href: "/admin/account/connections/stripe", siteOnly: false }] } } : a));
    const sales = at(view(fernhill, "lender_loan", "shop"), "monthly_revenue");
    expect(sales.tiles).toEqual([]);
    expect(sales.says).toBe(EVIDENCE_WORDS.lenderMonths);
  });

  it("lists every number held, in words, by key and launch or product, for Insert a number", () => {
    const v = view(acme());
    expect(v.held.find((h) => h.key === "activeProductUsers")).toEqual({ key: "activeProductUsers", subjectId: "pc_acme", words: expect.stringMatching(/^Active people on Acme app: 188, /) });
    expect(new Set(v.held.map((h) => `${h.key}|${h.subjectId ?? ""}`)).size).toBe(v.held.length);
  });

  it("gives a member who to ask in place of the buttons", () => {
    const v = view(acme(), "investor_seed", "app", false);
    expect(at(v, "recurring_revenue").actions).toEqual([]);
    expect(at(v, "recurring_revenue").member).toBe(EVIDENCE_WORDS.member.add);
    expect(at(v, "visits").member).toBe(EVIDENCE_WORDS.member.share);
    expect(at(v, "search").member).toBeUndefined();
    // A tool that couldn't be read needs checking, not sharing.
    const broken = acme().map((a) => (a.key === "ga4Sessions" && a.coverage?.state === "not_shared" ? { ...a, state: "failed" as const, coverage: { ...a.coverage, state: "failed" as const } } : a));
    expect(at(view(broken, "investor_seed", "app", false), "visits").member).toBe(EVIDENCE_WORDS.member.check);
  });

  it("speaks to lenders about 12 months of sales, typed or pasted, with None for loan repayments and the words to add", () => {
    const v = view(FERNHILL, "lender_loan", "shop");
    const sales = at(v, "monthly_revenue");
    expect(sales.says).toBe(EVIDENCE_WORDS.lenderMonths);
    expect(sales.where).toBe(WHERE_WORDS.sales);
    expect(sales.actions.map((a) => a.label)).toEqual(["Where do they live?", "Type them"]);
    expect(sales.typeAs).toEqual({ about: "monthlyRevenue", unit: "money", series: true });
    expect(at(v, "debts").actions.map((a) => a.kind)).toEqual(["type", "none"]);
    expect(at(v, "visits").says).toBe("Share Cloudflare with your team and Vizzy to show visits to your website.");
    expect(v.words).toEqual(NEW_DECK_WORDS.lenderWords);
    expect(v.toAdd).toBe(uniqueRows(v).filter((r) => r.toAdd).length + 2);
    // A lender never sees investor words.
    expect(JSON.stringify(v)).not.toMatch(/investor/i);
  });

  it("links a slide with nothing yet to what sets it up", () => {
    const v = view(FERNHILL, "investor_seed", "app");
    const active = at(v, "active_users", "traction");
    expect(active.state).toBe("not_set_up");
    expect(active.says).toBe(EVIDENCE_WORDS.setUp.no_product);
    expect(active.actions[0]).toEqual({ kind: "set_up", label: "Connect your product", href: "/admin/products" });
  });

  it("opens Where does it live? only for numbers a tool could give", () => {
    expect(whereTitle("retention", "investor_seed", "app")).toBeNull();
    expect(whereTitle("monthly_revenue", "investor_seed", "shop")).toBe(WHERE_WORDS.sales);
    expect(whereTitle("visits", "investor_seed", "app")).toBe("Where do your visits live?");
    expect(typeAsOf("active_users")).toBeNull();
    expect(typeAsOf("forecast")?.series).toBe(true);
  });

  it("writes every row in house style", () => {
    for (const v of [view(acme()), view(acme(false)), view(FERNHILL, "lender_loan", "shop"), view(FERNHILL, "investor_pre_seed", "any", false)]) {
      for (const r of v.rows) {
        for (const s of [r.says, r.label, r.ask, r.where ?? "", r.member ?? "", ...r.actions.map((a) => a.label)]) {
          expect(dashesIn(s), s).toEqual([]);
          expect(aiTellsIn(s), s).toEqual([]);
        }
      }
    }
  });
});

describe("a subscriptions tool this copy offers (ChartMogul)", () => {
  const CHARTMOGUL = { connectorId: "chartmogul", name: "ChartMogul", href: "/admin/account/connections/chartmogul", siteOnly: false };
  const STRIPE = { connectorId: "stripe", name: "Stripe", href: "/admin/account/connections/stripe", siteOnly: false };
  /** Acme's numbers with ChartMogul offered beside Stripe: what the reader gives for a copy with both on. */
  const withBoth = (): AvailableMeasure[] => [
    ...acme().filter((a) => !["mrr", "payingCustomers", "arr"].includes(a.key)),
    notConnected("mrr", [STRIPE, CHARTMOGUL]),
    notConnected("payingCustomers", [STRIPE, CHARTMOGUL]),
    notConnected("arr", [CHARTMOGUL]),
    notConnected("customerChurn", [CHARTMOGUL]),
    notConnected("netRevenueRetention", [CHARTMOGUL]),
  ];

  it("is asked for by name for who stays, with Type it beside it, and stands beside Stripe for recurring revenue", () => {
    const v = view(withBoth());
    const stays = at(v, "retention");
    expect(stays).toMatchObject({ label: "People who stay", says: "Connect ChartMogul to show how many people stay.", where: null, tiles: [], typeAs: { about: "retainedShare", unit: "share", series: false } });
    expect(stays.actions).toEqual([
      { kind: "connect", label: "Connect ChartMogul", href: "/admin/account/connections/chartmogul" },
      { kind: "type", label: "Type it" },
    ]);
    const mrr = at(v, "recurring_revenue");
    expect(mrr.says).toBe("Connect Stripe or ChartMogul to show monthly recurring revenue.");
    expect(mrr.actions.map((a) => a.kind)).toEqual(["where", "type"]);
    expect(mrr.tiles.map((t) => [t.name, t.shows])).toEqual([
      ["Stripe", "Revenue by month, monthly recurring revenue and paying customers"],
      ["ChartMogul", "Monthly recurring revenue, paying customers, annual recurring revenue, monthly customer churn and net revenue retention"],
    ]);
  });

  it("changes nothing for a shop's retention, nor where no tool gives it", () => {
    const today = { label: "Customers who came back", says: "", actions: [{ kind: "type", label: "Type it" }], tiles: [] };
    expect(at(view(withBoth(), "investor_seed", "shop"), "retention")).toMatchObject(today);
    expect(at(view(acme(), "investor_seed", "shop"), "retention")).toMatchObject(today);
    expect(at(view(acme()), "retention")).toMatchObject({ label: "Still using it after 3 months", says: "", actions: [{ kind: "type", label: "Type it" }] });
  });

  it("asks to share it once connected, says it gives the number when shared, and reads in house style", () => {
    const connected = (state: "not_shared" | "readable") =>
      withBoth().map((a) =>
        a.key !== "customerChurn" && a.key !== "netRevenueRetention"
          ? a
          : state === "not_shared"
            ? notShared(a.key, "ChartMogul", "dcn_chartmogul")
            : row(a.key, "readable", { why: "not_kept", coverage: { kind: a.key, state: "measured", connectionId: "dcn_chartmogul", connectorId: "chartmogul", connector: "ChartMogul", measure: a.key, siteOnly: false, alsoConnected: [] } }),
      );
    expect(at(view(connected("not_shared")), "retention").says).toBe("Share ChartMogul with your team and Vizzy to show how many people stay.");
    expect(at(view(connected("readable")), "retention")).toMatchObject({ state: "held", says: "Monthly customer churn, read from ChartMogul once it's on the deck", actions: [], toAdd: false });
    for (const v of [view(withBoth()), view(connected("not_shared")), view(connected("readable")), view(withBoth(), "investor_seed", "service")]) {
      for (const r of v.rows) for (const s of [r.says, r.label, r.ask, ...r.tiles.map((t) => t.shows)]) {
        expect(dashesIn(s), s).toEqual([]);
        expect(aiTellsIn(s), s).toEqual([]);
      }
    }
  });
});
