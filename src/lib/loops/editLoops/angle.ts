import { isAngleLearningOn } from "@/lib/content/create/flags";
import { LEARN_MIN_WORDS, PAIRS_READ_MAX } from "@/lib/raise/said/introPairs";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import type { AiDraftDoc, DraftPart } from "@/lib/types/aiDraft";
import { ANGLE_SCOPES, LOOP_RULES } from "../registry";
import { articleNames, cleanLine, opened, said, shortTextsName, type ArticleNames } from "./articleText";
import { brandMapOf, brandTermsOf, questionsOf } from "./brandTerms";
import { ANGLE_FACTS } from "./facts";
import { teamNames } from "./teamNames";
import type { EditEvidence, EditLoop, EditPair, PreparedPairs, ShownPair } from "./types";

/**
 * Article angles as a loop that reads choices (Work task 54): what Suggest an angle offered for a
 * workflow in Create and what the team took, read from the brand's kept drafts (`ai_drafts`,
 * AI_DRAFTS_KEPT_ENABLED with PICKS_KEPT_ENABLED), newest Create first on the (tenantId, kind,
 * pairedAt desc) index, which only the angle showing at Create carries.
 *
 * A pair is one workflow: the angles turned down with Suggest another, walked back from the one
 * showing at Create, then that one, used as written, changed or emptied. The first angle offered,
 * used as it was, teaches nothing. Nor does a wizard closed without Create: its angles may have been
 * fine, so it has no pair at all. What the piece is about is read from its plan each time and never
 * kept here, so what a person changes on the plan, or takes off it, holds. All of it is cleaned as
 * articles are before any model sees it, but for the word that opens a sentence, which an angle
 * turns on ("Reminders alone won't fix it"). Server only.
 */

const SCOPE = ANGLE_SCOPES[0];

export interface AnglePair extends EditPair {
  workspaceId: string;
  planId: string;
  /** The angle showing at Create, as it was suggested. */
  suggested: string;
  /** The words the team used: the same, its own, or "" when it emptied the Spark, which turns this one down too. */
  used: string;
  wordsChanged: number;
  /** The record of the angle turned down just before it, or null when it was the first. */
  after: string | null;
  /** The map question it was suggested for, or null when that was typed. */
  questionId: string | null;
  /** Who used it. */
  by: string | null;
}

/** The most angles read back for one workflow: more than the learner has room to see. */
const CHAIN_MAX = 10;
/** As long as Suggest an angle writes one; a team's own may be longer, and is cut. */
const ANGLE_CHARS = 400;
const TOPIC_CHARS = 200;

const textOf = (parts: readonly DraftPart[]): string => parts.map((p) => p.text).join(" ").trim();

/** The angle showing at Create as a pair, or null for any other record. */
function pairOf(d: AiDraftDoc | null): AnglePair | null {
  const p = d?.pairs[0];
  if (!d || !p || d.kind !== "content_angle" || p.trigger !== "create" || !d.pairedAt || !d.workspaceId || !d.planId) return null;
  const suggested = textOf(p.original.parts);
  if (!suggested) return null;
  return { id: d.id, at: d.pairedAt, workspaceId: d.workspaceId, planId: d.planId, suggested, used: textOf(p.final.parts), wordsChanged: p.measures.wordsChanged, after: d.angle?.after ?? null, questionId: d.angle?.questionId ?? null, by: p.final.userId };
}

const taught = (p: AnglePair | null): p is AnglePair => p !== null && (p.after !== null || p.wordsChanged > 0);

/** The brand's workflows, newest Create first, whose angle a person turned down or changed. */
async function readChosenAngles(ctx: TenantContext, db?: FirestoreLike): Promise<AnglePair[]> {
  const docs = await forTenant(ctx, db).aiDrafts.find({ where: [["kind", "==", "content_angle"]], orderBy: [["pairedAt", "desc"]], limit: PAIRS_READ_MAX });
  return docs.map(pairOf).filter(taught);
}

/** The angles turned down before a pair's own, oldest first, as they were suggested, back to one for another question. A failed read throws, so the learner tries again. */
async function turnedDownBefore(ctx: TenantContext, pair: AnglePair, db?: FirestoreLike): Promise<string[]> {
  const repo = forTenant(ctx, db).aiDrafts;
  const out: string[] = [];
  const seen = new Set([pair.id]);
  let id = pair.after;
  while (id && !seen.has(id) && out.length < CHAIN_MAX) {
    seen.add(id);
    // getById checks each row is this brand's: another brand's id reads as missing.
    const d = await repo.getById(id);
    const p = d?.kind === "content_angle" && (d.angle?.questionId ?? null) === pair.questionId ? d.pairs[0] : undefined;
    const text = p?.declined ? textOf(p.original.parts) : "";
    if (!text) break;
    out.unshift(text);
    id = d?.angle?.after ?? null;
  }
  return out;
}

/** One workflow's angles, ready to show: what the piece is about, the ones turned down, then the one showing at Create and the words used. */
export interface OfferedAngles {
  topic: string;
  turnedDown: string[];
  suggested: string;
  used: string;
}

/** These pairs with their angles, the names to take out of them, where the brand map's stay and the team's go as [person], and whether a learning names someone they do. A pair whose plan is gone is left out, as an article's is. A failed read throws, so the learner tries again. */
async function readAngles(ctx: TenantContext, pairs: readonly AnglePair[], db?: FirestoreLike): Promise<{ kept: AnglePair[]; angles: OfferedAngles[]; names: ArticleNames; namesSomeone: (text: string) => boolean }> {
  const [map, team, read] = await Promise.all([
    brandMapOf(ctx, db),
    teamNames(
      ctx,
      pairs.map((p) => p.by),
      db,
    ),
    Promise.all(
      pairs.map(async (pair) => {
        const [plan, turnedDown] = await Promise.all([getContentPlan(ctx, pair.workspaceId, pair.planId, db), turnedDownBefore(ctx, pair, db)]);
        // Used as written, an angle says something only beside the ones turned down before it.
        if (!plan || (turnedDown.length === 0 && pair.wordsChanged === 0)) return null;
        return { pair, angles: { topic: plan.blog?.primaryQuestion || plan.name, turnedDown, suggested: pair.suggested, used: pair.used } };
      }),
    ),
  ]);
  const kept = read.filter((r): r is NonNullable<typeof r> => r !== null);
  const angles = kept.map((r) => r.angles);
  const texts = [...angles.flatMap((a) => [...a.turnedDown, a.suggested, a.used, said("piece", a.topic)]), ...questionsOf(map)].filter(Boolean);
  const written = articleNames(texts, brandTermsOf(map), team);
  const names = articleNames(
    texts.map((t) => opened(t, written.own)),
    brandTermsOf(map),
    team,
  );
  return { kept: kept.map((r) => r.pair), angles, names, namesSomeone: (text) => shortTextsName(text, written, names) };
}

/**
 * One workflow as the learner sees it: what the piece is about and the angles offered for it,
 * numbered in order, beside which ones were turned down and which was used, with the team's words
 * where it changed them. The newest ones turned down are kept while they fit the room. Pure.
 */
export function shownAngles(a: OfferedAngles, names: ArticleNames, max: number = LOOP_RULES.anglesShownChars): ShownPair {
  const cut = (text: string) => cleanLine(text, names, ANGLE_CHARS);
  const topic = `For: ${cleanLine(a.topic, names, TOPIC_CHARS)}`;
  const offered = [cut(a.suggested)];
  let used = topic.length + offered[0]!.length;
  for (const down of [...a.turnedDown].reverse()) {
    const text = cut(down);
    if (used + text.length > max) break;
    offered.unshift(text);
    used += text.length;
  }
  const number = (_: string, i: number) => `(${i + 1})`;
  const last = `(${offered.length})`;
  const turnedDown = offered.slice(0, a.used ? -1 : undefined).map(number).join(", ") || "(nothing)";
  const took = !a.used ? "(nothing)" : a.used === a.suggested ? last : `${last}, changed to: ${cut(a.used)}`;
  return { draft: [topic, ...offered.map((text, i) => `(${i + 1}) ${text}`)].join("\n"), sent: `Turned down: ${turnedDown}\nUsed: ${took}` };
}

async function prepare(ctx: TenantContext, pairs: readonly AnglePair[], db?: FirestoreLike): Promise<PreparedPairs<AnglePair>> {
  const { kept, angles, names, namesSomeone } = await readAngles(ctx, pairs, db);
  return { kept, shown: angles.map((a) => shownAngles(a, names)), namesSomeone };
}

/** Each id must be this brand's angle showing at Create, turned down or changed, its plan still there; then no learning may name a name its angles or its plan hold. */
async function readEvidence(ctx: TenantContext, scope: string, ids: readonly string[], db?: FirestoreLike): Promise<EditEvidence | { code: string }> {
  if (scope !== SCOPE) return { code: "evidence" };
  const repo = forTenant(ctx, db).aiDrafts;
  // getById checks each row is this brand's: another brand's id reads as missing. A failed read
  // throws, so the writer counts an error the learner tries again, never a refusal it remembers.
  const pairs = (await Promise.all(ids.map((id) => repo.getById(id)))).map(pairOf);
  if (!pairs.every(taught)) return { code: "evidence" };
  const { kept, namesSomeone } = await readAngles(ctx, pairs as AnglePair[], db);
  if (kept.length !== pairs.length) return { code: "evidence" };
  const newestAt = kept.reduce<string | null>((n, e) => (!n || e.at > n ? e.at : n), null);
  return { changed: kept.length, newestAt, namesSomeone };
}

export const ANGLE_LOOP: EditLoop<AnglePair> = {
  ...ANGLE_FACTS,
  isOn: isAngleLearningOn,
  readPairs: (ctx, scope, db) => (scope === SCOPE ? readChosenAngles(ctx, db) : Promise.resolve([])),
  // Turning one down is a whole choice, and so is emptying it. A word or two changed in the only one offered isn't.
  changedEnough: (p) => p.after !== null || !p.used || p.wordsChanged >= LEARN_MIN_WORDS,
  prepare,
  readEvidence,
  words: () =>
    "about the angle a new piece takes: what YouGrow offered says what the piece is about and lists the angles it suggested, numbered in the order it suggested them, and what the team chose says which of them it turned down and which one it used, with its own words where it changed them",
  async readAt(ctx, ids, db) {
    const repo = forTenant(ctx, db).aiDrafts;
    // getById checks each row is this brand's: another brand's id reads as missing.
    const docs = await Promise.all(ids.map((id) => repo.getById(id).catch(() => null)));
    return docs.flatMap((d) => (d?.kind === "content_angle" && d.pairedAt ? [{ id: d.id, at: d.pairedAt }] : []));
  },
};
