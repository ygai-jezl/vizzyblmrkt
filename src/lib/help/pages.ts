import { isSiteSignupsEnabled } from "@/lib/waitlist/siteFlags";
import { publishesPages } from "@/lib/sites/built/hosts";
import { isSitesEditorDoorEnabled, isSitesEditorEnabled, isSitesLooksEnabled, isSitesMoreEditorsEnabled, isSitesPagesEnabled, isSitesPanelEnabled } from "@/lib/sites/flags";
import { isOneViewEnabled, isPeopleNameEnabled } from "@/lib/audience/flags";
import { isFieldsEnabled } from "@/lib/audience/peopleFlags";
import { isSearchUiEnabled } from "@/lib/search/flags";
import { isOrganisationJoinEnabled, isPlansUiEnabled } from "@/lib/plans/flags";
import { isConnectorsScreenEnabled, isConnectorsSharingEnabled } from "@/lib/connectors/flags";
import { isPasswordSigninAvailable, isSignupLinksEnabled } from "@/lib/auth/flags";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { isImageStyleVersionsOn } from "@/lib/content/imageStyle/flags";
import { isLoopsEnabled, isLoopsRetroOn } from "@/lib/loops/flags";
import { isSettingsHistoryEnabled } from "@/lib/settings/flags";
import { isContentLanguageEnabled } from "@/lib/i18n/flags";
import { isMcpSignInEnabled, isWorkEnabled, isWorkKeysEnabled } from "@/lib/work/flags";
import { isRaisePipelineEnabled } from "@/lib/raise/pipeline/flags";
import { isRaiseKitEnabled } from "@/lib/raise/docs/flags";
import { isRaiseUpdatesEnabled } from "@/lib/raise/updates/flags";
import { isRaiseReasonsEnabled } from "@/lib/raise/said/flags";
import { isRaiseShortlistEnabled } from "@/lib/raise/shortlist/flags";
import { isRaiseRoomEnabled, isRaiseRoomLinksEnabled } from "@/lib/raise/room/flags";
import { isRaiseApplicationsEnabled } from "@/lib/raise/applications/flags";
import { isRoomChatEnabled } from "@/lib/raise/room/chat/flags";
import { isPasteEnabled } from "@/lib/crm/paste/flags";
import { isListsEnabled } from "@/lib/lists/flags";
import type { BuilderFlags } from "@/lib/connect/builders";
import { isBase44ConnectEnabled, isLovableConnectEnabled, isN8nConnectEnabled } from "@/lib/connect/flags";
import { isWhatsNewEnabled } from "@/lib/whatsNew/flags";
import { isBrandSkillsEnabled } from "@/lib/brandSkills/flags";
import { isCarouselsEnabled } from "@/lib/carousel/flags";
import { isPressReleasesEnabled } from "@/lib/pressReleases/flags";
import { isShowProductOn } from "@/lib/productScreens/flags";
import { isBrandResultEnabled } from "@/lib/results/flags";

/**
 * The /help pages, in reading order: one list for the help navigation, the
 * Markdown copies (`<path>.md`), /help/llms.txt, the in-app How to drawer and
 * Vizzy. Each page explains one part of setting up, in the order it's done.
 */

export type HelpGroup = "start" | "ready" | "launch" | "grow" | "product" | "retain" | "fix";

export interface HelpPage {
  /** "" for the Get set up page. */
  slug: string;
  path: string;
  /** The navigation label. */
  label: string;
  group: HelpGroup;
  /** One line for llms.txt and search. */
  summary: string;
  /**
   * A page about a switched-off feature: listed and served only while its switch is on.
   * The switches are read on the server, so client lists (⌘K) leave these pages out.
   */
  onlyWhen?: "site_signups" | "sites" | "sites_pages" | "sites_looks" | "sites_editor" | "editor_door" | "more_editors" | "audience_one_view" | "search" | "plans" | "connectors" | "sharing" | "join" | "password_signin" | "settings_history" | "content_language" | "work" | "work_keys" | "raise_pipeline" | "raise_kit" | "raise_updates" | "raise_reasons" | "raise_shortlist" | "raise_room" | "raise_room_links" | "raise_applications" | "room_chat" | "paste" | "learning" | "loops_retro" | "lists" | "base44" | "lovable" | "n8n" | "whats_new" | "brand_skills" | "mcp_sign_in" | "sites_publishing" | "brand_result" | "signup_links" | "carousels" | "show_product" | "press_releases";
}

/** What this copy learns and keeps, each a server switch: the drawer gets them from the admin shell together (learningHelpProps() in ./learning.ts). */
export interface LearningHelpProps {
  /** Vizzy learns from the investor intros a team changes (isIntroLearningOn()). */
  introLearning?: boolean;
  /** Vizzy learns from the article drafts a team changes (isArticleLearningOn()). */
  articleLearning?: boolean;
  /** Vizzy learns from the What's new lines a team changes (isWhatsNewLearningOn()). */
  whatsNewLearning?: boolean;
  /** Vizzy learns from the Work drafts a team changes (isWorkDraftLearningOn()). */
  workLearning?: boolean;
  /** Vizzy learns from the decisions it drafted where a team chose another option (isWorkDecisionLearningOn()). */
  decisionLearning?: boolean;
  /** Vizzy learns from the angles a team turns down or changes (isAngleLearningOn()). */
  angleLearning?: boolean;
  /** Vizzy learns from the pull requests a team ticks (isWhatsNewPicksLearningOn()). */
  whatsNewPicksLearning?: boolean;
  /** Work suggests the kind of win a team keeps setting (isWorkKindLearningOn()). */
  kindLearning?: boolean;
  /** Image style offers the style a team keeps picking for a channel (isImagePicksLearningOn()). */
  imagePicks?: boolean;
  /** A note a team takes out of 2 articles rests (isNotesRemovedRestOn()). */
  notesRemovedRest?: boolean;
  /** Review lists the journey emails whose AI lines a team keeps turning down (isLinesTurnedDownOn()). */
  linesTurnedDown?: boolean;
  /** Review offers how big a number a suggestion from Search Console needs (isSignalCutoffLearningEnabled()). */
  signalCutoffs?: boolean;
  /** The Refresh clock offers to move a reason to look soon (isRefreshReasonLearningEnabled()). */
  refreshReasons?: boolean;
  /** The investor board has a brand's own Quiet after, and offers a longer one (isInvestorQuietLearningEnabled()). */
  quietAfter?: boolean;
  /** AI drafts are kept beside the version a team used (isAiDraftsKeptEnabled()). */
  draftsKept?: boolean;
  /** Suggestions are kept beside what a team chose (isPicksKeptEnabled()). */
  picksKept?: boolean;
  /** What came of what YouGrow's fixed rules decided is kept (isRuleResultsKeptEnabled()). */
  resultsKept?: boolean;
}

/** What the help says about app builders, each a server switch: the drawer gets them from the admin shell together (buildersHelp() in ./builders.ts). */
export interface BuildersHelp {
  /** Which builders are on, by id (builderFlags()). */
  on?: BuilderFlags;
  /** A waitlist goes on any page, an app's own too (isSitesPanelEnabled()). */
  anyPage?: boolean;
  /** A page address can be proven by a tag (isSitesTagVerifyEnabled()). */
  tagAddresses?: boolean;
  /** Base44's AI can have a key of its own (isBase44McpEnabled()). */
  base44Ai?: boolean;
  /** Lovable's AI can have a key of its own (isBuilderAiOn("lovable")). */
  lovableAi?: boolean;
}

/**
 * What a help page's body is told when it renders. Each body works it out itself on the server
 * (the /help routes, their Markdown copies, llms-full.txt); the in-app How to drawer renders on the
 * client, where server switches read off, so it passes what the admin shell was given.
 */
export interface HelpBodyProps extends LearningHelpProps {
  /** The Audience area is called People (isPeopleNameEnabled()). */
  people?: boolean;
  /** Fields on people and companies are on (isFieldsEnabled()). */
  fields?: boolean;
  /** People can be filtered by fields and product groups (isFieldFiltersEnabled()). */
  fieldFilters?: boolean;
  /** Admins can add someone by hand (isAddPersonEnabled()). */
  addPerson?: boolean;
  /** Consent in one place: the record, its Proof and Withdraw for anyone (isConsentRecordEnabled()). */
  consentRecord?: boolean;
  /** A person's page shows their firm, and Companies links each person (isPersonFirmPanelEnabled()). */
  personFirm?: boolean;
  /** Every send asks the consent record, and skips say why (isConsentCheckEnabled(), piece F2). */
  consentCheck?: boolean;
  /** What people agree to: the words on forms, their versions, the offers box (isConsentWordingEnabled(), piece F3). */
  consentWording?: boolean;
  /** A brand can have the links in what it sends tagged, and Insights names what brought someone (isLinkTagsEnabled()). */
  linkTags?: boolean;
  /** A brand picks one number, and Insights says each week how it moved and what came from what (isBrandResultEnabled()). */
  brandResult?: boolean;
  /** That number can be something done on the brand's site, from Google Analytics (isGa4ActionsEnabled()). */
  siteActions?: boolean;
  /** A deck can use Bold, Dark and Paper beside Clean (isRaiseDeckLooksEnabled()). */
  deckLooks?: boolean;
  /** Which looks land is counted (isRaiseLookResultsEnabled()). */
  lookResults?: boolean;
  /** Investors can ask questions on their room page (isRoomChatEnabled()). */
  roomChat?: boolean;
  /** The team reads and answers those questions, in Review and with Vizzy (isRoomQuestionsEnabled()). */
  roomQuestions?: boolean;
  /** Vizzy reads the data room and suggests changes for an admin to confirm (isRaiseRoomVizzyEnabled()). */
  roomVizzy?: boolean;
  /** An admin picks a data room item's file from Google Drive, and the room checks it (isRoomDriveEnabled()). */
  roomDrive?: boolean;
  /** Who opened the data room's Papermark links, on each item, a person's page and for Vizzy (isRoomViewsEnabled()). */
  roomViews?: boolean;
  /** The brand's own story above the files on every investor's room page (isRoomStoryEnabled()). */
  roomStory?: boolean;
  /** Get your room ready on Raise kit, up to the first private room link (isRoomPathEnabled()). */
  roomPath?: boolean;
  /** Before you send on Raise kit, once a private room link exists (isSendCheckEnabled()). */
  sendCheck?: boolean;
  /** A person's page names the Papermark items they opened: room links and names from connected tools on too (isRaiseRoomLinksEnabled() && isRoomViewsPeopleEnabled()). */
  roomViewsPerson?: boolean;
  /** The cap table in the Raise kit (isRaiseCapTableEnabled()): its lines under the data room's items and its figures in application answers. */
  raiseCapTable?: boolean;
  /** The cap table's figures in application answers, with application drafts on (isApplicationsCapTableEnabled()): the data room's page links to them. */
  applicationsCapTable?: boolean;
  /** Admins find investors through a connected tool (isConnectorInvestorsEnabled()): Connected data lists the tools that do it only then, and Investors and funding says how with Paste a list on too. */
  findInvestors?: boolean;
  /** The investor board adds a person at each firm found through a tool (isFoundFirmsEnabled()): Investors and funding says how. */
  foundFirms?: boolean;
  /** Find investors has its own page, with the investors on the brand's lists that fit (isRaiseBriefEnabled()): Investors and funding, Paste a list and Investor intros say so. */
  raiseBrief?: boolean;
  /** An intro that says a number its deck has changed since is pointed out (isStaleIntrosEnabled()): Investor intros and Investors and funding say where. */
  staleIntros?: boolean;
  /** Follow-ups are drafted on the Intro panel (isFollowUpDraftsEnabled()): Investor intros and Investors and funding say how. */
  followUpDrafts?: boolean;
  /** An admin adds Google Docs, Slides and Sheets from Drive to a programme's Knowledge (isKnowledgeDriveEnabled()). */
  knowledgeDrive?: boolean;
  /** Vizzy answers an application's questions from the chat (isVizzyRaiseApplicationsEnabled()). */
  applicationsVizzy?: boolean;
  /** Vizzy plans, writes and changes an idea's page from the chat (isVizzySitesEnabled()). */
  vizzySites?: boolean;
  /** An idea's page is arranged in the full editor: every block, add, move, hide, remove, Tablet (isSitesFullEditorEnabled()). */
  sitesFullEditor?: boolean;
  /** An idea's page opens on the page canvas, beside the Vizzy panel (isSitesCanvasEnabled()). */
  sitesCanvas?: boolean;
  /** The Ask Vizzy panel can be made wider: drag its edge, split screen, full screen (isVizzyPanelSizesEnabled()). */
  vizzySizes?: boolean;
  /** The admin portal is laid out for a phone too: the menu, Vizzy and How to open over the page (isPhoneLayoutEnabled()). */
  phoneLayout?: boolean;
  /** A person's page has a timeline (isTimelineEnabled()). */
  timeline?: boolean;
  /** Vizzy reads people's fields and suggests changes (isVizzyFieldsEnabled()). */
  vizzyFields?: boolean;
  /** Vizzy also reads text fields an admin let it read (isVizzyTextFieldsEnabled()). */
  vizzyTextFields?: boolean;
  /** Vizzy reads Companies fields too, read only (isVizzyCompanyFieldsEnabled()). */
  vizzyCompanies?: boolean;
  /** Vizzy fills in the New person form (isVizzyAddPersonEnabled()). */
  vizzyAddPerson?: boolean;
  /** Views on People: filters, columns, sort and saved views (isViewsEnabled()). */
  views?: boolean;
  /** Every catalog save is kept as history (isCatalogHistoryEnabled()). */
  catalogHistory?: boolean;
  /** Vizzy reads connected data (isConnectorsChatEnabled()). */
  connectorsChat?: boolean;
  /** Connected data is collected daily and kept 90 days (isConnectorsCollectEnabled()). */
  connectorsCollect?: boolean;
  /** Search Console's searches are in brand search (isConnectorsSearchTextEnabled()). */
  connectorsSearchText?: boolean;
  /** Collected numbers suggest what to write (isConnectorSignalsEnabled()). */
  connectorSignals?: boolean;
  /** Next up weighs AI answers (isAiAnswersPlanningEnabled(), ADR-0019). */
  aiAnswers?: boolean;
  /** The brand map is kept at any size (isBrandMapScaleEnabled()): proposed questions wait on its Subjects tab. */
  brandMapScale?: boolean;
  /** The Content plan has its own tab, with a status and a button on each entry (isContentPlanActionsEnabled()). */
  planActions?: boolean;
  /** The brand map family is in brand search for every brand (isSearchFamilyIndexEnabled(), ADR-0025). */
  searchFamily?: boolean;
  /** A launch is an idea with a status, a hypothesis, an outcome and a hand-off (isIdeasEnabled()). */
  ideas?: boolean;
  /**
   * Launches are called ideas in the words people read (isIdeaWordsEnabled(): nav v2 phase 3,
   * NEXT_PUBLIC_NAV_IDEAS_ENABLED and LAUNCH_IDEAS_ENABLED). Slugs, anchors and the stage name
   * "Launch product" don't change.
   */
  ideaWords?: boolean;
  /** Organisations share connections (isConnectorsSharingEnabled(), a server switch: the drawer gets it from the admin shell). */
  sharing?: boolean;
  /** Owners bring in and move out brands (isOrganisationJoinEnabled(), a server switch: the drawer gets it from the admin shell). */
  join?: boolean;
  /** Work, the one list of tasks and the daily log (isWorkEnabled(), a server switch: the drawer gets it from the admin shell). */
  work?: boolean;
  /** Vizzy's Work tools: suggestions in Review and drafts in chat (isWorkVizzyEnabled(), a server switch, from the shell too). */
  workVizzy?: boolean;
  /** A task opens in place on Work's list (isWorkQuickEditEnabled(), a server switch, from the shell too). */
  workQuickEdit?: boolean;
  /** Work keys for coding agents and scripts, with From your coding agents in Review (isWorkKeysEnabled(), a server switch, from the shell too). */
  workKeys?: boolean;
  /** Work's delivery line: where a task's pull requests are, from Building to On for users (isWorkDeliveryEnabled(), ADR-0038, a server switch, from the shell too). */
  workDelivery?: boolean;
  /** An admin connects the brand's own Mailchimp account (isMailchimpConnectEnabled(), a server switch, from the shell too). */
  mailchimpConnect?: boolean;
  /** Work asks for the signals coding sessions leave (WORK_SIGNALS_ENABLED). */
  workSignals?: boolean;
  /** Work learns how each repo ships and shows it on the Log (isWorkShipPathEnabled(), a server switch, from the shell too). */
  workShipPath?: boolean;
  /** Rules a brand keeps for its coding agents, on Work's Log (isWorkRulesEnabled(), a server switch, from the shell too). */
  workRules?: boolean;
  /** Writers follow a brand's skills for the jobs ticked on them (isBrandSkillsWritersEnabled(), a server switch, from the shell too). */
  skillsWriters?: boolean;
  /** LinkedIn posts on their own, carousels and private screenshots (isCarouselsEnabled(), a server switch, from the shell too). */
  carousels?: boolean;
  /** Press releases, written here and copied into another service (isPressReleasesEnabled(), a server switch, from the shell too). */
  pressReleases?: boolean;
  /** Show Vizzy your product: the Chrome add-on, a public link and keeping or binning each picture (isShowProductOn(), server switches, from the shell too). */
  showProduct?: boolean;
  /** Rules are suggested from recorded coding sessions too (isWorkSessionLearningEnabled(), a server switch, from the shell too). */
  workSessionLearning?: boolean;
  /** A product's What we can say tab, and articles that state its approved figures (isBrandFiguresEnabled(), a server switch, from the shell too). */
  brandFigures?: boolean;
  /** A key opens Work, Sites or both, and can be made for Antigravity (isSitesMcpEnabled(), slice 4, a server switch, from the shell too). */
  sitesKeys?: boolean;
  /** Build in your editor and VS Code keys (isSitesMoreEditorsEnabled(), website builder 8, a server switch, from the shell too). */
  moreEditors?: boolean;
  /** Apps sign in with YouGrow, and Work keys lists them as Connected apps (isMcpSignInEnabled(), website builder 9, a server switch, from the shell too). */
  mcpSignIn?: boolean;
  /** An editor saves the page it built to YouGrow, and Page from your editor shows it (isSitesHostingEnabled(), website builder 10, a server switch, from the shell too). */
  sitesHosting?: boolean;
  /** What the help says about app builders (buildersHelp(), Work tasks 34 and 85, server switches, from the shell too). */
  builders?: BuildersHelp;
  /** Founders make a brand of their own with a link (isSignupLinksEnabled(), Work task 81, a server switch, from the shell too). */
  signupLinks?: boolean;
  /** A founder's sentence becomes their first idea, and research reads the pages of a brand with no website (isIdeaStartEnabled(), Work task 81, a server switch, from the shell too). */
  ideaStart?: boolean;
  /** An idea says what it is, who it's for, its price and what a yes is (isIdeaOfferEnabled(), Work task 87, a server switch, from the shell too). */
  ideaOffer?: boolean;
  /** Vizzy gets to know a new brand on the welcome (isOnboardingEnabled(), a server switch: the drawer gets it from the admin shell). */
  onboarding?: boolean;
  /** Talk with Vizzy by voice on the welcome (isOnboardingVoiceEnabled(), a server switch: the drawer gets it from the admin shell). */
  onboardingVoice?: boolean;
  /** Settings › History (isSettingsHistoryEnabled(), a server switch: the drawer gets it from the admin shell). */
  settingsHistory?: boolean;
  /** Home's Your next action is a card Vizzy writes (isNextActionCardEnabled(), a server switch: the drawer gets it from the admin shell). */
  nextActionCard?: boolean;
  /** The learning loops count what YouGrow makes, across brands too (isLoopsEnabled(), a server switch: the drawer gets it from the admin shell). */
  loops?: boolean;
  /** Image style versions, the image looks YouGrow learns (isImageStyleVersionsOn(), a server switch: the drawer gets it from the admin shell). */
  imageVersions?: boolean;
  /** Review lists the email and image style and the notes Vizzy suggested (isAgentRecordEnabled(), a server switch: the drawer gets it from the admin shell). */
  agentRecord?: boolean;
  /** Deck versions Vizzy saves are in the agent record (isAgentRecordDecksEnabled(), a server switch: the drawer gets it from the admin shell). */
  agentRecordDecks?: boolean;
  /** Readers per language and one language list (isLanguageReadersEnabled(), a server switch: the drawer gets it from the admin shell). */
  languageReaders?: boolean;
  /** Follow-ups from the investor and funding board in Review (isRaiseFollowupsEnabled(), a server switch: the drawer gets it from the admin shell). */
  raiseFollowUps?: boolean;
  /** The Raise kit's decks are in brand search (isRaiseKitEnabled(), a server switch: the drawer gets it from the admin shell). */
  raiseKit?: boolean;
  /**
   * Real numbers in Raise kit decks: every number in the measure registry, what investors and lenders
   * look for, and the fix pass (isRaiseNumbersEnabled(), a server switch: the drawer gets it from the admin shell).
   */
  raiseNumbers?: boolean;
  /** Admins can save a deck version to Google Slides (isRaiseSlidesExportEnabled()). */
  slidesExport?: boolean;
  /** A deck is written in one of the brand's languages, picked when it is made (isRaiseDeckLanguagesEnabled(), a server switch: the drawer gets it from the admin shell). */
  deckLanguages?: boolean;
  /** A deck keeps a 1 and a 3 minute pitch script on its Talk track tab (isRaiseScriptsEnabled(), a server switch: the drawer gets it from the admin shell). */
  pitchScripts?: boolean;
  /** Admins paste a list on People (isPasteEnabled(), a server switch: the drawer gets it from the admin shell). */
  paste?: boolean;
  /** A list can be pasted into Ask Vizzy too (isVizzyPasteEnabled(), a server switch: the drawer gets it from the admin shell). */
  vizzyPaste?: boolean;
  /** Lists and boards on People (isListsEnabled(), a server switch: the drawer gets it from the admin shell). */
  lists?: boolean;
  /** Vizzy drafts lists and proposes entries for an admin to add (isListsVizzyEnabled(), a server switch: the drawer gets it from the admin shell). */
  listsVizzy?: boolean;
  /** Paste keeps every column and the look-alike check guards new fields (isKeepAllEnabled(), PASTE_KEEP_ALL_ENABLED). */
  pasteKeepAll?: boolean;
  /** Paste shows what goes where: extra columns, samples, People look-alikes (isPasteColumnCheckEnabled(), a server switch, from the shell too). */
  pasteColumnCheck?: boolean;
  /** Journey emails in each reader's language (isAssetTranslationsEnabled(), a server switch: the drawer gets it from the admin shell). */
  assetTranslations?: boolean;
  /** Articles and launch pages at their own address per language (isPageLanguagesEnabled(), a server switch: the drawer gets it from the admin shell). */
  pageLanguages?: boolean;
  /**
   * The days a Vizzy chat is kept before it is deleted (vizzyChatExpiryDays(): null while
   * VIZZY_CHAT_EXPIRY_ENABLED is off; a server switch: the drawer gets it from the admin shell).
   */
  vizzyChatDays?: number | null;
  /** Each Vizzy chat turn is counted by Vizzy's version (isVizzyTraceEnabled(), a server switch: the drawer gets it from the admin shell). */
  vizzyTrace?: boolean;
  /** Which ids each article draft, and each Vizzy answer while vizzyTrace is on, used are kept (isStampInputsEnabled(), a server switch: the drawer gets it from the admin shell). */
  stampInputs?: boolean;
  /** The weekly retro writes into one organisation's Work for the people who run the copy (isLoopsRetroOn(), a server switch: the drawer gets it from the admin shell). */
  loopsRetro?: boolean;
}

/** Navigation headings, matching Home's stages, in the words used while launches are called launches. */
export const HELP_GROUPS: Array<{ key: HelpGroup; label: string }> = [
  { key: "start", label: "" },
  { key: "ready", label: "1 · Get ready" },
  { key: "launch", label: "2 · Launch" },
  { key: "grow", label: "3 · Grow audience" },
  { key: "product", label: "4 · Launch product" },
  { key: "retain", label: "5 · Onboard & retain" },
  { key: "fix", label: "Fix" },
];

/**
 * The navigation headings in the words used now: with ideas in the words (`ideaWords`, the
 * server's answer unless told), stage 2 is "2 · Idea", as Home calls it. "4 · Launch product" and
 * the group keys stay.
 */
export function helpGroups(ideaWords: boolean = isIdeaWordsEnabled()): Array<{ key: HelpGroup; label: string }> {
  return ideaWords ? HELP_GROUPS.map((g) => (g.key === "launch" ? { ...g, label: "2 · Idea" } : g)) : HELP_GROUPS;
}

const page = (slug: string, label: string, group: HelpGroup, summary: string, onlyWhen?: HelpPage["onlyWhen"]): HelpPage => ({
  slug,
  path: slug ? `/help/${slug}` : "/help",
  label,
  group,
  summary,
  ...(onlyWhen ? { onlyWhen } : {}),
});

export const HELP_PAGES: HelpPage[] = [
  page("", "Get set up", "start", "The five setup stages in order, what each one unlocks, and where the order matters."),
  page(
    "plan-and-usage",
    "Plan and usage",
    "start",
    "See your plan, the brands on it and what is counted, and what happens at a limit.",
    "plans",
  ),
  page(
    "organisation-brands",
    "Brands in your organisation",
    "start",
    "Bring a brand you run into your organisation, or move one out to an organisation of its own, on the same plan.",
    "join",
  ),
  page(
    "signup-links",
    "Sign-up links",
    "start",
    "For the people who run a copy of YouGrow: let founders make a brand of their own with a link, see those brands, stop one and start it again.",
    "signup_links",
  ),
  page(
    "start-your-brand",
    "Start your brand",
    "start",
    "You were sent a sign-up link: make your account, name your brand and start on your idea.",
    "signup_links",
  ),
  page(
    "sign-in-and-passwords",
    "Sign in and passwords",
    "start",
    "Sign in with your email and a password: create your account, confirm it with a code, reset or change your password, and sign out everywhere.",
    "password_signin",
  ),
  page(
    "work",
    "Work",
    "start",
    "One list of everything the business has to do, at every stage and across your brands, and a log of what got done each day.",
    "work",
  ),
  page(
    "work-keys",
    "Work keys",
    "start",
    "Let Claude Code, Cursor or a script read your Work tasks and write back with a Work key: make one, connect it, approve its plans and revoke it.",
    "work_keys",
  ),
  page(
    "connect-an-ai-app",
    "Connect Claude, ChatGPT or another AI app",
    "start",
    "Add YouGrow's address in Claude, ChatGPT or another AI app, sign in and pick a brand: no key to copy, and Disconnect on Work keys stops it.",
    "mcp_sign_in",
  ),
  page("email-sending", "Email sending", "ready", "Verify the domain you send from, then add your From address, privacy policy link and postal address."),
  page("your-brand", "Your brand", "ready", "Add your logo, colours and fonts, and write your brand voice so everything Vizzy writes sounds like you."),
  page("languages", "Languages", "ready", "Choose the language YouGrow writes everything in for your brand, and the languages your waitlists are offered in.", "content_language"),
  page(
    "brand-look",
    "Your brand's look",
    "ready",
    "Pick one look for your pages and decks, drawn in your colour and fonts, and give developers its two links.",
    "sites_looks",
  ),
  page("email-style", "Email style", "ready", "Give every email your logo, colours and fonts."),
  page("launch-and-waitlist", "Launch and waitlist", "launch", "Create a launch, turn on the welcome email, then share your waitlist page."),
  page(
    "newsletter-from-your-site",
    "Newsletter from your own site",
    "launch",
    "Keep your own sign-up box: your server adds each email to a newsletter launch with a site key, and YouGrow confirms it and sends the newsletter.",
    "site_signups",
  ),
  page(
    "waitlist-on-any-page",
    "Put your waitlist on any page",
    "launch",
    "Add your waitlist to a page you host with one snippet: it looks like your page, and sign-ups confirm and share back to it.",
    "sites",
  ),
  page(
    "make-a-page",
    "Make a page for your launch",
    "launch",
    "Make a page for a launch from its own words, check it, preview it with your team and publish it, then put an older version back.",
    "sites_editor",
  ),
  page(
    "page-visits",
    "See how your page is doing",
    "launch",
    "Read the Page card: visits, sign-ups and the sign-up rate for each page and source, Your pages and Connect a page.",
    "sites_pages",
  ),
  page(
    "build-in-antigravity",
    "Build your page in Antigravity",
    "launch",
    "Build an idea's page in Antigravity with the YouGrow plugin: one key for your brand, your look and waitlist in the page, and its results back in YouGrow.",
    "editor_door",
  ),
  page(
    "build-in-your-editor",
    "Build your page in your editor",
    "launch",
    "Build an idea's page in Antigravity, Claude Code, Grok Build or VS Code with the YouGrow plugin: one key for your brand, your look and waitlist in the page, and its results back in YouGrow.",
    "more_editors",
  ),
  page(
    "publish-a-built-page",
    "Publish a page you built",
    "launch",
    "Pick your brand's address, preview the page your editor saved, publish it, put an earlier version back and take it offline.",
    "sites_publishing",
  ),
  page("programmes-and-knowledge", "Programmes and knowledge", "grow", "Start a content programme and give it your website and documents to write from."),
  page("brand-map", "Brand map", "grow", "Set the names and subjects every blog article is written from."),
  page("skills", "Skills", "grow", "Write down how your team does a job, or bring a skill from Claude, and Vizzy follows it when that job comes up.", "brand_skills"),
  page("write-and-schedule", "Write and schedule", "grow", "Write posts, articles and newsletters with Vizzy, then schedule and send them."),
  page("make-a-carousel", "Make a carousel", "grow", "Give a LinkedIn post slides with screens of your product or photos of what you sell, in your brand's own look.", "carousels"),
  page("write-a-press-release", "Write a press release", "grow", "Turn your news into a press release, get it approved, then copy it into any press release service.", "press_releases"),
  page("show-vizzy-your-product", "Show Vizzy your product", "grow", "Take pictures of your app or your site for your posts, and keep only the ones you want.", "show_product"),
  page(
    "see-what-moved",
    "See what moved",
    "grow",
    "Pick the one number you want more of, and see each week how it moved, what you sent and what came from it.",
    "brand_result",
  ),
  page(
    "what-yougrow-learned",
    "What YouGrow learned",
    "grow",
    "See the look each image style learned from your votes, how each new look is checked, and how to undo, pause or forget it.",
    "learning",
  ),
  page(
    "weekly-retro",
    "The weekly retro",
    "grow",
    "For the people who run a copy of YouGrow: what the weekly retro reads, the tasks it suggests in Review, how it follows them up, and who sees it.",
    "loops_retro",
  ),
  page(
    "raise-kit",
    "Raise kit",
    "grow",
    "Draft a deck for investors or a pack for lenders from what YouGrow knows, rehearse its talk track, present it and save it as a PDF.",
    "raise_kit",
  ),
  page(
    "investor-updates",
    "Investor updates",
    "grow",
    "Give investors a private link after you meet, and send the people who join a monthly update from your real numbers.",
    "raise_updates",
  ),
  page(
    "investor-intros",
    "Investor intros and what they said",
    "grow",
    "Make a deck for each fund, draft intros you send yourself, record what investors said, and fix your deck when three pass for one reason.",
    "raise_reasons",
  ),
  page(
    "investor-shortlist",
    "Investors that fit",
    "grow",
    "Ask Vizzy which firms on your Investors board fit your brand, with why, and add their people to a shortlist list.",
    "raise_shortlist",
  ),
  page(
    "data-room",
    "Data room",
    "grow",
    "Keep one checklist of what investors or lenders ask for in diligence, each item linking to the file in your own tool.",
    "raise_room",
  ),
  page(
    "send-the-room",
    "Send your data room",
    "grow",
    "Give each investor or lender their own private link to your data room, send it from your own mailbox, and switch it off any time.",
    "raise_room_links",
  ),
  page(
    "application-drafts",
    "Application drafts",
    "grow",
    "Paste an accelerator's or grant's questions, write and check an answer to each, then copy each one into the form.",
    "raise_applications",
  ),
  page(
    "ask-the-room",
    "Ask the room",
    "grow",
    "Let investors ask questions on their room page, answered only from what you approved for investors, with every question kept for you.",
    "room_chat",
  ),
  page("search", "Search", "grow", "Find anything your brand wrote by its words or its meaning, and ask Vizzy to search it.", "search"),
  page("connected-accounts", "Connected accounts", "grow", "Connect LinkedIn or X to post, and GitHub or GitLab to read a private repo."),
  page(
    "connected-data",
    "Connected data",
    "grow",
    "Connect Google Search Console, Google Analytics 4 or Cloudflare, choose who can read each, and read the numbers live.",
    "connectors",
  ),
  page(
    "shared-connections",
    "Shared connections",
    "grow",
    "Connect Search Console, Google Analytics 4 or Cloudflare once for your organisation and give each brand its own site, property or zone.",
    "sharing",
  ),
  page(
    "your-audience",
    "Your audience",
    "grow",
    "Everyone from your launches, your own site and your products in one list, one page per person, and erasing or exporting them everywhere.",
    "audience_one_view",
  ),
  page(
    "investors-and-funding",
    "Investors and funding",
    "grow",
    "Set up investor or lender fields in one press, work a board by stage, log why each one passed and get follow-ups in Review.",
    "raise_pipeline",
  ),
  page(
    "paste-a-list",
    "Paste a list",
    "grow",
    "Paste rows from a sheet to add people and companies with one approval, and where to find a list to start from.",
    "paste",
  ),
  page(
    "lists-and-boards",
    "Lists and boards",
    "grow",
    "Keep people or companies in a process with their own stages and fields, as a table or a board, and add them from People, a view or a paste.",
    "lists",
  ),
  page("connect-your-product", "Connect your product", "product", "Connect your app, learn its onboarding steps from its code, and hand the rest to your developer."),
  page(
    "grow-your-base44-app",
    "Grow your Base44 app",
    "product",
    "Built your app with Base44? Connect it, hand Base44's AI one prompt to send your sign ups, and put your waitlist in the app.",
    "base44",
  ),
  page(
    "grow-your-lovable-app",
    "Grow your Lovable app",
    "product",
    "Built your app with Lovable? Connect it, hand Lovable's AI one prompt to send your sign ups, and put your waitlist in the app.",
    "lovable",
  ),
  page(
    "connect-your-n8n-product",
    "Connect your n8n product",
    "product",
    "Does an n8n workflow run when someone signs up for your product? Connect it, and paste two nodes that send your sign ups.",
    "n8n",
  ),
  page("invite-your-waitlist", "Invite your waitlist", "product", "Bring the people on your waitlist into your product, in waves."),
  page("onboarding-journeys", "Onboarding journeys", "retain", "Build an onboarding journey, test it on real people, then switch it to live."),
  page(
    "whats-new-from-pull-requests",
    "What's new from pull requests",
    "retain",
    "Draft the What's new part of your newsletter from your merged pull requests, checked line by line, and approve it each week.",
    "whats_new",
  ),
  page("review-and-approvals", "Review and approvals", "retain", "Check what Vizzy drafted and approve AI lines before they send."),
  page("people", "One person's view", "retain", "See one product user's steps, emails and journeys in one place."),
  page(
    "history-and-restore",
    "History and restore",
    "fix",
    "See every change to your fields, journeys and product catalogs, put an older version back as a new one, or download one.",
    "settings_history",
  ),
  page("troubleshooting", "Why isn't this working?", "fix", "Common symptoms, what causes them and how to fix them."),
];

/** Whether a page is listed and served now (its switch, if it has one, is on). */
export function isHelpPageShown(p: Pick<HelpPage, "onlyWhen">): boolean {
  if (p.onlyWhen === "site_signups") return isSiteSignupsEnabled();
  // The waitlist parts and page keys (SITES_COMPONENTS_ENABLED, SITES_PAGE_KEYS_ENABLED), as the Page & widget tab offers them.
  if (p.onlyWhen === "sites") return isSitesPanelEnabled();
  // The Page card, Your pages and their checks (SITES_PAGES_ENABLED).
  if (p.onlyWhen === "sites_pages") return isSitesPagesEnabled();
  if (p.onlyWhen === "sites_looks") return isSitesLooksEnabled();
  // Make a page for an idea, its checks, preview, Publish and Versions (SITES_EDITOR_ENABLED, which needs blocks and publish).
  if (p.onlyWhen === "sites_editor") return isSitesEditorEnabled();
  // Build in Antigravity on an idea's Page & widget tab (SITES_EDITOR_DOOR_ENABLED, which needs the Sites tools and Work keys),
  // until Build in your editor (SITES_MORE_EDITORS_ENABLED, website builder 8) takes its place.
  if (p.onlyWhen === "editor_door") return isSitesEditorDoorEnabled() && !isSitesMoreEditorsEnabled();
  if (p.onlyWhen === "more_editors") return isSitesMoreEditorsEnabled();
  // Publish on Page from your editor (SITES_HOSTING_ENABLED), once this copy has an address to publish at (SITES_PAGES_HOST).
  if (p.onlyWhen === "sites_publishing") return publishesPages();
  if (p.onlyWhen === "audience_one_view") return isOneViewEnabled();
  if (p.onlyWhen === "search") return isSearchUiEnabled();
  if (p.onlyWhen === "plans") return isPlansUiEnabled();
  if (p.onlyWhen === "connectors") return isConnectorsScreenEnabled();
  if (p.onlyWhen === "sharing") return isConnectorsSharingEnabled();
  if (p.onlyWhen === "join") return isOrganisationJoinEnabled();
  // As /login decides: the switch on and a way to deliver the code, so the page never describes
  // password screens the sign-in page doesn't show.
  if (p.onlyWhen === "password_signin") return isPasswordSigninAvailable();
  // Sign-up links (SIGNUP_LINKS_ENABLED): Settings › Sign-up links, and what a founder sees when they open one.
  if (p.onlyWhen === "signup_links") return isSignupLinksEnabled();
  // Image style versions, or the learning loops, whose counts across brands a brand can leave here.
  if (p.onlyWhen === "learning") return isImageStyleVersionsOn() || isLoopsEnabled();
  // The weekly retro (learning loops step 6): its page shows with its switch, so Settings › Loops can link it even with Work off.
  if (p.onlyWhen === "loops_retro") return isLoopsRetroOn();
  if (p.onlyWhen === "settings_history") return isSettingsHistoryEnabled();
  if (p.onlyWhen === "content_language") return isContentLanguageEnabled();
  if (p.onlyWhen === "work") return isWorkEnabled();
  if (p.onlyWhen === "work_keys") return isWorkKeysEnabled();
  // Apps sign in to YouGrow (MCP_SIGN_IN_ENABLED, website builder 9), as a Work key's record, so with Work keys on.
  if (p.onlyWhen === "mcp_sign_in") return isMcpSignInEnabled() && isWorkKeysEnabled();
  if (p.onlyWhen === "raise_pipeline") return isRaisePipelineEnabled();
  if (p.onlyWhen === "raise_kit") return isRaiseKitEnabled();
  if (p.onlyWhen === "raise_updates") return isRaiseUpdatesEnabled();
  if (p.onlyWhen === "raise_reasons") return isRaiseReasonsEnabled();
  if (p.onlyWhen === "raise_shortlist") return isRaiseShortlistEnabled();
  if (p.onlyWhen === "raise_room") return isRaiseRoomEnabled();
  if (p.onlyWhen === "raise_room_links") return isRaiseRoomLinksEnabled();
  if (p.onlyWhen === "raise_applications") return isRaiseApplicationsEnabled();
  if (p.onlyWhen === "room_chat") return isRoomChatEnabled();
  if (p.onlyWhen === "paste") return isPasteEnabled();
  if (p.onlyWhen === "lists") return isListsEnabled();
  if (p.onlyWhen === "base44") return isBase44ConnectEnabled();
  if (p.onlyWhen === "lovable") return isLovableConnectEnabled();
  if (p.onlyWhen === "n8n") return isN8nConnectEnabled();
  if (p.onlyWhen === "whats_new") return isWhatsNewEnabled();
  if (p.onlyWhen === "brand_skills") return isBrandSkillsEnabled();
  if (p.onlyWhen === "brand_result") return isBrandResultEnabled();
  if (p.onlyWhen === "carousels") return isCarouselsEnabled();
  if (p.onlyWhen === "press_releases") return isPressReleasesEnabled();
  if (p.onlyWhen === "show_product") return isShowProductOn();
  return true;
}

/** What a page is listed as while launches are called ideas: its slug, and so its links and anchors, stay. */
const AS_IDEAS: Readonly<Record<string, Partial<Pick<HelpPage, "label" | "summary">>>> = {
  "launch-and-waitlist": {
    label: "Idea and waitlist",
    summary: "Create an idea, turn on the welcome email, then share your waitlist page.",
  },
  "newsletter-from-your-site": {
    summary:
      "Keep your own sign-up box: your server adds each email to a waitlist just for the newsletter with a site key, and YouGrow confirms it and sends the newsletter.",
  },
  "make-a-page": {
    label: "Make a page for your idea",
    summary: "Make a page for an idea from its own words, check it, preview it with your team and publish it, then put an older version back.",
  },
};

/** The People list page's summary: it names fields only while they are on, and ideas while launches are called ideas. */
function audienceSummary(now: { fields: boolean; ideaWords: boolean }): string {
  return `Everyone from your ${now.ideaWords ? "ideas' waitlists" : "launches"}, your own site and your products in one list, one page per person, ${now.fields ? "your own fields on people and companies, " : ""}and erasing or exporting them everywhere.`;
}

/**
 * What YouGrow learned's summary while only the learning loops are on: the page then speaks of the
 * counts across brands alone, with no image looks to see, undo, pause or forget.
 */
export const COUNTS_ONLY_SUMMARY = "What YouGrow counts across brands, who sees the counts, and how your brand leaves them.";

/** The words used now, as the server sees them unless the caller says otherwise. */
interface Words {
  people: boolean;
  fields: boolean;
  ideaWords: boolean;
  /** The learned image looks (image style versions), and the learning loops' counts across brands. */
  imageVersions: boolean;
  loops: boolean;
}

const wordsNow = (opts: HelpBodyProps = {}): Words => ({
  people: opts.people ?? isPeopleNameEnabled(),
  fields: opts.fields ?? isFieldsEnabled(),
  ideaWords: opts.ideaWords ?? isIdeaWordsEnabled(),
  imageVersions: opts.imageVersions ?? isImageStyleVersionsOn(),
  loops: opts.loops ?? isLoopsEnabled(),
});

/**
 * A page's entry in the words used now: with People on, the page about the People list is listed
 * as People, and with fields on its summary names them. With ideas in the words, Launch and
 * waitlist is Idea and waitlist. With only the learning loops on, What YouGrow learned is
 * summed up as the counts across brands it then holds. Slugs stay, so links and llms.txt keep
 * working.
 */
function inWords(p: HelpPage, now: Words): HelpPage {
  if (p.slug === "what-yougrow-learned" && now.loops && !now.imageVersions) return { ...p, summary: COUNTS_ONLY_SUMMARY };
  if (p.slug === "your-audience") {
    return {
      ...p,
      ...(now.people ? { label: "People" } : {}),
      ...(now.fields || now.ideaWords ? { summary: audienceSummary(now) } : {}),
    };
  }
  return now.ideaWords && Object.hasOwn(AS_IDEAS, p.slug) ? { ...p, ...AS_IDEAS[p.slug] } : p;
}

/**
 * The pages to list now: every page, less those whose switch is off. `ideaWords` overrides the
 * server's answer: ⌘K lists them in the browser, where server switches read off, so it passes the
 * shell's.
 */
export function shownHelpPages(opts: Pick<HelpBodyProps, "ideaWords"> = {}): HelpPage[] {
  const now = wordsNow({ ideaWords: opts.ideaWords });
  return HELP_PAGES.filter(isHelpPageShown).map((p) => inWords(p, now));
}

/** One page's entry; `people`, `fields` and `ideaWords` override the server's answer (the How to drawer passes the shell's). */
export function helpPage(slug: string, opts: HelpBodyProps = {}): HelpPage | null {
  const p = HELP_PAGES.find((x) => x.slug === slug);
  return p ? inWords(p, wordsNow(opts)) : null;
}

/**
 * The page after this one in reading order, for "Next" links (skipping pages that are switched off).
 * `ideaWords` overrides the server's answer, as the How to drawer's bodies pass it.
 */
export function nextHelpPage(slug: string, opts: Pick<HelpBodyProps, "ideaWords"> = {}): HelpPage | null {
  const i = HELP_PAGES.findIndex((p) => p.slug === slug);
  if (i < 0) return null;
  const next = HELP_PAGES.slice(i + 1).find(isHelpPageShown);
  return next ? inWords(next, wordsNow({ ideaWords: opts.ideaWords })) : null;
}

/** `/help/email-sending` → `/help/email-sending.md`; the Get set up page is `/help.md`. */
export function helpMarkdownPath(p: Pick<HelpPage, "path">): string {
  return `${p.path}.md`;
}
