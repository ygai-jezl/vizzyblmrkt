import { z } from "zod";
import { forTenant, type TenantContext } from "@/lib/tenant";
import { meaningsOf } from "@/lib/metrics/meanings";
import { DATA_CONNECTION_ID_RE, type DataConnection } from "@/lib/types/dataConnection";
import type { AgentApiResult } from "./agentGate";
import { isConnectorMonthsEnabled } from "./flags";
import { can, type ConnectorActor } from "./grants";
import { shownState } from "./health";
import { lagWords, PagePathSchema } from "./live";
import { givesFiles, givesFirms, LIVE_LIMITS, mcpAccountNoun, mcpMethod, mcpOAuthOf, needsAction, streamOf, type LiveBy, type ProducedStream } from "./manifest";
import { needsId } from "./mcp/result";
import { LIVE_PERIODS } from "./period";
import { connectorMessage, signedInAccountNeededMessage } from "./messages";
import { getConnector, knownConnector, withOfferedStreams } from "./registry";
import { readLiveFor, type ServiceDeps } from "./service";
import { PartCache, partLive } from "./sources";

/**
 * What Vizzy's connector tools read (Connectors 1c, ADR-0011), through /api/agent/connectors. Reads
 * only: Vizzy never connects, checks, pauses, changes grants or disconnects.
 *
 * - The brand is the canvas token's (connectorsAgentGate); nothing in a request names one.
 * - Vizzy sees a connection only with the grant {to: "agent:vizzy", can: "read"}, and reads it for
 *   a member only when members may read it too (src/lib/connectors/grants.ts). Without the grant a
 *   read answers 403 with words saying an admin can allow it; the list says only that some
 *   connections aren't shared with Vizzy, never which.
 * - A live read is the people's read (readLiveFor): bounded to 93 days and 100 rows, the stream's
 *   own dimensions, page paths without query strings. Vizzy asks for a named period and the
 *   server works out the days the way the provider's own report does; the answer says which days
 *   it read (period.words), the provider's totals where it gives them, and whether rows were left
 *   out (more). Every number in an answer has its meaning, and nothing else in an answer is a
 *   number. Each read is logged as "read" by agent:vizzy, with what was asked (no numbers).
 * - Vizzy's generic reads are numbers only, for the whole account, grouped the ways its tools know
 *   (AGENT_BY): a stream about people, of records or events, or read for one of the provider's ids
 *   is never listed, and a read of one is refused, so no email or person reaches Vizzy here.
 */

const LIST_LIMIT = 200;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The groupings Vizzy's connector tools know (agents/root_agent/tools/connectors_client.py, LIVE_BY). */
export const AGENT_BY = ["day", "page", "topic", "landing", "month"] as const satisfies readonly LiveBy[];
const agentBy = (by: LiveBy) => (AGENT_BY as readonly string[]).includes(by);

/** Whether Vizzy's generic reads may read a stream: numbers, not about people, for the whole account, with a grouping it knows. */
export function agentReadable(p: Pick<ProducedStream, "shape" | "personal" | "liveBy" | "liveFilters" | "mcp">): boolean {
  return p.shape === "numbers" && !p.personal && !needsId(p.mcp) && p.liveBy.some((by) => agentBy(by) && !needsAction(p, by));
}

export const NO_AGENT_GRANT = "Vizzy isn't allowed to read this connection. An admin can allow it on the connection in Settings › Connections › Connected.";
export const NO_MEMBER_READ =
  "Members aren't allowed to read this connection's numbers, so Vizzy can't read them for you. An admin can allow members to read it, or ask an admin to look.";
/** A files connection (Google Drive and Slides) has no numbers: the files a person picks come later. */
export const FILES_NOT_NUMBERS = "This connection gives files a person picks in Google's Picker, not numbers, so there is nothing here to read live.";
const CONNECTOR_IS_OFF = "This connector is turned off in this copy of YouGrow.";
/** A connection that finds investors (ADR-0051) gives firms by the filters picked, never numbers. */
export const FIRMS_NOT_NUMBERS = "This connection finds investors by stage, sector and place. It has no numbers, so there is nothing here to read live.";

/**
 * Why Vizzy can't read a connection it can see right now, in words, or null when nothing stops it.
 * Vizzy tells people a reason here means an admin can allow it, so a connection that finds
 * investors, which has no numbers for anyone, says that as its note instead (agentConnections).
 */
function cannotRead(c: DataConnection, actor: ConnectorActor, on: boolean, state: ReturnType<typeof shownState>, partRefused: string | null, gives: "numbers" | "files" | "firms"): string | null {
  if (gives === "files") return FILES_NOT_NUMBERS;
  if (gives === "firms") return on ? (state === "paused" ? connectorMessage("paused") : null) : CONNECTOR_IS_OFF;
  if (!can(actor, "read_live", c.grants)) return NO_MEMBER_READ;
  if (partRefused) return partRefused;
  if (!on) return CONNECTOR_IS_OFF;
  if (!c.account) {
    // A sign in to an MCP server says it in the tool's word for an account; Google's words otherwise.
    const known = knownConnector(c.connectorId);
    return known && mcpOAuthOf(known) ? signedInAccountNeededMessage(mcpAccountNoun(known) ?? "account") : connectorMessage("account_needed");
  }
  if (state === "paused") return connectorMessage("paused");
  return null;
}

/** Whether a connection could be shared with Vizzy at all: never a files one (setGrants refuses its grants). */
function sharable(c: Pick<DataConnection, "connectorId">): boolean {
  const m = knownConnector(c.connectorId);
  return !(m && givesFiles(m));
}

/** list_connections: the brand's connections Vizzy may see, their health and what each gives. */
export async function agentConnections(ctx: TenantContext, actor: ConnectorActor, deps: Pick<ServiceDeps, "db" | "now" | "regionDb" | "controlDb"> = {}): Promise<AgentApiResult> {
  const now = deps.now ?? new Date();
  const rows = await forTenant(ctx, deps.db).dataConnections.find({ where: [["status", "==", "connected"]], limit: LIST_LIMIT });
  const seen = rows.filter((c) => can(actor, "see", c.grants)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // A brand's part reads only while its organisation still gives it (partLive).
  const cache = new PartCache();
  const refusedParts = new Map<string, string>();
  for (const c of seen) {
    if (!c.source) continue;
    const check = await partLive(ctx, c, { ...deps, partCache: cache });
    if (!check.live) refusedParts.set(c.id, connectorMessage(check.code));
  }
  const connections = seen.map((c) => {
    const on = getConnector(c.connectorId);
    // A connector turned off still lists only the streams this copy offers (no month stream while that switch is off).
    const known = knownConnector(c.connectorId);
    const m = on ?? (known ? withOfferedStreams(known) : null);
    const state = shownState(c, now);
    // From everything it could give, so a connection whose streams are all turned off is still named for what it is.
    const files = !!known && givesFiles(known);
    const gives = files ? "files" : known && givesFirms(known) ? "firms" : "numbers";
    const why = cannotRead(c, actor, on !== null, state, refusedParts.get(c.id) ?? null, gives);
    return {
      id: c.id,
      connector: m?.name ?? c.connectorId,
      // A files connection's label is the signer's Google address: Vizzy never gets it.
      ...(files ? {} : { label: c.label }),
      health: state,
      // Vizzy reads this, so it reads connected data: a turned down token names its tool and Vizzy,
      // and an MCP sign in (ADR-0046) that ended says to sign in there again, as Connected does.
      problem:
        c.health.lastErrorCode && state !== "ok"
          ? connectorMessage(c.health.lastErrorCode, {
              name: m?.name ?? c.connectorId,
              chat: true,
              since: c.health.since ?? null,
              files,
              firms: gives === "firms",
              plan: m?.planNeeded ?? null,
              keyKind: (m && mcpMethod(m)?.verify.keyKind?.words) ?? null,
              signedInAccount: m && mcpOAuthOf(m) ? (mcpAccountNoun(m) ?? "account") : null,
              // As Connected says it: only a connector whose accounts tool lists accounts offers a choice.
              signedInPicks: !!m && mcpOAuthOf(m) !== null && mcpAccountNoun(m) !== null,
            })
          : null,
      canRead: why === null && gives !== "firms",
      cannotReadBecause: why,
      ...(gives !== "numbers" ? { gives } : {}),
      ...(gives === "firms" ? { note: FIRMS_NOT_NUMBERS } : {}),
      // Only streams of numbers for the whole account: a files stream has nothing to read live, and
      // one about people, of records or events, or for one id is never Vizzy's (agentReadable).
      streams: (m?.produces ?? []).filter(agentReadable).map((p) => ({
        stream: p.stream,
        description: p.description,
        by: p.liveBy.filter(agentBy),
        pageFilter: (p.liveFilters ?? []).includes("page"),
        lag: lagWords(p.lagDays),
        ...(p.days ? { days: p.days } : {}),
        measures: p.measures,
      })),
    };
  });
  return {
    status: 200,
    body: {
      connections,
      // A files connection is never shared with Vizzy (no grant can allow it), so it never counts as one an admin could share.
      notShared: rows.filter(sharable).length > seen.filter(sharable).length,
      meanings: meaningsOf(connections.flatMap((c) => c.streams.flatMap((s) => s.measures))),
      asOf: now.toISOString(),
    },
  };
}

export const AgentLiveSchema = z
  .object({
    connectionId: z.string().regex(DATA_CONNECTION_ID_RE),
    stream: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
    period: z.enum(LIVE_PERIODS).optional(),
    from: z.string().regex(DATE).optional(),
    to: z.string().regex(DATE).optional(),
    by: z.enum(AGENT_BY).optional(),
    limit: z.number().int().min(1).max(LIVE_LIMITS.maxRows).optional(),
    page: PagePathSchema.optional(),
  })
  .strict()
  .refine((b) => (b.period ? b.from === undefined && b.to === undefined : b.from !== undefined && b.to !== undefined), "a period, or both from and to");

/**
 * read_connected_live: one capped live read, every number with its meaning. The answer names the
 * connector (id and name) for a source line, gives the days read as period {from, to, timeZone,
 * finalThrough, words}, the provider's totals where it gives them, more when rows were left out,
 * and each note once. The stream's lag is in list_connections, not repeated here. Read by month
 * (CONNECTOR_MONTHS_ENABLED), a row's day is the first day of its month, and its number is that
 * month's total for payments taken, where recurring revenue or paying customers stood at the month's
 * end, that month's customer churn, or the 12 months to its end for net revenue retention; Vizzy's
 * tool docstring says the same.
 */
export async function agentLiveRead(ctx: TenantContext, actor: ConnectorActor, body: unknown, deps: ServiceDeps = {}): Promise<AgentApiResult> {
  const parsed = AgentLiveSchema.safeParse(body);
  // A read by month exists only with CONNECTOR_MONTHS_ENABLED: off, it is an unknown grouping, as before.
  if (!parsed.success || (parsed.data.by === "month" && !isConnectorMonthsEnabled())) return { status: 400, body: { error: "invalid_input" } };
  const { connectionId, ...query } = parsed.data;
  const conn = await forTenant(ctx, deps.db).dataConnections.getById(connectionId);
  if (!conn) return { status: 404, body: { error: "not_found" } };
  if (!can(actor, "see", conn.grants)) return { status: 403, body: { error: "no_agent_grant", message: NO_AGENT_GRANT } };
  // One that finds investors has no numbers for anyone, so letting members read it would change nothing.
  const known = knownConnector(conn.connectorId);
  if (known && givesFirms(known)) return { status: 400, body: { error: "no_numbers", message: FIRMS_NOT_NUMBERS } };
  if (!can(actor, "read_live", conn.grants)) return { status: 403, body: { error: "no_read_grant", message: NO_MEMBER_READ } };
  // A stream Vizzy's generic reads never list is refused as unknown, before any provider is called.
  const offered = getConnector(conn.connectorId);
  const stream = offered ? streamOf(offered, query.stream) : null;
  if (stream && !agentReadable(stream)) return { status: 400, body: { error: "unknown_stream" } };
  const r = await readLiveFor(ctx, actor, connectionId, query, deps, "read");
  if (!r.ok) return { status: r.status, body: { error: r.error, ...(r.message ? { message: r.message } : {}) } };
  const a = r.value;
  return {
    status: 200,
    body: {
      connection: { id: conn.id, connectorId: a.connectorId, connector: a.connector, label: conn.label },
      stream: a.stream,
      by: a.by,
      period: a.period,
      rows: a.rows,
      ...(a.totals ? { totals: a.totals } : {}),
      more: a.more,
      meanings: a.meanings,
      notes: a.notes,
      asOf: a.asOf,
    },
  };
}
