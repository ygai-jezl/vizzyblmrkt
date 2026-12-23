import { changedWords } from "@/lib/content/editMeasures";
import { latestUsableMap } from "@/lib/connect/repoAnalysis";
import { LEARN_MIN_WORDS, PAIRS_READ_MAX } from "@/lib/raise/said/introPairs";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { WhatsNewDraft } from "@/lib/types/whatsNew";
import { isWhatsNewLearningOn } from "@/lib/whatsNew/flags";
import { sectionMarkdown } from "@/lib/whatsNew/section";
import { knownNames, vocabularyOf } from "@/lib/whatsNew/vocabulary";
import { LOOP_RULES, WHATS_NEW_SCOPES } from "../registry";
import { articleNames, articleNamesSomeone, changedPassages, shownArticle, type ArticleNames } from "./articleText";
import { brandMapOf, brandTermsOf } from "./brandTerms";
import { WHATS_NEW_FACTS } from "./facts";
import type { EditEvidence, EditLoop, EditPair, PreparedPairs } from "./types";

/**
 * What's new as an edit loop (Work task 55): the What's new drafts whose lines YouGrow wrote that a
 * person changed before approving them, read from the brand's drafts (`whats_new_drafts`), newest
 * approval first on the (tenantId, status, approvedAt desc) index. A draft's pair is the AI's lines
 * beside the section as approved, under the same heading, which the AI never wrote. Which pull
 * requests a person ticked in or out never shows here: a tick makes a new draft, and picks are
 * another loop's to learn. Only the lines that changed reach the model, cleaned as an article's are
 * (./articleText.ts): the product's own words (its name, its onboarding steps, its glossary) and the
 * brand map's names stay, and every other name, contact and figure goes. Server only.
 */

const SCOPE = WHATS_NEW_SCOPES[0];

export interface WhatsNewPair extends EditPair {
  connectionId: string;
  /** YouGrow's lines and the section as approved, one line to a paragraph. */
  original: string;
  final: string;
  /** The titles of the pull requests the draft read: a word one writes as a name is a name in the lines too. */
  pullTitles: string[];
  wordsChanged: number;
}

/** A section's lines, one to a paragraph: each list item as "title: text", its heading left out. Pure. */
export function sectionLines(markdown: string): string {
  return markdown
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !/^#{1,6}\s/.test(l))
    .map((l) => l.replace(/^[-*]\s+/, "").replace(/^\*\*(.+?)\*\*:\s*/, "$1: "))
    .join("\n\n");
}

/** An approved draft whose lines the model wrote, as a pair, or null. */
function pairOf(d: WhatsNewDraft | null): WhatsNewPair | null {
  if (!d || d.status !== "approved" || !d.approvedAt || !d.ai?.length || !d.markdown?.trim()) return null;
  const ai = sectionMarkdown(d.heading, d.ai);
  return {
    id: d.id,
    at: d.approvedAt,
    connectionId: d.connectionId,
    original: sectionLines(ai),
    final: sectionLines(d.markdown),
    pullTitles: (d.pulls ?? []).map((p) => p.title).filter(Boolean),
    wordsChanged: changedWords(ai, d.markdown),
  };
}

/** The brand's approved drafts, newest first, whose lines a person changed. */
async function readChangedDrafts(ctx: TenantContext, db?: FirestoreLike): Promise<WhatsNewPair[]> {
  const docs = await forTenant(ctx, db).whatsNewDrafts.find({ where: [["status", "==", "approved"]], orderBy: [["approvedAt", "desc"]], limit: PAIRS_READ_MAX });
  return docs.map(pairOf).filter((p): p is WhatsNewPair => p !== null && p.wordsChanged > 0);
}

/**
 * Each product's own words, for the products these drafts are for: its name, onboarding steps and
 * glossary, as its draft was written with them. A product gone since gives none. A failed read
 * throws, so the learner tries again rather than refusing a learning that holds them.
 */
async function productNames(ctx: TenantContext, pairs: readonly WhatsNewPair[], db?: FirestoreLike): Promise<string[]> {
  const ids = [...new Set(pairs.map((p) => p.connectionId))];
  const repo = forTenant(ctx, db).productConnections;
  const names = await Promise.all(
    ids.map(async (id) => {
      const conn = await repo.getById(id);
      if (!conn) return [];
      return knownNames(vocabularyOf(conn, await latestUsableMap(ctx, id, db)));
    }),
  );
  return names.flat();
}

/** The names for these pairs: the products' and the brand map's stay, every other name goes. */
async function namesFor(ctx: TenantContext, pairs: readonly WhatsNewPair[], db?: FirestoreLike): Promise<ArticleNames> {
  const [map, products] = await Promise.all([brandMapOf(ctx, db), productNames(ctx, pairs, db)]);
  return articleNames(
    pairs.flatMap((p) => [p.original, p.final, ...p.pullTitles]),
    [...products, ...brandTermsOf(map)],
    [],
  );
}

async function prepare(ctx: TenantContext, pairs: readonly WhatsNewPair[], db?: FirestoreLike): Promise<PreparedPairs<WhatsNewPair>> {
  const names = await namesFor(ctx, pairs, db);
  const shown = pairs.map((p) => shownArticle(changedPassages(p.original, p.final), names, LOOP_RULES.whatsNewShownChars));
  return { kept: [...pairs], shown, namesSomeone: (text) => articleNamesSomeone(text, names) };
}

/** Each id must be this brand's approved draft whose lines the model wrote and a person changed; then no learning may name a name the drafts hold. */
async function readEvidence(ctx: TenantContext, scope: string, ids: readonly string[], db?: FirestoreLike): Promise<EditEvidence | { code: string }> {
  if (scope !== SCOPE) return { code: "evidence" };
  const repo = forTenant(ctx, db).whatsNewDrafts;
  // getById checks each row is this brand's: another brand's id reads as missing. A failed read
  // throws, so the writer counts an error the learner tries again, never a refusal it remembers.
  const pairs = (await Promise.all(ids.map((id) => repo.getById(id)))).map(pairOf);
  if (pairs.some((p) => !p || p.wordsChanged <= 0)) return { code: "evidence" };
  const evidence = pairs as WhatsNewPair[];
  const names = await namesFor(ctx, evidence, db);
  const newestAt = evidence.reduce<string | null>((n, e) => (!n || e.at > n ? e.at : n), null);
  return { changed: evidence.length, newestAt, namesSomeone: (text) => articleNamesSomeone(text, names) };
}

export const WHATS_NEW_EDIT_LOOP: EditLoop<WhatsNewPair> = {
  ...WHATS_NEW_FACTS,
  isOn: isWhatsNewLearningOn,
  readPairs: (ctx, scope, db) => (scope === SCOPE ? readChangedDrafts(ctx, db) : Promise.resolve([])),
  changedEnough: (p) => p.wordsChanged >= LEARN_MIN_WORDS && changedPassages(p.original, p.final).length > 0,
  prepare,
  readEvidence,
  words: () =>
    "the lines of a product's What's new section, which tells its users what changed, shown only where the team changed them: each numbered passage of YouGrow's lines beside the same lines as the team approved them, with (nothing) on the side where a line was added or cut",
  async readAt(ctx, ids, db) {
    const repo = forTenant(ctx, db).whatsNewDrafts;
    // getById checks each row is this brand's: another brand's id reads as missing.
    const docs = await Promise.all(ids.map((id) => repo.getById(id).catch(() => null)));
    return docs.flatMap((d) => (d?.approvedAt ? [{ id: d.id, at: d.approvedAt }] : []));
  },
};
