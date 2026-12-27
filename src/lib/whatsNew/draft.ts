import { TEXT_MODEL } from "@/lib/agents/modelConfig";
import { writingLanguage } from "@/lib/i18n/writingLanguage";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { isPicksKeptEnabled } from "@/lib/loops/picks/flags";
import { WHATS_NEW_PULL_SCOPES, WHATS_NEW_SCOPES } from "@/lib/loops/registry";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { aiUsage, countAction } from "@/lib/plans/meter";
import { forTenant, getTenantById } from "@/lib/tenant";
import { isRateLimited, type RateLimitConfig } from "@/lib/tenant/rateLimit";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { LoopStamp, Made } from "@/lib/types/loopStamp";
import type { Tenant } from "@/lib/types/tenant";
import {
  WHATS_NEW_DRAFTS_A_DAY,
  whatsNewHeading,
  whatsNewOf,
  type WhatsNewDraft,
  type WhatsNewDraftLine,
  type WhatsNewDraftPull,
  type WhatsNewKind,
} from "@/lib/types/whatsNew";
import { ANALYSE_PROMPT, analysePulls, whatsNewPicksStyle, type Analysis, type PullVerdict } from "./analyse";
import { candidatesFrom, MAX_CANDIDATES, type Candidate, type Generate } from "./candidates";
import { cleanPullTitle } from "./clean";
import { isWhatsNewEnabled, isWhatsNewLearningOn } from "./flags";
import { CHECK_PROMPT, checkMeaning } from "./meaning";
import { isUnanswered, waitingOn, writtenByDefault } from "./picks";
import { presortFiles, presortPull, type PresortVerdict } from "./presort";
import { readProductPulls, type ProductRead, type ReadDeps, type ReadPull, type WhatsNewReadWhy } from "./read";
import { sectionMarkdown } from "./section";
import { createDraft, draftsToday, lastApproved, lastApprovedEnd, listDrafts } from "./store";
import { knownNames, latestMap, vocabularyOf } from "./vocabulary";
import { changesToWrite, heldByOffGroup, whatsNewTeamStyle, WRITE_PROMPT, writeLines } from "./write";

/**
 * One What's new draft for one product (Work task 39), the whole run:
 *
 * 1. Gates: the switch (503 unavailable), the product (404), its setting on (409 off), the brand's
 *    plan (403 plan), at most WHATS_NEW_DRAFTS_A_DAY a product a day (429), and a short burst limit.
 * 2. Read its pull requests merged since the last approved draft (read.ts), with file names only
 *    for the ones the pre-sort leaves.
 * 3. Pre-sort by fixed rules, then sort the rest with the model (analyse.ts), up to
 *    MAX_CANDIDATES in calls of SORT_BATCH side by side, plus any past that a person asked for.
 *    With WHATS_NEW_PICKS_LEARNING_ENABLED on it follows what was learned from the team's ticks,
 *    which a person's tick or kind on this draft always wins over.
 * 4. Write the ones in by default (features and improvements, or what was learned) and anything a
 *    person ticked in (write.ts), following what was learned from the team's edits when
 *    WHATS_NEW_LEARNING_ENABLED is on, and check each line's meaning (meaning.ts).
 * 5. Save the draft: the pull requests with their verdicts and at most 240 characters of evidence,
 *    never a description or file names, and the section as Markdown. Counted once (credits) when
 *    the model answered, and stamped for the learning loops.
 *
 * Every model call spends under the purpose whats_new. Nothing is sent or published: a person
 * approves the draft before its section goes anywhere.
 */

export const DRAFT_BURST_LIMIT: RateLimitConfig = { prefix: "whats_new_draft", burstLimit: 2, hourlyLimit: 10 };

export interface DraftInput {
  connectionId: string;
  /** A user id, or "vizzy". */
  by: string;
  /** A person's ticks, by pull request key (`owner/name#number`). */
  ticks?: Record<string, "in" | "out">;
  /** A person's kinds, by key, over the sorter's. */
  kinds?: Record<string, WhatsNewKind>;
  /** The draft they ticked and set kinds on, whole, for the defaults they chose over (PICKS_KEPT_ENABLED). */
  chosenOn?: Pick<WhatsNewDraft, "pulls"> & Partial<Pick<WhatsNewDraft, "groups" | "pullsStamp">>;
}

export interface DraftDeps {
  db?: FirestoreLike;
  now?: () => Date;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  canUse?: (ctx: TenantContext) => Promise<boolean>;
  limited?: (subject: string) => Promise<boolean>;
  readPulls?: typeof readProductPulls;
  read?: ReadDeps;
  generate?: Generate;
}

export type DraftError = "unavailable" | "not_found" | "off" | "plan" | "too_many_today" | "busy" | "nothing_merged" | WhatsNewReadWhy;

export type DraftResult =
  | { ok: true; draft: WhatsNewDraft }
  | { ok: false; status: number; error: DraftError; window?: { from: string; to: string } };

const READ_STATUS: Record<WhatsNewReadWhy, number> = {
  off: 409,
  no_repos: 409,
  no_app: 409,
  classic: 409,
  app_missing: 409,
  permission: 409,
  not_installed: 409,
  slow_down: 429,
  error: 502,
};

const keyOf = (p: { repo: string; number: number }) => `${p.repo}#${p.number}`;

export async function draftWhatsNew(ctx: TenantContext, input: DraftInput, deps: DraftDeps = {}): Promise<DraftResult> {
  if (!isWhatsNewEnabled()) return { ok: false, status: 503, error: "unavailable" };
  const now = deps.now?.() ?? new Date();
  const conn = await forTenant(ctx, deps.db).productConnections.getById(input.connectionId);
  if (!conn || conn.status === "revoked" || conn.kind !== "custom") return { ok: false, status: 404, error: "not_found" };
  const settings = whatsNewOf(conn);
  if (!settings?.enabled) return { ok: false, status: 409, error: "off" };
  const tenant = await (deps.loadTenant ?? ((id: string) => getTenantById(id, deps.db)))(ctx.tenantId).catch(() => null);
  const canUse = deps.canUse ?? ((c: TenantContext) => brandCanUse(c, "whats_new", async () => tenant));
  if (!(await canUse(ctx))) return { ok: false, status: 403, error: "plan" };
  const drafts = await listDrafts(ctx, conn.id, { db: deps.db });
  const since = lastApprovedEnd(drafts);
  if (draftsToday(drafts, now.getTime()) >= WHATS_NEW_DRAFTS_A_DAY) return { ok: false, status: 429, error: "too_many_today" };
  const limited = deps.limited ?? ((s: string) => isRateLimited(s, DRAFT_BURST_LIMIT, { db: deps.db, now: now.getTime() }));
  if (await limited(`${ctx.tenantId}:${conn.id}`)) return { ok: false, status: 429, error: "busy" };

  // 2. Read, with file names only for what the pre-sort leaves.
  const presort = (p: ReadPull): PresortVerdict | null => presortPull(p, settings) ?? presortFiles(p.files);
  const read: ProductRead = await (deps.readPulls ?? readProductPulls)(
    { settings, tenant, since, needsFiles: (p) => !presortPull(p, settings) },
    { now: () => now.getTime(), ...deps.read },
  );
  if (!read.ok) return { ok: false, status: READ_STATUS[read.why], error: read.why };
  if (!read.pulls.length) return { ok: false, status: 409, error: "nothing_merged", window: read.window };

  // 3. Pre-sort, then the model for the rest. Pre-sorted ones go last, so a person can still tick one in.
  // MAX_CANDIDATES caps only what the sorter reads: a pre-sorted one keeps its verdict however many merged,
  // and one past it that a person ticked in or gave a kind is read too, or their choice would do nothing.
  // The sorter takes them SORT_BATCH to a call (analyse.ts).
  const coded = new Map(read.pulls.map((p) => [keyOf(p), presort(p)]));
  const unsorted = read.pulls.filter((p) => !coded.get(keyOf(p)));
  const presorted = read.pulls.filter((p) => coded.get(keyOf(p)));
  const ticks = input.ticks ?? {};
  const kinds = input.kinds ?? {};
  const asked = (p: ReadPull) => ticks[keyOf(p)] === "in" || !!kinds[keyOf(p)];
  const past = unsorted.slice(MAX_CANDIDATES);
  const pastKeys = new Set(past.map(keyOf));
  const overflow = past.filter((p) => !asked(p));
  const toRead = [...unsorted.slice(0, MAX_CANDIDATES), ...past.filter(asked), ...presorted];
  const cands = candidatesFrom(toRead, conn.linkDomains ?? [], toRead.length);
  const forModel = cands.filter((c) => !coded.get(keyOf(c)));
  const usage = aiUsage(ctx, "whats_new", { db: deps.db, tenant });
  const map = await latestMap(ctx, conn.id, { db: deps.db });
  const vocabulary = vocabularyOf(conn, map);
  // What was learned is read before the call it goes into, and that read's stamp says which version
  // was followed. The product and where its period starts decide the holdback: the last approved
  // section's end, which no Draft again moves (the window read can start at "7 days ago", which
  // moves with every press), so a person can't redraw onto the other side.
  const by = input.by === "vizzy" ? { by: "vizzy" as const } : {};
  const period = `${conn.id}:${since ?? "first"}`;
  // Read whenever defaults are kept, so the share of drafts taken as offered is counted from before
  // anything is learned; without its own switch on it reads nothing learned.
  const learnedPicks =
    forModel.length && isPicksKeptEnabled()
      ? await learnedFor(ctx, "whats_new_pulls", { scope: WHATS_NEW_PULL_SCOPES[0], outputId: period, promptId: ANALYSE_PROMPT.id, ...by }, { now, db: deps.db }).catch(() => null)
      : null;
  const analysis = await analysePulls(forModel, vocabulary, { usage, generate: deps.generate }, learnedPicks?.block.rules ? whatsNewPicksStyle(learnedPicks.block.rules) : "");
  const verdicts = mergeVerdicts(cands, analysis, coded, kinds);
  // The sorter's stamp only when it sorted them all: with some left for a person, a tick isn't over its answer.
  const pullsStamp = analysis.sorted ? stamped(learnedPicks?.stamp) : null;
  const ownDefaults = isPicksKeptEnabled() ? defaultsOf(cands.filter((c) => !pastKeys.has(keyOf(c))), analysis, coded) : null;
  const defaults = ownDefaults ? defaultsChosenOver(ownDefaults, cands, { ...input, ticks, kinds }, { verdicts: analysis.verdicts, stamp: pullsStamp }) : null;
  // A tick that can't be read against what it was chosen over may still go against this sort's own answer.
  const overruled = (c: Candidate): boolean => {
    const tick = ticks[keyOf(c)];
    const own = ownDefaults?.get(c.ref);
    if (!tick || own === undefined || defaults?.has(c.ref) || coded.get(keyOf(c))) return false;
    return (tick === "in") !== (kinds[keyOf(c)] ? writtenByDefault(verdicts.get(c.ref)!.verdict) : own);
  };

  // 4. Write what code chose, then check its meaning.
  const refOfKey = new Map(cands.map((c) => [keyOf(c), c.ref]));
  const tickRefs = (t: "in" | "out") => Object.entries(ticks).filter(([, v]) => v === t).map(([k]) => refOfKey.get(k)).filter((r): r is string => !!r);
  const sorted = { verdicts: Object.fromEntries([...verdicts].map(([ref, v]) => [ref, v.verdict])), groups: analysis.groups };
  const changes = changesToWrite(cands, sorted, { in: tickRefs("in"), out: tickRefs("out") });
  const held = heldByOffGroup(sorted, { in: tickRefs("in") });
  const heading = whatsNewHeading(settings);
  // With What's new learning on, the writer follows the team's learnings for its lines too, held
  // back by the same period in a scope of their own.
  const learned =
    changes.length && isWhatsNewLearningOn()
      ? await learnedFor(ctx, "whats_new", { scope: WHATS_NEW_SCOPES[0], outputId: period, promptId: WRITE_PROMPT.id, ...by }, { now, db: deps.db }).catch(() => null)
      : null;
  const teamStyle = learned?.block.rules ? whatsNewTeamStyle(learned.block.rules) : "";
  const written = await writeLines(changes, cands, { vocabulary, heading, ...(teamStyle ? { teamStyle } : {}) }, { usage, generate: deps.generate });
  const checked = written?.lines.length
    ? await checkMeaning(written.lines, cands, { names: knownNames(vocabulary), language: await writingLanguage(usage) }, { usage, generate: deps.generate })
    : [];

  // 5. Save.
  const keyOfRef = new Map(cands.map((c) => [c.ref, keyOf(c)]));
  const writtenRefs = new Set(changes.flatMap((c) => c.refs));
  const pulls: WhatsNewDraftPull[] = [
    ...cands.map((c) => ({ ...draftPull(c, verdicts.get(c.ref)!, writtenRefs.has(c.ref), ticks[keyOf(c)] ?? null, held.has(c.ref), defaults?.get(c.ref)), ...(overruled(c) ? { overruled: true } : {}) })),
    // One a person ticked out that newer ones pushed past 150 keeps the default they chose over.
    ...overflow.map((p) => overflowPull(p, ticks[keyOf(p)] ?? null, defaults && ticks[keyOf(p)] ? defaultsThen(input).get(keyOf(p)) : undefined)),
  ];
  const lines: WhatsNewDraftLine[] = checked.map((l) => ({
    id: l.id,
    pulls: l.refs.map((r) => keyOfRef.get(r)!).filter(Boolean),
    title: l.title,
    text: l.text,
    check: l.check,
    problems: l.problems,
    note: l.note,
    original: l.original ?? null,
  }));
  const modelAnswered = (analysis.sorted && forModel.length > 0) || !!written?.lines.length;
  const promptIds = [...(forModel.length ? [ANALYSE_PROMPT.id] : []), ...(written?.lines.length ? [WRITE_PROMPT.id, CHECK_PROMPT.id] : [])];
  // The learned read's stamp only when the writer wrote lines from it, so a draft with none never
  // counts against what was learned.
  const linesStamp = written?.lines.length ? learned?.stamp : undefined;
  const made = modelAnswered ? (linesStamp ?? (await learnedFor(ctx, "whats_new", { promptId: WRITE_PROMPT.id, ...by }, { now }).catch(() => null))?.stamp ?? null) : null;
  const draft = await createDraft(
    ctx,
    {
      connectionId: conn.id,
      window: read.window,
      repos: settings.repos.map((r) => r.fullPath),
      pulls,
      groups: analysis.groups.map((g) => ({ keys: g.map((r) => keyOfRef.get(r)!).filter(Boolean) })),
      ai: lines,
      lines,
      heading,
      markdown: sectionMarkdown(heading, lines),
      left: {
        repos: read.repos.filter((r) => r.cut).map((r) => ({ repo: r.repo, cut: String(r.cut) })),
        filesLeft: read.filesLeft,
        notAnalysed: overflow.length,
        notSorted: forModel.length > 0 && !analysis.sorted,
        notWritten: changes.length > 0 && !written,
        uncited: written?.uncited ?? 0,
      },
      made: promptIds.length && modelAnswered ? { promptIds, model: TEXT_MODEL } : null,
      ...(made ? { stamp: made } : {}),
      ...(pullsStamp ? { pullsStamp } : {}),
      createdBy: input.by,
    },
    { db: deps.db, now: () => now },
  );
  if (made) await countMade(ctx, "whats_new", made, { type: "whats_new_draft", db: deps.db, now }).catch(() => undefined);
  // Draft again picks the same period's pull requests once more, so it is still the one choice.
  if (pullsStamp && !pickedAlready(drafts, pullsStamp)) await countMade(ctx, "whats_new_pulls", pullsStamp, { db: deps.db, now }).catch(() => undefined);
  // AI credits: one draft the model answered for counts once; a draft code made alone costs nothing.
  if (modelAnswered) await countAction(ctx, "whats_new_draft", 1, { db: deps.db, now: () => now }).catch(() => undefined);
  return { ok: true, draft };
}

const stamped = (made: Made | null | undefined): LoopStamp | null => (made && !("unstamped" in made) ? made : null);

/**
 * Whether a draft made since the last approval already picked with this version, on this side of the
 * holdback. By time, as a draft made before that approval, even one newer than the draft approved,
 * belongs to the period it closed. Pure.
 */
export function pickedAlready(drafts: readonly WhatsNewDraft[], stamp: LoopStamp): boolean {
  const since = lastApproved(drafts)?.approvedAt ?? "";
  return drafts.some((d) => d.createdAt > since && d.pullsStamp?.made === stamp.made);
}

interface Sorted {
  verdict: PullVerdict;
  by: WhatsNewDraftPull["sortedBy"];
  reason: string | null;
}

/** Each candidate's verdict: a person's kind over the pre-sort's over the model's. Pure. */
export function mergeVerdicts(cands: readonly Candidate[], analysis: Analysis, coded: ReadonlyMap<string, PresortVerdict | null>, kinds: Record<string, WhatsNewKind>): Map<string, Sorted> {
  const out = new Map<string, Sorted>();
  for (const c of cands) {
    const key = keyOf(c);
    const code = coded.get(key) ?? null;
    const ai = analysis.verdicts[c.ref];
    let s: Sorted = code
      ? { verdict: { ref: c.ref, kind: code.kind, off: false, why: "", evidence: "" }, by: "code", reason: code.reason }
      : { verdict: ai ?? { ref: c.ref, kind: "unclear", off: false, why: "", evidence: "", reason: "no_answer" }, by: "ai", reason: ai?.reason ?? null };
    const mine = kinds[key];
    // Theirs where the sorter agrees too, so the next Draft again still carries it (choicesOf). What
    // was learned went by the kind it had, so theirs goes by its own rule.
    if (mine) s = { verdict: { ...s.verdict, kind: mine, pick: undefined }, by: "person", reason: null };
    out.set(c.ref, s);
  }
  return out;
}

/**
 * What each candidate's default was before a person ticked it or gave it a kind: in or out, by ref.
 * One the model never answered for has none, and the draft leaves out those past MAX_CANDIDATES that
 * were read only because a person asked. Pure.
 */
export function defaultsOf(cands: readonly Candidate[], analysis: Analysis, coded: ReadonlyMap<string, PresortVerdict | null>): Map<string, boolean> {
  const sorted = mergeVerdicts(cands, analysis, coded, {});
  const held = heldByOffGroup({ verdicts: Object.fromEntries([...sorted].map(([ref, s]) => [ref, s.verdict])), groups: analysis.groups });
  const out = new Map<string, boolean>();
  for (const [ref, s] of sorted) {
    if (isUnanswered(s.reason)) continue;
    out.set(ref, writtenByDefault(s.verdict) && !held.has(ref));
  }
  return out;
}

/** The default each pull request had on the draft a person made their choices on, by key. Pure. */
const defaultsThen = (input: Pick<DraftInput, "chosenOn">): Map<string, boolean | undefined> => new Map((input.chosenOn?.pulls ?? []).map((p) => [p.key, p.byDefault]));

/**
 * The same, but for one a person ticked or gave a kind, the default on the draft they did it on:
 * sorting again may answer differently, and their choice was not over the new answer. Where that
 * draft wasn't picked with the version this one is (`now.stamp`), it is this one's own, so what was
 * learned is only ever counted against its own answers. None, so the choice teaches nothing, where:
 *
 * - that draft had none, or no answer for it;
 * - fixed rules put it where it was: code sorted it, or it waited for one that ships turned off;
 * - this sort says it is something else, so the default then doesn't go with what it is now.
 *
 * Pure.
 */
export function defaultsChosenOver(
  sorted: ReadonlyMap<string, boolean>,
  cands: readonly Candidate[],
  input: Pick<DraftInput, "ticks" | "kinds" | "chosenOn">,
  now: { verdicts?: Analysis["verdicts"]; stamp?: LoopStamp | null } = {},
): Map<string, boolean> {
  const then = new Map((input.chosenOn?.pulls ?? []).map((p) => [p.key, p]));
  const waited = waitingOn(input.chosenOn ?? {});
  const sameVersion = !now.stamp || input.chosenOn?.pullsStamp?.made === now.stamp.made;
  const defaultOf = (c: Candidate): boolean | undefined => {
    const key = keyOf(c);
    const was = input.ticks?.[key] || input.kinds?.[key] ? then.get(key) : undefined;
    if (!was) return sorted.get(c.ref);
    if (was.byDefault === undefined || isUnanswered(was.reason) || was.sortedBy === "code" || waited.has(key) || saysOtherwise(was, now.verdicts?.[c.ref])) return undefined;
    return sameVersion ? was.byDefault : sorted.get(c.ref);
  };
  return new Map(
    cands.flatMap((c) => {
      const is = defaultOf(c);
      return is === undefined ? [] : [[c.ref, is] as const];
    }),
  );
}

/** Whether a new answer says a pull request is something else than it was on a draft. A kind a person gave stays theirs, and no answer says nothing. Pure. */
function saysOtherwise(was: Pick<WhatsNewDraftPull, "kind" | "off" | "sortedBy">, now: PullVerdict | undefined): boolean {
  if (!now || isUnanswered(now.reason)) return false;
  return now.off !== was.off || (was.sortedBy !== "person" && now.kind !== was.kind);
}

/**
 * Why a pull request is in or out where its kind alone doesn't say: its group has one that ships
 * turned off, so it waits (`held`, heldByOffGroup), or what was learned chose, with no tick of a
 * person's on it. Else why code sorted it. Pure.
 */
function reasonFor(s: Sorted, written: boolean, ticked: "in" | "out" | null, held: boolean): string | null {
  if (held && !written && writtenByDefault(s.verdict)) return "group_off";
  if (s.verdict.pick && !ticked) return s.verdict.pick === "in" ? "learned_in" : "learned_out";
  return s.reason;
}

function draftPull(c: Candidate, s: Sorted, written: boolean, ticked: "in" | "out" | null, held = false, byDefault?: boolean): WhatsNewDraftPull {
  return {
    key: keyOf(c),
    repo: c.repo,
    number: c.number,
    title: c.title.slice(0, 300),
    url: c.url,
    labels: c.labels,
    kind: s.verdict.kind,
    off: s.verdict.off,
    sortedBy: s.by,
    reason: reasonFor(s, written, ticked, held),
    why: s.verdict.why,
    evidence: s.verdict.evidence,
    written,
    ticked,
    ...(byDefault === undefined ? {} : { byDefault }),
  };
}

function overflowPull(p: ReadPull, ticked: "in" | "out" | null, byDefault?: boolean): WhatsNewDraftPull {
  return {
    key: keyOf(p),
    repo: p.repo,
    number: p.number,
    title: cleanPullTitle(p.title).slice(0, 300),
    url: p.url,
    labels: p.labels.slice(0, 20).map((l) => l.replace(/[<>]/g, "").slice(0, 50)),
    kind: "unclear",
    off: false,
    sortedBy: "code",
    reason: "not_analysed",
    why: "",
    evidence: "",
    written: false,
    ticked,
    ...(byDefault === undefined ? {} : { byDefault }),
  };
}
