import { z } from "zod";
import { firmDomain } from "@/lib/crm/paste/rows";
import { changeDataConnection, type TenantContext } from "@/lib/tenant";
import { FIND_HOOKS } from "./handlers";
import type { FindQuery, FindUsage, FoundFirm } from "./handlers/types";
import type { ConnectorActor } from "./grants";
import { FIND_FILTERS, firmsStreamOf, type FindFilter, type McpFind } from "./manifest";
import { countryName, realDay } from "./mcp/find";
import { quotaUsedMessage } from "./messages";
import { todayIn } from "./period";
import { alreadyRecorded, byOf, connectionRefusal, outcomePlan, providerRefusal, retryRefusedToken, usable, type ServiceDeps, type ServiceResult } from "./service";

/**
 * Finding investors through a tool the brand connected (investors.find, ADR-0051): one search, by
 * the filters a person picked, of one of the brand's own connections. No feature names a vendor: it
 * asks here with a connection's id, and gets firms in one shape whichever tool answered.
 *
 * - For the brand's admins, and for Vizzy working for one when an admin let it use the connection. A
 *   member never searches, and no scheduled job does: a search happens only because a person asked.
 * - What goes out is the brand's key and the filters, checked first against what the tool takes, so
 *   nothing a person or a model typed freely is ever sent.
 * - Nothing found is kept here. The connection's health is kept up to date, as every call does, and
 *   Vizzy's searches are logged as reads, with no filter and no firm in the log.
 */

export interface FoundInvestor extends FoundFirm {
  /**
   * The domain its site is on, as Companies keeps it (never a subdomain), or null without a site of
   * its own: a LinkedIn page or a shared host is many firms' address, so it never names one.
   */
  domain: string | null;
}

export interface InvestorsFound {
  /** The tool that answered, for the line that names it. */
  tool: { connectionId: string; connectorId: string; name: string };
  firms: FoundInvestor[];
  /** Rows the tool gave without a name, left out. */
  unnamed: number;
  /** How many match in all, where the tool says, and whether there are more than these. */
  matched: number | null;
  more: boolean;
  /** How much of the plan's reads are used after this search, where the tool says. */
  usage: FindUsage | null;
}

export const InvestorFiltersSchema = z
  .object({
    stage: z.string().min(1).max(60).optional(),
    sector: z.string().min(1).max(60).optional(),
    /** An ISO 3166 code, such as DE. */
    country: z.string().min(1).max(60).optional(),
    region: z.string().min(1).max(60).optional(),
    /** YYYY-MM-DD. */
    closedSince: z.string().min(1).max(40).optional(),
  })
  .strict();

/** What each filter is called when a search is turned down for it. */
const FILTER_WORDS: Readonly<Record<FindFilter, string>> = { stage: "stage", sector: "sector", country: "country", region: "region", closedSince: "latest close" };

/** The filters a person picked, checked against what the tool takes, or why not in plain words. */
export function checkInvestorFilters(name: string, find: McpFind, raw: unknown, now: Date): { ok: true; query: FindQuery } | { ok: false; error: string; message?: string } {
  const parsed = InvestorFiltersSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "invalid_input" };
  const asked = parsed.data;
  const no = (message: string) => ({ ok: false as const, error: "invalid_filters", message });
  for (const key of FIND_FILTERS) {
    const value = asked[key];
    if (value === undefined) continue;
    const filter = find.filters[key];
    if (!filter) return no(`${name} can't search by ${FILTER_WORDS[key]}.`);
    if ("choices" in filter && !filter.choices.some((c) => c.value === value)) return no(`Pick a ${FILTER_WORDS[key]} from the list.`);
  }
  if (asked.country && asked.region) return no("Pick a country or a region, not both.");
  if (asked.country && !countryName(asked.country)) return no("Pick a country from the list.");
  if (asked.closedSince && (realDay(asked.closedSince) !== asked.closedSince || asked.closedSince > todayIn(now, "UTC"))) return no("Pick a day in the past for the latest close.");
  return { ok: true, query: { ...asked, limit: find.limit.max } };
}

/** Whether the actor may search at all: an admin, or Vizzy working for one. */
const mayFind = (actor: ConnectorActor) => (actor.kind === "human" ? actor.role === "admin" : actor.kind === "agent" && actor.forRole === "admin");

/** One search for investors on one of the brand's connections. */
export async function findInvestors(ctx: TenantContext, actor: ConnectorActor, connectionId: string, filters: unknown, deps: ServiceDeps = {}): Promise<ServiceResult<InvestorsFound>> {
  if (!mayFind(actor)) return { ok: false, status: 403, error: "forbidden" };
  const u = await usable(ctx, actor, connectionId, "read_live", deps);
  if (!u.ok) return u.result;
  const find = firmsStreamOf(u.manifest)?.find;
  const hook = u.manifest.hooks.find ? FIND_HOOKS[u.manifest.hooks.find] : undefined;
  if (!find || !hook) return { ok: false, status: 400, error: "unknown_stream", message: `${u.manifest.name} doesn't find investors.` };
  const now = deps.now ?? new Date();
  const checked = checkInvestorFilters(u.manifest.name, find, filters, now);
  if (!checked.ok) return { ok: false, status: 400, error: checked.error, ...(checked.message ? { message: checked.message } : {}) };
  const r = await retryRefusedToken(ctx, u, byOf(actor), deps, (token) => hook({ manifest: u.manifest, connection: u.conn, account: u.conn.account, token, query: checked.query }, deps));
  // YouGrow's own limit is no answer from the tool, so it says nothing about the connection.
  if (!r.ok && r.code === "busy") return providerRefusal("busy");
  if (!alreadyRecorded(r)) {
    await changeDataConnection(ctx, connectionId, (cur) => outcomePlan(cur, r.ok ? { ok: true } : r, actor, now, actor.kind === "agent" ? "read" : null), deps.db);
  }
  if (!r.ok) {
    const refusal = connectionRefusal(u.conn, r.code);
    return r.code === "quota_used" && !refusal.ok ? { ...refusal, message: quotaUsedMessage(u.manifest.name, r.resetsOn) } : refusal;
  }
  return {
    ok: true,
    status: 200,
    value: {
      tool: { connectionId, connectorId: u.manifest.id, name: u.manifest.name },
      firms: r.firms.map((f) => ({ ...f, domain: f.website ? firmDomain(f.website) : null })),
      unnamed: r.unnamed,
      matched: r.matched,
      more: r.more,
      usage: r.usage,
    },
  };
}
