import type { BrandAsset, BrandAssetKind } from "@/lib/types/brandAsset";

/**
 * Route constants and public URLs for Brand (the Brand Kit: images, logos, colours, fonts,
 * voice, icons, graphics), and the Content Steering switch. Pure + client-safe (no server
 * imports) so both the sidebar (client) and the routes/pages (server) can import from here.
 * The Brand Kit itself is always on: its switches were retired on 2026-12-16.
 *
 * NOTE: distinct from the tenant BRAND GUIDELINES (`tenant.brandKit`, Account → Brand).
 */

/**
 * Server flag — the Content Steering surface (the transparent view of the learned
 * post-performance directive + version timeline + point-in-time revert). Its read/revert
 * routes 503 unless this is on. Governs visibility only; the LEARNING is gated separately by
 * POST_PATTERNS_LEARN_ENABLED and injection by POST_PATTERNS_INJECT_ENABLED.
 */
export function isContentSteeringEnabled(): boolean {
  return process.env.CONTENT_STEERING_ENABLED === "true";
}

/** Client mirror — the Content Steering card only links out when this is on. */
export function isContentSteeringUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_CONTENT_STEERING_ENABLED === "true";
}

export const BRAND_KIT_ROUTE = "/admin/brand-kit";
export const BRAND_KIT_IMAGES_ROUTE = "/admin/brand-kit/images";
export const BRAND_KIT_VOICE_ROUTE = "/admin/brand-kit/voice";
export const BRAND_KIT_LOGOS_ROUTE = "/admin/brand-kit/logos";
export const BRAND_KIT_STEERING_ROUTE = "/admin/brand-kit/steering";
export const BRAND_KIT_FONTS_ROUTE = "/admin/brand-kit/fonts";
export const BRAND_KIT_COLOURS_ROUTE = "/admin/brand-kit/colours";
export const BRAND_KIT_ICONS_ROUTE = "/admin/brand-kit/icons";
export const BRAND_KIT_GRAPHICS_ROUTE = "/admin/brand-kit/graphics";
/** Brand › Email style. */
export const BRAND_KIT_EMAIL_STYLE_ROUTE = "/admin/brand-kit/email-style";
/** Brand › Image style. */
export const BRAND_KIT_IMAGE_STYLE_ROUTE = "/admin/brand-kit/image-style";
/** Brand › Screenshots: product screens for template styles. */
export const BRAND_KIT_SCREENSHOTS_ROUTE = "/admin/brand-kit/screenshots";
/** Brand › Look (SITES_LOOKS_ENABLED, see src/lib/sites/flags.ts): the brand's look for pages and decks. */
export const BRAND_KIT_LOOK_ROUTE = "/admin/brand-kit/look";
/** Brand › Brand map (gated by BRAND_MAP_ENABLED, see src/lib/brandMap/flags.ts). */
export const BRAND_KIT_MAP_ROUTE = "/admin/brand-kit/map";
/** Brand › What we've seen (gated by BRAND_NOTES_ENABLED, see src/lib/brandNotes/flags.ts). */
export const BRAND_KIT_NOTES_ROUTE = "/admin/brand-kit/notes";
export const BRAND_KIT_SKILLS_ROUTE = "/admin/brand-kit/skills";
/** Brand › Competitors (gated by COMPETITORS_ENABLED, see src/lib/competitors/flags.ts). */
export const BRAND_KIT_COMPETITORS_ROUTE = "/admin/brand-kit/competitors";
/** Brand › Who we watch › Publishers (PUBLISHERS_ENABLED, see src/lib/publishers/flags.ts): the tab, and one publisher's page under this route. */
export const BRAND_KIT_PUBLISHERS_TAB = `${BRAND_KIT_COMPETITORS_ROUTE}?tab=publishers`;
export const BRAND_KIT_PUBLISHERS_ROUTE = "/admin/brand-kit/publishers";

/**
 * The DERIVED URL for an image asset's bytes, served through the authenticated
 * workspace-asset proxy (the proxy reconstructs the GCS key from the session tenantId +
 * this workspaceId + filename, and re-validates workspace ownership). Never stored.
 */
export function imageAssetProxyUrl(a: { workspaceId: string; filename: string }): string {
  return `/api/admin/workspace/${encodeURIComponent(a.workspaceId)}/asset/${encodeURIComponent(a.filename)}`;
}

/**
 * RELATIVE public URL for a brand logo's bytes (served by the public /api/brand-logo
 * proxy, uuid-guarded). Works in the admin gallery (same-origin). Never stored.
 */
export function brandLogoPublicUrl(tenantId: string, filename: string): string {
  return `/api/brand-logo/${encodeURIComponent(tenantId)}/${encodeURIComponent(filename)}`;
}

/**
 * ABSOLUTE public URL for a brand logo — required for recipient-facing EMAILS (inboxes aren't
 * same-origin). The caller passes a resolved `origin` (e.g. `platformOrigin() ||
 * originFromHeaders(headers)`, the same pattern email hero images use) so this is always a
 * real absolute URL, never a relative path that would break in an inbox.
 */
export function brandLogoAbsoluteUrl(origin: string, tenantId: string, filename: string): string {
  return `${origin.replace(/\/+$/, "")}${brandLogoPublicUrl(tenantId, filename)}`;
}

/**
 * RELATIVE public URL for an uploaded brand FONT file (served by the public /api/brand-font proxy,
 * uuid-guarded). Used in the Fonts manager's @font-face rules for in-app preview. Never stored.
 */
export function brandFontPublicUrl(tenantId: string, filename: string): string {
  return `/api/brand-font/${encodeURIComponent(tenantId)}/${encodeURIComponent(filename)}`;
}

/**
 * RELATIVE public URL for an uploaded brand ASSET (icon/graphic/header) — served by the public
 * /api/brand-asset proxy (uuid-guarded). The category is part of the path so the proxy can
 * reconstruct the `brand/{tenantId}/{category}s/{filename}` key. Never stored.
 */
export function brandAssetPublicUrl(
  tenantId: string,
  category: BrandAssetKind,
  filename: string,
): string {
  return `/api/brand-asset/${encodeURIComponent(category)}/${encodeURIComponent(tenantId)}/${encodeURIComponent(filename)}`;
}

/** The signed in address of any brand asset, by its id: only the brand's own people can open it. */
export const brandAssetFileUrl = (id: string): string => `/api/admin/brand-kit/assets/${encodeURIComponent(id)}/file`;

/** Where the app shows an asset from: the signed in address when only the brand's own people may see it, else the public one. */
export function brandAssetUrl(asset: Pick<BrandAsset, "id" | "tenantId" | "category" | "filename" | "private">): string {
  return asset.private ? brandAssetFileUrl(asset.id) : brandAssetPublicUrl(asset.tenantId, asset.category, asset.filename);
}

/**
 * RELATIVE public URL for an email header image (Brand › Email style), served by the public
 * /api/brand-asset proxy under `header`. Works on the page (same-origin). Never stored.
 */
export function emailHeaderImagePublicUrl(tenantId: string, filename: string): string {
  return brandAssetPublicUrl(tenantId, "header", filename);
}

/**
 * ABSOLUTE public URL for an email header image — what emails carry (inboxes aren't
 * same-origin). The caller passes a resolved https `origin`, as for brandLogoAbsoluteUrl.
 */
export function emailHeaderImageAbsoluteUrl(origin: string, tenantId: string, filename: string): string {
  return `${origin.replace(/\/+$/, "")}${emailHeaderImagePublicUrl(tenantId, filename)}`;
}
