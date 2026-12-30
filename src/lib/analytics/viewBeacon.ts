import { pageAround } from "@/lib/widget/pageAround";

/**
 * Client-side widget-view beacon. Fires once per embedded-widget render to
 * record an impression — the only signal that captures viewers who never sign
 * up (the "Views over Time" and "Referrer Sources" charts).
 *
 * No-op unless NEXT_PUBLIC_ANALYTICS_BQ_ENABLED is "true" (so it tree-shakes to
 * nothing when the pipeline is off). Posts SAME-ORIGIN to /api/track/view (the
 * iframe is served from our origin) so there is no CORS/preflight. Uses
 * navigator.sendBeacon (fire-and-forget, survives unload) with a keepalive fetch
 * fallback. Never throws — a telemetry beacon must never break the widget.
 *
 * UTM + referrer come from the iframe's OWN URL: the embed loader (embed.js)
 * copies the host page's utm_* params and its address onto the iframe src, since
 * an iframe's document.referrer names only the embedding (host) site.
 */
export function sendViewBeacon(campaignId: string): void {
  // Sent when BigQuery keeps views, or when daily view counts are kept (either public switch).
  if (process.env.NEXT_PUBLIC_ANALYTICS_BQ_ENABLED !== "true" && process.env.NEXT_PUBLIC_WIDGET_VIEW_COUNTS_ENABLED !== "true") return;
  postBeacon(campaignId, {});
}

/**
 * A visit with its page (SITES_VISITS_ENABLED): the hosted waitlist page and the embed send this
 * when the server says visits are counted, so no public switch is needed. The hosted page sends its
 * own address (origin and path; the server drops anything else); the embed's page goes as its referrer.
 */
export function sendVisitBeacon(campaignId: string, kind: "hosted" | "embed"): void {
  if (typeof window === "undefined") return;
  postBeacon(campaignId, kind === "hosted" ? { kind, page: `${window.location.origin}${window.location.pathname}` } : { kind });
}

function postBeacon(campaignId: string, extra: { kind?: "hosted" | "embed"; page?: string }): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  try {
    const sp = new URLSearchParams(window.location.search);
    const body = JSON.stringify({
      campaignId,
      // Tenant routing hint (shared-host); omitted on custom domains (undefined
      // is dropped by JSON.stringify → server falls back to origin resolution).
      t: sp.get("t") ?? undefined,
      ref: (extra.kind === "hosted" ? document.referrer : pageAround()) || undefined,
      // The client's own UA — App Hosting's edge rewrites the request User-Agent
      // header to "Google" at the origin, so the server can't read it from
      // headers. Sent here so the server can classify real browsers vs bots
      // (only the bucketed class is stored, never this raw string).
      ua: navigator.userAgent || undefined,
      ...extra,
      utm: {
        source: sp.get("utm_source") ?? undefined,
        medium: sp.get("utm_medium") ?? undefined,
        campaign: sp.get("utm_campaign") ?? undefined,
        content: sp.get("utm_content") ?? undefined,
        term: sp.get("utm_term") ?? undefined,
      },
    });
    const url = "/api/track/view";
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon(url, new Blob([body], { type: "application/json" }));
    } else if (typeof fetch === "function") {
      void fetch(url, {
        method: "POST",
        body,
        keepalive: true,
        headers: { "Content-Type": "application/json" },
      });
    }
  } catch {
    /* never throw from a beacon */
  }
}
