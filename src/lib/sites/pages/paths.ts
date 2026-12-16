import { appendTenantParam } from "@/lib/http/tenantParam";

/** The idea's address on YouGrow, with ?t= so it resolves the brand on the shared host. */
export function pageAddress(origin: string, tenantId: string, campaignId: string): string {
  return appendTenantParam(`${origin.replace(/\/+$/, "")}/waitlist/${encodeURIComponent(campaignId)}`, tenantId);
}

/** The draft's preview, for signed in members of the brand only. */
export function previewAddress(origin: string, tenantId: string, campaignId: string): string {
  return appendTenantParam(`${origin.replace(/\/+$/, "")}/waitlist/${encodeURIComponent(campaignId)}/preview`, tenantId);
}
