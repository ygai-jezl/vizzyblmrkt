import { inputRef } from "@/lib/agents/inputs";
import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { liveProductConnections } from "@/lib/insights/overview";
import { meaningsOf, numberKeys, type MeaningKey } from "@/lib/metrics/meanings";
import { forTenant, isRateLimited, type TenantContext } from "@/lib/tenant";
import type { BrandFigureKind, FigureArticle } from "@/lib/types/brandFigure";
import { isBrandFiguresEnabled } from "./flags";
import { figureOffers, type ApprovedRow, type FigureOffer, type WithdrawnRow } from "./offers";
import type { FigureDeps } from "./store";

/**
 * Vizzy's get_brand_figures (Work task 72), behind /api/agent/figures: what the brand can say from
 * its own product's data, read only. Each figure with how it was counted, and whether an admin
 * approved it, it waits for one, or it can't be offered yet and why. The same lists as each
 * product's What we can say tab, without who approved a figure. Approving and withdrawing stay with
 * an admin on that tab.
 */

const LIMIT = { prefix: "figures_agent", burstLimit: 10, hourlyLimit: 120 };
/** Products read for one answer, and rows of each list: the tab has the rest. */
const MAX = { PRODUCTS: 5, WAITING: 15, NOT_YET: 10, WITHDRAWN: 10, ARTICLES: 5 } as const;

export const AGENT_WORDS = {
  readOnly:
    "Read only. Anything the brand publishes may state only a figure in approved with mayBeUsed true, said as sayItAs. One in waitingForAnAdmin is for the team to look at first: an admin approves or withdraws a figure on the product's What we can say tab.",
  noProduct: "No connected product is live, so there is nothing to count yet. A person connects one on Products.",
  unread: "Some figures couldn't be counted this time, so these lists may be short. Try again in a minute.",
  more: (n: number) => `${n} more on the tab.`,
  moreProducts: (n: number) => `${n} more connected ${n === 1 ? "product has" : "products have"} a What we can say tab of ${n === 1 ? "its" : "their"} own.`,
} as const;

/** Each kind's number under the key that says what it means (src/lib/metrics/meanings.ts). */
const NUMBER: Record<BrandFigureKind, MeaningKey> = {
  who: "figurePeople",
  often: "figureTimes",
  first_week: "figureFirstWeek",
  signed_up: "productUsers",
  active: "activeProductUsers",
};

type ApiResult = { status: number; body: unknown; refs?: string[] };

/** The switch, the chat's signed token, then the brand's rate limit. The brand comes from the token only. */
export async function figuresAgentGate(req: Request): Promise<{ ok: true; ctx: TenantContext } | { ok: false; result: ApiResult }> {
  if (!isBrandFiguresEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable" } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  const ctx = tenantContextFromCanvasToken(verified.claims);
  if (await isRateLimited(`tenant:${ctx.tenantId}`, LIMIT)) return { ok: false, result: { status: 429, body: { error: "rate_limited" } } };
  return { ok: true, ctx };
}

const articleView = (a: FigureArticle) => {
  const [workspaceId, planId] = a.ref.split("/");
  return { title: a.title, url: `/admin/workspace/${encodeURIComponent(workspaceId ?? "")}/create/${encodeURIComponent(planId ?? "")}` };
};

const offerView = (o: FigureOffer) => ({ figure: o.line, [NUMBER[o.kind]]: o.value, counted: o.counted });

const approvedView = (f: ApprovedRow) => ({
  figure: f.line,
  [NUMBER[f.kind]]: f.value,
  sayItAs: f.example,
  counted: f.counted,
  approvedOn: f.approvedAt.slice(0, 10),
  mayBeUsed: !f.tooOld,
  usableUntil: f.until,
  statedIn: f.articles.slice(0, MAX.ARTICLES).map(articleView),
  /** A newer month of it, which needs its own yes. */
  newerWaiting: f.newer ? offerView(f.newer) : null,
  ...(f.noNewer ? { noNewerYet: f.noNewer } : {}),
});

/** One the brand took back that an article still states, so the team can find where. Never one to use. */
const withdrawnView = (f: WithdrawnRow) => ({ figure: f.line, withdrawnOn: f.withdrawnAt.slice(0, 10), stillStatedIn: f.articles.slice(0, MAX.ARTICLES).map(articleView) });

const more = (n: number, max: number) => (n > max ? { more: AGENT_WORDS.more(n - max) } : {});

export async function agentFigures(ctx: TenantContext, deps: FigureDeps = {}): Promise<ApiResult> {
  const live = liveProductConnections(await forTenant(ctx, deps.db).productConnections.find({ limit: 100 }));
  if (!live.length) return { status: 200, body: { products: [], note: AGENT_WORDS.noProduct } };
  const read = live.slice(0, MAX.PRODUCTS);
  // Nobody's name is read: who approved a figure stays on the tab.
  const lists = await Promise.all(read.map((p) => figureOffers(ctx, p, { nameOfMember: async () => () => "" }, deps)));
  const products = lists.map((l, i) => ({
    product: l.product,
    url: `/admin/products/${encodeURIComponent(read[i]!.id)}?tab=figures`,
    approved: l.approved.map(approvedView),
    ...(l.withdrawn.length ? { withdrawnButStillInArticles: { figures: l.withdrawn.slice(0, MAX.WITHDRAWN).map(withdrawnView), ...more(l.withdrawn.length, MAX.WITHDRAWN) } } : {}),
    waitingForAnAdmin: { figures: l.waiting.slice(0, MAX.WAITING).map(offerView), ...more(l.waiting.length, MAX.WAITING) },
    notYet: { figures: l.notYet.slice(0, MAX.NOT_YET).map((n) => ({ name: n.name, why: n.why })), ...more(l.notYet.length, MAX.NOT_YET) },
    notes: [...l.notes, ...(l.failed ? [AGENT_WORDS.unread] : [])],
  }));
  const body = {
    products,
    ...(live.length > read.length ? { moreProducts: AGENT_WORDS.moreProducts(live.length - read.length) } : {}),
    note: AGENT_WORDS.readOnly,
  };
  return { status: 200, body: { ...body, meanings: meaningsOf(numberKeys(body)) }, refs: lists.flatMap((l) => l.approved.flatMap((f) => inputRef("fig", f.id) ?? [])) };
}
