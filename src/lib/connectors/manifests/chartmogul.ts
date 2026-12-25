import type { ConnectorManifestInput } from "../manifest";

/**
 * ChartMogul, a subscription analytics tool, read from its own API with a pasted key (ADR-0053):
 * recurring revenue, paying customers, churn and net retention, as totals a day or a month, for the
 * Raise kit's decks and updates (signals.revenue) and Vizzy. Its code is the two hooks in
 * src/lib/connectors/handlers/chartmogul.ts.
 *
 * - The key is an API key made in ChartMogul with the access level Read-only. ChartMogul takes a key
 *   as the user name of a Basic sign in with no password (dev.chartmogul.com/docs/authentication).
 *   A key reads one account, which GET /v1/account names, so nothing else is typed. ChartMogul runs
 *   an MCP server too, signed in to with a login: a key is used instead, as it can be made to only
 *   read. ChartMogul removes a person's keys when they are deactivated or moved to its Lite role, and
 *   a key sees what its person sees, so the steps ask for someone who sees revenue and will stay.
 * - Three things are read, each settings or totals: /v1/account (the account's id, name, currency
 *   and time zone), /v1/metrics/all (one row of totals a day or a month) and
 *   /v2/metrics/net_mrr_retention (net retention by month). Never a customer, a subscription or an
 *   invoice, and nothing is written.
 * - What each number counts, as ChartMogul defines it (dev.chartmogul.com/reference/metrics/all):
 *   mrr adds up active and past due subscriptions, arr is the annual run rate as at the end of the
 *   period (ChartMogul's own mrr times 12: shown as it gives it, never worked out here), customers
 *   are its active customers at the end of the period, customer-churn-rate is the share of the
 *   customers a month started with who left in it, and YoY_net_mrr_retention covers the 12 months to
 *   a month's end, with customers who came back counted in.
 * - Amounts are whole cents of the account's currency, which only /v1/account names, to divide by
 *   100, with no exception named. No real account in a currency with no cents (yen) or with three
 *   decimal places has been read yet, so there the amounts are left out with a note rather than risk
 *   a figure 100 times out.
 * - Days and months are the account's own, in its time zone, so no stream has a fixed timeZone: the
 *   hook works out the last finished day there and each answer names the zone.
 * - Limits: ChartMogul allows 40 requests a second. A read is two requests by day (the account, the
 *   totals) and three by month (and net retention), so a deck's numbers take about 11.
 */

const API = "https://api.chartmogul.com";
const READ_ONLY = "Read-only";

const DAYS = "Days are your ChartMogul account's own, in its time zone, ending yesterday there.";
const MONTHS = "Months are whole calendar months in your ChartMogul account's time zone, ending with the last finished month, each row's day the month's first.";

export const chartmogulManifest: ConnectorManifestInput = {
  schema: 1,
  id: "chartmogul",
  name: "ChartMogul",
  // Its own icon goes in public/marks once the owner of this copy's code has the file: three tests stay red until then.
  initials: "CM",
  home: "https://app.chartmogul.com/",
  summary: "Recurring revenue and paying customers, with churn and net retention by month, read when a deck or Vizzy asks.",
  // Nothing here has met a real account yet: the first brand that connects one confirms the numbers,
  // and what is left out until then (amounts in yen, accounts under a year old).
  beta: "It was built from ChartMogul's own documentation and not yet tried with a real account.",
  category: "payments",
  publisher: "yougrow",
  switch: "CONNECTOR_CHARTMOGUL_ENABLED",
  connect: [
    {
      method: "token_fields",
      // No account field: the key belongs to one account, which the check names.
      fields: [
        {
          key: "apiKey",
          label: "API key",
          secret: true,
          help: "A key that can only read. YouGrow seals it and never shows it again.",
          pattern: "^[A-Za-z0-9_-]+$",
          minLength: 16,
          maxLength: 200,
        },
      ],
      auth: { field: "apiKey", scheme: "Basic" },
      permissions: [READ_ONLY],
      steps: [
        "Sign in to ChartMogul as someone who sees the revenue reports and will stay on the account. Their key stops working when they leave.",
        "Open Settings, Your Account, then API Keys.",
        "Add an API key and set its access level to Read-only, so the key can't change anything.",
        "Copy the key, paste it here and press Connect.",
      ],
    },
  ],
  api: {
    hosts: ["api.chartmogul.com"],
    // Far under ChartMogul's 40 requests a second: a deck's numbers take about 11.
    limits: {
      connection: { perMinute: 60, perHour: 900 },
      brand: { perMinute: 90, perHour: 1800 },
    },
    timeoutMs: 15_000,
    maxBytes: 512 * 1024,
  },
  verify: { method: "GET", url: `${API}/v1/account`, hook: "chartmogul.accountCheck" },
  shares: [
    {
      what: "Recurring revenue, paying customers, churn and net retention",
      detail: "totals by day or month in your account's currency, with churn and net retention by month only",
      direction: "read",
      where: "Read live when a deck, an update or Vizzy asks, and last month's when you connect or press Check. A deck or an update keeps only the totals it shows.",
      needs: [READ_ONLY],
    },
    {
      what: "Your account's id, name, currency and time zone",
      direction: "read",
      where: "Read when you connect and press Check, to name the connection, and with each read, to know the currency and the days.",
      needs: [READ_ONLY],
    },
    {
      what: "Your customers, subscriptions and invoices",
      direction: "never",
      where: "YouGrow never reads a customer, a subscription or an invoice, and never changes anything in ChartMogul.",
    },
  ],
  produces: [
    {
      stream: "recurring_daily",
      description: "Monthly and annual recurring revenue and paying customers as they stood at the end of each day, as ChartMogul counts them.",
      shape: "numbers",
      keys: ["day", "currency"],
      measures: ["mrr", "arr", "payingCustomers"],
      joins: { day: "day" },
      lagDays: 1,
      days: DAYS,
      personal: false,
      liveBy: ["day"],
    },
    // By month (CONNECTOR_MONTHS_ENABLED): the same at each month's end, with what only a month has.
    {
      stream: "recurring_monthly",
      description: "The same at the end of each whole month, with that month's customer churn and the net revenue retention of the 12 months to its end.",
      shape: "numbers",
      keys: ["day", "currency"],
      measures: ["mrr", "arr", "payingCustomers", "customerChurn", "netRevenueRetention"],
      joins: { day: "day" },
      lagDays: 1,
      days: MONTHS,
      personal: false,
      liveBy: ["month"],
      maxMonths: 13,
    },
  ],
  uses: ["vizzy.read", "signals.revenue"],
  hooks: { live: "chartmogul.metrics" },
  planNeeded: "Check in ChartMogul that your plan includes it and hasn't passed its limit, then connect again.",
  disconnect: "Disconnecting deletes the key YouGrow keeps. YouGrow doesn't cancel it in ChartMogul, so delete it there too, under Settings, Your Account, then API Keys. For a key someone else made, an Owner or Admin opens Settings, Security & Access, then Team API Keys.",
};
