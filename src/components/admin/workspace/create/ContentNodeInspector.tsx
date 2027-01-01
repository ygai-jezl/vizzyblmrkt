"use client";

import { useRef, useState } from "react";
import { AiDraftCard } from "./AiDraftCard";
import { DraftSkills } from "./DraftSkills";
import { ArticleTranslationPanel } from "./blog/ArticleLanguages";
import { LanguageStrip } from "@/components/admin/lifecycle/LanguageTabs";
import type { AiOriginalView } from "@/lib/content/create/aiOriginalView";
import { CHANNELS, channelLabel, formatLabel } from "@/lib/content/channels";
import { CORE_ANGLES, frameworkLabel } from "@/lib/content/frameworks";
import { EMAIL_FRAMEWORKS } from "@/lib/content/emailFrameworks";
import type { ContentNode } from "@/lib/types/contentPlan";
import { openGaps, warningTexts } from "@/lib/newsletter/gaps";
import { GENERATE_AGAIN_NOTE } from "@/lib/newsletter/words";
import {
  SOCIAL_ASPECTS,
  SOCIAL_IMAGE_STYLES,
  defaultAspectForChannel,
  isSocialImageChannel,
  isSocialImageUiEnabled,
  type SocialAspect,
} from "@/lib/content/create/socialImage";
import {
  DEFAULT_IMAGE_MODEL_SLUG,
  imageModelOverride,
  type ImageModelSlug,
} from "@/lib/content/create/imageModels";
import { ImageModelSelect } from "@/components/admin/ImageModelSelect";
import { ImageStylePicker } from "@/components/admin/imageStyle/ImageStylePicker";
import { useStylePick } from "@/components/admin/imageStyle/useStylePick";
import { FormatFields, FORMAT_OPTIONS, formatReady } from "@/components/admin/imageStyle/FormatFields";
import { resolveImageStyle, showsHeadline } from "@/lib/content/imageStyle/resolve";
import { useBrandImageStyle, useImageStyleVersions } from "@/components/admin/imageStyle/useBrandImageStyle";
import { useImageVote } from "@/components/admin/brand-kit/learnedClient";
import { LookNotice, PostImageVotes } from "./PostImageLearning";
import { ChartEditor } from "@/components/admin/imageStyle/ChartEditor";
import { EMPTY_DRAFT, chartFromDraft, draftFromChart, type ChartDraft } from "@/components/admin/imageStyle/chartDraft";
import type { Chart, Figure, FormatInputs, ImageFormatId } from "@/lib/types/imageStyle";
import { EditModeSwitch } from "@/components/admin/editor/EditModeSwitch";
import { CarouselCard } from "@/components/admin/carousel/CarouselCard";
import { EDITOR_WORDS } from "@/lib/carousel/words";
import { BlogHubBrief, BlogHubReview } from "./blog/BlogHubPanel";
import type { BlogHubControls } from "./blog/types";
import type { TemplateOption } from "./types";

/**
 * Slide-out inspector for the selected Create node. Exposes the node's CONFIG
 * (channel + which saved template skeleton it fills — the Architect auto-selects
 * one, shown here and overridable), the brief, the editable final copy, the dynamic
 * token values, warnings, and Regenerate / Approve. Edits flow to the canvas via
 * onUpdate; the graph is persisted from the toolbar Save.
 */
const SELECT =
  "rounded-md border border-neutral-300 px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900";

export function ContentNodeInspector({
  node,
  workspaceId,
  planId,
  templates,
  busy,
  briefBusy,
  onUpdate,
  onGenerate,
  onSuggestBrief,
  onApprove,
  readAiOriginal,
  skillsOn = false,
  onDelete,
  onClose,
  onOpenLayout,
  onOpenEditMode,
  onOpenPreview,
  onOpenCarousel,
  onImageBusyChange,
  blog,
}: {
  node: ContentNode;
  workspaceId: string;
  planId: string;
  templates: TemplateOption[];
  busy: boolean;
  /** The brief is being auto-written from the node's connections. */
  briefBusy?: boolean;
  onUpdate: (patch: Partial<ContentNode>) => void;
  onGenerate: () => void;
  /** Social nodes — flag the node + canvas busy while an image op is in flight (see
   *  SocialImageControls.onBusyChange). */
  onImageBusyChange?: (busy: boolean) => void;
  /** Spoke/promo nodes — (re)write the brief from what the node is connected to. */
  onSuggestBrief?: () => void;
  onApprove: () => void;
  /** The piece's AI draft (CONTENT_AI_ORIGINALS_ENABLED); absent = not shown. */
  readAiOriginal?: () => Promise<AiOriginalView | null | undefined>;
  /** Say which skills the copy was written with (BRAND_SKILLS_WRITERS_ENABLED). */
  skillsOn?: boolean;
  onDelete: () => void;
  onClose: () => void;
  /** Email nodes — open the visual layout editor (mounted at the canvas level). */
  onOpenLayout?: () => void;
  /** Blog and newsletter hubs (NEXT_PUBLIC_EDIT_MODE_ENABLED) — open Edit mode over the Markdown. */
  onOpenEditMode?: () => void;
  /** Content nodes — open the channel-native WYSIWYG preview (feed / opened). */
  onOpenPreview?: () => void;
  /** LinkedIn posts of a brand that may make carousels (CAROUSELS_ENABLED) — open this one's. */
  onOpenCarousel?: () => void;
  /** Blog hub written to the CITABLE structure — the plan's brief plus the research and
   *  fact-check actions (the canvas owns both). Absent = a blog hub as it always was. */
  blog?: BlogHubControls;
}) {
  const tokenEntries = Object.entries(node.placeholderValues ?? {});
  // Templates for this channel first (the relevant ones), then the rest.
  const onChannel = templates.filter((t) => t.channel === node.channel);
  const others = templates.filter((t) => t.channel !== node.channel);
  const isEmail = node.type === "email";
  const warnings = warningTexts(node);
  const isStructural =
    node.type === "trigger" || node.type === "wait" || node.type === "condition";
  // Only spokes/promos atomize upstream content — the hub is the root, so it can't be
  // briefed from connections (matches the API guard).
  const isBriefable =
    node.type === "spoke" || node.type === "promo_pre" || node.type === "promo_post";
  // The brief and the review only belong to the blog hub itself — never a blog spoke.
  const blogHub = blog && node.type === "hub" && node.channel === "blog" ? blog : null;
  // The article's language tabs (PAGE_LANGUAGES_ENABLED): another language shows its version instead.
  const [lang, setLang] = useState<string | null>(null);
  const languages = blogHub?.languages ?? null;
  const version = (languages && lang && languages.handle.view.versions.find((v) => v.lang === lang)) || null;

  // Structural sequence nodes (trigger / wait / condition) carry no copy — a compact
  // inspector that just edits their config.
  if (isStructural) {
    const w = node.waitConfig ?? { amount: 1, unit: "days" as const };
    const c = node.conditionConfig ?? { label: node.role, yesLabel: "Yes", noLabel: "No" };
    return (
      <div className="fixed inset-y-0 right-0 z-40 w-full max-w-[420px] overflow-y-auto border-l border-neutral-200 bg-white p-5 shadow-2xl dark:border-neutral-800 dark:bg-neutral-950">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold">{node.role}</h3>
            <p className="text-xs text-neutral-500">{node.type}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onDelete}
              className="rounded-md border border-red-300 px-2 py-1 text-xs text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400"
            >
              Delete
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-900"
              aria-label="Close inspector"
            >
              ✕
            </button>
          </div>
        </div>

        {node.type === "wait" ? (
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300">
              Amount
              <input
                type="number"
                min={1}
                value={w.amount}
                onChange={(e) =>
                  onUpdate({
                    waitConfig: { amount: Math.max(1, parseInt(e.target.value, 10) || 1), unit: w.unit },
                  })
                }
                className={`mt-1 w-full ${SELECT}`}
              />
            </label>
            <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300">
              Unit
              <select
                value={w.unit}
                onChange={(e) =>
                  onUpdate({ waitConfig: { amount: w.amount, unit: e.target.value as "hours" | "days" } })
                }
                className={`mt-1 w-full ${SELECT}`}
              >
                <option value="hours">hours</option>
                <option value="days">days</option>
              </select>
            </label>
          </div>
        ) : null}

        {node.type === "condition" ? (
          <div className="space-y-3">
            <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300">
              Condition
              <input
                value={c.label}
                onChange={(e) => onUpdate({ conditionConfig: { ...c, label: e.target.value } })}
                className={`mt-1 w-full ${SELECT}`}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300">
                Yes branch
                <input
                  value={c.yesLabel}
                  onChange={(e) => onUpdate({ conditionConfig: { ...c, yesLabel: e.target.value } })}
                  className={`mt-1 w-full ${SELECT}`}
                />
              </label>
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300">
                No branch
                <input
                  value={c.noLabel}
                  onChange={(e) => onUpdate({ conditionConfig: { ...c, noLabel: e.target.value } })}
                  className={`mt-1 w-full ${SELECT}`}
                />
              </label>
            </div>
          </div>
        ) : null}

        {node.type === "trigger" ? (
          <p className="text-xs text-neutral-500">The sequence entry point — no configuration.</p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="fixed inset-y-0 right-0 z-40 w-full max-w-[640px] overflow-y-auto border-l border-neutral-200 bg-white p-5 shadow-2xl dark:border-neutral-800 dark:bg-neutral-950">
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold">{node.role}</h3>
          <p className="text-xs text-neutral-500">
            {channelLabel(node.channel)}
            {node.format ? ` · ${formatLabel(node.format)}` : ""} · {node.status}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onDelete}
            className="rounded-md border border-red-300 px-2 py-1 text-xs text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-400"
          >
            Delete
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-900"
            aria-label="Close inspector"
          >
            ✕
          </button>
        </div>
      </div>

      {languages ? (
        <div className="mb-4">
          <LanguageStrip
            baseName={languages.handle.view.base.nativeName}
            tabs={languages.handle.view.versions}
            names={Object.fromEntries(languages.handle.view.versions.map((v) => [v.lang, v.nativeName]))}
            selected={version ? lang : null}
            onSelect={setLang}
          />
        </div>
      ) : null}
      {languages && version ? <ArticleTranslationPanel v={version} handle={languages.handle} canAct={languages.canAct} /> : null}
      <div className={version ? "hidden" : undefined}>
      {/* Config: channel + template skeleton (content nodes only). */}
      {!isEmail ? (
        <div className="mb-4 grid grid-cols-2 gap-3">
          <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300">
            Channel
            <select
              value={node.channel}
              onChange={(e) => onUpdate({ channel: e.target.value, format: null, templateId: null })}
              className={`mt-1 w-full ${SELECT}`}
            >
              {CHANNELS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300">
            Template skeleton
            <select
              value={node.templateId ?? ""}
              onChange={(e) => onUpdate({ templateId: e.target.value || null })}
              className={`mt-1 w-full ${SELECT}`}
            >
              <option value="">AI-composed (no template)</option>
              {onChannel.length ? (
                <optgroup label={`${channelLabel(node.channel)} templates`}>
                  {onChannel.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {others.length ? (
                <optgroup label="Other templates">
                  {others.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title} ({t.channel ?? "—"})
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          </label>
          {blogHub && node.templateId ? (
            <p role="note" className="col-span-2 text-xs text-amber-700 dark:text-amber-400">
              With a template, the article is filled into its layout and isn&apos;t written to the CITABLE structure (TL;DR, key facts, FAQ, sources). Choose
              &ldquo;AI-composed (no template)&rdquo; for an article answer engines can quote.
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Email node — framework + subject + preview + A/B subject variants. */}
      {isEmail ? (
        <div className="mb-4 space-y-3">
          <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300">
            Copy framework
            <select
              value={node.framework ?? ""}
              onChange={(e) => onUpdate({ framework: e.target.value || null })}
              className={`mt-1 w-full ${SELECT}`}
            >
              <option value="">Default</option>
              {EMAIL_FRAMEWORKS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-1 gap-3">
            <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300">
              Subject
              <input
                value={node.subject ?? ""}
                onChange={(e) => onUpdate({ subject: e.target.value })}
                maxLength={200}
                placeholder="The email subject line"
                className={`mt-1 w-full ${SELECT}`}
              />
            </label>
            <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300">
              Preview text
              <input
                value={node.previewText ?? ""}
                onChange={(e) => onUpdate({ previewText: e.target.value })}
                maxLength={200}
                placeholder="Inbox preview / preheader"
                className={`mt-1 w-full ${SELECT}`}
              />
            </label>
          </div>
          {node.subjectVariants.length ? (
            <div>
              <div className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                Subject A/B variants
              </div>
              <ul className="mt-1 space-y-1">
                {node.subjectVariants.map((v, i) => (
                  <li key={i} className="flex items-center gap-2 text-xs">
                    <span className="flex-1 truncate text-neutral-500">{v}</span>
                    <button
                      type="button"
                      onClick={() => onUpdate({ subject: v })}
                      className="rounded border border-neutral-300 px-2 py-0.5 text-[11px] hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
                    >
                      Use
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Content ANGLE — only spokes carry one. Changing it + Regenerate re-drafts in the
          new angle (saveThenGenerate persists it before the server reads the node). */}
      {node.type === "spoke" ? (
        <label className="mb-4 block text-xs font-medium text-neutral-600 dark:text-neutral-300">
          Angle
          <select
            value={node.framework ?? ""}
            onChange={(e) => onUpdate({ framework: e.target.value || null })}
            className={`mt-1 w-full ${SELECT}`}
          >
            <option value="">No angle (channel-only)</option>
            {CORE_ANGLES.map((id) => (
              <option key={id} value={id}>
                {frameworkLabel(id)}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {/* Blog hub — what the article may say, link to and cite, settled before it is written. */}
      {blogHub ? <BlogHubBrief controls={blogHub} disabled={busy} /> : null}

      {/* Brief is the AI's generation instruction — auto-written when the node is connected
          (from its upstream context up to the hub), editable to refine, and re-suggestable
          on demand. The canvas persists it before generating. */}
      <div className="mb-4">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="node-brief"
            className="block text-xs font-medium text-neutral-600 dark:text-neutral-300"
          >
            Brief
          </label>
          {isBriefable && onSuggestBrief ? (
            <button
              type="button"
              onClick={onSuggestBrief}
              disabled={briefBusy || busy}
              title="Write a brief from the pieces this is connected to"
              className="rounded border border-neutral-300 px-2 py-0.5 text-[11px] hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
            >
              {briefBusy ? "Writing…" : "✨ Suggest brief"}
            </button>
          ) : null}
        </div>
        <textarea
          id="node-brief"
          value={node.brief ?? ""}
          onChange={(e) => onUpdate({ brief: e.target.value })}
          rows={4}
          maxLength={2000}
          disabled={briefBusy}
          placeholder={
            briefBusy
              ? "Generating brief from connections…"
              : isBriefable
                ? "What this should say, in your own words. Connect it to another piece and YouGrow writes this for you."
                : "What this should be about, in your own words. YouGrow writes from it."
          }
          className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-xs leading-relaxed disabled:opacity-60 dark:border-neutral-700 dark:bg-neutral-900"
        />
      </div>

      {/* Social post image — on-brand ✨ generation for linkedin/x/instagram nodes. */}
      {!isEmail && isSocialImageChannel(node.channel) && isSocialImageUiEnabled() ? (
        <SocialImageControls
          key={node.id}
          node={node}
          workspaceId={workspaceId}
          planId={planId}
          onUpdate={onUpdate}
          onBusyChange={onImageBusyChange}
        />
      ) : null}

      {onOpenCarousel ? (
        <CarouselCard node={node} onOpen={onOpenCarousel} disabled={busy}>
          {skillsOn ? (
            <DraftSkills
              skills={node.carouselSkills}
              piece={{ workspaceId, planId, nodeId: node.id, part: "carousel" }}
              said={{ noted: EDITOR_WORDS.cardWithout, unread: EDITOR_WORDS.cardUnread }}
              onNoted={(carouselSkills) => onUpdate({ carouselSkills })}
            />
          ) : null}
        </CarouselCard>
      ) : null}

      {warnings.length ? (
        <div className="mb-4 space-y-1 rounded-md border border-amber-200 bg-amber-50/60 p-2 text-xs text-amber-800 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-300">
          {warnings.map((w) => (
            <p key={w}>⚠ {w}</p>
          ))}
          {node.body && openGaps(node).length ? <p>{GENERATE_AGAIN_NOTE}</p> : null}
        </div>
      ) : null}

      {/* Email nodes: open the visual layout editor. When a layout exists it is the
          source of truth, so the raw "Final copy" below is read-only (edit via the editor). */}
      {isEmail ? (
        <button
          type="button"
          onClick={onOpenLayout}
          className="mb-4 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm font-medium hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
        >
          🎨 Email Layout{node.layout ? "" : " — build a visual email"}
        </button>
      ) : null}

      {onOpenEditMode ? (
        <div>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={`final-copy-${node.id}`} className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
              Final copy
            </label>
            <EditModeSwitch raw="Markdown" onOpen={onOpenEditMode} disabled={busy} />
          </div>
          <textarea
            id={`final-copy-${node.id}`}
            value={node.body}
            onChange={(e) => onUpdate({ body: e.target.value })}
            rows={16}
            placeholder={busy ? "Generating…" : "Generate it, or write it here."}
            className="w-full rounded-md border border-neutral-300 px-3 py-2 font-mono text-xs leading-relaxed dark:border-neutral-700 dark:bg-neutral-900"
          />
        </div>
      ) : (
        <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300">
          Final copy{isEmail && node.layout ? " (rendered from layout — read-only)" : ""}
          <textarea
            value={node.body}
            onChange={(e) => onUpdate({ body: e.target.value })}
            readOnly={Boolean(isEmail && node.layout)}
            rows={16}
            placeholder={busy ? "Generating…" : "Generate it, or write it here."}
            className={`mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 font-mono text-xs leading-relaxed dark:border-neutral-700 dark:bg-neutral-900 ${
              isEmail && node.layout ? "opacity-60" : ""
            }`}
          />
        </label>
      )}

      {skillsOn && node.body ? <DraftSkills skills={node.skills} piece={{ workspaceId, planId, nodeId: node.id }} onNoted={(skills) => onUpdate({ skills })} /> : null}

      {/* Blog hub — the fact check, the CITABLE check and the hand-over, read off the copy above. */}
      {blogHub ? <BlogHubReview node={node} controls={blogHub} onUpdate={onUpdate} disabled={busy} /> : null}

      {tokenEntries.length ? (
        <div className="mt-4">
          <div className="text-xs font-medium text-neutral-600 dark:text-neutral-300">Dynamic values</div>
          <ul className="mt-1 space-y-1 text-xs text-neutral-500">
            {tokenEntries.map(([k, v]) => (
              <li key={k} className="flex gap-2">
                <code className="rounded bg-neutral-100 px-1 dark:bg-neutral-800">{`{{${k}}}`}</code>
                <span className="truncate">{v}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {/* An article shows its AI draft in its own panel; every other piece shows one line here. */}
      {readAiOriginal && node.body && !(node.type === "hub" && node.channel === "blog" && blog) ? (
        <div className="mt-4">
          <AiDraftCard compact read={readAiOriginal} stamp={`${node.id}:${node.body.length}:${node.status}`} />
        </div>
      ) : null}

      <div className="mt-5 flex items-center gap-2">
        {onOpenPreview ? (
          <button
            type="button"
            onClick={onOpenPreview}
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
          >
            👁 Preview
          </button>
        ) : null}
        <button
          type="button"
          onClick={onGenerate}
          disabled={busy || briefBusy}
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-900"
        >
          {busy ? "Generating…" : node.body ? "Regenerate" : "Generate"}
        </button>
        <button
          type="button"
          onClick={onApprove}
          disabled={busy || !node.body}
          className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          {node.status === "approved" ? "Approved ✓" : "Approve"}
        </button>
      </div>
      </div>
    </div>
  );
}

/**
 * ✨ On-brand image generation for a social post node (linkedin/x/instagram). Local
 * brief/aspect/style state; POSTs the flag-gated post-image route (which persists the ref
 * onto the node server-side), then mirrors the returned filename into local canvas state via
 * onUpdate so the thumbnail shows instantly. Generate / upload / remove are all durable
 * without a manual Save. Keyed by node id at the call site so state resets on node switch.
 */
function SocialImageControls({
  node,
  workspaceId,
  planId,
  onUpdate,
  onBusyChange,
}: {
  node: ContentNode;
  workspaceId: string;
  planId: string;
  onUpdate: (patch: Partial<ContentNode>) => void;
  /** Mark the node + canvas busy while an image op is in flight, so a concurrent whole-graph
   *  Save (which reads local state where this node's ref is still stale mid-request) can't
   *  race the per-node persist and clobber the just-saved imageAssetRef. */
  onBusyChange?: (busy: boolean) => void;
}) {
  const [brief, setBrief] = useState("");
  const [aspect, setAspect] = useState<SocialAspect>(
    node.imageAspect ?? defaultAspectForChannel(node.channel),
  );
  // Image style: this image's own pick, null = the brand's. Saved with the post, so a
  // regenerate keeps it.
  const { styleId, stylePicked, pickStyle } = useStylePick(node.imageStyleId ?? null);
  // A drawn (template) style puts words on the image, as does a painted one when the brand puts
  // its headline on social images. Blank = the post's first line. Saved with the post.
  const { style: brandStyle } = useBrandImageStyle();
  const resolved = resolveImageStyle({ enabled: true, surface: "social", channel: node.channel, brand: brandStyle ?? undefined, override: styleId, more: true });
  // Image style versions (learning loops step 4): the new look notice, thumbs with the why behind a
  // vote, and the 1 in 20 line under Use learned brand style. Off, none of it shows.
  const versions = useImageStyleVersions();
  const learning = useImageVote(versions, { file: node.imageAssetRef ?? null, style: resolved.engine === "model" ? resolved.id : null });
  const drawn = resolved.engine === "template";
  const drawnId = resolved.engine === "template" ? resolved.id : null;
  const showWords = showsHeadline(resolved, brandStyle);
  const [headline, setHeadline] = useState(node.imageHeadline ?? "");
  // v2 drawn styles: Data story's numbers (shown once found, or when the person adds theirs),
  // Type poster's big number, and Line art's attempt (each Make again draws anew).
  const [chartDraft, setChartDraft] = useState<ChartDraft | null>(node.imageChart ? draftFromChart(node.imageChart) : null);
  const [chartEdited, setChartEdited] = useState(false);
  const [needsNumbers, setNeedsNumbers] = useState<string | null>(null);
  const [figure, setFigure] = useState<Figure>(node.imageFormatInputs?.figure ?? { value: "", unit: "" });
  const [attempt, setAttempt] = useState(node.imageAssetRef ? 1 : 0);
  // Formats: the card's own words; its scene is painted from them.
  const [format, setFormat] = useState<ImageFormatId>(node.imageFormat ?? "standard");
  const [formatInputs, setFormatInputs] = useState<FormatInputs>(node.imageFormatInputs ?? {});
  const asFormat = format !== "standard";
  const editChart = (next: ChartDraft) => {
    setChartDraft(next);
    setChartEdited(true);
  };
  // A style built from product screens, with none saved yet: ask for them here (they're kept
  // in Brand › Screenshots), or make it without one.
  const [needsShots, setNeedsShots] = useState<string | null>(null);
  const shotRef = useRef<HTMLInputElement>(null);
  // Per-generation image model (defaults to this surface's current model — lite).
  const [model, setModel] = useState<ImageModelSlug>(DEFAULT_IMAGE_MODEL_SLUG.social);
  // Brand-style loop: apply the learned brand style + reference images by default.
  const [useBrandStyle, setUseBrandStyle] = useState(true);
  const [busy, setBusy] = useState<null | "generate" | "upload" | "remove">(null);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const hasImage = Boolean(node.imageAssetRef);
  const thumbUrl = node.imageAssetRef
    ? `/api/admin/workspace/${workspaceId}/asset/${node.imageAssetRef}`
    : null;

  async function generate(opts: { withoutScreenshot?: boolean; styleId?: string } = {}) {
    if ((!brief.trim() && !drawn && !asFormat) || busy) return;
    if (asFormat && !formatReady(format, formatInputs)) return;
    setBusy("generate");
    onBusyChange?.(true);
    setErr(null);
    setNeedsShots(null);
    setNeedsNumbers(null);
    const pick = opts.styleId ?? styleId;
    const forStyle = opts.styleId ?? drawnId;
    const ownChart = forStyle === "data_story" && chartEdited ? chartFromDraft(chartDraft) : null;
    try {
      const res = await fetch(
        `/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${node.id}/post-image`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // Send `model` ONLY when the operator changed it from the default — an unchanged
          // dropdown omits it so the server keeps its adaptive default (lite, or full when
          // brand-style references are attached). See imageModelOverride.
          body: JSON.stringify({
            ...(brief.trim() ? { brief: brief.trim() } : {}),
            aspect,
            styleId: pick ?? "brand",
            ...(stylePicked || opts.styleId ? { stylePicked: true } : {}),
            ...(showWords && headline.trim() ? { headline: headline.trim() } : {}),
            ...(opts.withoutScreenshot ? { withoutScreenshot: true } : {}),
            ...(ownChart ? { chart: ownChart } : {}),
            ...(forStyle === "type_poster" && figure.value.trim() ? { figure: { value: figure.value.trim(), unit: figure.unit.trim() } } : {}),
            ...(forStyle === "line_art" ? { attempt } : {}),
            ...(asFormat ? { format, formatInputs } : { format: "standard" }),
            useBrandStyle,
            model: imageModelOverride(model, "social"),
          }),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        imageAssetRef?: string;
        imagePrompt?: string | null;
        message?: string;
        error?: string;
        chart?: Chart;
      };
      if (res.status === 409 && data.error === "needs_screenshots") {
        setNeedsShots(data.message ?? "This style is built from screens of your product.");
        return;
      }
      if (res.status === 409 && data.error === "needs_numbers") {
        setNeedsNumbers(data.message ?? "Data story needs two or more numbers.");
        return;
      }
      if (res.ok && data.imageAssetRef) {
        if (data.chart) {
          setChartDraft(draftFromChart(data.chart));
          setChartEdited(false);
        }
        setAttempt((a) => a + 1);
        onUpdate({
          imageAssetRef: data.imageAssetRef,
          imageAspect: aspect,
          imagePrompt: data.imagePrompt ?? null,
          imageStyleId: pick,
          imageHeadline: showWords && headline.trim() ? headline.trim() : null,
          ...(data.chart ? { imageChart: data.chart } : {}),
          imageFormat: format,
          ...(asFormat ? { imageFormatInputs: formatInputs } : {}),
        });
      } else {
        setErr(data.message ?? "Couldn't generate — try again.");
      }
    } catch {
      setErr("Couldn't generate — try again.");
    } finally {
      setBusy(null);
      onBusyChange?.(false);
    }
  }

  /** Save 1 to 5 product screenshots to Brand › Screenshots, then make the image. */
  async function addScreenshots(e: React.ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])].slice(0, 5);
    e.target.value = "";
    if (files.length === 0 || busy) return;
    setBusy("upload");
    setErr(null);
    let saved = 0;
    let lastError: string | null = null;
    try {
      for (const file of files) {
        const fd = new FormData();
        fd.append("category", "screenshot");
        fd.append("inImages", "true"); // It's added for this image.
        fd.append("file", file);
        const res = await fetch("/api/admin/brand-kit/assets/upload", { method: "POST", body: fd });
        if (res.ok) saved += 1;
        else lastError = ((await res.json().catch(() => ({}))) as { message?: string }).message ?? "Couldn't save a screenshot.";
      }
    } catch {
      lastError = "Couldn't save the screenshots. Try again.";
    } finally {
      setBusy(null);
    }
    if (saved === 0) {
      setErr(lastError ?? "Couldn't save the screenshots. Try again.");
      return;
    }
    setNeedsShots(null);
    await generate();
  }

  async function upload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // let the same file be re-picked after a failure
    if (!file || busy) return;
    setBusy("upload");
    onBusyChange?.(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(
        `/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${node.id}/post-image/upload`,
        { method: "POST", body: fd },
      );
      const data = (await res.json().catch(() => ({}))) as { imageAssetRef?: string; message?: string };
      if (res.ok && data.imageAssetRef) {
        // Uploaded image → no AI aspect/prompt metadata.
        onUpdate({ imageAssetRef: data.imageAssetRef, imageAspect: null, imagePrompt: null });
      } else {
        setErr(data.message ?? "Couldn't upload — try again.");
      }
    } catch {
      setErr("Couldn't upload — try again.");
    } finally {
      setBusy(null);
      onBusyChange?.(false);
    }
  }

  // Remove clears the image server-side (durable, like generate/upload) then mirrors it
  // into local canvas state — so it survives a reload instead of reappearing on refetch.
  async function remove() {
    if (busy) return;
    setBusy("remove");
    onBusyChange?.(true);
    setErr(null);
    try {
      const res = await fetch(
        `/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${node.id}/post-image`,
        { method: "DELETE" },
      );
      if (res.ok) {
        onUpdate({ imageAssetRef: null, imageAspect: null, imagePrompt: null });
      } else {
        const data = (await res.json().catch(() => ({}))) as { message?: string };
        setErr(data.message ?? "Couldn't remove — try again.");
      }
    } catch {
      setErr("Couldn't remove — try again.");
    } finally {
      setBusy(null);
      onBusyChange?.(false);
    }
  }

  const CHIP = "cursor-pointer rounded border px-2 py-0.5 text-[11px] capitalize";
  const ON = "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900";
  const OFF = "border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800";

  return (
    <div className="mb-4 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
      <div className="mb-2 text-xs font-medium text-neutral-600 dark:text-neutral-300">✨ Post image</div>
      {learning.view ? <LookNotice view={learning.view} onChange={learning.refresh} /> : null}
      {thumbUrl ? (
        <div className="mb-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={thumbUrl}
            alt="Post image"
            className="max-h-48 rounded border border-neutral-200 object-contain dark:border-neutral-800"
          />
        </div>
      ) : null}
      {learning.view?.image && hasImage ? <PostImageVotes key={learning.view.image.id} view={learning.view} /> : null}
      <div className="mb-2">
        <label className="flex items-center gap-2 text-[10px] uppercase tracking-wide text-neutral-400">
          Format
          <select
            value={format}
            disabled={busy !== null}
            onChange={(e) => setFormat(e.target.value as ImageFormatId)}
            className="rounded-md border border-neutral-300 px-2 py-1 text-xs normal-case text-neutral-800 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200"
          >
            {FORMAT_OPTIONS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        {asFormat ? <FormatFields format={format} inputs={formatInputs} onChange={setFormatInputs} disabled={busy !== null} /> : null}
      </div>
      {asFormat || (drawn && drawnId !== "split_card") ? null : (
        <textarea
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          rows={2}
          maxLength={1000}
          placeholder={
            drawnId === "split_card"
              ? "Describe the photo (optional: else it pictures your words)…"
              : "Describe the image (on-brand; text-free unless you ask for words)…"
          }
          className="w-full rounded-md border border-neutral-300 px-2 py-1.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
        />
      )}
      {showWords && !asFormat ? (
        <div className={drawn ? "" : "mt-2"}>
          <input
            value={headline}
            onChange={(e) => setHeadline(e.target.value)}
            maxLength={160}
            aria-label="Words on the image"
            placeholder="Words on the image (blank: the post's first line)"
            className="w-full rounded-md border border-neutral-300 px-2 py-1.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
          />
          <p className="mt-1 text-[10px] text-neutral-400">Put *stars* around words to highlight them.</p>
        </div>
      ) : null}
      {drawnId === "data_story" ? (
        chartDraft ? (
          <ChartEditor
            draft={chartDraft}
            onChange={editChart}
            disabled={busy !== null}
            note={chartEdited ? "Yours: drawn as you typed them." : "Found in your post. Edit any."}
          />
        ) : (
          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-neutral-500">
            <span>Numbers come from your post.</span>
            <button type="button" onClick={() => editChart(EMPTY_DRAFT)} className="underline">
              Use my own numbers
            </button>
          </div>
        )
      ) : null}
      {needsNumbers ? (
        <div className="mt-2 space-y-2 rounded-md border border-neutral-200 bg-neutral-50 p-2 text-xs dark:border-neutral-800 dark:bg-neutral-900">
          <p className="font-medium text-neutral-800 dark:text-neutral-200">{needsNumbers}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                editChart(chartDraft ?? EMPTY_DRAFT);
                setNeedsNumbers(null);
              }}
              className="rounded-md bg-neutral-900 px-3 py-1.5 font-medium text-white dark:bg-white dark:text-neutral-900"
            >
              Add my numbers
            </button>
            <button
              type="button"
              onClick={() => {
                pickStyle("type_poster");
                void generate({ styleId: "type_poster" });
              }}
              disabled={busy !== null}
              className="rounded-md border border-neutral-300 px-3 py-1.5 disabled:opacity-50 dark:border-neutral-700"
            >
              Make it a Type poster
            </button>
            <button type="button" onClick={() => setNeedsNumbers(null)} className="rounded-md px-3 py-1.5 text-neutral-500">
              Pick another style
            </button>
          </div>
        </div>
      ) : null}
      {drawnId === "type_poster" ? (
        <div className="mt-2">
          <div className="flex gap-1">
            <input
              aria-label="Big number"
              value={figure.value}
              maxLength={14}
              onChange={(e) => setFigure((f) => ({ ...f, value: e.target.value }))}
              placeholder="Big number (19)"
              className="w-28 rounded-md border border-neutral-300 px-2 py-1.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
            />
            <input
              aria-label="Its unit"
              value={figure.unit}
              maxLength={24}
              onChange={(e) => setFigure((f) => ({ ...f, unit: e.target.value }))}
              placeholder="Unit (days)"
              className="min-w-0 flex-1 rounded-md border border-neutral-300 px-2 py-1.5 text-xs dark:border-neutral-700 dark:bg-neutral-900"
            />
          </div>
          <p className="mt-1 text-[10px] text-neutral-400">Blank: the first figure in your post.</p>
        </div>
      ) : null}
      <div className="mt-2 flex items-center gap-1">
        <span className="text-[10px] uppercase tracking-wide text-neutral-400">Aspect</span>
        {SOCIAL_ASPECTS.map((a) => (
          <button key={a} type="button" onClick={() => setAspect(a)} className={`${CHIP} ${aspect === a ? ON : OFF}`}>
            {a}
          </button>
        ))}
      </div>
      <div className="mt-2">
        <div className="mb-1 text-[10px] uppercase tracking-wide text-neutral-400">Style</div>
        <ImageStylePicker
          surface="social"
          channel={node.channel}
          value={styleId}
          onChange={pickStyle}
          legacy={SOCIAL_IMAGE_STYLES.map((s) => ({ id: s.id, label: s.label }))}
          disabled={busy !== null}
          selectClassName="w-full rounded-md border border-neutral-300 px-2 py-1 text-xs text-neutral-800 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200"
        />
      </div>
      <div className="mt-2">
        <label className="flex items-center gap-2 text-[10px] uppercase tracking-wide text-neutral-400">
          Model
          <ImageModelSelect
            value={model}
            onChange={setModel}
            className="rounded-md border border-neutral-300 px-2 py-1 text-xs normal-case text-neutral-800 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200"
          />
        </label>
      </div>
      <label className="mt-2 flex items-center gap-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
        <input
          type="checkbox"
          checked={useBrandStyle}
          onChange={(e) => setUseBrandStyle(e.target.checked)}
          className="h-3.5 w-3.5"
        />
        Use learned brand style
      </label>
      {learning.view?.standing ? <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">{learning.view.standing}</p> : null}
      {needsShots ? (
        <div className="mt-2 space-y-2 rounded-md border border-neutral-200 bg-neutral-50 p-2 text-xs dark:border-neutral-800 dark:bg-neutral-900">
          <p className="font-medium text-neutral-800 dark:text-neutral-200">{needsShots}</p>
          <p className="text-neutral-500 dark:text-neutral-400">
            Add 1 to 5 PNG or JPG screens. They&apos;re kept in Brand › Screenshots, so you only do this once.
          </p>
          <p className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
            Crop out customer names, emails and private numbers first.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => shotRef.current?.click()}
              disabled={busy !== null}
              className="rounded-md bg-neutral-900 px-3 py-1.5 font-medium text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
            >
              {busy === "upload" ? "Saving…" : "Add screenshots"}
            </button>
            <button
              type="button"
              onClick={() => generate({ withoutScreenshot: true })}
              disabled={busy !== null}
              className="rounded-md border border-neutral-300 px-3 py-1.5 disabled:opacity-50 dark:border-neutral-700"
            >
              Make it without a screenshot
            </button>
            <button
              type="button"
              onClick={() => setNeedsShots(null)}
              disabled={busy !== null}
              className="px-1 text-blue-600 hover:underline disabled:opacity-50 dark:text-blue-400"
            >
              Pick another style
            </button>
          </div>
          <input
            ref={shotRef}
            type="file"
            accept="image/png,image/jpeg"
            multiple
            onChange={addScreenshots}
            className="hidden"
          />
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => generate()}
          disabled={busy !== null || (!brief.trim() && !drawn && !asFormat) || (asFormat && !formatReady(format, formatInputs))}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
        >
          {busy === "generate" ? "Generating…" : hasImage ? "Regenerate" : "✨ Generate image"}
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={busy !== null}
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
        >
          {busy === "upload" ? "Uploading…" : "⬆ Upload"}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={upload}
          className="hidden"
        />
        {hasImage ? (
          <button
            type="button"
            onClick={remove}
            disabled={busy !== null}
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
          >
            {busy === "remove" ? "Removing…" : "Remove"}
          </button>
        ) : null}
        {err ? <span className="text-xs text-red-600">{err}</span> : null}
      </div>
      <p className="mt-1.5 text-[10px] text-neutral-400">
        Generate an on-brand image (Brand Kit + this post&apos;s copy) or upload your own
        (PNG / JPG / WebP). It&apos;s saved to this post automatically.
      </p>
    </div>
  );
}
