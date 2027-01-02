"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { isInsightsHubEnabled, isNavV2Phase3Enabled, isNavV2Phase4Enabled } from "@/lib/nav/flags";
import { breadcrumbsFor, type CrumbNames } from "@/lib/nav/model";
import type { BuildersHelp, LearningHelpProps } from "@/lib/help/pages";
import { isPlansUiEnabled } from "@/lib/plans/flags";
import { shellChatContext, vizzyPageLabel } from "@/lib/nav/vizzy";
import { useDashboardChat, type CanvasCardData, type UseDashboardChatReturn } from "../chat/useDashboardChat";
import { cardListeners, pageHearsCard } from "../chat/cardData";
import { useVizzySize } from "./useVizzySize";
import type { VizzySize } from "./vizzyPanelSize";

interface Shell {
  /** The one Vizzy conversation, shared by Home and the Ask Vizzy panel. */
  chat: UseDashboardChatReturn;
  /** Where the admin is, as sent to Vizzy, e.g. "Launches › Beta › Signups". */
  page: string;
  vizzyOpen: boolean;
  setVizzyOpen: (open: boolean) => void;
  toggleVizzy: () => void;
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  /** Ask Vizzy from anywhere (⌘K, suggestions): opens the panel, or uses Home's chat. */
  ask: (text: string) => void;
  /** Vizzy is told whose page is in view: it can read their situation or their fields (from the server). */
  personInContext: boolean;
  /** Vizzy can read the situation of the person in view (LIFECYCLE_PERSON_BRIEF); without it, only their fields. */
  personBrief: boolean;
  /** Audience is called People (isPeopleNameEnabled(), from the server), so the How to drawer says what the sidebar says. */
  people: boolean;
  /** Fields on people and companies are on (isFieldsEnabled(), from the server), so the How to drawer shows their help. */
  fields: boolean;
  /** People can be filtered by fields (isFieldFiltersEnabled(), from the server), for the How to drawer. */
  fieldFilters: boolean;
  /** Admins can add someone by hand (isAddPersonEnabled(), from the server), for the How to drawer. */
  addPerson: boolean;
  /** A person's page has a timeline (isTimelineEnabled(), from the server), for the How to drawer. */
  timeline: boolean;
  /** Vizzy reads people's fields and suggests changes (isVizzyFieldsEnabled(), from the server), for the How to drawer. */
  vizzyFields: boolean;
  /** Vizzy also reads text fields an admin let it read (isVizzyTextFieldsEnabled(), from the server), for the How to drawer. */
  vizzyTextFields: boolean;
  /** Vizzy reads Companies fields too (isVizzyCompanyFieldsEnabled(), from the server), for the How to drawer. */
  vizzyCompanies: boolean;
  /** Vizzy fills in the New person form (isVizzyAddPersonEnabled(), from the server), for the How to drawer. */
  vizzyAddPerson: boolean;
  /** Consent in one place is on (isConsentRecordEnabled(), from the server), for the How to drawer. */
  consentRecord: boolean;
  /** The firm on a person's page is on (isPersonFirmPanelEnabled(), from the server), for the How to drawer. */
  personFirm: boolean;
  /** Every send asks the consent record (isConsentCheckEnabled(), from the server), for the How to drawer. */
  consentCheck: boolean;
  /** What people agree to is on (isConsentWordingEnabled(), from the server), for the How to drawer. */
  consentWording: boolean;
  /** A brand can have its links tagged (isLinkTagsEnabled(), from the server), for the How to drawer. */
  linkTags: boolean;
  /** A brand picks its one number (isBrandResultEnabled(), from the server), for the How to drawer. */
  brandResult: boolean;
  /** That number can be something done on the brand's site (isGa4ActionsEnabled(), from the server), for the How to drawer. */
  siteActions: boolean;
  /** More deck looks are on (isRaiseDeckLooksEnabled(), from the server), for the How to drawer. */
  deckLooks: boolean;
  /** Which looks land is on (isRaiseLookResultsEnabled(), from the server), for the How to drawer. */
  lookResults: boolean;
  /** Ask the room is on (isRoomChatEnabled(), from the server), for the How to drawer. */
  roomChat: boolean;
  /** The team reads and answers investors' questions (isRoomQuestionsEnabled(), from the server), for the How to drawer. */
  roomQuestions: boolean;
  /** Vizzy reads the data room and suggests changes (isRaiseRoomVizzyEnabled(), from the server), for the How to drawer. */
  roomVizzy: boolean;
  /** Pick from Drive in the data room (isRoomDriveEnabled(), from the server), for the How to drawer. */
  roomDrive: boolean;
  /** Who opened the data room's Papermark links (isRoomViewsEnabled(), from the server), for the How to drawer. */
  roomViews: boolean;
  /** Your story on the investor's room page (isRoomStoryEnabled(), from the server), for the How to drawer. */
  roomStory: boolean;
  /** Get your room ready on Raise kit (isRoomPathEnabled(), from the server), for the How to drawer. */
  roomPath: boolean;
  /** Before you send on Raise kit (isSendCheckEnabled(), from the server), for the How to drawer. */
  sendCheck: boolean;
  /** A person's page names the Papermark items they opened (room links and names from connected tools on too, from the server), for the How to drawer. */
  roomViewsPerson: boolean;
  /** The cap table in the Raise kit (isRaiseCapTableEnabled(), from the server), for the How to drawer. */
  raiseCapTable: boolean;
  /** The cap table's figures in application answers (isApplicationsCapTableEnabled(), from the server), for the How to drawer. */
  applicationsCapTable: boolean;
  /** Google Drive files in a programme's Knowledge (isKnowledgeDriveEnabled(), from the server), for the How to drawer. */
  knowledgeDrive: boolean;
  /** Admins find investors through a connected tool (isConnectorInvestorsEnabled(), from the server), for the How to drawer. */
  findInvestors: boolean;
  /** The board adds a person at each firm found that way (isFoundFirmsEnabled(), from the server), for the How to drawer. */
  foundFirms: boolean;
  /** Find investors has its own page (isRaiseBriefEnabled(), from the server), for the How to drawer. */
  raiseBrief: boolean;
  /** An admin picks a Google Sheet there (isPickSheetEnabled(), from the server), for the How to drawer. */
  pickSheet: boolean;
  /** An intro that says a number its deck has changed since is pointed out (isStaleIntrosEnabled(), from the server), for the How to drawer. */
  staleIntros: boolean;
  /** Follow-ups drafted for you: the How to drawer's Investor intros and Investors and funding say how (isFollowUpDraftsEnabled()). */
  followUpDrafts: boolean;
  /** Vizzy answers an application's questions (isVizzyRaiseApplicationsEnabled(), from the server), for the How to drawer. */
  applicationsVizzy: boolean;
  /** Vizzy writes idea pages (isVizzySitesEnabled(), from the server), for the How to drawer and an open page editor. */
  vizzySites: boolean;
  /** Idea pages are arranged in the full editor (isSitesFullEditorEnabled(), from the server), for the How to drawer. */
  sitesFullEditor: boolean;
  /** The page canvas (isSitesCanvasEnabled(), from the server): Vizzy's page cards open it, and the How to drawer says so. */
  sitesCanvas: boolean;
  /** The Ask Vizzy panel can be made wider: drag, split screen, full screen (isVizzyPanelSizesEnabled(), from the server). */
  vizzySizes: boolean;
  /** The panel's size: the side panel's width, split screen or full screen (today's 380px panel while vizzySizes is off). */
  vizzySize: VizzySize;
  /** Change the panel's size; this browser keeps it while vizzySizes is on. */
  setVizzySize: (next: VizzySize) => void;
  /** Views on People are on (isViewsEnabled(), from the server), for the How to drawer. */
  views: boolean;
  /** Every catalog save is kept as history (isCatalogHistoryEnabled(), from the server), for the How to drawer. */
  catalogHistory: boolean;
  /** Vizzy reads connected data (isConnectorsChatEnabled(), from the server), for the How to drawer. */
  connectorsChat: boolean;
  /** Connected data is collected daily (isConnectorsCollectEnabled(), from the server), for the How to drawer. */
  connectorsCollect: boolean;
  /** Search Console's searches are in brand search (isConnectorsSearchTextEnabled(), from the server), for the How to drawer. */
  connectorsSearchText: boolean;
  /** Collected numbers suggest what to write (isConnectorSignalsEnabled(), from the server), for the How to drawer. */
  connectorSignals: boolean;
  /** Next up weighs AI answers (isAiAnswersPlanningEnabled(), from the server), for the How to drawer. */
  aiAnswers: boolean;
  /** The brand map is kept at any size (isBrandMapScaleEnabled(), from the server), for the How to drawer. */
  brandMapScale: boolean;
  /** The Content plan has its own tab with a button on each entry (isContentPlanActionsEnabled(), from the server), for the How to drawer. */
  planActions: boolean;
  /** The brand map family is in brand search (isSearchFamilyIndexEnabled(), from the server), for the How to drawer. */
  searchFamily: boolean;
  /** Launches are ideas (isIdeasEnabled(), from the server), for the How to drawer. */
  ideas: boolean;
  /**
   * Launches are called Ideas (isIdeaWordsEnabled(), from the server): the page label Vizzy gets
   * follows the crumbs, the Ask Vizzy panel's starters say idea, and so does the How to drawer.
   */
  ideaWords: boolean;
  /** Organisations share connections (isConnectorsSharingEnabled(), from the server), for the How to drawer. */
  sharing: boolean;
  /** Owners bring in and move out brands (isOrganisationJoinEnabled(), from the server), for the How to drawer. */
  join: boolean;
  /** Work is on (isWorkEnabled(), from the server), for the How to drawer. */
  work: boolean;
  /** Vizzy has its Work tools (isWorkVizzyEnabled(), from the server): the Ask Vizzy panel offers Work's starters there. */
  workVizzy: boolean;
  /** A task opens in place on Work's list (isWorkQuickEditEnabled(), from the server), for the How to drawer. */
  workQuickEdit: boolean;
  /** Work keys are on (isWorkKeysEnabled(), from the server), for the How to drawer. */
  workKeys: boolean;
  /** Work's delivery line is on (isWorkDeliveryEnabled(), from the server), for the How to drawer. */
  workDelivery: boolean;
  /** The Mailchimp row on Settings › Connections is on (isMailchimpConnectEnabled(), from the server), for the How to drawer. */
  mailchimpConnect: boolean;
  /** Work asks for the signals coding sessions leave (WORK_SIGNALS_ENABLED): the How to drawer's help says so. */
  workSignals: boolean;
  /** Work learns how each repo ships (isWorkShipPathEnabled(), from the server), for the How to drawer. */
  workShipPath: boolean;
  /** A brand keeps rules for its coding agents (isWorkRulesEnabled(), from the server), for the How to drawer. */
  workRules: boolean;
  /** Writers follow a brand's skills too (isBrandSkillsWritersEnabled(), from the server), for the How to drawer. */
  skillsWriters: boolean;
  /** LinkedIn posts can have a carousel (isCarouselsEnabled(), from the server), for the How to drawer. */
  carousels: boolean;
  /** Vizzy can make carousels for this brand from the chat (mayMakeCarousels, from the server). */
  vizzyCarousels: boolean;
  /** Press releases can be written (isPressReleasesEnabled(), from the server), for the How to drawer. */
  pressReleases: boolean;
  /** Rules are suggested from recorded chats too (isWorkSessionLearningEnabled(), from the server), for the How to drawer. */
  workSessionLearning: boolean;
  /** Your figures is on (isBrandFiguresEnabled(), from the server), for the How to drawer. */
  brandFigures: boolean;
  /** A key can open Sites too (isSitesMcpEnabled(), from the server), for the How to drawer. */
  sitesKeys: boolean;
  /** Build in your editor sets up Claude Code, Grok Build and VS Code too (isSitesMoreEditorsEnabled(), from the server), for the How to drawer. */
  moreEditors: boolean;
  /** Apps can sign in with YouGrow, and Work keys lists them (isMcpSignInEnabled(), from the server), for the How to drawer. */
  mcpSignIn: boolean;
  /** An editor saves the page it built to YouGrow (isSitesHostingEnabled(), from the server), for the How to drawer. */
  sitesHosting: boolean;
  /** What the help says about app builders (buildersHelp(), from the server), for the How to drawer. */
  builders: BuildersHelp;
  /** Founders make a brand of their own with a link (isSignupLinksEnabled(), from the server), for the How to drawer. */
  signupLinks: boolean;
  /** A founder's sentence becomes their first idea (isIdeaStartEnabled(), from the server), for the How to drawer. */
  ideaStart: boolean;
  /** An idea says what it is in five lines (isIdeaOfferEnabled(), from the server), for the How to drawer. */
  ideaOffer: boolean;
  /** What people do after they join an idea, and their answers, are counted (isIdeaSignalsEnabled(), from the server), for the How to drawer. */
  ideaSignals: boolean;
  /** Vizzy gets to know a new brand on the welcome (isOnboardingEnabled(), from the server), for the How to drawer. */
  onboarding: boolean;
  /** Talk with Vizzy by voice on the welcome (isOnboardingVoiceEnabled(), from the server), for the How to drawer. */
  onboardingVoice: boolean;
  /** Settings › History (isSettingsHistoryEnabled(), from the server), for the How to drawer. */
  settingsHistory: boolean;
  /** Home's Your next action is a card Vizzy writes (isNextActionCardEnabled(), from the server), for the How to drawer. */
  nextActionCard: boolean;
  /** The learning loops count what YouGrow makes, across brands too (isLoopsEnabled(), from the server), for the How to drawer. */
  loops: boolean;
  /** Image style versions, the image looks YouGrow learns (isImageStyleVersionsOn(), from the server), for the How to drawer. */
  imageVersions: boolean;
  /** Agent record: Review lists Vizzy's styles and notes (isAgentRecordEnabled(), from the server), for the How to drawer. */
  agentRecord: boolean;
  /** Deck versions in the agent record (isAgentRecordDecksEnabled(), from the server), for the How to drawer. */
  agentRecordDecks: boolean;
  /** Readers per language and one language list (isLanguageReadersEnabled(), from the server), for the How to drawer. */
  languageReaders: boolean;
  /** Follow-ups from the investor and funding board in Review (isRaiseFollowupsEnabled(), from the server), for the How to drawer. */
  raiseFollowUps: boolean;
  /** The Raise kit is on, so brand search finds decks (isRaiseKitEnabled(), from the server), for the How to drawer. */
  raiseKit: boolean;
  /** Real numbers in Raise kit decks (isRaiseNumbersEnabled(), from the server), for the How to drawer. */
  raiseNumbers: boolean;
  /** Admins can save a deck version to Google Slides (RAISE_SLIDES_EXPORT_ENABLED): the Raise kit how-to says how. */
  slidesExport: boolean;
  /** A deck in one of the brand's languages (RAISE_DECK_LANGUAGES_ENABLED): the Raise kit and Languages how-tos say so. */
  deckLanguages: boolean;
  /** A deck's 1 and 3 minute pitch scripts (RAISE_SCRIPTS_ENABLED): the Raise kit how-to says how. */
  pitchScripts: boolean;
  /** Admins paste a list on People (isPasteEnabled(), from the server), for the How to drawer. */
  paste: boolean;
  /** A list can be pasted into Ask Vizzy too (isVizzyPasteEnabled(), from the server), for the How to drawer. */
  vizzyPaste: boolean;
  /** Lists and boards on People (isListsEnabled(), from the server), for the How to drawer. */
  lists: boolean;
  /** Vizzy drafts lists and proposes entries (isListsVizzyEnabled(), from the server), for the How to drawer. */
  listsVizzy: boolean;
  pasteKeepAll: boolean;
  /** Paste shows what goes where (isPasteColumnCheckEnabled(), from the server), for the How to drawer. */
  pasteColumnCheck: boolean;
  /** Journey emails in each reader's language (isAssetTranslationsEnabled(), from the server), for the How to drawer. */
  assetTranslations: boolean;
  /** Articles and launch pages at their own address per language (isPageLanguagesEnabled(), from the server), for the How to drawer. */
  pageLanguages: boolean;
  /** The days a Vizzy chat is kept (vizzyChatExpiryDays(), from the server; null while chat expiry is off), for the How to drawer. */
  vizzyChatDays: number | null;
  /** Each Vizzy chat turn is counted by Vizzy's version (isVizzyTraceEnabled(), from the server), for the How to drawer. */
  vizzyTrace: boolean;
  /** Which ids each article draft and Vizzy answer used are kept (isStampInputsEnabled(), from the server), for the How to drawer. */
  stampInputs: boolean;
  /** The weekly retro writes into one organisation's Work for the people who run the copy (isLoopsRetroOn(), from the server), for the How to drawer. */
  loopsRetro: boolean;
  /** What this copy learns and keeps (learningHelpProps(), from the server), for the How to drawer. */
  learning: LearningHelpProps;
  /**
   * Hear about each draft Vizzy saves in this chat (returns the unsubscribe), so a page whose
   * data isn't the server's render (the journey editor, a person's page, a deck) can reload it.
   * Null unless the layout passes `journeyInContext`, `personInContext` or `raiseInContext`.
   */
  onCanvasSaved: ((listener: (card: CanvasCardData) => void) => () => void) | null;
}

const ShellContext = createContext<Shell | null>(null);

/** Nothing is learned or kept, until the server says so. */
const NO_LEARNING: LearningHelpProps = {};

/** No app builder is on, until the server says so. */
const NO_BUILDERS: BuildersHelp = {};

/** The nav v2 phase 2 shell, or null outside it (the chat then runs on its own). */
export function useShell(): Shell | null {
  return useContext(ShellContext);
}

/** On Home, Vizzy is the page itself, so the side panel stays closed there. */
export function isHome(pathname: string): boolean {
  return pathname === "/admin";
}

function focusHomeChat() {
  document.querySelector<HTMLTextAreaElement>("[data-vizzy-input]")?.focus();
}

/**
 * Nav v2 phase 2: holds Vizzy's conversation across pages (the layout persists
 * while the page changes), the panel and ⌘K state, and the two shortcuts. The
 * layout keys it by brand, so switching brand starts a fresh conversation.
 *
 * With `journeyInContext` (journey styles on and an admin, from the server), the chat also names
 * the lifecycle journey in view, and pages can hear about the drafts Vizzy saves (onCanvasSaved).
 */
export function ShellProvider({
  names,
  journeyInContext = false,
  personInContext = false,
  raiseInContext = false,
  personBrief = false,
  people = false,
  fields = false,
  fieldFilters = false,
  addPerson = false,
  timeline = false,
  vizzyFields = false,
  vizzyTextFields = false,
  vizzyCompanies = false,
  vizzyAddPerson = false,
  consentRecord = false,
  personFirm = false,
  consentCheck = false,
  consentWording = false,
  linkTags = false,
  brandResult = false,
  siteActions = false,
  deckLooks = false,
  lookResults = false,
  roomChat = false,
  roomQuestions = false,
  roomVizzy = false,
  vizzySites = false,
  sitesFullEditor = false,
  sitesCanvas = false,
  vizzySizes = false,
  roomDrive = false,
  roomViews = false,
  roomStory = false,
  roomPath = false,
  sendCheck = false,
  roomViewsPerson = false,
  raiseCapTable = false,
  applicationsCapTable = false,
  knowledgeDrive = false,
  findInvestors = false,
  foundFirms = false,
  raiseBrief = false,
  pickSheet = false,
  staleIntros = false,
  followUpDrafts = false,
  applicationsVizzy = false,
  views = false,
  catalogHistory = false,
  connectorsChat = false,
  connectorsCollect = false,
  connectorsSearchText = false,
  connectorSignals = false,
  aiAnswers = false,
  brandMapScale = false,
  planActions = false,
  searchFamily = false,
  ideas = false,
  ideaWords = false,
  watch = false,
  sharing = false,
  join = false,
  work = false,
  workVizzy = false,
  workQuickEdit = false,
  workKeys = false,
  workDelivery = false,
  mailchimpConnect = false,
  workSignals = false,
  workShipPath = false,
  workRules = false,
  skillsWriters = false,
  carousels = false,
  vizzyCarousels = false,
  pressReleases = false,
  workSessionLearning = false,
  brandFigures = false,
  sitesKeys = false,
  moreEditors = false,
  mcpSignIn = false,
  sitesHosting = false,
  builders = NO_BUILDERS,
  signupLinks = false,
  ideaStart = false,
  ideaOffer = false,
  ideaSignals = false,
  onboarding = false,
  onboardingVoice = false,
  settingsHistory = false,
  nextActionCard = false,
  loops = false,
  imageVersions = false,
  agentRecord = false,
  agentRecordDecks = false,
  languageReaders = false,
  raiseFollowUps = false,
  raiseKit = false,
  raiseNumbers = false,
  slidesExport = false,
  deckLanguages = false,
  pitchScripts = false,
  paste = false,
  vizzyPaste = false,
  lists = false,
  listsVizzy = false,
  pasteKeepAll = false,
  pasteColumnCheck = false,
  assetTranslations = false,
  pageLanguages = false,
  vizzyChatDays = null,
  vizzyTrace = false,
  stampInputs = false,
  loopsRetro = false,
  learning = NO_LEARNING,
  children,
}: {
  names: CrumbNames;
  journeyInContext?: boolean;
  /**
   * Vizzy can read one person's situation (LIFECYCLE_PERSON_BRIEF) or their fields
   * (AUDIENCE_VIZZY_FIELDS_ENABLED), from the server: the chat names the person in view.
   */
  personInContext?: boolean;
  /** Vizzy can work on decks (isVizzyRaiseEnabled(), from the server): the chat names the deck in view. */
  raiseInContext?: boolean;
  /** The brief is on (isPersonBriefEnabled(), from the server): the panel offers the situation's starters. */
  personBrief?: boolean;
  /** Audience is called People (isPeopleNameEnabled(), from the server): the page label Vizzy gets follows the crumbs. */
  people?: boolean;
  /** Fields are on (isFieldsEnabled(), from the server): the How to drawer shows their help sections. */
  fields?: boolean;
  /** Field filters are on (isFieldFiltersEnabled(), from the server): the How to drawer shows their help. */
  fieldFilters?: boolean;
  /** New person is on (isAddPersonEnabled(), from the server): the How to drawer shows its help. */
  addPerson?: boolean;
  /** The timeline is on (isTimelineEnabled(), from the server): the How to drawer shows its help. */
  timeline?: boolean;
  /** Vizzy's field suggestions are on (isVizzyFieldsEnabled(), from the server): the How to drawer shows their help. */
  vizzyFields?: boolean;
  /** Vizzy's text fields are on (isVizzyTextFieldsEnabled(), from the server): the How to drawer explains the opt-in. */
  vizzyTextFields?: boolean;
  /** Vizzy reads Companies fields (isVizzyCompanyFieldsEnabled(), from the server): the How to drawer says so. */
  vizzyCompanies?: boolean;
  /** Vizzy's New person drafts are on (isVizzyAddPersonEnabled(), from the server): the How to drawer shows their help. */
  vizzyAddPerson?: boolean;
  /** Consent in one place is on (isConsentRecordEnabled(), from the server): the How to drawer shows its help. */
  consentRecord?: boolean;
  /** The firm on a person's page is on (isPersonFirmPanelEnabled(), from the server): the How to drawer says so. */
  personFirm?: boolean;
  /** Every send asks the consent record (isConsentCheckEnabled(), from the server): the How to drawer says so. */
  consentCheck?: boolean;
  /** What people agree to is on (isConsentWordingEnabled(), from the server): the How to drawer says so. */
  consentWording?: boolean;
  /** A brand can have its links tagged (isLinkTagsEnabled(), from the server): the writing and email sending help say so. */
  linkTags?: boolean;
  /** A brand picks its one number (isBrandResultEnabled(), from the server): the writing and brand map help say where. */
  brandResult?: boolean;
  /** That number can be something done on the brand's site (isGa4ActionsEnabled(), from the server): See what moved says how. */
  siteActions?: boolean;
  /** More deck looks are on (isRaiseDeckLooksEnabled(), from the server): the How to drawer lists them. */
  deckLooks?: boolean;
  /** Which looks land is on (isRaiseLookResultsEnabled(), from the server): the How to drawer says so. */
  lookResults?: boolean;
  /** Ask the room is on (isRoomChatEnabled(), from the server): the How to drawer's room pages name it. */
  roomChat?: boolean;
  roomQuestions?: boolean;
  /** Vizzy reads the data room and suggests changes (isRaiseRoomVizzyEnabled(), from the server): the data room's help says so. */
  roomVizzy?: boolean;
  /** Vizzy writes idea pages (isVizzySitesEnabled(), from the server): an open page editor hears Vizzy's drafts. */
  vizzySites?: boolean;
  /** Idea pages are arranged in the full editor (isSitesFullEditorEnabled(), from the server): Make a page's help says how. */
  sitesFullEditor?: boolean;
  /** The page canvas (isSitesCanvasEnabled(), from the server): Vizzy's page cards open it. */
  sitesCanvas?: boolean;
  /** The Ask Vizzy panel can be made wider (isVizzyPanelSizesEnabled(), from the server). */
  vizzySizes?: boolean;
  /** Pick from Drive in the data room (isRoomDriveEnabled(), from the server): the data room's and Connected data's help say so. */
  roomDrive?: boolean;
  /** Who opened the data room's Papermark links (isRoomViewsEnabled(), from the server): the data room's and Send the room's help say so. */
  roomViews?: boolean;
  /** Your story on the investor's room page (isRoomStoryEnabled(), from the server): the data room's, Send the room's and Ask the room's help say so. */
  roomStory?: boolean;
  /** Get your room ready on Raise kit (isRoomPathEnabled(), from the server): Raise kit's help says so. */
  roomPath?: boolean;
  /** Before you send on Raise kit (isSendCheckEnabled(), from the server): Raise kit's help says so. */
  sendCheck?: boolean;
  /** A person's page names the Papermark items they opened (isRaiseRoomLinksEnabled() and isRoomViewsPeopleEnabled(), from the server): the data room's help says so. */
  roomViewsPerson?: boolean;
  /** The cap table in the Raise kit (isRaiseCapTableEnabled(), from the server): the data room's and application drafts' help say so. */
  raiseCapTable?: boolean;
  /** The cap table's figures in application answers (isApplicationsCapTableEnabled(), from the server): the data room's help links to them. */
  applicationsCapTable?: boolean;
  /** Google Drive files in a programme's Knowledge (isKnowledgeDriveEnabled(), from the server): the knowledge and Connected data help say so. */
  knowledgeDrive?: boolean;
  /** Admins find investors through a connected tool (isConnectorInvestorsEnabled(), from the server): Connected data's help lists the tools that do it. */
  findInvestors?: boolean;
  /** The board adds a person at each firm found that way (isFoundFirmsEnabled(), from the server): Investors and funding's help says how. */
  foundFirms?: boolean;
  /** Find investors has its own page (isRaiseBriefEnabled(), from the server): Investors and funding's help says how it works. */
  raiseBrief?: boolean;
  /** An admin picks a Google Sheet there (isPickSheetEnabled(), from the server): Paste a list's help says how. */
  pickSheet?: boolean;
  /** An intro that says a number its deck has changed since is pointed out (isStaleIntrosEnabled(), from the server): Investor intros' help says so. */
  staleIntros?: boolean;
  followUpDrafts?: boolean;
  /** Vizzy answers an application's questions (isVizzyRaiseApplicationsEnabled(), from the server): the applications help says so. */
  applicationsVizzy?: boolean;
  /** Views on People are on (isViewsEnabled(), from the server): the How to drawer shows their help. */
  views?: boolean;
  /** Catalog history is on (isCatalogHistoryEnabled(), from the server): the How to drawer shows its help. */
  catalogHistory?: boolean;
  /** Vizzy reads connected data (isConnectorsChatEnabled(), from the server): the How to drawer says so. */
  connectorsChat?: boolean;
  /** Connected data is collected daily (isConnectorsCollectEnabled(), from the server): the How to drawer says so. */
  connectorsCollect?: boolean;
  /** Search Console's searches are in brand search (isConnectorsSearchTextEnabled(), from the server): the How to drawer says so. */
  connectorsSearchText?: boolean;
  /** Collected numbers suggest what to write (isConnectorSignalsEnabled(), from the server): the How to drawer says so. */
  connectorSignals?: boolean;
  /** Next up weighs AI answers (isAiAnswersPlanningEnabled(), from the server): the How to drawer says so. */
  aiAnswers?: boolean;
  /** The brand map is kept at any size (isBrandMapScaleEnabled(), from the server): the How to drawer says where proposals wait. */
  brandMapScale?: boolean;
  /** The Content plan has its own tab with a button on each entry (isContentPlanActionsEnabled(), from the server): the How to drawer says so. */
  planActions?: boolean;
  /** The brand map family is in brand search (isSearchFamilyIndexEnabled(), from the server): the How to drawer says what search covers. */
  searchFamily?: boolean;
  /** Launches are ideas (isIdeasEnabled(), from the server): the How to drawer shows their help sections. */
  ideas?: boolean;
  /** Launches are called Ideas (isIdeaWordsEnabled(), from the server): the page label Vizzy gets follows the crumbs. */
  ideaWords?: boolean;
  /** Publishers are on (isPublishersEnabled(), from the server): the page label reads Brand › Who we watch, as the crumbs do. */
  watch?: boolean;
  /** Organisations share connections (isConnectorsSharingEnabled(), from the server): the How to drawer says so. */
  sharing?: boolean;
  /** Owners bring in and move out brands (isOrganisationJoinEnabled(), from the server): the How to drawer says so. */
  join?: boolean;
  /** Work is on (isWorkEnabled(), from the server): the How to drawer can show its help. */
  work?: boolean;
  /** Vizzy has its Work tools (isWorkVizzyEnabled(), from the server): the panel offers Work's starters on Work. */
  workVizzy?: boolean;
  /** A task opens in place on Work's list (isWorkQuickEditEnabled(), from the server): the How to drawer says how. */
  workQuickEdit?: boolean;
  /** Work keys are on (isWorkKeysEnabled(), from the server): the How to drawer says so. */
  workKeys?: boolean;
  /** Work's delivery line is on (isWorkDeliveryEnabled(), from the server): the How to drawer says so. */
  workDelivery?: boolean;
  /** The Mailchimp row on Settings › Connections is on (isMailchimpConnectEnabled(), from the server): the How to drawer says so. */
  mailchimpConnect?: boolean;
  workSignals?: boolean;
  workShipPath?: boolean;
  workRules?: boolean;
  skillsWriters?: boolean;
  carousels?: boolean;
  vizzyCarousels?: boolean;
  pressReleases?: boolean;
  workSessionLearning?: boolean;
  brandFigures?: boolean;
  /** A key can open Sites too (isSitesMcpEnabled(), from the server): the How to drawer says so. */
  sitesKeys?: boolean;
  /** Build in your editor sets up Claude Code, Grok Build and VS Code too (isSitesMoreEditorsEnabled(), from the server): the How to drawer says so. */
  moreEditors?: boolean;
  /** Apps can sign in with YouGrow, and Work keys lists them (isMcpSignInEnabled(), from the server): the How to drawer says so. */
  mcpSignIn?: boolean;
  /** An editor saves the page it built to YouGrow (isSitesHostingEnabled(), from the server): the How to drawer says so. */
  sitesHosting?: boolean;
  /** What the help says about app builders (buildersHelp(), from the server): the How to drawer says so. */
  builders?: BuildersHelp;
  /** Founders make a brand of their own with a link (isSignupLinksEnabled(), from the server): the How to drawer says so. */
  signupLinks?: boolean;
  /** A founder's sentence becomes their first idea (isIdeaStartEnabled(), from the server): the How to drawer says so. */
  ideaStart?: boolean;
  ideaOffer?: boolean;
  ideaSignals?: boolean;
  /** Vizzy gets to know a new brand on the welcome (isOnboardingEnabled(), from the server): the How to drawer says so. */
  onboarding?: boolean;
  /** Talk with Vizzy by voice on the welcome (isOnboardingVoiceEnabled(), from the server): the How to drawer says so. */
  onboardingVoice?: boolean;
  /** Settings › History (isSettingsHistoryEnabled(), from the server): the How to drawer says so. */
  settingsHistory?: boolean;
  /** Home's Your next action is a card Vizzy writes (isNextActionCardEnabled(), from the server): the How to drawer says so. */
  nextActionCard?: boolean;
  /** The learning loops count what YouGrow makes, across brands too (isLoopsEnabled(), from the server): the How to drawer says so. */
  loops?: boolean;
  /** Image style versions (isImageStyleVersionsOn(), from the server): the How to drawer explains the image looks only then. */
  imageVersions?: boolean;
  /** Agent record: Review lists Vizzy's styles and notes (isAgentRecordEnabled(), from the server): the How to drawer says so. */
  agentRecord?: boolean;
  /** Deck versions in the agent record (isAgentRecordDecksEnabled(), from the server): the How to drawer says so. */
  agentRecordDecks?: boolean;
  /** Readers per language and one language list (isLanguageReadersEnabled(), from the server): the How to drawer says so. */
  languageReaders?: boolean;
  /** Follow-ups from the investor and funding board in Review (isRaiseFollowupsEnabled(), from the server): the How to drawer says so. */
  raiseFollowUps?: boolean;
  /** The Raise kit is on, so brand search finds decks (isRaiseKitEnabled(), from the server): the How to drawer says so. */
  raiseKit?: boolean;
  /** Real numbers in Raise kit decks (isRaiseNumbersEnabled(), from the server): the How to drawer says so. */
  raiseNumbers?: boolean;
  slidesExport?: boolean;
  /** Decks in the brand's languages (isRaiseDeckLanguagesEnabled(), from the server): the How to drawer says so. */
  deckLanguages?: boolean;
  /** A deck's pitch scripts (isRaiseScriptsEnabled(), from the server): the How to drawer says so. */
  pitchScripts?: boolean;
  /** Admins paste a list on People (isPasteEnabled(), from the server): the How to drawer says so. */
  paste?: boolean;
  /** A list can be pasted into Ask Vizzy too (isVizzyPasteEnabled(), from the server): the How to drawer says so. */
  vizzyPaste?: boolean;
  /** Lists and boards on People (isListsEnabled(), from the server): the How to drawer says so. */
  lists?: boolean;
  /** Vizzy drafts lists and proposes entries (isListsVizzyEnabled(), from the server): the How to drawer says so. */
  listsVizzy?: boolean;
  /** Paste keeps every column (PASTE_KEEP_ALL_ENABLED), for the How to drawer. */
  pasteKeepAll?: boolean;
  /** Paste shows what goes where (PASTE_COLUMN_CHECK_ENABLED), for the How to drawer. */
  pasteColumnCheck?: boolean;
  /** Journey emails in each reader's language (isAssetTranslationsEnabled(), from the server): the How to drawer says so. */
  assetTranslations?: boolean;
  /** Articles and launch pages at their own address per language (isPageLanguagesEnabled(), from the server): the How to drawer says so. */
  pageLanguages?: boolean;
  /** The days a Vizzy chat is kept (vizzyChatExpiryDays(), from the server; null while chat expiry is off): the How to drawer says so. */
  vizzyChatDays?: number | null;
  /** Each Vizzy chat turn is counted by Vizzy's version (isVizzyTraceEnabled(), from the server): the How to drawer says so. */
  vizzyTrace?: boolean;
  /** Which ids each article draft and Vizzy answer used are kept (isStampInputsEnabled(), from the server): the How to drawer says so. */
  stampInputs?: boolean;
  /** The weekly retro writes into one organisation's Work for the people who run the copy (isLoopsRetroOn(), from the server): the How to drawer says so. */
  loopsRetro?: boolean;
  /** What this copy learns and keeps (learningHelpProps(), from the server): the How to drawer says so. */
  learning?: LearningHelpProps;
  children: ReactNode;
}) {
  const pathname = usePathname() ?? "/admin";
  const page = vizzyPageLabel(
    breadcrumbsFor(pathname, names, {
      phase3: isNavV2Phase3Enabled(),
      insights: isInsightsHubEnabled(),
      plans: isPlansUiEnabled(),
      people,
      ideas: ideaWords,
      watch,
    }),
  );
  const router = useRouter();
  // Made once, so a page's subscription outlives re-renders.
  const [saved] = useState(cardListeners);
  const chat = useDashboardChat({
    // The page, the launch in view, the programme / plan (nav v2 phase 4) and, with
    // journeyInContext, the lifecycle journey in view, for Vizzy's tools.
    context: shellChatContext(pathname, page, { phase4: isNavV2Phase4Enabled(), journeyInContext, personInContext, raiseInContext }),
    // When Vizzy saves a draft of the page you're on, show its version.
    onCanvasSaved: (card) => {
      if (card.url.split("?")[0] === pathname) router.refresh();
      if (pageHearsCard(card, journeyInContext || personInContext || raiseInContext)) saved.emit(card);
    },
  });
  const [vizzyOpen, setVizzyOpen] = useState(false);
  const [vizzySize, setVizzySize] = useVizzySize(vizzySizes, pathname);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const { sendMessage } = chat;

  const toggleVizzy = useCallback(() => {
    if (isHome(pathname)) focusHomeChat();
    else setVizzyOpen((open) => !open);
  }, [pathname]);

  const ask = useCallback(
    (text: string) => {
      if (!isHome(pathname)) setVizzyOpen(true);
      void sendMessage(text);
    },
    [pathname, sendMessage],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const key = e.key.toLowerCase();
      // Ctrl+K / Ctrl+J are browser shortcuts on Windows and Linux: take them over.
      if (key === "k") {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      } else if (key === "j") {
        e.preventDefault();
        toggleVizzy();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleVizzy]);

  const value = useMemo<Shell>(
    () => ({
      chat,
      page,
      vizzyOpen,
      setVizzyOpen,
      toggleVizzy,
      paletteOpen,
      setPaletteOpen,
      ask,
      personInContext,
      personBrief,
      people,
      fields,
      fieldFilters,
      addPerson,
      timeline,
      vizzyFields,
      vizzyTextFields,
      vizzyCompanies,
      vizzyAddPerson,
      consentRecord,
      personFirm,
      consentCheck,
      consentWording,
      linkTags,
      brandResult,
      siteActions,
      deckLooks,
      lookResults,
      roomChat,
      roomQuestions,
      roomVizzy,
      roomDrive,
      roomViews,
      roomStory,
      roomPath,
      sendCheck,
      roomViewsPerson,
      raiseCapTable,
      applicationsCapTable,
      knowledgeDrive,
      findInvestors,
      foundFirms,
      raiseBrief,
      pickSheet,
      staleIntros,
      followUpDrafts,
      applicationsVizzy,
      vizzySites,
      sitesFullEditor,
      sitesCanvas,
      vizzySizes,
      vizzySize,
      setVizzySize,
      views,
      catalogHistory,
      connectorsChat,
      connectorsCollect,
      connectorsSearchText,
      connectorSignals,
      aiAnswers,
      brandMapScale,
      planActions,
      searchFamily,
      ideas,
      ideaWords,
      sharing,
      join,
      work,
      workVizzy,
      workQuickEdit,
      workKeys,
      workDelivery,
      mailchimpConnect,
      workSignals,
      workShipPath,
      workRules,
      skillsWriters,
      carousels,
      vizzyCarousels,
      pressReleases,
      workSessionLearning,
      brandFigures,
      sitesKeys,
      moreEditors,
      mcpSignIn,
      sitesHosting,
      builders,
      signupLinks,
      ideaStart,
      ideaOffer,
      ideaSignals,
      onboarding,
      onboardingVoice,
      settingsHistory,
      nextActionCard,
      loops,
      imageVersions,
      agentRecord,
      agentRecordDecks,
      languageReaders,
      raiseFollowUps,
      raiseKit,
      raiseNumbers,
      slidesExport,
      deckLanguages,
      pitchScripts,
      paste,
      vizzyPaste,
      lists,
      listsVizzy,
      pasteKeepAll,
      pasteColumnCheck,
      assetTranslations,
      pageLanguages,
      vizzyChatDays,
      vizzyTrace,
      stampInputs,
      loopsRetro,
      learning,
      // With Vizzy and the data room on, the Room tab hears its suggestions on any page.
      onCanvasSaved: journeyInContext || personInContext || raiseInContext || roomVizzy || vizzySites || vizzyCarousels ? saved.add : null,
    }),
    [chat, page, vizzyOpen, toggleVizzy, paletteOpen, ask, journeyInContext, personInContext, raiseInContext, vizzySites, sitesFullEditor, sitesCanvas, vizzySizes, vizzySize, setVizzySize, personBrief, people, fields, fieldFilters, addPerson, timeline, vizzyFields, vizzyTextFields, vizzyCompanies, vizzyAddPerson, consentRecord, personFirm, deckLooks, lookResults, roomChat, roomQuestions, roomVizzy, roomDrive, roomViews, roomStory, roomPath, sendCheck, roomViewsPerson, raiseCapTable, applicationsCapTable, knowledgeDrive, findInvestors, foundFirms, staleIntros, followUpDrafts, applicationsVizzy, views, catalogHistory, connectorsChat, connectorsCollect, connectorsSearchText, connectorSignals, aiAnswers, brandMapScale, planActions, searchFamily, ideas, ideaWords, sharing, join, onboarding, onboardingVoice, settingsHistory, nextActionCard, loops, imageVersions, agentRecord, agentRecordDecks, languageReaders, raiseFollowUps, raiseKit, raiseNumbers, slidesExport, deckLanguages, pitchScripts, paste, vizzyPaste, lists, listsVizzy, pasteKeepAll, pasteColumnCheck, assetTranslations, pageLanguages, vizzyChatDays, vizzyTrace, stampInputs, loopsRetro, learning, saved, work, workVizzy, workQuickEdit, workKeys, workDelivery, mailchimpConnect, workSignals, workShipPath, workRules, skillsWriters, carousels, vizzyCarousels, pressReleases, workSessionLearning, brandFigures, sitesKeys, moreEditors, mcpSignIn, sitesHosting, builders, consentCheck, consentWording, linkTags, brandResult, siteActions, signupLinks, ideaStart, ideaOffer, raiseBrief, pickSheet, ideaSignals],
  );
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}
