import { renderPng } from "@/lib/content/imageStyle/render/render";
import { bundledFontPlan } from "@/lib/content/imageStyle/render/renderFonts";
import { brandCanUse } from "@/lib/plans/brandAccess";
import type { TenantContext } from "@/lib/tenant/types";
import { isSeriesBlock } from "../layouts";
import { lookTheme } from "../looks";
import { slideTheme } from "../slideTheme";
import { readRaiseDoc, type StoreDeps } from "../store";
import { loadThemeInput, type ThemeDeps } from "../theme";
import { DeckChartImage } from "./DeckChartImage";
import type { ChartRef } from "./chartToken";

/**
 * The PNG for one chart a token names, drawn from the version as it was saved, in its own look:
 * null when the brand no longer has the Raise kit, or the deck, version, slide or chart is gone.
 * Read as the brand's own scheduled work (a system context from the sealed token, never a request).
 */

export interface ChartPictureDeps extends StoreDeps {
  theme?: ThemeDeps;
  /** brandCanUse(ctx, "raise_kit"), for tests. */
  granted?: (ctx: TenantContext) => Promise<boolean>;
  render?: typeof renderPng;
}

export async function chartPicture(ref: ChartRef, deps: ChartPictureDeps = {}): Promise<Buffer | null> {
  const ctx: TenantContext = { tenantId: ref.tenantId, region: ref.region, source: "system" };
  const granted = await (deps.granted ?? ((c) => brandCanUse(c, "raise_kit")))(ctx).catch(() => false);
  if (!granted) return null;
  const doc = await readRaiseDoc(ctx, ref.docId, deps);
  if (!doc) return null;
  const version = doc.versions.find((v) => v.n === ref.version);
  if (!version) return null;
  const slide = version.slides.find((s) => s.id === ref.slideId);
  const block = slide?.blocks.find((b) => b.id === ref.blockId);
  if (!slide || !block || block.value === null || !isSeriesBlock(block)) return null;
  const { tenant: _t, ...input } = await loadThemeInput(ctx, deps.theme);
  const theme = slideTheme(lookTheme(version.look, input), slide.layout);
  const plan = await bundledFontPlan();
  const scale = 2;
  return (deps.render ?? renderPng)(DeckChartImage({ block, colours: theme, width: ref.width, height: ref.height, scale, lang: doc.language }), {
    width: ref.width * scale,
    height: ref.height * scale,
    fonts: plan.fonts,
  });
}
