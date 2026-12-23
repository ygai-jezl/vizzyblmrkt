import { toPlainText } from "@/lib/search/text";
import type { TenantContext } from "@/lib/tenant/types";
import type { EbookChapter, EbookDoc } from "@/lib/types/contentPlan";
import { chapterDraftId, type DraftPart } from "@/lib/types/aiDraft";
import type { EbookOp } from "@/lib/content/create/ebookOps";
import { isAiDraftsKeptEnabled } from "../flags";
import { forgetDraft, noteChatEdit, pairDraft, type DraftDeps } from "../keep";

/** An eBook chapter as parts (Work task 56): its title and its body's words. Pure. */
export function chapterParts(c: Pick<EbookChapter, "id" | "title" | "bodyHtml">): DraftPart[] {
  return [
    { key: `chapter:${c.id}:title`, kind: "title", text: c.title },
    { key: `chapter:${c.id}:body`, kind: "body", text: toPlainText(c.bodyHtml, "html") },
  ];
}

/** The ops that change a chapter's words: its title or its body. Image slots and summaries aren't the chapter's words. */
const WORD_OPS = new Set<EbookOp["op"]>(["set_chapter_title", "replace_chapter_body"]);

/**
 * Note each chapter whose words the studio's chat changed in one saved turn, once per chapter,
 * on the record of the chapter the AI wrote. Nothing with the switch off. Never throws.
 */
export async function noteChapterChatEdits(ctx: TenantContext, args: { planId: string; ops: readonly EbookOp[] }, deps: DraftDeps = {}): Promise<number> {
  if (!isAiDraftsKeptEnabled()) return 0;
  const touched = new Set<string>();
  for (const op of args.ops) if (WORD_OPS.has(op.op) && "chapterId" in op) touched.add(op.chapterId);
  let n = 0;
  for (const chapterId of touched) if (await noteChatEdit(ctx, chapterDraftId(args.planId, chapterId), deps)) n += 1;
  return n;
}

/**
 * After an eBook save: pair each chapter newly confirmed with what the AI wrote, and delete the
 * record of each chapter taken out. Nothing is paired with the switch off; a removed chapter's
 * record goes whatever the switch says. Never throws.
 */
export async function settleChapters(
  ctx: TenantContext,
  args: { planId: string; before: EbookDoc | null | undefined; after: EbookDoc | null; keptBefore?: string; onlyForget?: boolean },
  deps: DraftDeps = {},
): Promise<{ paired: number; forgotten: number }> {
  let paired = 0;
  let forgotten = 0;
  if (!args.before || !args.after) return { paired, forgotten };
  try {
    const was = new Map(args.before.chapters.map((c) => [c.id, c.status] as const));
    const now = new Set(args.after.chapters.map((c) => c.id));
    for (const id of was.keys()) {
      if (now.has(id)) continue;
      await forgetDraft(ctx, chapterDraftId(args.planId, id), deps);
      forgotten += 1;
    }
    if (!isAiDraftsKeptEnabled() || args.onlyForget) return { paired, forgotten };
    for (const c of args.after.chapters) {
      if (c.status !== "confirmed" || was.get(c.id) === "confirmed") continue;
      const pair = await pairDraft(ctx, { id: chapterDraftId(args.planId, c.id), parts: () => chapterParts(c), trigger: "confirm", ...(args.keptBefore ? { keptBefore: args.keptBefore } : {}) }, deps);
      if (pair) paired += 1;
    }
  } catch (err) {
    console.warn("[ai-drafts] settling chapters failed:", err instanceof Error ? err.message.slice(0, 200) : "error");
  }
  return { paired, forgotten };
}
