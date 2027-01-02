import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { isOnAdminList } from "@/lib/auth/allowlist";
import { isIdeaStartEnabled, isSignupLinksEnabled } from "@/lib/auth/flags";
import { getAdminContextWithHome } from "@/lib/auth/session";
import {
  forTenant,
  getTenantById,
  getTenantsForUser,
  deriveFaviconUrl,
  noteAdminVisit,
} from "@/lib/tenant";
import { AdminSidebar } from "@/components/admin/AdminSidebar";
import { SessionKeeper } from "@/components/admin/SessionKeeper";
import { LeaveWelcomeByLoad } from "@/components/admin/onboarding/LeaveWelcomeByLoad";
import type { BrandOption } from "@/components/admin/BrandSwitcher";
import { AdminThemeRoot } from "@/components/admin/nav/AdminThemeRoot";
import { AdminHeader } from "@/components/admin/nav/AdminHeader";
import { SidebarV2 } from "@/components/admin/nav/SidebarV2";
import { ShellProvider } from "@/components/admin/nav/ShellProvider";
import { ToastProvider } from "@/components/admin/toast/Toast";
import { VizzyPanel } from "@/components/admin/nav/VizzyPanel";
import { ShellPageColumn } from "@/components/admin/nav/ShellPageColumn";
import { CommandPalette } from "@/components/admin/nav/CommandPalette";
import { HowToDrawer } from "@/components/help/HowToDrawer";
import { isSetupGuideEnabled } from "@/lib/help/flags";
import { buildersHelp } from "@/lib/help/builders";
import { learningHelpProps } from "@/lib/help/learning";
import { DeveloperDocsProvider } from "@/components/developers/DocsAvailability";
import { isDevelopersDocsEnabled } from "@/lib/developers/flags";
import { isNavV2Enabled, isNavV2Phase2Enabled, isNavV2Phase3Enabled, isPhoneLayoutEnabled, isThemeSwitchEnabled, isVizzyPanelSizesEnabled } from "@/lib/nav/flags";
import { isLinkTagsEnabled } from "@/lib/linkTags/flags";
import { isBrandResultEnabled } from "@/lib/results/flags";
import { isListsEnabled, isListsVizzyEnabled } from "@/lib/lists/flags";
import { isOneViewEnabled, isPeopleNameEnabled, isPersonBriefEnabled } from "@/lib/audience/flags";
import { isConsentCheckEnabled, isConsentRecordEnabled, isConsentWordingEnabled } from "@/lib/consent/flags";
import { isRaiseBriefEnabled } from "@/lib/raise/brief/flags";
import { isFoundFirmsEnabled } from "@/lib/raise/find/flags";
import { isRaiseDeckLooksEnabled, isRaiseLookResultsEnabled, isStaleIntrosEnabled, isFollowUpDraftsEnabled } from "@/lib/raise/said/flags";
import { isRoomChatEnabled, isRoomQuestionsEnabled } from "@/lib/raise/room/chat/flags";
import { isRaiseRoomLinksEnabled, isRaiseRoomVizzyEnabled, isRoomDriveEnabled, isRoomPathEnabled, isRoomStoryEnabled, isRoomViewsEnabled, isRoomViewsPeopleEnabled, isSendCheckEnabled } from "@/lib/raise/room/flags";
import { isApplicationsCapTableEnabled, isRaiseCapTableEnabled } from "@/lib/raise/capTable/flags";
import { isKnowledgeDriveEnabled } from "@/lib/knowledge/flags";
import { isVizzyRaiseApplicationsEnabled } from "@/lib/raise/applications/flags";
import { canAddPeople, isAddPersonEnabled, isFieldFiltersEnabled, isFieldsEnabled, isPersonFirmPanelEnabled, isPersonInContextEnabled, isTimelineEnabled, isVizzyAddPersonEnabled, isVizzyCompanyFieldsEnabled, isVizzyFieldsEnabled, isVizzyTextFieldsEnabled } from "@/lib/audience/peopleFlags";
import { isViewsEnabled } from "@/lib/views/flags";
import { parseThemePreference, THEME_COOKIE } from "@/lib/theme";
import { isCatalogHistoryEnabled } from "@/lib/connect/v2/flags";
import { isBrandFiguresEnabled } from "@/lib/brandFigures/flags";
import { isAiAnswersPlanningEnabled, isConnectorInvestorsEnabled, isConnectorsChatEnabled, isConnectorsCollectEnabled, isConnectorSignalsEnabled, isConnectorsSearchTextEnabled, isConnectorsSharingEnabled, isGa4ActionsEnabled } from "@/lib/connectors/flags";
import { isOrganisationJoinEnabled } from "@/lib/plans/flags";
import { isBrandMapScaleEnabled } from "@/lib/brandMap/flags";
import { isContentPlanActionsEnabled } from "@/lib/contentStrategy/flags";
import { isSearchFamilyIndexEnabled } from "@/lib/search/flags";
import { isIdeaOfferEnabled, isIdeaWordsEnabled, isIdeasEnabled } from "@/lib/ideas/flags";
import { WordsProvider } from "@/components/admin/nav/WordsProvider";
import { isOnboardingEnabled, isOnboardingVoiceEnabled } from "@/lib/onboarding/flags";
import { isSettingsHistoryEnabled } from "@/lib/settings/flags";
import { isNextActionCardEnabled } from "@/lib/nextAction/flags";
import { isLoopsEnabled, isLoopsRetroOn } from "@/lib/loops/flags";
import { isImageStyleVersionsOn } from "@/lib/content/imageStyle/flags";
import { isAgentRecordDecksEnabled, isAgentRecordEnabled } from "@/lib/agentRecord/flags";
import { isAssetTranslationsEnabled, isLanguageReadersEnabled, isPageLanguagesEnabled } from "@/lib/i18n/flags";
import { isStampInputsEnabled, isVizzyTraceEnabled, vizzyChatExpiryDays } from "@/lib/agents/flags";
import { isRaiseFollowupsEnabled } from "@/lib/raise/pipeline/flags";
import { isRaiseDeckLanguagesEnabled, isRaiseKitEnabled, isRaiseNumbersEnabled, isRaiseScriptsEnabled, isRaiseSlidesExportEnabled, isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";
import { isPasteColumnCheckEnabled, isPasteEnabled, isPasteKeepAllActive, isVizzyPasteEnabled } from "@/lib/crm/paste/flags";
import { sidebarRevealFor } from "@/lib/onboarding/sidebarFit";
import { isBrandSkillsWritersEnabled } from "@/lib/brandSkills/flags";
import { mayMakeCarousels } from "@/lib/carousel/access";
import { isCarouselsEnabled } from "@/lib/carousel/flags";
import { isShowProductOn } from "@/lib/productScreens/flags";
import { isContentChatAuthoringEnabled } from "@/lib/content/chatAuthoring";
import { isPressReleasesEnabled } from "@/lib/pressReleases/flags";
import { isMcpSignInEnabled, isWorkDeliveryEnabled, isWorkRulesEnabled, isWorkSessionLearningEnabled, isWorkShipPathEnabled, isWorkSignalsEnabled, isWorkEnabled, isWorkKeysEnabled, isWorkQuickEditEnabled, isWorkVizzyEnabled } from "@/lib/work/flags";
import { isPublishersEnabled } from "@/lib/publishers/flags";
import { isOneNewsletterEnabled } from "@/lib/newsletter/flags";
import { isMailchimpConnectEnabled } from "@/lib/mailchimp/flags";
import { workspaceKind } from "@/lib/types/workspace";
import { isSitesCanvasEnabled, isSitesFullEditorEnabled, isSitesHostingEnabled, isSitesMcpEnabled, isSitesMoreEditorsEnabled, isVizzySitesEnabled } from "@/lib/sites/flags";

export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getAdminContextWithHome();
  if (!session) redirect("/login");
  const { ctx, homeTenantId } = session;

  // requireAdminContext() returns only token claims (ids), so read the tenant
  // record for the brand, the campaigns to list as launches, and the user's
  // brand memberships to populate the brand switcher.
  const navV2 = isNavV2Enabled();
  const [tenant, campaigns, memberships, workspaces] = await Promise.all([
    getTenantById(ctx.tenantId),
    forTenant(ctx).campaigns.find({ orderBy: [["createdAt", "desc"]], limit: 50 }),
    // The switcher is non-essential chrome: a registry blip or a legacy/unparseable
    // membership doc must NOT take down the whole admin shell, so degrade to no
    // memberships (the home brand is still added below).
    ctx.userId ? getTenantsForUser(ctx.userId).catch(() => []) : Promise.resolve([]),
    // Nav v2 breadcrumbs name workspaces; like the switcher, never fatal.
    navV2
      ? forTenant(ctx).workspaces.find({ where: [], limit: 200 }).catch(() => [])
      : Promise.resolve([]),
  ]);

  // A person opened this brand (AI_CREDITS_ENABLED, decision 37): at most one write a day, never
  // failing the page. Scheduled trending topics run only for brands opened in the last 14 days.
  await noteAdminVisit(tenant);

  const brand = {
    name: tenant?.tenantName ?? ctx.tenantId,
    // Prefer the stored favicon; derive from the domain for legacy tenant docs
    // that predate the field; BrandFavicon shows a monogram if it still fails.
    faviconUrl:
      tenant?.faviconUrl || (tenant ? deriveFaviconUrl(tenant.rootDomain) : undefined),
  };

  // Brand switcher list = the home tenant (claims; always shown, even with no
  // membership row) ∪ the active tenant ∪ the user's memberships, deduped. Using
  // the HOME id here (not just the active one) is what keeps the home brand in
  // the list after the user switches into another brand. Suspended brands are
  // dropped so you can't switch into one.
  const brandIds = [
    ...new Set([homeTenantId, ctx.tenantId, ...memberships.map((m) => m.tenantId)]),
  ];
  const brandDocs = await Promise.all(
    // Per-doc resilience: one bad/unparseable brand doc is skipped, not fatal.
    brandIds.map((id) =>
      id === ctx.tenantId ? tenant : getTenantById(id).catch(() => null),
    ),
  );
  const brands: BrandOption[] = brandDocs
    .filter((t): t is NonNullable<typeof t> => !!t && t.status !== "suspended")
    .map((t) => ({
      tenantId: t.id,
      name: t.tenantName,
      faviconUrl: t.faviconUrl || deriveFaviconUrl(t.rootDomain),
      active: t.id === ctx.tenantId,
    }));

  // Guarantee the current brand is always present/selectable, even if its
  // tenant doc is missing or suspended (so the switcher never renders empty).
  if (!brands.some((b) => b.active)) {
    brands.unshift({
      tenantId: ctx.tenantId,
      name: brand.name,
      faviconUrl: brand.faviconUrl,
      active: true,
    });
  }

  // Archived launches are "closed" but preserved; split them out so they sit in
  // a separate, collapsed sidebar section instead of cluttering Active Launches.
  const launches = campaigns
    .filter((c) => !c.archivedAt)
    .map((c) => ({ id: c.id, name: c.waitlistName }));
  const archivedLaunches = campaigns
    .filter((c) => !!c.archivedAt)
    .map((c) => ({ id: c.id, name: c.waitlistName }));

  const sidebarCtx = {
    tenantId: ctx.tenantId,
    region: ctx.region,
    role: ctx.role ?? "member",
  };
  // Somebody who made their brand with a sign-up link has that one: Add Brand isn't shown to them.
  const canAddBrand = isOnAdminList(ctx);
  // A brand made with a sign-up link is a founder's, who is on no list, links on or not.
  const keeper = <SessionKeeper brandId={ctx.tenantId} founder={tenant?.signupLink !== undefined} />;
  // Screens link to /developers only where this YouGrow publishes it.
  const docs = isDevelopersDocsEnabled();

  if (navV2) {
    // Server-side read of an explicit theme choice, so the first paint is already
    // right. System (no cookie) leaves `dark:` following the OS, as before.
    const theme = isThemeSwitchEnabled()
      ? parseThemePreference((await cookies()).get(THEME_COOKIE)?.value)
      : "system";
    // On a phone the page gets the whole width, and the sidebar, Vizzy and How to open over it.
    const phone = isPhoneLayoutEnabled();
    const crumbNames = {
      launches: Object.fromEntries([...launches, ...archivedLaunches].map((l) => [l.id, l.name])),
      workspaces: Object.fromEntries(workspaces.map((w) => [w.id, w.name])),
      newsletterId: isOneNewsletterEnabled() ? (workspaces.find((w) => workspaceKind(w) === "newsletter")?.id ?? null) : null,
    };
    const phase2 = isNavV2Phase2Enabled();
    // Audience is called People: the switch (phase 3) plus the one People list, a server
    // switch, so it is worked out here and passed down. The How to drawer reads it from the shell.
    const people = isPeopleNameEnabled();
    // Launches are called Ideas: the switch (phase 3) plus LAUNCH_IDEAS_ENABLED, a server switch.
    // The shell takes it as a prop, as for People; pages read it through WordsProvider.
    const ideaWords = isIdeaWordsEnabled();
    // Coming up: only for a brand that told Vizzy about itself on the welcome (tenant.sidebarReveal),
    // from the tenant doc read above. Any programme, archived too, shows Content (a free fact).
    // Undefined: today's sidebar.
    const reveal =
      phase2 && isOnboardingEnabled() ? sidebarRevealFor(tenant, { hasProgramme: workspaces.length > 0 }) : undefined;
    // Work is a server switch too: the sidebar, ⌘K and the shell take the answer as a prop, so
    // changing it needs no new build.
    const work = isWorkEnabled();
    // Publishers are on: Brand › Competitors is Who we watch in the crumbs (a server switch, so a prop).
    const watchNames = isPublishersEnabled();
    // A brand picks its one number: Insights' How to, and what the drawer's pages say of it.
    const brandResult = isBrandResultEnabled();
    // Vizzy offers a carousel only to a brand that may make one.
    const vizzyCarousels = isContentChatAuthoringEnabled() && (await mayMakeCarousels(ctx, undefined, async () => tenant));
    const shell = (
      <>
        {keeper}
        {/* The microphone stays on the welcome's own page load (next.config.ts). */}
        <LeaveWelcomeByLoad />
        <SidebarV2
          brands={brands}
          canAddBrand={canAddBrand}
          launches={launches}
          archivedLaunches={archivedLaunches}
          ctx={sidebarCtx}
          email={ctx.email}
          people={people}
          ideas={ideaWords}
          work={work}
          reveal={reveal}
        />
        <ShellPageColumn>
          <AdminHeader
            names={crumbNames}
            people={people}
            ideas={ideaWords}
            watch={watchNames}
            organisation={isOrganisationJoinEnabled() && !isConnectorsSharingEnabled() ? "brands" : undefined}
            brandResult={brandResult}
            showProduct={isShowProductOn()}
          />
          <main className={`min-w-0 flex-1 px-6 py-6${phone ? " max-md:px-4 max-md:py-4" : ""}`}>
            <DeveloperDocsProvider enabled={docs}>
              <WordsProvider ideas={ideaWords}>{children}</WordsProvider>
            </DeveloperDocsProvider>
          </main>
        </ShellPageColumn>
        {phase2 ? <VizzyPanel /> : null}
        {isSetupGuideEnabled() ? <HowToDrawer /> : null}
        {phase2 ? (
          <CommandPalette
            launches={launches}
            archivedLaunches={archivedLaunches}
            workspaces={workspaces.filter((w) => !w.archivedAt).map((w) => ({ id: w.id, name: w.name }))}
            people={people}
            ideas={ideaWords}
            canAddPerson={canAddPeople(ctx.role)}
            work={work}
            workKeys={isWorkKeysEnabled()}
            peopleLists={isNavV2Phase3Enabled() && isOneViewEnabled() && isListsEnabled() ? { canMake: ctx.role === "admin" } : null}
          />
        ) : null}
      </>
    );
    return (
      <AdminThemeRoot initial={theme} phone={phone}>
        {/* The toast sits above every page and inside the theme, so one raised just before a
            client navigation still shows on the next page, in the chosen theme. */}
        <ToastProvider>
          {/* Keyed by brand: switching brand starts a fresh Vizzy conversation. An admin's chat
              names the journey in view, so "this journey" works from it. Only an admin's: a
              journey is read-only for a member, so Vizzy isn't pointed at it. */}
          {phase2 ? (
            <ShellProvider
              key={ctx.tenantId}
              names={crumbNames}
              journeyInContext={ctx.role === "admin"}
              personInContext={isPersonInContextEnabled()}
              raiseInContext={isVizzyRaiseEnabled()}
              personBrief={isPersonBriefEnabled()}
              people={people}
              fields={isFieldsEnabled()}
              fieldFilters={isFieldFiltersEnabled()}
              addPerson={isAddPersonEnabled()}
              timeline={isTimelineEnabled()}
              vizzyFields={isVizzyFieldsEnabled()}
              vizzyTextFields={isVizzyTextFieldsEnabled()}
              vizzyCompanies={isVizzyCompanyFieldsEnabled()}
              vizzyAddPerson={isVizzyAddPersonEnabled()}
              consentRecord={isConsentRecordEnabled()}
              personFirm={isPersonFirmPanelEnabled()}
              consentCheck={isConsentCheckEnabled()}
              consentWording={isConsentWordingEnabled()}
              linkTags={isLinkTagsEnabled()}
              brandResult={brandResult}
              siteActions={isGa4ActionsEnabled()}
              deckLooks={isRaiseDeckLooksEnabled()}
              lookResults={isRaiseLookResultsEnabled()}
              roomChat={isRoomChatEnabled()}
              roomQuestions={isRoomQuestionsEnabled()}
              roomVizzy={isRaiseRoomVizzyEnabled()}
              vizzySites={isVizzySitesEnabled()}
              sitesFullEditor={isSitesFullEditorEnabled()}
              sitesCanvas={isSitesCanvasEnabled()}
              vizzySizes={isVizzyPanelSizesEnabled()}
              roomDrive={isRoomDriveEnabled()}
              roomViews={isRoomViewsEnabled()}
              roomStory={isRoomStoryEnabled()}
              roomPath={isRoomPathEnabled()}
              sendCheck={isSendCheckEnabled()}
              roomViewsPerson={isRaiseRoomLinksEnabled() && isRoomViewsPeopleEnabled()}
              raiseCapTable={isRaiseCapTableEnabled()}
              applicationsCapTable={isApplicationsCapTableEnabled()}
              findInvestors={isConnectorInvestorsEnabled()}
              foundFirms={isFoundFirmsEnabled()}
              raiseBrief={isRaiseBriefEnabled()}
              staleIntros={isStaleIntrosEnabled()}
              followUpDrafts={isFollowUpDraftsEnabled()}
              knowledgeDrive={isKnowledgeDriveEnabled()}
              applicationsVizzy={isVizzyRaiseApplicationsEnabled()}
              views={isViewsEnabled()}
              catalogHistory={isCatalogHistoryEnabled()}
              connectorsChat={isConnectorsChatEnabled()}
              connectorsCollect={isConnectorsCollectEnabled()}
              connectorsSearchText={isConnectorsSearchTextEnabled()}
              connectorSignals={isConnectorSignalsEnabled()}
              aiAnswers={isAiAnswersPlanningEnabled()}
              brandMapScale={isBrandMapScaleEnabled()}
              planActions={isContentPlanActionsEnabled()}
              searchFamily={isSearchFamilyIndexEnabled()}
              ideas={isIdeasEnabled()}
              ideaWords={ideaWords}
              watch={watchNames}
              sharing={isConnectorsSharingEnabled()}
              join={isOrganisationJoinEnabled()}
              work={work}
              workVizzy={isWorkVizzyEnabled()}
              workQuickEdit={isWorkQuickEditEnabled()}
              workKeys={isWorkKeysEnabled()}
              workDelivery={isWorkDeliveryEnabled()}
              mailchimpConnect={isMailchimpConnectEnabled()}
              workSignals={isWorkSignalsEnabled()}
              workShipPath={isWorkShipPathEnabled()}
              workRules={isWorkRulesEnabled()}
              skillsWriters={isBrandSkillsWritersEnabled()}
              carousels={isCarouselsEnabled()}
              showProduct={isShowProductOn()}
              vizzyCarousels={vizzyCarousels}
              pressReleases={isPressReleasesEnabled()}
              workSessionLearning={isWorkSessionLearningEnabled()}
              brandFigures={isBrandFiguresEnabled()}
              sitesKeys={isSitesMcpEnabled()}
              moreEditors={isSitesMoreEditorsEnabled()}
              mcpSignIn={isMcpSignInEnabled()}
              sitesHosting={isSitesHostingEnabled()}
              builders={buildersHelp()}
              signupLinks={isSignupLinksEnabled()}
              ideaStart={isIdeaStartEnabled()}
              ideaOffer={isIdeaOfferEnabled()}
              onboarding={isOnboardingEnabled()}
              onboardingVoice={isOnboardingVoiceEnabled()}
              settingsHistory={isSettingsHistoryEnabled()}
              nextActionCard={isNextActionCardEnabled()}
              loops={isLoopsEnabled()}
              imageVersions={isImageStyleVersionsOn()}
              agentRecord={isAgentRecordEnabled()}
              agentRecordDecks={isAgentRecordDecksEnabled()}
              languageReaders={isLanguageReadersEnabled()}
              raiseFollowUps={isRaiseFollowupsEnabled()}
              raiseKit={isRaiseKitEnabled()}
              raiseNumbers={isRaiseNumbersEnabled()}
              slidesExport={isRaiseSlidesExportEnabled()}
              deckLanguages={isRaiseDeckLanguagesEnabled()}
              pitchScripts={isRaiseScriptsEnabled()}
              paste={isPasteEnabled()}
              vizzyPaste={isVizzyPasteEnabled()}
              lists={isListsEnabled()}
              listsVizzy={isListsVizzyEnabled()}
              pasteKeepAll={isPasteKeepAllActive()}
              pasteColumnCheck={isPasteColumnCheckEnabled()}
              assetTranslations={isAssetTranslationsEnabled()}
              pageLanguages={isPageLanguagesEnabled()}
              vizzyChatDays={vizzyChatExpiryDays()}
              vizzyTrace={isVizzyTraceEnabled()}
              stampInputs={isStampInputsEnabled()}
              loopsRetro={isLoopsRetroOn()}
              learning={learningHelpProps()}
            >
              {shell}
            </ShellProvider>
          ) : (
            shell
          )}
        </ToastProvider>
      </AdminThemeRoot>
    );
  }

  return (
    <ToastProvider>
      <div className="flex min-h-screen">
        {keeper}
        <LeaveWelcomeByLoad />
        <AdminSidebar
          brands={brands}
          canAddBrand={canAddBrand}
          launches={launches}
          archivedLaunches={archivedLaunches}
          ctx={sidebarCtx}
          oneView={isOneViewEnabled()}
        />
        <main className="min-w-0 flex-1 px-6 py-6">
          <DeveloperDocsProvider enabled={docs}>{children}</DeveloperDocsProvider>
        </main>
      </div>
    </ToastProvider>
  );
}
