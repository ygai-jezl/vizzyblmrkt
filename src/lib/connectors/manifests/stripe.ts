import type { ConnectorManifestInput } from "../manifest";

/**
 * Stripe, read from Stripe's own remote MCP server with an agent API key (ADR-0019): monthly
 * recurring revenue, paying subscribers and payments taken, each a total a day, for the Raise
 * kit's decks (signals.revenue) and Vizzy. Data only: this file is the whole connector, and the one
 * MCP engine (src/lib/connectors/mcp) runs it.
 *
 * - The key is a restricted key Stripe tags for agents ("Giving an AI agent access to operate your
 *   account" when Stripe asks how the key will be used). From 11 January 2027 Stripe's MCP server
 *   takes only agent keys or OAuth (docs.stripe.com/mcp). It needs two permissions: Data, Metrics
 *   Read for the numbers, and Accounts Read for the account's id, name and currency.
 * - Reads only, through two tools: stripe_analytics with the intent execute_metric (Stripe's
 *   Metrics API, in public preview: docs.stripe.com/data/metrics), and stripe_api_read with the
 *   operation GetAccount. The server also lists tools that write or move money (stripe_api_write,
 *   send_money, transfer_money): YouGrow never calls them, and a key with read permissions only
 *   can't use them.
 * - Each metric answer is { tooltip, result: { data: [{ timestamp, results: [{ name, value,
 *   currency }] }] } }: one row a day, the value a whole number of the currency's minor unit sent
 *   as text, and days with nothing filled with zeros, so a zero is a real zero (probed on a
 *   sandbox, 3 Dec 2026). Payments name no currency: they are in the account's default currency,
 *   which GetAccount gives.
 * - What each number counts, as Stripe defines it: revenue.mrr is monthly recurring revenue from
 *   active and past due subscriptions; active_subscribers.count counts each customer with an
 *   active or past due paid subscription once (trials and free plans left out); and
 *   payments.payment_volume is payments that succeeded, before refunds.
 * - Days are whole days in UTC (the metric's timezone argument). A daily read reaches 92 days at
 *   most (Stripe's cap for a daily grain, each stream's maxDays), so a daily read gives a deck the
 *   last 3 whole months of payments. Amounts are in Stripe's minor units, which follow ISO 4217 but
 *   for ISK and UGX (sent with 2 decimal places) and MGA (with none).
 * - The same three numbers by month (CONNECTOR_MONTHS_ENABLED): the metric's month grain, one row a
 *   whole calendar month in UTC keyed by its first day, up to 13 months a read (YouGrow's cap; a
 *   month grain has no fixed limit at Stripe, docs.stripe.com/data/analytics/supported-metrics), so
 *   a lender pack's 12 months of sales come from Stripe. Stripe snaps a month read to whole months,
 *   so the engine asks for whole months only. Payments by month are in the account's default
 *   currency as by day; recurring revenue comes converted into one currency, which its rows name.
 *   Stripe has no net volume outside Connect, so payments stay before refunds.
 * - Limits: Stripe publishes none for MCP, and reads count against the account's API rate (100
 *   requests a second live, 25 in a sandbox). A read is three requests (initialize, initialized,
 *   the call), four for payments (the account's currency too), plus a close when a session is
 *   named.
 */
const SERVER = "https://mcp.stripe.com";

/** One Stripe metric a day, or a month, in UTC, for the read's days. */
const metric = (name: string, granularity: "day" | "month" = "day") => ({
  tool: "stripe_analytics",
  args: { intent: "execute_metric", "params.name": name, "params.granularity": granularity, "params.timezone": "UTC" },
  fill: { "params.starts_at": "fromTime", "params.ends_at": "toTime" } as const,
  rows: "result.data",
  numbersAsText: true,
});

/** Stripe's own decimal places where they differ from ISO 4217 (docs.stripe.com/currencies: ISK and UGX are sent with 2, MGA with none). */
const STRIPE_DIGITS = { ISK: 2, UGX: 2, MGA: 0 };

const DAYS = "Days are whole days in UTC, ending yesterday. Stripe's own reports use your account's time zone, so a day's total can differ from its dashboard.";

const MONTHS = "Months are whole calendar months in UTC, ending with the last finished month, each row's day the month's first. Stripe's own reports use your account's time zone, so a month's figure can differ a little from its dashboard.";

// Typed rather than `satisfies`: its streams' keys differ, which a literal type can't hold in one list.
export const stripeManifest: ConnectorManifestInput = {
  schema: 1,
  id: "stripe",
  name: "Stripe",
  initials: "ST",
  // Stripe's own icon, the one its site names in its pages, unchanged (public/marks/NOTICE.md).
  icon: { light: "/marks/connectors/stripe/icon.svg", owner: "Stripe, Inc." },
  home: "https://dashboard.stripe.com/",
  summary: "Monthly recurring revenue, paying subscribers and payments taken, read from Stripe when a part of YouGrow needs them, such as a deck or Vizzy.",
  category: "payments",
  publisher: "yougrow",
  switch: "CONNECTOR_STRIPE_ENABLED",
  connect: [
    {
      method: "mcp",
      url: SERVER,
      auth: {
        kind: "bearer",
        field: {
          key: "apiKey",
          label: "Agent API key",
          secret: true,
          help: "A restricted key that can only read. YouGrow seals it and never shows it again.",
          pattern: "^rk_(?:live|test)_[A-Za-z0-9]+$",
          minLength: 20,
          maxLength: 255,
        },
      },
      verify: { tool: "stripe_api_read", args: { stripe_api_operation_id: "GetAccount" }, account: "id", label: "settings.dashboard.display_name", currency: "default_currency" },
      permissions: ["Data, Metrics Read", "Accounts Read"],
      tokenLink: "https://dashboard.stripe.com/apikeys",
      steps: [
        "In Stripe, open Developers, then API keys, or use the link here, and choose Create restricted key. To try it first, make the key in a sandbox.",
        "When Stripe asks how you'll use the key, choose Giving an AI agent access to operate your account. Stripe's MCP server takes only these keys.",
        "Set Data, Metrics to Read and Accounts to Read. Leave everything else at None, so the key can't change anything.",
        "Create the key and copy it, then paste it here and press Connect.",
      ],
    },
  ],
  api: {
    hosts: ["mcp.stripe.com"],
    // Every request counts: a read is 3 to 5 (initialize, initialized, the call, the account's
    // currency, a close), so a deck's three numbers take about 15. Far under Stripe's own rate.
    limits: {
      connection: { perMinute: 60, perHour: 900 },
      brand: { perMinute: 90, perHour: 1800 },
    },
    timeoutMs: 15_000,
    maxBytes: 512 * 1024,
  },
  verify: { method: "POST", url: SERVER, hook: "mcp.verify" },
  shares: [
    {
      what: "Recurring revenue, paying subscribers and payments taken",
      detail: "one total a day, in your account's currency",
      direction: "read",
      where: "Read live when a part of YouGrow needs them, such as a deck or Vizzy. It keeps only the totals it shows.",
      needs: ["Data, Metrics Read"],
    },
    {
      what: "Your account's id, name and currency",
      direction: "read",
      where: "Read when you connect and press Check, to name the connection, and with each read of payments, to know their currency.",
      needs: ["Accounts Read"],
    },
    {
      what: "Your customers, single payments and anything else",
      direction: "never",
      where: "YouGrow never reads a customer or a single payment, never writes to Stripe and never moves money.",
    },
  ],
  produces: [
    {
      stream: "mrr_daily",
      description: "Monthly recurring revenue at the end of each day, from active and past due subscriptions.",
      shape: "numbers",
      keys: ["day", "currency"],
      measures: ["mrr"],
      joins: { day: "day" },
      lagDays: 1,
      timeZone: "UTC",
      days: DAYS,
      personal: false,
      liveBy: ["day"],
      maxDays: 92,
      mcp: { ...metric("revenue.mrr"), keys: { day: "timestamp", currency: "results.0.currency" }, measures: { mrr: "results.0.value" }, currency: "currency", minorUnits: true, currencyDigits: STRIPE_DIGITS },
    },
    {
      stream: "subscribers_daily",
      description: "Paying subscribers at the end of each day: each customer with an active or past due paid subscription, once.",
      shape: "numbers",
      keys: ["day"],
      measures: ["payingCustomers"],
      joins: { day: "day" },
      lagDays: 1,
      timeZone: "UTC",
      days: DAYS,
      personal: false,
      liveBy: ["day"],
      maxDays: 92,
      mcp: { ...metric("active_subscribers.count"), keys: { day: "timestamp" }, measures: { payingCustomers: "results.0.value" } },
    },
    {
      stream: "payments_daily",
      description: "Payments taken each day: payments that went through, before refunds, in your account's currency.",
      shape: "numbers",
      keys: ["day", "currency"],
      measures: ["monthlyRevenue"],
      joins: { day: "day" },
      lagDays: 1,
      timeZone: "UTC",
      days: DAYS,
      personal: false,
      liveBy: ["day"],
      maxDays: 92,
      mcp: { ...metric("payments.payment_volume"), keys: { day: "timestamp", currency: "results.0.currency" }, measures: { monthlyRevenue: "results.0.value" }, currency: "currency", minorUnits: true, currencyDigits: STRIPE_DIGITS },
    },
    // By month (CONNECTOR_MONTHS_ENABLED): the same numbers, one row a whole month, up to 13 months.
    {
      stream: "mrr_monthly",
      description: "Monthly recurring revenue as it stood at the end of each whole month, from active and past due subscriptions, as Stripe gives it by month.",
      shape: "numbers",
      keys: ["day", "currency"],
      measures: ["mrr"],
      joins: { day: "day" },
      lagDays: 1,
      timeZone: "UTC",
      days: MONTHS,
      personal: false,
      liveBy: ["month"],
      maxMonths: 13,
      mcp: { ...metric("revenue.mrr", "month"), keys: { day: "timestamp", currency: "results.0.currency" }, measures: { mrr: "results.0.value" }, currency: "currency", minorUnits: true, currencyDigits: STRIPE_DIGITS },
    },
    {
      stream: "subscribers_monthly",
      description: "Paying subscribers as they stood at the end of each whole month: each customer with an active or past due paid subscription, once, as Stripe gives it by month.",
      shape: "numbers",
      keys: ["day"],
      measures: ["payingCustomers"],
      joins: { day: "day" },
      lagDays: 1,
      timeZone: "UTC",
      days: MONTHS,
      personal: false,
      liveBy: ["month"],
      maxMonths: 13,
      mcp: { ...metric("active_subscribers.count", "month"), keys: { day: "timestamp" }, measures: { payingCustomers: "results.0.value" } },
    },
    {
      stream: "payments_monthly",
      description: "Payments taken each month, a total for the whole month: payments that went through, before refunds, in your account's currency.",
      shape: "numbers",
      keys: ["day", "currency"],
      measures: ["monthlyRevenue"],
      joins: { day: "day" },
      lagDays: 1,
      timeZone: "UTC",
      days: MONTHS,
      personal: false,
      liveBy: ["month"],
      maxMonths: 13,
      mcp: { ...metric("payments.payment_volume", "month"), keys: { day: "timestamp", currency: "results.0.currency" }, measures: { monthlyRevenue: "results.0.value" }, currency: "currency", minorUnits: true, currencyDigits: STRIPE_DIGITS },
    },
  ],
  uses: ["vizzy.read", "signals.revenue"],
  hooks: { live: "mcp.live" },
  disconnect: "Disconnecting deletes the key YouGrow keeps. Stripe has no way for us to cancel it, so expire it in Stripe too, under Developers, then API keys.",
};
