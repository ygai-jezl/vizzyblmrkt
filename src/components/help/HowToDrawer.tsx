"use client";

import { useCallback, useEffect, useRef, useState, type ComponentType, type MouseEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, Check, ExternalLink, Lock, TriangleAlert, X } from "lucide-react";
import { followsLink, PHONE_COVER, useCloseOnLeave, useCover, usePhoneShell } from "@/components/admin/nav/PhoneShell";
import { useShell } from "@/components/admin/nav/ShellProvider";
import { panelCanShow } from "@/components/admin/nav/vizzyPanelSize";
import { helpPage, type HelpBodyProps } from "@/lib/help/pages";
import { parseHelpPath } from "@/lib/help/places";
import { HELP_LOADERS } from "./loaders";
import { listenForHowTo } from "./openHowTo";

/** A setup step as /api/admin/growth returns it with the setup guide on. */
export interface GuideStep {
  label: string;
  done: boolean;
  href: string;
  howTo?: string;
  needs?: Array<{ label: string; href: string }>;
  optional?: boolean;
  warning?: string;
}

const slugOf = (path: string | undefined) => (path ? (parseHelpPath(path)?.slug ?? null) : null);

/**
 * What a help body in the drawer is told: every switch the admin shell was given by the server
 * (the drawer renders in the browser, where server switches read off), so a page says the same in
 * the drawer as on /help. Sharing, the join, Work, Vizzy's Work tools, ideas and their words, and
 * getting to know a new brand are server switches too, so they come this way. What is learned and
 * kept comes as one object (src/lib/help/learning.ts).
 */
export function drawerBodyProps(shell: ReturnType<typeof useShell>, phoneLayout = false): Required<HelpBodyProps> {
  const learning = shell?.learning;
  return {
    people: shell?.people ?? false,
    fields: shell?.fields ?? false,
    fieldFilters: shell?.fieldFilters ?? false,
    addPerson: shell?.addPerson ?? false,
    consentRecord: shell?.consentRecord ?? false,
    personFirm: shell?.personFirm ?? false,
    consentCheck: shell?.consentCheck ?? false,
    consentWording: shell?.consentWording ?? false,
    linkTags: shell?.linkTags ?? false,
    brandResult: shell?.brandResult ?? false,
    siteActions: shell?.siteActions ?? false,
    deckLooks: shell?.deckLooks ?? false,
    lookResults: shell?.lookResults ?? false,
    roomChat: shell?.roomChat ?? false,
    roomQuestions: shell?.roomQuestions ?? false,
    roomVizzy: shell?.roomVizzy ?? false,
    roomDrive: shell?.roomDrive ?? false,
    roomViews: shell?.roomViews ?? false,
    roomStory: shell?.roomStory ?? false,
    roomPath: shell?.roomPath ?? false,
    sendCheck: shell?.sendCheck ?? false,
    roomViewsPerson: shell?.roomViewsPerson ?? false,
    raiseCapTable: shell?.raiseCapTable ?? false,
    applicationsCapTable: shell?.applicationsCapTable ?? false,
    findInvestors: shell?.findInvestors ?? false,
    foundFirms: shell?.foundFirms ?? false,
    raiseBrief: shell?.raiseBrief ?? false,
    pickSheet: shell?.pickSheet ?? false,
    staleIntros: shell?.staleIntros ?? false,
    followUpDrafts: shell?.followUpDrafts ?? false,
    knowledgeDrive: shell?.knowledgeDrive ?? false,
    applicationsVizzy: shell?.applicationsVizzy ?? false,
    vizzySites: shell?.vizzySites ?? false,
    sitesFullEditor: shell?.sitesFullEditor ?? false,
    sitesCanvas: shell?.sitesCanvas ?? false,
    vizzySizes: shell?.vizzySizes ?? false,
    phoneLayout,
    timeline: shell?.timeline ?? false,
    vizzyFields: shell?.vizzyFields ?? false,
    vizzyTextFields: shell?.vizzyTextFields ?? false,
    vizzyCompanies: shell?.vizzyCompanies ?? false,
    vizzyAddPerson: shell?.vizzyAddPerson ?? false,
    views: shell?.views ?? false,
    catalogHistory: shell?.catalogHistory ?? false,
    connectorsChat: shell?.connectorsChat ?? false,
    connectorsCollect: shell?.connectorsCollect ?? false,
    connectorsSearchText: shell?.connectorsSearchText ?? false,
    connectorSignals: shell?.connectorSignals ?? false,
    aiAnswers: shell?.aiAnswers ?? false,
    brandMapScale: shell?.brandMapScale ?? false,
    planActions: shell?.planActions ?? false,
    searchFamily: shell?.searchFamily ?? false,
    sharing: shell?.sharing ?? false,
    join: shell?.join ?? false,
    work: shell?.work ?? false,
    workVizzy: shell?.workVizzy ?? false,
    workQuickEdit: shell?.workQuickEdit ?? false,
    workKeys: shell?.workKeys ?? false,
    workDelivery: shell?.workDelivery ?? false,
    mailchimpConnect: shell?.mailchimpConnect ?? false,
    workSignals: shell?.workSignals ?? false,
    workShipPath: shell?.workShipPath ?? false,
    workRules: shell?.workRules ?? false,
    skillsWriters: shell?.skillsWriters ?? false,
    carousels: shell?.carousels ?? false,
    pressReleases: shell?.pressReleases ?? false,
    workSessionLearning: shell?.workSessionLearning ?? false,
    brandFigures: shell?.brandFigures ?? false,
    sitesKeys: shell?.sitesKeys ?? false,
    moreEditors: shell?.moreEditors ?? false,
    mcpSignIn: shell?.mcpSignIn ?? false,
    sitesHosting: shell?.sitesHosting ?? false,
    builders: shell?.builders ?? {},
    signupLinks: shell?.signupLinks ?? false,
    ideaStart: shell?.ideaStart ?? false,
    ideaOffer: shell?.ideaOffer ?? false,
    ideaSignals: shell?.ideaSignals ?? false,
    ideas: shell?.ideas ?? false,
    ideaWords: shell?.ideaWords ?? false,
    onboarding: shell?.onboarding ?? false,
    onboardingVoice: shell?.onboardingVoice ?? false,
    settingsHistory: shell?.settingsHistory ?? false,
    nextActionCard: shell?.nextActionCard ?? false,
    loops: shell?.loops ?? false,
    imageVersions: shell?.imageVersions ?? false,
    agentRecord: shell?.agentRecord ?? false,
    agentRecordDecks: shell?.agentRecordDecks ?? false,
    languageReaders: shell?.languageReaders ?? false,
    raiseFollowUps: shell?.raiseFollowUps ?? false,
    raiseKit: shell?.raiseKit ?? false,
    raiseNumbers: shell?.raiseNumbers ?? false,
    slidesExport: shell?.slidesExport ?? false,
    deckLanguages: shell?.deckLanguages ?? false,
    pitchScripts: shell?.pitchScripts ?? false,
    paste: shell?.paste ?? false,
    vizzyPaste: shell?.vizzyPaste ?? false,
    lists: shell?.lists ?? false,
    listsVizzy: shell?.listsVizzy ?? false,
    pasteKeepAll: shell?.pasteKeepAll ?? false,
    pasteColumnCheck: shell?.pasteColumnCheck ?? false,
    assetTranslations: shell?.assetTranslations ?? false,
    pageLanguages: shell?.pageLanguages ?? false,
    vizzyChatDays: shell?.vizzyChatDays ?? null,
    vizzyTrace: shell?.vizzyTrace ?? false,
    stampInputs: shell?.stampInputs ?? false,
    loopsRetro: shell?.loopsRetro ?? false,
    introLearning: learning?.introLearning ?? false,
    articleLearning: learning?.articleLearning ?? false,
    whatsNewLearning: learning?.whatsNewLearning ?? false,
    workLearning: learning?.workLearning ?? false,
    decisionLearning: learning?.decisionLearning ?? false,
    angleLearning: learning?.angleLearning ?? false,
    whatsNewPicksLearning: learning?.whatsNewPicksLearning ?? false,
    kindLearning: learning?.kindLearning ?? false,
    imagePicks: learning?.imagePicks ?? false,
    notesRemovedRest: learning?.notesRemovedRest ?? false,
    linesTurnedDown: learning?.linesTurnedDown ?? false,
    signalCutoffs: learning?.signalCutoffs ?? false,
    refreshReasons: learning?.refreshReasons ?? false,
    quietAfter: learning?.quietAfter ?? false,
    draftsKept: learning?.draftsKept ?? false,
    picksKept: learning?.picksKept ?? false,
    resultsKept: learning?.resultsKept ?? false,
  };
}

/**
 * The How to drawer: a help page beside the page you're on, so you can follow
 * the steps while you do them. It stays open as you move around the app. Above
 * the page, the setup steps it covers and where your brand is on each. Links to
 * other help pages open here; links into the app go there. On a phone
 * (PHONE_LAYOUT_ENABLED) it opens over the page, so a link into the app closes it.
 */
export function HowToDrawer() {
  const [path, setPath] = useState<string | null>(null);
  const [body, setBody] = useState<{ slug: string; Component: ComponentType<HelpBodyProps> } | null>(null);
  // The drawer renders in the browser, where server switches read off: it says what the shell says.
  const phone = usePhoneShell();
  const shell = useShell();
  const bodyProps = drawerBodyProps(shell, phone !== null);
  const [steps, setSteps] = useState<GuideStep[] | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => listenForHowTo(setPath), []);

  const parsed = path ? parseHelpPath(path) : null;
  const slug = parsed?.slug ?? null;
  const anchor = parsed?.anchor ?? null;

  const close = useCallback(() => setPath(null), []);
  const open = slug !== null;
  useCover(open);
  useCloseOnLeave(open, close);
  const pathname = usePathname() ?? "/admin";
  const narrow = !!phone?.narrow;
  // There is room for one of them over the page: Vizzy opened with its keys takes over.
  const under = narrow && !!shell?.vizzyOpen && panelCanShow(pathname);
  useEffect(() => {
    if (under) close();
  }, [under, close]);
  // Over the page, it takes the focus from what it covers, as the menu and Vizzy do.
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open && narrow) closeButton.current?.focus({ preventScroll: true });
  }, [open, narrow]);

  useEffect(() => {
    if (slug === null) return;
    let alive = true;
    const load = Object.hasOwn(HELP_LOADERS, slug) ? HELP_LOADERS[slug] : undefined;
    if (!load) return;
    load()
      .then((m) => {
        if (alive) setBody({ slug, Component: m.default });
      })
      .catch(() => {
        // Offline: the Full page link still works.
      });
    return () => {
      alive = false;
    };
  }, [slug]);

  useEffect(() => {
    if (!path) return;
    let alive = true;
    fetch("/api/admin/growth")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { steps?: GuideStep[] } | null) => {
        if (alive) setSteps(data?.steps ?? null);
      })
      .catch(() => {
        // Offline: the guide still shows, without your progress.
      });
    return () => {
      alive = false;
    };
  }, [path]);

  // Open at the section asked for, once its page has loaded.
  useEffect(() => {
    if (!body || body.slug !== slug) return;
    // Scroll the drawer only: scrollIntoView would move the page behind it too.
    const box = scroller.current;
    if (!box) return;
    const el = anchor ? box.querySelector(`#${CSS.escape(anchor)}`) : null;
    const top = el ? el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 12 : 0;
    box.scrollTo({ top });
  }, [body, slug, anchor, path]);

  useEffect(() => {
    if (!path) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPath(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [path]);

  if (!path || slug === null) return null;
  const page = helpPage(slug, { people: bodyProps.people, ideaWords: bodyProps.ideaWords });
  const Body = body && body.slug === slug ? body.Component : null;
  const mine = (steps ?? []).filter((st) => slugOf(st.howTo) === slug);

  // Help links stay in the drawer; the developer docs open in a new tab; app links go to the app.
  const onClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href");
    if (!href || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (href.startsWith("#")) return;
    if (parseHelpPath(href)) {
      e.preventDefault();
      setPath(href);
    } else if (href.startsWith("/developers")) {
      e.preventDefault();
      window.open(href, "_blank", "noopener");
    }
  };

  // On a phone, a link into the app from here goes to the page underneath: close, so it's in view.
  const onClick = (e: MouseEvent<HTMLElement>) => {
    const href = (e.target as HTMLElement).closest("a")?.getAttribute("href");
    if (followsLink(e) && href && !parseHelpPath(href) && !href.startsWith("/developers")) close();
  };

  return (
    <aside
      aria-label="How to"
      onClick={narrow ? onClick : undefined}
      className={`sticky top-0 flex h-screen w-[420px] max-w-full shrink-0 flex-col border-l border-shell-line bg-shell-side text-shell-ink${phone ? ` ${PHONE_COVER}` : ""}`}
    >
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-shell-line px-4">
        <BookOpen size={16} aria-hidden className="shrink-0 text-shell-accent" />
        <span className="truncate text-sm font-semibold">How to{page?.slug ? `: ${page.label}` : ""}</span>
        <span className="flex-1" />
        <a
          href={path}
          target="_blank"
          rel="noopener"
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs text-shell-accent hover:underline"
        >
          Full page
          <ExternalLink size={12} aria-hidden />
        </a>
        <button
          ref={closeButton}
          type="button"
          onClick={() => setPath(null)}
          aria-label="Close How to"
          className={`grid h-8 w-8 place-items-center rounded-md text-shell-muted hover:bg-shell-hover hover:text-shell-ink${phone ? " max-md:h-10 max-md:w-10" : ""}`}
        >
          <X size={16} aria-hidden />
        </button>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-5 pb-10 pt-4" onClickCapture={onClickCapture}>
        {mine.length ? (
          <section className="mb-2 rounded-xl border border-shell-line bg-shell-card p-3.5">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-shell-muted">On your brand</p>
            <ul className="space-y-2">
              {mine.map((st) => (
                <li key={st.label} className="flex items-start gap-2 text-sm">
                  {st.done ? (
                    <Check size={15} aria-label="Done" className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : st.needs ? (
                    <Lock size={14} aria-label="Needs another step first" className="mt-0.5 shrink-0 text-shell-faint" />
                  ) : (
                    <span aria-label="To do" className="mt-1 h-3 w-3 shrink-0 rounded-full border-2 border-shell-accent" />
                  )}
                  <span className="min-w-0">
                    {st.done ? (
                      <span className="text-shell-muted">{st.label}</span>
                    ) : (
                      <Link href={st.href} className="text-shell-ink hover:underline">
                        {st.label}
                      </Link>
                    )}
                    {!st.done && st.needs ? (
                      <span className="block text-xs text-shell-muted">
                        Needs: {st.needs.map((n) => n.label).join(", ")}
                      </span>
                    ) : null}
                    {!st.done && st.warning ? (
                      <span className="mt-0.5 flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400">
                        <TriangleAlert size={12} aria-hidden className="mt-0.5 shrink-0" />
                        {st.warning}
                      </span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {Body ? (
          <div className="text-sm [&_h1]:text-xl [&_h2]:mt-8 [&_h2]:text-base">
            <Body {...bodyProps} />
          </div>
        ) : (
          <p className="text-sm text-shell-muted">Loading…</p>
        )}
      </div>
    </aside>
  );
}
