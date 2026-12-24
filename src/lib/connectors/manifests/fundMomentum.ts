import type { ConnectorManifestInput } from "../manifest";

/**
 * Fund Momentum, asked for venture funds by stage, sector, place and latest close through its own
 * remote MCP server, with a key from the brand's own Fund Momentum account (ADR-0051). It is the
 * first connector that finds investors (investors.find): it gives firms, never numbers, and only
 * when an admin searches. Data only: this file is the whole connector, and the one MCP engine
 * (src/lib/connectors/mcp) runs it.
 *
 * From Fund Momentum's own tool list and its answers to the free trial that needs no key, read on
 * 24 Dec 2026. No search has been made with a real account's key yet.
 * - The server is https://fundmomentum.vc/_api/mcp, signed in with an API key as a bearer token.
 * - Two tools only, and both only read: search_funds and get_usage, which is free and never counts
 *   against the plan. Never called: request_warm_intro (a paid introduction), send_feedback (it
 *   writes), search_lps and check_lp_coverage (the people and firms that back funds), get_fund (it
 *   uses up a second allowance), and the rest, which paid plans open.
 * - Keys come in kinds, named by get_usage's tier: free, starter, pro and enterprise count searches
 *   against a plan, and agent pays for every fund a search returns. An agent key is refused, and so
 *   is a kind nobody has listed here, before anything is saved and before every search (keyKind).
 * - A bad key is an answer, not a 401: its reason is in the result's _meta.error_reason, or in the
 *   data of a JSON-RPC error (toolErrors). Reads used up are a reason too, for the plan or the day.
 * - A free account gives 300 searches a month and 10 funds a search, so a search asks for 10. The
 *   answer says how many match in all (matched) and whether some were left out (truncated).
 * - country is the country's full English name, not an ISO code. A last close is often not known.
 *   fundSizeKind is raised, target or unknown, and lastCloseType is worded only for the two values
 *   seen, so another one shows as a day with no kind.
 * - Fund Momentum names no account in any answer, so a brand connects one, and the connection's
 *   account is the connector's id.
 * - A free account may make 20 calls a minute. Every request counts here, and a search is 4 of them
 *   (initialize, initialized, get_usage, search_funds) and a close when a session is named.
 */
const SERVER = "https://fundmomentum.vc/_api/mcp";

const STAGES = [
  { value: "pre_seed", label: "Pre-seed" },
  { value: "seed", label: "Seed" },
  { value: "series_a", label: "Series A" },
  { value: "series_b", label: "Series B" },
  { value: "series_c", label: "Series C" },
  { value: "late_stage", label: "Late stage" },
  { value: "growth", label: "Growth" },
];

/** Fund Momentum's industries, every one its search takes, in the order of their words. */
const SECTORS = [
  { value: "agritech", label: "Agriculture technology" },
  { value: "ai_ml", label: "AI and machine learning" },
  { value: "biotech", label: "Biotech" },
  { value: "built_environment", label: "Built environment" },
  { value: "carbon_removal", label: "Carbon removal" },
  { value: "circular_economy", label: "Circular economy" },
  { value: "climate_sustainability", label: "Climate and sustainability" },
  { value: "cloud_devops", label: "Cloud and DevOps" },
  { value: "consumer_commerce", label: "Consumer commerce" },
  { value: "creator_economy", label: "Creator economy" },
  { value: "cybersecurity", label: "Cybersecurity" },
  { value: "data_infrastructure", label: "Data infrastructure" },
  { value: "deep_tech", label: "Deep tech" },
  { value: "defense", label: "Defence" },
  { value: "developer_tools", label: "Developer tools" },
  { value: "diagnostics", label: "Diagnostics" },
  { value: "digital_banking", label: "Digital banking" },
  { value: "digital_education_consumer", label: "Digital education" },
  { value: "digital_health", label: "Digital health" },
  { value: "digital_infrastructure", label: "Digital infrastructure" },
  { value: "ecommerce", label: "E-commerce" },
  { value: "evs_charging", label: "Electric vehicles and charging" },
  { value: "energy_tech", label: "Energy" },
  { value: "enterprise_software", label: "Enterprise software" },
  { value: "fashion_tech", label: "Fashion" },
  { value: "fem_tech", label: "Femtech" },
  { value: "fintech", label: "Fintech" },
  { value: "food_beverage", label: "Food and drink" },
  { value: "food_tech", label: "Food technology" },
  { value: "gaming", label: "Gaming" },
  { value: "infrastructure_tech", label: "Infrastructure technology" },
  { value: "insur_tech", label: "Insurance" },
  { value: "iot", label: "Internet of things" },
  { value: "manufacturing", label: "Manufacturing" },
  { value: "marketplaces", label: "Marketplaces" },
  { value: "med_tech", label: "Medical devices and medtech" },
  { value: "mental_health", label: "Mental health" },
  { value: "mobility_transport", label: "Mobility and transport" },
  { value: "payments_embedded_finance", label: "Payments and embedded finance" },
  { value: "private_markets", label: "Private markets" },
  { value: "prop_tech", label: "Property technology" },
  { value: "robotics_automation", label: "Robotics and automation" },
  { value: "saas", label: "SaaS" },
  { value: "semiconductors", label: "Semiconductors" },
  { value: "space", label: "Space" },
  { value: "supply_chain", label: "Supply chain" },
  { value: "therapeutics", label: "Therapeutics" },
  { value: "travel_tech", label: "Travel" },
  { value: "vertical_saas", label: "Vertical SaaS" },
  { value: "water_tech", label: "Water" },
  { value: "wealth_tech", label: "Wealth management" },
  { value: "web3_finance", label: "Web3 finance" },
  { value: "web3_infrastructure", label: "Web3 infrastructure" },
  { value: "wellness_lifestyle", label: "Wellness and lifestyle" },
];

const REGIONS = [
  { value: "DACH", label: "Germany, Austria, Switzerland" },
  { value: "EU", label: "European Union" },
  { value: "Nordics", label: "Nordics" },
  { value: "UK", label: "United Kingdom" },
  { value: "US", label: "United States" },
];

/** What get_usage calls a key that searches within a plan. */
const KEY = "Normal API key";

export const fundMomentumManifest: ConnectorManifestInput = {
  schema: 1,
  id: "fund-momentum",
  name: "Fund Momentum",
  initials: "FM",
  icon: { light: "/marks/connectors/fund-momentum/icon.svg", owner: "Fund Momentum" },
  summary: "Venture funds by stage, sector, place and latest close.",
  category: "fundraising",
  publisher: "yougrow",
  switch: "CONNECTOR_FUND_MOMENTUM_ENABLED",
  connect: [
    {
      method: "mcp",
      url: SERVER,
      auth: {
        kind: "bearer",
        // What a key looks like isn't documented, so any plain characters with no spaces are tried, and
        // checked. One with a hidden character, as some pages paste, is refused before it is sent.
        field: { key: "apiKey", label: "API key", secret: true, help: "YouGrow seals it and never shows it again.", pattern: "^[!-~]+$", minLength: 8, maxLength: 500 },
      },
      verify: {
        tool: "get_usage",
        keyKind: {
          at: "tier",
          allow: ["free", "starter", "pro", "enterprise"],
          refuse: ["agent"],
          words: "This is an agent key, which charges for every fund in a search. Create a normal API key in your Fund Momentum account and paste that instead.",
        },
      },
      toolErrors: {
        meta: "error_reason",
        data: "error_reason",
        token: ["invalid_key", "missing_key"],
        quota: ["pull_quota_exceeded", "anon_quota_exceeded"],
      },
      permissions: [KEY],
      steps: ["Make a free account at fundmomentum.vc.", "Create an API key there, not an agent key.", "Paste it here."],
    },
  ],
  api: {
    hosts: ["fundmomentum.vc"],
    limits: {
      connection: { perMinute: 20, perHour: 300 },
      brand: { perMinute: 20, perHour: 300 },
    },
    timeoutMs: 15_000,
    maxBytes: 512 * 1024,
  },
  verify: { method: "POST", url: SERVER, hook: "mcp.verify" },
  shares: [
    {
      what: "Venture funds that match the filters you pick",
      detail: "Name, website, country, stages, sectors, fund size, latest close and page",
      direction: "read",
      where: "Shown when you search. Searching keeps nothing.",
      needs: [KEY],
    },
    {
      what: "How many of your searches this month are used",
      direction: "read",
      where: "Read before each search, so none is sent once they are used up.",
      needs: [KEY],
    },
    {
      what: "Your people, companies, deck or raise",
      direction: "never",
      where: "YouGrow sends only your key and the filters you pick, never your people, companies, deck or raise.",
    },
    {
      what: "Intros, fund backers or purchases",
      direction: "never",
      where: "YouGrow never asks for an intro, reads the list of fund backers, or buys anything.",
    },
  ],
  produces: [
    {
      stream: "funds",
      description: "Venture funds that match the filters picked: where each is, what it invests in, its size and its latest close.",
      shape: "firms",
      keys: ["name", "website"],
      measures: [],
      joins: { website: "company" },
      lagDays: 0,
      personal: false,
      liveBy: [],
      find: {
        tool: "search_funds",
        limit: { arg: "limit", max: 10 },
        filters: {
          stage: { arg: "stage", choices: STAGES },
          sector: { arg: "industry", choices: SECTORS },
          country: { arg: "country" },
          region: { arg: "region", choices: REGIONS },
          closedSince: { arg: "closed_since" },
        },
        rows: "results",
        matched: "matched",
        more: "truncated",
        firm: {
          name: "name",
          website: "website",
          country: "country",
          stages: "fundingStages",
          sectors: "industries",
          size: "fundSize",
          sizeKind: "fundSizeKind",
          lastClose: "lastCloseDate",
          closeKind: "lastCloseType",
          profile: "url",
        },
        sizeKinds: { raised: "Raised", target: "Target" },
        closeKinds: { first: "First close", closed_unspecified: "Close" },
        suggest: "A free account is enough.",
        usage: { tool: "get_usage", used: "calls_used", limit: "calls_limit", left: "calls_remaining", resetsAt: "resets_at", inMeta: true },
      },
    },
  ],
  uses: ["investors.find"],
  hooks: { find: "mcp.find" },
  disconnect: "Delete the key in your Fund Momentum account too.",
};
