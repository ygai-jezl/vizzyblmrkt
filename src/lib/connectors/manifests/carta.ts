import type { ConnectorManifestInput } from "../manifest";

/**
 * Carta, read from Carta's own remote MCP server by signing in at Carta (ADR-0046): the cap table
 * totals of one company a brand picks, as they stand now (equity.cap_table). Data only: this file is
 * the whole connector, and the one MCP engine (src/lib/connectors/mcp) runs it.
 *
 * From Carta's own docs (docs.carta.com, the Claude MCP setup, cap table and investor tools pages),
 * its server's OAuth metadata, and its own Claude plugin (github.com/carta/plugins,
 * plugins/carta-cap-table at a51a1dd), read on 16 Dec 2026. Nothing here has met a real account
 * yet, so the connector is in beta until the first brand that connects one confirms it:
 * - The server is https://mcp.app.carta.com/mcp. Its resource metadata names one authorization
 *   server, https://mcp.app.carta.com/ (with the slash), which takes PKCE S256, public clients and
 *   client metadata documents, and has a revocation endpoint. YouGrow asks for openid and
 *   read_mcp_companies only, never a readwrite_ scope.
 * - Every read goes through Carta's read_tool, which runs only commands Carta marks read only, as
 *   read_tool({ name, arguments }), with a fixed command from the short list below. YouGrow never
 *   calls call_tool (Carta's tool that changes data) and never a mutate, compute, stakeholder or
 *   certificate command: carta.test.ts fails on any of them.
 * - The company: list_accounts with detail full lists every account the login can see, ids such as
 *   corporation_pk:123 for a company with a cap table (funds and firms have other prefixes). The
 *   prefix comes off (idPrefix), and the bare id goes into every call as text, as Carta's own pages
 *   send it: corporation_id for most commands, company for share classes.
 * - Totals come as decimal strings (numbersAsText). Money comes as { amount, currency } in major
 *   units, so each row names its currency; a row with none has no figure, never a guess.
 * - Errors name a code (role_required, scope_required, not_found, throttled, internal_error). Where
 *   it sits in the error isn't settled, so error.code is tried, then code.
 * - Paths not settled by the source, for the first real connection to confirm: the error's code,
 *   the share class rows' fields, equity plans taking size, and the convertible notes summary's
 *   paths and currency. Each is listed in the pull request that added this file.
 */
const SERVER = "https://mcp.app.carta.com/mcp";

/** The company picked, as most of Carta's cap table commands take it. */
const COMPANY = { "arguments.corporation_id": "account" } as const;
/** Carta's lists: a `next` cursor sent back as `after`. */
const pages = (maxPages: number) => ({ arg: "arguments.after", next: "next", maxPages });
/** What a stream's days are, for people and agents. */
const AS_THEY_STAND = "Carta gives these as they stand now, so rows aren't cut to the days asked: each keeps its own date.";

// Typed rather than `satisfies`: its streams' keys differ, which a literal type can't hold in one list.
export const cartaManifest: ConnectorManifestInput = {
  schema: 1,
  id: "carta",
  name: "Carta",
  icon: { light: "/marks/connectors/carta/icon.svg", owner: "Carta" },
  // Carta's own app, where people see these figures (its production host, plugins/carta-investors/references/app-host.md).
  home: "https://app.carta.com/",
  summary: "Your company's cap table totals from Carta, such as fully diluted shares, the option pool and each round, read live when you ask.",
  // Nothing here has met a real Carta account yet: the first brand that connects one confirms the
  // paths noted above.
  beta: "It was built from Carta's own documentation and plugin, and not yet tried with a real account.",
  category: "fundraising",
  publisher: "yougrow",
  switch: "CONNECTOR_CARTA_ENABLED",
  // One company per brand: a co-admin's new sign in would add a second company, and reads by use would mix two cap tables.
  onePerBrand: true,
  connect: [
    {
      method: "mcp",
      url: SERVER,
      auth: {
        kind: "oauth",
        scopes: ["openid", "read_mcp_companies"],
        issuer: "https://mcp.app.carta.com/",
        // "summary" gives blank names, so the picker asks for "full"; only companies have a corporation_pk: id.
        // Unasked, Carta lists one page of at most 200 accounts, the rest only by a search
        // (carta-captable-home-build SKILL.md:336-339), so a longer list may leave some out.
        accounts: { tool: "list_accounts", args: { detail: "full" }, rows: "accounts", id: "id", idPrefix: "corporation_pk:", label: "name", noun: "company", cap: 200 },
        remove: "Disconnect asks Carta to end YouGrow's sign in. If Carta still shows YouGrow, ask Carta support to remove its access.",
      },
      // Proves the sign in can call Carta at all; the company is checked against list_accounts after,
      // then its fully diluted total is read, so Check now and a pick catch a login that can't read
      // the cap table at all.
      verify: { tool: "list_accounts", args: { detail: "summary" }, stream: "cap_totals" },
      // Carta finds a company by its id or a unique part of its name, so an id sent as text could
      // match another company's name ("101" in "Unit 101 Ltd"). Every cap table read names the
      // company it answered for (find-the-company.md:13): a read for another is refused.
      accountEcho: "meta.company.id",
      toolErrors: {
        code: ["error.code", "code"],
        // The login reads the company, but its access there can't see this read (an option pool, say).
        // Carta puts a missing scope in the same place: YouGrow always asks for the same scopes, so a
        // fresh token or a new sign in can't help, and nothing is retried (carta-start SKILL.md:130).
        // The connection stays well, and no token code is listed: a token Carta turns down is a 401.
        role: ["role_required", "scope_required"],
        rate: ["throttled"],
        server: ["internal_error"],
        // A company Carta finds more than one of for the id sent (carta-start SKILL.md:129), or a
        // not_found whose field is the company (find-the-company.md:20-22; a not_found on another
        // argument isn't about the company): the connection can't read its company, so it needs
        // attention. A refusal about the company argument's shape is the question refused.
        account: ["ambiguous"],
        accountField: { at: ["error.field", "field"], names: ["corporation_id", "company"], codes: ["not_found"] },
      },
      permissions: ["Read your companies"],
      steps: ["Press Sign in, sign in to Carta with a login that can see your company's cap table, and allow YouGrow on Carta's screen.", "Back here, pick the company this brand reads."],
    },
  ],
  api: {
    hosts: ["mcp.app.carta.com"],
    // Every request counts: a read is 3 requests (initialize, initialized, the call), one more for
    // each further call or page in the same read, plus a close when a session is named, so the
    // whole cap table read together is about 10. Carta documents limits for its REST API (10 a
    // second, 300 a minute) and none for its MCP server, so these stay well under the REST ones.
    // To confirm on the first real connection.
    limits: {
      connection: { perMinute: 120, perHour: 1800 },
      brand: { perMinute: 120, perHour: 1800 },
    },
    // Carta warns that large companies' reads can be slow.
    timeoutMs: 20_000,
    maxBytes: 512 * 1024,
  },
  verify: { method: "POST", url: SERVER, hook: "mcp.verify" },
  shares: [
    {
      what: "Your company's cap table totals",
      detail: "fully diluted shares, share classes, the option pool, 409A values, rounds, SAFEs and notes",
      direction: "read",
      where: "Read live when you ask, and not stored. What Vizzy reads stays in that chat's history for as long as your Vizzy chats are kept.",
      needs: ["openid", "read_mcp_companies", "Read your companies"],
    },
    {
      what: "Your cap table's current figures, to check what Vizzy writes for your raise",
      detail: "read even when no one may read Carta in chat, so a number from your cap table stays out of decks, updates, FAQ answers and room answers",
      direction: "read",
      where: "Kept in this server's memory for about a minute, never stored. Only whether a number matched is used, never the figure.",
      needs: ["read_mcp_companies"],
    },
    {
      what: "The companies your Carta login can see, so you can pick the one this brand reads",
      direction: "read",
      where: "Listed while you pick. Only the company you pick is kept, by its Carta id and name.",
      needs: ["read_mcp_companies"],
    },
    {
      what: "Never reads named shareholders or their holdings. Never issues equity, approves anything or sends email.",
      direction: "never",
      where: "YouGrow calls only Carta's read tool, with a fixed list of cap table totals, and never one that changes data. No class, plan or round name is read.",
    },
  ],
  produces: [
    {
      stream: "cap_totals",
      description: "The company's fully diluted shares, across the whole cap table, as Carta counts them now.",
      shape: "numbers",
      keys: ["asOf"],
      measures: ["capFullyDiluted"],
      joins: { asOf: "day" },
      lagDays: 0,
      days: AS_THEY_STAND,
      personal: false,
      liveBy: ["day"],
      mcp: {
        tool: "read_tool",
        // One row of the list is enough: its summary covers every page.
        args: { name: "cap_table__list__ownership", "arguments.size": 1 },
        fill: COMPANY,
        oneRow: true,
        rows: "$",
        numbersAsText: true,
        keys: { asOf: "meta.as_of" },
        measures: { capFullyDiluted: "summary.total_fully_diluted" },
      },
    },
    {
      stream: "share_classes",
      description: "Each share class by its Carta id, with its stock type and the shares it may issue. Its name isn't read.",
      shape: "numbers",
      keys: ["approved", "classId", "stockType"],
      measures: ["capAuthorizedShares"],
      joins: { approved: "day" },
      lagDays: 0,
      days: AS_THEY_STAND,
      personal: false,
      liveBy: ["day"],
      mcp: {
        tool: "read_tool",
        args: { name: "cap_table__list__share_classes" },
        // Carta's share class commands take the company as company, not corporation_id.
        fill: { "arguments.company": "account" },
        cursor: pages(2),
        rows: "results",
        numbersAsText: true,
        // A class is its Carta id (carta-share-classes SKILL.md:99), never its name, which the company writes and could name a person.
        keys: { approved: "board_approval_date", classId: "id", stockType: "stock_type" },
        measures: { capAuthorizedShares: "authorized_quantity" },
      },
    },
    {
      stream: "option_pool",
      description: "Each top equity plan by its Carta id, never its name: shares reserved, shares still free to award and the day it expires. Sub plans aren't listed.",
      shape: "numbers",
      keys: ["expires", "planId"],
      measures: ["capPoolReserved", "capPoolAvailable"],
      joins: { expires: "day" },
      lagDays: 0,
      days: "Carta gives these as they stand now, so rows aren't cut to the days asked. Each plan is dated by the day it expires, or has no date.",
      personal: false,
      liveBy: ["day"],
      mcp: {
        tool: "read_tool",
        args: { name: "cap_table__list__equity_plans", "arguments.size": 100 },
        fill: COMPANY,
        cursor: pages(2),
        rows: "results",
        // A sub plan (a sub-pool) reserves shares from its parent's, so only top plans are read and the pool adds up (carta-equity-plans plan-changes.md:42-43).
        without: "parent_plan_id",
        numbersAsText: true,
        // A plan is its Carta id (carta-equity-plans SKILL.md:110), never its name, which the company writes.
        keys: { expires: "expiration_date", planId: "equity_plan_id" },
        measures: { capPoolReserved: "reserved_quantity", capPoolAvailable: "available_quantity" },
      },
    },
    {
      stream: "valuations",
      description: "Each valuation's price per share, such as a 409A, with the day it took effect, its kind and whether it is still in force.",
      shape: "numbers",
      keys: ["effective", "currency", "source", "priceType", "status"],
      measures: ["capFmvPerShare"],
      joins: { effective: "day" },
      lagDays: 0,
      days: AS_THEY_STAND,
      personal: false,
      liveBy: ["day"],
      mcp: {
        tool: "read_tool",
        args: { name: "cap_table__list__valuations", "arguments.size": 100 },
        fill: COMPANY,
        cursor: pages(2),
        rows: "results",
        numbersAsText: true,
        currency: "currency",
        // The share class it prices is only given by name, so it isn't read: a valuation is its day, kind and status.
        keys: { effective: "effective_date", currency: "price.currency", source: "source", priceType: "price_type", status: "status" },
        measures: { capFmvPerShare: "price.amount" },
      },
    },
    {
      stream: "rounds",
      description: "Each round, priced or a block of SAFEs or notes, with the day it closed and the cash it raised. Neither its name nor any investor is read.",
      shape: "numbers",
      keys: ["closed", "kind", "currency"],
      measures: ["capCashRaised", "capCashRaisedEntries"],
      joins: { closed: "day" },
      lagDays: 0,
      days: AS_THEY_STAND,
      personal: false,
      liveBy: ["day"],
      mcp: {
        tool: "read_tool",
        args: { name: "cap_table__list__financings", "arguments.size": 100 },
        fill: COMPANY,
        cursor: pages(5),
        rows: "results",
        numbersAsText: true,
        currency: "currency",
        // Cash raised is a list, one amount for each currency: the first is read, and how many entries
        // there are (a path that names a list counts its items; anything else is read as a number, so
        // a number, or text of one such as "3", gives that number, and anything else none), so a round
        // raised in two currencies says so. It counts entries: the same currency twice is 2.
        // A round is its kind (share_class, a priced round, or note_block, SAFEs or notes: carta-round-history
        // SKILL.md:76) and the day it closed, never its name, which the company writes and could name a person.
        keys: { closed: "closing_date", kind: "kind", currency: "cash_raised.0.currency" },
        measures: { capCashRaised: "cash_raised.0.amount", capCashRaisedEntries: "cash_raised" },
      },
    },
    {
      stream: "round_values",
      description: "Each priced round's post money valuation, with the day it closed. Neither its name nor any investor is read.",
      shape: "numbers",
      keys: ["closed", "kind", "currency"],
      measures: ["capPostMoney"],
      joins: { closed: "day" },
      lagDays: 0,
      days: AS_THEY_STAND,
      personal: false,
      liveBy: ["day"],
      mcp: {
        tool: "read_tool",
        args: { name: "cap_table__list__financings", "arguments.size": 100 },
        fill: COMPANY,
        cursor: pages(5),
        rows: "results",
        numbersAsText: true,
        // Post money names its own currency, which can differ from the cash raised's.
        currency: "currency",
        keys: { closed: "closing_date", kind: "kind", currency: "post_money.currency" },
        measures: { capPostMoney: "post_money.amount" },
      },
    },
    {
      stream: "convertibles",
      description: "The company's SAFEs and convertible notes in total: how much was invested, how much note debt is still owed, and how many SAFEs.",
      shape: "numbers",
      keys: ["asOf", "currency"],
      measures: ["capConvertiblesInvested", "capNotesOutstanding", "capSafeCount"],
      joins: { asOf: "day" },
      lagDays: 0,
      days: AS_THEY_STAND,
      personal: false,
      liveBy: ["day"],
      mcp: {
        tool: "read_tool",
        // The summary only: the full detail names each instrument's investor.
        args: { name: "cap_table__get__convertible_notes", "arguments.detail": "summary" },
        fill: COMPANY,
        oneRow: true,
        rows: "$",
        numbersAsText: true,
        currency: "currency",
        keys: { asOf: "meta.as_of", currency: "summary.currency" },
        measures: { capConvertiblesInvested: "summary.total_dollar_amount", capNotesOutstanding: "summary.maturity.total_outstanding_debt", capSafeCount: "summary.by_type.SAFE" },
      },
    },
  ],
  uses: ["vizzy.read", "equity.cap_table"],
  hooks: { live: "mcp.live", accounts: "mcp.accounts" },
  disconnect: "Disconnecting deletes the sign in YouGrow keeps and asks Carta to end it. Figures Vizzy read stay in those chats' history for as long as your Vizzy chats are kept.",
};
