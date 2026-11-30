import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { meaningsOf, numberKeys } from "@/lib/metrics/meanings";
import { isRateLimited, type TenantContext } from "@/lib/tenant";
import { isUsageMeterEnabled } from "./flags";
import { purposeLabel } from "./resources";
import { organisationUsage, type CreditsSummary, type MonthlyRow, type UsageDeps, type UsageSummary } from "./usage";
import { FREE_SUMMARY } from "./credits";

/**
 * For Vizzy's get_usage (/api/agent/usage, USAGE_METER_ENABLED): what this brand used this month
 * of each paid resource and costly feature, against its limit, by the feature that used it, and,
 * for an organisation's owners, the organisation's totals. The same figures as Plan and usage,
 * with the meaning of every number. Read only; the brand comes from the signed canvas token.
 */

export type ApiResult = { status: number; body: unknown };

const LIMIT = { prefix: "usage_agent", burstLimit: 10, hourlyLimit: 120 };

export const NOTE =
  "Counts run from the 1st of the month (UTC). A null monthlyLimit means no limit. AI model use counts the tokens of every Gemini call the app makes for this brand, Vizzy's chat included; " +
  "it doesn't count the Memory Bank's own model, and voice calls count in seconds, not tokens. " +
  "In a month counted, even in part, before workflow writing was split (late 2026), Writing posts also holds the workflow emails, hub content, briefs and angles written before the split. " +
  "To change a limit or plan, ask whoever runs this copy of YouGrow.";

/** Said only where its row is listed: Talk with Vizzy by voice is on, or some seconds were counted. */
export const VOICE_NOTE =
  "Voice conversations counts the seconds of each Talk with Vizzy call, from its start to its end, and of each sign-up voice chat on a waitlist page, " +
  "as the person's browser reported it, at most 5 minutes a chat. A sign-up voice chat is counted once per sign-up, when the chat is saved; " +
  "a chat that is never saved (closed early, or nothing said) is not counted.";

/** Said where AI model use has its tokens by kind. */
export const TOKEN_KINDS_NOTE =
  "AI model use's byKind splits its tokens: inputTokens are what the models read (prompts, and results a tool fed back such as pages a search found), outputTokens what they wrote, " +
  "thinkingTokens what they spent reasoning before they answered, and cachedTokens the part of inputTokens read from a cache, which costs less. Calls counted before the split are in usedThisMonth only, so the kinds can add up to less.";

/** Said where Search vectors is listed. */
export const SEARCH_VECTORS_NOTE =
  "Search vectors counts the tokens the embedding models read to turn the brand's records, its knowledge and the questions looked up into vectors, for search by meaning.";

/** Said where AI credits are counted (AI_CREDITS_ENABLED). */
export const CREDITS_NOTE =
  "AI credits price each paid action that finished this month (a Vizzy message, a blog article, an image, a sign-up voice chat) with the price table in force on the 1st, so a price change never moves a month already counted. " +
  "An action that failed costs nothing, and the tokens, searches and seconds under every action are still counted above. Nothing is charged yet and nothing stops at the allowance. " +
  `${FREE_SUMMARY} The prices are a first version and may change before anything is charged.`;

/** Said where credits are in brand view: a member who isn't an owner sees only this brand's own. */
export const CREDITS_BRAND_VIEW_NOTE =
  "Here credits.view is brand: the answer gives only this brand's own AI credits (thisBrand.creditsUsedThisMonth). " +
  "The organisation's total, its allowance and what is left of it are shown only to its owners, so say that instead of calling the allowance unlimited or not counted.";

/** The note for a usage answer: each extra sentence only when its row is there. */
export function usageNote(rows: ReadonlyArray<{ feature?: string; key?: string; byKind?: unknown }>): string {
  const has = (key: string) => rows.some((r) => (r.feature ?? r.key) === key);
  const kinds = rows.some((r) => (r.feature ?? r.key) === "model_tokens" && r.byKind);
  return [NOTE, kinds ? TOKEN_KINDS_NOTE : null, has("embedding_tokens") ? SEARCH_VECTORS_NOTE : null, has("voice_seconds") ? VOICE_NOTE : null].filter(Boolean).join(" ");
}

export async function usageAgentGate(req: Request): Promise<{ ok: true; ctx: TenantContext } | { ok: false; result: ApiResult }> {
  if (!isUsageMeterEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable" } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  const ctx = tenantContextFromCanvasToken(verified.claims);
  if (await isRateLimited(`tenant:${ctx.tenantId}`, LIMIT)) return { ok: false, result: { status: 429, body: { error: "rate_limited" } } };
  return { ok: true, ctx };
}

/** A month's row for an agent: its own number names, so every number has a meaning, and no map of numbers by key. */
function rowForAgent(row: MonthlyRow) {
  const left = row.used !== null && row.limit !== null ? Math.max(0, row.limit - row.used) : null;
  return {
    key: row.feature,
    label: row.label,
    ...(row.unit ? { unit: row.unit } : {}),
    included: row.included,
    usedThisMonth: row.used,
    monthlyLimit: row.limit,
    leftThisMonth: left,
    byFeature: Object.entries(row.byPurpose ?? {})
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([p, n]) => ({ feature: purposeLabel(p), usedThisMonth: n })),
    ...(row.byModel
      ? {
          byModel: Object.entries(row.byModel)
            .filter(([, n]) => n > 0)
            .sort((a, b) => b[1] - a[1])
            .map(([model, n]) => ({ model, usedThisMonth: n })),
        }
      : {}),
    ...kindsForAgent(row.byKind),
  };
}

/**
 * AI credits for an agent: every number under its own name with its meaning, and no map of numbers
 * by key. In brand view (a member who isn't an owner, or a brand with no organisation) only this
 * brand's own: the organisation's total, allowance and what is left are left out, never sent as
 * null, which would read as no limit or couldn't count.
 */
function creditsForAgent(c: CreditsSummary, view: "organisation" | "brand") {
  const head = { view, month: c.month, resetsOn: c.resetsOn, charged: false, provisionalPrices: c.provisional };
  const byAction = c.byAction.map((a) => ({ action: a.label, actionsThisMonth: a.count, creditsEach: a.each, creditsUsedThisMonth: a.credits }));
  if (view === "brand") return { ...head, thisBrand: { creditsUsedThisMonth: c.thisBrand }, byAction };
  const left = c.used !== null && c.limit !== null ? Math.max(0, c.limit - c.used) : null;
  return {
    ...head,
    creditsUsedThisMonth: c.used,
    creditAllowance: c.limit,
    creditsLeft: left,
    setForOrganisation: c.setForOrganisation,
    thisBrand: { creditsUsedThisMonth: c.thisBrand },
    ...(c.byBrand ? { byBrand: c.byBrand.map((b) => ({ brand: b.name, movedOut: b.moved, creditsUsedThisMonth: b.credits })) } : {}),
    byAction,
  };
}

/** AI model use's tokens by kind, under their own number names (each has its meaning). */
function kindsForAgent(byKind: MonthlyRow["byKind"]) {
  return byKind
    ? {
        byKind: {
          inputTokens: byKind.input ?? 0,
          outputTokens: byKind.output ?? 0,
          thinkingTokens: byKind.thinking ?? 0,
          cachedTokens: byKind.cached ?? 0,
        },
      }
    : {};
}

export async function agentUsage(ctx: TenantContext, deps: UsageDeps & { summary?: (ctx: TenantContext) => Promise<UsageSummary> } = {}): Promise<ApiResult> {
  const summary = await (deps.summary ?? ((c) => organisationUsage(c, deps)))(ctx);
  // As Plan and usage shows them: the organisation's credits in its view, this brand's otherwise.
  const creditsView = summary.organisation?.view === "organisation" ? "organisation" : "brand";
  const body = {
    month: summary.month,
    plan: summary.plan,
    thisBrand: summary.monthly.map(rowForAgent),
    ...(summary.organisationResources
      ? {
          organisation: {
            name: summary.organisation?.name ?? null,
            brandNames: (summary.brands ?? []).map((b) => b.name),
            thisMonth: summary.organisationResources.map((r) => ({ key: r.resource, label: r.label, unit: r.unit, usedThisMonth: r.used, ...kindsForAgent(r.byKind) })),
          },
        }
      : {}),
    ...(summary.credits ? { credits: creditsForAgent(summary.credits, creditsView) } : {}),
    note:
      usageNote([...summary.monthly, ...(summary.organisationResources ?? []).map((r) => ({ key: r.resource, byKind: r.byKind }))]) +
      (summary.credits ? ` ${CREDITS_NOTE}${creditsView === "brand" ? ` ${CREDITS_BRAND_VIEW_NOTE}` : ""}` : ""),
  };
  return { status: 200, body: { ...body, meanings: meaningsOf(numberKeys(body)) } };
}
