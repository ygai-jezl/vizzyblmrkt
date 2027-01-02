import { mayMakeCarousels } from "@/lib/carousel/access";
import { isIngestionJobConfigured } from "@/lib/knowledge/runJob";
import { getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { isProductScreensEnabled } from "./flags";

/**
 * Whether this brand may show Vizzy its product. A screenshot is private only in a brand that may make
 * carousels, and these are pictures of signed in screens, so it has to be one of those.
 */
export const mayShowProduct = async (ctx: Pick<TenantContext, "tenantId">): Promise<boolean> => isProductScreensEnabled() && (await mayMakeCarousels(ctx));

/** The ways this copy can take a picture, for the page that offers them. Uploading one always works. */
export interface ShowOptions {
  /** The brand the pictures are for, as the add-on names it. */
  brand: string;
  /** And its id, so none goes to another (forBrand.ts). */
  brandId: string;
  /** The Chrome add-on's id, when this copy has one. */
  addon: string | null;
  /** YouGrow can take a picture of a public page itself. */
  links: boolean;
}

/** What to offer a brand, or null when it may not show its product. */
export async function showOptions(ctx: Pick<TenantContext, "tenantId">): Promise<ShowOptions | null> {
  if (!(await mayShowProduct(ctx))) return null;
  const brand = await getTenantById(ctx.tenantId).catch(() => null);
  return { brand: brand?.tenantName ?? "", brandId: ctx.tenantId, addon: addonId(), links: canOpenLinks() };
}

/** A page's pictures are taken by the knowledge worker and wait in the files bucket. */
export const canOpenLinks = (): boolean => isIngestionJobConfigured() && Boolean(process.env.EMAIL_ASSET_BUCKET);

/** Chrome gives every add-on an id of 32 letters, a to p. Anything else can't be one. */
export function addonId(): string | null {
  const id = process.env.CHROME_ADDON_ID?.trim() ?? "";
  return /^[a-p]{32}$/.test(id) ? id : null;
}
