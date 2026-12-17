import { getTenantById, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { BrandLogo } from "@/lib/types/brandLogo";
import type { BrandAsset } from "@/lib/types/brandAsset";
import { EMAIL_THEME_PRESETS, type EmailTheme } from "@/lib/types/tenant";
import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { listLogos } from "@/lib/admin/brandLogos";
import { listBrandAssets } from "@/lib/admin/brandAssets";
import { BRAND_KIT_EMAIL_STYLE_ROUTE } from "@/lib/content/brandKit";
import { themeForForm } from "@/components/admin/brand-kit/emailStyleForm";
import { isEmailHeaderImage, isEmailLogo, styleFromBrandKit } from "./emailStyle";
import { EMAIL_FONT_LIST } from "./emailFonts";
import { EMAIL_THEME_PRESET_SPECS, PILL_RADIUS } from "./emailThemes";

/**
 * What Vizzy may READ to talk about and suggest the Email style: the saved style, the
 * pending suggestion (never who asked), what "Use brand kit" would pick, and the logos an
 * email can use. No people or addresses. Auth is the signed canvas capability token (the
 * tenant comes from it). It has the header options (a gradient, the header text colour, and a
 * header image an admin uploaded on the page), the theme (a look and two fonts, with the looks
 * and fonts to pick from), and that the button colour colours Create layout buttons too.
 */

export type ApiResult = { status: number; body: unknown };

const NOTE = "companyName null shows the logo alone. A suggestion changes nothing until an admin saves it on the page.";
const OPTIONS_NOTE =
  " headerGradientColor fades the header from headerColor to it, top left to bottom right (null = solid; Outlook and " +
  "Gmail on Android show headerColor alone), and headerText is auto (black or white, whichever reads better), white or black.";
const IMAGE_NOTE =
  " headerImage replaces the logo and name with a banner uploaded on the page (null = the colour header; headerColor " +
  'stays behind it and shows when images are off). Suggest one by its id from headerImages, or "none"; only the page ' +
  "can upload one.";
const THEME_NOTE =
  " theme is a look from themePresets with a heading and a body font from fonts (by id): a look brings its own fonts " +
  "unless fonts are picked too, and useBrandFonts takes them from Brand › Fonts where email has them. Outlook for " +
  "Windows draws the corners and buttons square.";
const WEB_FONTS_NOTE =
  " A web font shows only in Apple Mail, Outlook for Mac and a few other inboxes; Gmail, Outlook.com and the rest show its fallback.";
const LAYOUTS_NOTE =
  " buttonColor also colours the buttons in Create email layouts, except a button set to its own colour " +
  "(only the layout editor can set that).";

/** A theme with its fonts filled in (a look's own when left out); Classic with the system font for none. */
function themeRead(theme: EmailTheme | undefined) {
  return { theme: themeForForm(theme) };
}

/** The looks to pick from, as Vizzy can describe them. */
function themePresets() {
  return EMAIL_THEME_PRESETS.map((id) => {
    const p = EMAIL_THEME_PRESET_SPECS[id];
    return {
      id,
      label: p.label,
      headingFont: p.headingFont,
      bodyFont: p.bodyFont,
      page: p.page === "tint" ? "a light tint of the button colour" : p.page,
      card: p.cardRadius ? "rounded" : "square",
      buttons: p.buttonRadius === PILL_RADIUS ? "pill" : p.buttonRadius ? "rounded" : "square",
    };
  });
}

/** The fonts to pick from: a safe one shows in every inbox; a web one only in a few, the rest show its fallback. */
function fonts() {
  return EMAIL_FONT_LIST.map((f) => ({
    id: f.id,
    label: f.label,
    kind: f.web ? "web" : "safe",
    fallback: f.web?.fallback ?? null,
  }));
}

export function emailStyleAgentGate(req: Request): { ok: true; ctx: TenantContext } | { ok: false; result: ApiResult } {
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  return { ok: true, ctx: tenantContextFromCanvasToken(verified.claims) };
}

/** The tenant's logos as the page lists them. Throws if the list fails. */
export async function emailStyleLogos(ctx: TenantContext): Promise<BrandLogo[]> {
  return listLogos(ctx);
}

/** A header image an email can use: a PNG/JPEG `header` brand asset, with its size. */
export type EmailHeaderImageRow = BrandAsset & { width: number; height: number };

/**
 * The tenant's header images an email can use, newest first, as the page lists them. Throws if
 * the list fails.
 */
export async function emailHeaderImages(ctx: TenantContext): Promise<EmailHeaderImageRow[]> {
  return (await listBrandAssets(ctx, "header")).filter(isEmailHeaderImage);
}

export async function agentEmailStyle(ctx: TenantContext, db?: FirestoreLike): Promise<ApiResult> {
  const [tenant, logos, images] = await Promise.all([
    getTenantById(ctx.tenantId, db).catch(() => null),
    emailStyleLogos(ctx).catch(() => null),
    emailHeaderImages(ctx).catch(() => null),
  ]);
  if (!tenant) return { status: 404, body: { error: "tenant_not_found" } };
  if (!logos) return { status: 503, body: { error: "logos_unavailable" } };
  if (!images) return { status: 503, body: { error: "header_images_unavailable" } };

  const primary = logos.find((l) => l.isPrimary) ?? logos[0];
  const logoRef = (id: string | null | undefined) =>
    id ? { id, title: logos.find((l) => l.id === id)?.title ?? null } : null;
  const imageRef = (id: string | undefined) =>
    id ? { id, title: images.find((i) => i.id === id)?.title ?? null } : null;
  const saved = tenant.emailStyle;
  const pending = tenant.emailStyleSuggestion;
  const kit = styleFromBrandKit(tenant.brandKit, logos);
  // The keys, with their defaults spelled out (null = solid, "auto", null = the colour header). A
  // colour 2 equal to the header colour draws solid (as the resolver has it), so it's null too.
  const optionsOf = (
    s: { headerColor: string; headerGradientColor?: string; headerText?: "white" | "black" },
    headerImageId: string | undefined,
  ) => ({
    headerGradientColor: s.headerGradientColor && s.headerGradientColor !== s.headerColor ? s.headerGradientColor : null,
    headerText: s.headerText ?? "auto",
    headerImage: imageRef(headerImageId),
  });
  return {
    status: 200,
    body: {
      url: BRAND_KIT_EMAIL_STYLE_ROUTE,
      // Only an admin may suggest (and save); members can still ask what it is.
      canSuggest: ctx.role === "admin",
      // Vizzy may suggest a gradient, the header text colour and an uploaded header image too.
      headerOptions: true,
      // And a theme: a look, and a heading and a body font.
      themes: true,
      // And the button colour colours Create email layout buttons too, bar those on their own colour.
      layouts: true,
      // What branded emails wear now; null = today's plain look, with no header band.
      current: saved
        ? {
            logo: logoRef(saved.logo?.id),
            companyName: saved.companyName,
            headerColor: saved.headerColor,
            ...optionsOf(saved, saved.headerImage?.id),
            buttonColor: saved.accentColor,
            ...themeRead(saved.theme),
            updatedAt: saved.updatedAt ?? null,
          }
        : null,
      // Waiting for an admin to Review and Save on the page; sends don't use it.
      pending: pending
        ? {
            logo: logoRef(pending.logoId),
            companyName: pending.companyName,
            headerColor: pending.headerColor,
            ...optionsOf(pending, pending.headerImageId),
            buttonColor: pending.accentColor,
            ...themeRead(pending.theme),
            source: pending.source,
            brief: pending.brief,
            notes: pending.notes,
            suggestedAt: pending.suggestedAt,
          }
        : null,
      fromBrandKit: {
        logo: logoRef(kit.logoId),
        companyName: kit.companyName,
        headerColor: kit.headerColor,
        buttonColor: kit.accentColor,
        notes: kit.notes,
      },
      // The logos an email can show (PNG or JPEG); pass an id, "primary" or "none" to suggest one.
      logos: logos.filter(isEmailLogo).map((l) => ({
        id: l.id,
        title: l.title,
        primary: l.id === primary?.id,
        format: l.mimeType === "image/png" ? "png" : "jpeg",
      })),
      // The banners an admin uploaded on the page; pass an id, or "none" for the colour header.
      headerImages: images.map((i) => ({ id: i.id, title: i.title })),
      // The looks and fonts a theme is made of.
      themePresets: themePresets(),
      fonts: fonts(),
      note: NOTE + OPTIONS_NOTE + IMAGE_NOTE + THEME_NOTE + WEB_FONTS_NOTE + LAYOUTS_NOTE,
    },
  };
}
