import { z } from "zod";

/**
 * A launch's page key (SITES_PAGE_KEYS_ENABLED): the public key a page on the brand's own site
 * carries, so the waitlist parts from /sites.js can sign people up to this one launch. It is
 * public by design, like a reCAPTCHA site key: it names the launch, and the routes answer a page
 * only when the page is on one of the brand's verified web routing domains.
 *
 * Lives in the tenant's regional `launch_page_keys` collection, one per launch, with the launch
 * id as its document id. The control-plane `page_keys/{keyId}` lookup routes a request to it
 * (src/lib/tenant/pageKeys.ts). Replacing the key gives the launch a new key id and stops the old
 * one; there is no secret to keep.
 */
export const PageKeySchema = z.object({
  /** The launch id. */
  id: z.string(),
  tenantId: z.string(),
  campaignId: z.string(),
  /** The key a page carries: `ygp_` and 24 random characters. */
  keyId: z.string(),
  createdBy: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** When the key was last replaced, and by whom. */
  replacedAt: z.string().nullable().optional(),
  replacedBy: z.string().nullable().optional(),
});
export type PageKey = z.infer<typeof PageKeySchema>;
