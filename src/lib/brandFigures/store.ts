import { createHash } from "node:crypto";
import { liveProductConnections } from "@/lib/insights/overview";
import type { ProductTotal, TotalAsk } from "@/lib/metrics/productTotals";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { BRAND_FIGURE_LIMITS, BrandFigureSchema, type BrandFigure, type FigurePeriod } from "@/lib/types/brandFigure";
import { heldBy } from "./beside";
import { figureKey } from "./keys";

export { askKey, figureKey } from "./keys";

/**
 * The figures a brand approved (`brand_figures`, regional, through forTenant). Every number in it
 * was counted by YouGrow (productTotals.ts) and seen by the admin who approved it. The brand comes
 * only from ctx, and who approved or withdrew one is kept as a user id.
 */

export interface FigureDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

const nowOf = (deps: FigureDeps) => deps.now?.() ?? new Date();

/** One record per figure and period, so approving the same month twice is one record. */
export function figureId(f: TotalAsk & { connectionId: string; thingKind: string | null; period: FigurePeriod }): string {
  return `bfg_${createHash("sha256").update(`${figureKey(f)}|${f.period.from}|${f.period.to}`).digest("hex").slice(0, 32)}`;
}

/** The last day new articles may use it: 12 months after its period ended. */
export function usableUntil(f: Pick<BrandFigure, "period">): string {
  const d = new Date(`${f.period.to}T12:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + BRAND_FIGURE_LIMITS.MONTHS_USABLE);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}

/** Approved, and not too old for a new article. Whether its product is still connected is usableFigures' to check. */
export const isInDate = (f: Pick<BrandFigure, "status" | "period">, now: Date): boolean => f.status === "approved" && now.toISOString().slice(0, 10) <= usableUntil(f);

/** A stored record as figures are read; one that doesn't parse is left out, never guessed at. */
function readable(rows: readonly unknown[]): BrandFigure[] {
  return rows.flatMap((row) => {
    const p = BrandFigureSchema.safeParse(row);
    if (!p.success) console.warn("[brand-figures] a record couldn't be read", p.error.issues[0]?.path.join("."));
    return p.success ? [p.data] : [];
  });
}

/** Every figure the brand has approved, replaced or withdrawn ones too, newest approval first. */
export async function listFigures(ctx: TenantContext, deps: FigureDeps = {}): Promise<BrandFigure[]> {
  const rows = await forTenant(ctx, deps.db).brandFigures.find({ limit: BRAND_FIGURE_LIMITS.MAX_STORED });
  return readable(rows).sort((a, b) => b.approvedAt.localeCompare(a.approvedAt) || a.id.localeCompare(b.id));
}

/** Of these, the ones a new article may state: approved, in date, and from a product still connected. */
async function usableOf(ctx: TenantContext, figures: readonly BrandFigure[], deps: FigureDeps): Promise<BrandFigure[]> {
  const inDate = figures.filter((f) => isInDate(f, nowOf(deps)));
  if (!inDate.length) return [];
  const live = new Set(liveProductConnections(await forTenant(ctx, deps.db).productConnections.find({ limit: 100 })).map((c) => c.id));
  return inDate.filter((f) => live.has(f.connectionId));
}

/** The figures a new article may state, oldest approval first so their references stay put. approveFigure keeps them to MAX_APPROVED. */
export async function usableFigures(ctx: TenantContext, deps: FigureDeps = {}): Promise<BrandFigure[]> {
  const rows = await forTenant(ctx, deps.db).brandFigures.find({ where: [["status", "==", "approved"]], limit: BRAND_FIGURE_LIMITS.MAX_STORED });
  const usable = await usableOf(ctx, readable(rows), deps);
  return usable.sort((a, b) => a.approvedAt.localeCompare(b.approvedAt) || a.id.localeCompare(b.id));
}

/**
 * Whether the tab still has something of this product's to show, whatever became of the product: a
 * figure to withdraw, or one an article still states.
 */
export async function holdsFigures(ctx: TenantContext, connectionId: string, deps: FigureDeps = {}): Promise<boolean> {
  const rows = await forTenant(ctx, deps.db).brandFigures.find({ where: [["connectionId", "==", connectionId]], limit: BRAND_FIGURE_LIMITS.MAX_STORED });
  return rows.some((f) => f.status === "approved" || (f.articles ?? []).length > 0);
}

/** These figures as they are now, whatever their status or age: what an article that states them is checked against. */
export async function figuresById(ctx: TenantContext, ids: readonly string[], deps: FigureDeps = {}): Promise<BrandFigure[]> {
  const repo = forTenant(ctx, deps.db).brandFigures;
  const rows = await Promise.all([...new Set(ids)].map((id) => repo.getById(id)));
  return readable(rows.filter((r) => r !== null));
}

export type ApproveResult = { ok: true; figure: BrandFigure } | { ok: false; error: "too_many_figures" | "figure_decided" } | { ok: false; error: "gives_away"; beside: BrandFigure };

/** When anyone last approved or withdrew this figure, any month of it. Null when nobody has. */
export const lastDecision = (all: readonly BrandFigure[], key: string): string | null =>
  all.filter((f) => figureKey(f) === key).map((f) => f.withdrawnAt ?? f.approvedAt).sort().at(-1) ?? null;

/**
 * Keep a total the admin saw, in their words. The month they approved before is replaced, not
 * withdrawn: an article that states it is still right about its own month. `last` is the figure's
 * last decision when they saw it: one made since is theirs to look at, never undone by an old page.
 */
export async function approveFigure(ctx: TenantContext, connectionId: string, total: ProductTotal, o: { words: string; last: string | null }, deps: FigureDeps = {}): Promise<ApproveResult> {
  const repo = forTenant(ctx, deps.db).brandFigures;
  const at = nowOf(deps).toISOString();
  const key = figureKey({ ...total, connectionId });
  const all = await listFigures(ctx, deps);
  if (lastDecision(all, key) !== o.last) return { ok: false, error: "figure_decided" };
  const beside = heldBy({ ...total, connectionId }, all);
  if (beside) return { ok: false, error: "gives_away", beside };
  const others = (await usableOf(ctx, all, deps)).filter((f) => figureKey(f) !== key);
  if (others.length >= BRAND_FIGURE_LIMITS.MAX_APPROVED) return { ok: false, error: "too_many_figures" };
  const id = figureId({ ...total, connectionId });
  const { ok: _ok, ...counted } = total;
  const mine = ctx.userId ?? "";
  const fields = {
    ...counted,
    connectionId,
    words: o.words,
    readAt: at,
    status: "approved" as const,
    approvedBy: mine,
    approvedAt: at,
    withdrawnBy: null,
    withdrawnAt: null,
    replacedBy: null,
    updatedAt: at,
  };
  const { doc } = await repo.upsert(id, () => ({ ...fields, articles: [] }), () => fields);
  // Someone else may have decided in the same moment. Everyone looks again once theirs is kept, so one of
  // two that can't both stand always sees the other, and takes its own back.
  const rest = (rows: readonly BrandFigure[]) => rows.filter((f) => f.id !== id);
  const after = await listFigures(ctx, deps);
  const undone = after.find((f) => f.id === id)?.status !== "approved" || lastDecision(rest(after), key) !== lastDecision(rest(all), key);
  const since = heldBy({ ...total, connectionId }, rest(after));
  if (undone || since) {
    await repo.claim(id, (f) => (f.status === "approved" ? { status: "withdrawn", withdrawnBy: mine, withdrawnAt: at, updatedAt: at } : null));
    return undone || !since ? { ok: false, error: "figure_decided" } : { ok: false, error: "gives_away", beside: since };
  }
  for (const old of all) {
    if (old.id !== id && old.status === "approved" && figureKey(old) === key) {
      await repo.claim(old.id, (f) => (f.status === "approved" ? { status: "replaced", replacedBy: id, updatedAt: at } : null));
    }
  }
  return { ok: true, figure: BrandFigureSchema.parse(doc) };
}

/**
 * Take a figure back: every month of it, since the brand no longer wants to say it. New articles
 * stop using it at once. The ones that state it stay listed on it until their fact check, or a
 * person, takes the number out.
 * Null when there is no such figure in this brand and product.
 */
export async function withdrawFigure(ctx: TenantContext, connectionId: string, id: string, deps: FigureDeps = {}): Promise<BrandFigure | null> {
  const repo = forTenant(ctx, deps.db).brandFigures;
  const at = nowOf(deps).toISOString();
  let all = await listFigures(ctx, deps);
  const named = all.find((f) => f.id === id && f.connectionId === connectionId);
  if (!named) return null;
  const key = figureKey(named);
  let out: BrandFigure = named;
  // Read again after: a newer month approved in the same moment goes too, or its approval sees this one.
  for (let again = 0; again < 3; again++) {
    const left = all.filter((x) => figureKey(x) === key && x.status !== "withdrawn");
    if (!left.length) break;
    for (const f of left) {
      const done = await repo.claim(f.id, (cur) => (cur.status === "withdrawn" ? null : { status: "withdrawn", withdrawnBy: ctx.userId ?? "", withdrawnAt: at, updatedAt: at }));
      if (done && f.id === id) out = BrandFigureSchema.parse(done);
    }
    all = await listFigures(ctx, deps);
  }
  return out;
}
