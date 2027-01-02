"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LanguagesBox, defaultArticleLanguages, useBrandLanguages } from "./LanguagesBox";
import { programmeWord } from "@/lib/nav/terms";
import { CHANNELS, channelLabel } from "@/lib/content/channels";
import { contentMatrixLabel } from "@/lib/content/contentMatrix";
import { SEQUENCE_BLUEPRINTS } from "@/lib/content/create/sequenceBlueprints";
import { isEbookUiEnabled } from "@/lib/content/create/ebook";
import { isBlogCitableUiEnabled } from "@/lib/content/blog/flags";
import { IngestBar } from "@/components/admin/workspace/IngestBar";
import type { IngestionTicket } from "@/lib/types/ingestionTicket";
import type { ContentObjective, ContentPlan, SequenceType } from "@/lib/types/contentPlan";
import type { WriteNext } from "@/lib/content/blog/articleMap";
import { MapSubjectSearch, type SubjectPick } from "@/components/admin/brand-kit/MapSubjectSearch";
import { GetFromGoogle } from "@/components/admin/signals/GetFromGoogle";
import { NewsletterWhatsNewPick } from "@/components/admin/whatsNew/NewsletterWhatsNew";
import { WHATS_NEW_WORDS } from "@/lib/whatsNew/words";
import { createHubs, type CreateNewsletterView, type HubChoice } from "@/lib/newsletter/createHub";
import { OWN_POST } from "@/lib/content/create/ownPost";
import { OWN_POST_WORDS } from "@/lib/carousel/words";
import { isReleasePlan, PRESS_RELEASE, PRESS_RELEASE_CHANNEL } from "@/lib/pressReleases/kind";
import { RELEASE_KIND_WORDS } from "@/lib/pressReleases/words";
import { CREATE_WORDS } from "@/lib/newsletter/words";
import { NewsletterNote } from "@/components/admin/newsletter/NewsletterNote";

/**
 * Create intake wizard — 4 short steps (Strategy / Scope / Knowledge / Topology) +
 * a top-level Name. Submit creates the ContentPlan then runs the Architect; the
 * parent navigates to the canvas. The Knowledge step reuses IngestBar so an operator
 * can add a grounding source mid-flow (it becomes selectable once vectorized).
 */
const OBJECTIVES: { id: ContentObjective; label: string; hint: string }[] = [
  { id: "newsletter_signups", label: "Newsletter signups", hint: "Grow the list" },
  { id: "product_launch", label: "Product launch", hint: "Drive a launch moment" },
  { id: "brand_visibility", label: "Brand visibility", hint: "Top-of-funnel reach" },
  { id: "email_sequence", label: "Email Sequence", hint: "Automated drip / nurture" },
];

// Spokes are social channels (the hub is newsletter/blog; "standalone" isn't a destination).
const SPOKE_OPTIONS = CHANNELS.filter((c) => !["newsletter", "blog", "standalone"].includes(c.id));

const STEPS = ["Strategy", "Scope", "Knowledge", "Topology"] as const;

/** A brand map subject a new article can be for, with its questions. */
export interface MapSubjectChoice {
  id: string;
  name: string;
  questions: Array<{ id: string; text: string }>;
}

/** "None of these" in the subject list (a map id never looks like this). */
const NO_SUBJECT = "none";
/** "Not one situation" in the buying situations list. */
const NO_SITUATION = "none";

/** Write it from Next up's sort: the competitors' questions in What buyers ask (their figures and words), and the run. */
export interface PrefillTheirs {
  theirFigures: string[];
  suggested: string[];
  runId: string;
}

/**
 * Plan an article from a suggestion your numbers made (CONNECTOR_SIGNALS_ENABLED): a page losing
 * Google clicks (its path, and its address as the hub), or a search more people make.
 */
export interface NumbersPrefill {
  kind: "page" | "search";
  text: string;
  hub: string | null;
}

/** The line above the wizard for it. */
export function numbersBanner(p: NumbersPrefill): string {
  return p.kind === "page" ? `Writing next from your numbers: fewer Google clicks to ${p.text}.` : `Writing next from your numbers: more people search “${p.text}”.`;
}

/** A buying situation a new article can be for. */
type SituationChoice = { id: string; text: string; who: string; focus: boolean };

export function CreateWizard({
  workspaceId,
  topics,
  initialSources,
  subjects = [],
  subjectSearch = false,
  prefill = null,
  situations: situationsOn = false,
  prefillSituation = null,
  prefillAsks = null,
  prefillTheirs = null,
  theirFigures: marking = false,
  prefillNumbers = null,
  suggestAngle = false,
  pageLanguages = false,
  newsletter = null,
  figuresHref = null,
  ownPosts = false,
  releases = false,
  onCreated,
  onCancel,
}: {
  workspaceId: string;
  topics: string[];
  initialSources: IngestionTicket[];
  /** The brand map's subjects (empty without a map in force). */
  subjects?: MapSubjectChoice[];
  /** The map at any size: a subject is chosen by searching for it, not from a list. */
  subjectSearch?: boolean;
  /** "Write this next": a blog article that answers this map question. */
  prefill?: WriteNext | null;
  /** What buyers ask, from Next up's sort. */
  prefillAsks?: string | null;
  /** The competitors' questions among them: their figures, their words, and the run they came from. */
  prefillTheirs?: PrefillTheirs | null;
  /** CONTENT_THEIR_FIGURES_ENABLED: the competitors' numbers and the words a model wrote go with the new article. */
  theirFigures?: boolean;
  /** Plan an article from a suggestion your numbers made. */
  prefillNumbers?: NumbersPrefill | null;
  /** Buying situations are on: a blog article can be for one. */
  situations?: boolean;
  /** "Write this next" from a buying situation: the article is for it. */
  prefillSituation?: { id: string; text: string } | null;
  /** "Suggest an angle" is on: the Spark can be suggested from the brand map and knowledge. */
  suggestAngle?: boolean;
  /** An article's other languages are chosen here (PAGE_LANGUAGES_ENABLED). */
  pageLanguages?: boolean;
  /** Where the brand's one newsletter is (NEWSLETTER_ONE_PER_BRAND_ENABLED); null with the switch off. */
  newsletter?: CreateNewsletterView | null;
  /** Where the brand's product figures are approved (BRAND_FIGURES_ENABLED); null with none to point to. */
  figuresHref?: string | null;
  /** The brand may make a LinkedIn post that stands on its own (CAROUSELS_ENABLED). */
  ownPosts?: boolean;
  /** The brand may write press releases (PRESS_RELEASES_ENABLED). */
  releases?: boolean;
  onCreated: (plan: ContentPlan) => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState(0);
  // A blog article's other languages (PAGE_LANGUAGES_ENABLED): ticked from readers and folders once loaded.
  const brandLanguages = useBrandLanguages(pageLanguages);
  const [articleLanguages, setArticleLanguages] = useState<string[] | null>(null);
  const shownLanguages = brandLanguages ? (articleLanguages ?? defaultArticleLanguages(brandLanguages)) : null;
  const [name, setName] = useState(prefill ? prefill.question.slice(0, 200) : (prefillNumbers?.text.slice(0, 200) ?? ""));
  const [objective, setObjective] = useState<ContentObjective>(prefill || prefillNumbers ? "brand_visibility" : "newsletter_signups");
  const [sequenceType, setSequenceType] = useState<SequenceType>("welcome");
  const [hubUrl, setHubUrl] = useState(prefillNumbers?.hub ?? "");
  const [subscriberCount, setSubscriberCount] = useState("");
  const [selectedTopics, setSelectedTopics] = useState<string[]>([]);
  const [spark, setSpark] = useState("");
  // The Spark holds a suggestion nobody has edited yet (from the map, or the brand's own material).
  const [sparkSuggested, setSparkSuggested] = useState<"map" | "brand" | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestErr, setSuggestErr] = useState<string | null>(null);
  // A person has typed in the Spark: a suggestion arriving late never goes over it.
  const sparkTyped = useRef(false);
  // The record of the angle last suggested, sent back with Suggest another and with Create, so what
  // happened to it is kept (AI_DRAFTS_KEPT_ENABLED). The server checks it; nothing on screen uses it.
  const angleDraftId = useRef<string | null>(null);
  // What it was suggested for. Asked for something else, the next one doesn't turn it down.
  const angleAbout = useRef("");
  const autoSuggested = useRef(false);
  const [groundingScope, setGroundingScope] = useState<"global" | "scoped">("global");
  const [proof, setProof] = useState("");
  // With one newsletter per brand, other programmes write a blog (or eBook) and point to the newsletter.
  const hubPlan = createHubs(newsletter, Boolean(prefill || prefillNumbers), ownPosts, releases);
  const offersNewsletter = hubPlan.hubs.includes("newsletter");
  const offersPost = hubPlan.hubs.includes("linkedin");
  const offersRelease = hubPlan.hubs.includes(PRESS_RELEASE_CHANNEL);
  const [hubChannel, setHubChannel] = useState<HubChoice>(hubPlan.defaultHub);
  // A post or a press release on its own: one piece, with no spokes.
  const alone = hubChannel === "linkedin" ? OWN_POST_WORDS : hubChannel === PRESS_RELEASE_CHANNEL ? RELEASE_KIND_WORDS : null;
  const [spokeChannels, setSpokeChannels] = useState<string[]>(["linkedin", "x"]);
  // The product a newsletter takes What's new from (NEWSLETTER_WHATS_NEW_ENABLED): undefined until
  // chosen, so the only product can be picked for you. The picker shows nothing while it's off.
  const [whatsNewFrom, setWhatsNewFrom] = useState<string | null | undefined>(undefined);
  const [isEbook, setIsEbook] = useState(false);
  const [industryLens, setIndustryLens] = useState("");
  const [blogQuestion, setBlogQuestion] = useState(prefill?.question ?? (prefillNumbers?.kind === "search" ? prefillNumbers.text : ""));
  const [blogBuyerQuestions, setBlogBuyerQuestions] = useState(prefillAsks ?? "");
  // The figures in competitors' words this article was started from (their questions, the angles
  // behind a suggested Spark): they go on the brief, so none counts as checked in the article
  // unless the brand's own material or a person states it (CONTENT_THEIR_FIGURES_ENABLED).
  const [theirFigures, setTheirFigures] = useState<string[]>(prefillTheirs?.theirFigures ?? []);
  // The brand map subject: "" = research picks one, NO_SUBJECT = none of them. And the map
  // question the article answers ("Write this next"), kept while it is on that subject.
  const [subject, setSubject] = useState(prefill?.subjectId ?? "");
  // The chosen subject's name, when it was found by searching (the map at any size).
  const [subjectName, setSubjectName] = useState(prefill?.subjectName ?? "");
  const [questionId, setQuestionId] = useState<string | null>(prefill?.questionId ?? null);
  const linkedQuestion = questionId
    ? (subjects.flatMap((s) => s.questions).find((q) => q.id === questionId) ??
      (prefill?.questionId === questionId ? { id: prefill.questionId, text: prefill.question } : undefined))
    : undefined;
  const pick: SubjectPick = subject === NO_SUBJECT ? null : subject ? { id: subject, name: subjectName || subject } : undefined;
  // The buying situation: "" = research picks one, NO_SITUATION = none, else its id.
  const [situation, setSituation] = useState(prefillSituation?.id ?? "");
  const [situationChoices, setSituationChoices] = useState<SituationChoice[] | null>(null);
  const [sources, setSources] = useState<IngestionTicket[]>(initialSources);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const doneSources = sources.filter((s) => s.status === "done");
  const isSequence = objective === "email_sequence";
  // eBook is a hub-and-spoke variant (not a sequence) and flag-gated. When the objective
  // flips to a sequence the eBook toggle is hidden, so gate the whole eBook path on this.
  const ebookUi = isEbookUiEnabled();
  const useEbook = ebookUi && isEbook && !isSequence;
  // A blog hub written to the CITABLE structure (flag-gated) starts from a brief. The hub
  // channel choice outlives a switch to a sequence or an eBook, so gate on those too.
  const citableBlog = isBlogCitableUiEnabled() && !isSequence && !useEbook && hubChannel === "blog";
  const askSituation = citableBlog && situationsOn;

  // The brand's buying situations, read once the article's blog step is shown (focus first).
  useEffect(() => {
    if (!askSituation || situationChoices) return;
    let gone = false;
    void fetch("/api/admin/brand-kit/map/situations")
      .then((r) => (r.ok ? r.json() : { situations: [] }))
      .then((d: { situations?: Array<SituationChoice & { status?: string }> }) => {
        if (gone) return;
        setSituationChoices((d.situations ?? []).filter((x) => x.status === "decided").map((x) => ({ id: x.id, text: x.text, who: x.who, focus: x.focus })));
      })
      .catch(() => !gone && setSituationChoices([]));
    return () => {
      gone = true;
    };
  }, [askSituation, situationChoices]);

  /**
   * "Suggest an angle": the Spark from what the brand has said (the map question and its
   * situation when there is one, the name and question otherwise). From "Write this next"
   * it runs by itself as the wizard opens, and then only fills a Spark nobody has typed in.
   */
  async function suggestSpark(auto = false) {
    const about = linkedQuestion?.id ?? (blogQuestion.trim() || name.trim());
    setSuggesting(true);
    setSuggestErr(null);
    const res = await fetch(`/api/admin/workspace/${workspaceId}/content-plans/suggest-angle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: name.trim(),
        question: blogQuestion.trim(),
        questionId: linkedQuestion?.id ?? null,
        situationId: situation && situation !== NO_SITUATION ? situation : null,
        // "Suggest another": the one showing, so the next says something different.
        previous: sparkSuggested ? spark : "",
        draftId: angleAbout.current === about ? angleDraftId.current : null,
      }),
    }).catch(() => null);
    const body = (await res?.json().catch(() => ({}))) as { spark?: string; basis?: string; theirFigures?: string[]; draftId?: string } | undefined;
    setSuggesting(false);
    // The one turned down was kept as a no by this request, so it isn't sent again.
    if (res?.ok) angleDraftId.current = null;
    if (!res?.ok || !body?.spark) {
      if (!auto) setSuggestErr("Couldn't suggest one just now. Try again in a moment.");
      return;
    }
    if (auto && sparkTyped.current) return;
    sparkTyped.current = false;
    angleDraftId.current = typeof body.draftId === "string" ? body.draftId : null;
    angleAbout.current = about;
    setSpark(body.spark);
    setSparkSuggested(body.basis === "map" ? "map" : "brand");
    const shown = Array.isArray(body.theirFigures) ? body.theirFigures : [];
    if (shown.length) setTheirFigures((had) => [...new Set([...had, ...shown])]);
  }

  // From "Write this next": the angle is suggested as the wizard opens, ready by the Scope step.
  useEffect(() => {
    if (!suggestAngle || !prefill || autoSuggested.current) return;
    autoSuggested.current = true;
    void suggestSpark(true);
    // Once, as the wizard opens: later changes to the form don't ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestAngle, prefill]);

  async function refreshSources() {
    try {
      const res = await fetch(
        `/api/admin/knowledge/sources?ownerKind=workspace&ownerId=${encodeURIComponent(workspaceId)}`,
      );
      const data = (await res.json().catch(() => ({}))) as { tickets?: IngestionTicket[] };
      if (data.tickets) setSources(data.tickets);
    } catch {
      /* non-fatal */
    }
  }

  function toggle(list: string[], value: string): string[] {
    return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
  }

  function next() {
    setErr(null);
    if (step === 0 && !name.trim()) {
      setErr("Give this workflow a name.");
      return;
    }
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  }

  async function submit() {
    if (!name.trim()) {
      setStep(0);
      setErr("Give this workflow a name.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const subCount = subscriberCount.trim() ? Math.max(0, parseInt(subscriberCount, 10) || 0) : null;
      const createRes = await fetch(
        `/api/admin/workspace/${workspaceId}/content-plans`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: name.trim(),
            ...(angleDraftId.current ? { angleDraftId: angleDraftId.current } : {}),
            strategy: {
              objective,
              // Sequences don't use a hub link / subscriber count.
              hubUrl: isSequence ? null : hubUrl.trim() || null,
              subscriberCount: isSequence ? null : subCount,
              sequenceType: isSequence ? sequenceType : null,
            },
            scope: {
              topics: selectedTopics,
              spark: spark.trim(),
              industryLens: useEbook ? industryLens.trim() : "",
            },
            knowledge: {
              groundingScope: selectedTopics.length ? groundingScope : "global",
              proofAssets: proof.trim() ? [proof.trim()] : [],
            },
            // Topology is meaningless for a sequence; send defaults so intake validates.
            // eBook is a hub-and-spoke variant with a fixed "ebook" hub channel.
            topology: isSequence
              ? { hubChannel: "newsletter", spokeChannels: [] }
              : useEbook
                ? { hubChannel: "ebook", spokeChannels }
                : alone
                  ? { hubChannel, spokeChannels: [] }
                  : { hubChannel, spokeChannels, ...(hubChannel === "blog" && shownLanguages ? { languages: shownLanguages } : {}) },
            // A newsletter hub's What's new product; the server keeps it only with the switch on.
            ...(!isSequence && !useEbook && hubChannel === "newsletter" && hubPlan.whatsNewPick && whatsNewFrom ? { whatsNewFrom } : {}),
            // A press release whose news is a suggested angle, as it was: nobody has said that its numbers are right.
            ...(hubChannel === PRESS_RELEASE_CHANNEL && sparkSuggested && spark.trim() ? { newsSuggested: true } : {}),
            // Blog hub only — what the operator already knows; research fills in the rest.
            ...(citableBlog
              ? {
                  blog: {
                    primaryQuestion: blogQuestion.trim(),
                    buyerQuestions: blogBuyerQuestions.trim(),
                    ...(subject === NO_SUBJECT ? { subjectId: null } : subject ? { subjectId: subject } : {}),
                    ...(linkedQuestion ? { questionId: linkedQuestion.id } : {}),
                    ...(askSituation ? (situation === NO_SITUATION ? { situationId: null } : situation ? { situationId: situation } : {}) : {}),
                    ...(marking && theirFigures.length ? { theirFigures } : {}),
                    // Words a competitor or Suggest an angle wrote, as they were: an edited line or Spark is the person's.
                    ...(marking && (prefillTheirs?.suggested.length || (sparkSuggested && spark.trim()))
                      ? { suggested: [...(sparkSuggested && spark.trim() ? [spark.trim()] : []), ...(prefillTheirs?.suggested ?? [])] }
                      : {}),
                    ...(marking && prefillTheirs ? { runId: prefillTheirs.runId } : {}),
                  },
                }
              : {}),
          }),
        },
      );
      const created = (await createRes.json().catch(() => ({}))) as {
        plan?: ContentPlan;
        error?: string;
      };
      if (!createRes.ok || !created.plan) {
        setErr(
          created.error === "invalid_input"
            ? "Check the form fields."
            : created.error === "product_not_found"
              ? WHATS_NEW_WORDS.productGone
              : created.error === "not_included" && alone
                ? alone.notIncluded
                : "Couldn't create the workflow.",
        );
        return;
      }
      // eBook plans are authored in the studio BEFORE the Architect runs — skip the
      // canvas-skeleton generate here; the parent routes to the eBook studio instead.
      // A press release has its one piece already, and the parent routes to its own page.
      if (useEbook || isReleasePlan(created.plan)) {
        onCreated(created.plan);
        return;
      }
      // Architect builds the canvas skeleton.
      const genRes = await fetch(
        `/api/admin/workspace/${workspaceId}/content-plans/${created.plan.id}/generate`,
        { method: "POST", headers: { "Content-Type": "application/json" } },
      );
      const built = (await genRes.json().catch(() => ({}))) as { plan?: ContentPlan };
      onCreated(built.plan ?? created.plan);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-md border border-neutral-300 dark:border-neutral-700">
      {/* Stepper */}
      <div className="flex flex-wrap items-center gap-2 border-b border-neutral-200 px-4 py-3 text-sm dark:border-neutral-800">
        {STEPS.map((label, i) => (
          <div key={label} className="flex items-center gap-2">
            <span
              className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${
                i === step
                  ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                  : i < step
                    ? "bg-green-600 text-white"
                    : "bg-neutral-200 text-neutral-500 dark:bg-neutral-800"
              }`}
            >
              {i < step ? "✓" : i + 1}
            </span>
            <span className={i === step ? "font-medium" : "text-neutral-500"}>{label}</span>
            {i < STEPS.length - 1 ? <span className="text-neutral-300">→</span> : null}
          </div>
        ))}
      </div>

      <div className="space-y-4 p-4">
        {prefill ? (
          <p className="rounded-md bg-neutral-50 p-3 text-xs text-neutral-600 dark:bg-neutral-900/40 dark:text-neutral-300">
            Writing next from your brand map: “{prefill.question}” ({prefill.subjectName}).
          </p>
        ) : prefillNumbers ? (
          <p className="rounded-md bg-neutral-50 p-3 text-xs text-neutral-600 dark:bg-neutral-900/40 dark:text-neutral-300">{numbersBanner(prefillNumbers)}</p>
        ) : null}
        {/* Step 0 — Strategy */}
        {step === 0 ? (
          <div className="space-y-4">
            <Field label="Workflow name">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Weekly Writing Launch"
                className={INPUT}
              />
            </Field>
            <Field label="Objective">
              <div className="grid gap-2 sm:grid-cols-2">
                {OBJECTIVES.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => setObjective(o.id)}
                    className={`rounded-md border p-3 text-left text-sm ${
                      objective === o.id
                        ? "border-neutral-900 bg-neutral-50 dark:border-white dark:bg-neutral-900"
                        : "border-neutral-300 dark:border-neutral-700"
                    }`}
                  >
                    <div className="font-medium">{o.label}</div>
                    <div className="text-xs text-neutral-500">{o.hint}</div>
                  </button>
                ))}
              </div>
            </Field>
            {isSequence ? (
              <Field
                label="Sequence type"
                hint="The Architect builds the canvas for this archetype (emails, delays & branches)."
              >
                <div className="grid gap-2 sm:grid-cols-2">
                  {SEQUENCE_BLUEPRINTS.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSequenceType(s.id)}
                      className={`rounded-md border p-3 text-left text-sm ${
                        sequenceType === s.id
                          ? "border-neutral-900 bg-neutral-50 dark:border-white dark:bg-neutral-900"
                          : "border-neutral-300 dark:border-neutral-700"
                      }`}
                    >
                      <div className="font-medium">{s.label}</div>
                      <div className="text-xs text-neutral-500">{s.hint}</div>
                    </button>
                  ))}
                </div>
              </Field>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Hub URL (optional)" hint="Substituted into promos as the live link.">
                  <input
                    value={hubUrl}
                    onChange={(e) => setHubUrl(e.target.value)}
                    placeholder="https://…"
                    className={INPUT}
                  />
                </Field>
                <Field label="Subscriber count (optional)" hint="Used in CTAs (“join 1,280 readers”).">
                  <input
                    type="number"
                    min={0}
                    value={subscriberCount}
                    onChange={(e) => setSubscriberCount(e.target.value)}
                    placeholder="1280"
                    className={INPUT}
                  />
                </Field>
              </div>
            )}
          </div>
        ) : null}

        {/* Step 1 — Scope */}
        {step === 1 ? (
          <div className="space-y-4">
            {ebookUi && !isSequence ? (
              <Field label="Hub content type" hint={offersNewsletter ? "A newsletter/blog hub, or a long-form eBook authored in a split-view studio." : CREATE_WORDS.blogOrEbook}>
                <div className="flex gap-2">
                  <Radio
                    checked={!isEbook}
                    onChange={() => setIsEbook(false)}
                    label={[offersNewsletter ? "Newsletter / Blog" : CREATE_WORDS.blogHub, ...(offersPost ? [OWN_POST] : []), ...(offersRelease ? [PRESS_RELEASE] : [])].join(" / ")}
                    hint={offersRelease ? RELEASE_KIND_WORDS.kindHint : offersPost ? OWN_POST_WORDS.kindHint : "Short-form hub + social spokes"}
                  />
                  <Radio checked={isEbook} onChange={() => setIsEbook(true)} label="eBook" hint="Long-form chapters + images" />
                </div>
              </Field>
            ) : null}
            <Field label="Authority topics" hint={`From your ${programmeWord().one} Settings — the angles to ground + organize around.`}>
              {topics.length === 0 ? (
                <p className="text-xs text-neutral-500">
                  No authority topics yet — add some in the {programmeWord().one} Settings tab. You can still
                  continue (grounding will be global).
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {topics.map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setSelectedTopics((cur) => toggle(cur, t))}
                      className={`rounded-full border px-3 py-1 text-xs ${
                        selectedTopics.includes(t)
                          ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
                          : "border-neutral-300 dark:border-neutral-700"
                      }`}
                    >
                      {contentMatrixLabel(t)}
                    </button>
                  ))}
                </div>
              )}
            </Field>
            <Field label="Spark — the angle / thesis" hint="The point of view this workflow should make.">
              <textarea
                value={spark}
                onChange={(e) => {
                  setSpark(e.target.value);
                  // Edited: it's the person's own now, and no suggestion goes over it.
                  sparkTyped.current = true;
                  setSparkSuggested(null);
                }}
                rows={4}
                placeholder="e.g. Founders who write weekly compound trust faster than those who run ads."
                className={INPUT}
              />
              {suggestAngle ? (
                <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                  {suggesting ? (
                    <span role="status">Suggesting an angle from {prefill ? "your brand map" : "what your brand has said"}…</span>
                  ) : sparkSuggested ? (
                    <>
                      <span>Suggested from {sparkSuggested === "map" ? "your brand map" : "your brand’s own material"}: edit it to say what you believe.</span>
                      <button type="button" onClick={() => void suggestSpark()} className={SUGGEST}>
                        Suggest another
                      </button>
                    </>
                  ) : !spark.trim() ? (
                    // Only into an empty Spark: never over what a person wrote.
                    <button type="button" disabled={!name.trim() && !blogQuestion.trim() && !linkedQuestion} onClick={() => void suggestSpark()} className={SUGGEST}>
                      Suggest an angle
                    </button>
                  ) : null}
                  {suggestErr ? <span className="text-red-600 dark:text-red-400">{suggestErr}</span> : null}
                </div>
              ) : null}
            </Field>
            {useEbook ? (
              <Field label="Industry lens" hint="The industry framing to write the eBook through — grounds the table of contents + every chapter.">
                <input
                  value={industryLens}
                  onChange={(e) => setIndustryLens(e.target.value)}
                  placeholder="e.g. B2B SaaS for early-stage founders"
                  className={INPUT}
                />
              </Field>
            ) : null}
          </div>
        ) : null}

        {/* Step 2 — Knowledge */}
        {step === 2 ? (
          <div className="space-y-4">
            <Field label="Grounding scope">
              <div className="flex flex-wrap gap-2">
                <Radio
                  checked={groundingScope === "global"}
                  onChange={() => setGroundingScope("global")}
                  label="Global"
                  hint={`All ${programmeWord().one} knowledge`}
                />
                <Radio
                  checked={groundingScope === "scoped"}
                  onChange={() => setGroundingScope("scoped")}
                  label="Scoped to topics"
                  hint={selectedTopics.length ? "Filter to the chosen topics" : "Pick topics first"}
                  disabled={selectedTopics.length === 0}
                />
              </div>
            </Field>
            <Field label="Grounding sources" hint="Only fully-vectorized (done) sources ground generation.">
              {doneSources.length === 0 ? (
                <p className="text-xs text-neutral-500">
                  No vectorized sources yet. Add one below — it becomes available here once it finishes
                  vectorizing.
                </p>
              ) : (
                <ul className="space-y-1 text-xs">
                  {doneSources.slice(0, 8).map((s) => (
                    <li key={s.id} className="flex items-center gap-2 text-neutral-600 dark:text-neutral-400">
                      <span className="text-green-600">●</span>
                      {/* A file from Google Drive goes by its name, not its address. */}
                      <span className="truncate">{s.driveFile?.name ?? s.sourceUri}</span>
                      {s.topic ? <span className="text-neutral-400">· {contentMatrixLabel(s.topic)}</span> : null}
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-3">
                <IngestBar workspaceId={workspaceId} onIngested={refreshSources} />
              </div>
            </Field>
            <Field label="Proof / case-study (optional)" hint="Concrete evidence to weave in (treated as facts).">
              <textarea
                value={proof}
                onChange={(e) => setProof(e.target.value)}
                rows={3}
                placeholder="e.g. Customer X grew from 0→5k subs in 90 days using this approach."
                className={INPUT}
              />
            </Field>
            {figuresHref ? <FiguresHint href={figuresHref} /> : null}
          </div>
        ) : null}

        {/* Step 3 — Topology */}
        {step === 3 ? (
          isSequence ? (
            <div className="space-y-4">
              <p className="rounded-md bg-neutral-50 p-3 text-xs text-neutral-500 dark:bg-neutral-900/40">
                The Architect will build an email-sequence canvas for your{" "}
                <span className="font-medium">
                  {SEQUENCE_BLUEPRINTS.find((s) => s.id === sequenceType)?.label}
                </span>{" "}
                — a trigger, the emails, the delays between them, and any branch splits —
                then write each email from your knowledge base. Click{" "}
                <span className="font-medium">Build workflow</span> to generate it.
              </p>
            </div>
          ) : useEbook ? (
            <div className="space-y-4">
              <Field label="Spoke channels" hint="After the eBook is authored, it lands on a canvas with a spoke per channel to atomize it from.">
                <div className="flex flex-wrap gap-2">
                  {SPOKE_OPTIONS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSpokeChannels((cur) => toggle(cur, c.id))}
                      className={`rounded-md border px-3 py-1.5 text-sm ${
                        spokeChannels.includes(c.id)
                          ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
                          : "border-neutral-300 dark:border-neutral-700"
                      }`}
                    >
                      {channelLabel(c.id)}
                    </button>
                  ))}
                </div>
              </Field>
              <p className="rounded-md bg-neutral-50 p-3 text-xs text-neutral-500 dark:bg-neutral-900/40">
                Next you&apos;ll open the <span className="font-medium">eBook studio</span> — generate a
                table of contents, confirm it, then write chapter by chapter with inline images.
                When you finish, the eBook becomes the hub on a canvas with the spokes above.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <Field label="Hub channel" hint={offersRelease ? RELEASE_KIND_WORDS.hubHint(offersPost) : offersPost ? OWN_POST_WORDS.hubHint : "The comprehensive centerpiece."}>
                <div className="flex flex-wrap gap-2">
                  {offersNewsletter ? <Radio checked={hubChannel === "newsletter"} onChange={() => setHubChannel("newsletter")} label="Newsletter" /> : null}
                  <Radio checked={hubChannel === "blog"} onChange={() => setHubChannel("blog")} label="Blog (SEO/GEO)" />
                  {offersPost ? <Radio checked={hubChannel === "linkedin"} onChange={() => setHubChannel("linkedin")} label={OWN_POST} /> : null}
                  {offersRelease ? <Radio checked={hubChannel === PRESS_RELEASE_CHANNEL} onChange={() => setHubChannel(PRESS_RELEASE_CHANNEL)} label={PRESS_RELEASE} /> : null}
                </div>
              </Field>
              {!offersNewsletter || hubChannel === "newsletter" ? <NewsletterNote note={hubPlan.note} /> : null}
              {hubChannel === "newsletter" && hubPlan.whatsNewPick ? <NewsletterWhatsNewPick value={whatsNewFrom} onChange={setWhatsNewFrom} /> : null}
              {citableBlog ? (
                <>
                  {askSituation ? (
                    <Field label="Who is it for? (optional)" hint="The buying situation its reader is in. The article opens by meeting them there. Leave it and research picks one.">
                      <select aria-label="Who is it for?" value={situation} onChange={(e) => setSituation(e.target.value)} className={INPUT}>
                        <option value="">Let research choose</option>
                        {prefillSituation && !situationChoices?.some((x) => x.id === prefillSituation.id) ? (
                          <option value={prefillSituation.id}>“{prefillSituation.text}”</option>
                        ) : null}
                        {(situationChoices ?? []).map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.focus ? "★ " : ""}“{x.text}”{x.who ? ` (${x.who})` : ""}
                          </option>
                        ))}
                        <option value={NO_SITUATION}>Not one situation</option>
                      </select>
                    </Field>
                  ) : null}
                  <Field
                    label="The question this article answers (optional)"
                    hint="Worded the way a buyer would ask it. Leave blank and research will find it."
                  >
                    <input
                      aria-label="The question this article answers"
                      value={blogQuestion}
                      onChange={(e) => setBlogQuestion(e.target.value)}
                      maxLength={300}
                      className={INPUT}
                    />
                    {linkedQuestion ? (
                      <div className="flex items-center gap-2 text-xs text-neutral-500">
                        <span className="min-w-0 flex-1">Answers “{linkedQuestion.text}” on your brand map.</span>
                        <button
                          type="button"
                          aria-label="Stop counting this article as answering it"
                          onClick={() => setQuestionId(null)}
                          className="rounded px-1.5 py-0.5 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                        >
                          ✕
                        </button>
                      </div>
                    ) : null}
                  </Field>
                  {subjectSearch ? (
                    <Field label="Subject (optional)" hint="Which subject on your brand map this article is for. Leave it and research picks one.">
                      <MapSubjectSearch
                        value={pick}
                        onPick={(next) => {
                          setSubject(next === null ? NO_SUBJECT : (next?.id ?? ""));
                          setSubjectName(next?.name ?? "");
                          // The map question belongs to one subject: moving off it unlinks it.
                          if (questionId && (!next || next.id !== prefill?.subjectId)) setQuestionId(null);
                        }}
                        inputClassName={INPUT}
                      />
                    </Field>
                  ) : subjects.length ? (
                    <Field label="Subject (optional)" hint="Which subject on your brand map this article is for. Leave it and research picks one.">
                      <select
                        aria-label="Subject"
                        value={subject}
                        onChange={(e) => {
                          const next = e.target.value;
                          setSubject(next);
                          // The map question belongs to one subject: moving off it unlinks it.
                          if (questionId && !subjects.find((s) => s.id === next)?.questions.some((q) => q.id === questionId)) setQuestionId(null);
                        }}
                        className={INPUT}
                      >
                        <option value="">Let research choose</option>
                        {subjects.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                        <option value={NO_SUBJECT}>None of these</option>
                      </select>
                    </Field>
                  ) : null}
                  <Field
                    label="What buyers ask (optional)"
                    hint="Paste what you hear on sales calls or see in search data."
                  >
                    <textarea
                      aria-label="What buyers ask"
                      value={blogBuyerQuestions}
                      onChange={(e) => setBlogBuyerQuestions(e.target.value)}
                      rows={3}
                      maxLength={6000}
                      className={INPUT}
                    />
                    <GetFromGoogle
                      query={linkedQuestion?.text || blogQuestion}
                      questionId={linkedQuestion?.id ?? null}
                      subjectId={subject && subject !== NO_SUBJECT ? subject : null}
                      current={blogBuyerQuestions}
                      onAdd={setBlogBuyerQuestions}
                    />
                  </Field>
                </>
              ) : null}
              {/* A piece on its own has no spokes: nothing else is made with it. */}
              {alone ? null : (
                <Field label="Spoke channels" hint="Atomize the hub into these native formats.">
                  <div className="flex flex-wrap gap-2">
                    {SPOKE_OPTIONS.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSpokeChannels((cur) => toggle(cur, c.id))}
                        className={`rounded-md border px-3 py-1.5 text-sm ${
                          spokeChannels.includes(c.id)
                            ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
                            : "border-neutral-300 dark:border-neutral-700"
                        }`}
                      >
                        {channelLabel(c.id)}
                      </button>
                    ))}
                  </div>
                </Field>
              )}
              {hubChannel === "blog" && brandLanguages && shownLanguages ? (
                <LanguagesBox view={brandLanguages} chosen={shownLanguages} onChange={setArticleLanguages} />
              ) : null}
              <p className="rounded-md bg-neutral-50 p-3 text-xs text-neutral-500 dark:bg-neutral-900/40">
                {alone ? (
                  alone.note
                ) : (
                  <>
                    The Architect will build a canvas: a pre-hub teaser, the {hubChannel} hub,
                    a post-hub promo, and one spoke per channel above — then fill each node from your
                    knowledge base.
                  </>
                )}
              </p>
            </div>
          )
        ) : null}

        {err ? <p className="text-xs text-red-600 dark:text-red-400">{err}</p> : null}

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-neutral-200 pt-4 dark:border-neutral-800">
          <button
            type="button"
            onClick={step === 0 ? onCancel : () => setStep((s) => s - 1)}
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
          >
            {step === 0 ? "Cancel" : "Back"}
          </button>
          {step < STEPS.length - 1 ? (
            <button
              type="button"
              onClick={next}
              className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900"
            >
              Next
            </button>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={busy}
              className="rounded-md bg-neutral-900 px-4 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60 dark:bg-white dark:text-neutral-900"
            >
              {busy
                ? useEbook
                  ? "Opening…"
                  : "Building…"
                : useEbook
                  ? "Open eBook studio →"
                  : "Build workflow"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const SUGGEST =
  "rounded border border-neutral-300 px-2 py-0.5 text-[11px] text-neutral-700 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800";

const INPUT =
  "w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div>
        <div className="text-sm font-medium">{label}</div>
        {hint ? <div className="text-xs text-neutral-500">{hint}</div> : null}
      </div>
      {children}
    </div>
  );
}

function Radio({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onChange}
      disabled={disabled}
      className={`rounded-md border px-3 py-2 text-left text-sm disabled:opacity-40 ${
        checked
          ? "border-neutral-900 bg-neutral-50 dark:border-white dark:bg-neutral-900"
          : "border-neutral-300 dark:border-neutral-700"
      }`}
    >
      <div className="font-medium">{label}</div>
      {hint ? <div className="text-xs text-neutral-500">{hint}</div> : null}
    </button>
  );
}

/** Under the Proof box: a product's own numbers are counted and approved on its page, so nobody types one here. */
export function FiguresHint({ href }: { href: string }) {
  return (
    <p className="text-xs text-neutral-500">
      Numbers from your own product don&apos;t go here. Approve them on{" "}
      <Link href={href} className="underline">
        What we can say
      </Link>
      , and a blog article can use them with the right number and month.
    </p>
  );
}
