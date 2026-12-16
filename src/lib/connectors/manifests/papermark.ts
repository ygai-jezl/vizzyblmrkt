import type { ConnectorManifestInput } from "../manifest";

/**
 * Papermark, read from Papermark's own remote MCP server with a Read Only API token (ADR-0019):
 * the share links a founder sent investors, how often and how long each was opened, and, while
 * this copy reads personal data from connectors (CONNECTOR_PERSONAL_DATA_ENABLED), who in the
 * brand opened each one (room.views). Data only: this file is the whole connector, and the one MCP
 * engine (src/lib/connectors/mcp) runs it.
 *
 * From Papermark's own docs (papermark.com/docs, the MCP tools page and its OpenAPI file), read on
 * 15 Dec 2026. Papermark's API needs a paid plan, so the first brand that connects a real account
 * confirms them (the connector is in beta until then):
 * - The server is https://mcp.papermark.com/mcp, signed in with a team's API token (pm_live_...)
 *   as a bearer token. Tool results mirror the REST API field for field. A tool the token's scopes
 *   don't cover answers with Papermark's error envelope, { error: { code, message } }, codes such
 *   as unauthorized, forbidden, plan_restriction and rate_limit_exceeded (toolErrors). The server
 *   lists its write tools too (create_, update_, delete_, upload_ and reply_ ones): YouGrow never
 *   calls them, and a Read Only token can't use them.
 * - Reads only, through four tools: list_links (limit up to 100, cursor), get_link_analytics
 *   (link_id; since and until in Unix milliseconds, 30 days back by default, so since is fixed at
 *   1 for a link's whole life), list_link_views (link_id, limit, cursor; newest first) and
 *   get_view_analytics (view_id). Lists come as { data, next_cursor }.
 * - Papermark names no team in any answer, so the connection's account is the connector's id and a
 *   brand connects one Papermark team.
 * - A data room link has no link totals (get_link_analytics answers 404 for one): the Room reads
 *   totals for document links only.
 * - A view names its viewer by email where the link asked for one, or none. The email is matched to
 *   a person already in the brand on the server and dropped (src/lib/connectors/people.ts); anyone
 *   else is only counted. Answers to a link's own form (custom_field_responses), locations and
 *   devices come in Papermark's answers but are never mapped to a row, kept or shown.
 * - Limits: under Papermark's 60 calls a minute, and its analytics tools have a tighter limit of
 *   their own. A list is 3 requests and one more for each further page; time on a view costs one
 *   call per view, so only each person's latest view is timed, up to 10 a read.
 */
const SERVER = "https://mcp.papermark.com/mcp";

/** Papermark's lists: up to 5 pages of 100, through next_cursor, so a read lists up to 500. */
const PAGES = { arg: "cursor", next: "next_cursor", maxPages: 5 };

// Typed rather than `satisfies`: its streams' keys differ, which a literal type can't hold in one list.
export const papermarkManifest: ConnectorManifestInput = {
  schema: 1,
  id: "papermark",
  name: "Papermark",
  initials: "PM",
  icon: { light: "/marks/connectors/papermark/icon.svg", owner: "Papermark" },
  summary: "Your Papermark share links, with how often and how long each was opened, read live when you ask.",
  planNeeded: "Papermark's Business or Data Rooms plan includes it.",
  // Papermark's API needs a paid plan, so nothing here has met a real account yet: the first brand
  // that connects one confirms the tool names, arguments and result paths noted above.
  beta: "It was built from Papermark's own documentation and not yet tried with a real account.",
  category: "fundraising",
  publisher: "yougrow",
  switch: "CONNECTOR_PAPERMARK_ENABLED",
  connect: [
    {
      method: "mcp",
      url: SERVER,
      auth: {
        kind: "bearer",
        field: {
          key: "apiToken",
          label: "API token",
          secret: true,
          help: "A token made with the Read Only preset. YouGrow seals it and never shows it again.",
          pattern: "^pm_live_\\S+$",
          minLength: 20,
          maxLength: 255,
        },
      },
      verify: { tool: "list_links", args: { limit: 1 } },
      // A link that isn't there (deleted, or a data room link, which has no totals) is item_not_found: the connection stays well.
      // A token that can also write can't be told apart: Papermark's tools name no scopes, and a write
      // tool answers forbidden only when called, which YouGrow never does. The steps ask for Read Only.
      toolErrors: {
        code: "error.code",
        plan: ["plan_restriction"],
        token: ["unauthorized", "forbidden"],
        rate: ["rate_limit_exceeded"],
        missing: ["not_found"],
        server: ["internal_server_error"],
      },
      permissions: ["Read Only"],
      steps: ["In Papermark, open Settings, then API Tokens. Make a token with the Read Only preset, then paste it here."],
    },
  ],
  api: {
    hosts: ["mcp.papermark.com"],
    // Every request counts: a read is 3 requests (initialize, initialized, the call), one more for
    // each further page and each view timed, plus a close when a session is named.
    limits: {
      connection: { perMinute: 50, perHour: 1500 },
      brand: { perMinute: 50, perHour: 1500 },
    },
    timeoutMs: 15_000,
    maxBytes: 512 * 1024,
  },
  verify: { method: "POST", url: SERVER, hook: "mcp.verify" },
  shares: [
    {
      what: "Your Papermark links: their addresses, and which document or data room each one shares",
      direction: "read",
      where: "Read live when you ask. Nothing is kept.",
      needs: ["Read Only"],
    },
    {
      what: "How often each link was opened, by how many people and for how long",
      detail: "Papermark's totals for each document link",
      direction: "read",
      where: "Read live when you ask. A data room item with a Papermark link keeps its latest totals.",
      needs: ["Read Only"],
    },
    {
      what: "Who opened each link, when and for how long, matched to people already in this brand",
      direction: "read",
      where: "Read live when you ask. A data room item with the link keeps who in this brand opened it, when and for how long. Emails are dropped; others are only counted.",
      needs: ["Read Only"],
      personal: true,
    },
    {
      what: "Never creates, changes, shares or deletes anything in Papermark, and never emails your visitors",
      direction: "never",
      where: "YouGrow calls only Papermark's read tools, and never keeps or shows what visitors typed into a link's form, or where they were or on what device.",
    },
  ],
  produces: [
    {
      stream: "links",
      description: "Each share link: its id, its address, and whether it opens a document or a data room.",
      shape: "records",
      keys: ["link", "url", "target", "document", "dataroom"],
      measures: [],
      joins: { link: "link" },
      lagDays: 0,
      personal: false,
      liveBy: ["link"],
      mcp: {
        tool: "list_links",
        fill: { limit: "limit" },
        cursor: PAGES,
        rows: "data",
        keys: { link: "id", url: "url", target: "target_type", document: "document_id", dataroom: "dataroom_id" },
        measures: {},
      },
    },
    {
      stream: "link_totals",
      description: "One document link's views, viewers and time spent over its whole life, as Papermark counts them now.",
      shape: "numbers",
      keys: ["link"],
      measures: ["pmLinkViews", "pmLinkViewers", "pmViewSeconds"],
      joins: { link: "link" },
      lagDays: 0,
      days: "Totals cover the link's whole life, whatever days are asked.",
      personal: false,
      liveBy: ["link"],
      liveFilters: ["id"],
      mcp: {
        tool: "get_link_analytics",
        // Papermark counts the last 30 days unless told where to start: 1 ms after 1970 is the link's whole life.
        args: { since: 1 },
        fill: { link_id: "id" },
        oneRow: true,
        rows: "$",
        keys: { link: "link_id" },
        measures: { pmLinkViews: "total_views", pmLinkViewers: "unique_viewers", pmViewSeconds: "total_duration_seconds" },
      },
    },
    {
      stream: "link_views",
      description: "Who opened one link and when, newest first, each a person in this brand, with the time spent on each person's latest view.",
      shape: "events",
      keys: ["view", "person", "viewedAt"],
      measures: ["pmViewSeconds"],
      joins: { person: "person" },
      at: "viewedAt",
      lagDays: 0,
      personal: true,
      liveBy: ["person"],
      liveFilters: ["id"],
      mcp: {
        tool: "list_link_views",
        fill: { link_id: "id", limit: "limit" },
        cursor: PAGES,
        rows: "data",
        keys: { view: "id", person: "viewer_email", viewedAt: "viewed_at" },
        measures: {},
        detail: { tool: "get_view_analytics", arg: "view_id", from: "view", measures: { pmViewSeconds: "total_duration_seconds" }, latestPer: "person", max: 10 },
      },
    },
  ],
  uses: ["room.views"],
  hooks: { live: "mcp.live" },
  disconnect: "Delete the token in Papermark, under Settings, then API Tokens.",
};
