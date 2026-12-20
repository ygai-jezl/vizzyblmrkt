import type { ProductConnection } from "@/lib/types/productConnection";
import type { ProductUser } from "@/lib/types/productUser";
import type { ProductContext } from "@/lib/connect/protocol";
import { isAllowedLink } from "@/lib/connect/contextClient";
import { checklist, type RecipientContext } from "./fields";
import type { RenderValues } from "./render";
import { digestRows, kindLabel, type EntityView } from "./entities";
import { formatFactDate } from "@/lib/connect/dateFacts";

/**
 * What the runner knows about one recipient for one run: the stored profile
 * (the state the product sends) overlaid with the product's live context,
 * shaped for the condition walk (RecipientContext) and the renderer
 * (RenderValues). Server-only (link checks use the connection's domains).
 */

export function buildRecipientContext(a: {
  user: ProductUser;
  connection: Pick<ProductConnection, "catalog">;
  context: ProductContext | null;
  emailsSent: number;
  enrolledAtMs: number;
  nowMs: number;
  /** The person's entities as this send sees them (the user is already viewed through it). */
  entities?: EntityView;
}): RecipientContext {
  return {
    ...(a.entities ? { entities: a.entities } : {}),
    user: { traits: a.user.traits, steps: a.user.steps, milestones: a.user.milestones, consent: a.user.consent, facts: a.user.facts },
    catalog: a.connection.catalog,
    context: a.context,
    emailsSent: a.emailsSent,
    enrolledAtMs: a.enrolledAtMs,
    nowMs: a.nowMs,
  };
}

/**
 * Facts for the template: the live context's when it has any, else the latest
 * values the product pushed (API v2), labelled from the catalog. A date fact
 * (CONNECT_DATE_FACTS) with no display of its own prints as a date in the
 * reader's language and time zone, never as the raw text.
 */
function renderFacts(
  context: ProductContext | null,
  user: ProductUser,
  catalog: RecipientContext["catalog"],
  when: { locale?: string | null; timeZone?: string | null },
): RenderValues["facts"] {
  const known = new Map((catalog.facts ?? []).map((f) => [f.id, f] as const));
  const dated = (id: string, value: unknown) => (known.get(id)?.type === "date" ? formatFactDate(value, when.locale, when.timeZone) : null);
  if (context && context.facts.length > 0) {
    return context.facts.map((f) => ({ id: f.id, label: f.label, value: f.value, unit: f.unit ?? null, display: f.display ?? dated(f.id, f.value) }));
  }
  return Object.entries(user.facts ?? {}).map(([id, f]) => ({
    id,
    label: known.get(id)?.label ?? id,
    value: f.value,
    unit: known.get(id)?.unit ?? null,
    display: dated(id, f.value),
  }));
}

type Insight = ProductContext["insights"][number];

/**
 * The insight for this email: the heaviest one this user hasn't been shown,
 * preferring one that supports their next step. Null when there's no context
 * or nothing unused — the insight block then simply doesn't render.
 */
export function pickInsight(
  context: ProductContext | null,
  usedIds: readonly string[],
  nextStepId: string | null,
): Insight | null {
  if (!context) return null;
  const used = new Set(usedIds);
  const fresh = context.insights.filter((i) => !used.has(i.id));
  if (fresh.length === 0) return null;
  const score = (i: Insight) => i.weight + (nextStepId && i.supportsStep === nextStepId ? 1 : 0);
  return [...fresh].sort((a, b) => score(b) - score(a))[0] ?? null;
}

/** The checklist with every link filtered to the connection's allowed link domains. */
export function safeChecklist(
  rc: RecipientContext,
  linkDomains: string[],
): Array<{ id: string; label: string; done: boolean; url: string | null }> {
  return checklist(rc).map((s) => ({ ...s, url: s.url && isAllowedLink(s.url, linkDomains) ? s.url : null }));
}

/** The product's next step, or else the first step still to do. */
export function nextStepOf(
  context: ProductContext | null,
  steps: Array<{ id: string; label: string; done: boolean; url: string | null }>,
  linkDomains: string[],
): { id: string; label: string; url: string | null } | null {
  const n = context?.nextStep;
  if (n) return { id: n.id, label: n.label, url: n.url && isAllowedLink(n.url, linkDomains) ? n.url : null };
  const first = steps.find((s) => !s.done);
  return first ? { id: first.id, label: first.label, url: first.url } : null;
}

export function buildRenderValues(a: {
  user: ProductUser;
  connection: Pick<ProductConnection, "name" | "linkDomains"> & Partial<Pick<ProductConnection, "defaults">>;
  rc: RecipientContext;
  context: ProductContext | null;
  insight: Insight | null;
  /** The approved AI line that follows the insight (AI version only). */
  aiLine?: string | null;
  footer: RenderValues["footer"];
  /** The product's approved What's new section (LIFECYCLE_WHATS_NEW_BLOCK_ENABLED); absent: the block is empty. */
  whatsNew?: RenderValues["whatsNew"];
}): RenderValues {
  const steps = safeChecklist(a.rc, a.connection.linkDomains);
  const next = nextStepOf(a.context, steps, a.connection.linkDomains);
  const view = a.rc.entities;
  const about = view?.entity?.entity;
  const when = { locale: a.user.locale ?? a.connection.defaults?.locale, timeZone: a.user.timezone ?? a.connection.defaults?.timezone };
  return {
    entity: about ? { name: about.name, kind: kindLabel(about.kind, a.rc.catalog) } : null,
    entities: view ? { count: view.list.length, ...digestRows(view.list, a.rc.catalog, view.maxListed, when) } : null,
    user: { id: a.user.externalUserId, first_name: a.user.firstName, last_name: a.user.lastName, email: a.user.email },
    product: { name: a.connection.name },
    traits: a.user.traits,
    facts: renderFacts(a.context, a.user, a.rc.catalog, when),
    nextStep: next ? { label: next.label, url: next.url } : null,
    checklist: steps.map((s) => ({ label: s.label, done: s.done, url: s.url })),
    insight: a.insight ? { sentence: a.insight.sentence, aiLine: a.aiLine ?? null } : null,
    footer: a.footer,
    ...(a.whatsNew ? { whatsNew: a.whatsNew } : {}),
  };
}
