import { forTenant, peekWorkRefs, readDeliveryCopy, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { MeaningKey } from "@/lib/metrics/meanings";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { loopsSourceRepo } from "@/lib/loops/operators";
import { countsFor } from "@/lib/loops/count";
import { isLoopsEnabled } from "@/lib/loops/flags";
import { isImageStyleVersionsOn } from "@/lib/content/imageStyle/flags";
import { isUsageMeterEnabled } from "@/lib/plans/flags";
import { teamMemberNames } from "@/lib/team/names";
import type { Region } from "@/lib/types/tenant";
import { isWorkDeliveryEnabled, isWorkKindLearningOn, isWorkSignalsEnabled, isWorkVizzyEnabled } from "./flags";
import { kindBrandOf, kindHabits } from "./kindHabits";
import type { KindHabits } from "./measureKind";
import { buildFacts, copyDocId, ownRepo } from "./delivery/copy";
import { deliveryView, deliveryWorkFacts, type DeliveryCopyFacts, type DeliveryView } from "./delivery/view";
import { DELIVERY_WORDS, permissionLine } from "./delivery/words";
import { filtersOf, type WorkFilters } from "./inputs";
import { anyFilter, rowOf, type RowView, type WorkRow } from "./list";
import { logDay, type LogDayView } from "./log";
import { meaningChoices, typedLinkWords } from "./form";
import { dayIn, partOf } from "./schedule";
import { countsProductEvent, eventLabelOf, eventLabelsFor } from "./counted";
import { brandChoices, checkLineOf, countShownChecks, listTasks, loadTasks, pickerReadOf, readTaskPage, shownOn, type WorkTaskPage } from "./service";
import { brandForTask, brandIn, mapLimit, multiBrandOf, nowOf, seesBrand, workNameOf, workScopeFor, zoneForTask, type WorkBrand, type WorkDeps, type WorkScope } from "./scope";
import { codingAgentWords, logDraftHref, partLine, SUGGESTED_FIELD_LABEL, WORK_COPY, type OperatorCounting } from "./screenWords";
import { namesFor } from "./agentApi";
import { WORK_KEY_APP_LABEL } from "./keys/types";
import { getAgentAction } from "@/lib/ontology/agentActions";
import { stageLabel } from "./stages";
import { retroSuggestionOf, suggestedMeasureText, suggestionOf } from "./suggestion";
import { retroCheckLine, seesRetro } from "./retro";
import { LOOPS_SECTION_HREF } from "./retroView";
import { isAgentRecordEnabled } from "@/lib/agentRecord/flags";
import { onOpenList, SET_BY_MEASURE, type WorkStatus, type WorkTask } from "./types";
import { WORK_MESSAGES } from "./words";
import { suggestionForForm } from "./suggestions";
import type { SuggestedTask } from "./suggestion";
import type { AgentActionId } from "@/lib/types/agentAction";
import { chatChoiceOf, DRAFT_COPY, logDraftLine, type ChatChoice, type DecisionDraft } from "./draft";
import { agentChipsFor, logAgentsFor, taskAgentsFor } from "./agentScreens";
import type { LogAgents, TaskAgents } from "./taskAgents";
import { readDecisionDraft, readLogDraft } from "./drafts";
import type { EntryState, WorkLink } from "./types";

/**
 * What Work's four screens show (ADR-0020), read on the server and handed to the pages as plain
 * data: the list, one task, the add page and the Log. Who sees what, the filters, the order and
 * every rule come from the service (src/lib/work/service.ts); this adds what only a screen needs,
 * such as idea names, the connected products a measure can count, the open tasks a blocker can
 * name, and whether Vizzy's Work tools are on. Server only: it reads switches, settings and
 * Firestore. Nothing here is read from the request but the filters, a ref and a day.
 */

export type ScreenGate = { ok: true; scope: WorkScope } | { ok: false; message: string };

/** Who the person is in Work, or the words for why Work can't show anything. */
export async function screenScope(ctx: TenantContext, deps: WorkDeps = {}): Promise<ScreenGate> {
  const r = await workScopeFor(ctx, deps);
  if (r.ok) return r;
  return { ok: false, message: r.why === "no_organisation" ? WORK_MESSAGES.no_organisation : WORK_COPY.noBrand };
}

/** What every Work screen's header knows. */
export interface WorkChrome {
  /** The organisation's name, or the brand's when it is on its own or in the brand view. */
  name: string;
  view: WorkScope["view"];
  owner: boolean;
  oneBrand: boolean;
  /** The organisation the person sees has more than one brand (multiBrandOf): the list has a Brand column and filter, and forms ask. */
  multiBrand: boolean;
  /** Not an admin of the brand and not an owner: reads the member note. */
  member: boolean;
  sessionBrand: { id: string; name: string };
  canImport: boolean;
  canDelete: boolean;
  /** Vizzy's Work tools are on (WORK_VIZZY_ENABLED): the screens may offer them. */
  workVizzy: boolean;
  /** Launches are called ideas (isIdeaWordsEnabled()). */
  ideaWords: boolean;
  /** Work's delivery line is on (WORK_DELIVERY_ENABLED, ADR-0038): the screens show where pull requests are. */
  workDelivery: boolean;
  /** Approve asks why, optionally (WORK_SIGNALS_ENABLED). Missing while the switch is off. */
  workSignals?: true;
  me: string;
}

function chromeOf(scope: WorkScope): WorkChrome {
  return {
    // Handed whole to client components: the brand view never carries the organisation's name.
    name: workNameOf(scope),
    view: scope.view,
    owner: scope.owner,
    oneBrand: scope.oneBrand,
    multiBrand: multiBrandOf(scope),
    member: !scope.owner && scope.ctx.role !== "admin",
    sessionBrand: { id: scope.session.id, name: scope.session.name },
    canImport: scope.canImport,
    canDelete: scope.canDelete,
    workVizzy: isWorkVizzyEnabled(),
    ideaWords: isIdeaWordsEnabled(),
    workDelivery: isWorkDeliveryEnabled(),
    ...(isWorkSignalsEnabled() ? { workSignals: true as const } : {}),
    me: scope.userId,
  };
}

const regionDbOf = (deps: WorkDeps, region: Region): FirestoreLike | undefined => deps.regionDb?.(region);
const brandRepo = (b: WorkBrand, deps: WorkDeps) => forTenant({ tenantId: b.id, region: b.region, source: "system" }, regionDbOf(deps, b.region));

/** Idea names by "brandId:ideaId", read one by one in the brands the person sees (at most 60). */
async function ideaNames(scope: WorkScope, pairs: Iterable<[string, string]>, deps: WorkDeps): Promise<Record<string, string>> {
  const wanted = [...new Map([...pairs].map(([b, i]) => [`${b}:${i}`, [b, i] as const])).values()].slice(0, 60);
  const out: Record<string, string> = {};
  await mapLimit(wanted, 6, async ([brandId, ideaId]) => {
    const b = brandIn(scope, brandId);
    if (!b) return;
    try {
      const c = await brandRepo(b, deps).campaigns.getById(ideaId);
      if (c) out[`${brandId}:${ideaId}`] = c.waitlistName;
    } catch {
      // Unread: the row says "An idea" (or "A launch").
    }
  });
  return out;
}

const ideasOf = (t: WorkTask): Array<[string, string]> => [
  ...(t.ideaId && t.ideaBrandId ? [[t.ideaBrandId, t.ideaId] as [string, string]] : []),
  ...t.typedLinks.flatMap((l) => (l.kind === "idea" ? [[l.brandId, l.ideaId] as [string, string]] : [])),
];

// --- The list ----------------------------------------------------------------------------------

export interface ListScreen extends WorkChrome {
  filters: WorkFilters;
  brands: Array<{ id: string; name: string }>;
  rows: WorkRow[];
  counts: { open: number; mustHave: number; due: number };
  regionsDown: string[];
  /** Regions holding more tasks than Work reads at once (5,000 in each): some are missing here. */
  regionsFull: string[];
  unreadable: number;
  /** No task at all yet: the first visit. */
  empty: boolean;
  /** The organisation builds software (K's Work slice, decision 23): Connect an AI app and the foot line about Work keys show. */
  buildsSoftware: boolean;
  /**
   * Owners and admins, while the delivery line is on (ADR-0038): one line when a pull request on
   * the list can't be read because the GitHub App doesn't ask for the reads, or an installation
   * hasn't accepted them. Null otherwise.
   */
  deliveryAccess: string | null;
}

/** The list's one line about GitHub access, for owners and admins: the App first, then an installation. */
export function deliveryAccessLine(scope: Pick<WorkScope, "owner" | "canDelete">, views: ReadonlyArray<Pick<RowView, "delivery">>): string | null {
  if (!(scope.owner || scope.canDelete)) return null;
  const waits = views.flatMap((v) => v.delivery?.prs ?? []).filter((p) => p.waiting);
  if (waits.some((p) => p.waiting!.why === "app_missing")) return DELIVERY_WORDS.appMissing;
  const permission = waits.find((p) => p.waiting!.why === "permission");
  return permission ? permissionLine(permission.account) : null;
}

/** The list's filters from the address, as the list uses them: a brand the person can't use is dropped, and the brand view has none. */
export function listFiltersOf(scope: WorkScope, params: URLSearchParams): WorkFilters {
  let filters = filtersOf(params);
  if (filters.brand && filters.brand !== "none" && !brandIn(scope, filters.brand)) filters = { ...filters, brand: null };
  if (scope.view === "brand") filters = { ...filters, brand: null };
  return filters;
}

/** The one list with the filters in the address. A brand filter the person can't use is dropped, so a stale link still opens. */
export async function listScreen(scope: WorkScope, params: URLSearchParams, deps: WorkDeps = {}): Promise<ListScreen> {
  let filters = listFiltersOf(scope, params);
  let r = await listTasks(scope, filters, deps);
  if (!r.ok) {
    filters = { ...filters, brand: null };
    r = await listTasks(scope, filters, deps);
  }
  if (!r.ok) throw new Error(`[work] the list refused: ${r.error}`);
  const list = r.value;
  let empty = false;
  if (list.tasks.length === 0 && list.counts.open === 0 && !anyFilter(filters)) {
    const all = await listTasks(scope, { ...filters, status: "all" }, deps);
    empty = all.ok && all.value.tasks.length === 0 && all.value.regionsDown.length === 0;
  }
  const [names, agents] = await Promise.all([
    ideaNames(scope, list.tasks.flatMap((v) => ideasOf(v.task)), deps),
    agentChipsFor(
      scope,
      list.tasks.map((v) => v.task),
      deps,
    ),
  ]);
  const now = nowOf(deps);
  return {
    ...chromeOf(scope),
    filters,
    brands: list.brands.map((b) => ({ id: b.id, name: b.name })),
    rows: list.tasks.map((v) => {
      const row = rowOf(v, { timeZone: zoneForTask(scope, v.task), now, ideaName: (b, i) => names[`${b}:${i}`], ideaWords: isIdeaWordsEnabled() });
      const chip = agents.chips[v.task.id];
      return chip ? { ...row, agent: chip } : row;
    }),
    counts: list.counts,
    regionsDown: list.regionsDown.map((d) => d.name),
    regionsFull: list.regionsFull.map((d) => d.name),
    unreadable: list.unreadable,
    empty,
    buildsSoftware: agents.buildsSoftware,
    deliveryAccess: isWorkDeliveryEnabled() ? deliveryAccessLine(scope, list.tasks) : null,
  };
}

// --- What a form can name ----------------------------------------------------------------------

export interface OpenTaskOption {
  ref: number;
  title: string;
  status: WorkStatus;
}

export interface ProductOption {
  id: string;
  name: string;
  /** The events its catalog names. Others can be typed. */
  events: Array<{ name: string; label: string }>;
}

export interface BrandOption {
  id: string;
  name: string;
  region: Region;
  timeZone: string;
  /** Today in the brand's zone, for the check's quick picks. */
  today: string;
  repos: Array<{ provider: "github" | "gitlab"; fullPath: string }>;
  products: ProductOption[];
  /** The brand's word for conversions, from its newest task that has one. */
  word: string | null;
}

/** What the add page and the task page offer: brands, ideas, products, repos, open tasks and meanings. */
export interface FormOptions {
  brands: BrandOption[];
  /** Whole business is a choice (owners, and a one brand organisation). */
  wholeBusiness: boolean;
  ideas: Array<{ value: string; label: string }>;
  openTasks: OpenTaskOption[];
  meanings: MeaningKey[];
  operator: boolean;
  /** This copy's own repo, for the loop line (operators only, else null). */
  loopsRepo: string | null;
  /** What Work can count for an operator's purpose, type or loop kind, for the picker's hint (operators only, else null). */
  counting: OperatorCounting | null;
}

async function productsOf(b: WorkBrand, deps: WorkDeps): Promise<ProductOption[]> {
  try {
    const rows = await brandRepo(b, deps).productConnections.find({ limit: 50 });
    return rows
      .filter((c) => c.status !== "revoked")
      .map((c) => ({ id: c.id, name: c.name, events: (c.catalog?.events ?? []).slice(0, 100).map((e) => ({ name: e.name, label: e.label || e.name })) }));
  } catch {
    return [];
  }
}

async function ideaChoicesOf(scope: WorkScope, brands: readonly WorkBrand[], deps: WorkDeps): Promise<FormOptions["ideas"]> {
  const per = await mapLimit(brands.slice(0, 5), 3, async (b) => {
    try {
      const rows = await brandRepo(b, deps).campaigns.find({ orderBy: [["createdAt", "desc"]], limit: 100 });
      return rows.filter((c) => !c.archivedAt).map((c) => ({ value: `${b.id}:${c.id}`, label: scope.brands.length > 1 ? `${c.waitlistName} (${b.name})` : c.waitlistName }));
    } catch {
      return [];
    }
  });
  return per.flat();
}

/** The brand's word for conversions on its newest task that keeps one. */
function wordsOf(tasks: readonly WorkTask[]): Map<string, string> {
  const out = new Map<string, string>();
  const newest = [...tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  for (const t of newest) {
    const brand = t.brandId;
    if (!brand || out.has(brand) || !t.measure || t.measure.kind === "done") continue;
    const word = [t.measure, t.measure.then].find((p) => p && p.kind === "moves" && p.meaning === "conversions" && p.word);
    if (word && word.kind === "moves" && word.word) out.set(brand, word.word);
  }
  return out;
}

async function formOptions(scope: WorkScope, deps: WorkDeps, o: { self?: WorkTask; current?: MeaningKey | null } = {}): Promise<FormOptions> {
  const choices = brandChoices(scope);
  const now = nowOf(deps);
  const [loaded, ideas, products] = await Promise.all([
    loadTasks(scope, pickerReadOf(scope), deps),
    ideaChoicesOf(scope, choices.brands, deps),
    mapLimit(choices.brands.slice(0, 5), 3, (b) => productsOf(b, deps)),
  ]);
  const words = wordsOf(loaded.tasks);
  const openTasks = loaded.tasks
    .filter((t) => t.status !== "done" && t.status !== "dropped" && t.id !== o.self?.id)
    .sort((a, b) => a.ref - b.ref)
    .slice(0, 1000)
    .map((t) => ({ ref: t.ref, title: t.title, status: t.status }));
  const own = loopsSourceRepo();
  return {
    brands: choices.brands.map((b, i) => ({
      id: b.id,
      name: b.name,
      region: b.region,
      timeZone: b.timeZone,
      today: dayIn(now, b.timeZone),
      repos: b.repos,
      products: products[i] ?? [],
      word: words.get(b.id) ?? null,
    })),
    wholeBusiness: choices.wholeBusiness,
    ideas,
    openTasks,
    meanings: meaningChoices({ operator: scope.operator, current: o.current ?? null }),
    operator: scope.operator,
    loopsRepo: scope.operator ? own : null,
    counting: scope.operator ? { loops: isLoopsEnabled(), images: isImageStyleVersionsOn(), learners: countsFor("loop_learn"), meter: isUsageMeterEnabled() } : null,
  };
}

// --- The add page ------------------------------------------------------------------------------

export interface AddScreen extends WorkChrome {
  nextRef: number;
  /** The brand a new task starts tagged with: the session brand. */
  defaultBrandId: string;
  options: FormOptions;
  /** The kinds of win each brand's team keeps setting over the rule, by brand id (WORK_KIND_LEARNING_ENABLED). Missing while the switch is off. */
  kindHabits?: Record<string, KindHabits>;
}

export async function addScreen(scope: WorkScope, deps: WorkDeps = {}): Promise<AddScreen> {
  const [nextRef, options, habits] = await Promise.all([peekWorkRefs(scope.organisationId, deps.controlDb), formOptions(scope, deps), isWorkKindLearningOn() ? kindHabitsByBrand(scope, deps) : undefined]);
  return { ...chromeOf(scope), nextRef, defaultBrandId: scope.session.id, options, ...(habits ? { kindHabits: habits } : {}) };
}

/** What each brand's team keeps setting, for every brand the add page offers and the one the person works in, which a whole business task is suggested from. */
async function kindHabitsByBrand(scope: WorkScope, deps: WorkDeps): Promise<Record<string, KindHabits>> {
  const brands = [...new Map([scope.session, ...brandChoices(scope).brands].map((b) => [b.id, b])).values()];
  return Object.fromEntries(await mapLimit(brands, 6, async (b) => [b.id, await kindHabits(b, deps)] as const));
}

/** Edit then add (from Review): the add page filled with Vizzy's suggestion. */
export interface SuggestionScreen extends AddScreen {
  suggestion: {
    actionId: AgentActionId;
    rev: number;
    title: string;
    description: string;
    stage: SuggestedTask["stage"];
    brandId: string | null;
    typedLinks: SuggestedTask["typedLinks"];
    proposed: SuggestedTask["proposed"];
    measure: SuggestedTask["measure"];
    from: string;
    /** A coding agent's suggestion (K's Work slice): who sent it ("Claude Code, with your key") and its app. Left out for Vizzy's. */
    agent?: { words: string; app: string };
    /**
     * A weekly retro card (LOOPS_RETRO_ENABLED, an operator's only): the week it came from, its
     * intent and why the retro suggests it, so the page says "New task from the weekly retro".
     */
    retro?: { week: string; intent: "fix" | "enhance"; why: string };
  };
}

/**
 * The add page for Edit then add, or the words for why the suggestion can't be added (gone,
 * decided, or for a brand the person can't see). The task and the suggestion's result are written
 * in one transaction, so the brand picker offers only brands kept in the session brand's region,
 * and the whole business where the person may choose it.
 */
export async function suggestionScreen(
  scope: WorkScope,
  id: AgentActionId,
  deps: WorkDeps = {},
): Promise<{ ok: true; screen: SuggestionScreen } | { ok: false; message: string; task?: { ref: number; title: string } }> {
  const r = await suggestionForForm(scope, id, deps);
  // One added already says which task it became, so the page links it rather than Review.
  if (!r.ok) return { ok: false, message: r.message, ...(r.task ? { task: r.task } : {}) };
  const base = await addScreen(scope, deps);
  const s = r.value.suggestion;
  const brands = base.options.brands.filter((b) => b.region === scope.session.region);
  const key = r.value.agent;
  const agent = key
    ? {
        words: codingAgentWords(key.id, scope.userId, await namesFor(scope, [key.userId], deps), { [key.id]: { app: key.app, userId: key.userId } }),
        app: WORK_KEY_APP_LABEL[key.app],
      }
    : null;
  return {
    ok: true,
    screen: {
      ...base,
      defaultBrandId: s.brandId ?? scope.session.id,
      options: { ...base.options, brands },
      suggestion: {
        actionId: r.value.actionId,
        rev: r.value.rev,
        title: s.title,
        description: s.description,
        stage: s.stage,
        brandId: s.brandId,
        typedLinks: s.typedLinks,
        proposed: s.proposed,
        measure: s.measure,
        from: s.from,
        ...(agent ? { agent } : {}),
        ...(r.value.retro ? { retro: r.value.retro } : {}),
      },
    },
  };
}

// --- One task ----------------------------------------------------------------------------------

export interface TaskScreen extends WorkChrome {
  page: WorkTaskPage;
  /** Today in the task's zone. */
  today: string;
  /** Idea names by "brandId:ideaId". */
  ideaNames: Record<string, string>;
  options: FormOptions;
  /** The brands its Brand picker offers: the task never moves region, so only brands kept where it is. */
  brandChoices: Array<{ id: string; name: string }>;
  /** The brand a measure counts for, and its connected products. */
  measureBrand: { id: string; name: string; products: ProductOption[] } | null;
  /** The kinds of win the task's brand's team keeps setting over the rule (WORK_KIND_LEARNING_ENABLED). Missing while the switch is off. */
  kindHabits?: KindHabits;
  /** Make it an idea: the New idea page, filled in, when the idea would be in the session brand. */
  makeIdeaHref: string | null;
  /** The part of the measure a due measure's check asks about, in words. */
  checkPartLine: string | null;
  /** The ref of the task an after_task check waits for, when the person sees it. */
  afterRef: number | null;
  /**
   * On a task added from a Vizzy suggestion: where Vizzy wrote it from, what it suggested for each
   * field the person changed, and, while the Log lists Vizzy's drafts, the suggestion's row there
   * (the day it was made and the link), so the task shows where it came from in the one list.
   */
  suggested: {
    from: string;
    edited: Array<{ label: string; was: string }>;
    log: { day: string; href: string } | null;
    /**
     * A task added from the weekly retro's card (LOOPS_RETRO_ENABLED): when the retro suggested it,
     * for History's first line, and, for an operator only, why it did (its evidence in words,
     * floored, with people named), the week's entry on the Log and the Loops section when the
     * evidence is counts across brands. Anyone else's page gets `at` alone.
     */
    retro?: { at: string; why?: { words: string; logHref: string; loopsHref: string | null } };
  } | null;
  /** Opened from a decision Vizzy or a coding agent drafted (`?decision=aa_…`): the draft to choose on, or why it can't be. */
  draftedDecision: DraftedDecision | { gone: string } | null;
  /** Coding agents on the task (K's Work slice, WORK_KEYS_ENABLED; NO_AGENTS while off). */
  agents: TaskAgents;
  /**
   * Where the task's pull requests are (WORK_DELIVERY_ENABLED, ADR-0038): the line's rungs, notes
   * and switch readings, or null while off or with no pull request link.
   */
  delivery: DeliveryView | null;
  /**
   * On a task added from the weekly retro's card (LOOPS_RETRO_ENABLED): for an operator, the retro's
   * own reading of it from its newest entries (null when none follows it yet); for anyone else, the
   * line that says only the people who run the copy see the count. Null on any other task.
   */
  retroCheck: string | null;
}

/** A decision Vizzy or a coding agent drafted, as the task page offers it: the person chooses, and it saves. */
export interface DraftedDecision {
  id: AgentActionId;
  rev: number;
  question: string;
  options: DecisionDraft["options"];
  recommended: DecisionDraft["recommended"];
  /** Who drafted it: "Vizzy", or a coding agent's app ("Claude Code"). */
  by?: string;
  /** The choice a coding agent's person made in chat (WORK_SIGNALS_ENABLED). */
  chat?: ChatChoice;
}

/**
 * What Vizzy suggested for a task added from its suggestion, read from the suggestion (kept in
 * the agent_actions of the brand it was added from, in the task's region), or null when it can't
 * be read. Only for someone who sees that brand: a suggestion made in another brand's chat stays
 * that brand's (decision 7), as does one from before the brand moved organisation.
 */
async function suggestedOf(scope: WorkScope, task: WorkTask, deps: WorkDeps): Promise<TaskScreen["suggested"]> {
  if (task.origin.kind !== "suggestion" || !brandIn(scope, task.addedFrom)) return null;
  try {
    const a = await getAgentAction({ tenantId: task.addedFrom, region: task.region, source: "system" }, task.origin.agentActionId, { db: deps.regionDb?.(task.region) });
    // A weekly retro card's task: the words it wrote are everyone's who sees the task; its evidence stays on the card, for operators.
    const card = a && task.origin.agent === "retro" ? retroSuggestionOf(a) : null;
    const s = a ? (task.origin.agent === "retro" ? (card?.task ?? null) : suggestionOf(a)) : null;
    if (!a || !s || a.target.id !== task.id) return null;
    const raw = (a.result as { edited?: unknown } | null)?.edited;
    const edited = Array.isArray(raw) ? raw.filter((f): f is string => typeof f === "string" && Object.hasOwn(SUGGESTED_FIELD_LABEL, f)) : [];
    const was = (field: string): string => {
      if (field === "title") return s.title;
      if (field === "description") return s.description || WORK_COPY.noMeasure;
      if (field === "stage") return s.stage ? stageLabel(s.stage) : WORK_COPY.noStage;
      if (field === "brandId") return brandIn(scope, s.brandId)?.name ?? WORK_COPY.wholeBusinessLabel;
      if (field === "typedLinks") return s.typedLinks.length ? s.typedLinks.map((l) => typedLinkWords(l, { ideaWords: isIdeaWordsEnabled() }).label).join(", ") : WORK_COPY.noMeasure;
      return suggestedMeasureText(s) ?? WORK_COPY.noMeasure;
    };
    // The Log lists the suggestion on the day it was made while the record and Vizzy's Work tools are on, to those who see it.
    // A coding agent's isn't on the Log's Drafts from Vizzy (logDrafts.ts), so it links no row there.
    const logDay = dayIn(new Date(a.createdAt), scope.session.timeZone);
    const log = a.agent === "vizzy" && isAgentRecordEnabled() && isWorkVizzyEnabled() && seesBrand(scope, s.brandId) ? { day: logDay, href: logDraftHref(logDay, a.id) } : null;
    const retro = card
      ? {
          at: a.createdAt,
          ...(seesRetro(scope) && card.retro.why.trim()
            ? { why: { words: card.retro.why, logHref: `/admin/work/log?day=${logDay}`, loopsHref: a.signals.some((x) => x.kind === "fleet_cell") ? LOOPS_SECTION_HREF : null } }
            : {}),
        }
      : null;
    return { from: s.from, edited: edited.map((f) => ({ label: SUGGESTED_FIELD_LABEL[f]!, was: was(f) })), log, ...(retro ? { retro } : {}) };
  } catch {
    return null;
  }
}

/** A drafted decision for this task, or the words for why it can't be chosen on. */
async function draftedDecisionOf(scope: WorkScope, task: WorkTask, id: string | null | undefined, deps: WorkDeps): Promise<TaskScreen["draftedDecision"]> {
  if (!id) return null;
  const r = await readDecisionDraft(scope, id, deps);
  if (!r.ok) return { gone: r.error === "draft_decided" ? DRAFT_COPY.decisionDraftGone : r.message };
  const d = r.value.draft;
  if (d.taskId !== task.id) return { gone: WORK_MESSAGES.draft_missing };
  const by = r.value.by.kind === "coding_agent" ? WORK_KEY_APP_LABEL[r.value.by.app] : "Vizzy";
  const chat = isWorkSignalsEnabled() && r.value.by.kind === "coding_agent" ? chatChoiceOf(d, { app: by, mine: r.value.by.userId === scope.userId }) : null;
  return { id: r.value.actionId, rev: r.value.rev, question: d.question, options: d.options, recommended: d.recommended, by, ...(chat ? { chat } : {}) };
}

/**
 * This copy's own repo and the commit it runs, for the delivery line (ADR-0038): the commit the
 * lane counted in this copy's delivery_copy document, else the build's own. Its own repo is
 * LOOPS_SOURCE_REPO, else the build's. A failed read never fails the page.
 */
async function deliveryCopyOf(deps: WorkDeps): Promise<DeliveryCopyFacts> {
  const facts = buildFacts();
  const stored = await readDeliveryCopy(copyDocId(), deps.controlDb).catch(() => null);
  return { repo: ownRepo(facts), commit: stored?.commit ?? facts.commit, branch: stored?.branch ?? facts.branch, from: stored?.commit ? stored.from : facts.from };
}

/** One task the person sees, with what its forms offer, or null (not found, never forbidden). */
export async function taskScreen(scope: WorkScope, ref: number, deps: WorkDeps = {}, opts: { decisionDraft?: string | null } = {}): Promise<TaskScreen | null> {
  const r = await readTaskScreen(scope, ref, deps, { ...opts, agentDrafts: true });
  return r && "unread" in r ? null : r;
}

/**
 * The same, or the names of the regions that didn't answer when none that did holds the task.
 * `agentDrafts`: the decisions coding agents drafted on it, which the task page lists.
 */
async function readTaskScreen(scope: WorkScope, ref: number, deps: WorkDeps, opts: { decisionDraft?: string | null; agentDrafts?: boolean }): Promise<TaskScreen | { unread: string[] } | null> {
  const r = await readTaskPage(scope, ref, deps);
  if ("unread" in r) return { unread: r.unread.map((d) => d.name) };
  if (!r.ok) return null;
  const page = r.value;
  const task = page.task;
  const current = [task.measure, task.measure && task.measure.kind !== "done" ? task.measure.then : null].find((p) => p && p.kind === "moves");
  // The delivery line's summary is on the page only while its switch is on (viewOf).
  const summary = isWorkDeliveryEnabled() ? page.delivery : null;
  const [names, options, suggested, draftedDecision, agents, copy, retroCheck, habits] = await Promise.all([
    ideaNames(scope, ideasOf(task), deps),
    formOptions(scope, deps, { self: task, current: current && current.kind === "moves" ? current.meaning : null }),
    suggestedOf(scope, task, deps),
    draftedDecisionOf(scope, task, opts.decisionDraft, deps),
    taskAgentsFor(scope, page, deps, { drafts: opts.agentDrafts === true, skipDraft: opts.decisionDraft ?? null }),
    summary ? deliveryCopyOf(deps) : Promise.resolve(null),
    retroCheckLine(scope, task, deps),
    isWorkKindLearningOn() ? kindHabits(kindBrandOf(scope, task.brandId), deps) : undefined,
  ]);
  // The repo and commit this copy runs are for owners and admins only.
  const admin = scope.owner || scope.canDelete;
  const delivery =
    summary && copy
      ? deliveryView(summary, admin ? copy : null, { timeZone: page.timeZone, admin, now: nowOf(deps), ref: task.ref, ownRepo: copy.repo, work: deliveryWorkFacts(task, page.planLinks) })
      : null;
  const brand = brandForTask(scope, task);
  const choices = brandChoices(scope);
  const sameRegion = choices.brands.filter((b) => b.region === task.region);
  const part = partOf(task.measure, task.check?.setBy === SET_BY_MEASURE ? (task.check.which ?? null) : null);
  const product = brand ? (options.brands.find((b) => b.id === brand.id)?.products ?? (await productsOf(brand, deps))) : [];
  const event = eventLabelOf(product);
  const canIdea = task.brandId === null || task.brandId === scope.session.id;
  return {
    ...chromeOf(scope),
    // The check's line names an event as the picker does; the names add the people behind coding agents' keys and sessions.
    page: { ...page, checkLine: checkLineOf(scope, task, event), names: { ...page.names, ...agents.names } },
    today: dayIn(nowOf(deps), page.timeZone),
    ideaNames: names,
    options,
    brandChoices: sameRegion.map((b) => ({ id: b.id, name: b.name })),
    measureBrand: brand ? { id: brand.id, name: brand.name, products: product } : null,
    ...(habits ? { kindHabits: habits } : {}),
    makeIdeaHref: canIdea && task.ideaId === null ? `/admin/launches/new?name=${encodeURIComponent(task.title)}&task=${task.ref}` : null,
    checkPartLine: part ? partLine(part, { connection: (id) => product.find((p) => p.id === id)?.name, event }) : null,
    afterRef: page.checkTask && "ref" in page.checkTask ? page.checkTask.ref : null,
    suggested,
    draftedDecision,
    agents: agents.agents,
    delivery,
    retroCheck,
  };
}

// --- The open row on the list (WORK_QUICK_EDIT_ENABLED) ----------------------------------------

/**
 * The task opened in place on the list (`?open=<ref>`), read beside the list itself:
 * - `task`: its screen, as the task page has it, but never a drafted decision (those open the
 *   full page), with its row; `kept` when the list's filters leave it out, so the row stays, with
 *   a note, until it is closed.
 * - `unread`: no region that answered holds it, and these didn't answer.
 * - `none`: no task with that ref that the person sees (never "forbidden").
 */
export type OpenRow =
  | { kind: "task"; ref: number; screen: TaskScreen; row: WorkRow; kept: boolean }
  | { kind: "unread"; ref: number; regions: string[] }
  | { kind: "none"; ref: number };

export async function openRow(scope: WorkScope, ref: number, filters: WorkFilters, deps: WorkDeps = {}): Promise<OpenRow> {
  const r = await readTaskScreen(scope, ref, deps, {});
  if (r === null) return { kind: "none", ref };
  if ("unread" in r) return { kind: "unread", ref, regions: r.unread };
  const now = nowOf(deps);
  const row = rowOf(r.page, { timeZone: zoneForTask(scope, r.page.task), now, ideaName: (b, i) => r.ideaNames[`${b}:${i}`], ideaWords: isIdeaWordsEnabled() });
  return { kind: "task", ref, screen: r, row, kept: !shownOn(filters, r.page, now) };
}

// --- The Log -----------------------------------------------------------------------------------

/** A check due today, as the Log draws it. */
export interface LogCheck {
  ref: number;
  title: string;
  brandName: string | null;
  byMeasure: boolean;
  /** The measure it asks about and what Work counted, or the note on a person's check. */
  line: string;
  /** When the check was set: a tap on it once it moved since is refused. */
  setAt: string;
}

export interface LogScreen extends WorkChrome {
  day: Omit<LogDayView, "checks">;
  /** Open tasks, for the Tasks tab's label. */
  openCount: number;
  checks: LogCheck[];
  names: Record<string, string>;
  brandNames: Record<string, string>;
  /** For the Log box: the open tasks an entry can name, and the brands it can be for. */
  openTasks: OpenTaskOption[];
  logBrands: Array<{ id: string; name: string }>;
  wholeBusiness: boolean;
  /** Opened from a note Vizzy drafted in chat (`?draft=aa_…`), today only: the Log box filled with it, or why it can't be. */
  draft: DraftedNote | { gone: string } | null;
  /** Coding agents on the day (K's Work slice, WORK_KEYS_ENABLED; NO_LOG_AGENTS while off). */
  agents: LogAgents;
}

/** A note Vizzy drafted, as the Log box takes it: the person can change it, then saves it. */
export interface DraftedNote {
  id: AgentActionId;
  rev: number;
  /** "Workstream: note", as the box reads a line. */
  line: string;
  state: EntryState;
  ref: number | null;
  brandId: string | null;
  links: WorkLink[];
}

async function draftedNoteOf(scope: WorkScope, id: string | null | undefined, today: boolean, deps: WorkDeps): Promise<LogScreen["draft"]> {
  if (!id || !today) return null;
  const r = await readLogDraft(scope, id, deps);
  if (!r.ok) return { gone: r.error === "draft_decided" ? DRAFT_COPY.logDraftGone : r.message };
  const d = r.value.draft;
  return { id: r.value.actionId, rev: r.value.rev, line: logDraftLine(d), state: d.state, ref: d.ref, brandId: d.brandId, links: d.links };
}

/** One day of the Log, today unless a day is given, or the words for why it can't be shown. */
export async function logScreen(scope: WorkScope, day: string | null, deps: WorkDeps = {}, opts: { draft?: string | null } = {}): Promise<{ ok: true; screen: LogScreen } | { ok: false; message: string }> {
  const r = await logDay(scope, day, deps);
  if (!r.ok) return { ok: false, message: r.message };
  const draft = await draftedNoteOf(scope, opts.draft, r.value.today, deps);
  const { checks: due, ...rest } = r.value;
  // A due measure's check is counted once, when it first shows, as on the task page.
  const counted = await countShownChecks(scope, due.map((v) => v.task), deps);
  const event = await eventLabelsFor(counted.flatMap((t) => (countsProductEvent(t) ? [brandForTask(scope, t)].filter((b): b is WorkBrand => !!b) : [])), deps);
  const checks: LogCheck[] = counted.map((t, i) => {
    const byMeasure = t.check?.setBy === SET_BY_MEASURE;
    const part = partOf(t.measure, byMeasure ? (t.check?.which ?? null) : null);
    const line = byMeasure && part ? `${partLine(part, { event })} ${checkLineOf(scope, t, event) ?? ""}`.trim() : t.check?.note || (t.check?.kind === "after_task" ? WORK_COPY.afterTaskDone : WORK_COPY.checkDueText);
    return { ref: t.ref, title: t.title, brandName: due[i]!.brandName, byMeasure, line, setAt: t.check?.setAt ?? "" };
  });
  const who = [
    ...rest.inFlight.map((f) => f.by.id),
    ...rest.entries.map((e) => e.source.who.id),
    ...rest.decisions.flatMap((d) => [d.source.who.id, d.decision.chosen?.by]),
    ...rest.moved.flatMap((m) => m.rows.map((row) => row.source.who.id)),
    // Who asked for each of Vizzy's drafts, and who decided it.
    ...(rest.drafts ?? []).flatMap((d) => [d.requestedBy, d.decidedBy, d.later?.decidedBy].flatMap((a) => (a?.type === "member" && a.id ? [a.id] : []))),
    // The people the weekly retro's lines name, by id, named only now (an operator's Log only).
    ...(rest.retro?.entry.lines ?? []).flatMap((l) => l.who.flatMap((w) => (w.kind === "person" && w.id ? [w.id] : []))),
  ];
  const names: Record<string, string> = {};
  for (const b of scope.brands.slice(0, 5)) {
    Object.assign(names, await teamMemberNames({ tenantId: b.id, region: b.region, source: "system" }, who, { db: deps.controlDb, lookup: deps.lookup }));
  }
  const choices = brandChoices(scope);
  const [loaded, agents] = await Promise.all([loadTasks(scope, { brandId: scope.view === "brand" ? scope.session.id : undefined, allClosed: false }, deps), logAgentsFor(scope, r.value, names, deps)]);
  Object.assign(names, agents.names);
  return {
    ok: true,
    screen: {
      ...chromeOf(scope),
      day: rest,
      openCount: loaded.tasks.filter((t) => onOpenList(t, nowOf(deps))).length,
      checks,
      names,
      brandNames: Object.fromEntries(scope.brands.map((b) => [b.id, b.name])),
      openTasks: loaded.tasks
        .filter((t) => t.status !== "done" && t.status !== "dropped")
        .sort((a, b) => a.ref - b.ref)
        .map((t) => ({ ref: t.ref, title: t.title, status: t.status })),
      logBrands: choices.brands.map((b) => ({ id: b.id, name: b.name })),
      wholeBusiness: choices.wholeBusiness,
      draft,
      agents: agents.agents,
    },
  };
}
