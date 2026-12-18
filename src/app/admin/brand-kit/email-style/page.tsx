import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requireAdminContext } from "@/lib/auth/session";
import { getTenantById } from "@/lib/tenant";
import { listLogos } from "@/lib/admin/brandLogos";
import { listBrandAssets } from "@/lib/admin/brandAssets";
import { BRAND_KIT_ROUTE } from "@/lib/content/brandKit";
import { isEmailHeaderImage, styleFromBrandKit } from "@/lib/email/emailStyle";
import { emailLinkOrigin } from "@/lib/email/footer";
import { resolveFooterBrand } from "@/lib/email/sender";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import type { BrandLogo } from "@/lib/types/brandLogo";
import { EmailStyleCard } from "@/components/admin/brand-kit/EmailStyleCard";
import { brandFontsToEmail, paletteChips } from "@/components/admin/brand-kit/emailStyleForm";
import type { EmailHeaderImageChoice } from "@/components/admin/brand-kit/headerImage";

export const dynamic = "force-dynamic";

/**
 * Brand › Email style. The logo, optional company name, header colour and button colour
 * that branded emails wear (lifecycle, launch welcome, invite and newsletter emails). Members
 * can view, including a pending Vizzy suggestion; only admins save or dismiss it. It has the
 * header options (a gradient, the header text colour, and a Header choice of Colour or Image,
 * with the header images uploaded there), the Theme (a look, a heading and a body font, "Use
 * brand fonts", and the preview's "As Apple Mail sees it" / "As Gmail & Outlook.com see it"),
 * a Button colour hint that says it colours Create layout buttons too, and the sign-up
 * confirmation and offboarding emails, which wear it too (always the colour header, never a
 * banner): the page names them, and the preview switches between the welcome email and those two.
 */
export default async function EmailStylePage() {
  const ctx = await requireAdminContext();

  const tenant = await getTenantById(ctx.tenantId);
  let logos: BrandLogo[] = [];
  // No list (it failed) isn't "no logos": the card keeps the saved logo as it is.
  let logosUnavailable: "failed" | false = false;
  try {
    logos = await listLogos(ctx);
  } catch (err) {
    logosUnavailable = "failed";
    console.error("[email-style] logos failed to load (index building?)", err);
  }
  const choices = logos.map(({ id, filename, mimeType, isPrimary, createdAt, title, byteSize }) => ({
    id,
    filename,
    mimeType,
    isPrimary,
    createdAt,
    title,
    byteSize,
  }));
  const saved = tenant?.emailStyle;
  // The header images an email can use, newest first. No list (it failed) isn't "none": the
  // card locks the Header choice and Save keeps the stored image.
  let headerImages: EmailHeaderImageChoice[] = [];
  let headerImagesUnavailable = false;
  try {
    headerImages = (await listBrandAssets(ctx, "header"))
      .filter(isEmailHeaderImage)
      .map(({ id, title, filename, mimeType, byteSize, width, height, createdAt }) => ({
        id,
        title,
        filename,
        mimeType,
        byteSize,
        width,
        height,
        createdAt,
      }));
  } catch (err) {
    headerImagesUnavailable = true;
    console.error("[email-style] header images failed to load", err);
  }
  // Vizzy's pending suggestion, for the banner. Who asked stays on the server.
  const suggestion = tenant?.emailStyleSuggestion;
  const pending = suggestion
    ? {
        logoId: suggestion.logoId,
        companyName: suggestion.companyName,
        headerColor: suggestion.headerColor,
        accentColor: suggestion.accentColor,
        ...(suggestion.headerGradientColor ? { headerGradientColor: suggestion.headerGradientColor } : {}),
        ...(suggestion.headerText ? { headerText: suggestion.headerText } : {}),
        ...(suggestion.headerImageId ? { headerImageId: suggestion.headerImageId } : {}),
        ...(suggestion.theme ? { theme: suggestion.theme } : {}),
        source: suggestion.source,
        brief: suggestion.brief,
        notes: suggestion.notes,
        suggestedAt: suggestion.suggestedAt,
      }
    : null;
  const phase3 = isNavV2Phase3Enabled();
  // A launch's welcome emails are waitlist welcome emails while launches are called ideas.
  const welcome = isIdeaWordsEnabled() ? "waitlist welcome" : "launch welcome";
  const emails = `lifecycle, ${welcome}, invite, newsletter, sign-up confirmation and offboarding emails`;

  return (
    <div className="space-y-5">
      <div>
        <Link
          href={BRAND_KIT_ROUTE}
          className="inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100"
        >
          <ChevronLeft size={14} /> {phase3 ? "Brand" : "Brand Kit"}
        </Link>
        <h1 className="mt-1 text-lg font-semibold">Email style</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          {`Your logo and colours on branded emails: ${emails}. Letters stay plain.`}
        </p>
      </div>
      <EmailStyleCard
        initial={
          saved
            ? {
                logo: saved.logo,
                companyName: saved.companyName,
                headerColor: saved.headerColor,
                accentColor: saved.accentColor,
                headerGradientColor: saved.headerGradientColor ?? null,
                headerText: saved.headerText ?? "auto",
                headerImage: saved.headerImage ?? null,
                theme: saved.theme ?? null,
              }
            : null
        }
        pending={pending}
        logos={choices}
        fromBrandKit={styleFromBrandKit(tenant?.brandKit, choices)}
        palette={paletteChips(tenant?.brandKit)}
        fallbackName={resolveFooterBrand(tenant, null)}
        tenantId={ctx.tenantId}
        logoOrigin={emailLinkOrigin()}
        canEdit={ctx.role === "admin"}
        logosUnavailable={logosUnavailable}
        headerOptions
        headerImages={headerImages}
        headerImagesUnavailable={headerImagesUnavailable}
        headerImageOrigin={emailLinkOrigin()}
        themes
        webFonts
        fontOrigin={emailLinkOrigin()}
        fromBrandFonts={brandFontsToEmail(tenant?.brandTypography, tenant?.brandKit?.fonts)}
        layouts
        transactional
      />
    </div>
  );
}
