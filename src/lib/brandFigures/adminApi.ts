import { z } from "zod";
import { productTotals } from "@/lib/metrics/productTotals";
import { forTenant } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { memberLabel, teamMemberNames, type UserLookup } from "@/lib/team/names";
import { BrandFigureKind, FigureWordsSchema } from "@/lib/types/brandFigure";
import { heldWhy } from "./beside";
import { brandWords, figureOffers, forgetTotals, liveProduct, offerOf, whyNot } from "./offers";
import { approveFigure, withdrawFigure, type FigureDeps } from "./store";

/**
 * What a product's What we can say tab reads and does, as plain functions (status and body). The
 * routes gate and parse. Anyone in the brand may read; only an admin approves or withdraws, and
 * what is approved is the number YouGrow counts again here, never one the browser sent.
 */

export interface FigureApiDeps extends FigureDeps {
  lookup?: UserLookup;
}
type ApiResult = { status: number; body: unknown };

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Count = z.number().int().nonnegative().max(1e12);

/** The figure an admin saw, and their words for it. The numbers only prove it hasn't moved since. */
export const ApproveBodySchema = z
  .object({
    kind: BrandFigureKind,
    event: z.string().max(120).nullable(),
    step: z.string().max(120).nullable(),
    value: Count,
    part: Count.nullable(),
    base: Count.nullable(),
    thing: z.string().max(60).nullable(),
    from: Day,
    to: Day,
    words: FigureWordsSchema,
    /** The figure's last decision when they saw it (FigureOffer.last). */
    last: z.string().max(40).nullable(),
  })
  .strict();

export const WithdrawBodySchema = z.object({ id: z.string().regex(/^bfg_[a-f0-9]{32}$/) }).strict();

const notFound: ApiResult = { status: 404, body: { error: "not_found" } };

export async function getFigures(ctx: TenantContext, connectionId: string, deps: FigureApiDeps = {}): Promise<ApiResult> {
  // Not liveProduct: figures approved from a product since disconnected are still there to withdraw.
  const product = await forTenant(ctx, deps.db).productConnections.getById(connectionId);
  if (!product || product.kind === "sandbox") return notFound;
  const nameOfMember = async (ids: string[]) => {
    const names = await teamMemberNames(ctx, ids, { db: deps.db, lookup: deps.lookup });
    return (id: string) => memberLabel(id, names);
  };
  const offers = await figureOffers(ctx, product, { nameOfMember }, deps);
  return { status: 200, body: { ...offers, canApprove: ctx.role === "admin" } };
}

export async function postFigure(ctx: TenantContext, connectionId: string, body: unknown, deps: FigureApiDeps = {}): Promise<ApiResult> {
  const parsed = ApproveBodySchema.safeParse(body);
  if (!parsed.success) return { status: 400, body: { error: "invalid_input" } };
  const product = await liveProduct(ctx, connectionId, deps);
  if (!product) return notFound;
  const { words, last, ...seen } = parsed.data;
  // Counted again, never from the totals the tab was drawn from.
  const total = await productTotals(ctx, product, { db: deps.db, now: deps.now }).read({ kind: seen.kind, event: seen.event, step: seen.step });
  if (!total.ok) {
    if (total.gap === "unreadable") return { status: 503, body: { error: "figure_unreadable" } };
    forgetTotals(ctx, connectionId);
    return { status: 409, body: { error: "figure_gone", why: whyNot(total) } };
  }
  const same =
    total.value === seen.value && total.part === seen.part && total.base === seen.base && total.thing === seen.thing && total.period.from === seen.from && total.period.to === seen.to;
  if (!same) {
    // It moved since they saw it: they look at the new number before anything is approved. One that now
    // counts people, not clinics, doesn't keep words written for clinics.
    forgetTotals(ctx, connectionId);
    return { status: 409, body: { error: "figure_changed", offer: offerOf(total, await brandWords(ctx, deps), { words: total.thing === seen.thing ? words : undefined, last }) } };
  }
  const r = await approveFigure(ctx, connectionId, total, { words, last }, deps);
  if (r.ok) return { status: 200, body: { ok: true, id: r.figure.id } };
  return { status: 409, body: r.error === "gives_away" ? { error: "figure_gone", why: heldWhy(r.beside) } : { error: r.error } };
}

export async function deleteFigure(ctx: TenantContext, connectionId: string, body: unknown, deps: FigureApiDeps = {}): Promise<ApiResult> {
  const parsed = WithdrawBodySchema.safeParse(body);
  if (!parsed.success) return { status: 400, body: { error: "invalid_input" } };
  // Not liveProduct: a figure can be taken back after its product was disconnected.
  const figure = await withdrawFigure(ctx, connectionId, parsed.data.id, deps);
  return figure ? { status: 200, body: { ok: true, articles: figure.articles.length } } : notFound;
}
