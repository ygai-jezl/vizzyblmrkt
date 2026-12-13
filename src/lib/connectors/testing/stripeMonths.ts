import { createDataConnection, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { freshCollect } from "@/lib/types/dataConnection";
import { healthyAt } from "../health";
import type { LiveAnswer } from "../live";
import { parseManifest, type ConnectorManifest } from "../manifest";
import { stripeManifest } from "../manifests/stripe";
import { addDays, PERIOD_DAYS, type LivePeriod } from "../period";
import type { ServiceResult } from "../service";
import { PLANNING } from "./signals";

/**
 * A made-up Stripe account for reads by month (CONNECTOR_MONTHS_ENABLED): the real manifest, one
 * connection shared for planning, and a stand in for the live read, so no provider is called.
 * Payments are 1,000 in the first month with anything and 100 more each month after, recurring
 * revenue 500 and 10 more, subscribers 10 and 1 more. Before that first month, Stripe's empty
 * buckets come back as rows of zeros, as Stripe gives them. By day: 100 of payments a day, 6,200
 * recurring revenue and 41 subscribers. Money is in pounds.
 */

export const STRIPE_CONNECTION = "dcn_stripemonthsaaaaaaaa";

export const stripeCatalog = (): ConnectorManifest[] => [parseManifest(stripeManifest)];

/** A connected Stripe account, healthy and shared with members and Vizzy. */
export async function seedStripe(ctx: TenantContext, db: FirestoreLike, id = STRIPE_CONNECTION): Promise<void> {
  const at = "2026-11-01T10:00:00.000Z";
  await createDataConnection(
    ctx,
    {
      id,
      connectorId: "stripe",
      method: "token_fields",
      label: "Stripe",
      account: "acct_madeup",
      ownerUid: "usr_admin",
      grants: PLANNING,
      secrets: {},
      health: healthyAt(new Date(at)),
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

const nextMonth = (first: string) => {
  const d = new Date(`${first}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
};

/**
 * The live read's stand in. `first`: the first month with anything (YYYY-MM-01); earlier months
 * and days are zeros. `now`: the moment a named period ends the day before. `currency`: the
 * account's, GBP unless given.
 */
export function stripeLive(opts: { first?: string; now: Date; currency?: string }) {
  const first = opts.first ?? "2000-01-01";
  return async (_ctx: TenantContext, _actor: unknown, _id: string, query: unknown): Promise<ServiceResult<LiveAnswer>> => {
    const q = query as { stream: string; by: string; period?: LivePeriod; from?: string; to?: string };
    const yesterday = addDays(opts.now.toISOString().slice(0, 10), -1);
    const to = q.to ?? yesterday;
    const from = q.from ?? addDays(yesterday, -(PERIOD_DAYS[q.period ?? "last_28_days"] - 1));
    const rows: LiveAnswer["rows"] = [];
    const currency = opts.currency ?? "GBP";
    if (q.by === "month") {
      for (let m = from, i = 0; m <= to; m = nextMonth(m)) {
        const on = m >= first;
        const at = on ? i++ : 0;
        if (q.stream === "payments_monthly") rows.push({ day: m, monthlyRevenue: on ? 1000 + at * 100 : 0, currency });
        if (q.stream === "mrr_monthly") rows.push({ day: m, mrr: on ? 500 + at * 10 : 0, currency });
        if (q.stream === "subscribers_monthly") rows.push({ day: m, payingCustomers: on ? 10 + at : 0 });
      }
    } else {
      for (let d = from; d <= to; d = addDays(d, 1)) {
        const on = d >= first;
        if (q.stream === "payments_daily") rows.push({ day: d, monthlyRevenue: on ? 100 : 0, currency });
        if (q.stream === "mrr_daily") rows.push({ day: d, mrr: on ? 6200 : 0, currency });
        if (q.stream === "subscribers_daily") rows.push({ day: d, payingCustomers: on ? 41 : 0 });
      }
    }
    return {
      ok: true,
      status: 200,
      value: {
        connectorId: "stripe",
        connector: "Stripe",
        stream: q.stream,
        by: q.by === "month" ? "month" : "day",
        period: { from, to, timeZone: "UTC", finalThrough: to, words: "made up" },
        rows,
        totals: null,
        more: false,
        meanings: {},
        notes: [],
        asOf: opts.now.toISOString(),
      },
    };
  };
}
