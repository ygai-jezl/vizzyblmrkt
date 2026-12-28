import type { TenantContext } from "@/lib/tenant/types";
import type { BrandFigure } from "@/lib/types/brandFigure";
import { isBrandFiguresEnabled } from "./flags";
import { brandWords } from "./offers";
import type { OwnFigures, WriterFigure } from "./render";
import type { StatedFigure } from "./stated";
import { figureKey, figuresById, usableFigures, type FigureDeps } from "./store";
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

/**
 * The figures a written article states that its brand still stands by, for its fact check: approved,
 * or replaced by a newer month, whatever their age. A withdrawn one is left out, so its number is
 * listed to check. Read whatever the switch says, since the article states them already. Null when
 * it states none; throws when they can't be read, so a check never flags an approved number.
 */
export async function figuresForCheck(ctx: TenantContext, article: { ownFigures?: readonly StatedFigure[]; language?: string | null }, deps: FigureDeps = {}): Promise<OwnFigures | null> {
  if (!article.ownFigures?.length) return null;
  const [figures, words] = await Promise.all([figuresById(ctx, article.ownFigures.map((f) => f.id), deps), brandWords(ctx, deps)]);
  return { brand: words.brand, language: article.language || "en", figures: asWriterFigures(figures.filter((f) => f.status !== "withdrawn")) };
}
