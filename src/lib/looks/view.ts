import { originFromHeaders } from "@/lib/http/origin";
import { platformOrigin } from "@/lib/platform/origin";
import { deckThemeFor, loadThemeInput, type ThemeDeps, type ThemeInput } from "@/lib/raise/docs/theme";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { familiesOf } from "./designTokens";
import { brandLookKey, isDeckLookKey, PAGE_LOOKS, pageLookOf, type PageLookKey } from "./looks";
import { pageTokens, type PageTokens } from "./tokens";

/**
 * What Brand › Look and Vizzy's get_look show (SITES_LOOKS_ENABLED): the brand's look, the six
 * looks each drawn in the brand's colour and fonts, the colour and fonts they use, and the two
 * public links once a look is picked. One read of the brand (loadThemeInput, as decks read it).
 */

export interface LookChoiceView {
  key: PageLookKey;
  label: string;
  line: string;
  /** Decks draw it too. */
  deck: boolean;
  /** The look's page tokens in this brand's colour and fonts, for its card. */
  preview: PageTokens;
}

export interface LookView {
  /** The brand's look, or null until one is picked. */
  key: PageLookKey | null;
  label: string | null;
  /** New decks start in it (it is one of the four deck looks). */
  decks: boolean;
  choices: LookChoiceView[];
  /** The brand colour every look starts from, with its name in Brand kit, or null (the looks use a blue). */
  colour: { hex: string; name: string | null } | null;
  fonts: { heading: string; body: string };
  /** The brand's uploaded fonts the looks use, for the previews' @font-face rules. */
  fontFaces: Array<{ family: string; url: string }>;
  /** The public links, once a look is picked. */
  links: { css: string; tokens: string } | null;
}

/** The public links for a brand's look on this YouGrow (relative when no platform origin is set). */
export function lookLinks(tenantId: string, origin: string = platformOrigin()): { css: string; tokens: string } {
  const base = `${origin}/looks/${encodeURIComponent(tenantId)}`;
  return { css: `${base}/look.css`, tokens: `${base}/look.tokens.json` };
}

/** Where the links point: this YouGrow's platform origin, else the address the request came to (as the widget snippet does). */
export function lookOriginFrom(headers: Headers): string {
  return platformOrigin() || originFromHeaders(headers);
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** The view from what was read. Pure. */
export function lookViewOf(input: ThemeInput, tenant: Pick<Tenant, "look"> | null, origin?: string): LookView {
  const key = brandLookKey(tenant);
  const clean = deckThemeFor(input);
  const palette = (input.brandKit?.palette ?? []).filter((c) => HEX.test(c.hex ?? ""));
  const main = palette.find((c) => c.hex.toUpperCase() === clean.accent);
  return {
    key,
    label: key ? pageLookOf(key)!.label : null,
    decks: key !== null && isDeckLookKey(key),
    choices: PAGE_LOOKS.map((l) => ({ key: l.key, label: l.label, line: l.line, deck: l.deck, preview: pageTokens(input, l.key)! })),
    colour: main ? { hex: clean.accent, name: main.name?.trim().slice(0, 60) || null } : null,
    fonts: { heading: familiesOf(clean.headingFont)?.[0] ?? "Inter", body: familiesOf(clean.bodyFont)?.[0] ?? "Inter" },
    fontFaces: clean.fontFaces,
    links: key ? lookLinks(input.tenantId, origin) : null,
  };
}

/** The view for a brand: one read of its record, logo and fonts. */
export async function lookView(ctx: TenantContext, deps: ThemeDeps = {}, origin?: string): Promise<LookView> {
  const { tenant, ...input } = await loadThemeInput(ctx, deps);
  return lookViewOf(input, tenant, origin);
}
