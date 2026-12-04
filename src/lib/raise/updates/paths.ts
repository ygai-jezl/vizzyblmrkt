/** Where investor updates live in the admin. Plain strings, shared by server and client code. */

/** Content › Raise kit, Updates tab. */
export const UPDATES_HREF = "/admin/raise?tab=updates";

/** One update's page, by its id. */
export function updateHref(updateId: string): string {
  return `/admin/raise/updates/${encodeURIComponent(updateId)}`;
}

/** The Updates API. */
export const UPDATES_API = "/api/admin/raise/updates";
