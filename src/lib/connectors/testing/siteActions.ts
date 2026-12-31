import { createDataConnection, type NewDataConnection, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { freshCollect } from "@/lib/types/dataConnection";
import type { UseDeps } from "../byUse";
import { healthyAt } from "../health";
import { checkLiveRequest, readLive } from "../live";
import { parseManifest, type ConnectorManifest } from "../manifest";
import { ga4Manifest } from "../manifests/ga4";
import { answer, routedTransport, type SeenCall } from "./providers";
import { PLANNING } from "./signals";

/**
 * A made-up Google Analytics property that sees what people do on a site (CONNECTOR_GA4_ACTIONS_ENABLED):
 * the real manifest and the real reading of Google's answers, over a stand in for Google. It is told what
 * happened, and answers each report as Google's guides say it would: a row only for what there is, with
 * the tag and the first page of the visit it happened in. No provider is called.
 */
export const SITE_CONNECTION = "dcn_madeupsiteaaaaaaaaaa";

const manifest = parseManifest(ga4Manifest);
export const siteCatalog = (): ConnectorManifest[] => [manifest];

/** A connected property, healthy and shared with members and Vizzy. */
export async function seedSite(ctx: TenantContext, db: FirestoreLike, id = SITE_CONNECTION, over: Partial<NewDataConnection> = {}): Promise<void> {
  const at = "2026-10-01T10:00:00.000Z";
  await createDataConnection(
    ctx,
    {
      id,
      connectorId: manifest.id,
      method: "share_access",
      label: manifest.name,
      account: "properties/1000",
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
      ...over,
    },
    [{ kind: "connected", by: "usr_admin", at }],
    db,
  );
}

/** Something somebody did on the site, on a day of the property's, in a visit put down to a tag or that began on a page. */
export interface Did {
  action: string;
  on: string;
  tag?: string;
  page?: string;
  times?: number;
}
/** What Google is asked: the actions the property marks, or how often they happened, one by one, by day or by what began the visit. */
export type AskedOf = "marked" | "action" | "day" | "tag";

export interface MadeUpSite {
  now: Date;
  /** The actions the property marks: every one that happened, unless told otherwise. */
  marked?: readonly string[];
  timeZone?: string;
  /** Told of each question before it is answered, and may answer it itself. */
  on?: (what: AskedOf, call: SeenCall) => Response | void;
}

const OF: Readonly<Record<string, AskedOf>> = { eventName: "action", date: "day", sessionManualAdContent: "tag" };

/** The live read's stand in: the real one, down to the network. */
export function siteLive(did: readonly Did[], site: MadeUpSite): NonNullable<UseDeps["live"]> {
  const { now, marked = [...new Set(did.map((d) => d.action))], timeZone = "Europe/London", on } = site;
  const { transport } = routedTransport((call) => {
    const body = call.body as { dimensions?: Array<{ name: string }>; dateRanges?: Array<{ startDate: string; endDate: string }>; dimensionFilter?: { filter: { stringFilter?: { value: string }; inListFilter?: { values: string[] } } } };
    const what = body.dimensions ? OF[body.dimensions[0]!.name]! : "marked";
    const own = on?.(what, call);
    if (own) return own;
    if (what === "marked") return answer(marked.length ? { keyEvents: marked.map((eventName) => ({ eventName })) } : {});
    const { startDate, endDate } = body.dateRanges![0]!;
    const { stringFilter, inListFilter } = body.dimensionFilter!.filter;
    const asked = inListFilter?.values ?? [stringFilter!.value];
    const rows = new Map<string, number>();
    for (const d of did) {
      if (d.on < startDate || d.on > endDate || !asked.includes(d.action)) continue;
      const at = what === "action" ? [d.action] : what === "day" ? [d.on.replaceAll("-", "")] : [d.tag ?? "(not set)", d.page ?? "(not set)"];
      const key = JSON.stringify(at);
      rows.set(key, (rows.get(key) ?? 0) + (d.times ?? 1));
    }
    return answer({
      // Google leaves the rows out when there are none.
      ...(rows.size ? { rows: [...rows].map(([at, n]) => ({ dimensionValues: (JSON.parse(at) as string[]).map((value) => ({ value })), metricValues: [{ value: String(n) }] })), rowCount: rows.size } : {}),
      metadata: { timeZone },
    });
  });
  return async (ctx, _actor, id, raw) => {
    const asked = checkLiveRequest(manifest, raw, now);
    if (!asked.ok) return { ok: false, status: 400, error: asked.error };
    const connection = { id, tenantId: ctx.tenantId, pausedAt: null, health: healthyAt(now) };
    const read = await readLive({ manifest, connection, account: "properties/1000", token: "made-up", query: asked.query }, { transport, limit: async () => false, log: () => {}, now });
    return read.ok ? { ok: true, status: 200, value: read.answer } : { ok: false, status: 502, error: read.code };
  };
}
