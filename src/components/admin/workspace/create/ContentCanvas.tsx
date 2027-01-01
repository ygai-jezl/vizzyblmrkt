"use client";

import type { VersionListing } from "@/lib/content/blog/versions";
import type { AiOriginalView } from "@/lib/content/create/aiOriginalView";
import type { ArticleReviewDoc } from "@/lib/types/articleRefresh";
import type { RefreshAction, RefreshAnswer } from "./blog/RefreshReviewCard";
import { KEPT_APPLIED_SAID } from "@/lib/content/blog/refreshWords";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { WEB_SEARCH_LIMIT_MESSAGE } from "@/lib/plans/resources";
import { useRouter } from "next/navigation";
import {
  ReactFlow,
  Background,
  Controls,
  Panel,
  addEdge,
  useNodesState,
  useEdgesState,
  type Node,
  type Edge,
  type Connection,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useAdminColorMode } from "@/components/admin/nav/AdminThemeRoot";
import type { BlogBrief, BlogHero, BlogOutline, BlogSeen, ContentNode, ContentPlan, ContentNodeType } from "@/lib/types/contentPlan";
import { BlogArticleMetaSchema, CONTENT_PLAN_LIMITS } from "@/lib/types/contentPlan";
import { frameworkLabel } from "@/lib/content/frameworks";
import { isBlogCitableUiEnabled } from "@/lib/content/blog/flags";
import { CITE_TAG, isCiteSourcesUiEnabled } from "@/lib/knowledge/cite";
import { isBlogHeroUiEnabled } from "@/lib/content/imageStyle/flags";
import { EMPTY_BLOG_BRIEF } from "@/lib/content/blog/brief";
import { isFreshOutline, type FigureEvidence } from "@/lib/content/blog/outlineEvidence";
import { OUTLINE_MADE, OUTLINE_MAKING, OUTLINE_NOT_MADE, OUTLINE_NOT_SAVED, OUTLINE_PLANNING, OUTLINE_SAVED, OUTLINE_WITHOUT_IDEAS, outlineError, type OutlineEdit } from "@/lib/content/blog/outlineView";
import {
  HubNode,
  PromoNode,
  SpokeNode,
  TriggerNode,
  EmailNode,
  WaitNode,
  ConditionNode,
  type ContentNodeData,
} from "./contentNodes";
import { ContentNodeInspector } from "./ContentNodeInspector";
import { languageChips, useArticleTranslations } from "./blog/ArticleLanguages";
import { AddNodePalette } from "./AddNodePalette";
import { EmailLayoutEditor } from "./email-layout/EmailLayoutEditor";
import { EditModeView } from "@/components/admin/editor/EditModeView";
import { isEditModeEnabled } from "@/lib/content/editor/flags";
import { CitableChecklist } from "./blog/CitableChecklist";
import { splitBlogTitle } from "./preview/contentPreviewHelpers";
import { hubSaid, type HubWord } from "./hubSaid";
import { isIssuePlan } from "@/lib/newsletter/issuesTab";
import { ISSUES_WORDS } from "@/lib/newsletter/words";
import { isPostPlan } from "@/lib/content/create/ownPost";
import { carouselHref } from "@/lib/carousel/paths";
import { EDITOR_WORDS, OWN_POST_WORDS } from "@/lib/carousel/words";
import { ContentPreviewModal } from "./preview/ContentPreviewModal";
import type { EmailLayout } from "@/lib/types/emailLayout";
import type { ResolvedEmailStyle } from "@/lib/email/emailStyle";
import type { TemplateOption } from "./types";
import type { BlogHubControls, HeroMakeOptions, LiveResult } from "./blog/types";
import { useSeenAnswers } from "./blog/useSeenAnswers";
import { seenSummary } from "./blog/seenSummary";
import type { ArticleMap } from "@/lib/content/blog/articleMap";
import { isAddressProblem, type AddressSaved } from "@/lib/content/blog/address";
import type { LiveAction, LiveCheck } from "@/lib/content/blog/live";

/**
 * Create Canvas — the visual hub-and-spoke builder (React Flow). The Architect seeds
 * the graph; the HUB is generated + reviewed FIRST, then promos + spokes (they
 * atomize the hub, so editing the hub before they exist is intentional). Nodes are
 * draggable, freely connectable, and addable from the left palette; each node's
 * template is shown + editable in the inspector. Saved graph is Distribute-shaped.
 *
 * A BLOG hub (flag NEXT_PUBLIC_BLOG_CITABLE_ENABLED) has a brief — what buyers ask, the
 * pages it may link to, the sources it may cite — held here and saved with the plan. It
 * is researched before it is first written and fact-checked after, each its own request.
 */
const RF_TYPE: Record<ContentNodeType, string> = {
  hub: "hub",
  promo_pre: "promo",
  promo_post: "promo",
  spoke: "spoke",
  trigger: "trigger",
  email: "email",
  wait: "wait",
  condition: "condition",
};

const GEN_ORDER: Record<ContentNodeType, number> = {
  hub: 0,
  promo_pre: 1,
  promo_post: 2,
  spoke: 3,
  email: 4,
  trigger: 5,
  wait: 6,
  condition: 7,
};

// Node types that carry an atomizing brief we can auto-write from upstream context (the
// hub is the root; structural + email nodes are out of scope). Mirrors the API guard.
const BRIEFABLE_TYPES = new Set<ContentNodeType>(["spoke", "promo_pre", "promo_post"]);
/**
 * How long the page waits for a refresh Apply. Apply only saves (the fact check runs after it), so
 * it answers in seconds; past this the page takes the article from the server instead, so a save
 * never waits on it for good.
 */
const APPLY_WAIT_MS = 45_000;

function roleFor(type: ContentNodeType, channel: string): string {
  if (type === "hub") return "Hub";
  if (type === "promo_pre") return "Pre-Hub Teaser";
  if (type === "promo_post") return "Post-Hub Promo";
  return `Spoke: ${channel}`;
}

function blockFor(type: ContentNodeType): string {
  if (type === "hub") return "full-post";
  if (type === "promo_post") return "cta";
  return "hook";
}

/** What research did with the brand map, for its note ("" without one, or when it did nothing). */
function brandMapNote(m?: { respelled: number; suggested: number }): string {
  if (!m) return "";
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const parts = [
    m.respelled ? `${count(m.respelled, "name", "names")} spelled its way` : "",
    m.suggested ? `${count(m.suggested, "new name", "new names")} suggested for it` : "",
  ].filter(Boolean);
  return parts.length ? ` Brand map: ${parts.join(", ")}.` : "";
}

export function ContentCanvas({
  workspaceId,
  initial,
  templates,
  brandName,
  primaryLogoUrl,
  emailStyle = null,
  footerBrand = null,
  brandMap = null,
  pagesOn = false,
  liveWatchOn = false,
  pageLanguages = null,
  datesTimeZone,
  freshnessOn = false,
  refreshOn = false,
  aiDraftOn = false,
  skillsOn = false,
  outlineSkillsChangedAt,
  openHub = false,
  carouselsOn = false,
  editorialOn = false,
  seenOn = false,
  seenQuestionsOn = false,
  seenRestOn = false,
  theirCoverageOn = false,
  barOn = false,
  outlineOn = false,
  outlineHeld = false,
  ownFigures,
  theirPointsOn = false,
  pressOn = false,
  newerSourceOn = false,
}: {
  workspaceId: string;
  initial: ContentPlan;
  templates: TemplateOption[];
  /** Workspace name — the display identity in channel previews. */
  brandName?: string;
  /** Absolute public URL of the tenant's primary brand logo, or null — defaulted into
   *  the header of newly-seeded email layouts (see EmailLayoutEditor). */
  primaryLogoUrl?: string | null;
  /** The tenant's resolved Email style, so email previews match the send; null = today's look. */
  emailStyle?: ResolvedEmailStyle | null;
  /** The footer's "sent by" brand, as the send resolves it; null = a placeholder. */
  footerBrand?: string | null;
  /** A blog plan's brand map (CREATE_BLOG_BRAND_MAP_ENABLED and a saved map); null = none. */
  brandMap?: ArticleMap | null;
  /** The brand map's pages switch (BRAND_MAP_PAGES_ENABLED): the article's address can be set here. */
  pagesOn?: boolean;
  /** Found live (BLOG_LIVE_WATCH_ENABLED): the check reads the page's text, and YouGrow checks on its own. */
  liveWatchOn?: boolean;
  /** The article's versions in other languages (PAGE_LANGUAGES_ENABLED), and whether this person may act on them. Null: off. */
  pageLanguages?: { canAct: boolean } | null;
  /** True dates (BLOG_DATES_ENABLED): the brand's time zone; absent = the "Last updated" line as before. */
  datesTimeZone?: string;
  /** Article freshness (BLOG_FRESHNESS_ENABLED): the Freshness card and its check. */
  freshnessOn?: boolean;
  /** Article refresh (BLOG_REFRESH_ENABLED): the article's earlier versions, with Restore. */
  refreshOn?: boolean;
  /** The AI draft of each piece and how a person changed it (CONTENT_AI_ORIGINALS_ENABLED). */
  aiDraftOn?: boolean;
  /** The skills each piece was written with (BRAND_SKILLS_WRITERS_ENABLED). */
  skillsOn?: boolean;
  /** When the outline the page opened with was made, if a skill it was planned with has changed or been turned off since. */
  outlineSkillsChangedAt?: string;
  /** Open with the hub selected (a link to an article's Freshness card). */
  openHub?: boolean;
  /** The brand may give its LinkedIn posts a carousel (CAROUSELS_ENABLED). */
  carouselsOn?: boolean;
  /** Blog articles are written in the editorial shape (CREATE_BLOG_EDITORIAL_ENABLED). */
  editorialOn?: boolean;
  /** Articles draw on the brand's notes (BRAND_NOTES_ENABLED with the editorial writer). */
  seenOn?: boolean;
  /** An article's questions for its team are kept as open questions, each answered in its own
   *  box that saves as it is typed (BRAND_NOTES_QUESTIONS_ENABLED, with seenOn). */
  seenQuestionsOn?: boolean;
  /** Notes rest after use, and every article asks its team new questions (BRAND_NOTES_REST_ENABLED, with seenQuestionsOn). */
  seenRestOn?: boolean;
  /** What competitors' articles on a blog article's question cover (COMPETITOR_COVERAGE_ENABLED, the brand granted). */
  theirCoverageOn?: boolean;
  /** The bar their articles set shows above what they cover (CREATE_BLOG_BAR_ENABLED, with theirCoverageOn). */
  barOn?: boolean;
  /** An article is planned before it is written (CREATE_BLOG_OUTLINE_ENABLED, the brand granted): its outline shows on the brief. */
  outlineOn?: boolean;
  /** The autopilot or a refresh review was working on the article when the page opened: its outline is only shown. */
  outlineHeld?: boolean;
  /** The brand's own approved figures a section can stand on (BRAND_FIGURES_ENABLED, with outlineOn). */
  ownFigures?: readonly FigureEvidence[];
  /** Keep up with them (REFRESH_THEIR_POINTS_ENABLED and both grants): the Freshness card shows a competitor's new points. */
  theirPointsOn?: boolean;
  /** What the press says on a blog article's question (PUBLISHER_SOURCES_ENABLED, the brand granted publisher articles). */
  pressOn?: boolean;
  /** Newer sources (PUBLISHER_REFRESH_ENABLED and both grants): the Freshness card shows a newer source the press led to. */
  newerSourceOn?: boolean;
}) {
  // React Flow has its own theming; follow the admin theme switch (System = OS).
  const colorMode = useAdminColorMode();
  const router = useRouter();
  const planId = initial.id;

  // Stable per-node generate handler (via a ref) so the nodes array passed to
  // ReactFlow keeps identity and stays draggable — no per-render re-mapping.
  const generateRef = useRef<(id: string) => Promise<void>>(async () => {});
  const onGenerate = useCallback((id: string) => generateRef.current(id), []);

  const seeded = useMemo(
    () => ({
      nodes: initial.graph.nodes.map<Node>((cn) => ({
        id: cn.id,
        type: RF_TYPE[cn.type],
        position: cn.position,
        data: { cn, onGenerate, workspaceId, planId: initial.id } as ContentNodeData,
      })),
      edges: initial.graph.edges.map<Edge>((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        // Condition-branch labels (Yes/No) render on the wire.
        label: e.label ?? undefined,
      })),
    }),
    [initial, onGenerate, workspaceId],
  );
  const [nodes, setNodes, onNodesChange] = useNodesState(seeded.nodes);
  // The article's versions in other languages (PAGE_LANGUAGES_ENABLED): loaded once for the card, the tabs and the chips.
  const articleLanguages = useArticleTranslations(workspaceId, initial.id, Boolean(pageLanguages) && initial.topology.hubChannel === "blog");
  const [edges, setEdges, onEdgesChange] = useEdgesState(seeded.edges);
  const [name, setName] = useState(initial.name);
  const [selectedId, setSelectedId] = useState<string | null>(() => (openHub ? (initial.graph.nodes.find((n) => n.type === "hub")?.id ?? null) : null));
  const [layoutEditorFor, setLayoutEditorFor] = useState<string | null>(null);
  // Edit mode (NEXT_PUBLIC_EDIT_MODE_ENABLED): the hub whose Markdown is open in the rich editor.
  const [editModeFor, setEditModeFor] = useState<string | null>(null);
  const [previewFor, setPreviewFor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  // A blog hub written to the CITABLE structure. The brief is plan-level state: it rides
  // on every save (a synchronous ref, like nodesRef, so a save never sends a stale one).
  const citableBlog =
    isBlogCitableUiEnabled() &&
    initial.topology.hubChannel === "blog" &&
    initial.strategy.objective !== "email_sequence";
  const [blogBrief, setBlogBriefState] = useState<BlogBrief>(initial.blog ?? EMPTY_BLOG_BRIEF);
  const blogBriefRef = useRef(blogBrief);
  const setBlogBrief = useCallback((next: BlogBrief) => {
    blogBriefRef.current = next;
    setBlogBriefState(next);
  }, []);
  const [blogBusy, setBlogBusy] = useState<BlogHubControls["busy"]>(null);
  // Answers to the article's questions save on their own (never with the plan); every save()
  // finishes them first, so a step never runs on an answer still being typed.
  const answers = useSeenAnswers(
    citableBlog && seenOn && seenQuestionsOn ? `/api/admin/workspace/${workspaceId}/content-plans/${initial.id}/blog/seen/answer` : null,
  );
  // The blog hero (BLOG_HERO_ENABLED): which article's hero is being made now.
  const heroOn = citableBlog && isBlogHeroUiEnabled();
  const [heroBusy, setHeroBusy] = useState<string | null>(null);
  const heroAsked = useRef(new Set<string>());
  // The article's address (the plan's hub URL). Saved on its own, never with the canvas.
  const [pageUrl, setPageUrl] = useState<string | null>(initial.strategy.hubUrl ?? null);
  const [blogNote, setBlogNoteState] = useState<{ text: string; about: "research" | "check" | "outline" } | null>(null);
  const setBlogNote = useCallback(
    (text: string, about: "research" | "check" | "outline") => setBlogNoteState({ text, about }),
    [],
  );

  // Synchronous mirror of nodes/edges for the async brief pipeline. React commits renders
  // on a macrotask, which lags the pipeline's microtask hand-off — so `applyNodes` below
  // keeps nodesRef.current current SYNCHRONOUSLY on every data mutation. Without that, one
  // serialized pipeline's full-graph save would persist a snapshot missing the PREVIOUS
  // pipeline's just-written brief and silently clobber it in Firestore. Positions
  // (onNodesChange) stay on the raw setter and reconcile via the render assignment.
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const edgesRef = useRef(edges);
  edgesRef.current = edges;
  // A refresh Apply in flight (BLOG_REFRESH_ENABLED): a save waits for it, so none sends the copy it replaces.
  const applyingRef = useRef<Promise<unknown> | null>(null);
  // Serializes the connect→save→brief→patch pipelines (one at a time).
  const briefChainRef = useRef<Promise<void>>(Promise.resolve());

  // Every node-DATA mutation funnels through here so nodesRef.current updates synchronously
  // (see above). Value-set (not functional) computed from the synchronous ref, so sequential
  // calls compose correctly and the pipeline never reads a stale node array.
  const applyNodes = useCallback(
    (fn: (nds: Node[]) => Node[]) => {
      const next = fn(nodesRef.current);
      nodesRef.current = next;
      setNodes(next);
    },
    [setNodes],
  );

  // Distribution status (scheduled/posting/posted/failed) and scheduledAt are written
  // SERVER-SIDE only (the schedule route + the Distribute worker), never on the canvas.
  // But useNodesState seeds ONCE (below), so a router.refresh()-updated `initial` would
  // never reach the badges. This reconciles ONLY those two server-owned fields from a
  // refreshed snapshot into canvas state — body/brief/status/subject/layout are left
  // untouched so an unsaved edit is never clobbered — and routes through applyNodes so a
  // concurrent save() reads the merged value (nodesRef discipline). Node identity is
  // preserved when nothing changed, so a node mid-drag stays put. A post's carousel is the
  // server's too, as its own page saves it: newer slides come in, and take back an approval.
  useEffect(() => {
    const byId = new Map(initial.graph.nodes.map((n) => [n.id, n] as const));
    applyNodes((nds) =>
      nds.map((n) => {
        const fresh = byId.get(n.id);
        if (!fresh) return n;
        const cur = (n.data as ContentNodeData).cn;
        const newSlides = (fresh.carousel?.version ?? 0) > (cur.carousel?.version ?? 0);
        if (
          !newSlides &&
          (cur.distributionStatus ?? null) === (fresh.distributionStatus ?? null) &&
          (cur.scheduledAt ?? null) === (fresh.scheduledAt ?? null)
        ) {
          return n; // nothing of the server's changed → keep identity
        }
        return {
          ...n,
          data: {
            ...n.data,
            cn: {
              ...cur,
              distributionStatus: fresh.distributionStatus ?? null,
              scheduledAt: fresh.scheduledAt ?? null,
              ...(newSlides ? { carousel: fresh.carousel, carouselSkills: fresh.carouselSkills, ...(cur.status === "approved" ? { status: fresh.status } : {}) } : {}),
            },
          },
        };
      }),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);

  // Same synchronous-ref discipline for edges, so the pipeline's full-graph save persists
  // the just-drawn edge (and every later one) instead of a render-lagged snapshot.
  const applyEdges = useCallback(
    (fn: (eds: Edge[]) => Edge[]) => {
      const next = fn(edgesRef.current);
      edgesRef.current = next;
      setEdges(next);
    },
    [setEdges],
  );

  const nodeTypes = useMemo(
    () => ({
      hub: HubNode,
      promo: PromoNode,
      spoke: SpokeNode,
      trigger: TriggerNode,
      email: EmailNode,
      wait: WaitNode,
      condition: ConditionNode,
    }),
    [],
  );
  const isSequence = initial.strategy.objective === "email_sequence";

  // Connecting a fresh node auto-writes its brief from what it's wired to (its upstream
  // context up to the hub) — when the target is an empty, briefable, idle node. We add
  // the edge with a COMPACT id (React Flow's default `xy-edge__<src>-<tgt>` id can top
  // the 96-char edge-id schema cap with ~46-char node ids and 400 the whole-graph save),
  // then hand off to the serialized brief pipeline.
  function onConnect(c: Connection) {
    if (!c.source || !c.target || c.source === c.target) return;
    const edge: Edge = { id: `e_${crypto.randomUUID()}`, source: c.source, target: c.target };
    const before = edgesRef.current.length;
    applyEdges((eds) => addEdge(edge, eds)); // updates edgesRef.current synchronously
    if (edgesRef.current.length === before || isSequence) return; // addEdge dedups; sequences self-brief
    const briefId = pickBriefTarget(c.target, c.source);
    if (briefId) enqueueBrief(briefId);
  }

  // A node qualifies for AUTO briefing only if it's briefable, still brief-less, and idle.
  function canAutoBrief(id: string): boolean {
    const n = nodesRef.current.find((x) => x.id === id);
    if (!n) return false;
    const d = n.data as ContentNodeData;
    return (
      BRIEFABLE_TYPES.has(d.cn.type) &&
      !d.cn.brief?.trim() &&
      !d.busy &&
      !d.briefBusy &&
      d.cn.status !== "generating"
    );
  }

  // Prefer the downstream TARGET (hub→spoke direction); fall back to the source if the
  // user dragged the other way. Returns null when neither end should be auto-briefed.
  function pickBriefTarget(targetId: string, sourceId: string): string | null {
    if (canAutoBrief(targetId)) return targetId;
    if (canAutoBrief(sourceId)) return sourceId;
    return null;
  }

  // Serialize connect→save→brief→patch so rapid connects don't let one full-graph save
  // (a render snapshot) clobber another node's freshly-written brief.
  function enqueueBrief(id: string): void {
    briefChainRef.current = briefChainRef.current
      .catch(() => {})
      .then(() => runBriefPipeline(id));
  }

  async function runBriefPipeline(id: string): Promise<void> {
    patchNode(id, { briefBusy: true });
    try {
      // Persist the node (it may be brand-new) + its current config + the new edge BEFORE
      // the server reads the plan. save() reads the synchronous node/edge refs, so a prior
      // pipeline's just-written brief (and every drawn edge) survives this full-graph save.
      // save() can REJECT on a network error (fetch throws) — the finally still clears
      // briefBusy so the node can't get stuck mid-"writing brief…".
      const ok = await save();
      if (!ok) {
        setMsg("Save failed — brief not written.");
        return;
      }
      const res = await fetch(
        `/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${id}/brief`,
        { method: "POST", headers: { "Content-Type": "application/json" } },
      );
      const data = (await res.json().catch(() => ({}))) as { node?: ContentNode };
      // Patch only the brief (not the whole node) so a concurrent local edit isn't lost.
      if (res.ok && data.node) updateCn(id, { brief: data.node.brief ?? null });
      else setMsg("Couldn't write the brief — try again.");
    } catch {
      setMsg("Couldn't write the brief — try again.");
    } finally {
      patchNode(id, { briefBusy: false });
    }
  }

  // Manual "Suggest brief" — force a (re)write from the node's current connections,
  // overwriting any existing brief (skips the empty-only guard the auto path uses).
  function suggestBrief(id: string): void {
    const d = nodesRef.current.find((n) => n.id === id)?.data as ContentNodeData | undefined;
    if (!d || d.briefBusy) return;
    enqueueBrief(id);
  }

  const patchNode = useCallback(
    (id: string, patch: Partial<ContentNodeData>) =>
      applyNodes((nds) => nds.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...patch } } : n))),
    [applyNodes],
  );

  const updateCn = useCallback(
    (id: string, patch: Partial<ContentNode>) =>
      applyNodes((nds) =>
        nds.map((n) => {
          if (n.id !== id) return n;
          const cur = (n.data as ContentNodeData).cn;
          const next = { ...cur, ...patch };
          // Editing the reviewable copy of an approved node un-approves it (forces
          // re-review; a hub edit can change what the spokes should atomize). For email
          // nodes the subject / preview / framework are part of what was approved too.
          const contentEdited =
            patch.body !== undefined ||
            (cur.type === "email" &&
              (patch.subject !== undefined ||
                patch.previewText !== undefined ||
                patch.framework !== undefined));
          if (contentEdited && patch.status === undefined && cur.status === "approved") {
            next.status = "generated";
          }
          return { ...n, data: { ...n.data, cn: next } };
        }),
      ),
    [applyNodes],
  );

  const generateOne = useCallback(
    async (id: string): Promise<void> => {
      patchNode(id, { busy: true });
      try {
        const res = await fetch(
          `/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${id}/generate`,
          { method: "POST", headers: { "Content-Type": "application/json" } },
        );
        const data = (await res.json().catch(() => ({}))) as { node?: ContentNode; outline?: BlogOutline };
        if (res.ok && data.node) {
          patchNode(id, { busy: false, cn: data.node });
          // The outline made on the way (CREATE_BLOG_OUTLINE_ENABLED) is on the saved brief: show it.
          if (data.outline) setBlogBrief({ ...blogBriefRef.current, outline: data.outline });
        } else {
          patchNode(id, { busy: false });
          updateCn(id, { status: "error", warnings: ["request_failed"] });
        }
      } catch {
        patchNode(id, { busy: false });
      }
    },
    [workspaceId, planId, patchNode, updateCn, setBlogBrief],
  );
  // Persist the graph (fresh brief/channel/template) BEFORE the server reads the node,
  // then generate. Every SINGLE-node generate entry point funnels through here so an
  // edited-but-unsaved brief isn't silently ignored (the generate route reads the
  // PERSISTED node from Firestore, not the request body).
  async function saveThenGenerate(id: string): Promise<void> {
    // Claim the busy flag synchronously so a second click is disabled during the save
    // window (generateOne only sets busy AFTER the save). Short-circuit if already busy or
    // mid-brief-write (else Generate would race the brief the connect just triggered).
    const d = nodesRef.current.find((n) => n.id === id)?.data as ContentNodeData | undefined;
    if (!d || d.busy || d.briefBusy || d.cn.status === "generating") return;
    patchNode(id, { busy: true });
    const ok = await save();
    if (!ok) {
      // Don't generate against a stale brief — clear busy, keep status as-is, tell the user.
      patchNode(id, { busy: false });
      setMsg("Save failed — not generated. Check your connection and retry.");
      return;
    }
    if (citableBlog && d.cn.type === "hub" && d.cn.channel === "blog") {
      await writeBlogHub(id);
      return;
    }
    await generateOne(id); // re-sets busy:true then clears it — harmless
  }

  // ── Blog hub: research → write → fact check ──────────────────────────────────────
  // Three requests, not one: each stays well inside the platform's response window, and
  // the operator sees which step is running.

  /** Find the brand's notes that fit the article's question (What we've seen) and put what was
   *  found into the brief here too, so the next save keeps it. The server reads the saved plan.
   *  Returns a line saying what was found, or null when it didn't finish. Fail-soft. */
  async function findSeen(): Promise<string | null> {
    try {
      const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/${planId}/blog/seen`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = (await res.json().catch(() => ({}))) as { seen?: BlogSeen };
      if (!res.ok || !data.seen) return null;
      setBlogBrief({ ...blogBriefRef.current, seen: data.seen });
      const n = data.seen.notes.length;
      if (seenOn && seenQuestionsOn && seenRestOn) return seenSummary(data.seen);
      return n
        ? `${n === 1 ? "One of your team's notes fits" : `${n} of your team's notes fit`} this question.`
        : "None of your team's notes fits this question closely: see What we've seen.";
    } catch {
      return null;
    }
  }

  /** Whether the article's notes were matched to a different question (or never). */
  function seenIsStale(b: BlogBrief): boolean {
    const q = b.primaryQuestion.replace(/\s+/g, " ").trim();
    return !b.seen?.matchedAt || (q !== "" && b.seen.matchedFor !== q);
  }

  /** Research the brief (buyer questions, link targets, checked sources). The caller has
   *  saved the plan, so the server reads the operator's latest brief. Fail-soft. */
  async function researchBlog(): Promise<void> {
    setBlogBusy("research");
    setBlogNote("Researching what buyers ask, your pages and sources…", "research");
    try {
      const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/${planId}/blog/research`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = (await res.json().catch(() => ({}))) as {
        brief?: BlogBrief;
        searched?: boolean;
        /** Google wasn't searched: the brand's web searches for research are used up this month. */
        searchLimited?: boolean;
        found?: {
          questions: number;
          links: number;
          facts: number;
          sources: number;
          verifiedSources: number;
          citedSources?: number;
        };
        /** With a brand map: names spelled its way, and new ones suggested for it. */
        map?: { respelled: number; suggested: number };
      };
      if (res.ok && data.brief) {
        setBlogBrief(data.brief);
        const f = data.found;
        const summary =
          !f
            ? "Research done."
            : `Found ${f.questions} questions, ${f.links} pages to link to and ${f.sources} sources ` +
                // Both places research looked, when the brand's cite sources gave any.
                (f.citedSources
                  ? `— ${f.citedSources} from your cite sources and ${f.sources - f.citedSources} from the web (${f.verifiedSources} checked).`
                  : `(${f.verifiedSources} checked on the page).`) +
                (data.searchLimited
                  ? ` ${WEB_SEARCH_LIMIT_MESSAGE} Research used your own sources only.`
                  : data.searched === false
                    ? " Search wasn't available, so the questions are yours alone."
                    : "") +
                (f.facts > 0 && f.sources === 0
                  ? " Search found facts but not the pages behind them this time — research again for sources."
                  : "") +
                brandMapNote(data.map);
        setBlogNote(summary, "research");
        // Then the team's notes that fit the question research settled on.
        if (seenOn) {
          const said = await findSeen();
          if (said) setBlogNote(`${summary} ${said}`, "research");
        }
      } else {
        setBlogNote(
          res.status === 429
            ? "Too many research runs just now — try again in a few minutes."
            : "Research didn't finish. You can still write the article, or try again.",
          "research",
        );
      }
    } catch {
      setBlogNote("Research didn't finish. You can still write the article, or try again.", "research");
    } finally {
      setBlogBusy(null);
    }
  }

  /** Keep a source from the brief as one of the programme's cite sources: it is added to
   *  the knowledge base, read as one page, and every later article can draw on it. */
  /** Set the article's address; the plan's other fields are left as they are. */
  async function saveAddress(url: string | null): Promise<AddressSaved> {
    try {
      const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/${planId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hubUrl: url }),
      });
      const data = (await res.json().catch(() => ({}))) as { plan?: ContentPlan; reason?: string };
      if (!res.ok) return isAddressProblem(data.reason) ? data.reason : "failed";
      setPageUrl(data.plan?.strategy.hubUrl ?? url);
      return "saved";
    } catch {
      return "failed";
    }
  }

  /** Put a hero the server sent back into the canvas: only the hero, so an unsaved edit stays. */
  function mergeHero(id: string, hero: BlogHero) {
    applyNodes((nds) =>
      nds.map((n) => {
        if (n.id !== id) return n;
        const cur = (n.data as ContentNodeData).cn;
        return { ...n, data: { ...n.data, cn: { ...cur, blog: { ...(cur.blog ?? BlogArticleMetaSchema.parse({})), hero } } } };
      }),
    );
  }

  const heroUrl = (id: string) => `/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${id}/blog/hero`;
  const HERO_ERRORS: Record<string, string> = {
    hero_running: "The hero image is already being made.",
    rate_limited: "Too many images just now. Try again in a minute.",
    bad_type: "Upload a PNG or JPG image.",
    too_large: "Image is too large (max 8 MB).",
  };

  /** Make (or make again) an article's hero image; the server saves it on the hub's meta. */
  async function makeHero(id: string, opts: HeroMakeOptions = {}): Promise<string | null> {
    setHeroBusy(id);
    try {
      const res = await fetch(heroUrl(id), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(opts.styleId ? { styleId: opts.styleId } : {}),
          ...(opts.format ? { format: opts.format } : {}),
          ...(opts.formatInputs ? { formatInputs: opts.formatInputs } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { hero?: BlogHero; error?: string };
      if (res.ok && data.hero) {
        mergeHero(id, data.hero);
        return null;
      }
      return HERO_ERRORS[data.error ?? ""] ?? "The hero image wasn't made. Try again.";
    } catch {
      return "The hero image wasn't made. Check your connection and try again.";
    } finally {
      setHeroBusy(null);
    }
  }

  async function uploadHero(id: string, file: File): Promise<string | null> {
    setHeroBusy(id);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`${heroUrl(id)}/upload`, { method: "POST", body: fd });
      const data = (await res.json().catch(() => ({}))) as { hero?: BlogHero; error?: string; message?: string };
      if (res.ok && data.hero) {
        mergeHero(id, data.hero);
        return null;
      }
      return data.message ?? HERO_ERRORS[data.error ?? ""] ?? "Couldn't use that image. Try again.";
    } catch {
      return "Couldn't use that image. Try again.";
    } finally {
      setHeroBusy(null);
    }
  }

  /** The hero card's Make again, style pick and upload save first, like the inspector's other
   *  buttons: the server draws the saved title, so an edited title not saved yet was missed. */
  async function saveThenHero(id: string, run: () => Promise<string | null>, failed: string): Promise<string | null> {
    setHeroBusy(id);
    if (await save().catch(() => false)) return run();
    setHeroBusy(null);
    return failed;
  }

  async function setHeroAlt(id: string, alt: string): Promise<string | null> {
    try {
      const res = await fetch(heroUrl(id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alt }),
      });
      const data = (await res.json().catch(() => ({}))) as { hero?: BlogHero | null };
      if (res.ok && data.hero) {
        mergeHero(id, data.hero);
        return null;
      }
      return "The alt text wasn't saved. Try again.";
    } catch {
      return "The alt text wasn't saved. Try again.";
    }
  }

  /** "Checked, nothing to change" (BLOG_FRESHNESS_ENABLED): the clock starts again; the freshness comes back. */
  async function markChecked(id: string): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${id}/blog/live`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "checked" }),
      });
      const data = (await res.json().catch(() => ({}))) as { node?: ContentNode; error?: string };
      if (!res.ok || !data.node) return { ok: false, error: data.error ?? "failed" };
      const freshness = data.node.blog?.freshness;
      applyNodes((nds) =>
        nds.map((n) => {
          if (n.id !== id) return n;
          const cur = (n.data as ContentNodeData).cn;
          return { ...n, data: { ...n.data, cn: { ...cur, blog: { ...(cur.blog ?? BlogArticleMetaSchema.parse({})), ...(freshness ? { freshness } : {}) } } } };
        }),
      );
      return { ok: true };
    } catch {
      return { ok: false, error: "failed" };
    }
  }

  /** A piece's AI original (CONTENT_AI_ORIGINALS_ENABLED): null when none was kept, undefined when it can't be read. */
  async function readAiOriginalOf(id: string): Promise<AiOriginalView | null | undefined> {
    try {
      const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${id}/ai-original`, { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { original?: AiOriginalView | null };
      return res.ok && data.original !== undefined ? data.original : undefined;
    } catch {
      return undefined;
    }
  }

  /** The article's earlier versions (BLOG_REFRESH_ENABLED), newest first; null when they can't be read. */
  async function listVersionsOf(id: string): Promise<VersionListing[] | null> {
    try {
      const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${id}/blog/versions`, { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { versions?: VersionListing[] };
      return res.ok && data.versions ? data.versions : null;
    } catch {
      return null;
    }
  }

  /** Put a version back. The canvas saves first, so the copy it replaces is the one on screen. */
  async function restoreVersionOf(id: string, n: number): Promise<string | null> {
    if (!(await save().catch(() => false))) return "Save failed. Nothing was restored.";
    try {
      const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${id}/blog/versions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restore: n }),
      });
      const data = (await res.json().catch(() => ({}))) as { node?: ContentNode; error?: string };
      if (res.ok && data.node) {
        patchNode(id, { cn: data.node });
        return null;
      }
      if (data.error === "locked") return "Scheduled copy isn't changed. Unschedule it first.";
      if (data.error === "autopilot_running") return "The autopilot is writing this article. Take over first.";
      return "That didn't restore. Try again in a moment.";
    } catch {
      return "That didn't restore. Try again in a moment.";
    }
  }

  /** The article's refresh review (BLOG_REFRESH_ENABLED), or null. */
  async function readReviewOf(id: string): Promise<ArticleReviewDoc | null> {
    try {
      const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${id}/blog/refresh`, { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { review?: ArticleReviewDoc | null };
      return res.ok ? (data.review ?? null) : null;
    } catch {
      return null;
    }
  }

  /**
   * Start, move, stop, apply or dismiss a review. Apply saves the canvas first, so it changes the
   * copy on screen. While it runs, a save waits for it. When it answers, the fact check runs on the
   * applied copy, as Check facts does. When it doesn't, the canvas takes the copy from the server
   * if Apply changed it there, so no later save puts the old copy back.
   */
  async function actOnReview(id: string, body: RefreshAction): Promise<RefreshAnswer> {
    if (body.action !== "apply") return postReview(id, body);
    if (!(await save().catch(() => false))) return { error: "save_failed" };
    const savedBody = (nodesRef.current.find((n) => n.id === id)?.data as ContentNodeData | undefined)?.cn.body ?? null;
    const run = (async (): Promise<RefreshAnswer> => {
      const a = await postReview(id, body, APPLY_WAIT_MS);
      if (!a.error || !(await takeServerCopy(id, savedBody))) return a;
      // Apply changed the copy, though its answer was lost: say what it did.
      const review = await readReviewOf(id);
      const done = review?.state === "applied" ? review.proposals.filter((p) => body.ids.includes(p.id)) : [];
      return done.length ? { review, applied: done.length, real: done.some((p) => p.real) } : a;
    })();
    applyingRef.current = run;
    try {
      const a = await run;
      if (!a.error && citableBlog) void checkAfterApply(id);
      return a;
    } finally {
      if (applyingRef.current === run) applyingRef.current = null;
    }
  }

  async function postReview(id: string, body: RefreshAction, waitMs?: number): Promise<RefreshAnswer> {
    try {
      const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${id}/blog/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        ...(waitMs ? { signal: AbortSignal.timeout(waitMs) } : {}),
      });
      const data = (await res.json().catch(() => ({}))) as RefreshAnswer & { node?: ContentNode | null; brief?: BlogBrief | null };
      if (!res.ok) return { error: data.error ?? "failed" };
      if (data.node) patchNode(id, { cn: data.node });
      // Apply added sources to the brief: the canvas takes it, so its next save keeps them.
      if (data.brief) setBlogBrief(data.brief);
      return data;
    } catch {
      return { error: "failed" };
    }
  }

  /** After an Apply with no answer: when the copy on the server isn't the one saved before it, the canvas takes it and its brief. */
  async function takeServerCopy(id: string, savedBody: string | null): Promise<boolean> {
    try {
      const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/${planId}`, { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { plan?: ContentPlan };
      const node = res.ok ? data.plan?.graph.nodes.find((n) => n.id === id) : undefined;
      if (!node || node.body === savedBody) return false;
      patchNode(id, { cn: node });
      if (citableBlog && data.plan?.blog) setBlogBrief(data.plan.blog);
      return true;
    } catch {
      // Not read: the server keeps the applied copy over a save that sends the old one (keepAppliedCopy).
      return false;
    }
  }

  /** The fact check after Apply: the applied copy is already saved, so it runs without saving first. */
  async function checkAfterApply(id: string): Promise<void> {
    patchNode(id, { busy: true });
    await factCheckBlog(id);
    patchNode(id, { busy: false });
  }

  /** Check, mark or clear that the article is live; the server saves it on the hub's meta. */
  async function setLive(id: string, action: LiveAction, day?: string): Promise<LiveResult> {
    try {
      const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${id}/blog/live`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(day ? { action, day } : { action }),
      });
      const data = (await res.json().catch(() => ({}))) as { node?: ContentNode; check?: LiveCheck | null; error?: string };
      if (!res.ok || !data.node) return { ok: false, error: data.error ?? (res.status === 429 ? "rate_limited" : "failed") };
      // Only the live mark comes back into the canvas: an edit not saved yet stays as it is.
      // (The server keeps its own mark whatever a save sends, so nothing here can undo it.)
      // Found live approves the article: the canvas takes that too, unless its text was changed here since.
      // Its dates (BLOG_DATES_ENABLED) come with the mark, and go with it.
      const live = data.node.blog?.live ?? null;
      const dates = data.node.blog?.dates;
      const approved = data.node.status === "approved";
      applyNodes((nds) =>
        nds.map((n) => {
          if (n.id !== id) return n;
          const cur = (n.data as ContentNodeData).cn;
          const status = approved && cur.body === data.node!.body ? "approved" : cur.status;
          const { dates: _old, ...blog } = cur.blog ?? BlogArticleMetaSchema.parse({});
          void _old;
          return { ...n, data: { ...n.data, cn: { ...cur, status, blog: { ...blog, live, ...(dates ? { dates } : {}) } } } };
        }),
      );
      return { ok: true, check: data.check ?? null };
    } catch {
      return { ok: false, error: "failed" };
    }
  }

  async function keepSource(url: string): Promise<"kept" | "failed"> {
    try {
      const res = await fetch("/api/admin/knowledge/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ownerKind: "workspace",
          ownerId: workspaceId,
          source: "docs_url",
          sourceUri: url,
          tags: [CITE_TAG],
          onePage: true,
        }),
      });
      return res.ok ? "kept" : "failed";
    } catch {
      return "failed";
    }
  }

  /** Check the hub's copy against the brand's material; the server applies and records the
   *  corrections. The caller has saved the plan (the server reads the persisted copy). */
  async function factCheckBlog(id: string): Promise<void> {
    setBlogBusy("check");
    setBlogNote("Checking the article's facts against your material…", "check");
    try {
      const res = await fetch(
        `/api/admin/workspace/${workspaceId}/content-plans/${planId}/nodes/${id}/blog/check`,
        { method: "POST", headers: { "Content-Type": "application/json" } },
      );
      const data = (await res.json().catch(() => ({}))) as { node?: ContentNode; corrected?: number; error?: string };
      if (res.ok && data.node) {
        patchNode(id, { cn: data.node });
        const n = data.corrected ?? 0;
        setBlogNote(
          n
            ? `The fact check changed ${n} statement${n === 1 ? "" : "s"} your material doesn't support — see below.`
            : "The fact check found nothing to change.",
          "check",
        );
      } else {
        setBlogNote(
          data.error === "node_locked"
            ? "Approved copy isn't changed. Edit it to check it again."
            : "The fact check didn't finish — press Check facts to try again.",
          "check",
        );
      }
    } catch {
      setBlogNote("The fact check didn't finish — press Check facts to try again.", "check");
    } finally {
      setBlogBusy(null);
    }
  }

  /** Whether the hub fills a template's own words: such an article has no outline (fillPlanNode). */
  function fillsTemplate(cn: ContentNode | undefined): boolean {
    return Boolean(cn?.templateId && templates.some((t) => t.id === cn.templateId && t.channel === cn.channel));
  }

  /** Write (or rewrite) the blog hub: research first if it never ran, then the article,
   *  then its fact check. The caller has saved the plan and holds the node busy. */
  async function writeBlogHub(id: string): Promise<void> {
    patchNode(id, { busy: true });
    // Never researched, or researched before the editorial writer (whose research stays on the
    // question): research first. Research replaces only its own rows; a person's stay.
    if (!blogBriefRef.current.researchedAt || (editorialOn && blogBriefRef.current.researchStyle !== "editorial")) await researchBlog();
    else if (seenOn && seenIsStale(blogBriefRef.current)) {
      setBlogBusy("seen");
      setBlogNote("Looking for your team's notes on this question…", "research");
      await findSeen();
    }
    const hub = (nodesRef.current.find((n) => n.id === id)?.data as ContentNodeData | undefined)?.cn;
    const planFirst = outlineOn && !fillsTemplate(hub) && !isFreshOutline(blogBriefRef.current, skillsOn ? { not: hub?.skills?.not, changed: outlineSkillsChangedAt } : undefined);
    // Busy for the whole of it: the toolbar says which step runs only while one does.
    setBlogBusy("write");
    setBlogNote(planFirst ? OUTLINE_PLANNING : "Writing the article…", "research");
    await generateOne(id);
    const written = (nodesRef.current.find((n) => n.id === id)?.data as ContentNodeData | undefined)?.cn;
    if (written?.status === "generated" && written.body) {
      patchNode(id, { busy: true });
      await factCheckBlog(id);
      patchNode(id, { busy: false });
      // The hero is made after the check, in the background: the article can be exported
      // meanwhile, and the rest of the plan doesn't wait for it.
      if (heroOn) void makeHero(id);
    } else {
      setBlogBusy(null);
      setBlogNote("The article couldn't be written. Try again.", "research");
    }
  }

  // The inspector's two buttons. Both persist first, so the server works on what is on screen.
  async function onBlogResearch(): Promise<void> {
    if (blogBusy || busy) return;
    setBlogBusy("research");
    if (await save()) await researchBlog();
    else {
      setBlogBusy(null);
      setBlogNote("Save failed — not researched.", "research");
    }
  }

  /** Make the article's outline from the brief on screen, over the one there. */
  async function onMakeOutline(): Promise<void> {
    if (blogBusy || busy) return;
    setBlogBusy("outline");
    setBlogNote(OUTLINE_MAKING, "outline");
    let said = "Save failed. The outline wasn't made.";
    try {
      if (await save()) {
        const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/${planId}/blog/outline`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
        });
        const data = (await res.json().catch(() => ({}))) as { outline?: BlogOutline; ideasUnread?: boolean; error?: string };
        if (res.ok && data.outline) setBlogBrief({ ...blogBriefRef.current, outline: data.outline });
        said = res.ok && data.outline ? (data.ideasUnread ? OUTLINE_WITHOUT_IDEAS : OUTLINE_MADE) : outlineError(data.error, OUTLINE_NOT_MADE);
      }
    } catch {
      said = OUTLINE_NOT_MADE;
    }
    setBlogNote(said, "outline");
    setBlogBusy(null);
  }

  /** Keep a person's change to the outline. Saved on its own: the plan's save never carries it. */
  async function onSaveOutline(edit: OutlineEdit): Promise<string | null> {
    try {
      const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/${planId}/blog/outline`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(edit),
      });
      const data = (await res.json().catch(() => ({}))) as { outline?: BlogOutline; error?: string };
      if (!res.ok || !data.outline) return outlineError(data.error, OUTLINE_NOT_SAVED);
      setBlogBrief({ ...blogBriefRef.current, outline: data.outline });
      setBlogNote(OUTLINE_SAVED, "outline");
      return null;
    } catch {
      return OUTLINE_NOT_SAVED;
    }
  }

  async function onBlogFindSeen(): Promise<void> {
    if (blogBusy || busy) return;
    setBlogBusy("seen");
    if (await save()) setBlogNote((await findSeen()) ?? "Couldn't look for your notes just now. Try again.", "research");
    else setBlogNote("Save failed. Your notes weren't looked for.", "research");
    setBlogBusy(null);
  }

  async function onBlogCheckFacts(id: string): Promise<void> {
    const d = nodesRef.current.find((n) => n.id === id)?.data as ContentNodeData | undefined;
    if (!d || d.busy || blogBusy || busy) return;
    patchNode(id, { busy: true });
    setBlogBusy("check");
    if (await save()) await factCheckBlog(id);
    else {
      setBlogBusy(null);
      setBlogNote("Save failed — not checked.", "check");
    }
    patchNode(id, { busy: false });
  }

  // Approve PERSISTS. Approve is a commit in the operator's mental model, not just a local
  // status flip — so it saves the whole graph (which carries the edited body already in local
  // state + the new approved status) so those edits survive a reload. Without this the copy
  // edit + approval lived only in React state until the separate toolbar Save, so any reload
  // silently dropped them. Optimistically flip to approved (synchronous ref update → save()
  // sees it), persist, and roll the status back on failure so the UI never claims an unsaved
  // "Approved". busy blocks a double-submit during the round-trip.
  async function approveNode(id: string): Promise<void> {
    const d = nodesRef.current.find((n) => n.id === id)?.data as ContentNodeData | undefined;
    if (!d || d.busy || d.briefBusy || d.cn.status === "generating") return;
    const prevStatus = d.cn.status;
    updateCn(id, { status: "approved" });
    patchNode(id, { busy: true });
    const ok = await save();
    patchNode(id, { busy: false });
    if (ok) {
      setMsg(slidesChangedRef.current.includes(id) ? EDITOR_WORDS.slidesChanged : "Approved & saved.");
    } else {
      updateCn(id, { status: prevStatus });
      setMsg("Approve failed to save — check your connection and retry.");
    }
  }

  // Keep the node-card Generate button (which fires through the stable generateRef) on
  // the latest saveThenGenerate, so it persists before generating like the other paths.
  useEffect(() => {
    generateRef.current = saveThenGenerate;
  });

  function addNode(
    type: ContentNodeType,
    channel: string,
    opts?: { framework?: string | null; templateId?: string | null },
  ) {
    const id = `${type}_${crypto.randomUUID()}`;
    const framework = type === "spoke" ? opts?.framework ?? null : null;
    const cn: ContentNode = {
      id,
      type,
      channel,
      format: null,
      blockType: blockFor(type),
      role: framework ? `${frameworkLabel(framework)} → ${channel}` : roleFor(type, channel),
      position: { x: 24, y: 24 + nodes.length * 6 },
      templateId: opts?.templateId ?? null,
      framework,
      brief: null,
      body: "",
      placeholderValues: {},
      status: "empty",
      scheduledAt: null,
      warnings: [],
      subject: null,
      previewText: null,
      subjectVariants: [],
      waitConfig: null,
      conditionConfig: null,
    };
    applyNodes((nds) => [
      ...nds,
      { id, type: RF_TYPE[type], position: cn.position, data: { cn, onGenerate } as ContentNodeData },
    ]);
    setSelectedId(id);
  }

  function deleteNode(id: string) {
    applyNodes((nds) => nds.filter((n) => n.id !== id));
    applyEdges((eds) => eds.filter((e) => e.source !== id && e.target !== id));
    if (selectedId === id) setSelectedId(null);
  }

  const cnOf = (n: Node) => (n.data as ContentNodeData).cn;
  const hubNode = nodes.find((n) => cnOf(n).type === "hub");
  const hubCn = hubNode ? cnOf(hubNode) : null;
  const hubHasBody = Boolean(hubCn?.body);
  const hubApproved = hubCn?.status === "approved";
  // An issue of the brand's newsletter is only its hub: there is nothing after it to generate.
  const hasRest = nodes.some((n) => cnOf(n).type !== "hub");
  const isIssue = isIssuePlan(planId);
  // A LinkedIn post on its own is only its hub too, until someone adds to it.
  const isPost = isPostPlan(initial);
  const hubWord: HubWord = isIssue ? "issue" : isPost ? "post" : "hub";

  async function genHub() {
    if (!hubCn) return;
    setBusy(true);
    setMsg(null);
    // Persist first so the generate route reads the current (possibly edited) hub brief.
    const ok = await save();
    if (!ok) {
      setBusy(false);
      setMsg(`Saving failed, so the ${hubWord} wasn't generated.`);
      return;
    }
    if (citableBlog && hubCn.channel === "blog") await writeBlogHub(hubCn.id);
    else await generateOne(hubCn.id);
    setBusy(false);
    setMsg(hubSaid((nodesRef.current.find((n) => n.id === hubCn.id)?.data as ContentNodeData | undefined)?.cn, hasRest, hubWord));
  }

  async function genRest() {
    // Defence in depth: the hub must be approved before spokes/promos generate (the
    // button is also disabled, but guard the function so a direct call can't bypass it).
    if (!hubApproved) return;
    setBusy(true);
    setMsg(null);
    // Persist ONCE up front so each generate reads the current briefs. Saving inside the
    // loop would clobber freshly-generated bodies with the stale render-snapshot nodes.
    const ok = await save();
    if (!ok) {
      setBusy(false);
      setMsg("Save failed — nothing generated.");
      return;
    }
    // Promos + spokes that aren't approved yet, hub excluded; promos before spokes.
    const targets = nodes
      .map(cnOf)
      .filter((cn) => cn.type !== "hub" && cn.status !== "approved")
      .sort((a, b) => (GEN_ORDER[a.type] ?? 9) - (GEN_ORDER[b.type] ?? 9));
    for (const cn of targets) await generateOne(cn.id);
    setBusy(false);
    setMsg(targets.length ? "Spokes & promos generated." : "Nothing left to generate.");
    router.refresh();
  }

  // Sequence mode: no hub / approval gate — fill every email node in order.
  async function genAllEmails() {
    setBusy(true);
    setMsg(null);
    const ok = await save();
    if (!ok) {
      setBusy(false);
      setMsg("Save failed — nothing generated.");
      return;
    }
    const targets = nodes.map(cnOf).filter((cn) => cn.type === "email" && cn.status !== "approved");
    for (const cn of targets) await generateOne(cn.id);
    setBusy(false);
    setMsg(targets.length ? "Emails generated." : "Nothing left to generate.");
    router.refresh();
  }

  // Defaults to the synchronous refs (not the render-lagged `nodes`/`edges` closures) so
  // any save — brief pipeline, toolbar Save, generate — persists the latest committed graph
  // and can't clobber a concurrently-written brief/body. `nodesOverride` still lets the
  // layout editor persist a just-computed list.
  const slidesChangedRef = useRef<string[]>([]);
  async function save(nodesOverride?: Node[], edgesOverride?: Edge[]): Promise<boolean> {
    // A refresh Apply in flight changes the copy on the server: wait for it, so this save sends the applied copy.
    while (applyingRef.current) await applyingRef.current.catch(() => undefined);
    await answers.flush().catch(() => undefined);
    const src = nodesOverride ?? nodesRef.current;
    const edgeSrc = edgesOverride ?? edgesRef.current;
    const graph = {
      nodes: src.map((n) => ({ ...cnOf(n), position: n.position })),
      edges: edgeSrc.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        // Preserve the branch label so the first save doesn't strip it from Firestore.
        label: typeof e.label === "string" ? e.label : null,
      })),
    };
    const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/${planId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: name.trim() || initial.name,
        graph,
        // The blog brief is saved with the plan (the ref, so it is never a render behind).
        ...(citableBlog ? { blog: blogBriefRef.current } : {}),
      }),
    });
    if (!res.ok) return false;
    // The server kept a refresh Apply's copy over the older one this page sent (keepAppliedCopy): take it.
    const data = (await res.json().catch(() => null)) as { plan?: ContentPlan; kept?: string[]; slidesChanged?: string[] } | null;
    // A post's slides changed after this page was opened, so its approval didn't count: show them.
    slidesChangedRef.current = data?.slidesChanged ?? [];
    for (const id of slidesChangedRef.current) {
      const node = data?.plan?.graph.nodes.find((n) => n.id === id);
      if (node) updateCn(id, { carousel: node.carousel, carouselSkills: node.carouselSkills, status: node.status });
    }
    for (const id of data?.kept ?? []) {
      const node = data?.plan?.graph.nodes.find((n) => n.id === id);
      if (node) patchNode(id, { cn: node });
    }
    if (data?.kept?.length) setBlogNote(KEPT_APPLIED_SAID, "check");
    return true;
  }

  async function onSave() {
    setBusy(true);
    setMsg(null);
    const ok = await save();
    setBusy(false);
    setMsg(ok ? (slidesChangedRef.current.length ? EDITOR_WORDS.slidesChanged : "Saved.") : "Save failed.");
  }

  /** To a post's carousel, once what's on the canvas is saved: it opens on a page of its own. */
  async function openCarousel(id: string) {
    setBusy(true);
    setMsg(null);
    if (await save()) return router.push(carouselHref(workspaceId, planId, id));
    setBusy(false);
    setMsg(EDITOR_WORDS.cardNotSaved);
  }

  const selectedRf = selectedId ? nodes.find((n) => n.id === selectedId) : undefined;
  const selectedCn = selectedRf ? (selectedRf.data as ContentNodeData).cn : null;
  const selectedBusy = Boolean(selectedRf && (selectedRf.data as ContentNodeData).busy);
  const blogControls: BlogHubControls | undefined =
    citableBlog && selectedCn?.type === "hub" && selectedCn.channel === "blog"
      ? {
          brief: blogBrief,
          onBriefChange: setBlogBrief,
          onResearch: () => void onBlogResearch(),
          onCheckFacts: () => void onBlogCheckFacts(selectedCn.id),
          busy: blogBusy,
          note: blogNote?.text ?? null,
          noteFor: blogNote?.about ?? "research",
          pageUrl,
          brandName: brandName ?? "",
          logoUrl: primaryLogoUrl ?? null,
          ...(isCiteSourcesUiEnabled() ? { onKeepSource: keepSource } : {}),
          ...(brandMap ? { map: brandMap } : {}),
          ...(pagesOn ? { onSetAddress: saveAddress, onLive: setLive, ...(liveWatchOn ? { liveWatch: true } : {}) } : {}),
          ...(articleLanguages.view && pageLanguages
            ? { languages: { handle: { ...articleLanguages, view: articleLanguages.view }, canAct: pageLanguages.canAct } }
            : {}),
          ...(datesTimeZone ? { datesTimeZone } : {}),
          ...(freshnessOn && pagesOn ? { onChecked: markChecked, ...(openHub ? { focusFreshness: true } : {}), ...(theirPointsOn ? { theirPointsReason: true } : {}), ...(newerSourceOn ? { newerSourceReason: true } : {}) } : {}),
          ...(refreshOn ? { versions: { list: listVersionsOf, restore: restoreVersionOf } } : {}),
          ...(aiDraftOn ? { aiDraft: { read: readAiOriginalOf } } : {}),
          ...(refreshOn && pagesOn ? { refresh: { read: readReviewOf, act: actOnReview } } : {}),
          ...(editorialOn ? { editorial: true } : {}),
          ...(seenOn ? { onFindSeen: () => void onBlogFindSeen() } : {}),
          ...(seenOn && seenQuestionsOn ? { answers: { save: answers.save, done: answers.done, state: answers.state } } : {}),
          ...(seenOn && seenQuestionsOn && seenRestOn ? { seenRest: true } : {}),
          ...(theirCoverageOn ? { theirCoverage: { checked: selectedCn.blog?.theirPoints ?? null, ...(barOn ? { bar: true } : {}) } } : {}),
          ...(pressOn ? { press: { checked: selectedCn.blog?.pressPoints ?? null } } : {}),
          ...(outlineOn && !fillsTemplate(selectedCn)
            ? {
                outline: {
                  proofAssets: initial.knowledge.proofAssets,
                  ...(ownFigures?.length ? { figures: ownFigures } : {}),
                  ...(skillsOn ? { skills: { not: selectedCn.skills?.not, changed: outlineSkillsChangedAt } } : {}),
                  ...(outlineHeld ? { held: true } : {}),
                  onMake: () => void onMakeOutline(),
                  onSave: onSaveOutline,
                  onWrite: () => void saveThenGenerate(selectedCn.id),
                },
              }
            : {}),
          ...(heroOn
            ? {
                hero: {
                  make: (id, opts) => saveThenHero(id, () => makeHero(id, opts), "Save failed. The hero image wasn't made."),
                  upload: (id, file) => saveThenHero(id, () => uploadHero(id, file), "Save failed. Your image wasn't used."),
                  setAlt: setHeroAlt,
                  busyId: heroBusy,
                  assetUrl: (ref: string) => `/api/admin/workspace/${workspaceId}/asset/${ref}`,
                },
              }
            : {}),
        }
      : undefined;
  // An article opened with a hero asked for but not made (Vizzy ran out of time, or a run
  // died): make it now, once per visit.
  const askedHero = heroOn && selectedCn?.type === "hub" && selectedCn.channel === "blog" && selectedCn.body.trim()
    ? selectedCn.blog?.hero
    : undefined;
  useEffect(() => {
    if (!selectedCn || !askedHero || askedHero.status !== "pending" || heroBusy) return;
    const stale = !askedHero.startedAt || Date.now() - Date.parse(askedHero.startedAt) > 150_000;
    if (!stale || heroAsked.current.has(selectedCn.id)) return;
    heroAsked.current.add(selectedCn.id);
    void makeHero(selectedCn.id);
    // makeHero is recreated each render; the guard set keeps this to one try per article.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCn?.id, askedHero?.status, askedHero?.startedAt, heroBusy]);
  // The article's card shows its languages (EN ✓ FR draft) once its versions are loaded.
  const chips = articleLanguages.view ? languageChips(articleLanguages.view) : null;
  const chipped = chips
    ? nodes.map((n) => {
        const c = cnOf(n);
        return c.type === "hub" && c.channel === "blog" ? { ...n, data: { ...n.data, languages: chips } } : n;
      })
    : nodes;
  const total = nodes.length;
  const generated = nodes.filter((n) => {
    const s = cnOf(n).status;
    return s === "generated" || s === "approved";
  }).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="min-w-[14rem] flex-1 rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium dark:border-neutral-700 dark:bg-neutral-900"
        />
        {isSequence ? (
          <button
            type="button"
            onClick={genAllEmails}
            disabled={busy}
            className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60 dark:bg-white dark:text-neutral-900"
          >
            {busy ? "Generating…" : "✨ Generate all emails"}
          </button>
        ) : !hubHasBody ? (
          <button
            type="button"
            onClick={genHub}
            disabled={busy}
            className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60 dark:bg-white dark:text-neutral-900"
          >
            {busy ? "Generating…" : isIssue ? `✨ ${ISSUES_WORDS.generate}` : isPost ? `✨ ${OWN_POST_WORDS.generate}` : "✨ Generate hub"}
          </button>
        ) : !hasRest ? null : (
          <button
            type="button"
            onClick={genRest}
            disabled={busy || !hubApproved}
            title={hubApproved ? "" : `Approve the ${isPost ? "post" : "hub"} first`}
            className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-white dark:text-neutral-900"
          >
            {busy ? "Generating…" : "✨ Generate spokes & promos"}
          </button>
        )}
        <button
          type="button"
          onClick={onSave}
          disabled={busy}
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-900"
        >
          Save
        </button>
        <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
          {generated}/{total} generated
        </span>
        {blogBusy && blogNote ? (
          <span className="text-xs text-neutral-500">{blogNote.text}</span>
        ) : !isSequence && hasRest && hubHasBody && !hubApproved ? (
          <span className="text-xs text-amber-600 dark:text-amber-400">
            Review &amp; approve the {isPost ? "post" : "hub"} to generate the rest.
          </span>
        ) : msg ? (
          <span className="text-xs text-neutral-500">{msg}</span>
        ) : null}
      </div>

      <div className="h-[640px] rounded-md border border-neutral-200 dark:border-neutral-800">
        <ReactFlow
          nodes={chipped}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          nodeTypes={nodeTypes}
          onNodeClick={(_, n) => setSelectedId(n.id)}
          onPaneClick={() => setSelectedId(null)}
          colorMode={colorMode}
          proOptions={{ hideAttribution: true }}
          fitView
        >
          <Background />
          <Controls />
          <Panel position="top-left">
            <AddNodePalette onAdd={addNode} templates={templates} />
          </Panel>
        </ReactFlow>
      </div>

      {selectedCn ? (
        <ContentNodeInspector
          node={selectedCn}
          workspaceId={workspaceId}
          planId={planId}
          templates={templates}
          busy={selectedBusy || selectedCn.status === "generating"}
          briefBusy={Boolean(selectedRf && (selectedRf.data as ContentNodeData).briefBusy)}
          onUpdate={(patch) => updateCn(selectedCn.id, patch)}
          onGenerate={() => saveThenGenerate(selectedCn.id)}
          onSuggestBrief={() => suggestBrief(selectedCn.id)}
          onApprove={() => approveNode(selectedCn.id)}
          skillsOn={skillsOn}
          readAiOriginal={aiDraftOn ? () => readAiOriginalOf(selectedCn.id) : undefined}
          onImageBusyChange={(b) => {
            // An in-flight image op persists the ref per-node server-side; block the whole-graph
            // Save (canvas busy) + this node's own generate/auto-brief (node busy) meanwhile, so a
            // stale full-graph write can't land after the per-node persist and clobber the ref.
            setBusy(b);
            patchNode(selectedCn.id, { busy: b });
          }}
          onDelete={() => deleteNode(selectedCn.id)}
          onClose={() => setSelectedId(null)}
          onOpenLayout={
            selectedCn.type === "email" ? () => setLayoutEditorFor(selectedCn.id) : undefined
          }
          onOpenEditMode={
            isEditModeEnabled() &&
            selectedCn.type === "hub" &&
            (selectedCn.channel === "blog" || selectedCn.channel === "newsletter")
              ? () => setEditModeFor(selectedCn.id)
              : undefined
          }
          blog={blogControls}
          onOpenCarousel={carouselsOn && selectedCn.channel === "linkedin" ? () => void openCarousel(selectedCn.id) : undefined}
          onOpenPreview={
            selectedCn.type === "trigger" ||
            selectedCn.type === "wait" ||
            selectedCn.type === "condition"
              ? undefined
              : () => setPreviewFor(selectedCn.id)
          }
        />
      ) : null}

      {(() => {
        if (!previewFor) return null;
        const previewNode = nodes.map(cnOf).find((cn) => cn.id === previewFor);
        if (!previewNode) return null;
        return (
          <ContentPreviewModal
            node={previewNode}
            {...(datesTimeZone ? { datesTimeZone } : {})}
            brandName={brandName}
            emailStyle={emailStyle}
            workspaceId={workspaceId}
            fullEbook={previewNode.channel === "ebook" ? initial.ebookDraft ?? null : null}
            onClose={() => setPreviewFor(null)}
          />
        );
      })()}

      {(() => {
        if (!editModeFor) return null;
        const editNode = nodes.map(cnOf).find((cn) => cn.id === editModeFor);
        if (!editNode) return null;
        const isBlog = editNode.channel === "blog";
        const heroRef = isBlog && heroOn ? editNode.blog?.hero?.heroRef ?? null : null;
        return (
          <EditModeView
            format={isBlog ? "blog" : "newsletter"}
            kicker={isBlog ? "Blog hub" : "Newsletter"}
            title={splitBlogTitle(editNode).title}
            value={editNode.body}
            primaryLabel="Save"
            draftKey={`${planId}:${editNode.id}`}
            maxChars={CONTENT_PLAN_LIMITS.MAX_BODY_CHARS}
            workspaceId={workspaceId}
            heroUrl={heroRef ? `/api/admin/workspace/${workspaceId}/asset/${heroRef}` : null}
            checks={
              citableBlog && isBlog
                ? (markdown) => (
                    <CitableChecklist markdown={markdown} brief={blogBrief} meta={editNode.blog} pageUrl={pageUrl} map={brandMap ?? null} press={pressOn} />
                  )
                : undefined
            }
            onSave={async (body) => {
              // As the Layout editor does: persist the next node list first, and only then take
              // it into the canvas, so a failed save leaves Edit mode open with the changes.
              // A changed body un-approves the hub, as typing in Final copy does.
              const nextNodes = nodesRef.current.map((n) => {
                if (n.id !== editModeFor) return n;
                const cur = (n.data as ContentNodeData).cn;
                const status = cur.status === "approved" ? "generated" : cur.status;
                return { ...n, data: { ...n.data, cn: { ...cur, body, status } } };
              });
              const ok = await save(nextNodes);
              if (ok) {
                applyNodes(() => nextNodes);
                setMsg("Saved.");
              }
              return ok;
            }}
            onClose={() => setEditModeFor(null)}
          />
        );
      })()}

      {(() => {
        if (!layoutEditorFor) return null;
        const editNode = nodes.map(cnOf).find((cn) => cn.id === layoutEditorFor);
        if (!editNode) return null;
        return (
          <EmailLayoutEditor
            node={editNode}
            workspaceId={workspaceId}
            planId={planId}
            primaryLogoUrl={primaryLogoUrl}
            emailStyle={emailStyle}
            footerBrand={footerBrand}
            onSave={async (layout: EmailLayout, body: string) => {
              // Layout is the source of truth; body is its rendered HTML. Build the next
              // node list explicitly (setState is async → stale closure) and PERSIST it
              // first; only commit to canvas state + close on success so the UI never
              // shows an un-saved layout and the operator's edits survive a failed save.
              const nextNodes = nodes.map((n) => {
                if (n.id !== layoutEditorFor) return n;
                const cur = (n.data as ContentNodeData).cn;
                const status = cur.status === "approved" ? "generated" : cur.status;
                return { ...n, data: { ...n.data, cn: { ...cur, layout, body, status } } };
              });
              const ok = await save(nextNodes);
              if (ok) {
                applyNodes(() => nextNodes);
                setLayoutEditorFor(null);
                setMsg("Layout saved.");
              } else {
                setMsg("Save failed — retry.");
              }
            }}
            onClose={() => setLayoutEditorFor(null)}
          />
        );
      })()}
    </div>
  );
}
