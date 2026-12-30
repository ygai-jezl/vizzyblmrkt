import { createHash } from "node:crypto";
import { ARRIVED_FROM } from "@/lib/connect/arrivals";
import { productNameOf } from "@/lib/connect/environments";
import { writingLanguageOf } from "@/lib/i18n/writingLanguage";
import { liveProductConnections } from "@/lib/insights/overview";
import { FIGURE_FLOOR, TOTAL_LIMITS, countableEvents, productTotals, type NoTotal, type ProductTotal, type TotalAnswer, type TotalAsk } from "@/lib/metrics/productTotals";
import { forTenant, getTenantById } from "@/lib/tenant";
import type { TenantContext } from "@/lib/tenant/types";
import { BRAND_FIGURE_LIMITS, type BrandFigure, type FigureArticle } from "@/lib/types/brandFigure";
import type { ProductConnection } from "@/lib/types/productConnection";
import { isBrandFiguresEnabled } from "./flags";
import { heldBy, heldWhy } from "./beside";
import { askKey, figureKey, isInDate, lastDecision, listFigures, usableUntil, type FigureDeps } from "./store";
import { countedLine, defaultWords, exampleSentence, figureLine, figureNumber, ownDataNote, periodWords } from "./words";

/**
 * What a product's What we can say tab lists: the figures the brand approved, then any it withdrew
 * that an article still states, then the ones waiting for an admin, then what can't be offered yet and why. Totals only (productTotals.ts holds the
 * floor), and a figure waiting is only ever offered: nothing here approves one.
 *
 * The order is how often each thing happened, most frequent first, and never changes from what
 * people approve (figures_offered in src/lib/loops/registry.ts).
 */

/** A product's totals are kept this long, per server, so opening the tab again reads nothing. */
const MEMO_MS = 10 * 60 * 1000;
const MEMO_MAX = 100;
const memo = new Map<string, Counted & { at: number }>();

interface Counted {
  answers: TotalAnswer[];
  /** The events asked about, approved ones the Catalog has dropped included. */
  events: ReadonlySet<string>;
  /** The product has more events than are asked about. */
  more: boolean;
}

/** Forget the totals kept (tests, and a number that changed since it was kept). */
export function forgetTotals(ctx?: Pick<TenantContext, "tenantId">, connectionId?: string): void {
  if (!ctx) return memo.clear();
  for (const k of memo.keys()) if (k.startsWith(`${ctx.tenantId}|${connectionId ?? ""}`)) memo.delete(k);
}

/** A total as the tab shows it before anyone approves it, and as it comes back to be approved. */
export interface FigureOffer {
  kind: TotalAsk["kind"];
  event: string | null;
  step: string | null;
  value: number;
  part: number | null;
  base: number | null;
  thing: string | null;
  from: string;
  to: string;
  /** The number, and the words an admin starts from. */
  number: string;
  words: string;
  /** "140 clinics did “Booking made” in November 2026". */
  line: string;
  /** How it was counted, in one plain line. */
  counted: string;
  /** What an article puts in brackets after it, in the brand's language. */
  note: string;
  /** When this figure was last approved or withdrawn, sent back with a yes so it never undoes a later decision. */
  last: string | null;
}

export interface ApprovedRow {
  id: string;
  kind: TotalAsk["kind"];
  value: number;
  line: string;
  /** How an article could state it, whole, in the brand's language. */
  example: string;
  counted: string;
  words: string;
  period: string;
  approvedBy: string;
  approvedAt: string;
  /** The last day a new article may use it, and whether that has passed. */
  until: string;
  tooOld: boolean;
  /** The articles that state this figure, older months of it too, but none it withdrew: those are rows of their own. */
  articles: FigureArticle[];
  /** A newer month of it, waiting for its own yes. */
  newer: FigureOffer | null;
  /** Why a newer month of it can't be offered yet, when one has ended. */
  noNewer: string | null;
}

/** A figure the brand took back that an article still states: listed until none does, so those articles are easy to find. */
export interface WithdrawnRow {
  id: string;
  kind: TotalAsk["kind"];
  event: string | null;
  step: string | null;
  /** As the articles state it: its own number and month, whatever is offered now. */
  line: string;
  counted: string;
  withdrawnBy: string;
  withdrawnAt: string;
  articles: FigureArticle[];
}

export interface NotYetRow {
  /** Which figure it is: two can carry one name. */
  key: string;
  name: string;
  tooFew: boolean;
  why: string;
}

export interface FigureOffers {
  product: string;
  approved: ApprovedRow[];
  withdrawn: WithdrawnRow[];
  waiting: FigureOffer[];
  notYet: NotYetRow[];
  /** What the product doesn't send, said once. */
  notes: string[];
  /** A live product: a staging or a disconnected one only lists what can be withdrawn. */
  live: boolean;
  /** Something couldn't be read this time, so the lists may be short. */
  failed: boolean;
  /** How many the whole brand has approved, of the most it may. */
  approvedCount: number;
  max: number;
}

/** Everything the tab asks about, in the order it lists them, for these events. */
export function asksFor(product: Pick<ProductConnection, "catalog">, events: readonly string[]): TotalAsk[] {
  return [
    ...events.flatMap((event) => (["who", "often", "first_week"] as const).map((kind) => ({ kind, event, step: null }))),
    ...(product.catalog?.onboardingSteps ?? []).map((s) => ({ kind: "first_week" as const, event: null, step: s.id })),
    { kind: "signed_up", event: null, step: null },
    { kind: "active", event: null, step: null },
  ];
}

/** The product, when this brand has it live; null for a sandbox, a staging or a revoked one. */
export async function liveProduct(ctx: TenantContext, connectionId: string, deps: FigureDeps = {}): Promise<ProductConnection | null> {
  const conn = await forTenant(ctx, deps.db).productConnections.getById(connectionId);
  return conn && liveProductConnections([conn]).length ? conn : null;
}

/** Where the brand's figures are approved: its one live product's tab, or Products when it has several. Null with the switch off or no live product. */
export async function figuresHref(ctx: TenantContext, deps: FigureDeps = {}): Promise<string | null> {
  if (!isBrandFiguresEnabled()) return null;
  const live = liveProductConnections(await forTenant(ctx, deps.db).productConnections.find({ limit: 100 }));
  if (!live.length) return null;
  return live.length === 1 ? `/admin/products/${encodeURIComponent(live[0]!.id)}?tab=figures` : "/admin/products";
}

/** `approved`: the events of figures it has approved, always asked about so a newer month of each is offered. */
async function answersFor(ctx: TenantContext, product: ProductConnection, approved: readonly string[], deps: FigureDeps): Promise<Counted> {
  const now = deps.now?.() ?? new Date();
  // What the Catalog names decides what is counted, so a saved Catalog counts again at once.
  const named = createHash("sha256").update(JSON.stringify([product.name, product.catalog])).digest("hex").slice(0, 16);
  const key = `${ctx.tenantId}|${product.id}|${named}`;
  const kept = memo.get(key);
  if (kept && now.getTime() - kept.at < MEMO_MS && now.getTime() >= kept.at && approved.every((e) => kept.events.has(e))) return kept;
  const diagnostics = await forTenant(ctx, deps.db).connectionDiagnostics.getById(product.id);
  const totals = productTotals(ctx, product, { db: deps.db, now: () => now });
  const answers: TotalAnswer[] = [];
  const all = countableEvents(product, diagnostics?.observedEvents ?? {});
  const events = all.filter((e, i) => i < TOTAL_LIMITS.EVENTS || approved.includes(e));
  const asks = asksFor(product, events);
  // A few at a time: the reads behind one event are shared by its three asks.
  for (let i = 0; i < asks.length; i += 12) answers.push(...(await Promise.all(asks.slice(i, i + 12).map((a) => totals.read(a)))));
  const counted: Counted = { answers, events: new Set([...events, ...approved]), more: all.length > events.length };
  if (!answers.some((a) => !a.ok && a.gap === "unreadable")) {
    if (memo.size >= MEMO_MAX) memo.delete(memo.keys().next().value!);
    memo.set(key, { ...counted, at: now.getTime() });
  }
  return counted;
}

/** The brand as an article names it, and the language its articles are written in. */
export async function brandWords(ctx: TenantContext, deps: FigureDeps = {}): Promise<{ brand: string; language: string }> {
  const tenant = await getTenantById(ctx.tenantId, deps.db);
  return { brand: tenant?.tenantName?.trim() || "The brand", language: writingLanguageOf(tenant) };
}

/** A total as an offer, with the brand's own words for this figure when it has approved it before. */
export function offerOf(t: ProductTotal, brand: { brand: string; language: string }, o: { words?: string; last: string | null }): FigureOffer {
  const say = o.words ?? defaultWords(t);
  return {
    kind: t.kind,
    event: t.event,
    step: t.step,
    value: t.value,
    part: t.part,
    base: t.base,
    thing: t.thing,
    from: t.period.from,
    to: t.period.to,
    number: figureNumber(t, brand.language),
    words: say,
    line: figureLine(t, say),
    counted: countedLine(t),
    note: ownDataNote(t, { ...brand, sayPeriod: true }),
    last: o.last,
  };
}

const nameOf = (a: Pick<NoTotal, "kind" | "label" | "event" | "step" | "productName">): string =>
  a.kind === "signed_up" ? `People signed up to ${a.productName}` : a.kind === "active" ? `People using ${a.productName}` : a.kind === "first_week" ? `${a.step ? "The step " : ""}“${a.label}” in the first week` : `“${a.label}”`;

const FROM_FLOOR = `YouGrow offers a figure from ${FIGURE_FLOOR}.`;

/** Why a figure can't be offered yet, in plain words. Null for a reason a note says once, or that isn't the brand's to fix. */
export function whyNot(a: NoTotal): string | null {
  const when = a.period ? periodWords(a.period) : "";
  switch (a.gap) {
    case "too_few": {
      const n = a.seen ?? 0;
      const people = n === 1 ? "person" : "people";
      if (a.kind === "signed_up" || a.kind === "active") return `${n ? `Only ${n} ${people} so far` : "Nobody yet"}. ${FROM_FLOOR}`;
      if (a.seenOf === "sign_ups") return `${n ? `Only ${n} ${people} signed up` : "Nobody signed up"} in ${when}. ${FROM_FLOOR}`;
      if (a.kind === "first_week") return `${n ? `Only ${n}` : "None"} of the people who signed up in ${when} did it in their first week. ${FROM_FLOOR}`;
      if (a.seenOf === "events") return `${n ? `It happened only ${n === 1 ? "once" : `${n} times`}` : "It didn't happen"} in ${when}. ${FROM_FLOOR}`;
      return `Only ${n} ${people} in ${when}. ${FROM_FLOOR}`;
    }
    case "not_whole":
      return `YouGrow can't see that it was arriving ${a.kind === "first_week" ? `from ${ARRIVED_FROM} people ` : ""}before ${a.period ? periodWords({ from: a.period.from, to: endOfMonth(a.period.from) }) : "then"}, so the ${a.kind === "first_week" ? "months" : "month"} may not be whole.`;
    case "stopped":
      return `YouGrow can't see that it was still arriving after ${a.period ? periodWords({ from: startOfMonth(a.period.to), to: a.period.to }) : "then"}, so the ${a.kind === "first_week" ? "months" : "month"} may not be whole.`;
    case "brand_stopped":
      if (a.kind === "active") return `This brand was stopped lately, and what ${a.productName} sent then wasn't kept. A count of the people using it now could be too low, so YouGrow offers none yet.`;
      return `This brand was stopped for a time in or just after ${when}, and what ${a.productName} sent then wasn't kept. ${a.kind === "first_week" ? "A share of those months would be wrong" : "A count of that month would be too low"}, so YouGrow offers none.`;
    case "few_left":
      // How often is left out beside how many people did it, which says the rest.
      if (a.kind === "often") return null;
      return a.kind === "active"
        ? `Fewer than ${FIGURE_FLOOR} of the people signed up to ${a.productName} aren't active. YouGrow offers this with ${FIGURE_FLOOR} or more on each side, so it never gives away who isn't.`
        : `Fewer than ${FIGURE_FLOOR} of the people who signed up in ${when} didn't do it in their first week. YouGrow offers a share with ${FIGURE_FLOOR} or more on each side, so it never gives away who didn't.`;
    case "under_1":
      return `Fewer than 1 in 100 of the people who signed up in ${when} did it in their first week.`;
    case "too_many":
      return a.kind === "first_week" ? null : `More than ${TOTAL_LIMITS.EVENT_ROWS.toLocaleString("en-GB")} arrived in and just after ${when}, the most YouGrow counts.`;
    default:
      return null;
  }
}

function endOfMonth(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
}

const startOfMonth = (day: string): string => `${day.slice(0, 7)}-01`;

/** What the product doesn't send, said once however many figures wait on it. */
function notesOf({ answers, more }: Pick<Counted, "answers" | "more">, product: string): string[] {
  const has = (test: (a: NoTotal) => boolean) => answers.some((a) => !a.ok && test(a));
  const late = answers.find((a) => !a.ok && a.gap === "sign_ups_late");
  const since = answers.find((a) => !a.ok && a.gap === "heard_since");
  return [
    ...new Set(answers.flatMap((a) => (!a.ok && a.gap === "brand_stopped" ? (whyNot(a) ?? []) : []))),
    ...(has((a) => a.gap === "no_sign_up_date") ? [`${product} sends no sign up date, so YouGrow can't count what people do in their first week.`] : []),
    ...(since?.period
      ? [`YouGrow heard of nobody in ${product} before ${periodWords({ from: since.period.from, to: endOfMonth(since.period.from) })}, so it can't tell how many people signed up before it was connected. It offers what people do in their first week once it has been connected for two whole months.`]
      : []),
    ...(late?.period
      ? [`YouGrow heard of many of the people who signed up to ${product} in ${periodWords(late.period)} long after, or with no sign up date, or their accounts are deleted now. A share of them could be wrong, so none is offered for those months.`]
      : []),
    ...(has((a) => a.gap === "no_activity_date") ? [`${product} sends no last active date, so YouGrow can't count how many people use it now.`] : []),
    ...(has((a) => a.gap === "too_many" && a.kind === "first_week") ? [`${product} has too many people for YouGrow to count what they do in their first week.`] : []),
    ...(more ? [`YouGrow counts the ${TOTAL_LIMITS.EVENTS} things that happen most in ${product}, and any you have approved a figure of.`] : []),
  ];
}

/** The tab's lists for one product. `nameOfMember` turns a user id into a name for the screen. */
export async function figureOffers(ctx: TenantContext, product: ProductConnection, o: { nameOfMember: (ids: string[]) => Promise<(id: string) => string> }, deps: FigureDeps = {}): Promise<FigureOffers> {
  const now = deps.now?.() ?? new Date();
  // Nothing is counted for one that isn't live, but what the brand approved from it can still be taken back.
  const live = liveProductConnections([product]).length === 1;
  const [all, brand] = await Promise.all([listFigures(ctx, deps), brandWords(ctx, deps)]);
  const mine = all.filter((f) => f.connectionId === product.id);
  const approved = mine.filter((f) => f.status === "approved");
  const counted = live ? await answersFor(ctx, product, approved.flatMap((f) => f.event ?? []), deps) : { answers: [], more: false };
  const { answers } = counted;
  const withdrawn = mine.filter((f) => f.status === "withdrawn" && f.articles.length > 0);
  const nameOfUser = await o.nameOfMember([...approved.map((f) => f.approvedBy), ...withdrawn.map((f) => f.withdrawnBy ?? "")]);
  const totals = new Map(answers.flatMap((a) => (a.ok ? [[figureKey({ ...a, connectionId: product.id }), a] as const] : [])));

  const rows = approved.map((f): ApprovedRow => {
    const fresh = totals.get(figureKey(f));
    // As of a day (signed up, active) it moves daily, so a newer one is offered from the next month.
    const isNewer = (p: { to: string } | null) => !!p && (f.kind === "signed_up" || f.kind === "active" ? p.to.slice(0, 7) > f.period.to.slice(0, 7) : p.to > f.period.to);
    const beside = fresh && isNewer(fresh.period) ? heldBy({ ...fresh, connectionId: product.id }, all) : null;
    const gap = fresh ? undefined : answers.find((a) => !a.ok && isNewer(a.period) && askKey({ ...a, connectionId: product.id }) === askKey(f));
    return {
      id: f.id,
      kind: f.kind,
      value: f.value,
      line: figureLine(f, f.words),
      example: exampleSentence(f, { words: f.words, ...brand }),
      counted: countedLine(f),
      words: f.words,
      period: periodWords(f.period),
      approvedBy: nameOfUser(f.approvedBy),
      approvedAt: f.approvedAt,
      until: usableUntil(f),
      tooOld: !isInDate(f, now),
      articles: articlesOf(mine, f),
      newer: fresh && isNewer(fresh.period) && !beside ? offerOf(fresh, brand, { words: f.words, last: lastDecision(mine, figureKey(f)) }) : null,
      noNewer: beside ? heldWhy(beside) : gap && !gap.ok ? whyNot(gap) : null,
    };
  });

  const taken = new Set(approved.map(figureKey));
  const asked = new Set(approved.map(askKey));
  const waiting: FigureOffer[] = [];
  const notYet: Array<NotYetRow & { firstWeek: boolean }> = [];
  const shortEvents = new Set<string>();
  for (const a of answers) {
    const key = figureKey({ ...a, connectionId: product.id });
    if (taken.has(key)) continue;
    if (a.ok) {
      // Everyone did it once: how often says nothing who did it doesn't.
      if (a.kind === "often") {
        const who = answers.find((x) => x.ok && x.kind === "who" && x.event === a.event);
        if (who?.ok && who.value === a.value) continue;
      }
      // Words approved for an earlier month, then withdrawn, are still the brand's own words for it.
      const before = mine.find((f) => figureKey(f) === key);
      const beside = heldBy({ ...a, connectionId: product.id }, all);
      if (beside) notYet.push({ key: askKey({ ...a, connectionId: product.id }), name: nameOf(a), tooFew: false, why: heldWhy(beside), firstWeek: a.kind === "first_week" });
      else waiting.push(offerOf(a, brand, { words: before?.words, last: lastDecision(mine, key) }));
      continue;
    }
    const why = asked.has(askKey({ ...a, connectionId: product.id })) ? null : whyNot(a);
    // A stop of the brand is why for all of them, so a note says it once.
    if (!why || a.gap === "brand_stopped") continue;
    // One line an event: too few people is why each of its figures waits.
    if (a.event && a.kind !== "first_week") {
      if (shortEvents.has(a.event)) continue;
      shortEvents.add(a.event);
    }
    notYet.push({ key: askKey({ ...a, connectionId: product.id }), name: nameOf(a), tooFew: a.gap === "too_few", why, firstWeek: a.kind === "first_week" });
  }

  return {
    product: productNameOf(product),
    approved: rows,
    withdrawn: withdrawn.map((f) => ({
      id: f.id,
      kind: f.kind,
      event: f.event,
      step: f.step,
      line: figureLine(f, f.words),
      counted: countedLine(f),
      withdrawnBy: nameOfUser(f.withdrawnBy ?? ""),
      withdrawnAt: f.withdrawnAt ?? f.updatedAt,
      articles: newestFirst(f.articles),
    })),
    waiting,
    // What happened, then what people do in their first week, each most frequent first.
    notYet: [...notYet.filter((r) => !r.firstWeek), ...notYet.filter((r) => r.firstWeek)].map(({ firstWeek: _f, ...r }) => r),
    notes: live ? notesOf(counted, productNameOf(product)) : [`${productNameOf(product)} isn't connected as your live product now, so new articles don't use its figures.${approved.length ? " You can still withdraw one." : ""}`],
    live,
    failed: answers.some((a) => !a.ok && a.gap === "unreadable"),
    approvedCount: all.filter((f) => isInDate(f, now)).length,
    max: BRAND_FIGURE_LIMITS.MAX_APPROVED,
  };
}

const newestFirst = (articles: readonly FigureArticle[]): FigureArticle[] => [...articles].sort((a, b) => b.at.localeCompare(a.at));

/** The articles that state any month of this figure the brand still stands by, newest first, each once. */
function articlesOf(all: readonly BrandFigure[], f: BrandFigure): FigureArticle[] {
  const key = figureKey(f);
  const byRef = new Map<string, FigureArticle>();
  for (const a of all.filter((x) => x.status !== "withdrawn" && figureKey(x) === key).flatMap((x) => x.articles)) {
    const kept = byRef.get(a.ref);
    if (!kept || a.at > kept.at) byRef.set(a.ref, a);
  }
  return newestFirst([...byRef.values()]).slice(0, BRAND_FIGURE_LIMITS.MAX_ARTICLES);
}
