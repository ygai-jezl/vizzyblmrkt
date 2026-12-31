import { isRuleOfferOn } from "@/lib/loops/picks/flags";
import { isPlansEnabled } from "@/lib/plans/flags";

/**
 * Connected data switches (Connectors 1, ADR-0011). Each is on only when it is exactly "true".
 * With CONNECTORS_ENABLED off every connector route answers 404, nothing calls a provider, and
 * sealed tokens stay sealed in data_connections, working again when it is turned back on.
 */

/** The connector core: the routes, the connection records and every call to a provider. */
export function isConnectorsEnabled(): boolean {
  return process.env.CONNECTORS_ENABLED === "true";
}

/**
 * The Browse, Listing and Connected views (built into the page, so it needs a new build to
 * change). Needs CONNECTORS_ENABLED for anything behind them to answer.
 */
export function isConnectorsScreenEnabled(): boolean {
  return process.env.NEXT_PUBLIC_CONNECTORS_ENABLED === "true";
}

/** Cloudflare in the catalogue, with an API token. Needs CONNECTORS_ENABLED. */
export function isCloudflareConnectorEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_CLOUDFLARE_ENABLED === "true";
}

/**
 * The MCP way to connect (ADR-0019): a connector whose manifest connects to its vendor's own MCP
 * server, with a pasted key, run by the one MCP engine. Needs CONNECTORS_ENABLED. Off, no MCP
 * connector is offered, whatever its own switch says, and nothing calls an MCP server.
 */
export function isMcpConnectorsEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_MCP_ENABLED === "true";
}

/**
 * Signing in to a vendor's MCP server with OAuth instead of pasting its key (ADR-0046): discovery
 * from the server's own metadata, a client of this copy's own (registered ahead, a client metadata
 * document, or registered on the spot), the sign in, refresh and revoke. Needs CONNECTOR_MCP_ENABLED.
 * Off, no connector whose MCP server signs in this way is offered, its routes refuse, a connection
 * already made reads nothing, and the client metadata document answers 404.
 */
export function isMcpOAuthEnabled(): boolean {
  return isMcpConnectorsEnabled() && process.env.CONNECTOR_MCP_OAUTH_ENABLED === "true";
}

/**
 * Vizzybl, an AI answers tool, read from its own MCP server with an API key (ADR-0019). Needs
 * CONNECTORS_ENABLED here, and CONNECTOR_MCP_ENABLED before its way to connect is ready, so it is
 * listed only with both.
 */
export function isVizzyblConnectorEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_VIZZYBL_ENABLED === "true";
}

/**
 * Stripe, read from Stripe's own MCP server with an agent API key (ADR-0019): recurring revenue,
 * paying subscribers and payments taken, for the Raise kit's decks and Vizzy. Needs
 * CONNECTORS_ENABLED here, and CONNECTOR_MCP_ENABLED for its way to connect, so it is listed only
 * with both.
 */
export function isStripeConnectorEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_STRIPE_ENABLED === "true";
}

/**
 * ChartMogul, a subscription analytics tool, read from its own API with a Read-only key (ADR-0053):
 * recurring revenue, paying customers, churn and net retention, for the Raise kit's decks and Vizzy.
 * Needs CONNECTORS_ENABLED; its months, and with them churn and net retention, also need
 * CONNECTOR_MONTHS_ENABLED.
 */
export function isChartMogulConnectorEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_CHARTMOGUL_ENABLED === "true";
}

/**
 * Personal data from connectors: streams about people (who opened a shared link, matched to people
 * already in the brand by email, the email then dropped), and the shares lines that say so. A
 * deployment turns it on once its own privacy notice and data processing agreement name the data.
 * Needs CONNECTORS_ENABLED. Off, a connector with a personal stream still connects and gives its
 * other streams; only its personal streams and their lines are held back.
 */
export function isConnectorPersonalDataEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_PERSONAL_DATA_ENABLED === "true";
}

/**
 * Papermark, read from Papermark's own MCP server with a Read Only API token (ADR-0019): its share
 * links with their views, viewers and time spent, and, with CONNECTOR_PERSONAL_DATA_ENABLED, who in
 * the brand opened each link. Needs CONNECTORS_ENABLED here, and CONNECTOR_MCP_ENABLED for its way
 * to connect, so it is listed only with both.
 */
export function isPapermarkConnectorEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_PAPERMARK_ENABLED === "true";
}

/**
 * Carta, read from Carta's own MCP server by signing in at Carta (ADR-0046): the cap table totals of
 * the company a brand picks, as they stand now, never a holder by name (equity.cap_table). Needs
 * CONNECTORS_ENABLED here, and CONNECTOR_MCP_ENABLED with CONNECTOR_MCP_OAUTH_ENABLED for its way to
 * connect, so it is listed only with all three.
 */
export function isCartaConnectorEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_CARTA_ENABLED === "true";
}

/**
 * Finding investors through a connected tool (investors.find, ADR-0051): a connector whose stream
 * lists venture firms by the filters a person picks. Needs CONNECTORS_ENABLED. Off, no such stream is
 * offered, so a connector that gives nothing else isn't listed, whatever its own switch says, and
 * nothing asks it anything.
 */
export function isConnectorInvestorsEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_INVESTORS_ENABLED === "true";
}

/**
 * Fund Momentum, read from Fund Momentum's own MCP server with a normal API key (ADR-0019): venture
 * funds by stage, sector, place and latest close. Needs CONNECTORS_ENABLED here, CONNECTOR_MCP_ENABLED
 * for its way to connect and CONNECTOR_INVESTORS_ENABLED for what it gives, so it is listed only with
 * all three.
 */
export function isFundMomentumConnectorEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_FUND_MOMENTUM_ENABLED === "true";
}

/**
 * Month by month reads (Raise next, piece 3a): a live read grouped by whole months, up to 13 of
 * them, for a stream whose provider counts by month (Stripe's monthly recurring revenue, paying
 * subscribers and payments, for a lender's 12 months). Needs CONNECTORS_ENABLED. Off, no stream read
 * by month is offered, a deck's tool numbers reach 3 whole months as before, and nothing else
 * changes: every other read keeps its days.
 */
export function isConnectorMonthsEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_MONTHS_ENABLED === "true";
}

/**
 * Google Drive and Slides in the catalogue (Google Drive plan, piece 5a): a files connector, by
 * signing in with Google with drive.file only. People pick their own files in Google's Picker.
 * Needs CONNECTORS_ENABLED and a Google sign in client;
 * the Picker also needs CONNECTOR_GOOGLE_PICKER_KEY and CONNECTOR_GOOGLE_PROJECT_NUMBER.
 */
export function isGoogleDriveConnectorEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_GOOGLE_DRIVE_ENABLED === "true";
}

/**
 * Google Search Console in the catalogue (Connectors 1b). Needs CONNECTORS_ENABLED, and a Google
 * sign in client (CONNECTOR_GOOGLE_CLIENT_ID and its secret) before Sign in with Google is offered.
 */
export function isSearchConsoleConnectorEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_SEARCH_CONSOLE_ENABLED === "true";
}

/**
 * Google Analytics 4 in the catalogue (Connectors 1c). Needs CONNECTORS_ENABLED, and the identities
 * project (CONNECTORS_IDENTITIES_PROJECT) or, with CONNECTOR_GA4_SIGNIN_ENABLED, a Google sign in
 * client, for one way to connect.
 */
export function isGa4ConnectorEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_GA4_ENABLED === "true";
}

/**
 * One action at a time from Google Analytics 4, by the name the site gives it, with the tagged link or
 * page that brought it (ADR-0064), for a brand's one number. Needs Google Analytics itself
 * (CONNECTOR_GA4_ENABLED). Off, its stream isn't offered, so nothing asks Google for it.
 */
export function isGa4ActionsEnabled(): boolean {
  return isGa4ConnectorEnabled() && process.env.CONNECTOR_GA4_ACTIONS_ENABLED === "true";
}

/**
 * Google Analytics 4 by Sign in with Google (needs CONNECTOR_GA4_ENABLED and the Google client).
 * Its scope, analytics.readonly, is one Google treats as sensitive: until Google has reviewed the
 * app, its sign in screen warns that the app isn't verified and the app is capped at 100 users,
 * so Sign in stays off while GA4 by share access goes on.
 */
export function isGa4SignInEnabled(): boolean {
  return process.env.CONNECTOR_GA4_SIGNIN_ENABLED === "true";
}

/**
 * Vizzy reading connected data: the routes under /api/agent/connectors that its list_connections
 * and read_connected_live tools call. Needs CONNECTORS_ENABLED; off, they answer 503 as the results
 * routes do. Vizzy still reads only connections an admin let it read.
 */
export function isConnectorsChatEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTORS_CHAT_ENABLED === "true";
}

/**
 * Disconnect, and the operator purge, also revoke a Google sign in at Google. Off: they delete the
 * tokens YouGrow keeps and leave the grant at Google. Its own switch because Google's revoke ends
 * every grant that Google account gave this copy's app, so it can cut off another brand that the
 * same Google account connected (the problem ADR-0006 found with X).
 */
export function isGoogleRevokeEnabled(): boolean {
  return process.env.CONNECTOR_GOOGLE_REVOKE_ENABLED === "true";
}

/**
 * Collected numbers (Connectors 2, ADR-0012): every connected Search Console site, Google
 * Analytics property and Cloudflare zone collected once a day into metric snapshots, kept 90 days;
 * the Review row for a data source that needs someone, and the Connected view's Collected column.
 * Needs CONNECTORS_ENABLED. Off, nothing new is collected and those screens look as before; what
 * was collected leaves through its time to live. Erasing never depends on it: Disconnect, Change
 * property, the purge and the lane's erase retries run whenever CONNECTORS_ENABLED is on.
 */
export function isConnectorsCollectEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTORS_COLLECT_ENABLED === "true";
}

/**
 * Search Console searches in brand search (Connectors 2, ADR-0013): each Search Console
 * connection's top 200 searches over 28 days, with their numbers, as one research source, found
 * only by viewers who may read that connection. Needs collected numbers (CONNECTORS_COLLECT_ENABLED);
 * the index itself needs SEARCH_INDEX_ENABLED and the brand's brand_search access. Off, the feeder
 * lists none, so the next sweep removes them, and searches hide them at once. Removing them on
 * Disconnect, Change property and the purge never depends on it.
 */
export function isConnectorsSearchTextEnabled(): boolean {
  return isConnectorsCollectEnabled() && process.env.CONNECTORS_SEARCH_TEXT_ENABLED === "true";
}

/**
 * Vizzy reading collected numbers: POST /api/agent/connectors/numbers, which its
 * get_connected_numbers tool calls (Connectors 2, ADR-0012). No switch of its own: it needs Vizzy
 * reading connected data (CONNECTORS_CHAT_ENABLED) and collected numbers (CONNECTORS_COLLECT_ENABLED),
 * and answers 503 while either is off, as the results routes do.
 */
export function isConnectorsNumbersEnabled(): boolean {
  return isConnectorsChatEnabled() && isConnectorsCollectEnabled();
}

/**
 * What collected numbers suggest (Connectors 2 group 4, ADR-0012): rising searches, pages losing
 * clicks and brand map questions just off Google's first page, from Search Console's final days,
 * as proposed brand map questions, Review suggestions with Plan an article and Dismiss, Search
 * Console lines in Next up and the context pack, and Vizzy's get_number_suggestions. Only
 * connections both members and Vizzy may read feed it. Needs collected numbers
 * (CONNECTORS_COLLECT_ENABLED) and the agent action indexes READY; never BRAND_SIGNALS_ENABLED
 * (decision 36). Off, detection stops and every one of those hides; open suggestions still expire
 * within 30 days, as the lane's housekeeping runs whenever CONNECTORS_ENABLED is on.
 */
export function isConnectorSignalsEnabled(): boolean {
  return isConnectorsCollectEnabled() && process.env.CONNECTOR_SIGNALS_ENABLED === "true";
}

/**
 * A brand's own cut offs for those suggestions (Work task 53, ADR-0060): when what a team used and
 * dismissed says so, Review offers admins another number for one of the rules, and one they accept
 * holds back most of the smaller ones. Needs suggestions on, picks and rules' results kept
 * (isRuleOfferOn). Off, YouGrow's own numbers for every brand, and nothing is offered.
 */
export function isSignalCutoffLearningEnabled(): boolean {
  return isConnectorSignalsEnabled() && isRuleOfferOn("SIGNAL_CUTOFF_LEARNING_ENABLED");
}

/**
 * Next up reads AI answers (signals.ai_answers, ADR-0019): a candidate question close in wording
 * to a prompt an AI answers tool monitors gets a line saying how many engines answer it and how
 * often the brand and its competitors are named, from connections both members and Vizzy may
 * read. Needs CONNECTORS_ENABLED; it reads a kind of data, so it needs no vendor's switch of its
 * own beyond the connector's. Off, Next up says nothing about AI answers.
 */
export function isAiAnswersPlanningEnabled(): boolean {
  return isConnectorsEnabled() && process.env.CONNECTOR_AI_ANSWERS_ENABLED === "true";
}

/**
 * Organisations share connections (Connectors 3, ADR-0015): an organisation's owners connect once
 * and give each of its brands one part (a site, a property or a zone). Needs CONNECTORS_ENABLED
 * and PLANS_ENABLED (organisations count only with plans on). Off, the Shared connections section
 * is hidden and every part reads nothing, live or collected, and the lane skips parts quietly;
 * nothing is ended for it. Housekeeping for brands that left, the repairs of half done gives and
 * take backs, and the organisation purge run whatever it says.
 */
export function isConnectorsSharingEnabled(): boolean {
  return isConnectorsEnabled() && isPlansEnabled() && process.env.CONNECTORS_SHARING_ENABLED === "true";
}
