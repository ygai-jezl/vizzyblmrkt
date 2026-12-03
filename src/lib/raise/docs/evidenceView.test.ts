import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { AvailableMeasure, AvailableState } from "@/lib/metrics/measureReader";
import { bandOf, type MeasureKey } from "@/lib/metrics/measures";
import type { KindCoverage } from "@/lib/metrics/outcomes";
import { resolveEvidence, type BusinessKind } from "./evidence";
import { evidenceView, typeAsOf, uniqueRows, whereTitle, type EvidenceView } from "./evidenceView";
import { NOW } from "./testing/fixtures";
import type { OutlineId } from "./types";
import { EVIDENCE_WORDS, NEW_DECK_WORDS, WHERE_WORDS } from "./words";

afterEach(() => vi.unstubAllEnvs());

const STRIPE = { connectorId: "stripe", name: "Stripe", href: "/admin/account/connections/stripe", siteOnly: false };
const CLOUDFLARE = { connectorId: "cloudflare", name: "Cloudflare", href: "/admin/account/connections/cloudflare", siteOnly: true };

function row(key: MeasureKey, state: AvailableState, over: { value?: number; base?: number; subject?: { id: string; name: string }; why?: AvailableMeasure["value"]["why"]; coverage?: KindCoverage<MeasureKey> } = {}): AvailableMeasure {
  const value = state === "held" ? (over.value ?? 100) : null;
  return {
    key,
    state,
    value: {
      key,
      value,
      grain: "total",
      band: bandOf(over.base ?? value),
      period: null,
      source: { kind: "own" },
      asOf: NOW.toISOString(),
      ...(over.base !== undefined ? { base: over.base } : {}),
      ...(over.subject ? { subject: over.subject } : {}),
      ...(over.why ? { why: over.why } : {}),
    },
    ...(over.coverage ? { coverage: over.coverage } : {}),
  };
}
const notConnected = (key: MeasureKey, could = [STRIPE]) => row(key, "not_connected", { coverage: { kind: key, state: "not_connected", could } });
const notShared = (key: MeasureKey, connector: string, connectionId: string) =>
  row(key, "not_shared", { coverage: { kind: key, state: "not_shared", connectionId, connectorId: connector.toLowerCase().replace(/\s+/g, "_"), connector, href: `/admin/account/connections/connected?c=${connectionId}` } });
const typedOnly = (keys: MeasureKey[]) => keys.map((k) => row(k, "typed_only", { why: "typed_only" }));
const TYPED_ONLY: MeasureKey[] = ["arr", "retainedShare", "grossMargin", "netBurn", "runwayMonths", "netProfit12m", "debtRepayments", "cashFlowForecast", "salesForecast"];

/** Acme, seed: an app with its product, sign-ups and Search Console; Google Analytics not shared; Stripe offered. */
function acme(stripe = true): AvailableMeasure[] {
  return [
    row("waitlistSignups", "held", { value: 1180 }),
    row("signupGrowth", "held", { value: 24, base: 520 }),
    row("waitlistPeople", "held", { value: 980 }),
    row("siteSignups", "held", { value: 96 }),
    row("activeProductUsers", "held", { value: 188, subject: { id: "pc_acme", name: "Acme app" } }),
    row("activationRate", "held", { value: 41, base: 312, subject: { id: "pc_acme", name: "Acme app" } }),
    row("inviteSignupRate", "held", { value: 38, base: 50 }),
    notShared("ga4Sessions", "Google Analytics", "dcn_ga"),
    notConnected("cfVisits", [CLOUDFLARE]),
    row("searchClicks", "held", { value: 2140, coverage: { kind: "searchClicks", state: "measured", connectionId: "dcn_gsc", connectorId: "gsc", connector: "Search Console", measure: "searchClicks", siteOnly: false, alsoConnected: [] } }),
    ...(["mrr", "monthlyRevenue", "payingCustomers"] as const).map((k) => (stripe ? notConnected(k) : notConnected(k, []))),
    ...typedOnly(TYPED_ONLY),
  ];
}

/** Fernhill Plants, lender pack: a shop with sign-ups on its own site, Cloudflare not shared, no product, no payments tool. */
const FERNHILL: AvailableMeasure[] = [
  row("waitlistPeople", "held", { value: 1240 }),
  row("siteSignups", "held", { value: 1240 }),
  row("activeProductUsers", "not_set_up", { why: "no_product" }),
  notShared("cfVisits", "Cloudflare", "dcn_cf"),
  ...(["mrr", "monthlyRevenue", "payingCustomers"] as const).map((k) => notConnected(k, [])),
  ...typedOnly(TYPED_ONLY),
];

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
    expect(mrr.tiles).toEqual([{ connectorId: "stripe", name: "Stripe", href: "/admin/account/connections/stripe", state: "could" }]);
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

  it("gives a member who to ask in place of the buttons", () => {
    const v = view(acme(), "investor_seed", "app", false);
    expect(at(v, "recurring_revenue").actions).toEqual([]);
    expect(at(v, "recurring_revenue").member).toBe(EVIDENCE_WORDS.member.add);
    expect(at(v, "visits").member).toBe(EVIDENCE_WORDS.member.share);
    expect(at(v, "search").member).toBeUndefined();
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
