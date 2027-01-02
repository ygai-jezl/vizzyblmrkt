import { z } from "zod";
import { companyScrubber } from "@/lib/audience/agentCompanies";
import { isVizzyCompanyTextEnabled, isVizzyTextFieldsEnabled } from "@/lib/audience/peopleFlags";
import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { NO_AGENT_GRANT } from "@/lib/connectors/agentApi";
import type { ConnectorActor } from "@/lib/connectors/grants";
import { getForActor } from "@/lib/connectors/service";
import { pasteHref } from "@/lib/crm/paste/review";
import { firmDomain } from "@/lib/crm/paste/rows";
import { cardStats, PASTE_CARD, PASTE_TOOL_WORDS, toolAgentSummary } from "@/lib/crm/paste/words";
import { isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";
import { readPipeline } from "@/lib/raise/pipeline/board";
import { BOARD_CAP } from "@/lib/raise/pipeline/words";
import type { TenantContext } from "@/lib/tenant";
import { vizzyReadsCompanyField, vizzyReadsField, type RecordField } from "@/lib/types/recordField";
import { countryName } from "../brief/countries";
import { isListsInChatEnabled, isRaiseBriefEnabled } from "../brief/flags";
import { FILTERS, sortFirms } from "../brief/match";
import type { Verdict } from "../brief/phrases";
import { readInvestorFirms, type FirmLine } from "../brief/read";
import { BRIEF_WORDS, cantRead, chipWords, filterLabel, firmLine, LISTS_AGENT, listLines, newestOnly, savedLine, someoneAt, thereCount } from "../brief/words";
import { searchedTooMuch } from "./admin";
import { BOARD_PATH, PICK_MAX, readFindState, reviewInvestors, searchInvestors, type FindAnswer, type FindAsk, type FindChoice, type FindDeps, type FindTool, type NotPickable } from "./find";
import { isFindInvestorsEnabled, isFoundFirmsEnabled } from "./flags";
import { readFoundFirms } from "./foundFirms";
import { withNobody } from "./onBoard";
import { CLOSED_MONTHS, cantFilterLine, closedOption, FIND_AGENT, FIND_WORDS, findErrorText, goneLine, noChoiceLine, noPlaceLine, noToolLine, showingFirms, showingLine, unnamedLine, usageLine } from "./words";

/**
 * Vizzy's find_investors (/api/agent/raise/investors): the panel's search for an admin who asks in
 * chat, and the same card from the firms they name. The brand and the person come from the signed
 * canvas token in `X-Canvas-Context`, never the request, and Vizzy searches only a connection an
 * admin let it read.
 *
 * - Filters come in words and are matched here to the tool's own choices. One that matches nothing is
 *   turned down with the choices, before any search, so a guess never uses a read.
 * - The card's rows come from the tool's answer, searched again here. Vizzy names firms by domain only.
 * - Vizzy never adds a firm: an admin adds the card.
 * - With `needsPerson` it searches nothing: it names the firms added from a search that have nobody on
 *   the board yet (RAISE_FOUND_FIRMS_ENABLED), never a person.
 * - With `onYourLists` it searches nothing either: it reads the brand's own investors as Find investors'
 *   page does (RAISE_BRIEF_ENABLED), from the fields Vizzy may read. Facts only, never a score.
 */

export type ApiResult = { status: number; body: Record<string, unknown> };
const UNAVAILABLE: ApiResult = { status: 503, body: { ok: false, error: "unavailable" } };

export async function findAgentGate(req: Request, deps: Pick<FindDeps, "db"> = {}): Promise<{ ok: true; ctx: TenantContext } | { ok: false; result: ApiResult }> {
  const no = (status: number, error: string, message?: string) => ({ ok: false as const, result: { status, body: { ok: false, error, ...(message ? { message } : {}) } } });
  if (!isVizzyRaiseEnabled() || !(isFindInvestorsEnabled() || isListsInChatEnabled())) return { ok: false, result: UNAVAILABLE };
  if (!isCanvasAuthConfigured()) return no(503, "canvas_auth_unconfigured");
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return no(401, "unauthorized");
  const ctx = tenantContextFromCanvasToken(verified.claims);
  if (ctx.role !== "admin") return no(403, "forbidden", FIND_AGENT.notYours);
  if (await searchedTooMuch(ctx, deps.db)) return no(429, "rate_limited", findErrorText({ error: "rate_limited" }));
  return { ok: true, ctx };
}

const Said = z.string().trim().min(1).max(80);
export const FindAgentBody = z
  .object({
    stage: Said.optional(),
    sector: Said.optional(),
    /** A country's or a region's name. */
    place: Said.optional(),
    closedMonths: z.number().int().min(1).max(120).optional(),
    /** The tool to search with, by name, when more than one is connected. */
    tool: Said.optional(),
    /** The firms to put on the card, by domain: with it, a card is made and nothing else comes back. */
    add: z.array(z.string().trim().min(3).max(300)).min(1).max(PICK_MAX).optional(),
    /** Only the firms that still need a person on the board: nothing else said counts, and nothing is searched. */
    needsPerson: z.literal(true).optional(),
    /** Only the investors on the brand's own lists that fit what it is raising: likewise. */
    onYourLists: z.literal(true).optional(),
  })
  .strict();
type Asked = z.infer<typeof FindAgentBody>;

/** Letters and digits only, so "pre-seed", "Pre Seed" and "pre_seed" are one. */
const plain = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/&/g, "and")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .toLowerCase();
const byLabel = (of: readonly FindChoice[], said: string) => of.find((c) => plain(c.label) === plain(said));
const byValue = (of: readonly FindChoice[], said: string) => of.find((c) => plain(c.value) === plain(said));
const labels = (of: readonly FindChoice[]) => of.map((c) => c.label);

type Matched = { ok: true; ask: FindAsk; searched: string[]; placed: boolean } | { ok: false; error: string; message: string; choices?: string[] };

/** The filters said in words, as the tool's own choices, with what was searched for in words. */
export function matchFilters(tool: Omit<FindTool, "deckStage">, said: Pick<Asked, "stage" | "sector" | "place" | "closedMonths">): Matched {
  const ask: FindAsk = {};
  const searched: string[] = [];
  for (const key of ["stage", "sector"] as const) {
    const word = said[key];
    if (!word) continue;
    const of = key === "stage" ? tool.stages : tool.sectors;
    if (!of.length) return { ok: false, error: "invalid_filters", message: cantFilterLine(tool.name, key) };
    const c = byLabel(of, word) ?? byValue(of, word);
    if (!c) return { ok: false, error: "unknown_choice", message: noChoiceLine(tool.name, key, word), choices: labels(of) };
    ask[key] = c.value;
    searched.push(c.label);
  }
  if (said.place) {
    if (!tool.countries.length && !tool.regions.length) return { ok: false, error: "invalid_filters", message: cantFilterLine(tool.name, "place") };
    const country = byLabel(tool.countries, said.place);
    const region = country ? undefined : (byLabel(tool.regions, said.place) ?? byValue(tool.regions, said.place));
    const code = country ?? (region ? undefined : byValue(tool.countries, said.place));
    if (code) ask.country = code.value;
    else if (region) ask.region = region.value;
    else return { ok: false, error: "unknown_choice", message: noPlaceLine(tool.name, said.place), choices: labels(tool.regions) };
    searched.push((code ?? region)!.label);
  }
  if (said.closedMonths) {
    if (!tool.closed) return { ok: false, error: "invalid_filters", message: cantFilterLine(tool.name, "latest close") };
    // The nearest span that covers what was asked, named in `searched` so Vizzy says which it was.
    const months = CLOSED_MONTHS.find((m) => m >= said.closedMonths!) ?? CLOSED_MONTHS[2];
    ask.closedMonths = months;
    searched.push(`${FIND_WORDS.closed}: ${closedOption(months).toLowerCase()}`);
  }
  return { ok: true, ask, searched, placed: !!ask.country };
}

const WHY: Readonly<Record<NotPickable, string>> = { here: FIND_WORDS.here, repeat: FIND_WORDS.repeat, no_site: FIND_WORDS.noSite };

const found = (tool: FindTool, m: Extract<Matched, { ok: true }>, a: FindAnswer): Record<string, unknown> => ({
  ok: true,
  status: a.firms.length ? "found" : "none",
  tool: tool.name,
  searched: m.searched,
  firms: a.firms.map((f) => ({
    name: f.name,
    domain: f.domain,
    country: f.country,
    investsAt: f.stages,
    sectors: f.sectors,
    fundSize: f.size ? { size: f.size, kind: f.sizeKind } : null,
    lastClose: f.lastClose,
    website: f.website,
    profile: f.profile,
    canAdd: f.blocked === null,
    ...(f.blocked ? { why: WHY[f.blocked] } : {}),
  })),
  showing: a.firms.length ? showingLine(a.firms.length, a.matched, a.more, tool.countries.length && !m.placed ? "country" : "filter") : FIND_WORDS.none,
  ...(a.unnamed ? { unnamed: unnamedLine(a.unnamed) } : {}),
  reads: usageLine(a.usage),
  // The stage of the brand's investor deck, when no stage was asked for: Vizzy offers it, never assumes it.
  ...(!m.ask.stage && tool.deckStage ? { deckStage: tool.deckStage.label } : {}),
});

/** The most firms named at once. */
const NEEDS_SENT = 50;

/** The firms with nobody on the board, as the board lists them: how many people there are in People already, never who. */
async function needsPerson(ctx: TenantContext, deps: FindDeps): Promise<ApiResult> {
  if (!isFoundFirmsEnabled()) return UNAVAILABLE;
  const r = await readFoundFirms(ctx, deps);
  if (!r.show) return { status: 409, body: { ok: false, error: "no_board", message: FIND_AGENT.needsNoBoard } };
  // The board leaves out a firm that someone on it names, so the same is done here.
  const board = r.firms.length ? await readPipeline(ctx, { cap: BOARD_CAP, brand: null }, { db: deps.db }) : { setUp: false as const };
  const firms = withNobody(r.firms, board.setUp ? board.columns.flatMap((c) => c.cards.map((card) => card.firm)) : []);
  const named = firms.slice(0, NEEDS_SENT);
  // With those that were too many to read: never "every firm has someone" while some weren't looked at.
  const total = firms.length + r.total - r.firms.length;
  if (!total) return { status: 200, body: { ok: true, status: "none_waiting", message: r.added ? FIND_AGENT.needsNone : FIND_AGENT.needsNoneAdded } };
  return {
    status: 200,
    body: {
      ok: true,
      status: "needs_person",
      firms: named.map((f) => ({ name: f.name, inPeople: f.people.length + f.more })),
      ...(total > named.length ? { showing: showingFirms(named.length, total) } : {}),
      // Where Find investors has its own page, that is where they are.
      ...(isRaiseBriefEnabled() ? { how: FIND_AGENT.needsHowHere, url: `${BOARD_PATH}&find=people` } : { how: FIND_AGENT.needsHow, url: BOARD_PATH }),
    },
  };
}

/** The most of the brand's own investors named at once. */
const OWN_SENT = 20;

/** The brand's own investors that fit what it is raising: the page's list and its words, and never who the people are. */
async function onYourLists(ctx: TenantContext, deps: FindDeps): Promise<ApiResult> {
  if (!isListsInChatEnabled()) return UNAVAILABLE;
  const [peopleText, companyText] = [isVizzyTextFieldsEnabled(), isVizzyCompanyTextEnabled()];
  const reads = (f: RecordField) => vizzyReadsField(f, peopleText) || vizzyReadsCompanyField(f, companyText);
  const lists = await readInvestorFirms(ctx, { db: deps.db, loadTenant: deps.tenant, reads });
  if (!lists.show) return { status: 409, body: { ok: false, error: "no_board", message: LISTS_AGENT.noBoard } };
  const { brief, hidden = [] } = lists;
  const answer = (body: Record<string, unknown>): ApiResult => ({ status: 200, body: { ok: true, ...body, url: `${BOARD_PATH}&find=1` } });
  if (!brief) return answer({ status: "save_first", message: LISTS_AGENT.saveFirst });
  const country = countryName(brief.country) ?? brief.country;
  const raising = savedLine(brief, country);
  if (!lists.firms.length) return answer({ status: "no_investors", raising, message: LISTS_AGENT.none });

  const sorted = sortFirms(lists.firms);
  const { matches, shown, silent } = sorted;
  const { said, rest } = listLines(sorted, brief, country, shown);
  const firms = await Promise.all(
    matches.slice(0, OWN_SENT).map(async (f) => {
      // Its list's own words can name someone.
      const clean = await companyScrubber(ctx, f.id, deps.db);
      const beside = (verdict: Verdict) =>
        Object.fromEntries(
          FILTERS.flatMap((k) => {
            const words = f.checks[k]?.verdict === verdict ? chipWords(k, f.checks[k], shown.includes(k)) : null;
            return words ? [[filterLabel(k, brief, country), clean(words)]] : [];
          }),
        );
      // Not known only where all it says was read: a field Vizzy can't read may say it.
      const what = firmLine({ kind: f.kind, where: f.where, from: null, addedAt: null }, new Date());
      return { name: f.name, ...(what ? { what: clean(what) } : {}), fits: beside("fits"), ...(f.hides ? {} : { notKnown: beside("unknown") }), there: thereAt(f) };
    }),
  );
  const missing = [lists.complete ? "" : BRIEF_WORDS.partial, lists.total > lists.firms.length ? newestOnly(lists.total, lists.firms.length) : ""].filter(Boolean).join(" ");
  return answer({
    status: "your_lists",
    raising,
    ...(hidden.length ? { cantRead: cantRead(hidden, companyText && peopleText) } : {}),
    // Never that a list doesn't say, when it may in a field Vizzy can't read.
    ...(silent && hidden.length ? {} : { said }),
    firms,
    ...(matches.length > firms.length ? { showing: showingFirms(firms.length, matches.length) } : {}),
    ...(rest ? { others: rest } : {}),
    ...(missing ? { missing } : {}),
  });
}

/** Whether there is someone to write to at a firm nobody has written to, and never who. */
const thereAt = (f: FirmLine): string => {
  if (f.person) return f.stage === null ? LISTS_AGENT.toWrite : someoneAt(f.stage);
  return f.people.length ? thereCount(f.people.length + f.more) : BRIEF_WORDS.nobodyThere;
};

/** One search in words, or with `add` one card from the firms named; with `needsPerson`, the firms that wait for one; with `onYourLists`, the brand's own that fit. */
export async function findAgentRun(ctx: TenantContext, raw: unknown, deps: FindDeps = {}): Promise<ApiResult> {
  const parsed = FindAgentBody.safeParse(raw);
  if (!parsed.success) return { status: 400, body: { ok: false, error: "invalid_input", issues: parsed.error.issues.slice(0, 4).map((i) => `${i.path.join(".")}: ${i.message}`) } };
  const said = parsed.data;
  if (said.onYourLists) return onYourLists(ctx, deps);
  if (said.needsPerson) return needsPerson(ctx, deps);
  if (!isFindInvestorsEnabled()) return UNAVAILABLE;
  const state = await readFindState(ctx, deps);
  if (state.show !== "button") return { status: 409, body: { ok: false, error: "none_connected", message: isRaiseBriefEnabled() ? FIND_AGENT.noneConnectedHere : FIND_AGENT.noneConnected } };
  const tools = said.tool ? state.tools.filter((t) => plain(t.name) === plain(said.tool!)) : state.tools;
  if (!tools.length) return { status: 400, body: { ok: false, error: "unknown_tool", message: noToolLine(said.tool!), choices: [...new Set(state.tools.map((t) => t.name))] } };
  const actor: ConnectorActor = { kind: "agent", agent: "vizzy", forRole: ctx.role };
  // The newest connection Vizzy may read: one it can't see answers not found, and the next is tried.
  for (const tool of tools) {
    if (!(await getForActor(ctx, actor, tool.connectionId, deps)).ok) continue;
    const m = matchFilters(tool, said);
    if (!m.ok) return { status: 400, body: { ...m } };
    const input = { connectionId: tool.connectionId, ask: m.ask };
    if (!said.add) {
      const r = await searchInvestors(ctx, actor, input, deps);
      if (r.ok) return { status: 200, body: found(tool, m, r.value) };
      if (r.error === "not_found") continue;
      return { status: r.status, body: { ok: false, error: r.error, message: findErrorText(r) } };
    }
    const r = await reviewInvestors(ctx, actor, { ...input, picked: said.add.map((d) => firmDomain(d) ?? d.toLowerCase()) }, deps);
    if (r.ok) {
      const { batch, gone, here, usage } = r.value;
      const url = pasteHref(batch.id);
      return {
        status: 200,
        body: {
          ok: true,
          status: "ready",
          id: batch.id,
          url,
          tool: tool.name,
          summary: toolAgentSummary(batch.counts.companies),
          ...(gone.length ? { gone: goneLine(gone) } : {}),
          reads: usageLine(usage),
          card: {
            kind: "paste_batch",
            id: batch.id,
            title: PASTE_TOOL_WORDS.itemTitle,
            url,
            stats: cardStats({ people: 0, companies: batch.counts.companies, skipped: here }),
            warnings: 0,
            note: PASTE_TOOL_WORDS.cardNote,
            cta: PASTE_CARD.cta,
          },
        },
      };
    }
    if (r.error === "not_found") continue;
    return { status: r.status, body: { ok: false, error: r.error, message: findErrorText(r) } };
  }
  return { status: 403, body: { ok: false, error: "no_agent_grant", message: NO_AGENT_GRANT } };
}
