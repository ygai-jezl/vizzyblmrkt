import { appendTenantParam } from "@/lib/http/tenantParam";

/**
 * The draft's preview at `/waitlist/<idea>/preview` (SITES_PUBLISH_ENABLED): signed in members of
 * the brand only, kept out of search. Its form sends test sign-ups (slice 1's store: never counted,
 * gone in a day), and the confirm email goes only to the signed in person's own address.
 */

/** The preview's path for an idea. */
export function previewPath(campaignId: string): string {
  return `/waitlist/${encodeURIComponent(campaignId)}/preview`;
}

/** Whether an address is the same as the signed in person's own, ignoring case. */
export function isOwnAddress(email: string | null | undefined, own: string | null | undefined): boolean {
  const a = email?.trim().toLowerCase();
  const b = own?.trim().toLowerCase();
  return !!a && !!b && a === b;
}

/**
 * Where a preview's confirm link goes back to: the preview it came from, with You're in. Only for a
 * test made on this same address; a relative address, so it never reflects the request's host.
 * Null for a test from anywhere else, which keeps its own way back.
 */
export function previewLanding(pageUrl: string | null | undefined, requestOrigin: string, campaignId: string): string | null {
  if (!pageUrl) return null;
  try {
    const page = new URL(pageUrl);
    if (page.origin !== new URL(requestOrigin).origin || page.pathname !== previewPath(campaignId)) return null;
    return appendTenantParam(`${page.pathname}?verified=1`, page.searchParams.get("t") ?? undefined);
  } catch {
    return null;
  }
}
