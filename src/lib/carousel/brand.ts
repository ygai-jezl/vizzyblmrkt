import { getPrimaryLogo } from "@/lib/admin/brandLogos";
import { isSiteFontsEnabled } from "@/lib/content/imageStyle/flags";
import { googleFontTtf } from "@/lib/content/imageStyle/render/googleFonts";
import { brandFontFiles, bundled, bundledFamily, fontSources, type FontSources, type Role } from "@/lib/content/imageStyle/render/renderFonts";
import { accentFor } from "@/lib/content/imageStyle/render/styleImage";
import { writingLanguageOf } from "@/lib/i18n/writingLanguage";
import { readBrandLogo } from "@/lib/tenant/brandLogo";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant, TextStyleRole } from "@/lib/types/tenant";
import { openFont, type FontFile, type SlideFont } from "./draw/fonts";
import { withSpares } from "./draw/spare";
import { capitals, madeUpNote, SWIPE, type SlideBrand } from "./layout";
import { logoOn, openLogo, type OpenLogo } from "./logo";
import { firstAccent, lookFor } from "./look";
import { rememberer } from "./remember";
import { FONT_ROLES, type FontRole } from "./typeset";

/** Everything a slide takes from Brand, read and opened: the name, the language, the colours, the fonts and the logo. `words` is all the slides say (see wordsOn), so that every letter finds a font. */
export async function loadSlideBrand(ctx: TenantContext, tenant: Tenant | null, words: string[]): Promise<SlideBrand> {
  const colors = { palette: tenant?.brandKit?.palette ?? [], accent: slideAccent(tenant) };
  const looks = { dark: lookFor(colors, "dark"), light: lookFor(colors, "light") };
  const name = tenant?.tenantName?.trim() || "Your brand";
  const language = writingLanguageOf(tenant);
  const [{ fonts, tooDetailed }, { logo, unreadable }] = await Promise.all([openFonts(await fontSources(ctx, tenant), [name, ...words, capitals(SWIPE[language] ?? "", language), madeUpNote(language)], language), logoOf(ctx, tenant)]);
  return {
    name,
    language,
    fonts,
    looks,
    logos: { dark: logo && (await logoOn(logo, looks.dark)), light: logo && (await logoOn(logo, looks.light)) },
    trouble: [...(unreadable ? ["logo" as const] : []), ...(tooDetailed ? ["small_words" as const] : [])],
  };
}

/** The accent the brand's images use, when someone has chosen one. When nobody has, theirs is the palette's first colour, which is often its black, so slides look further. */
export function slideAccent(tenant: Tenant | null): string {
  const accent = accentFor(tenant);
  return tenant?.imageStyle?.accentHex ? accent : (firstAccent(tenant?.brandKit?.palette ?? []) ?? accent);
}

/** Opening a logo takes a tenth of a second, and its file never changes under its name. */
const logos = rememberer<OpenLogo | null>(20);

async function logoOf(ctx: TenantContext, tenant: Tenant | null): Promise<{ logo: OpenLogo | null; unreadable?: boolean }> {
  if (tenant?.imageStyle?.logoOnSocial === false) return { logo: null };
  const row = await getPrimaryLogo(ctx).catch(() => null);
  if (!row) return { logo: null };
  const logo = await logos(`${ctx.tenantId}/${row.filename}`, async () => {
    const file = await readBrandLogo(ctx.tenantId, row.filename).catch(() => null);
    return file && { keep: await openLogo(file.bytes) };
  });
  return { logo, unreadable: !logo };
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
/** What the layout writes by itself, in any language. */
const ALWAYS = "→ 0123456789 / . , *";
/** The most lines and curves a letter of small words may have. A font drawn to look like chalk has three times as many: it's for headlines. Small, it can't be read, and a slide full of it takes four times the server's memory. */
const SMALL_WORDS = 600;

async function openFonts(sources: FontSources, words: string[], language: string): Promise<{ fonts: Record<FontRole, SlideFont>; tooDetailed: boolean }> {
  const said = words.join(" ");
  // Small labels are set in capitals.
  const text = `${said} ${capitals(said, language)} ${ALWAYS}`;
  // One file often does for several of them, and opening it takes memory.
  const files = new Map<Buffer, FontFile | null>();
  const opened = (bytes: Buffer): FontFile | null => {
    if (!files.has(bytes)) files.set(bytes, openFont(bytes));
    return files.get(bytes)!;
  };
  let tooDetailed = false;
  const open = async ({ role, weight, styles }: (typeof WANTED)[FontRole]): Promise<SlideFont> => {
    const near = role === "heading" ? 700 : 400;
    let font: FontFile | null = null;
    for await (const file of brandFontFiles(sources, role, weight, styles)) {
      const next = opened(file.bytes);
      if (!next) continue;
      if (role === "body" && next.detail(text) > SMALL_WORDS) {
        tooDetailed = true;
        continue;
      }
      font = next;
      break;
    }
    font ??= opened(await bundled(bundledFamily(sources.tenant, role), near))!;
    if (!font.missing(text).length) return font;
    // The Inter that ships with YouGrow has the letters of Western Europe. The full one has many more, and arrows.
    const full = isSiteFontsEnabled() ? await googleFontTtf("Inter", near) : null;
    const spares = [full && opened(full), opened(await bundled("Inter", near))];
    return withSpares(font, spares.filter((spare) => spare !== null));
  };
  const fonts = await Promise.all(FONT_ROLES.map(async (role) => [role, await open(WANTED[role])] as const));
  return { fonts: Object.fromEntries(fonts) as Record<FontRole, SlideFont>, tooDetailed };
}
