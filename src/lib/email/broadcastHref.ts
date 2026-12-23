/**
 * Where a broadcast is seen in the admin: its launch's Broadcasts tab, or for an issue of the
 * brand's newsletter (Work task 57) the newsletter's This week page. Pure.
 */
export function broadcastHref(b: { campaignId: string | null; newsletterId?: string | null }): string {
  if (b.campaignId) return `/admin/launches/${b.campaignId}/broadcasts`;
  if (b.newsletterId) return `/admin/workspace/${b.newsletterId}/weekly`;
  return "/admin/analytics/email";
}
