import { getPrimaryLogo } from "@/lib/admin/brandLogos";
import { isSiteFontsEnabled } from "@/lib/content/imageStyle/flags";
import { googleFontTtf } from "@/lib/content/imageStyle/render/googleFonts";
import { brandFontFiles, bundled, bundledFamily, fontSources, type FontSources, type Role } from "@/lib/content/imageStyle/render/renderFonts";
import { accentFor } from "@/lib/content/imageStyle/render/styleImage";
import { readBrandLogo } from "@/lib/tenant/brandLogo";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant, TextStyleRole } from "@/lib/types/tenant";
import { openFont, type SlideFont } from "./draw/fonts";
import { withSpares } from "./draw/spare";
import type { SlideBrand } from "./layout";
import { logoOn } from "./logo";
import { isColorful, lookFor } from "./look";
import { FONT_ROLES, type FontRole } from "./typeset";

/** Everything a slide takes from Brand, read and opened: the name, the colours, the fonts and the logo. `words` is all the slides say (see wordsOn), so that every letter finds a font. */
export async function loadSlideBrand(ctx: TenantContext, tenant: Tenant | null, words: string[]): Promise<SlideBrand> {
  const colors = { palette: tenant?.brandKit?.palette ?? [], accent: slideAccent(tenant) };
  const looks = { dark: lookFor(colors, "dark"), light: lookFor(colors, "light") };
  const name = tenant?.tenantName?.trim() || "Your brand";
  const [fonts, logo] = await Promise.all([openFonts(await fontSources(ctx, tenant), [name, ...words]), logoFile(ctx, tenant)]);
  return {
    name,
    fonts,
    looks,
    logos: { dark: logo && (await logoOn(logo, looks.dark)), light: logo && (await logoOn(logo, looks.light)) },
  };
}

/** The accent the brand's images use. One nobody has chosen is the palette's first colour, often its black: then the first with some colour in it. */
export function slideAccent(tenant: Tenant | null): string {
  const accent = accentFor(tenant);
  if (tenant?.imageStyle?.accentHex || isColorful(accent)) return accent;
  return tenant?.brandKit?.palette?.find((color) => isColorful(color.hex))?.hex ?? accent;
}

async function logoFile(ctx: TenantContext, tenant: Tenant | null): Promise<Buffer | null> {
  if (tenant?.imageStyle?.logoOnSocial === false) return null;
  try {
    const logo = await getPrimaryLogo(ctx);
    return logo && ((await readBrandLogo(ctx.tenantId, logo.filename))?.bytes ?? null);
  } catch {
    return null;
  }
}

/** How heavy each of a slide's fonts should be, and which of Brand's text styles name it. */
const WANTED: Record<FontRole, { role: Role; weight: number; styles?: TextStyleRole[] }> = {
  title: { role: "heading", weight: 900 },
  figure: { role: "heading", weight: 800 },
  headline: { role: "heading", weight: 700 },
  name: { role: "heading", weight: 600 },
  body: { role: "body", weight: 400 },
  caption: { role: "body", weight: 400, styles: ["caption", "body", "subheading"] },
};
/** What the layout writes by itself. */
const ALWAYS = "SWIPE → 0123456789 / , *";

async function openFonts(sources: FontSources, words: string[]): Promise<Record<FontRole, SlideFont>> {
  const said = words.join(" ");
  // Small labels are set in capitals.
  const text = `${said} ${said.toUpperCase()} ${ALWAYS}`;
  const open = async ({ role, weight, styles }: (typeof WANTED)[FontRole]): Promise<SlideFont> => {
    const near = role === "heading" ? 700 : 400;
    let font: SlideFont | null = null;
    for await (const file of brandFontFiles(sources, role, weight, styles)) {
      font = openFont(file.bytes);
      if (font) break;
    }
    font ??= openFont(await bundled(bundledFamily(sources.tenant, role), near))!;
    if (!font.missing(text).length) return font;
    // The Inter that ships with YouGrow has the letters of Western Europe. The full one has many more, and arrows.
    const full = isSiteFontsEnabled() ? await googleFontTtf("Inter", near) : null;
    const spares = [full && openFont(full), openFont(await bundled("Inter", near))];
    return withSpares(font, spares.filter((spare) => spare !== null));
  };
  const opened = await Promise.all(FONT_ROLES.map(async (role) => [role, await open(WANTED[role])] as const));
  return Object.fromEntries(opened) as Record<FontRole, SlideFont>;
}
