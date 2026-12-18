import { StoredEmailStyleSchema, StoredJourneyStyleSchema, type Tenant } from "@/lib/types/tenant";
import { brandLogoAbsoluteUrl, emailHeaderImageAbsoluteUrl } from "@/lib/content/brandKit";
import {
  applyJourneyStyle,
  resolveStoredStyle,
  safeHeaderImageUrl,
  safeLogoUrl,
  withoutHeaderImage,
  type ResolvedEmailStyle,
} from "./emailStyle";
import { emailLinkOrigin } from "./footer";
import { resolveFooterBrand } from "./sender";

/**
 * The Email style a tenant's sends and previews use, or null for today's look: nothing is
 * saved, the saved value is damaged, or there's no tenant. Server-side (reads env); the
 * renderers get the result as data.
 *
 * The logo and the header image are dropped (leaving a name band, or the colour band) when
 * there's no https origin to build an absolute URL from (an inbox can't load a relative one).
 * A web font's files come from the same origin (none = its safe fonts only).
 */
export function resolveEmailStyle(tenant: Tenant | null | undefined): ResolvedEmailStyle | null {
  if (!tenant?.emailStyle) return null;
  const parsed = StoredEmailStyleSchema.safeParse(tenant.emailStyle);
  if (!parsed.success) return null;
  const linkOrigin = emailLinkOrigin();
  return resolveStoredStyle(parsed.data, {
    logoUrlFor: (logo) =>
      linkOrigin ? safeLogoUrl(brandLogoAbsoluteUrl(linkOrigin, tenant.id, logo.filename), tenant.id) : null,
    headerImageUrlFor: (image) =>
      linkOrigin
        ? safeHeaderImageUrl(emailHeaderImageAbsoluteUrl(linkOrigin, tenant.id, image.filename), tenant.id)
        : null,
    fallbackName: resolveFooterBrand(tenant, null),
    headerOptions: true,
    themes: true,
    webFonts: true,
    fontOrigin: linkOrigin,
    layouts: true,
  });
}

/**
 * The Email style the sign-up confirmation and offboarding emails wear, or null for today's
 * plain emails (whatever makes resolveEmailStyle null). Always the colour header, never the
 * banner: the confirmation email decides whether a signup counts, and neither should look like
 * a campaign. It's the tenant's style, never a journey's (neither email belongs to one).
 */
export function resolveTransactionalEmailStyle(tenant: Tenant | null | undefined): ResolvedEmailStyle | null {
  return withoutHeaderImage(resolveEmailStyle(tenant));
}

/**
 * The Email style one lifecycle journey's sends and previews wear (a product journey, or a launch
 * welcome journey on the new engine), given its live `emailStyle` (`override`, read leniently here:
 * anything unreadable is the brand's style). A journey with its own style draws its colours on
 * the colour header, with the brand's logo, name and theme (applyJourneyStyle).
 */
export function resolveJourneyEmailStyle(
  tenant: Tenant | null | undefined,
  override: unknown,
): ResolvedEmailStyle | null {
  const base = resolveEmailStyle(tenant);
  if (!tenant) return base;
  const parsed = StoredJourneyStyleSchema.safeParse(override);
  return applyJourneyStyle(base, parsed.success ? parsed.data : null, {
    fallbackName: resolveFooterBrand(tenant, null),
    headerOptions: true,
  });
}
