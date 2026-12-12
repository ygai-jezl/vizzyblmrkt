import { z } from "zod";
import { recordWidgetView } from "@/lib/analytics/bigquery";
import {
  buildWidgetViewRow,
  classifyUa,
  normalizePageUrl,
  pageKeyOf,
  referrerHost,
  type ViewBeaconInput,
} from "@/lib/analytics/viewIngest";
import { countWidgetView } from "@/lib/metrics/dailyCounts";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { recordSeen } from "./launchPages";
import { pageSource, type PageSource } from "./sources";

/**
 * Counting a visit once, for every door it comes through (Work task 20, SITES_VISITS_ENABLED): the
 * hosted waitlist page and the embed through `/api/track/view`, and the waitlist parts through
 * `POST /api/sites/visit`. A visit keeps its launch, its day, its page (origin and path only) and
 * its source; never a cookie, an IP address or a full referrer.
 *
 * Only a browser counts, judged by the browser's own user agent (App Hosting rewrites the
 * request's), so a script that sends no browser name never moves the Page card. BigQuery still
 * keeps an unknown agent's row, flagged as a bot, as it always has.
 */

export type PageKind = "hosted" | "page" | "embed";

const Str = (n: number) => z.string().trim().max(n).optional();

/** A visit from the waitlist parts (POST /api/sites/visit): length bounded, nothing unknown. */
export const SiteVisitSchema = z
  .object({
    page: Str(2000),
    ref: Str(2048),
    ua: Str(512),
    utm: z.object({ source: Str(200), medium: Str(200), campaign: Str(200), content: Str(200), term: Str(200) }).strict().optional(),
  })
  .strict();

export interface Visit {
  kind: PageKind;
  /** What the page sent: its own user agent, document.referrer, its address and its utm tags. */
  input: Pick<ViewBeaconInput, "ua" | "ref" | "page" | "utm">;
  headers: Headers;
}

export interface VisitFacts {
  /** The day counts' key for the page: `hosted`, the page's key, or the kind when it can't be seen. */
  page: string;
  /** The page's address as kept, or null for the hosted page and a page that can't be seen. */
  pageUrl: string | null;
  source: PageSource;
}

const hostOf = (url: string | null) => (url ? new URL(url).hostname : null);

/** What a visit keeps: its page and where it came from. Pure. */
export function describeVisit(visit: Pick<Visit, "kind" | "input">): VisitFacts {
  const { kind, input } = visit;
  const utmSource = input.utm?.source ?? null;
  const utmMedium = input.utm?.medium ?? null;
  if (kind === "embed") {
    // An embed's referrer is the page around it, so where the visitor came from is only in its tags.
    const pageUrl = normalizePageUrl(input.ref);
    return { page: pageUrl ? pageKeyOf(pageUrl) : "embed", pageUrl, source: pageSource({ utmSource, utmMedium }) };
  }
  const ownUrl = normalizePageUrl(input.page);
  const source = pageSource({ referrerHost: referrerHost(input.ref), utmSource, utmMedium, pageHost: hostOf(ownUrl) });
  if (kind === "hosted") return { page: "hosted", pageUrl: null, source };
  return { page: ownUrl ? pageKeyOf(ownUrl) : "page", pageUrl: ownUrl, source };
}

export interface IngestedVisit extends VisitFacts {
  /** True when the visit was counted on the Page card (a browser's visit). */
  counted: boolean;
}

/**
 * Count one visit: its BigQuery row when `bq` is on, and its day count with page and source when
 * it comes from a browser. A counted visit from a page on one of `pageOrigins` (the brand's verified
 * domains) also puts the page on the launch's list, Your pages. Best effort: a failed write never
 * throws to the beacon.
 */
export async function ingestVisit(
  ctx: TenantContext,
  campaignId: string,
  visit: Visit,
  deps: { bq: boolean; db?: FirestoreLike; nowMs?: number; pageOrigins?: () => Promise<readonly string[]> },
): Promise<IngestedVisit> {
  const facts = describeVisit(visit);
  const uaClass = classifyUa(visit.input.ua || visit.headers.get("user-agent"));
  if (uaClass === "bot") return { ...facts, counted: false };
  if (deps.bq) {
    const row = buildWidgetViewRow(visit.input, visit.headers, ctx.tenantId, campaignId, {
      page_url: facts.pageUrl,
      page_kind: visit.kind,
      source: facts.source,
    });
    await recordWidgetView(ctx, row).catch(() => false);
  }
  if (uaClass !== "browser") return { ...facts, counted: false };
  const counted = await countWidgetView(ctx, campaignId, { db: deps.db, nowMs: deps.nowMs, page: facts.page, source: facts.source })
    .then(() => true)
    .catch(() => false);
  if (counted && facts.pageUrl && visit.kind !== "hosted" && deps.pageOrigins) {
    const origins = await deps.pageOrigins().catch((): readonly string[] => []);
    if (origins.includes(new URL(facts.pageUrl).origin)) await recordSeen(ctx, campaignId, facts.pageUrl, { db: deps.db, nowMs: deps.nowMs });
  }
  return { ...facts, counted };
}
