import { NextResponse } from "next/server";
import { guardEbookRoute } from "@/lib/content/create/ebookRoute";
import { updateContentPlanChapter } from "@/lib/tenant/workspaceContent";
import {
  buildChapterPrompt,
  parseChapterImagePlaceholders,
  fallbackChapterHtml,
} from "@/lib/content/create/ebookChapter";
import { activeBrandVoiceText } from "@/lib/content/create/activeBrandVoice";
import { POST_GAP_WORDS } from "@/lib/content/create/postGapWords";
import { generateTextStream } from "@/lib/agents/gemini";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { aiUsage, countAction } from "@/lib/plans/meter";
import { retrieveSemanticKnowledgeContext } from "@/lib/agents/knowledgeRetrieval";
import { ideasBlock, ideasToTell } from "@/lib/brandContext/ideas";
import { inBrandLanguage } from "@/lib/i18n/writingLanguage";
import { keepDraft } from "@/lib/aiDrafts/keep";
import { chapterParts } from "@/lib/aiDrafts/places/chapter";
import { chapterDraftId } from "@/lib/types/aiDraft";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = {
  params: Promise<{ workspaceId: string; planId: string; chapterId: string }>;
};

const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
} as const;

/**
 * Stream one eBook chapter as it's written (SSE). Emits `{type:"text"}` chunks for the live
 * preview, then on completion parses `[[image: …]]` placeholders into image SLOTS, persists
 * the chapter (status:"generated") onto the plan's ebookDraft, and emits a terminal
 * `{type:"chapter"}` + `{type:"done"}`, with a `{type:"warning"}` between them for something it
 * was written without. Falls back to a deterministic chapter if the stream is empty (Gemini off /
 * errored). Flag-gated via guardEbookRoute (503 when off).
 */
export async function POST(req: Request, { params }: RouteParams) {
  const { workspaceId, planId, chapterId } = await params;
  const guard = await guardEbookRoute(req, workspaceId, planId);
  if (guard.error) return guard.error;
  const { ctx, ws, plan } = guard.ok;

  const ebook = plan.ebookDraft;
  if (!ebook) return NextResponse.json({ error: "ebook_not_authored" }, { status: 400 });
  if (!ebook.tocConfirmed) return NextResponse.json({ error: "toc_not_confirmed" }, { status: 400 });
  const idx = ebook.chapters.findIndex((c) => c.id === chapterId);
  if (idx < 0) return NextResponse.json({ error: "chapter_not_found" }, { status: 404 });
  const chapter = ebook.chapters[idx]!;

  // Ground the chapter: query = book title + chapter title/summary; scoped → first topic.
  const scopedTopic =
    plan.knowledge.groundingScope === "scoped" ? plan.scope.topics[0] : undefined;
  const queryText = [ebook.title, chapter.title, chapter.summary, plan.scope.industryLens]
    .filter(Boolean)
    .join(" — ");
  const [rag, brandVoice, ideas] = await Promise.all([
    retrieveSemanticKnowledgeContext({
      ctx,
      ownerKind: "workspace",
      ownerId: workspaceId,
      queryText,
      limit: 8,
      bypassEnabledFlag: true,
      ...(scopedTopic ? { filter: { topic: scopedTopic } } : {}),
    }).catch(() => null),
    activeBrandVoiceText(ctx.tenantId, ws.brandVoice),
    ideasToTell(ctx),
  ]);
  const prompt = buildChapterPrompt({
    bookTitle: ebook.title,
    spark: plan.scope.spark,
    industryLens: ebook.industryLens || plan.scope.industryLens,
    priorChapterTitles: ebook.chapters.slice(0, idx).map((c) => c.title),
    chapterTitle: chapter.title,
    chapterSummary: chapter.summary,
    knowledgeContext: rag?.formatted ?? "",
    proofAssets: plan.knowledge.proofAssets,
    ideas: ideasBlock(ideas),
    brandVoice,
    audience: ws.audience ?? null,
  });

  const encoder = new TextEncoder();
  const sse = (e: unknown) => encoder.encode(`data: ${JSON.stringify(e)}\n\n`);

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: unknown) => controller.enqueue(sse(e));
      let full = "";
      try {
        const usage = aiUsage(ctx, "ebook");
        for await (const chunk of generateTextStream(await inBrandLanguage(prompt, usage), { usage })) {
          full += chunk;
          emit({ type: "text", text: chunk });
        }

        const hasText = full.trim().length > 0;
        const parsed = hasText
          ? parseChapterImagePlaceholders(full)
          : { bodyHtml: fallbackChapterHtml(chapter.title, chapter.summary), images: [] };

        // Patch ONLY this chapter transactionally (re-reads the current draft inside the tx),
        // so a concurrent edit to another chapter isn't clobbered by a request-start snapshot.
        const savedChapter = await updateContentPlanChapter(ctx, workspaceId, planId, chapterId, {
          bodyHtml: parsed.bodyHtml,
          images: parsed.images,
          status: "generated",
        }).catch(() => null);

        if (!savedChapter) {
          // Persist failed (plan/chapter gone, or a transient write error) — surface it
          // rather than reporting a success the reload would silently drop.
          emit({ type: "error", message: "Chapter generated but couldn't be saved — try again." });
        } else {
          emit({ type: "chapter", chapter: savedChapter });
          // Written without the brand's ideas, it says so (IDEA_OFFER_ENABLED).
          if (!ideas) emit({ type: "warning", message: POST_GAP_WORDS.ideas_unread });
          // Counted made where it is saved (LOOPS_ENABLED, learning loops step 5).
          if (hasText) {
            const made = (await learnedFor(ctx, "ebook")).stamp;
            await countMade(ctx, "ebook", made, { type: "content_plan" });
            // The chapter as the AI wrote it, kept until it is confirmed (AI_DRAFTS_KEPT_ENABLED; soft).
            await keepDraft(ctx, { id: chapterDraftId(planId, chapterId), kind: "ebook", parts: () => chapterParts(savedChapter), made, workspaceId, planId, chapterId });
          }
          // AI credits: a chapter the model wrote and that was saved counts once.
          if (hasText) await countAction(ctx, "ebook_chapter");
        }
        emit({ type: "done" });
      } catch (err) {
        console.warn("[ebook] chapter stream failed:", err);
        emit({ type: "error", message: "Chapter generation failed — try again." });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
