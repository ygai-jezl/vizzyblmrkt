import { appendTenantParam } from "@/lib/http/tenantParam";

/** Report this page's address for an idea, with `?t=` when the page was found by it. */
export function reportPath(campaignId: string, tenantId?: string): string {
  return appendTenantParam(`/report?idea=${encodeURIComponent(campaignId)}`, tenantId);
}
