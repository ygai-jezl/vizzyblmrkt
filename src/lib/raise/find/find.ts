import { z } from "zod";
import { readFieldList } from "@/lib/audience/fieldList";
import type { ConnectorActor } from "@/lib/connectors/grants";
import type { FoundInvestor, InvestorsFound } from "@/lib/connectors/investors";
import { findInvestors } from "@/lib/connectors/investors";
import type { ConnectorIcon, FindFilter, McpFind } from "@/lib/connectors/manifest";
import { FIND_FILTERS, firmsStreamOf, givesFirms } from "@/lib/connectors/manifest";
import { countryName } from "@/lib/connectors/mcp/find";
import { getConnector, listConnectors } from "@/lib/connectors/registry";
import type { ServiceDeps, ServiceResult } from "@/lib/connectors/service";
import { deterministicCompanyId } from "@/lib/crm/identifiers";
import { readToolFirms, type PasteBatchView, type PasteDeps, type ToolColumn, type ToolFirmRow } from "@/lib/crm/paste/batch";
import { isRaiseBriefEnabled } from "@/lib/raise/brief/flags";
import { toolStart, type ToolStart } from "@/lib/raise/brief/toolStart";
import { listRaiseDocs } from "@/lib/raise/docs/store";
import { todayFor } from "@/lib/raise/pipeline/due";
import { boardKind, raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { roundOf } from "@/lib/raise/shortlist/fit";
import { forTenant, type TenantContext } from "@/lib/tenant";
import { getTenantById } from "@/lib/tenant/registry";
import { CLOSED_MONTHS, FIND_MESSAGES, foundSource, type FindMessage } from "./words";

/**
 * Find investors on the investor board (ADR-0051): a brand set up for raising is told once that a
 * tool can find investors, an admin connects one, searches by a few filters and picks firms, and
 * the firms they picked become the same card a pasted list makes. No tool is named here: which ones
 * there are, what each searches by and its words all come from the connectors' own manifests.
 *
 * - Shown to admins only, on an investor board only: never on a funding (loans and grants) board.
 * - A search runs only because a person pressed Search, or asked Vizzy for one, and keeps nothing.
 *   The firms reviewed wait on their card, at most 7 days, and are companies only once an admin adds it.
 * - Reviewing the firms picked searches again on the server and takes the rows from that answer, so
 *   what is added is always the tool's own words, never something the browser sent. A firm picked
 *   that the second answer no longer holds is named, never dropped without a word.
 */

export interface FindChoice {
  value: string;
  label: string;
}

/** A connected tool that finds investors, with what a search by it can be narrowed by. */
export interface FindTool {
  connectionId: string;
  connectorId: string;
  name: string;
  icon: ConnectorIcon | null;
  initials: string | null;
  stages: FindChoice[];
  sectors: FindChoice[];
  regions: FindChoice[];
  countries: FindChoice[];
  closed: boolean;
  /** The stage to start at, from the round of the brand's investor deck, or null. */
  deckStage: FindChoice | null;
  /** Where a search on screen starts instead, once the brand has said what it is raising (RAISE_BRIEF_ENABLED). */
  start?: ToolStart;
}

/** What the board shows: the suggestion before a tool is connected, the button after, or nothing. Never both. */
export type FindState =
  | { show: "nothing" }
  | { show: "suggest"; tool: { connectorId: string; name: string; icon: ConnectorIcon | null; initials: string | null; filters: FindFilter[]; note: string | null } }
  | { show: "button"; tools: FindTool[] };

export interface FindDeps extends ServiceDeps, Pick<PasteDeps, "keepAll" | "fields" | "columnCheck" | "meaning"> {
  /** The brand's own record, for its time zone and its Not for us (tests). */
  tenant?: typeof getTenantById;
}

let countries: FindChoice[] | null = null;
/** Every country by its English name, in the order of the names, from the codes a search takes. */
export function allCountries(): FindChoice[] {
  if (countries) return countries;
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  countries = letters
    .flatMap((a) => letters.map((b) => a + b))
    .flatMap((value) => {
      const label = countryName(value);
      return label ? [{ value, label }] : [];
    })
    .sort((a, b) => a.label.localeCompare(b.label, "en"));
  return countries;
}

const filtersOf = (find: McpFind): FindFilter[] => FIND_FILTERS.filter((f) => !!find.filters[f]);

/** The investor board, and a connected tool's search on it: on Find investors' own page while that is on (RAISE_BRIEF_ENABLED). */
export const BOARD_PATH = "/admin/crm?tab=investors";
export const findPath = (): string => `${BOARD_PATH}&find=${isRaiseBriefEnabled() ? "tool" : "1"}`;

/** Whether the brand has an investor board: set up for raising, not only for loans and grants. */
export async function hasInvestorBoard(ctx: TenantContext, deps: Pick<FindDeps, "db"> = {}): Promise<boolean> {
  const rf = raiseFieldsOf((await readFieldList(ctx, "person", deps.db)).items);
  return rf.setUp && boardKind(rf.kinds) === "raising";
}

/** The brand's connected tools that find investors, the newest connection first. */
export async function investorTools(ctx: TenantContext, deps: Pick<FindDeps, "db"> = {}): Promise<Array<Omit<FindTool, "deckStage" | "start">>> {
  const rows = await forTenant(ctx, deps.db).dataConnections.find({ where: [["status", "==", "connected"]], limit: 200 });
  return rows
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .flatMap((c) => {
      const m = getConnector(c.connectorId);
      const find = m && givesFirms(m) ? firmsStreamOf(m)?.find : undefined;
      if (!m || !find) return [];
      const choices = (f: "stage" | "sector" | "region") => (find.filters[f]?.choices ?? []).map(({ value, label }) => ({ value, label }));
      return [
        {
          connectionId: c.id,
          connectorId: m.id,
          name: m.name,
          icon: m.icon ?? null,
          initials: m.initials ?? null,
          stages: choices("stage"),
          sectors: choices("sector"),
          regions: choices("region"),
          countries: find.filters.country ? allCountries() : [],
          closed: !!find.filters.closedSince,
        },
      ];
    });
}

/** What the investor board shows an admin about finding investors. */
export async function readFindState(ctx: TenantContext, deps: FindDeps = {}): Promise<FindState> {
  if (ctx.role !== "admin" || !(await hasInvestorBoard(ctx, deps))) return { show: "nothing" };
  const tools = await investorTools(ctx, deps);
  const tenantOf = () => (deps.tenant ?? getTenantById)(ctx.tenantId, deps.controlDb);
  if (tools.length) {
    // The round the brand's own investor deck is for, where a tool has that stage, and what it said it is raising. A read that fails only leaves it out.
    const decks = await listRaiseDocs(ctx, { db: deps.db }).catch(() => []);
    const round = roundOf(decks.filter((d) => d.audience === "investor" && !d.fund));
    const brief = isRaiseBriefEnabled() ? (await tenantOf().catch(() => null))?.raiseBrief : null;
    return { show: "button", tools: tools.map((t) => ({ ...t, deckStage: t.stages.find((s) => s.label === round) ?? null, ...(brief ? { start: toolStart(t, brief) } : {}) })) };
  }
  const offered = listConnectors().find((m) => givesFirms(m) && firmsStreamOf(m)?.find);
  if (!offered) return { show: "nothing" };
  if ((await tenantOf())?.raiseFindHidden) return { show: "nothing" };
  const find = firmsStreamOf(offered)!.find;
  return { show: "suggest", tool: { connectorId: offered.id, name: offered.name, icon: offered.icon ?? null, initials: offered.initials ?? null, filters: filtersOf(find), note: find.suggest ?? null } };
}

/** The filters a person picked, as the panel and Vizzy send them. */
export const FindAskSchema = z
  .object({
    stage: z.string().min(1).max(60).optional(),
    sector: z.string().min(1).max(60).optional(),
    /** An ISO 3166 code, such as DE. */
    country: z.string().min(1).max(60).optional(),
    region: z.string().min(1).max(60).optional(),
    /** Closed a fund in the last 6, 12 or 24 months. */
    closedMonths: z.union([z.literal(CLOSED_MONTHS[0]), z.literal(CLOSED_MONTHS[1]), z.literal(CLOSED_MONTHS[2])]).optional(),
  })
  .strict();
export type FindAsk = z.infer<typeof FindAskSchema>;

/** The first day of the last `months` months: the same day of an earlier month, or that month's last day. */
export function closedSince(months: number, now: Date): string {
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(now.getUTCDate(), last));
  return first.toISOString().slice(0, 10);
}

const filtersFrom = ({ closedMonths, ...rest }: FindAsk, now: Date) => ({ ...rest, ...(closedMonths ? { closedSince: closedSince(closedMonths, now) } : {}) });

/** Why a firm can't be picked: in Companies already, the same firm as a row above, or no site of its own. */
export type NotPickable = "here" | "repeat" | "no_site";

export interface FindRow extends FoundInvestor {
  /** Null when it can be picked, by its domain. */
  blocked: NotPickable | null;
}

export interface FindAnswer extends Omit<InvestorsFound, "firms"> {
  firms: FindRow[];
}

type Refused = Extract<ServiceResult<never>, { ok: false }>;
const refused = (status: 400 | 404 | 409, error: FindMessage): Refused => ({ ok: false, status, error, message: FIND_MESSAGES[error] });

/** One search, with which of its firms can be picked. */
export async function searchInvestors(ctx: TenantContext, actor: ConnectorActor, input: { connectionId: string; ask: FindAsk }, deps: FindDeps = {}): Promise<ServiceResult<FindAnswer>> {
  if (!(await hasInvestorBoard(ctx, deps))) return refused(409, "not_set_up");
  const r = await findInvestors(ctx, actor, input.connectionId, filtersFrom(input.ask, deps.now ?? new Date()), deps);
  if (!r.ok) return r;
  const repo = forTenant(ctx, deps.db);
  const here = await Promise.all(r.value.firms.map((f) => (f.domain ? repo.companies.getById(deterministicCompanyId(ctx.tenantId, f.domain)) : null)));
  const seen = new Set<string>();
  const firms = r.value.firms.map((f, i): FindRow => {
    const repeat = !!f.domain && seen.has(f.domain);
    if (f.domain) seen.add(f.domain);
    return { ...f, blocked: !f.domain ? "no_site" : here[i] ? "here" : repeat ? "repeat" : null };
  });
  return { ok: true, status: 200, value: { ...r.value, firms } };
}

/** The columns a firm's own page reads back (foundFirms.ts), so both ask for the same fields. */
export const FIRM_COLUMNS = {
  place: { header: "Headquarters", type: "text" },
  // Some of what it holds, to tell it from a field of another kind of stage.
  investsAt: { header: "Invests at", type: "multi_select", values: ["Pre-seed", "Seed", "Series A"] },
  profile: { header: "Profile page", type: "link" },
} as const;

/** The card's columns, in order. Each names what a brand would call it, so a field it has is used. */
function columnsFor(find: McpFind): ToolColumn[] {
  const { place, investsAt, profile } = FIRM_COLUMNS;
  return [
    { header: "Firm" },
    { header: "Website" },
    { header: place.header, kind: { type: place.type } },
    // Every stage the tool knows is an option from the first add, so a later one never needs a second field.
    { header: investsAt.header, kind: { type: investsAt.type, options: (find.filters.stage?.choices ?? []).map((c) => c.label) } },
    // More sectors than a field has room for options, so they are words.
    { header: "Sectors", kind: { type: "text" } },
    { header: "Fund size", kind: { type: "text" } },
    { header: "Last close", kind: { type: "date" } },
    { header: profile.header, kind: { type: profile.type } },
  ];
}

const cellsOf = (f: FoundInvestor): string[] => [
  f.name,
  f.website ?? "",
  f.country ?? "",
  f.stages.join(", "),
  f.sectors.join(", "),
  f.size ? (f.sizeKind ? `${f.size} (${f.sizeKind.toLowerCase()})` : f.size) : "",
  f.lastClose ?? "",
  f.profile ?? "",
];

/** The most firms one review takes: as many as any search gives. */
export const PICK_MAX = 50;

export interface ReviewAnswer {
  batch: PasteBatchView;
  /** Domains picked that the tool's second answer doesn't hold. */
  gone: string[];
  /** Firms picked that came into Companies meanwhile. */
  here: number;
  /** How much of the plan's reads are used after this second search, where the tool says. */
  usage: InvestorsFound["usage"];
}

/** A refusal after the second search says how much of the plan is used too: that search used one more read. */
export type Reviewed = Extract<ServiceResult<ReviewAnswer>, { ok: true }> | (Refused & { usage?: InvestorsFound["usage"] });

/**
 * The firms picked, as one card for an admin to add: the same search again, its rows taken here on
 * the server by each firm's own domain, and the card made as a paste's (readToolFirms). Nothing is in
 * Companies until an admin adds the card.
 */
export async function reviewInvestors(
  ctx: TenantContext,
  actor: ConnectorActor,
  input: { connectionId: string; ask: FindAsk; picked: readonly string[] },
  deps: FindDeps = {},
): Promise<Reviewed> {
  const picked = [...new Set(input.picked)];
  if (!picked.length) return refused(400, "pick_some");
  if (picked.length > PICK_MAX) return refused(400, "invalid_input");
  const found = await searchInvestors(ctx, actor, input, deps);
  if (!found.ok) return found;
  const { tool, firms, usage } = found.value;
  const rows: ToolFirmRow[] = picked.flatMap((domain) => {
    const f = firms.find((x) => x.domain === domain);
    return f ? [{ domain, cells: cellsOf(f) }] : [];
  });
  const gone = picked.filter((domain) => !rows.some((r) => r.domain === domain));
  if (!rows.length) return { ...refused(409, "firms_gone"), usage };
  const find = firmsStreamOf(getConnector(tool.connectorId)!)!.find;
  const now = deps.now ?? new Date();
  const tenant = await (deps.tenant ?? getTenantById)(ctx.tenantId, deps.controlDb).catch(() => null);
  const r = await readToolFirms(
    ctx,
    { source: foundSource(tool.name, todayFor(tenant?.timeZone, now)), columns: columnsFor(find), firms: rows, by: actor.kind === "agent" ? "vizzy" : "admin" },
    { db: deps.db, nowMs: now.getTime(), keepAll: deps.keepAll, fields: deps.fields, columnCheck: deps.columnCheck, meaning: deps.meaning },
  );
  if (!r.ok) return { ...refused(400, r.error === "too_large" ? "too_large" : "failed"), usage };
  if (r.outcome === "nothing_to_add") return { ...refused(409, "all_here"), usage };
  return { ok: true, status: 201, value: { batch: r.batch, gone, here: r.skipped.filter((s) => s.reason === "in_companies").length, usage } };
}
