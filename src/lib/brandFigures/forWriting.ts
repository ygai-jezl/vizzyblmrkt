import type { TenantContext } from "@/lib/tenant/types";
import type { BrandFigure } from "@/lib/types/brandFigure";
import { isBrandFiguresEnabled } from "./flags";
import { brandWords } from "./offers";
import type { OwnFigures, WriterFigure } from "./render";
import { figureKey, usableFigures, type FigureDeps } from "./store";
import { figureForWriter } from "./words";

/** Approved figures as a writer is given them: F1, F2 and so on, in the order they came. */
export const asWriterFigures = (figures: readonly BrandFigure[]): WriterFigure[] =>
  figures.map((f, i) => ({ ...f, ref: `F${i + 1}`, key: figureKey(f), text: figureForWriter(f, f.words) }));

/**
 * The brand's own figures a new article may state (BRAND_FIGURES_ENABLED), or null with the switch
 * off, with none approved, or when they couldn't be read: the article is then written as before.
 */
export async function figuresForWriting(ctx: TenantContext, deps: FigureDeps = {}): Promise<OwnFigures | null> {
  if (!isBrandFiguresEnabled()) return null;
  try {
    const figures = await usableFigures(ctx, deps);
    return figures.length ? { ...(await brandWords(ctx, deps)), figures: asWriterFigures(figures) } : null;
  } catch (err) {
    console.warn(`[brand-figures] couldn't be read for an article: ${err instanceof Error ? err.message.slice(0, 200) : "error"}`);
    return null;
  }
}
