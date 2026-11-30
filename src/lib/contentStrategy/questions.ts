import { isBrandMapScaleEnabled } from "@/lib/brandMap/flags";
import { listBrandMapPages } from "@/lib/brandMap/pages";
import { parseQuestion, parseSubject } from "@/lib/brandMap/records";
import { lastLiveOf } from "@/lib/brandMap/recount";
import { readBrandMap } from "@/lib/brandMap/store";
import { computeCoverage } from "@/lib/content/blog/coverage";
import { brandMapRecords } from "@/lib/tenant/brandMapRecords";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import type { BrandMapPage, BrandMapPageState } from "@/lib/types/brandMapPage";
import { forTenant } from "@/lib/tenant";
import type { BlogIntent } from "@/lib/types/contentPlan";

/**
 * The brand map's questions as the content plan names them, by id: their words, their subject and
 * how far along they are now (open, planned, drafted or answered), at either size of map. The plan
 * keeps ids only, so these are read when a slot is shown or picked.
 */

export interface QuestionNow {
  id: string;
  text: string;
  intent: BlogIntent;
  /** Its buying situations (a moved map's records keep them; a small map's list doesn't). */
  situationIds: string[];
  /** The live article Next up linked it to by meaning, and the pages a person unlinked. */
  answeredBy: { pageId: string } | null;
  notAnsweredBy: string[];
  subjectId: string;
  subjectName: string;
  state: "open" | "planned" | "drafted" | "answered";
  /** Its subject's questions, and how many are answered. */
  answered: number;
  total: number;
  /**
   * When an article written for its subject last went live, null for none: from the rows read on a
   * small map, from the subject record on a moved map (absent there until it is kept, with
   * NEXT_UP_KEEP_UP_ENABLED).
   */
  lastLiveAt?: string | null;
  /**
   * With `pages` asked for: the article that answers it, plans it or drafts it, furthest along
   * first, or null when no article row names it (a page of the site, or a match by meaning).
   */
  page?: AnsweringArticle | null;
}

/** An article row that answers a question, as Next up's Done lately keeps it. */
export interface AnsweringArticle {
  planId: string | null;
  workspaceId: string | null;
  url: string | null;
  state: BrandMapPageState;
}

export interface QuestionOpts {
  /** On a small map, work coverage out for these subjects only (a question on another is left out). */
  subjectIds?: string[];
  /** Name the article answering each question that isn't open (`page`): from coverage on a small map, by the rows' question ids on a moved map. */
  pages?: boolean;
}

const ALONG: Record<BrandMapPageState, number> = { planned: 0, draft: 1, approved: 2, live: 3 };
const IN_CHUNK = 30;

export interface QuestionDeps {
  db?: FirestoreLike;
  /** The brand's page rows on a small map (tests inject them). */
  pages?: (ctx: TenantContext) => Promise<BrandMapPage[]>;
}

/** The decided questions named, with their state now; a question no longer on the map is left out. */
export async function questionsNow(ctx: TenantContext, ids: string[], deps: QuestionDeps = {}, opts: QuestionOpts = {}): Promise<Map<string, QuestionNow>> {
  const out = new Map<string, QuestionNow>();
  const want = [...new Set(ids)];
  if (!want.length) return out;
  const read = await readBrandMap(ctx, deps.db).catch(() => null);
  if (!read || read.state !== "ok") return out;
  if (isBrandMapScaleEnabled() && read.map.moved) {
    const store = brandMapRecords(ctx, deps.db);
    const questions = (await store.getMany("q", want).catch(() => [])).flatMap((r) => {
      const q = parseQuestion(r);
      return q && q.status === "decided" && !q.mergedInto ? [q] : [];
    });
    const subjects = new Map(
      (await store.getMany("sub", [...new Set(questions.map((q) => q.subjectId))]).catch(() => [])).flatMap((r) => {
        const s = parseSubject(r);
        return s ? [[s.id, s] as const] : [];
      }),
    );
    for (const q of questions) {
      const s = subjects.get(q.subjectId);
      if (!s || s.status !== "decided") continue;
      const state = s.answeredIds.includes(q.id) ? "answered" : s.draftedIds.includes(q.id) ? "drafted" : s.plannedIds.includes(q.id) ? "planned" : "open";
      out.set(q.id, {
        id: q.id,
        text: q.text,
        intent: q.intent,
        situationIds: q.situationIds,
        answeredBy: q.answeredBy,
        notAnsweredBy: q.notAnsweredBy,
        subjectId: s.id,
        subjectName: s.name,
        state,
        answered: s.counts.answered,
        total: s.counts.questions,
        ...(s.lastLiveAt !== undefined ? { lastLiveAt: s.lastLiveAt } : {}),
      });
    }
    if (opts.pages) {
      // The article rows naming each question that isn't open (`refs`, kept on every row at this size; its index exists).
      const closed = [...out.values()].filter((q) => q.state !== "open").map((q) => q.id);
      const pages = forTenant(ctx, deps.db).brandMapPages;
      const chunks = Array.from({ length: Math.ceil(closed.length / IN_CHUNK) }, (_, i) => closed.slice(i * IN_CHUNK, (i + 1) * IN_CHUNK));
      const rows = (
        await Promise.all(chunks.map((c) => pages.findFields(["kind", "planId", "workspaceId", "url", "state", "refs"], { where: [["refs", "array-contains-any", c]], limit: 200 }).catch(() => [])))
      ).flat();
      for (const id of closed) {
        const best = rows
          .filter((r) => r.kind === "article" && (r.refs ?? []).includes(id))
          .sort((a, b) => (ALONG[b.state] ?? 0) - (ALONG[a.state] ?? 0))[0];
        out.set(id, { ...out.get(id)!, page: best ? { planId: best.planId ?? null, workspaceId: best.workspaceId ?? null, url: best.url ?? null, state: best.state } : null });
      }
    }
    return out;
  }
  const rows = await (deps.pages ?? ((c) => listBrandMapPages(c, deps.db)))(ctx).catch(() => [] as BrandMapPage[]);
  // Coverage one subject at a time is the same as the whole map's (recount.test.ts), so only the subjects asked for are worked out.
  const only = opts.subjectIds ? new Set(opts.subjectIds) : null;
  const cov = computeCoverage(only ? { ...read.map, subjects: read.map.subjects.filter((s) => only.has(s.id)) } : read.map, rows);
  for (const s of cov.subjects) {
    const lastLiveAt = lastLiveOf(rows, s.id);
    for (const q of s.questions) {
      if (!want.includes(q.id)) continue;
      const article = opts.pages && q.state !== "open" ? (q.pages.find((p) => p.kind === "article") ?? null) : undefined;
      out.set(q.id, {
        id: q.id,
        text: q.text,
        intent: q.intent,
        situationIds: [],
        answeredBy: null,
        notAnsweredBy: [],
        subjectId: s.id,
        subjectName: s.name,
        state: q.state,
        answered: s.answered,
        total: s.questions.length,
        lastLiveAt,
        ...(article !== undefined ? { page: article && { planId: article.planId, workspaceId: article.workspaceId, url: article.url, state: article.state } } : {}),
      });
    }
  }
  return out;
}

/** Just the words of the questions named, at either size of map. */
export async function questionTexts(ctx: TenantContext, ids: string[], deps: QuestionDeps = {}): Promise<Map<string, string>> {
  const now = await questionsNow(ctx, ids, { ...deps, pages: deps.pages ?? (async () => []) });
  return new Map([...now.values()].map((q) => [q.id, q.text] as const));
}
