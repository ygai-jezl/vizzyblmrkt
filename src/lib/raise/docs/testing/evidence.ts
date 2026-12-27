import type { AvailableMeasure, AvailableState } from "@/lib/metrics/measureReader";
import { bandOf, type MeasureKey } from "@/lib/metrics/measures";
import type { KindCoverage } from "@/lib/metrics/outcomes";
import { resolveEvidence, type BusinessKind } from "../evidence";
import { evidenceView, type EvidenceView } from "../evidenceView";
import type { OutlineId } from "../types";
import { NOW } from "./fixtures";

/** What a brand holds, as availableMeasures gives it, for tests of the evidence screens. Made-up brands only. */

export const STRIPE = { connectorId: "stripe", name: "Stripe", href: "/admin/account/connections/stripe", siteOnly: false };
export const CLOUDFLARE = { connectorId: "cloudflare", name: "Cloudflare", href: "/admin/account/connections/cloudflare", siteOnly: true };

export function row(key: MeasureKey, state: AvailableState, over: { value?: number; base?: number; subject?: { id: string; name: string }; why?: AvailableMeasure["value"]["why"]; coverage?: KindCoverage<MeasureKey> } = {}): AvailableMeasure {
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
export const notConnected = (key: MeasureKey, could = [STRIPE]) => row(key, "not_connected", { coverage: { kind: key, state: "not_connected", could } });
export const notShared = (key: MeasureKey, connector: string, connectionId: string) =>
  row(key, "not_shared", { coverage: { kind: key, state: "not_shared", connectionId, connectorId: connector.toLowerCase().replace(/\s+/g, "_"), connector, href: `/admin/account/connections/connected?c=${connectionId}` } });
export const typedOnly = (keys: MeasureKey[]) => keys.map((k) => row(k, "typed_only", { why: "typed_only" }));
export const TYPED_ONLY: MeasureKey[] = ["retainedShare", "grossMargin", "netBurn", "runwayMonths", "netProfit12m", "debtRepayments", "cashFlowForecast", "salesForecast"];

/** Acme, seed: an app with its product, sign-ups and Search Console; Google Analytics not shared; Stripe offered. */
export function acme(stripe = true): AvailableMeasure[] {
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
    // No tool here gives ARR, so it can only be typed.
    notConnected("arr", []),
    ...typedOnly(TYPED_ONLY),
  ];
}

/** Fernhill Plants, lender pack: a shop with sign-ups on its own site, Cloudflare not shared, no product, no payments tool. */
export const FERNHILL: AvailableMeasure[] = [
  row("waitlistPeople", "held", { value: 1240 }),
  row("siteSignups", "held", { value: 1240 }),
  row("activeProductUsers", "not_set_up", { why: "no_product" }),
  notShared("cfVisits", "Cloudflare", "dcn_cf"),
  ...(["mrr", "monthlyRevenue", "payingCustomers", "arr"] as const).map((k) => notConnected(k, [])),
  ...typedOnly(TYPED_ONLY),
];

/** A deck's evidence as the studio and New deck get it. */
export function evidenceOf(measures: AvailableMeasure[], outline: OutlineId = "investor_seed", kind: BusinessKind = "app", canEdit = true): EvidenceView {
  return evidenceView(resolveEvidence({ outline, kind, measures }), measures, { now: NOW, canEdit });
}
