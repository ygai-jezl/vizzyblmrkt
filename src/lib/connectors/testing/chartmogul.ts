import { vi } from "vitest";
import { changeDataConnection, createDataConnection, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { freshCollect, type ConnectionGrant, type ConnectionHealth } from "@/lib/types/dataConnection";
import { healthyAt } from "../health";
import { checkLiveRequest, readLive, type LiveAnswer } from "../live";
import { parseManifest, type ConnectorManifest } from "../manifest";
import { chartmogulManifest } from "../manifests/chartmogul";
import { addDays, monthEnd, monthStart } from "../period";
import type { ServiceResult } from "../service";
import { PLANNING } from "./signals";
import { STRIPE_CONNECTION, stripeCatalog, stripeLive } from "./stripeMonths";

/**
 * A made-up ChartMogul account that answers the way ChartMogul's API does (dev.chartmogul.com/
 * reference): /v1/account flat, /v1/metrics/all with hyphenated names and whole cents, one entry a
 * day or a month dated its last day, and /v2/metrics/net_mrr_retention with underscores. Nothing
 * reaches ChartMogul; the account and every number are invented.
 *
 * Each customer pays 100.00 a month. `first` is the first month with customers; a month ends with
 * `customers(i)`, i counted from it, and a day stands where its month does. ChartMogul's own ARR is
 * its MRR times 12; here it is always 500.00 more, so a figure worked out instead of read would show.
 */

export const CHARTMOGUL_KEY = "madeupchartmogulkey0000000000000";
export const CHARTMOGUL_ACCOUNT = "acc_00000000-0000-4000-8000-00000000cafe";

export interface MadeUpChartMogul {
  id?: string;
  name?: unknown;
  currency?: unknown;
  timeZone?: unknown;
  /** The first month with customers, YYYY-MM-01. */
  first?: string;
  /** Customers at the end of the i-th month. */
  customers?: (i: number) => number;
  /** customer-churn-rate for the i-th month. */
  churn?: (i: number) => unknown;
  /** YoY_net_mrr_retention for a month, by its first day. */
  retention?: (month: string) => unknown;
  /** An HTTP status to refuse a path with, or a body to answer it with. */
  answers?: { account?: number | object; metrics?: number | object; retention?: number | object };
}

const monthsFrom = (first: string, month: string) => (Number(month.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(month.slice(5, 7)) - Number(first.slice(5, 7));

export function madeUpChartMogul(over: MadeUpChartMogul = {}) {
  const a = { id: CHARTMOGUL_ACCOUNT, name: "Fernhill", currency: "GBP", timeZone: "Europe/London", first: "2024-01-01", customers: (i: number) => 40 + i, churn: () => 3.1, retention: () => 108.4, ...over };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const given = (answer: number | object | undefined) => (typeof answer === "number" ? json({ code: answer, message: "Made up: refused." }, answer) : answer ? json(answer) : null);
  const customersAt = (month: string) => {
    const i = monthsFrom(a.first, month);
    return i < 0 ? 0 : a.customers(i);
  };
  /** Each day, or each month's last day, from one day to another. */
  const dates = (from: string, to: string, interval: string) => {
    const out: string[] = [];
    if (interval === "month") for (let m = monthStart(from); m <= to; m = addDays(monthEnd(m), 1)) out.push(monthEnd(m) <= to ? monthEnd(m) : to);
    else for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
    return out;
  };

  const transport = vi.fn(async (raw: string, init: RequestInit) => {
    const url = new URL(raw);
    const q = Object.fromEntries(url.searchParams);
    const auth = (init.headers as Record<string, string>).authorization;
    if (auth !== `Basic ${Buffer.from(`${CHARTMOGUL_KEY}:`).toString("base64")}`) return json({ code: 401, message: "Made up: no valid key." }, 401);
    if (init.method !== "GET" || url.hostname !== "api.chartmogul.com") return json({ code: 405, message: "Made up: only GET." }, 405);
    if (url.pathname === "/v1/account") {
      return given(a.answers?.account) ?? json({ id: a.id, name: a.name, currency: a.currency, time_zone: a.timeZone, week_start_on: "monday" });
    }
    if (url.pathname === "/v1/metrics/all") {
      const entries = dates(q["start-date"]!, q["end-date"]!, q.interval!).map((date) => {
        const month = monthStart(date);
        const customers = customersAt(month);
        const mrr = customers * 100_00;
        return {
          date,
          "customer-churn-rate": monthsFrom(a.first, month) < 0 ? 0 : a.churn(monthsFrom(a.first, month)),
          "customer-churn-rate-percentage-change": 0,
          "mrr-churn-rate": 2.4,
          ltv: 3_000_00,
          customers,
          "customers-percentage-change": 0,
          asp: 100_00,
          arpa: 100_00,
          arr: mrr ? mrr * 12 + 500_00 : 0,
          mrr,
          "mrr-percentage-change": 0,
        };
      });
      return given(a.answers?.metrics) ?? json({ entries, summary: { "current-mrr": 1, "previous-mrr": 1 } });
    }
    if (url.pathname === "/v2/metrics/net_mrr_retention") {
      const entries = dates(q.start!, q.end!, q.interval!).map((date) => ({
        date,
        starting_mrr: 1_000_000,
        net_mrr_retention: 101.5,
        gross_mrr_retention: 95,
        currency_fluctuations_mrr: null,
        YoY_net_mrr_retention: a.retention(monthStart(date)),
        YoY_gross_mrr_retention: 94.1,
        YoY_interval_start: addDays(monthEnd(`${Number(date.slice(0, 4)) - 1}${date.slice(4, 7)}-01`), 1),
        YoY_interval_end: date,
      }));
      return given(a.answers?.retention) ?? json({ entries });
    }
    return json({ code: 404, message: "Made up: nothing here." }, 404);
  });
  /** Every address asked, path and query, in order. */
  const asked = () => transport.mock.calls.map(([url]) => url.replace("https://api.chartmogul.com", ""));
  return { transport, asked };
}

// ----- As a brand's connection --------------------------------------------------------------------

export const CHARTMOGUL_CONNECTION = "dcn_chartmogulaaaaaaaaaa";

export const chartmogulCatalog = (): ConnectorManifest[] => [parseManifest(chartmogulManifest)];

/** A connected ChartMogul account, healthy and shared with members and Vizzy unless `grants` says otherwise. */
export async function seedChartMogul(ctx: TenantContext, db: FirestoreLike, over: { id?: string; grants?: ConnectionGrant[]; createdAt?: string; health?: Partial<ConnectionHealth> } = {}): Promise<void> {
  const at = over.createdAt ?? "2026-11-02T10:00:00.000Z";
  await createDataConnection(
    ctx,
    {
      id: over.id ?? CHARTMOGUL_CONNECTION,
      connectorId: "chartmogul",
      method: "token_fields",
      label: "Fernhill",
      account: CHARTMOGUL_ACCOUNT,
      ownerUid: "usr_admin",
      grants: over.grants ?? PLANNING,
      secrets: {},
      health: { ...healthyAt(new Date(at)), ...over.health },
      pausedAt: null,
      pausedBy: null,
      status: "connected",
      createdAt: at,
      updatedAt: at,
      disconnectedAt: null,
      collect: freshCollect(at),
    },
    [{ kind: "connected", by: "usr_admin", at }],
    db,
  );
}

/**
 * The live read's stand in: the request checked as the service checks it, then ChartMogul's own
 * hook against the made-up account, so every note, null and time zone is the real one.
 */
export function chartmogulLive(cm: ReturnType<typeof madeUpChartMogul>, now: Date) {
  const manifest = parseManifest(chartmogulManifest);
  return async (ctx: TenantContext, _actor: unknown, id: string, query: unknown): Promise<ServiceResult<LiveAnswer>> => {
    const asked = checkLiveRequest(manifest, query, now);
    if (!asked.ok) return { ok: false, status: 400, error: asked.error };
    const connection = { id, tenantId: ctx.tenantId, pausedAt: null, health: healthyAt(now) };
    const r = await readLive({ manifest, connection, account: CHARTMOGUL_ACCOUNT, token: CHARTMOGUL_KEY, query: asked.query }, { transport: cm.transport, limit: async () => false, log: () => {}, now });
    return r.ok ? { ok: true, status: 200, value: r.answer } : { ok: false, status: 409, error: r.code };
  };
}

/**
 * The brand has Stripe's made-up account too (stripeMonths.ts): both in the catalog, each connection
 * answering for itself. `down` makes every read of Stripe's fail.
 */
export function besideStripe(now: Date, over: { down?: boolean } = {}) {
  const [stripe, chartmogul] = [stripeLive({ now }), chartmogulLive(madeUpChartMogul(), now)];
  const live: typeof chartmogul = async (ctx, actor, id, query) =>
    id !== STRIPE_CONNECTION ? chartmogul(ctx, actor, id, query) : over.down ? { ok: false, status: 409, error: "unavailable" } : stripe(ctx, actor, id, query);
  return { catalog: (): ConnectorManifest[] => [...stripeCatalog(), ...chartmogulCatalog()], live };
}

/** One of the brand's connections disconnected, as an admin does on Connected. */
export const disconnected = (ctx: TenantContext, db: FirestoreLike, id: string, at = "2026-11-26T09:00:00.000Z") =>
  changeDataConnection(ctx, id, () => ({ patch: { status: "disconnected" }, activity: [{ kind: "disconnected", by: "usr_admin", at }] }), db);
