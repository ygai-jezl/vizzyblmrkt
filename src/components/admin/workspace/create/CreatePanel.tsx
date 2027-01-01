"use client";

import { useState } from "react";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { CreateWizard, type NumbersPrefill, type MapSubjectChoice, type PrefillTheirs } from "./CreateWizard";
import { isEbookUiEnabled } from "@/lib/content/create/ebook";
import type { WriteNext } from "@/lib/content/blog/articleMap";
import type { IngestionTicket } from "@/lib/types/ingestionTicket";
import type { ContentPlan } from "@/lib/types/contentPlan";
import { weeklyHref, type CreateNewsletterView } from "@/lib/newsletter/createHub";
import { issueWritten } from "@/lib/newsletter/issuesTab";
import { ISSUES_WORDS } from "@/lib/newsletter/words";
import { NewsletterNote } from "@/components/admin/newsletter/NewsletterNote";
import { isBlogFreshnessUiEnabled } from "@/lib/brandMap/flags";
import { OWN_POST, isPostPlan } from "@/lib/content/create/ownPost";
import { OWN_POST_WORDS } from "@/lib/carousel/words";
import { PRESS_RELEASE, isReleasePlan } from "@/lib/pressReleases/kind";
import { RELEASE_KIND_WORDS } from "@/lib/pressReleases/words";
import { FRESHNESS_STATE } from "./blog/FreshnessCard";

/**
 * Create pillar landing — lists the workspace's saved content workflows and hosts
 * the intake wizard for new ones. Each plan links to its canvas. After the wizard
 * builds a plan (Architect), we route straight to the canvas to watch it fill.
 *
 * In the brand's one newsletter this is the Issues tab: it says so, and points to This week, where
 * an issue is started. The wizard there is for any other draft, so it waits to be asked for.
 */
const STATUS_STYLE: Record<string, string> = {
  draft: "bg-neutral-200 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300",
  generating: "bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300",
  ready: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300",
  scheduled: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-300",
  archived: "bg-neutral-100 text-neutral-500 dark:bg-neutral-900 dark:text-neutral-500",
};

export function CreatePanel({
  workspaceId,
  initialPlans,
  topics,
  initialSources,
  subjects = [],
  subjectSearch = false,
  prefill = null,
  situations = false,
  pageLanguages = false,
  prefillSituation = null,
  prefillAsks = null,
  prefillTheirs = null,
  theirFigures = false,
  prefillNumbers = null,
  suggestAngle = false,
  newsletter = null,
  figuresHref = null,
  ownPosts = false,
  releases = false,
}: {
  workspaceId: string;
  initialPlans: ContentPlan[];
  topics: string[];
  initialSources: IngestionTicket[];
  /** The brand map's subjects (empty without a map in force). */
  subjects?: MapSubjectChoice[];
  /** The map at any size: a subject is chosen by searching for it. */
  subjectSearch?: boolean;
  /** Buying situations are on: a new article can be for one. */
  situations?: boolean;
  /** An article's other languages are chosen in Create (PAGE_LANGUAGES_ENABLED). */
  pageLanguages?: boolean;
  /** "Write this next" from a buying situation: the article is for it. */
  prefillSituation?: { id: string; text: string } | null;
  /** "Write this next": start the wizard from a map question. */
  prefill?: WriteNext | null;
  /** What buyers ask, from Next up's sort. */
  prefillAsks?: string | null;
  /** The competitors' questions among them: their figures, their words, and the run they came from. */
  prefillTheirs?: PrefillTheirs | null;
  /** CONTENT_THEIR_FIGURES_ENABLED: the wizard notes the competitors' numbers and the words a model wrote. */
  theirFigures?: boolean;
  /** Plan an article from a suggestion your numbers made: a page losing clicks, or a search. */
  prefillNumbers?: NumbersPrefill | null;
  /** "Suggest an angle" is on: the Spark can be suggested (and is, from "Write this next"). */
  suggestAngle?: boolean;
  /** Where the brand's one newsletter is (NEWSLETTER_ONE_PER_BRAND_ENABLED); null with the switch off. */
  newsletter?: CreateNewsletterView | null;
  /** Where the brand's product figures are approved (BRAND_FIGURES_ENABLED); null with none to point to. */
  figuresHref?: string | null;
  /** The brand may make a LinkedIn post that stands on its own (CAROUSELS_ENABLED). */
  ownPosts?: boolean;
  /** The brand may write press releases (PRESS_RELEASES_ENABLED). */
  releases?: boolean;
}) {
  const router = useRouter();
  const [plans] = useState<ContentPlan[]>(initialPlans);
  // Article freshness (BLOG_FRESHNESS_ENABLED): a pill on live articles, and a filter for the due ones.
  const freshnessOf = (p: ContentPlan) => p.graph.nodes.find((n) => n.type === "hub" && n.channel === "blog")?.blog?.freshness;
  const freshnessOn = isBlogFreshnessUiEnabled();
  const dueCount = freshnessOn ? plans.filter((p) => freshnessOf(p)?.state === "due").length : 0;
  const [onlyDue, setOnlyDue] = useState(false);
  const shown = onlyDue ? plans.filter((p) => freshnessOf(p)?.state === "due") : plans;
  // This programme is the brand's newsletter: Drafts is its Issues tab (Work task 57).
  const inNewsletter = newsletter?.here ? newsletter.newsletter : null;
  const [showWizard, setShowWizard] = useState((initialPlans.length === 0 && !inNewsletter) || Boolean(prefill) || Boolean(prefillNumbers));

  function onCreated(plan: ContentPlan) {
    // eBook plans open the authoring studio first, and a press release its own page; everything
    // else goes straight to the canvas (the wizard already ran the Architect for those).
    const page = plan.topology.hubChannel === "ebook" ? "/ebook" : isReleasePlan(plan) ? "/release" : "";
    router.push(`/admin/workspace/${workspaceId}/create/${plan.id}${page}`);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold">{inNewsletter ? ISSUES_WORDS.title : isNavV2Phase3Enabled() ? "Drafts" : "Create"}</h2>
          {inNewsletter ? (
            <NewsletterNote note={{ text: ISSUES_WORDS.line, link: { label: ISSUES_WORDS.openThisWeek, href: weeklyHref(inNewsletter.id) } }} />
          ) : (
            <p className="text-sm text-neutral-500">
              Describe your goal — an agent builds a hub-and-spoke content workflow on a canvas,
              grounded in your knowledge base.
            </p>
          )}
        </div>
        {!showWizard ? (
          <button
            type="button"
            onClick={() => setShowWizard(true)}
            className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900"
          >
            {inNewsletter ? ISSUES_WORDS.newDraft : "+ New workflow"}
          </button>
        ) : null}
      </div>

      {showWizard ? (
        <CreateWizard
          workspaceId={workspaceId}
          topics={topics}
          initialSources={initialSources}
          subjects={subjects}
          subjectSearch={subjectSearch}
          prefill={prefill}
          prefillAsks={prefillAsks}
          prefillTheirs={prefillTheirs}
          theirFigures={theirFigures}
          prefillNumbers={prefillNumbers}
          situations={situations}
          pageLanguages={pageLanguages}
          prefillSituation={prefillSituation}
          suggestAngle={suggestAngle}
          newsletter={newsletter}
          figuresHref={figuresHref}
          ownPosts={ownPosts}
          releases={releases}
          onCreated={onCreated}
          onCancel={() => setShowWizard(false)}
        />
      ) : null}

      {dueCount > 0 ? (
        <div className="flex flex-wrap gap-2 text-xs">
          <button
            type="button"
            aria-pressed={!onlyDue}
            onClick={() => setOnlyDue(false)}
            className={`rounded-full border px-2.5 py-0.5 ${!onlyDue ? "border-blue-500 text-blue-700 dark:text-blue-300" : "border-neutral-300 dark:border-neutral-700"}`}
          >
            All {plans.length}
          </button>
          <button
            type="button"
            aria-pressed={onlyDue}
            onClick={() => setOnlyDue(true)}
            className={`rounded-full border px-2.5 py-0.5 ${onlyDue ? "border-blue-500 text-blue-700 dark:text-blue-300" : "border-neutral-300 dark:border-neutral-700"}`}
          >
            Due a refresh {dueCount}
          </button>
        </div>
      ) : null}

      {shown.length > 0 ? (
        <ul className="divide-y divide-neutral-200 rounded-md border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
          {shown.map((p) => {
            const nodes = p.graph.nodes.length;
            const done = p.graph.nodes.filter(
              (n) => n.status === "generated" || n.status === "approved",
            ).length;
            // An issue is only its Newsletter hub, so its row says whether it is written.
            const written = inNewsletter && p.status !== "archived" ? issueWritten(p) : null;
            // A press release is only itself, so its row says how far that is: one that is "ready" may not be approved.
            const release = !isReleasePlan(p) || p.status === "archived" ? null : p.graph.nodes.some((n) => n.status === "approved") ? "approved" : done ? "written" : "notWritten";
            // An eBook that hasn't been finalized (no graph yet) resumes in the STUDIO, not the
            // empty canvas — otherwise there's no way back into the authoring surface. Guarded by
            // the flag so a flag-off rollback falls back to the canvas (which degrades gracefully)
            // instead of a studio-route 404.
            const isEbookDraft = isEbookUiEnabled() && p.topology.hubChannel === "ebook" && nodes === 0;
            const href = `/admin/workspace/${workspaceId}/create/${p.id}${isEbookDraft ? "/ebook" : isReleasePlan(p) ? "/release" : ""}`;
            return (
              <li key={p.id}>
                <Link
                  href={href}
                  className="flex items-center justify-between gap-4 px-4 py-3 hover:bg-neutral-50 dark:hover:bg-neutral-900"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{p.name}</div>
                    <div className="text-xs text-neutral-500">
                      {isEbookDraft ? (
                        <>📖 eBook · {p.ebookDraft?.chapters.length ?? 0} chapters · resume in studio</>
                      ) : written !== null ? (
                        ISSUES_WORDS.issue
                      ) : isReleasePlan(p) ? (
                        // One made before the switch went off says so too.
                        PRESS_RELEASE
                      ) : isPostPlan(p) && nodes <= 1 ? (
                        <>
                          {OWN_POST} · {!nodes ? OWN_POST_WORDS.notBuilt : done ? OWN_POST_WORDS.written : OWN_POST_WORDS.notWritten}
                        </>
                      ) : (
                        <>
                          {isPostPlan(p) ? OWN_POST : `${p.topology.hubChannel} hub`} · {p.topology.spokeChannels.length} spoke
                          {p.topology.spokeChannels.length === 1 ? "" : "s"}
                          {nodes ? ` · ${done}/${nodes} generated` : " · not built yet"}
                        </>
                      )}
                    </div>
                  </div>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {freshnessOn && freshnessOf(p) && freshnessOf(p)!.state !== "fresh" ? (
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${FRESHNESS_STATE[freshnessOf(p)!.state].tone}`}>{FRESHNESS_STATE[freshnessOf(p)!.state].label}</span>
                    ) : null}
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                        STATUS_STYLE[release ? (release === "approved" ? "ready" : "draft") : written === null ? p.status : written ? "ready" : "draft"] ?? STATUS_STYLE.draft
                      }`}
                    >
                      {release ? RELEASE_KIND_WORDS[release] : written === null ? p.status : written ? ISSUES_WORDS.written : ISSUES_WORDS.notWritten}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : !showWizard ? (
        <p className="rounded-md border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-500 dark:border-neutral-700">
          {inNewsletter ? ISSUES_WORDS.none : "No workflows yet. Create one to get started."}
        </p>
      ) : null}
    </div>
  );
}
