import { PAIRS_READ_MAX } from "@/lib/raise/said/introPairs";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { WhatsNewDraft } from "@/lib/types/whatsNew";
import { isWhatsNewPicksLearningOn } from "@/lib/whatsNew/flags";
import { pickRows, type PickRow } from "@/lib/whatsNew/picks";
import { LOOP_RULES, WHATS_NEW_PULL_SCOPES } from "../registry";
import { articleNames, articleNamesSomeone, cleanArticleText, type ArticleNames } from "./articleText";
import { brandMapOf, brandTermsOf } from "./brandTerms";
import { WHATS_NEW_PICKS_FACTS } from "./facts";
import { productNames } from "./productNames";
import type { EditEvidence, EditLoop, EditPair, PreparedPairs, ShownPair } from "./types";

/**
 * What's new ticks as a loop that reads choices (Work task 54): the approved What's new drafts whose
 * pull requests a person ticked in or out against the default YouGrow kept beside each
 * (PICKS_KEPT_ENABLED), newest approval first on the (tenantId, status, approvedAt desc) index. What
 * was offered is what YouGrow would have written about; what was chosen is what the draft wrote
 * about. A draft taken as offered teaches nothing, and which of its pull requests count is
 * pickRows' to say (src/lib/whatsNew/picks.ts). The lines themselves are the What's new loop's
 * (./whatsNew.ts). Each pull request reaches the model as what it was sorted as, its title, its
 * labels and what the sorter said it does, cleaned as the lines are: the product's and the brand
 * map's own names stay, and every other name, contact and figure goes. Server only.
 */

const SCOPE = WHATS_NEW_PULL_SCOPES[0];

export interface WhatsNewPicksPair extends EditPair {
  connectionId: string;
  rows: PickRow[];
  /** Ticks a person changed. */
  changed: number;
  /**
   * Everything the draft says of its pull requests, and its lines: a word any of it writes as a name
   * is one in a title too, and a plain word that only starts a title is seen in lower case elsewhere.
   */
  texts: string[];
}

/** The most characters one pull request takes. */
const ROW_CHARS = 240;

/** What a pull request is, as the learner reads it: what it was sorted as, its title and its labels. Pure. */
const nameOf = ({ pull }: PickRow): string => `${pull.kind}: ${pull.title}${pull.labels?.length ? ` (labels: ${pull.labels.join(", ")})` : ""}`;
/** The same, and what the sorter said it does. Pure. */
const wordsOf = (r: PickRow): string => [nameOf(r), r.pull.why].filter(Boolean).join(". ");

/**
 * One part of a draft as names are read from it: opened as a sentence, so a title of two words is
 * never read as a line that is only a name, while one written all in lower case still says nothing
 * about which words are names. Pure.
 */
const said = (what: string, text: string | undefined): string => (text?.trim() ? `The ${what}: ${text.trim()}` : "");

/** An approved draft as a pair, or null. */
function pairOf(d: WhatsNewDraft | null): WhatsNewPicksPair | null {
  if (!d || d.status !== "approved" || !d.approvedAt) return null;
  const rows = pickRows(d);
  const texts = [
    ...(d.pulls ?? []).flatMap((p) => [said("title", p.title), said("change", p.why), said("words", p.evidence)]),
    ...[...(d.ai ?? []), ...(d.lines ?? [])].map((l) => said("line", [l.title, l.text].filter(Boolean).join(": "))),
  ].filter(Boolean);
  return { id: d.id, at: d.approvedAt, connectionId: d.connectionId, rows, changed: rows.filter((r) => r.changed).length, texts };
}

const taught = (p: WhatsNewPicksPair | null): p is WhatsNewPicksPair => p !== null && p.changed > 0;

/** The brand's approved drafts, newest first, whose ticks a person changed. */
async function readChangedDrafts(ctx: TenantContext, db?: FirestoreLike): Promise<WhatsNewPicksPair[]> {
  const docs = await forTenant(ctx, db).whatsNewDrafts.find({ where: [["status", "==", "approved"]], orderBy: [["approvedAt", "desc"]], limit: PAIRS_READ_MAX });
  return docs.map(pairOf).filter(taught);
}

/** The names for these pairs: the products' and the brand map's stay, every other name goes. A failed read throws, so the learner tries again. */
async function namesFor(ctx: TenantContext, pairs: readonly WhatsNewPicksPair[], db?: FirestoreLike): Promise<ArticleNames> {
  const [map, products] = await Promise.all([brandMapOf(ctx, db), productNames(ctx, pairs, db)]);
  return articleNames(
    pairs.flatMap((p) => p.texts),
    [...products, ...brandTermsOf(map)],
    [],
  );
}

/**
 * One draft as the learner sees it: the same numbered pull requests on both sides, under Write
 * about or Leave out. The ones a person changed come first while they fit the room, then the rest,
 * so what stayed as offered is there to compare with. What each one does is said once, on the
 * offered side. Pure.
 */
export function shownPicks(rows: readonly PickRow[], names: ArticleNames, max: number = LOOP_RULES.pullsShownChars): ShownPair {
  const kept: PickRow[] = [];
  let used = 0;
  const cut = (text: string) => {
    const t = cleanArticleText(text, names).replace(/\s+/g, " ").trim();
    return t.length > ROW_CHARS ? `${t.slice(0, ROW_CHARS - 4).trimEnd()} […]` : t;
  };
  for (const r of [...rows.filter((x) => x.changed), ...rows.filter((x) => !x.changed)]) {
    const size = cut(wordsOf(r)).length + 6;
    if (kept.length > 0 && used + size > max) break;
    kept.push(r);
    used += size;
  }
  const shown = rows.filter((r) => kept.includes(r));
  const side = (isIn: (r: PickRow) => boolean, words: (r: PickRow) => string) => {
    const list = (inSide: boolean) => shown.flatMap((r, i) => (isIn(r) === inSide ? [`(${i + 1}) ${cut(words(r))}`] : [])).join("\n") || "(nothing)";
    return `Write about:\n${list(true)}\nLeave out:\n${list(false)}`;
  };
  return { draft: side((r) => r.before, wordsOf), sent: side((r) => r.after, nameOf) };
}

async function prepare(ctx: TenantContext, pairs: readonly WhatsNewPicksPair[], db?: FirestoreLike): Promise<PreparedPairs<WhatsNewPicksPair>> {
  const names = await namesFor(ctx, pairs, db);
  return { kept: [...pairs], shown: pairs.map((p) => shownPicks(p.rows, names)), namesSomeone: (text) => articleNamesSomeone(text, names) };
}

/** Each id must be this brand's approved draft whose ticks a person changed; then no learning may name a name its pull requests hold. */
async function readEvidence(ctx: TenantContext, scope: string, ids: readonly string[], db?: FirestoreLike): Promise<EditEvidence | { code: string }> {
  if (scope !== SCOPE) return { code: "evidence" };
  const repo = forTenant(ctx, db).whatsNewDrafts;
  // getById checks each row is this brand's: another brand's id reads as missing. A failed read
  // throws, so the writer counts an error the learner tries again, never a refusal it remembers.
  const pairs = (await Promise.all(ids.map((id) => repo.getById(id)))).map(pairOf);
  if (!pairs.every(taught)) return { code: "evidence" };
  const evidence = pairs as WhatsNewPicksPair[];
  const names = await namesFor(ctx, evidence, db);
  const newestAt = evidence.reduce<string | null>((n, e) => (!n || e.at > n ? e.at : n), null);
  return { changed: evidence.length, newestAt, namesSomeone: (text) => articleNamesSomeone(text, names) };
}

export const WHATS_NEW_PICKS_LOOP: EditLoop<WhatsNewPicksPair> = {
  ...WHATS_NEW_PICKS_FACTS,
  isOn: isWhatsNewPicksLearningOn,
  readPairs: (ctx, scope, db) => (scope === SCOPE ? readChangedDrafts(ctx, db) : Promise.resolve([])),
  // One tick is a whole choice, so one is enough.
  changedEnough: (p) => p.changed > 0,
  prepare,
  readEvidence,
  words: () =>
    "about which merged pull requests a product's What's new section tells its users of: both sides list the same numbered pull requests, each with what it was sorted as (feature, improvement, fix, internal or unclear), its title, its labels and what it does, under Write about or Leave out",
  async readAt(ctx, ids, db) {
    const repo = forTenant(ctx, db).whatsNewDrafts;
    // getById checks each row is this brand's: another brand's id reads as missing.
    const docs = await Promise.all(ids.map((id) => repo.getById(id).catch(() => null)));
    return docs.flatMap((d) => (d?.approvedAt ? [{ id: d.id, at: d.approvedAt }] : []));
  },
};
