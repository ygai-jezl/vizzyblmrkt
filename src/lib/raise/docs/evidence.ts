import type { AvailableMeasure, MeasureGap } from "@/lib/metrics/measureReader";
import { isConnectorMonthsEnabled } from "@/lib/connectors/flags";
import { canType, connectedSource, measureOf, monthOnly, ownSource, readsOf, type Band, type MeasureKey, type MeasureMonths, type Trend } from "@/lib/metrics/measures";
import type { CoverageTable, OutcomeSource } from "@/lib/metrics/outcomes";
import { OUTLINES } from "./outlines";
import type { MetricBlock, OutlineId, SectionKey } from "./types";

/**
 * What investors and lenders look for, by deck and slide (RAISE_NUMBERS_ENABLED), and what a brand
 * can show of it now. Pure and client safe: the server reads what the brand holds
 * (availableMeasures, src/lib/metrics/measureReader.ts) and hands it to resolveEvidence.
 *
 * - EVIDENCE_ITEMS: 16 kinds of proof, each with the numbers in the measure registry that can show
 *   it, best first, and what people call it by kind of business. A new number reaches every deck by
 *   joining an item; a new connector reaches it by declaring the kind of data its number comes from.
 * - EVIDENCE_WANTS: per outline and slide, the items in lead order. Expected ones become Needs when
 *   missing; the rest only help. Sources: a16z, YC, SaaStr, Maveron, NatWest, SBA, Start Up Loans.
 * - resolveEvidence: each wanted item's one state (held, typed, failed, not shared, not connected,
 *   not set up, or type only), the expected ones missing, and what is held that no slide leads with.
 *
 * Words a deck needs that no number gives (when you started trading, your own money going in, the
 * amount) stay text Needs in the pack (MISSING_WORDS). Versioned, so a later table can be told apart.
 */

export const EVIDENCE_VERSION = 1;

/** The kind of business: the profile's answer, else app with a live product, else any. */
export const BUSINESS_KINDS = ["app", "shop", "service", "any"] as const;
export type BusinessKind = (typeof BUSINESS_KINDS)[number];

/**
 * The profile's "What do you run?" answer when set; else app when the brand has a live production
 * product; else any. A repo never makes a brand software, so a shop with a website repo stays a shop.
 */
export function kindOf(input: { run?: string | null; liveProduct: boolean }): BusinessKind {
  if (input.run === "app" || input.run === "shop" || input.run === "service") return input.run;
  return input.liveProduct ? "app" : "any";
}

export const EVIDENCE_KEYS = [
  "recurring_revenue",
  "monthly_revenue",
  "paying_customers",
  "active_users",
  "activation",
  "retention",
  "demand",
  "audience",
  "conversion",
  "visits",
  "search",
  "margin",
  "burn_runway",
  "profit",
  "debts",
  "forecast",
] as const;
export type EvidenceKey = (typeof EVIDENCE_KEYS)[number];

/** Whose words an item takes: app uses any's; a lender pack always uses the lender's. */
type Voice = "any" | "shop" | "service" | "lender";

export interface EvidenceItem {
  key: EvidenceKey;
  /** What people call it; null where nobody asks for it (recurring revenue for a shop). */
  label: Readonly<Record<Voice, string | null>>;
  /** Only an app's: a shop, a service, a brand that hasn't said and a lender never see it. */
  appOnly?: true;
  /** A missing expected item's Needs words, after "Needs: "; else its label in lower case. */
  ask?: Readonly<Partial<Record<Voice, string>>>;
  /** Its words where a tool can show it with numbers only a month has: a subscriptions tool says who stays, never who still uses it. */
  toolWords?: { label: Readonly<Record<Voice, string | null>>; ask: Readonly<Partial<Record<Voice, string>>> };
  /** The numbers that can show it, by meaning, best first. */
  measures: readonly MeasureKey[];
}

const same = (s: string): Record<Voice, string> => ({ any: s, shop: s, service: s, lender: s });

export const EVIDENCE_ITEMS: Readonly<Record<EvidenceKey, EvidenceItem>> = {
  recurring_revenue: {
    key: "recurring_revenue",
    label: { any: "Monthly recurring revenue", shop: null, service: "Retainer income a month", lender: null },
    ask: { any: "monthly recurring revenue", service: "retainer income a month" },
    measures: ["mrr", "arr"],
  },
  monthly_revenue: {
    key: "monthly_revenue",
    label: { any: "Revenue by month", shop: "Sales by month", service: "Revenue by month", lender: "Sales by month" },
    ask: { any: "revenue for each month", shop: "sales for each month", service: "revenue for each month", lender: "sales for each of the last 12 months" },
    measures: ["monthlyRevenue"],
  },
  paying_customers: { key: "paying_customers", label: { any: "Paying customers", shop: "Customers who bought", service: "Clients", lender: "Customers" }, measures: ["payingCustomers"] },
  active_users: { key: "active_users", label: same("Active people"), appOnly: true, measures: ["activeProductUsers", "productUsers"] },
  activation: { key: "activation", label: same("People who finished getting started"), appOnly: true, measures: ["activationRate"] },
  retention: {
    key: "retention",
    label: { any: "Still using it after 3 months", shop: "Customers who came back", service: "Clients who stayed", lender: null },
    ask: { any: "the share still using it after 3 months", shop: "the share of customers who came back", service: "the share of clients who stayed" },
    toolWords: {
      label: { any: "People who stay", shop: "Customers who stay", service: "Clients who stay", lender: null },
      ask: { any: "how many people stay", shop: "how many customers stay", service: "how many clients stay" },
    },
    measures: ["customerChurn", "netRevenueRetention", "retainedShare"],
  },
  demand: {
    key: "demand",
    label: { any: "Sign-ups", shop: "Sign-ups", service: "Sign-ups", lender: "People who signed up to hear from you" },
    ask: { any: "a number that shows demand" },
    measures: ["waitlistSignups", "signupGrowth", "launchSignups"],
  },
  audience: { key: "audience", label: same("People on your list"), measures: ["waitlistPeople", "reachablePeople", "siteSignups"] },
  conversion: { key: "conversion", label: same("Conversion"), measures: ["inviteSignupRate", "ga4KeyEvents"] },
  visits: { key: "visits", label: same("Visits to your website"), measures: ["ga4Sessions", "cfVisits"] },
  search: { key: "search", label: same("Clicks from Google Search"), measures: ["searchClicks"] },
  margin: { key: "margin", label: same("Gross margin"), measures: ["grossMargin"] },
  burn_runway: { key: "burn_runway", label: same("Burn and runway"), measures: ["netBurn", "runwayMonths"] },
  profit: { key: "profit", label: same("Profit, last 12 months"), ask: { any: "profit for the last 12 months" }, measures: ["netProfit12m"] },
  debts: { key: "debts", label: same("Loan repayments each month"), measures: ["debtRepayments"] },
  forecast: { key: "forecast", label: same("Cash flow forecast, next 12 months"), ask: { any: "a cash flow forecast for the next 12 months" }, measures: ["cashFlowForecast", "salesForecast"] },
};

/** Numbers that stand in for an item without showing it: offered, never enough to count it as held. */
export const STAND_INS: ReadonlySet<MeasureKey> = new Set(["productUsers"]);

/** One item a slide wants. */
export interface Want {
  item: EvidenceKey;
  /** true: missing becomes a Needs. "alone": only when nothing else the slide wants is held or typed. */
  expected?: true | "alone";
  /** Only for these kinds of business. */
  for?: readonly BusinessKind[];
  /** A source must reach this many whole months to count (lenders want 12 months of sales). */
  months?: MeasureMonths;
}

const APP_SERVICE = ["app", "service"] as const;
const SHOP_ANY = ["shop", "any"] as const;

/** EVIDENCE_WANTS[outline][section]: the items each slide wants, in lead order. */
export const EVIDENCE_WANTS: Readonly<Record<OutlineId, Partial<Record<SectionKey, readonly Want[]>>>> = {
  investor_pre_seed: {
    traction: [
      { item: "recurring_revenue", for: APP_SERVICE },
      { item: "monthly_revenue", for: SHOP_ANY },
      { item: "active_users" },
      { item: "paying_customers", for: ["shop", "service"] },
      { item: "demand", expected: "alone" },
      { item: "activation" },
    ],
    business_model: [{ item: "paying_customers" }],
    ask: [{ item: "burn_runway" }],
  },
  investor_seed: {
    traction: [
      { item: "recurring_revenue", expected: true, for: APP_SERVICE },
      { item: "monthly_revenue", expected: true, for: SHOP_ANY },
      { item: "retention", expected: true, for: ["app", "shop"] },
      { item: "monthly_revenue", for: APP_SERVICE },
      { item: "active_users" },
      { item: "paying_customers" },
      { item: "demand" },
    ],
    product: [{ item: "activation" }, { item: "active_users" }],
    go_to_market: [{ item: "visits" }, { item: "search" }, { item: "conversion" }, { item: "audience" }],
    business_model: [{ item: "margin" }, { item: "paying_customers" }],
    ask: [{ item: "burn_runway", expected: true }],
  },
  lender_loan: {
    sales: [{ item: "monthly_revenue", expected: true, months: 12 }, { item: "paying_customers" }, { item: "audience" }, { item: "visits" }, { item: "search" }],
    repayment: [
      { item: "profit", expected: true },
      { item: "debts", expected: true },
      { item: "forecast", expected: true },
    ],
  },
};

/**
 * Each item's ways in from a connected tool, by the kind of data (USES), in its measures' order:
 * the coverage table a deck reads (coverageFor). A tool that declares one of these uses reaches the
 * item with no change here.
 */
export const DECK_SOURCES: CoverageTable<EvidenceKey> = Object.fromEntries(
  EVIDENCE_KEYS.map((k) => [k, { sources: EVIDENCE_ITEMS[k].measures.map((m) => connectedSource(measureOf(m))).filter((s): s is OutcomeSource => s !== null) }]),
) as unknown as CoverageTable<EvidenceKey>;

// ----- Resolving ----------------------------------------------------------------------------------

export type EvidenceState = "held" | "typed" | "failed" | "not_shared" | "not_connected" | "not_set_up" | "type_only";

export interface EvidenceTool {
  connectorId: string;
  name: string;
  href: string;
}

export interface EvidenceRow {
  key: EvidenceKey;
  section: SectionKey;
  label: string;
  /** The Needs words when it's expected and missing. */
  ask: string;
  priority: "expected" | "helps";
  state: EvidenceState;
  /** The numbers held that show it, best first, one per launch or product and one tool a kind: what a slide can ask for. */
  offered: AvailableMeasure[];
  /** The number the state is about: the first held, the one typed, or the one a tool would give. */
  measure: MeasureKey | null;
  /** failed or not_shared: the connection to check or share. */
  connection?: { connectionId: string; connectorId: string; connector: string; href: string };
  /** not_connected: the tools this copy offers that give it. */
  tools?: EvidenceTool[];
  /** not_set_up: why there is nothing yet (no launch, no product, no last_active_at...). */
  why?: MeasureGap;
  /** A source must reach this many whole months to count (a lender's 12 months of sales). */
  months?: MeasureMonths;
}

export interface EvidenceInput {
  outline: OutlineId;
  kind: BusinessKind;
  /** What the brand holds now (availableMeasures): a row per number, per launch or product for theirs. */
  measures: readonly AvailableMeasure[];
  /** What the deck's typed numbers say they are (their `about`). */
  typed?: readonly MeasureKey[];
}

export interface EvidenceResult {
  version: typeof EVIDENCE_VERSION;
  outline: OutlineId;
  kind: BusinessKind;
  /** Every wanted item, slide by slide in outline order, in lead order. */
  rows: EvidenceRow[];
  /** The expected items neither held nor typed: each becomes a Needs on its slide at draft. */
  missing: EvidenceRow[];
  /** Numbers held that no held item leads with ("Also held"), so Vizzy can suggest them. */
  alsoHeld: AvailableMeasure[];
}

const voiceOf = (outline: OutlineId, kind: BusinessKind): Voice => (outline === "lender_loan" ? "lender" : kind === "app" ? "any" : kind);

/** What an item is called by this deck, or null when it isn't asked of this kind of business. */
export function evidenceLabel(key: EvidenceKey, outline: OutlineId, kind: BusinessKind): string | null {
  const item = EVIDENCE_ITEMS[key];
  if (item.appOnly && (kind !== "app" || outline === "lender_loan")) return null;
  return item.label[voiceOf(outline, kind)];
}

function askOf(item: Pick<EvidenceItem, "ask">, voice: Voice, label: string): string {
  return item.ask?.[voice] ?? item.ask?.any ?? label.charAt(0).toLowerCase() + label.slice(1);
}

const subjectKey = (a: AvailableMeasure) => `${a.key}|${a.value.subject?.id ?? ""}`;
const isHeld = (a: AvailableMeasure) => a.state === "held" || a.state === "readable";

/**
 * Whether a measure can reach the months a want needs: a lender's 12 months of sales. A tool's
 * month rows (CONNECTOR_MONTHS_ENABLED) reach further than its days.
 */
export function reachesMonths(key: MeasureKey, months: MeasureMonths | undefined, monthRows: boolean = isConnectorMonthsEnabled()): boolean {
  if (!months) return true;
  return (readsOf(measureOf(key), monthRows).windows?.months ?? []).some((m) => m >= months);
}
const reaches = (key: MeasureKey, want: Want) => reachesMonths(key, want.months);

const isEvidenceKey = (k: unknown): k is EvidenceKey => typeof k === "string" && (EVIDENCE_KEYS as readonly string[]).includes(k);

/**
 * Whether a number of a Need's item meets it, the one exception to the rule that any number of the
 * item does: with month rows on (`monthRows`), where the outline wants the item over whole months (a
 * lender's 12 months of sales), YouGrow's number over fewer months doesn't. A typed number meets it
 * as before, and off nothing changes.
 */
export function meetsMonths(outline: OutlineId | undefined, section: SectionKey, evidence: string | undefined, b: Pick<MetricBlock, "meaning" | "months">, monthRows: boolean): boolean {
  if (!monthRows || !outline || !isEvidenceKey(evidence) || b.meaning === "typed") return true;
  const months = EVIDENCE_WANTS[outline][section]?.find((w) => w.item === evidence)?.months;
  return months === undefined || (b.months ?? 0) >= months;
}

/** A number a connected tool gives, not YouGrow's own records. */
const fromTool = (key: MeasureKey) => connectedSource(measureOf(key)) !== null && ownSource(measureOf(key)) === null;

/** The connection that gives a tool's number, read or readable. */
export const connectionOf = (a: AvailableMeasure): string | undefined => (a.value.source.kind === "connected" ? a.value.source.connectionId : a.coverage?.state === "measured" ? a.coverage.connectionId : undefined);

/**
 * One tool a kind, so nothing counts twice: of the tool numbers held for an item, only those of the
 * first one's connection, in its measures' order (Google Analytics sessions before Cloudflare
 * visits, as How it went picks; one tool's MRR and ARR, or its churn and net retention, both).
 * The ones left out go in `shadowed`, so they aren't offered as held elsewhere either.
 */
function oneToolEach(held: readonly AvailableMeasure[], shadowed: Set<string>): AvailableMeasure[] {
  let first: AvailableMeasure | null = null;
  return held.filter((a) => {
    if (!fromTool(a.key)) return true;
    first ??= a;
    if (a === first || (connectionOf(a) !== undefined && connectionOf(a) === connectionOf(first))) return true;
    shadowed.add(subjectKey(a));
    return false;
  });
}

/**
 * Whether a number is a way to show its item for this brand. One only a month has (churn, net
 * revenue retention) is, only where this copy has a tool that gives it; and a shop, which mostly
 * sells with no subscriptions, isn't asked to connect one for it.
 */
function counts(a: AvailableMeasure, kind: BusinessKind): boolean {
  if (!monthOnly(measureOf(a.key))) return true;
  if (!a.coverage) return false;
  return a.coverage.state !== "not_connected" || (a.coverage.could.length > 0 && kind !== "shop");
}

function stateOf(item: EvidenceItem, want: Want, rows: readonly AvailableMeasure[], typed: ReadonlySet<MeasureKey>, shadowed: Set<string>): Omit<EvidenceRow, "key" | "section" | "label" | "ask" | "priority"> {
  const usable = rows.filter((r) => reaches(r.key, want));
  const offered = oneToolEach(usable.filter(isHeld), shadowed);
  const showing = offered.filter((r) => !STAND_INS.has(r.key));
  if (showing.length) return { state: "held", offered, measure: showing[0]!.key };
  const typedKey = item.measures.find((k) => typed.has(k));
  if (typedKey) return { state: "typed", offered, measure: typedKey };
  for (const s of ["failed", "not_shared"] as const) {
    const r = usable.find((x) => x.state === s && x.coverage && x.coverage.state === s);
    if (r?.coverage && (r.coverage.state === "failed" || r.coverage.state === "not_shared")) {
      const c = r.coverage;
      return { state: s, offered, measure: r.key, connection: { connectionId: c.connectionId, connectorId: c.connectorId, connector: c.connector, href: c.href } };
    }
  }
  const tools: EvidenceTool[] = [];
  let toolMeasure: MeasureKey | null = null;
  for (const r of usable) {
    if (r.state !== "not_connected" || r.coverage?.state !== "not_connected") continue;
    for (const t of r.coverage.could) {
      toolMeasure ??= r.key;
      if (!tools.some((x) => x.connectorId === t.connectorId)) tools.push({ connectorId: t.connectorId, name: t.name, href: t.href });
    }
  }
  if (tools.length) return { state: "not_connected", offered, measure: toolMeasure, tools };
  // Own records or a product with nothing yet: a launch to start, a product to connect, a date to send.
  const unset = usable.find((x) => x.state === "not_set_up" || x.state === "unreadable");
  if (unset) return { state: "not_set_up", offered, measure: unset.key, why: unset.value.why ?? "nothing" };
  return { state: "type_only", offered, measure: item.measures.find((k) => canType(measureOf(k))) ?? null };
}

/**
 * Every item this deck wants, for this kind of business, with its one state; the expected ones
 * missing; and the numbers held that no item offers. Pure: the same input gives the same answer.
 */
export function resolveEvidence(input: EvidenceInput): EvidenceResult {
  const typed = new Set(input.typed ?? []);
  const byKey = new Map<MeasureKey, AvailableMeasure[]>();
  for (const a of input.measures) byKey.set(a.key, [...(byKey.get(a.key) ?? []), a]);
  const voice = voiceOf(input.outline, input.kind);
  const rows: EvidenceRow[] = [];
  const shadowed = new Set<string>();
  for (const section of OUTLINES[input.outline].sections) {
    const wants = (EVIDENCE_WANTS[input.outline][section] ?? []).filter((w) => !w.for || w.for.includes(input.kind));
    const found: Array<{ want: Want; row: EvidenceRow }> = [];
    for (const want of wants) {
      const label = evidenceLabel(want.item, input.outline, input.kind);
      if (label === null) continue;
      const item = EVIDENCE_ITEMS[want.item];
      const rowsOf = item.measures.flatMap((k) => byKey.get(k) ?? []).filter((a) => counts(a, input.kind));
      const got = stateOf(item, want, rowsOf, typed, shadowed);
      // Where a tool here can show who stays, the item says that, and a typed share still answers it.
      const words = item.toolWords && rowsOf.some((a) => monthOnly(measureOf(a.key))) ? item.toolWords : item;
      const named = words.label[voice] ?? label;
      found.push({ want, row: { key: want.item, section, label: named, ask: askOf(words, voice, named), priority: want.expected === true ? "expected" : "helps", ...(want.months ? { months: want.months } : {}), ...got } });
    }
    // Demand on a pre-seed traction slide is expected only when nothing else there is held or typed.
    const other = found.some(({ want, row }) => want.expected !== "alone" && (row.state === "held" || row.state === "typed"));
    for (const f of found) if (f.want.expected === "alone" && !other) f.row.priority = "expected";
    rows.push(...found.map((f) => f.row));
  }
  // What no slide leads with: held numbers that are no held item's first.
  const leads = new Set(rows.flatMap((r) => (r.state === "held" && r.measure ? [r.measure] : [])));
  return {
    version: EVIDENCE_VERSION,
    outline: input.outline,
    kind: input.kind,
    rows,
    missing: rows.filter((r) => r.priority === "expected" && r.state !== "held" && r.state !== "typed"),
    alsoHeld: input.measures.filter((a) => isHeld(a) && !STAND_INS.has(a.key) && !leads.has(a.key) && !shadowed.has(subjectKey(a))),
  };
}

// ----- The model's menu ----------------------------------------------------------------------------

/** The most numbers the model is offered, so the prompt stays short. */
export const MENU_MAX = 16;

/** One number the model may ask for, by its N ref: never its figure or the tool it comes from. */
export interface MenuLine {
  /** "N1", "N2"... in the order the prompt lists them. */
  ref: string;
  key: MeasureKey;
  /** The first slide that wants it. */
  section: SectionKey;
  /** The item it shows on that slide. */
  item: EvidenceKey;
  launchId?: string;
  productId?: string;
  /** A launch's or a product's name, for the line. */
  subject?: string;
  connectionId?: string;
  band: Band | null;
  trend?: Trend;
  /** Active people: the product's quiet clock, in days. */
  clockDays?: number;
  /** A tool's month rows can read it too (CONNECTOR_MONTHS_ENABLED): more whole months, or a chart by month. */
  monthRows?: true;
}

/**
 * The numbers a draft may ask for, slide by slide in the outline's lead order: every held number of
 * every wanted item, once each, at most 16.
 */
export function menuOf(ev: EvidenceResult): MenuLine[] {
  const out: Omit<MenuLine, "ref">[] = [];
  const seen = new Set<string>();
  for (const row of ev.rows) {
    for (const a of row.offered) {
      const k = subjectKey(a);
      if (seen.has(k) || out.length >= MENU_MAX) continue;
      seen.add(k);
      const scope = measureOf(a.key).scope;
      const connectionId = connectionOf(a);
      out.push({
        key: a.key,
        section: row.section,
        item: row.key,
        ...(scope === "launch" && a.value.subject ? { launchId: a.value.subject.id, subject: a.value.subject.name } : {}),
        ...(scope === "product" && a.value.subject ? { productId: a.value.subject.id, subject: a.value.subject.name } : {}),
        ...(connectionId ? { connectionId } : {}),
        band: a.value.band,
        ...(a.value.trend ? { trend: a.value.trend } : {}),
        ...(a.value.clockDays ? { clockDays: a.value.clockDays } : {}),
        ...(measureOf(a.key).byMonth && isConnectorMonthsEnabled() ? { monthRows: true as const } : {}),
      });
    }
  }
  return out.map((l, i) => ({ ref: `N${i + 1}`, ...l }));
}
