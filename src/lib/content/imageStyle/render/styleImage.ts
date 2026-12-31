import type { ReactElement } from "react";
import type { TenantContext } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { getPrimaryLogo } from "@/lib/admin/brandLogos";
import { readBrandLogo } from "@/lib/tenant/brandLogo";
import { listBrandAssets } from "@/lib/admin/brandAssets";
import { mayBeInImages } from "@/lib/types/brandAsset";
import { folderOf, readBrandAsset } from "@/lib/tenant/brandAssetStore";
import { readImageSize } from "@/lib/email/imageSize";
import { renderPng, RENDER_SIZES, type RenderSize } from "./render";
import { bundledFontPlan, fontsForRender, type FontPlan } from "./renderFonts";
import type { TemplateImage, TemplateInput } from "./templates/shared";
import { productNoir } from "./templates/productNoir";
import { headlineCard } from "./templates/headlineCard";
import { titleCard } from "./templates/titleCard";
import { artOverlay } from "./templates/artOverlay";
import { dataStory } from "./templates/dataStory";
import { typePoster } from "./templates/typePoster";
import { splitCard } from "./templates/splitCard";
import { lineArt } from "./templates/lineArt";
import { partnerLockup, portraitCard, reportCover } from "./templates/formats";
import { pointText } from "./templates/shared";
import type { Chart, Figure, FormatInputs, ImageFormatId } from "@/lib/types/imageStyle";

/**
 * Draw a brand image from a template: gathers the brand's accent, name, primary logo, newest
 * screenshot (Product noir) and fonts, then renders. Returns null when the render fails, so the
 * caller can fall back (the title card, which uses only bundled fonts, is the last resort).
 */

export type TemplateId =
  | "product_noir"
  | "headline_card"
  | "data_story"
  | "type_poster"
  | "split_card"
  | "line_art"
  | "title_card"
  | "art_overlay"
  | "portrait"
  | "partner"
  | "report_cover";

const TEMPLATES: Record<TemplateId, (i: TemplateInput) => ReactElement> = {
  product_noir: productNoir,
  headline_card: headlineCard,
  title_card: titleCard,
  art_overlay: artOverlay,
  data_story: dataStory,
  type_poster: typePoster,
  split_card: splitCard,
  line_art: lineArt,
  portrait: portraitCard,
  partner: partnerLockup,
  report_cover: reportCover,
};

/** The template that draws a format, or null for the standard image. */
export function formatTemplate(format: ImageFormatId | null | undefined): "portrait" | "partner" | "report_cover" | null {
  return format === "portrait" || format === "partner" || format === "report_cover" ? format : null;
}

/** The template that draws a drawn style, or null for a painted one. */
export function templateFor(styleId: string): TemplateId | null {
  switch (styleId) {
    case "product_noir":
    case "headline_card":
    case "data_story":
    case "type_poster":
    case "split_card":
    case "line_art":
      return styleId;
    default:
      return null;
  }
}

const DEFAULT_ACCENT = "#5B4FE6";
const HEX6 = /^#[0-9a-f]{6}$/i;

/** The accent images use: the one set on Brand › Image style, else the palette's first colour. */
export function accentFor(tenant: Tenant | null): string {
  const set = tenant?.imageStyle?.accentHex;
  if (set && HEX6.test(set)) return set;
  const first = tenant?.brandKit?.palette?.find((c) => HEX6.test(c.hex))?.hex;
  return first ?? DEFAULT_ACCENT;
}

function dataUri(bytes: Buffer, mime: string): string {
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

/** PNG or JPEG bytes as a template image; anything else (WebP, GIF) is left out. */
export function asTemplateImage(bytes: Buffer, declaredMime?: string): TemplateImage | null {
  const size = readImageSize(bytes);
  if (!size) return null;
  const mime = bytes[0] === 0x89 ? "image/png" : bytes[0] === 0xff ? "image/jpeg" : declaredMime;
  if (mime !== "image/png" && mime !== "image/jpeg") return null;
  return { src: dataUri(bytes, mime), width: size.width, height: size.height };
}

async function logoFor(ctx: TenantContext): Promise<TemplateImage | null> {
  try {
    const logo = await getPrimaryLogo(ctx);
    if (!logo) return null;
    const file = await readBrandLogo(ctx.tenantId, logo.filename);
    return file ? asTemplateImage(file.bytes, file.contentType) : null;
  } catch {
    return null;
  }
}

/** The newest screenshot in Brand › Screenshots that an image may show. */
async function screenshotFor(ctx: TenantContext): Promise<TemplateImage | null> {
  try {
    const newest = (await listBrandAssets(ctx, "screenshot")).find(mayBeInImages);
    if (!newest) return null;
    const file = await readBrandAsset(ctx.tenantId, folderOf(newest), newest.filename);
    return file ? asTemplateImage(file.bytes, file.contentType) : null;
  } catch {
    return null;
  }
}

export interface StyleImageRequest {
  ctx: TenantContext;
  tenant: Tenant | null;
  template: TemplateId;
  size: RenderSize;
  headline: string;
  eyebrow?: string | null;
  subline?: string | null;
  footer?: string | null;
  /** Image-model art to lay type over (art_overlay). */
  art?: Buffer | null;
  showHeadline?: boolean;
  showLogo?: boolean;
  /** Data story's numbers. */
  chart?: Chart | null;
  /** Type poster's big number. */
  figure?: Figure | null;
  /** Line art's pattern. */
  seed?: number;
  /** A format's words, and the style that skins it. */
  formatInputs?: FormatInputs | null;
  skin?: string | null;
}

export interface StyleImageResult {
  png: Buffer;
  width: number;
  height: number;
  note?: "no_screenshot" | "bundled_font";
}

export async function renderStyleImage(req: StyleImageRequest): Promise<StyleImageResult | null> {
  const { width, height } = RENDER_SIZES[req.size];
  const showLogo = req.showLogo ?? req.tenant?.imageStyle?.logoOnSocial ?? true;
  const [logo, screenshot] = await Promise.all([
    showLogo ? logoFor(req.ctx) : Promise.resolve(null),
    req.template === "product_noir" ? screenshotFor(req.ctx) : Promise.resolve(null),
  ]);
  const brandName = (req.tenant?.tenantName ?? "").trim().slice(0, 40) || "Your brand";
  const chartText = req.chart
    ? [...req.chart.points.flatMap((p) => [p.label, pointText(p, req.chart!.unit)]), req.chart.source ?? ""].join(" ")
    : "";
  const figureText = req.figure ? `${req.figure.value} ${req.figure.unit.toUpperCase()}.` : "";
  const fi = req.formatInputs;
  const formatText = fi ? [fi.quote, fi.name, fi.role, fi.partner, fi.line, fi.title, fi.subtitle, fi.figure?.value, fi.figure?.unit, "“”×"].filter(Boolean).join(" ") : "";
  const text = [req.headline.replace(/\*/g, ""), req.eyebrow, req.subline, req.footer, logo ? "" : brandName, chartText, figureText, formatText]
    .filter(Boolean)
    .join(" ");

  let plan: FontPlan;
  try {
    plan = req.template === "title_card" ? await bundledFontPlan() : await fontsForRender({ ctx: req.ctx, tenant: req.tenant, text });
  } catch {
    plan = await bundledFontPlan();
  }

  const input: TemplateInput = {
    width,
    height,
    headline: req.headline,
    eyebrow: req.eyebrow ?? null,
    subline: req.subline ?? null,
    footer: req.footer ?? null,
    accent: accentFor(req.tenant),
    brandName,
    logo,
    screenshot,
    art: req.art ? asTemplateImage(req.art) : null,
    showHeadline: req.showHeadline,
    showLogo,
    fonts: { heading: plan.heading, body: plan.body },
    chart: req.chart ?? null,
    figure: req.figure ?? null,
    formatInputs: req.formatInputs ?? null,
    skin: req.skin ?? null,
    ...(req.seed !== undefined ? { seed: req.seed } : {}),
  };
  const png = await renderPng(TEMPLATES[req.template](input), { width, height, fonts: plan.fonts });
  if (!png) return null;
  const note =
    req.template === "product_noir" && !screenshot ? "no_screenshot" : plan.bundledOnly && req.template !== "title_card" ? "bundled_font" : undefined;
  return { png, width, height, ...(note ? { note } : {}) };
}
