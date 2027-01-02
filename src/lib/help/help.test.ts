import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HELP_BODIES } from "@/components/help/bodies";
import { Messages } from "@/components/help/blocks";
import { WHY_SENTENCE } from "@/lib/consent/words";
import { HELP_LOADERS } from "@/components/help/loaders";
import { H2 } from "@/components/developers/Doc";
import { SETUP_HOW_TO } from "@/lib/connect/setupChecklist";
import { computeGrowth, type GrowthSignals } from "@/lib/nav/growth";
import { launchChecklist } from "@/lib/nav/launchChecklist";
import { docToMarkdown } from "@/lib/developers/markdown";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import {
  ACT_FAILED,
  COMBINE_WORDS,
  ENTRY_STATUS,
  NEXT_UP_FROM_PLAN,
  NO_PROGRAMME_SAID,
  OPEN_PLAN_TAB,
  PICK_KIND_SAID,
  PLAN_APPROVED_CHOOSING_NOTE,
  PLAN_TAB_LABEL,
  PLAN_TAB_POINTER,
  SEE_THE_PLAN,
  START_REFRESH,
  WRITE_IT,
} from "@/components/admin/brand-kit/contentPlanMessages";
import { STATE_LABELS } from "@/components/admin/connectors/words";
import { SOURCE_COPY } from "@/components/admin/chat/SourceLine";
import { BETA_HELP, COLLECT_HELP, HEALTH_HELP, SEARCH_CONSOLE_FRESHNESS_ERASED, SEARCH_TEXT_HELP, SIGNALS_HELP, VIZZY_COLLECTED_HELP } from "@/lib/connectors/helpText";
import { SUGGESTION_BUSY } from "@/lib/connectors/signals/review";
import { allConnectors } from "@/lib/connectors/catalog";
import { mcpAccountNoun, mcpMethod } from "@/lib/connectors/manifest";
import { CAP_TABLE_COPY, capUnpickedWords, capWhyWords } from "@/lib/raise/capTable/words";
import { APPLICATION_WORDS } from "@/lib/raise/applications/words";
import {
  CONNECTOR_ERRORS,
  FIRMS_GRANTS_MESSAGE,
  FIRMS_ERRORS,
  keyCheckRefusedMessage,
  keyKindMessage,
  otherAccountKeyMessage,
  planRefusedMessage,
  quotaUsedMessage,
  roleRefusedMessage,
  signedInAccountNeededMessage,
  signInAccountGoneMessage,
  signInAccountTakenMessage,
  signInAgainMessage,
  signerPicksMessage,
  accountUnconfirmedMessage,
  onePerBrandMessage,
  tokenRefusedMessage,
} from "@/lib/connectors/messages";
import { OUTLINE_CHANGE, OUTLINE_MAKE, OUTLINE_MAKE_AGAIN, OUTLINE_STALE, OUTLINE_TITLE, OUTLINE_WRITE } from "@/lib/content/blog/outlineView";
import { ROOM_DRIVE_WORDS, ROOM_VIEWS_WORDS } from "@/lib/raise/room/words";
import { CHECK_WORDS, checkLine, PAGE_PICTURE_WORDS } from "@/lib/sites/words";
import { place } from "@/lib/nav/places";
import { addressError, builtError } from "@/lib/sites/built/cardState";
import { builtLine, CHECK_WORDS as BUILT_CHECK_WORDS, UPLOAD_WORDS } from "@/lib/sites/built/words";
import { helpLlmsTxt, helpPageMarkdown } from "./agentFiles";
import { HELP_PAGES, helpGroups, helpPage, isHelpPageShown, nextHelpPage, shownHelpPages, type HelpBodyProps } from "./pages";
import { helpMetadata } from "./metadata";
import { HELP_PLACES, helpFor, parseHelpPath } from "./places";
import { isPeopleNameEnabled } from "@/lib/audience/flags";
import { VIZZY_READS_HINT } from "@/components/admin/audience/fieldsApi";
import { drawerBodyProps } from "@/components/help/HowToDrawer";
import { VIEW_MESSAGES } from "@/lib/views/words";
import { RESTORE_MESSAGES } from "@/components/admin/settings/historyWords";
import { addedText, FREE_NOTICE, LIST_MESSAGES, LIST_PLAN, LIST_REVIEW, LIST_WORDS } from "@/lib/lists/words";
import {
  ABOUT_WORDS,
  BASICS_WORDS,
  COMING_UP_WORDS,
  FACT_WORDS,
  HOME_WORDS,
  LEARNED_WORDS,
  QUESTIONS_WORDS,
  SUGGESTION_WORDS,
  VOICE_WORDS,
  WELCOME_WORDS,
} from "@/lib/onboarding/words";
import { NEXT_ACTION_WORDS } from "@/lib/nextAction/words";
import { purposeLabel, RESOURCES } from "@/lib/plans/resources";
import { atStage, BRIEF_FROM, BRIEF_MESSAGES, BRIEF_WORDS, inPeople, searchWith, silentLine } from "@/lib/raise/brief/words";
import { elsewhereLine, FIND_MESSAGES, FIND_WORDS, FOUND_DAYS, NEXT_LINE, NEXT_LINE_HERE, nobodyLine, placedLine, startLine, worksThere } from "@/lib/raise/find/words";
import { INTRO_WORDS, PRIVACY_LINE, SAID_MESSAGES } from "@/lib/raise/said/words";
import { BOARD_WORDS, PASS_WORDS, QUIET_WORDS, REVIEW_WORDS as FOLLOW_UP_WORDS, SETUP_WORDS } from "@/lib/raise/pipeline/words";
import { RAISE_REASONS } from "@/lib/raise/reasons";
import { BOARD_HREF } from "@/lib/raise/pipeline/setup";
import { FOLLOWUP_EXPIRY_DAYS } from "@/lib/raise/pipeline/followups";
import { PERSON_ONLY_HEADERS } from "@/lib/crm/paste/columns";
import { PUBLIC_LIST } from "@/lib/crm/paste/publicLists";
import { boardStageHint, COMPANY_REMOVE, PASTE_MESSAGES, ROW_REASONS } from "@/lib/crm/paste/words";
import { RESULT_WORDS } from "@/lib/results/words";
import { REVIEW_ORDER, REVIEW_SECTIONS } from "@/lib/review/summary";
import { LOOP_RULES } from "@/lib/loops/registry";
import { STYLE_OFFER_WORDS } from "@/lib/content/imageStyle/offerWords";
import { TURNED_DOWN_WORDS } from "@/lib/lifecycle/turnedDownWords";
import { CUTOFF_WORDS, offerTitle } from "@/lib/connectors/signals/cutoffWords";
import { REASON_WORDS } from "@/lib/content/blog/refreshReasonWords";
import { ANGLE_CARD_TITLE, ANGLE_KEEP } from "@/lib/loops/editLoops/angleWords";
import { ARTICLE_CARD_TITLE, ARTICLE_KEEP } from "@/lib/loops/editLoops/articleWords";
import { WHATS_NEW_PICKS_CARD_TITLE, WHATS_NEW_PICKS_KEEP } from "@/lib/loops/editLoops/whatsNewPicksWords";
import { WHATS_NEW_CARD_TITLE, WHATS_NEW_KEEP } from "@/lib/loops/editLoops/whatsNewWords";
import { WORK_DECISION_CARD_TITLE, WORK_DECISION_CARD_WORDS, WORK_DECISION_KEEP } from "@/lib/loops/editLoops/workDecisionWords";
import { WORK_CARD_TITLE, WORK_KEEP } from "@/lib/loops/editLoops/workWords";
import { RETRO_HELP_HREF } from "@/lib/loops/retro/words";
import { signupLinksExample } from "@/components/help/pages/signup-links";
import { accessDeniedMessage } from "@/lib/auth/accessDenied";
import { SIGNUP_LINKS_ERRORS } from "@/lib/signupLinks/words";
import { WHATS_NEW_HELP_A_DAY, WHATS_NEW_HELP_CREDITS, WHATS_NEW_HELP_FRESH_DAYS, WHATS_NEW_HELP_SORTED } from "@/components/help/pages/whats-new-from-pull-requests";
import { SECTION_FRESH_DAYS } from "@/lib/whatsNew/newsletter";
import { CURRENT_CREDIT_TABLE } from "@/lib/plans/credits";
import { WHATS_NEW_DRAFTS_A_DAY, WHATS_NEW_KINDS } from "@/lib/types/whatsNew";
import { MAX_CANDIDATES } from "@/lib/whatsNew/candidates";
import { WHATS_NEW_WORDS } from "@/lib/whatsNew/words";
import { NO_FEED_MESSAGE, NO_SOURCE_NAMED, NONE_READ_YET, NOT_SORTED, SIGNAL_NEEDS, THEIR_OWN_RESEARCH, namesLine, readsMonthText } from "@/lib/publishers/words";
import { NO_SUGGESTIONS, WATCH_AS_PUBLISHER } from "@/lib/publishers/suggestWords";
import { PRESS_LEFT_OUT_TITLE, PRESS_SOURCES_TITLE, PRESS_TITLE, READ_FIGURE_FOUND, leftOutLine, leftOutMoreLine, pressBadge } from "@/lib/publishers/pressWords";
import { NEWER_SOURCE_EXAMPLE, newerSourceDetail } from "@/lib/content/blog/newerSourceReason";
import { KIND_SAID, NOTHING_FITS_SAID } from "@/lib/content/blog/refreshWords";
import { figureLine, ownDataNote } from "@/lib/brandFigures/words";
import { ARRIVED_FROM } from "@/lib/connect/arrivals";
import { FIGURE_FLOOR, TOTAL_LIMITS } from "@/lib/metrics/productTotals";
import { BRAND_FIGURE_LIMITS } from "@/lib/types/brandFigure";
import { watchByPlanText } from "@/lib/plans/catalog";
import { changeWords, lookWords, WORK_COPY } from "@/lib/work/screenWords";
import { CHAT_CHOICE_COPY, DRAFT_DAYS } from "@/lib/work/draft";
import { alreadyAddedLine, SUGGESTION_DAYS } from "@/lib/work/suggestion";
import { HOW_IT_WENT_WORDS } from "@/components/admin/brand-kit/strategyMessages";
import { SUGGEST_WORDS, basedOnLine, cantSeeLine } from "@/lib/brandStrategy/suggestRules";
import { KEY_CALL_LIMIT, KEY_CALL_ORG_LIMIT } from "@/lib/work/keys/http";
import { AGENT_WAITING_MAX, KEY_LIST_LIMIT, KEY_LIST_MAX, KEY_LIST_ORG_LIMIT, KEY_WRITE_LIMIT, PLAN_PART_CHARS } from "@/lib/work/keyTools";
import { connectLines, keyExpiryWords, workKeyUrls } from "@/lib/work/keys/screenWords";
import { isBuilderKeyApp, WORK_KEY_APPS, WORK_KEY_LIMITS, WORK_KEY_SCAN_PATTERN } from "@/lib/work/keys/types";
import { agentWaitingExpiryLine, KEY_CALL_MESSAGES, WORK_KEY_LINES, WORK_KEY_MESSAGES } from "@/lib/work/keys/words";
import { agentSuggestionOtherRegion } from "@/lib/work/screenWords";
import { WORK_LIMITS } from "@/lib/work/types";
import { APPROVE_REASON_LABEL, SIGNAL_COPY, WORK_MESSAGES } from "@/lib/work/words";
import { DELIVERY_WORDS, permissionLine, slowDownLine, stampLine } from "@/lib/work/delivery/words";
import { SHIP_LIMITS } from "@/lib/work/shipPath/types";
import { nextShipWords, SHIP_AGENT_NOTE, SHIP_COPY, shipSourceLine } from "@/lib/work/shipPath/words";
import { DELIVERY_RUNG_WORDS } from "@/lib/work/delivery/view";
import { STOPPED_LINES } from "@/lib/work/sessions/context";
import { WORK_SESSION_LIMITS } from "@/lib/work/sessions/types";
import { KEY_CAN_RULES_WORDS } from "@/lib/work/keys/screenWords";
import { actNames, letsAgentsAct } from "@/lib/work/rules/check";
import { RULE_LIMITS } from "@/lib/work/rules/types";
import { againWords, confirmLine, foldedWords, OFFER_SAYS, readWords, RULE_NOTE, RULES_COPY, RULES_UNREAD_AGENT, seenWords } from "@/lib/work/rules/words";
import { hookAlertTitle, TRANSCRIPT_COPY, TRANSCRIPT_MESSAGES, transcriptOffLine } from "@/lib/work/sessions/transcriptWords";
import { SESSION_AGENT_LINES, SESSION_COPY, SESSION_STATUS_WORDS, transcriptOpenersLine } from "@/lib/work/sessions/view";
import { copyForAgentLine } from "@/lib/work/taskAgents";
import { claimsIn } from "@/lib/raise/docs/claims";
import { CAP_CLOSED_WORDS, CAP_UNCHECKED_WORDS, capNotCheckedWords, capReadersOnlyWords, capTableWords, capWordsWithoutTakeOut } from "@/lib/raise/capTableMatch";
import { capLeftOutWords } from "@/lib/raise/docs/capPlaces";
import { leftOutWords } from "@/lib/canvas/kinds/raiseUpdate";
import { block, slide } from "@/lib/raise/docs/testing/fixtures";
import { CHANGE_WARNINGS, CHECK_WORDS as DECK_CHECK_WORDS, LIST_WORDS as RAISE_LIST_WORDS, MONTH_NUMBER_WORDS, RAISE_MESSAGES as DECK_MESSAGES, SCRIPT_WORDS, SLIDES_WORDS } from "@/lib/raise/docs/words";
import { NUMBER_NOTES } from "@/lib/raise/updates/words";


/**
 * Keeps the help pages true to the app: every link and section exists, every
 * route a page sends you to is real, every message a page quotes is still one
 * the app shows, and the copy keeps to house style (no dashes as punctuation).
 */

// The pages are read with every switched section shown (Brand › What we've seen points at one), so
// their links and copy are checked too.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_BRAND_NOTES_ENABLED = "true";
  process.env.NEXT_PUBLIC_COMPETITORS_ENABLED = "true";
  process.env.BRAND_SKILLS_ENABLED = "true";
  process.env.CAROUSELS_ENABLED = "true";
  process.env.NEXT_PUBLIC_BRAND_NOTES_QUESTIONS_ENABLED = "true";
  process.env.NEXT_PUBLIC_BRAND_NOTES_REST_ENABLED = "true";
  process.env.NEXT_PUBLIC_BRAND_MAP_SITUATION_ASK_ENABLED = "true";
  process.env.NEXT_PUBLIC_BRAND_STRATEGY_ENABLED = "true";
  process.env.NEXT_PUBLIC_CONTENT_STRATEGY_ENABLED = "true";
  process.env.NEXT_PUBLIC_BLOG_AI_SUMMARY_LINKS_ENABLED = "true";
  process.env.LAUNCH_SITE_SIGNUPS_ENABLED = "true";
  process.env.SITES_COMPONENTS_ENABLED = "true";
  process.env.SITES_PAGE_KEYS_ENABLED = "true";
  process.env.SITES_PAGES_ENABLED = "true";
  process.env.SITES_LOOKS_ENABLED = "true";
  // Website builder slice 4: keys that open Sites, and Build in Antigravity with its help page.
  process.env.SITES_MCP_ENABLED = "true";
  // Apps that sign in with YouGrow (website builder 9): Work keys' section and the messages it quotes.
  process.env.MCP_SIGN_IN_ENABLED = "true";
  process.env.SITES_EDITOR_DOOR_ENABLED = "true";
  // Website builder slice 5: block pages, Publish and the page view, with Make a page for your idea.
  process.env.SITES_BLOCKS_ENABLED = "true";
  process.env.SITES_PUBLISH_ENABLED = "true";
  process.env.SITES_EDITOR_ENABLED = "true";
  // Website builder slice 7: every block, arranging, page pictures and View a version, on Make a page.
  process.env.SITES_FULL_EDITOR_ENABLED = "true";
  // Website builder slice 6: Vizzy plans, writes and changes an idea's page, on Make a page and Plan and usage.
  process.env.VIZZY_SITES_ENABLED = "true";
  // Page addresses proven by a tag (Work task 34), on Put your waitlist on any page and Grow your Base44 app.
  process.env.SITES_TAG_VERIFY_ENABLED = "true";
  // Pages from an editor (website builder 10), with an address to publish at: Publish a page you built.
  process.env.SITES_HOSTING_ENABLED = "true";
  process.env.SITES_PAGES_HOST = "pages.example.com";
  process.env.AUDIENCE_PERSON_LINKS_ENABLED = "true";
  process.env.AUDIENCE_ONE_VIEW_ENABLED = "true";
  process.env.ONTOLOGY_PERSON_IDS_ENABLED = "true";
  process.env.AUDIENCE_FIELDS_ENABLED = "true";
  process.env.AUDIENCE_FIELD_FILTERS_ENABLED = "true";
  process.env.AUDIENCE_ADD_PERSON_ENABLED = "true";
  process.env.AUDIENCE_TIMELINE_ENABLED = "true";
  process.env.AUDIENCE_VIZZY_FIELDS_ENABLED = "true";
  process.env.AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED = "true";
  process.env.AUDIENCE_VIZZY_ADD_PERSON_ENABLED = "true";
  process.env.CRM_VIEWS_ENABLED = "true";
  // The investor and funding board, with its follow-ups in Review.
  process.env.RAISE_PIPELINE_ENABLED = "true";
  process.env.RAISE_FOLLOWUPS_ENABLED = "true";
  process.env.NEXT_PUBLIC_EDIT_MODE_ENABLED = "true";
  process.env.NEXT_PUBLIC_EDIT_MODE_EMAILS_ENABLED = "true";
  process.env.NEXT_PUBLIC_NEWSLETTER_MARKDOWN_EMAIL_ENABLED = "true";
  process.env.NEXT_PUBLIC_EDIT_MODE_VIZZY_ENABLED = "true";
  process.env.EDIT_MODE_VIZZY_LEARNING_ENABLED = "true";
  process.env.EDIT_MODE_LEARNING_FOLLOWS_VIZZY_ENABLED = "true";
  process.env.NEXT_PUBLIC_SEARCH_ENABLED = "true";
  process.env.CONTENT_LANGUAGE_ENABLED = "true";
  process.env.LANGUAGE_READERS_ENABLED = "true";
  process.env.ASSET_TRANSLATIONS_ENABLED = "true";
  process.env.PAGE_LANGUAGES_ENABLED = "true";
  process.env.BRAND_SIGNALS_ENABLED = "true";
  process.env.SIGNALS_DATAFORSEO_ENABLED = "true";
  process.env.BRAND_MAP_NEXT_UP_ENABLED = "true";
  process.env.CREATE_ARTICLE_AUTOPILOT_ENABLED = "true";
  // Next up keeps up: its lines in Next up, Autopilot and Review, so their links and style are checked too.
  process.env.NEXT_UP_KEEP_UP_ENABLED = "true";
  process.env.COMPETITORS_ENABLED = "true";
  process.env.COMPETITOR_ARTICLES_ENABLED = "true";
  process.env.COMPETITOR_ARTICLES_PLANNING_ENABLED = "true";
  process.env.COMPETITOR_COVERAGE_ENABLED = "true";
  process.env.CREATE_BLOG_CITABLE_ENABLED = "true";
  process.env.CREATE_BLOG_OUTLINE_ENABLED = "true";
  // Publishers: Brand › Who we watch and its section on Your brand, with Suggested publishers.
  process.env.PUBLISHERS_ENABLED = "true";
  // Publisher reads: the articles on your subjects read in full, in the same section.
  process.env.PUBLISHER_ARTICLES_ENABLED = "true";
  // Suggested publishers: where they come from, and Dismiss, in the same section.
  process.env.PUBLISHER_SUGGEST_ENABLED = "true";
  // The press in the article: What the press says on Write and schedule's #write.
  process.env.PUBLISHER_SOURCES_ENABLED = "true";
  process.env.BLOG_DATES_ENABLED = "true";
  process.env.BLOG_FRESHNESS_ENABLED = "true";
  process.env.BLOG_REFRESH_ENABLED = "true";
  process.env.REFRESH_THEIR_POINTS_ENABLED = "true";
  // Newer sources: the reason on Write and schedule's #freshness, and the review's evidence on #refresh.
  process.env.PUBLISHER_REFRESH_ENABLED = "true";
  process.env.CONTENT_APPROVED_EXAMPLES_ENABLED = "true";
  process.env.BRAND_MAP_ENABLED = "true";
  process.env.BRAND_MAP_PAGES_ENABLED = "true";
  process.env.BLOG_LIVE_WATCH_ENABLED = "true";
  process.env.NEXT_PUBLIC_BLOG_DATES_ENABLED = "true";
  process.env.NEXT_PUBLIC_BLOG_FRESHNESS_ENABLED = "true";
  process.env.NEXT_PUBLIC_BLOG_REFRESH_ENABLED = "true";
  process.env.NEXT_PUBLIC_PLANS_ENABLED = "true";
  process.env.NEXT_PUBLIC_USAGE_METER_ENABLED = "true";
  process.env.NEXT_PUBLIC_CONNECTORS_ENABLED = "true";
  process.env.CONNECTORS_ENABLED = "true";
  process.env.CONNECTORS_CHAT_ENABLED = "true";
  process.env.CONNECTORS_COLLECT_ENABLED = "true";
  process.env.CONNECTORS_SEARCH_TEXT_ENABLED = "true";
  process.env.CONNECTOR_SIGNALS_ENABLED = "true";
  process.env.BRAND_MAP_SCALE_ENABLED = "true";
  // Shared connections (Connectors 3) need plans on too.
  process.env.PLANS_ENABLED = "true";
  process.env.CONNECTORS_SHARING_ENABLED = "true";
  // Brands in your organisation (Connectors 3 group 4) needs plans on too.
  process.env.ORGANISATION_JOIN_ENABLED = "true";
  // Watch limits per plan: Your brand and Plan and usage say each plan's numbers.
  process.env.WATCH_LIMITS_ENABLED = "true";
  process.env.PASSWORD_SIGNIN_ENABLED = "true";
  process.env.LAUNCH_IDEAS_ENABLED = "true";
  // Work and Vizzy's Work tools (ADR-0020): /help/work, and Work's lines on Review and approvals.
  process.env.WORK_ENABLED = "true";
  process.env.WORK_VIZZY_ENABLED = "true";
  // Quick edit on Work's list, so its lines in Your tasks and the messages it quotes are checked too.
  process.env.WORK_QUICK_EDIT_ENABLED = "true";
  // Work keys (K's Work slice): From your coding agents on Review and approvals.
  process.env.WORK_KEYS_ENABLED = "true";
  // Work's delivery line (ADR-0038): Work's #delivery, its messages and Connected accounts' GitHub lines.
  process.env.WORK_DELIVERY_ENABLED = "true";
  // How you ship (Work task 63): its section on Work, and the lines that link it, are checked too.
  process.env.WORK_SHIP_PATH_ENABLED = "true";
  // Rules for a brand's coding agents (Work task 68): their section on Work and the messages it quotes.
  process.env.WORK_RULES_ENABLED = "true";
  // Rules learned from recorded chats, part of that section and of the card's messages.
  process.env.LOOPS_ENABLED = "true";
  process.env.WORK_SESSION_LEARNING_ENABLED = "true";
  // Tell Vizzy about your business, on the hub (the switch folds in no nav switch), with Talk with
  // Vizzy by voice, so its lines and the messages it quotes are checked too.
  process.env.ONBOARDING_ENABLED = "true";
  process.env.ONBOARDING_VOICE_ENABLED = "true";
  // What YouGrow learned (image style versions, learning loops step 4) needs the image style and its loop.
  process.env.IMAGE_STYLE_VERSIONS_ENABLED = "true";
  // Settings › History (piece O part 2), with its help page.
  process.env.SETTINGS_HISTORY_ENABLED = "true";
  // Your next action as Vizzy's card, so its section and the messages it quotes are checked too.
  process.env.NEXT_ACTION_CARD_ENABLED = "true";
  // Paste a list on People (S2b), with its help page and the lines that point to it.
  process.env.RAISE_PASTE_ENABLED = "true";
  // Password help shows only when a code can be delivered too (isPasswordSigninAvailable).
  process.env.MANDRILL_API_KEY = "test-key-not-real";
  // Content › Raise kit, with its help page, and real numbers in its decks.
  process.env.RAISE_KIT_ENABLED = "true";
  process.env.RAISE_NUMBERS_ENABLED = "true";
  // Save to Google Slides (RAISE_SLIDES_EXPORT_ENABLED, with the Drive connector): its section and the messages it quotes.
  process.env.CONNECTOR_GOOGLE_DRIVE_ENABLED ??= "true";
  process.env.RAISE_SLIDES_EXPORT_ENABLED ??= "true";
  // Investor updates (S4), with their help page.
  process.env.RAISE_UPDATES_ENABLED = "true";
  // What investors said (S2c), with its help page: it needs the board and the kit.
  for (const k of ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED", "RAISE_PIPELINE_ENABLED", "RAISE_REASONS_ENABLED"]) process.env[k] ??= "true";
  // Connected accounts' GitHub link steps and messages (ADR-0030), so the messages it quotes are checked.
  process.env.GITHUB_APP_LINK_ENABLED = "true";
  // Voice chat insights (ADR-0032): the launch's box, the summary on a person's page, themes and the search kind.
  process.env.VOICE_INSIGHTS_ENABLED = "true";
  process.env.VOICE_INSIGHTS_THEMES_ENABLED = "true";
  process.env.SEARCH_INDEX_ENABLED = "true";
  process.env.SEARCH_KIND_VOICE_CHAT_ENABLED = "true";
  // Lists and boards (piece E), with Vizzy's list drafts and cards, so its page and the lines that point to it are checked.
  process.env.LISTS_ENABLED = "true";
  process.env.LISTS_VIZZY_ENABLED = "true";
  // Investors that fit (S2d), with its help page: it needs Vizzy on decks, Vizzy reading firms and lists from chat.
  for (const k of ["VIZZY_RAISE_ENABLED", "VIZZY_COMPANY_FIELDS_ENABLED", "RAISE_SHORTLIST_ENABLED"]) process.env[k] ??= "true";
  // The data room (RAISE_ROOM_ENABLED), with its help page.
  process.env.RAISE_ROOM_ENABLED ??= "true";
  // Data room links (RAISE_ROOM_LINKS_ENABLED), with its help page.
  process.env.RAISE_ROOM_LINKS_ENABLED ??= "true";
  // Ask the room (ROOM_CHAT_ENABLED), with its help page.
  process.env.ROOM_CHAT_ENABLED ??= "true";
  // Vizzy and the data room (RAISE_ROOM_VIZZY_ENABLED): its section and the message it quotes on the data room page.
  process.env.RAISE_ROOM_VIZZY_ENABLED ??= "true";
  // Who opened the room's Papermark links (RAISE_ROOM_VIEWS_ENABLED, with Papermark and MCP connectors): the data room's
  // section, its lines and messages, Connected data's Papermark section, and the line on Send the room that links to it.
  process.env.CONNECTOR_PAPERMARK_ENABLED ??= "true";
  process.env.CONNECTOR_MCP_ENABLED ??= "true";
  // Carta (CONNECTOR_CARTA_ENABLED, with MCP sign ins): Connected data's Carta section and the messages it quotes.
  process.env.CONNECTOR_CARTA_ENABLED ??= "true";
  process.env.CONNECTOR_MCP_OAUTH_ENABLED ??= "true";
  process.env.RAISE_ROOM_VIEWS_ENABLED ??= "true";
  // Application drafts (RAISE_APPLICATIONS_ENABLED), with its help page and the messages it quotes.
  process.env.RAISE_APPLICATIONS_ENABLED ??= "true";
  // The cap table in the Raise kit (RAISE_CAP_TABLE_ENABLED, with Carta): the data room's and application drafts' sections and the messages they quote.
  process.env.RAISE_CAP_TABLE_ENABLED ??= "true";
  // Google Drive files in Knowledge (KNOWLEDGE_GOOGLE_DRIVE_ENABLED, with Google Drive and Slides): the
  // knowledge page's Drive section, its link to Connected data's Drive section and the messages it quotes.
  process.env.CONNECTOR_GOOGLE_DRIVE_ENABLED ??= "true";
  process.env.KNOWLEDGE_GOOGLE_DRIVE_ENABLED ??= "true";
  // The weekly retro (learning loops step 6): its page, and its lines on Work, Review and approvals and What YouGrow learned.
  process.env.LOOPS_RETRO_ENABLED = "true";
  // Grow your Base44 app (Work task 34): its page, and its links from Connect your product and Put your waitlist on any page.
  process.env.API_V2_ENABLED = "true";
  process.env.BASE44_CONNECT_ENABLED = "true";
  // Grow your Lovable app (Work task 85): its page, its links from those two, and Built with in a product's Settings.
  process.env.LOVABLE_CONNECT_ENABLED = "true";
  // Connect your n8n product (Work task 85): its page and its link from Connect your product.
  process.env.N8N_CONNECT_ENABLED = "true";
  // YouGrow inside Base44's AI (Work task 34): route 2 on Grow your Base44 app and the guide, the Products tools, the Base44 key.
  process.env.BASE44_MCP_ENABLED = "true";
  // Lovable's AI has a key of its own: its section on Grow your Lovable app, and its lines on Work keys and Connect an AI app (Work task 85).
  process.env.LOVABLE_MCP_ENABLED = "true";
  // Consent in one place (piece F): the Consent section and its lines on five pages, and the message it quotes.
  process.env.CONSENT_RECORD_ENABLED = "true";
  // What people agree to (piece F3): its sections on six pages, their links and the messages they quote.
  process.env.CONSENT_WORDING_ENABLED = "true";
  // Link tags (Work task 82): their sections on Write and schedule and Email sending, and the messages they quote.
  process.env.LINK_TAGS_ENABLED = "true";
  // Sign-up links (Work task 81): Sign-up links and Start your brand, the lines on Sign in and passwords, and the messages they quote.
  process.env.SIGNUP_LINKS_ENABLED = "true";
  // What's new from pull requests (Work task 39): its page, and its lines on Connect your product and Write and schedule.
  process.env.NEWSLETTER_WHATS_NEW_ENABLED = "true";
  // Press releases (Work task 116): their page, and their lines on Write and schedule, Skills and Plan and usage.
  process.env.PRESS_RELEASES_ENABLED = "true";
  // Your figures (Work task 72): its sections on Connect your product and Write and schedule, and the messages it quotes.
  process.env.BRAND_FIGURES_ENABLED = "true";
});

const SRC = join(process.cwd(), "src");

interface El {
  type: unknown;
  props: Record<string, unknown> & { children?: ReactNode };
}
const isEl = (n: unknown): n is El => typeof n === "object" && n !== null && "type" in n && "props" in n;

/** Every element in a page, plain components rendered (the pages and blocks use no hooks). */
function elements(node: ReactNode, out: El[] = []): El[] {
  if (Array.isArray(node)) {
    for (const n of node) elements(n as ReactNode, out);
    return out;
  }
  if (!isEl(node)) return out;
  out.push(node);
  if (typeof node.type === "function" && typeof node.props.href !== "string") {
    elements((node.type as (p: unknown) => ReactNode)(node.props), out);
  } else {
    elements(node.props.children, out);
  }
  return out;
}

const pages = HELP_PAGES.map((p) => ({ page: p, els: elements(HELP_BODIES[p.slug]!()) }));
const anchorsOf = (slug: string) =>
  new Set(pages.find((x) => x.page.slug === slug)?.els.filter((e) => e.type === H2).map((e) => String(e.props.id)) ?? []);

function expectHelpPath(path: string, where: string) {
  const parsed = parseHelpPath(path);
  expect(parsed, `${where}: ${path}`).not.toBeNull();
  expect(Object.hasOwn(HELP_BODIES, parsed!.slug), `${where}: no page for ${path}`).toBe(true);
  if (parsed!.anchor) expect(anchorsOf(parsed!.slug).has(parsed!.anchor), `${where}: no section for ${path}`).toBe(true);
}

/** /admin/launches/new → src/app/admin/launches/new/page.tsx exists. */
function adminRouteExists(href: string): boolean {
  const path = href.split(/[?#]/)[0]!.replace(/\/$/, "");
  return existsSync(join(SRC, "app", path, "page.tsx"));
}

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

/**
 * The claim check's messages on the made-up slide the Raise kit page quotes: 188 active people on
 * Acme app, worded as weekly, strong, growing demand from thousands of teams. claimsIn builds them as
 * it does for a real slide, one a rule.
 */
const RAISE_CLAIMS = claimsIn(
  slide({
    section: "traction",
    layout: "big_number",
    headline: "Weekly sign-ups show strong growing demand from thousands of teams",
    points: ["Total sign-ups reached {{mb_active01}} teams"],
    blocks: [
      block({
        id: "mb_active01",
        meaning: "activeProductUsers",
        weeks: undefined,
        productId: "pc_acme",
        name: "Active people on Acme app",
        value: 188,
        display: "188",
        periodWords: "in the last 14 days",
        source: { kind: "product" },
      }),
    ],
  }),
).map((c) => c.message);

let appSource: string | null = null;
/**
 * Whether the app really shows a message a help page quotes: it is in src outside the help, word for
 * word, or the app builds it from a connector's name, as a turned down token's message is.
 */
const shipLate = (readAt: string | null) => shipSourceLine({ at: "2026-11-23T12:10:00.000Z", followed: true, github: { readAt, why: "slow_down", triedAt: "2026-11-25T12:10:00.000Z" } }, (iso) => (iso.startsWith("2026-11-23") ? "23 Nov" : "25 Nov"));
const SHIP_LATE = shipLate("2026-11-23T12:10:00.000Z");
const SHIP_MISSING = shipLate(null);

function isAppMessage(message: string): boolean {
  appSource ??= sourceFiles(SRC)
    .filter((f) => !f.includes(join("components", "help")) && !f.includes(join("app", "help")))
    .map((f) => readFileSync(f, "utf8"))
    .join("\n")
    // Apostrophes and quotes may be written as entities or escapes in source.
    .replace(/&apos;|&#39;|\\'/g, "'")
    .replace(/&quot;|\\"/g, '"');
  if (appSource.includes(message)) return true;
  // A page from an editor: the lines with a limit in them, filled as the card fills them.
  if ([addressError("too_many"), addressError("too_short"), builtError("version_not_found")].includes(message)) return true;
  // The same for saving one: the pass's minutes, and a check about a made-up field.
  if ([UPLOAD_WORDS.passOver, builtLine(BUILT_CHECK_WORDS.ownForm, { names: "an email field in index.html" })].includes(message)) return true;
  // What the door says to somebody on no list, on a copy with sign-up links.
  if (message === accessDeniedMessage("links")) return true;
  // Settings › Sign-up links names the brand a change was about, here a made-up one.
  if (Object.values(SIGNUP_LINKS_ERRORS).map(signupLinksExample).includes(message)) return true;
  // Built from a made-up task, as the app builds it from the real one.
  if (message === alreadyAddedLine(12, "Check the test accounts")) return true;
  // The delivery line's lines built from a made-up GitHub account, task and time (ADR-0038).
  if ([permissionLine("acme"), stampLine(76), slowDownLine("14:20")].includes(message)) return true;
  // How you ship's lines when GitHub didn't answer, built with made-up days.
  if ([SHIP_LATE, SHIP_MISSING].includes(message)) return true;
  // One number's lines, built with a made-up app and day, and the tool that sees a site.
  const [GA, W] = ["Google Analytics 4", RESULT_WORDS];
  if ([W.neverSent("Your app"), W.lastOne("Tuesday 9 February", "Sunday 21 February", GA)].includes(message)) return true;
  if ([W.nothingMarked, W.notMarkedNow, W.inexact, W.numberIn, W.notTraced, W.inexactTrace].some((said) => said(GA) === message)) return true;
  // The rules card's line when a read of the recorded chats failed, built with a made-up day.
  if (message === readWords({ triedAt: "2026-12-14T09:00:00.000Z", failedAt: "2026-12-14T09:00:00.000Z" }, "UTC")) return true;
  // Lists' notices built from their limits (piece E): the Free notice, the 2,000 notice and the ceiling.
  if ([FREE_NOTICE, LIST_MESSAGES.addCap, LIST_MESSAGES.ceiling].includes(message)) return true;
  // The Raise kit's claim messages and deck notices, built from a made-up slide and made-up values.
  if (RAISE_CLAIMS.includes(message)) return true;
  if (message === CHANGE_WARNINGS.claimsFixed(5) || message === CHANGE_WARNINGS.keptFigure("Google Analytics", 11, "26 Nov") || message === CHANGE_WARNINGS.keptMonthsOff(2, "26 Nov")) return true;
  // The same for a number one month gives, built from a made-up month: too few customers, too few a year before, and none given on a refresh.
  const shares = [MONTH_NUMBER_WORDS.tooFew("Monthly customer churn", 10, "Oct 2026", 8), MONTH_NUMBER_WORDS.noneOrFewYearAgo("ChartMogul", "net revenue retention", "Oct 2026", 10)].map(MONTH_NUMBER_WORDS.leftOut);
  if ([...shares, CHANGE_WARNINGS.keptWhy(MONTH_NUMBER_WORDS.none("ChartMogul", "monthly customer churn", "Nov 2026"), 2, "26 Nov")].includes(message)) return true;
  // A number whose tool couldn't be read, on a deck and an investor update.
  if (message === CHANGE_WARNINGS.noFigure("ChartMogul", "monthly customer churn")) return true;
  // Two made-up tools' numbers on one deck, and a number that moved from one to the other, on a deck and an investor update.
  if ([DECK_CHECK_WORDS.two_tools(["Stripe", "ChartMogul"]), CHANGE_WARNINGS.movedTool(2, "monthly recurring revenue", "ChartMogul", "Stripe")].includes(message)) return true;
  if ([NUMBER_NOTES.kept("Stripe", "monthly recurring revenue", "26 Nov"), NUMBER_NOTES.moved("Monthly recurring revenue", "ChartMogul", "Stripe")].includes(message)) return true;
  // Save to Google Slides' lines built from a made-up version, chart count and font.
  if ([SLIDES_WORDS.saved(5), SLIDES_WORDS.chartsSome(1), SLIDES_WORDS.fontSwap("Gilroy", "Plus Jakarta Sans"), SLIDES_WORDS.maybeMade("Acme pre-seed, version 5")].includes(message)) return true;
  // The data room's lines from the last check Drive answered, built with a made-up day.
  if ((["lastTrashed", "lastGone", "lastNoAccess", "lastPublic", "lastLink"] as const).some((k) => ROOM_DRIVE_WORDS[k]("12 Dec") === message)) return true;
  // An idea page's privacy checks, filled with where the privacy policy link lives, as the check runner fills them.
  if ([CHECK_WORDS.privacyMissing, CHECK_WORDS.privacyDefault].some((t) => checkLine(t, { place: place("sending").label }) === message)) return true;
  // An idea page's picture checks, filled with a made-up block and made-up sizes, as the checks fill them.
  if (message === checkLine(CHECK_WORDS.pictureDescription, { field: "The Image band's picture" }) || message === checkLine(CHECK_WORDS.pictureWeight, { page: "96", pictures: "1,380" }) || message === checkLine(CHECK_WORDS.weightWithPictures, { page: "96", pictures: "420" })) return true;
  if (message === checkLine(CHECK_WORDS.pictureGone, { field: "The Image band's picture" })) return true;
  // A page picture's delete refused while another idea's page holds it, named with a made-up idea.
  if (message === PAGE_PICTURE_WORDS.inUseOn("Fernhill Sensor")) return true;
  // Who opened a Papermark link: the lines built from made-up counts, a made-up person and a made-up item.
  if ([ROOM_VIEWS_WORDS.opened(7, 3), ROOM_VIEWS_WORDS.more(1), ROOM_VIEWS_WORDS.more(2), ROOM_VIEWS_WORDS.outside(1), ROOM_VIEWS_WORDS.checked("just now")].includes(message)) return true;
  // The cap table's lines in the Raise kit, built with a made-up tool name as the app builds them from the connection's.
  if ((["role_refused", "signin_again", "account_refused", "account_unconfirmed", "no_read_grant", "connector_off", "failed"] as const).some((why) => capWhyWords(why, "Carta", "company") === message)) return true;
  if (message === capWhyWords("slowed", "Carta", "company", { minutes: 12 })) return true;
  if (message === capUnpickedWords("Carta", "company")) return true;
  // A save's notice when the cap table couldn't be read whole, built with no tool named, as for a save that stopped waiting.
  if ([CAP_TABLE_COPY.saveNotice(""), CAP_TABLE_COPY.nameNotice(""), CAP_TABLE_COPY.saveLastingNotice(""), CAP_TABLE_COPY.nameLastingNotice("")].includes(message)) return true;
  if (message === `${ROOM_VIEWS_WORDS.person("Ada Example", "2 days ago", "4 min")} · ${ROOM_VIEWS_WORDS.more(2)}`) return true;
  if (message === ROOM_VIEWS_WORDS.personOpened(ROOM_VIEWS_WORDS.personItem("Pitch deck", "2 days ago", "4 min"))) return true;
  // The cap table check's words name the tool that gives the cap table; the help page quotes them for Carta.
  if ([capTableWords("Carta"), capReadersOnlyWords("Carta"), capNotCheckedWords("Carta")].includes(message)) return true;
  // The closed refusals for Carta, and their words on a deck Vizzy drafts, where there is no number to take out.
  const closed = Object.values(CAP_CLOSED_WORDS).map((w) => w("Carta"));
  if ([...closed, ...closed.map(capWordsWithoutTakeOut)].includes(message)) return true;
  // A deck draft's left out parts, with a made-up title and headline.
  const slides = [{ headline: "Why now" }, { headline: "Product" }, { headline: "Traction" }];
  if ([capLeftOutWords("title", { title: "Acme seed round" }), capLeftOutWords("slides.3.headline", { slides }), capLeftOutWords("slides.3.points.0"), capLeftOutWords("slides.3.points.0", {}, true)].includes(message)) return true;
  // An update draft's left out lines with a cap reason: a line, the title alone, the title with a line, for a member who can't read the cap table, and a line left out for each closed reason.
  const cut = { figures: 0, cap: 1, capTitle: false, capWhy: null, all: false };
  const closedCuts = [CAP_UNCHECKED_WORDS, ...closed].map((w) => ({ ...cut, capWhy: capWordsWithoutTakeOut(w) }));
  if ([cut, { ...cut, cap: 0, capTitle: true }, { ...cut, capTitle: true }, { ...cut, capWhy: capWordsWithoutTakeOut(capReadersOnlyWords("Carta")) }, ...closedCuts].some((l) => leftOutWords(l).includes(message))) return true;
  // A sign in to a tool's own MCP server says its account in the tool's word; the help page quotes the general word.
  if ([signInAccountTakenMessage("account"), signInAccountGoneMessage("account"), signedInAccountNeededMessage("account")].includes(message)) return true;
  return allConnectors().some(
    (m) =>
      [true, false].some((chat) => tokenRefusedMessage(m.name, "connected", chat) === message || tokenRefusedMessage(m.name, "connecting", chat) === message) ||
      otherAccountKeyMessage(m.name) === message ||
      keyCheckRefusedMessage(m.name) === message ||
      planRefusedMessage(m.name, m.planNeeded) === message ||
      roleRefusedMessage(m.name) === message ||
      // A tool whose keys come in kinds, and one that says its plan's reads are used up.
      keyKindMessage(m.name, "key_kind_refused", mcpMethod(m)?.verify.keyKind?.words) === message ||
      keyKindMessage(m.name, "key_kind_unknown") === message ||
      quotaUsedMessage(m.name) === message ||
      signInAgainMessage(m.name) === message ||
      signerPicksMessage(m.name, mcpAccountNoun(m) ?? "account") === message ||
      accountUnconfirmedMessage(m.name, mcpAccountNoun(m) ?? "account") === message ||
      (!!m.onePerBrand && onePerBrandMessage(m.name) === message),
  );
}

describe("the help pages", () => {
  it("each has a body, a drawer loader, a page route and a Markdown copy", () => {
    for (const p of HELP_PAGES) {
      expect(Object.hasOwn(HELP_BODIES, p.slug), p.path).toBe(true);
      expect(Object.hasOwn(HELP_LOADERS, p.slug), p.path).toBe(true);
      expect(existsSync(join(SRC, "app", p.path, "page.tsx")), p.path).toBe(true);
      expect(existsSync(join(SRC, "app", `${p.path}.md`, "route.ts")), `${p.path}.md`).toBe(true);
    }
    expect(Object.keys(HELP_BODIES).sort()).toEqual(HELP_PAGES.map((p) => p.slug).sort());
  });

  it("never hand a body that takes props to Next.js as the page itself", () => {
    // Next.js checks a page's props against its own PageProps, so `export default SomeHelp` breaks
    // the build once SomeHelp takes HelpBodyProps. Such a body is wrapped in a Page of its own.
    for (const p of HELP_PAGES) {
      const route = readFileSync(join(SRC, "app", p.path, "page.tsx"), "utf8");
      const direct = route.match(/^export default ([A-Za-z0-9_]+);/m)?.[1];
      if (!direct) continue;
      const from = route.match(new RegExp(`import ${direct} from "@/(components/help/pages/[^"]+)"`))?.[1];
      expect(from, `${p.path}: ${direct} is not a help body`).toBeDefined();
      const body = readFileSync(join(SRC, `${from}.tsx`), "utf8");
      expect(body.includes("HelpBodyProps"), `${p.path}: wrap ${direct} in export default function Page()`).toBe(false);
    }
  });

  it("render as Markdown, one heading first, and are listed in llms.txt", () => {
    const index = helpLlmsTxt("https://app.example.com");
    for (const p of HELP_PAGES) {
      const md = helpPageMarkdown(p.slug, "https://app.example.com")!;
      expect(md, p.path).toMatch(/^# \S/);
      // Build your page in your editor takes Build in Antigravity's place only while
      // SITES_MORE_EDITORS_ENABLED is on, so the two are never listed together:
      // build-in-your-editor.test.ts checks its listing with the switch on.
      if (p.slug === "build-in-your-editor") continue;
      // See what moved needs the Insights page, whose nav switches stay off here: brandResultSwitch.test.ts checks its listing.
      if (p.slug === "see-what-moved") continue;
      expect(index).toContain(`https://app.example.com${p.path}.md`);
    }
  });

  it("link only to help sections that exist and app pages that exist", () => {
    for (const { page, els } of pages) {
      for (const el of els) {
        const href = el.props.href;
        if (typeof href !== "string") continue;
        if (href.startsWith("/help")) expectHelpPath(href, page.path);
        else if (href.startsWith("/admin")) expect(adminRouteExists(href), `${page.path} links to ${href}`).toBe(true);
        else if (href.startsWith("/developers")) expect(existsSync(join(SRC, "app", href.split("#")[0]!, "page.tsx")), href).toBe(true);
      }
    }
  });

  // Read from the source, so a section only a switch shows is checked too: the pages above are drawn with every switch off.
  it("link only to app pages that exist in the sections a switch shows", () => {
    for (const file of sourceFiles(join(SRC, "components/help/pages"))) {
      for (const [, href] of readFileSync(file, "utf8").matchAll(/href="(\/admin[^"]*)"/g)) {
        expect(adminRouteExists(href!), `${file.slice(SRC.length + 1)} links to ${href}`).toBe(true);
      }
    }
  });

  it("quote only messages the app really shows", () => {
    for (const { page, els } of pages) {
      for (const el of els.filter((e) => e.type === Messages)) {
        for (const [message] of el.props.rows as Array<[string, ReactNode]>) {
          expect(isAppMessage(message), `${page.path} quotes "${message}", which isn't in src`).toBe(true);
        }
      }
    }
  });

  it("use no dashes as punctuation", () => {
    for (const p of HELP_PAGES) {
      const text = helpPageMarkdown(p.slug, "https://app.example.com")!;
      for (const line of text.split("\n")) {
        expect(/[–—]/.test(line), `${p.path}: ${line}`).toBe(false);
        expect(/\S - \S/.test(line), `${p.path}: ${line}`).toBe(false);
      }
    }
  });
});

describe("People in place of Audience", () => {
  const PEOPLE_PAGES = ["your-audience", "people", "connect-your-product", "plan-and-usage"];
  const md = (slug: string, people: boolean) => docToMarkdown(HELP_BODIES[slug]!({ people }), "https://app.example.com");

  it("the pages that name the area say People while it is on, and never Audience", () => {
    for (const slug of PEOPLE_PAGES) {
      const text = md(slug, true);
      expect(text, slug).not.toMatch(/\bAudience\b/);
      for (const line of text.split("\n")) {
        expect(/[–—]/.test(line) || /\S - \S/.test(line), `${slug}: ${line}`).toBe(false);
      }
    }
    expect(md("your-audience", true)).toMatch(/^# People\n/);
    expect(md("people", true)).toContain("See [People](https://app.example.com/help/your-audience.md)");
  });

  it("keep Audience while it is off", () => {
    expect(md("your-audience", false)).toMatch(/^# Your audience\n/);
    expect(md("your-audience", false)).toContain("Audience");
    expect(md("connect-your-product", false)).toContain("A page for each user in Audience");
  });

  it("list the People list's page as People, keeping its slug", () => {
    expect(helpPage("your-audience", { people: true })).toMatchObject({ label: "People", path: "/help/your-audience" });
    expect(helpPage("your-audience", { people: false })?.label).toBe("Your audience");
    // The server's answer, used by the /help navigation, llms.txt and the page title.
    expect(shownHelpPages().find((p) => p.slug === "your-audience")?.label).toBe("Your audience");
    vi.stubEnv("NEXT_PUBLIC_NAV_V2_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED", "true");
    vi.stubEnv("NEXT_PUBLIC_NAV_PEOPLE_ENABLED", "true");
    try {
      expect(shownHelpPages().find((p) => p.slug === "your-audience")?.label).toBe("People");
      expect(helpPage("your-audience")?.label).toBe("People");
      expect(md("your-audience", isPeopleNameEnabled())).toMatch(/^# People\n/);
      expect(helpPageMarkdown("your-audience", "https://app.example.com")).toMatch(/^# People\n/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("links into the help", () => {
  const SETUP = {
    domainVerified: false,
    senderDetails: false,
    logo: false,
    voice: false,
    emailStyle: false,
    knowledge: false,
    brandMapSaved: false,
    social: false,
    git: false,
  };
  const SIGNALS: GrowthSignals = {
    activeLaunches: 0,
    firstLaunchId: null,
    welcomeEmailLive: false,
    signups: 0,
    workspaces: 0,
    firstWorkspaceId: null,
    postsScheduled: 0,
    newslettersSent: 0,
    lifecycle: true,
    products: 0,
    firstProductId: null,
    catalogReady: false,
    eventsReceived: false,
    journeys: 0,
    firstJourneyId: null,
    journeyPublished: false,
    journeyLive: false,
    invited: 0,
    setup: SETUP,
  };

  it("every Home step, checklist step and page's How to points at a real section", () => {
    for (const st of computeGrowth(SIGNALS).stages.flatMap((s) => s.steps)) expectHelpPath(st.howTo!, `Home: ${st.label}`);
    const launch = launchChecklist({
      campaignId: "c1",
      signups: 1,
      welcomeLive: false,
      spotsPerReferral: 0,
      newslettersSent: 0,
      invites: { lockText: null, invited: 0, signedUp: 0 },
      guide: true,
    });
    for (const st of launch) expectHelpPath(st.howTo!, `Launch checklist: ${st.label}`);
    for (const [id, path] of Object.entries(SETUP_HOW_TO)) expectHelpPath(path, `Product setup: ${id}`);
    for (const path of HELP_PLACES) expectHelpPath(path, "How to button");
  });

  it("Home's steps link to app pages that exist", () => {
    for (const st of computeGrowth(SIGNALS).stages.flatMap((s) => s.steps)) {
      expect(adminRouteExists(st.href), `${st.label}: ${st.href}`).toBe(true);
    }
  });

  it("the How to button picks the most specific page", () => {
    expect(helpFor("/admin")).toBe("/help");
    expect(helpFor("/admin/account")).toBe("/help/email-sending");
    expect(helpFor("/admin/account/connections")).toBe("/help/connected-accounts");
    expect(helpFor("/admin/account/signup-links")).toBe("/help/signup-links");
    expect(helpFor("/admin/launches/c1/invites")).toBe("/help/invite-your-waitlist");
    expect(helpFor("/admin/launches/c1/canvas")).toBe("/help/make-a-page");
    expect(helpFor("/admin/workspace/w1/curate/grounding")).toBe("/help/programmes-and-knowledge#knowledge");
    expect(helpFor("/admin/workspace/w1/curate/idea-board")).toBe("/help/write-and-schedule#scrapbook");
    expect(helpFor("/admin/workspace/w1/curate")).toBe("/help/write-and-schedule#scrapbook");
    expect(helpFor("/admin/workspace/w1/templatize")).toBe("/help/write-and-schedule#write");
    expect(helpFor("/admin/lifecycle/j1")).toBe("/help/onboarding-journeys");
    expect(helpFor("/admin/somewhere-new")).toBe("/help");
  });

  it("sends Work's pages to the Work page, and leaves /admin/workspace its own", () => {
    expect(helpFor("/admin/work")).toBe("/help/work");
    expect(helpFor("/admin/work/73")).toBe("/help/work");
    expect(helpFor("/admin/work/new")).toBe("/help/work#tasks");
    expect(helpFor("/admin/work/log")).toBe("/help/work#log");
    expect(helpFor("/admin/workspace")).toBe("/help/programmes-and-knowledge#start");
    expect(helpFor("/admin/workspace/w1/templatize")).toBe("/help/write-and-schedule#write");
    expect(helpFor("/admin/workspaces")).toBe("/help/programmes-and-knowledge#start");
    expect(HELP_PLACES).toEqual(expect.arrayContaining(["/help/work", "/help/work#tasks", "/help/work#log"]));
  });

  it("sends Work keys and a task's plan pages to Work keys' help, and a task's own page to Work's", () => {
    expect(helpFor("/admin/work/keys")).toBe("/help/work-keys");
    expect(helpFor("/admin/work/76/plans/plan")).toBe("/help/work-keys#plans");
    expect(helpFor("/admin/work/76/plans/build")).toBe("/help/work-keys#plans");
    expect(helpFor("/admin/work/76")).toBe("/help/work");
    expect(helpFor("/admin/work/keysmith")).toBe("/help/work");
    expect(HELP_PLACES).toEqual(expect.arrayContaining(["/help/work-keys", "/help/work-keys#plans"]));
  });

  it("opens the People list's page from the People area only with People on", () => {
    expect(helpFor("/admin/crm")).toBe("/help/people");
    expect(helpFor("/admin/crm/people/pu_3f9a")).toBe("/help/people");
    expect(helpFor("/admin/crm", { people: true })).toBe("/help/your-audience");
    expect(helpFor("/admin/crm/people/ct_9b2e", { people: true })).toBe("/help/your-audience");
    // Only the People area changes.
    expect(helpFor("/admin/lifecycle/j1", { people: true })).toBe("/help/onboarding-journeys");
    expect(HELP_PLACES).toEqual(expect.arrayContaining(["/help/people", "/help/your-audience"]));
  });

  it("sends Browse, a connector's pages and Connected to Connected data, and Accounts to Connected accounts", () => {
    expect(helpFor("/admin/account/connections")).toBe("/help/connected-accounts");
    expect(helpFor("/admin/account/connections/browse")).toBe("/help/connected-data#connect");
    expect(helpFor("/admin/account/connections/search-console")).toBe("/help/connected-data#connect");
    expect(helpFor("/admin/account/connections/google-analytics/pick")).toBe("/help/connected-data#connect");
    expect(helpFor("/admin/account/connections/connected")).toBe("/help/connected-data#connected");
  });

  it("sends Plan and usage and Add Brand to the plans page while its switch is on", () => {
    expect(helpFor("/admin/account/billing")).toBe("/help/plan-and-usage");
    expect(helpFor("/admin/brands/new")).toBe("/help/plan-and-usage#brands");
    expect(HELP_PLACES).toContain("/help/plan-and-usage");
  });
});

describe("ideas on Launch and waitlist", () => {
  afterEach(() => vi.unstubAllEnvs());
  // What people agree to (F3) has its own section; these tests are about ideas alone.
  const md = (ideas: boolean) => docToMarkdown(HELP_BODIES["launch-and-waitlist"]!({ ideas, consentWording: false }), "https://app.example.com");
  const ids = (ideas: boolean) =>
    elements(HELP_BODIES["launch-and-waitlist"]!({ ideas, consentWording: false }))
      .filter((e) => e.type === H2)
      .map((e) => String(e.props.id));

  it("explain a launch's idea and handing it off while ideas are on, keeping the sections others link to", () => {
    expect(ids(true)).toEqual(expect.arrayContaining(["create", "idea", "welcome", "share", "hand-off", "check", "messages"]));
    const text = md(true);
    expect(text).toContain("**Hypothesis (optional)**");
    expect(text).toContain("Set to Testing by you on 18 Nov.");
    expect(text).toContain("**Also close the waitlist**");
    expect(text).toContain("**Just a list**");
    expect(text).toContain("Your launch is made. Add the hypothesis on its Overview.");
  });

  it("promise comparing launches only where the launches list is (nav v2)", () => {
    expect(ids(true)).not.toContain("compare");
    vi.stubEnv("NEXT_PUBLIC_NAV_V2_ENABLED", "true");
    expect(ids(true)).toContain("compare");
    const text = md(true);
    expect(text).toContain("**Compare side by side**");
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
    for (const el of elements(HELP_BODIES["launch-and-waitlist"]!({ ideas: true }))) {
      const href = el.props.href;
      if (typeof href === "string" && href.startsWith("/admin")) expect(adminRouteExists(href), href).toBe(true);
      if (typeof href === "string" && href.startsWith("/help")) expectHelpPath(href, "/help/launch-and-waitlist");
    }
  });

  it("say nothing about ideas while they are off", () => {
    vi.stubEnv("NEXT_PUBLIC_NAV_V2_ENABLED", "true");
    expect(ids(false)).toEqual(["create", "who-its-for", "welcome", "share", "own-form", "voice-insights", "close", "check", "messages"]);
    const text = md(false);
    for (const word of ["Hypothesis", "Idea card", "Just a list", "Hand off", "Compare"]) expect(text).not.toContain(word);
  });

  it("say whose words are used for who an idea is for, and promise the brand map's only while it shows", () => {
    const section = (text: string) => text.slice(text.indexOf("## Say who it's for"), text.indexOf("## Turn on the welcome email"));
    const off = section(md(true));
    expect(off).toContain("Until then, we leave it out.");
    expect(off).not.toMatch(/brand map|brand-kit|own words|needs nothing here/);
    vi.stubEnv("NEXT_PUBLIC_BRAND_MAP_ENABLED", "true");
    const on = section(md(true));
    expect(on).toContain("/admin/brand-kit/map");
    expect(on).toContain("If it says neither, we leave it out.");
    for (const label of ["Use the brand's own words", "Use your brand voice"]) expect(on).toContain(`**${label}**`);
    for (const text of [off, on]) {
      for (const label of ["Settings", "Strategy & Context", "Who it's for", "Tone", "Save changes"]) expect(text).toContain(`**${label}**`);
      for (const line of text.split("\n")) {
        expect(dashesIn(line), line).toEqual([]);
        expect(aiTellsIn(line), line).toEqual([]);
      }
    }
  });

  it("show In more than one launch on the People list's page only while ideas are on", () => {
    const people = (ideas: boolean) => docToMarkdown(HELP_BODIES["your-audience"]!({ people: true, ideas }), "https://app.example.com");
    expect(people(true)).toContain("**In more than one launch**");
    expect(people(false)).not.toContain("In more than one launch");
  });
});

describe("Ideas in place of Launches", () => {
  afterEach(() => vi.unstubAllEnvs());
  /** Every section a body can show, so every line is read. */
  const ALL: HelpBodyProps = {
    people: true,
    fields: true,
    fieldFilters: true,
    addPerson: true,
    timeline: true,
    vizzyFields: true,
    vizzyTextFields: true,
    vizzyAddPerson: true,
    catalogHistory: true,
    connectorsChat: true,
    connectorsCollect: true,
    connectorsSearchText: true,
    connectorSignals: true,
    brandMapScale: true,
    searchFamily: true,
    ideas: true,
    work: true,
    workVizzy: true,
    workKeys: true,
  };
  // Told, not read: the How to drawer renders in the browser, where server switches read off.
  const body = (slug: string, ideaWords: boolean) => HELP_BODIES[slug]!({ ...ALL, ideaWords });
  const md = (slug: string, ideaWords: boolean) => docToMarkdown(body(slug, ideaWords), "https://app.example.com");
  /** The words on as the server sees them: nav v2 phase 3 and the words switch (LAUNCH_IDEAS_ENABLED is on above). */
  const wordsOnServer = () => {
    for (const name of ["NEXT_PUBLIC_NAV_V2_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED", "NEXT_PUBLIC_NAV_IDEAS_ENABLED"]) {
      vi.stubEnv(name, "true");
    }
  };

  /** "launch" kept on purpose while the words are on. */
  const KEPT = [
    // Home's stage 4, and help's "4 · Launch product".
    "Launch product",
    // The general sense: an example of what to ask Vizzy, and a competitor's news about itself.
    "about our launch",
    "such as a launch or an award",
    // Work's Must have: before a business launches or opens, whatever it calls its ideas.
    "before you launch or open",
    // The public API's own message (409 launch_closed). Piece K renames the API.
    "This launch is archived, so it takes no new sign-ups.",
  ];
  /**
   * Each line that names a launch as people read it. Link addresses (slugs, anchors, /admin/launches)
   * and identifiers (launch_closed, LAUNCH_SITE_SIGNUPS_ENABLED) aren't read; nor is Launched, the
   * idea status.
   */
  function launchesIn(text: string): string[] {
    let rest = text.replace(/\]\([^)]*\)/g, "]").replace(/\b\w*_\w*\b/g, "");
    for (const kept of KEPT) rest = rest.split(kept).join("");
    return rest.split("\n").filter((line) => /\blaunch(es)?\b/i.test(line));
  }

  it("never say launch on any page while the words are on, apart from what is kept on purpose", () => {
    vi.stubEnv("NEXT_PUBLIC_NAV_V2_ENABLED", "true");
    for (const p of HELP_PAGES) expect(launchesIn(md(p.slug, true)), p.path).toEqual([]);
  });

  it("say idea where they said launch, in the screens' own words", () => {
    vi.stubEnv("NEXT_PUBLIC_NAV_V2_ENABLED", "true");
    const launch = md("launch-and-waitlist", true);
    for (const words of [
      "# Idea and waitlist",
      "## Create an idea",
      "**New idea**",
      "Type an **Idea name**",
      "**Create idea**",
      "**Idea checklist**",
      "**Archive idea**",
      "## Compare ideas side by side",
      "**All ideas**",
      "In more than one idea",
      '"Idea name is required."',
      "Your idea is made. Add the hypothesis on its Overview.",
    ]) {
      expect(launch, words).toContain(words);
    }
    expect(md("", true)).toContain("## 2. Idea");
    expect(md("", true)).toContain("[Create an idea]");
    expect(md("", true)).toContain("## 4. Launch product");
    expect(md("newsletter-from-your-site", true)).toContain("## Make the newsletter waitlist");
    expect(md("newsletter-from-your-site", true)).toContain("On the Idea card, tick **Just a list**");
    expect(md("your-audience", true)).toContain("**In more than one idea**");
    expect(md("your-audience", true)).toContain("**Ideas**: each idea they joined");
    expect(md("plan-and-usage", true)).toContain("| Live ideas |");
    expect(md("invite-your-waitlist", true)).toContain('"This idea is archived."');
    expect(md("email-style", true)).toContain("Next: [Idea and waitlist]");
  });

  it("keep today's words while they are off", () => {
    vi.stubEnv("NEXT_PUBLIC_NAV_V2_ENABLED", "true");
    const launch = md("launch-and-waitlist", false);
    for (const words of ["# Launch and waitlist", "## Create a launch", "**New launch**", "Type a **Launch name**", "**Create launch**", "**Launch checklist**", "**Archive launch**", "## Compare launches side by side", "In more than one launch"]) {
      expect(launch, words).toContain(words);
    }
    for (const words of ["# Idea and waitlist", "Create an idea", "**Idea name**", "**New idea**", "Compare ideas"]) expect(launch, words).not.toContain(words);
    expect(md("", false)).toContain("## 2. Launch");
    expect(md("newsletter-from-your-site", false)).toContain("## Make the newsletter launch");
    expect(md("your-audience", false)).toContain("**Launches**: each launch they joined");
    expect(md("plan-and-usage", false)).toContain("| Live launches |");
    expect(md("invite-your-waitlist", false)).toContain('"This launch is archived."');
    expect(md("email-style", false)).toContain("Next: [Launch and waitlist]");
    // The server's answer, used by /help, llms.txt and the page titles: off in this file.
    expect(helpPage("launch-and-waitlist")?.label).toBe("Launch and waitlist");
    expect(helpGroups().find((g) => g.key === "launch")?.label).toBe("2 · Launch");
    expect(helpLlmsTxt("https://app.example.com")).toContain("launch a waitlist");
  });

  it("quote only messages the screens show with the words on, written out in full", () => {
    vi.stubEnv("NEXT_PUBLIC_NAV_V2_ENABLED", "true");
    for (const p of HELP_PAGES) {
      for (const el of elements(body(p.slug, true)).filter((e) => e.type === Messages)) {
        for (const [message] of el.props.rows as Array<[string, ReactNode]>) {
          expect(isAppMessage(message), `${p.path} quotes "${message}", which isn't in src`).toBe(true);
        }
      }
    }
  });

  it("keep house style and link only to sections and pages that exist, with the words on", () => {
    vi.stubEnv("NEXT_PUBLIC_NAV_V2_ENABLED", "true");
    for (const p of HELP_PAGES) {
      const on = md(p.slug, true);
      for (const line of on.split("\n")) expect(dashesIn(line), `${p.path}: ${line}`).toEqual([]);
      // The words add none of the AI tells (a page may already use one, such as "Unlock invites").
      expect(aiTellsIn(on).sort(), p.path).toEqual(aiTellsIn(md(p.slug, false)).sort());
      for (const el of elements(body(p.slug, true))) {
        const href = el.props.href;
        if (typeof href !== "string") continue;
        if (href.startsWith("/help")) expectHelpPath(href, p.path);
        else if (href.startsWith("/admin")) expect(adminRouteExists(href), `${p.path} links to ${href}`).toBe(true);
      }
    }
  });

  it("list Launch and waitlist as Idea and waitlist under 2 · Idea, keeping its slug, when told or when the server says so", () => {
    // ⌘K and the How to drawer pass the shell's answer.
    expect(shownHelpPages({ ideaWords: true }).find((p) => p.slug === "launch-and-waitlist")).toMatchObject({
      label: "Idea and waitlist",
      path: "/help/launch-and-waitlist",
    });
    expect(helpPage("launch-and-waitlist", { ideaWords: true })?.summary).toBe("Create an idea, turn on the welcome email, then share your waitlist page.");
    expect(nextHelpPage("email-style", { ideaWords: true })?.label).toBe("Idea and waitlist");
    expect(helpGroups(true).map((g) => g.label)).toEqual(["", "1 · Get ready", "2 · Idea", "3 · Grow audience", "4 · Launch product", "5 · Onboard & retain", "Fix"]);
    expect(helpPage("your-audience", { ideaWords: true, fields: false })?.summary).toBe(
      "Everyone from your ideas' waitlists, your own site and your products in one list, one page per person, and erasing or exporting them everywhere.",
    );
    // The server's answer: /help's navigation, the page titles, llms.txt and every page's Markdown.
    wordsOnServer();
    expect(shownHelpPages().find((p) => p.slug === "launch-and-waitlist")?.label).toBe("Idea and waitlist");
    expect(helpGroups().find((g) => g.key === "launch")?.label).toBe("2 · Idea");
    expect(helpMetadata("launch-and-waitlist").title).toBe("Idea and waitlist · YouGrow Help");
    const index = helpLlmsTxt("https://app.example.com");
    expect(index).toContain("## 2 · Idea");
    expect(index).toContain("test an idea with a waitlist");
    expect(launchesIn(index)).toEqual([]);
    for (const p of HELP_PAGES) expect(launchesIn(helpPageMarkdown(p.slug, "https://app.example.com")!), p.path).toEqual([]);
  });
});

describe("catalog history on Connect your product", () => {
  const md = (catalogHistory: boolean) => docToMarkdown(HELP_BODIES["connect-your-product"]!({ catalogHistory }), "https://app.example.com");

  it("follows what it is told, so the How to drawer can pass the server's switch", () => {
    expect(md(true)).toContain("Every save of the catalog is kept under **History**");
    expect(md(false)).not.toContain("Every save of the catalog");
  });
});

describe("the fields sections", () => {
  const md = (fields: boolean, fieldFilters = fields) => docToMarkdown(HELP_BODIES["your-audience"]!({ people: true, fields, fieldFilters }), "https://app.example.com");

  it("name fields in the page's summary only while they are on", () => {
    expect(helpPage("your-audience", { fields: false })?.summary).not.toContain("fields");
    expect(helpPage("your-audience", { fields: true })?.summary).toContain("your own fields on people and companies");
    // The server's answer, used by llms.txt, the page's description and the list Vizzy reads.
    expect(shownHelpPages().find((p) => p.slug === "your-audience")?.summary).toContain("your own fields");
    vi.stubEnv("AUDIENCE_FIELDS_ENABLED", "false");
    try {
      expect(shownHelpPages().find((p) => p.slug === "your-audience")?.summary).not.toContain("fields");
      expect(helpPage("your-audience")?.summary).not.toContain("fields");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("show while fields are on, and How to on Data model opens them", () => {
    expect(md(true)).toContain("## Your own fields");
    expect(md(true)).toContain("## Company fields");
    expect(helpFor("/admin/account/data-model")).toBe("/help/your-audience#fields");
  });

  it("stay hidden while fields are off", () => {
    expect(md(false)).not.toContain("Data model");
    expect(md(false)).not.toContain("Company fields");
  });

  it("explain filters only while field filters are on", () => {
    expect(md(true, true)).toContain("## Filter by a field or a group");
    expect(md(true, true)).toContain("Everyone in this group");
    expect(md(true, false)).not.toContain("Filter by a field");
    expect(md(true, false)).toContain("Tick **Only people we can email**");
  });
});

describe("the New person section", () => {
  const md = (slug: string, addPerson: boolean) => docToMarkdown(HELP_BODIES[slug]!({ people: true, fields: true, fieldFilters: true, addPerson }), "https://app.example.com");

  it("shows while New person is on, with the four ways to agree and the plan's people", () => {
    const text = md("your-audience", true);
    expect(text).toContain("## Add someone by hand");
    for (const way of ["Told me in person", "Signed a form", "Replied by email", "Other"]) expect(text).toContain(`**${way}**`);
    expect(text).toContain("Nothing is sent to them yet");
    expect(md("plan-and-usage", true)).toContain("New person");
  });

  it("stays hidden while it is off", () => {
    expect(md("your-audience", false)).not.toContain("Add someone by hand");
    expect(md("your-audience", false)).not.toContain("New person");
    expect(md("plan-and-usage", false)).not.toContain("New person");
  });
});

describe("the consent record's sections (CONSENT_RECORD_ENABLED)", () => {
  const md = (slug: string, consentRecord: boolean) =>
    docToMarkdown(HELP_BODIES[slug]!({ people: true, fields: true, fieldFilters: true, addPerson: true, timeline: true, paste: true, lists: true, consentRecord }), "https://app.example.com");
  const lines: Record<string, string> = {
    "your-audience": "## Consent",
    people: "their consent record",
    "email-sending": "## Unsubscribes and consent",
    "paste-a-list": "Everyone pasted comes in at Not yet",
    "lists-and-boards": "never changes it",
  };

  it("show while it is on: the card as history, Proof, Record that they agreed for anyone, and Withdraw as B had it", () => {
    const text = md("your-audience", true);
    expect(text).toContain("## Consent");
    for (const words of ["**Proof**", "**Record that they agreed** for anyone", "can't record or withdraw", "doesn't change who gets emails yet"]) expect(text).toContain(words);
    // Nothing promised that sends don't do until F2: Withdraw's effect and confirming again are today's.
    for (const promise of ["only that", "To stop their marketing email", "Product emails keep going"]) expect(text).not.toContain(promise);
    expect(text).toContain("every change to their consent");
    for (const [slug, line] of Object.entries(lines)) expect(md(slug, true), slug).toContain(line);
  });

  it("stay hidden while it is off, and the page says what it said before", () => {
    for (const [slug, line] of Object.entries(lines)) expect(md(slug, false), slug).not.toContain(line);
    expect(md("your-audience", false)).toContain("**Consent, in one place**");
  });
});

describe("the consent check's sections (CONSENT_CHECK_ENABLED, piece F2)", () => {
  const md = (slug: string, consentCheck: boolean) =>
    docToMarkdown(
      HELP_BODIES[slug]!({ people: true, fields: true, fieldFilters: true, addPerson: true, timeline: true, paste: true, lists: true, consentRecord: true, consentCheck }),
      "https://app.example.com",
    );
  const lines: Record<string, string> = {
    "email-sending": "every email asks that record before it goes",
    "launch-and-waitlist": "## Who gets each email",
    "investor-updates": "confirms this list again gets updates again",
    "onboarding-journeys": "## Consent before each email",
    "invite-your-waitlist": "picked for this wave get it",
    troubleshooting: "## Someone didn't get an email",
    "your-audience": "Product emails keep going",
    people: "Every email asks that record before it goes",
  };

  it("show while it is on: what every send asks, Withdraw for anyone, the counts before a send, and why someone wasn't emailed", () => {
    for (const [slug, line] of Object.entries(lines)) expect(md(slug, true), slug).toContain(line);
    const audience = md("your-audience", true);
    for (const words of ["only that", "To stop their marketing email", "from then on your marketing email can reach them"]) expect(audience).toContain(words);
    expect(audience).not.toContain("doesn't change who gets emails yet");
    expect(md("launch-and-waitlist", true)).toContain('"412 of 450 on the waitlist get it"');
    expect(md("email-sending", true)).toContain("**yg-stop-**");
    expect(md("onboarding-journeys", true)).toContain(WHY_SENTENCE.withdrew);
    // What the review found the pages promised wrongly, now true to the sends.
    expect(md("email-sending", true)).toContain("skip anyone who unsubscribed while your email style is on");
    expect(md("email-sending", true)).toContain("re-tag script");
    expect(md("onboarding-journeys", true)).toContain("their address bounced");
    expect(md("onboarding-journeys", true)).toContain("your product can't turn it back on");
    expect(md("launch-and-waitlist", true)).toContain("phone number only");
    expect(md("troubleshooting", true)).not.toContain("Only they can turn it back on");
    expect(md("troubleshooting", true)).toContain("only when they told you they want email again");
    expect(md("your-audience", true)).toContain("This filter and its count still go by where they came from");
    expect(md("your-audience", true)).toContain("**They told me they want email again**");
  });

  it("stay hidden while it is off, so the pages promise nothing sends don't do", () => {
    for (const [slug, line] of Object.entries(lines)) expect(md(slug, false), slug).not.toContain(line);
    expect(md("your-audience", false)).toContain("doesn't change who gets emails yet");
    expect(md("email-sending", false)).toContain("Who gets each email doesn't change yet");
  });
});

describe("the views sections", () => {
  const md = (slug: string, views: boolean) => docToMarkdown(HELP_BODIES[slug]!({ people: true, fields: true, fieldFilters: true, addPerson: true, views }), "https://app.example.com");

  it("show while views are on, with saved views and every message the screens show", () => {
    const text = md("your-audience", true);
    expect(text).toContain("## Views: filters, columns and sort");
    expect(text).toContain("## Saved views");
    for (const words of ["**Add filter**", "**All of these**", "**Columns**", "**Sort**", "**Save view**", "**Everyone on the team**", "**Only me**", "**Typed words**", "**Archived team views**"]) {
      expect(text).toContain(words);
    }
    for (const m of [
      VIEW_MESSAGES.capped,
      VIEW_MESSAGES.typed_words,
      VIEW_MESSAGES.team_views_full,
      VIEW_MESSAGES.views_busy,
      VIEW_MESSAGES.archived_field,
      VIEW_MESSAGES.admins_only,
      // Every other message the views screens show.
      VIEW_MESSAGES.capped_group,
      VIEW_MESSAGES.capped_search,
      VIEW_MESSAGES.my_views_full,
      VIEW_MESSAGES.archived_option,
      VIEW_MESSAGES.view_changed,
      VIEW_MESSAGES.view_too_large,
      VIEW_MESSAGES.views_changed,
      VIEW_MESSAGES.archived_view,
      VIEW_MESSAGES.view_not_found,
      VIEW_MESSAGES.rate_limited,
      VIEW_MESSAGES.sort_ignored,
      VIEW_MESSAGES.invalid_name,
      VIEW_MESSAGES.invalid_view,
    ]) {
      expect(text).toContain(m);
    }
    expect(md("people", true)).toContain("make it a [view](https://app.example.com/help/your-audience.md) with Add filter");
  });

  it("stay hidden while views are off", () => {
    expect(md("your-audience", false)).not.toContain("Saved views");
    expect(md("your-audience", false)).not.toContain(VIEW_MESSAGES.capped);
    expect(md("people", false)).not.toContain("#views");
  });

  it("follow what the How to drawer is told", () => {
    expect(drawerBodyProps({ views: true } as never).views).toBe(true);
    expect(drawerBodyProps(null as never).views).toBe(false);
  });

  it("put team views in History while views are on: one view at a time, never anyone's own", () => {
    const history = (views: boolean) => docToMarkdown(HELP_BODIES["history-and-restore"]!({ views }), "https://app.example.com");
    const on = history(true);
    expect(on).toContain("## Team views");
    expect(on).toContain("**Team views**");
    expect(on).toContain("A restore puts back one view at a time");
    expect(on).toContain("are never in History");
    for (const m of [RESTORE_MESSAGES.views_changed, RESTORE_MESSAGES.team_views_full]) expect(on).toContain(m);
    expect(on).toContain("**Product catalogs**, **Shared connections** or **Team views**");
    expect(on).toContain("Fields, shared connections and team views come as a settings version");
    const off = history(false);
    expect(off).toContain("**Product catalogs** or **Shared connections**");
    expect(off).toContain("Fields and shared connections come as a settings version");
    expect(off).not.toContain("Team views");
    expect(off).not.toContain("team view");
    expect(off).not.toContain(RESTORE_MESSAGES.views_changed);
    // Saved views on People say where their history is, while History is on.
    const audience = (settingsHistory: boolean) => docToMarkdown(HELP_BODIES["your-audience"]!({ people: true, fields: true, views: true, settingsHistory }), "https://app.example.com");
    expect(audience(true)).toContain("Each change to a team view is kept in [History](https://app.example.com/help/history-and-restore.md");
    expect(audience(true)).toContain("Your own views are never in it.");
    expect(audience(false)).toContain("Each change to a team view is kept in the settings history.");
  });
});

describe("the timeline section", () => {
  const md = (timeline: boolean) => docToMarkdown(HELP_BODIES["your-audience"]!({ people: true, fields: true, fieldFilters: true, addPerson: true, timeline }), "https://app.example.com");

  it("shows while the timeline is on, saying when it starts and that erase removes it", () => {
    expect(md(true)).toContain("## The timeline");
    expect(md(true)).toContain("from the day the timeline was turned on");
    expect(md(true)).toContain("erasing them removes it");
  });

  it("stays hidden while it is off", () => {
    expect(md(false)).not.toContain("timeline");
  });

  it("lists what Vizzy suggested only while a Vizzy switch for people is on", () => {
    const at = (over: Record<string, boolean>) =>
      docToMarkdown(HELP_BODIES["your-audience"]!({ people: true, fields: true, fieldFilters: true, addPerson: true, timeline: true, vizzyFields: false, vizzyAddPerson: false, ...over }), "https://app.example.com");
    expect(at({})).not.toContain("what Vizzy suggested");
    expect(at({ vizzyFields: true })).toContain("what Vizzy suggested");
    expect(at({ vizzyAddPerson: true })).toContain("what Vizzy suggested");
  });
});

describe("the Vizzy and their fields section", () => {
  const md = (slug: string, vizzyFields: boolean, vizzyTextFields = false) =>
    docToMarkdown(
      HELP_BODIES[slug]!({ people: true, fields: true, fieldFilters: true, addPerson: true, timeline: true, vizzyFields, vizzyTextFields, vizzyAddPerson: false }),
      "https://app.example.com",
    );

  it("shows while Vizzy's field suggestions are on: what Vizzy sees, that an admin confirms, and undo", () => {
    const text = md("your-audience", true);
    expect(text).toContain("## Vizzy and their fields");
    expect(text).toContain("select, multi select, status, checkbox, number, currency and date fields");
    expect(text).toContain("never sees text");
    expect(text).toContain("Nothing changes until then");
    expect(text).toContain("**Undo** within 7 days");
    expect(md("review-and-approvals", true)).toContain("**Suggestions about people**");
    // A suggestion set aside because Vizzy can no longer read a field: asking again won't help.
    expect(text).toContain("or Vizzy can no longer read one. Ask Vizzy again if it still fits, or set the value under Fields.");
    expect(text).toContain("If Vizzy can no longer read the field, set the value yourself under Fields.");
  });

  it("explains Vizzy can read this field while text fields are on, and keeps email, phone, link and team member out", () => {
    const text = md("your-audience", true, true);
    expect(text).toContain("select, multi select, status, checkbox, number, currency and date fields, and text fields an admin");
    expect(text).toContain("**Vizzy can read this field**");
    expect(text).toContain("never sees other text fields, or email, phone, link or team member fields, whatever is ticked");
    expect(text).toContain("at most 500 characters");
    expect(text).toContain("It starts unticked");
    // The hint Data model shows beside the tick, word for word.
    expect(text).toContain(`"${VIZZY_READS_HINT}"`);
    expect(text).toContain("The **Vizzy reads** column");
    expect(text).toContain("never tick it again");
    expect(text).toContain("since Vizzy made it, or an admin unticked Vizzy can read this field for one of them, confirming sets");
    expect(text).not.toContain("never sees text");
    // Off, or without Vizzy's fields: as before.
    expect(md("your-audience", true, false)).not.toContain("Vizzy can read this field");
    expect(md("your-audience", true, false)).toContain("since Vizzy made it, confirming sets");
    expect(md("your-audience", false, true)).not.toContain("Vizzy can read this field");
  });

  it("stays hidden while they are off", () => {
    expect(md("your-audience", false)).not.toContain("Vizzy suggests");
    expect(md("review-and-approvals", false)).not.toContain("Suggestions about people");
  });
});

describe("Vizzy filling in New person", () => {
  const md = (slug: string, vizzyAddPerson: boolean, addPerson = true) =>
    docToMarkdown(HELP_BODIES[slug]!({ people: true, fields: true, fieldFilters: true, addPerson, timeline: true, vizzyFields: false, vizzyAddPerson }), "https://app.example.com");

  it("shows while it is on: you confirm, you record how they agreed, and what was typed goes", () => {
    const text = md("your-audience", true);
    expect(text).toContain("Vizzy never records that someone agreed");
    expect(text).toContain("nobody is added until you confirm");
    expect(text).toContain("or after 7 days");
    expect(md("review-and-approvals", true)).toContain("New person forms Vizzy filled in");
  });

  it("lists data sources that need you only while collected numbers are on", () => {
    const review = (on: boolean) => docToMarkdown(HELP_BODIES["review-and-approvals"]!({ connectorsCollect: on }), "https://app.example.com");
    expect(review(true)).toContain("**Data sources that need you**: a connected tool that can't be read");
    expect(review(true)).toContain("([Collected numbers](https://app.example.com/help/connected-data.md))");
    expect(review(false)).not.toContain("Data sources that need you");
  });

  it("stays hidden while it, or New person, is off", () => {
    expect(md("your-audience", false)).not.toContain("Vizzy never records");
    expect(md("your-audience", true, false)).not.toContain("Vizzy never records");
    expect(md("review-and-approvals", false)).not.toContain("Suggestions about people");
  });
});

describe("Connected data", () => {
  const md = (connectorsChat: boolean) => docToMarkdown(HELP_BODIES["connected-data"]!({ connectorsChat }), "https://app.example.com");

  it("takes every connector's steps, role and numbers from its manifest", () => {
    const text = md(true);
    expect(text).toMatch(/^# Connected data\n/);
    // In Browse's order, with Google Analytics named as the approved screens name it.
    const at = ["## Google Search Console", "## Google Analytics 4", "## Cloudflare"].map((name) => text.indexOf(name));
    expect(at.every((i) => i > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(text).toContain("Give the token three permissions: Zone Read, so YouGrow can list your zones; Zone Analytics Read, so it can read their numbers; and Account Analytics Read, asked for now so later features don't need a new token. Nothing reads with it today.");
    expect(text).toContain("Paste the token here and press Check. Pick your site's zone from the list, then press Connect.");
    // The Zone ID line fits both ways to it: the token can't list zones, or yours isn't among those listed.
    expect(text).toContain("**Zone ID**: Typed only when Check doesn't list your zone. Find it on your site's Overview page in Cloudflare, in the API box on the right.");
    expect(text).not.toContain("Only when the token can't list your zones");
    expect(text).toContain("This token can't list your zones (that needs Zone Read), so type your site's Zone ID instead.");
    expect(text).toContain("Type the Zone ID, or make the token again with Zone Read, Zone Analytics Read and Account Analytics Read to pick from a list.");
    // The link fills in all three permissions, so the words say permissions.
    expect(text).toContain("Your account's analytics | Read only. Asked for now so later features don't need a new token. Nothing is read with it today.");
    expect(text).toContain("The link on the Cloudflare page opens Cloudflare's token form with the permissions filled in: [make a token](https://dash.cloudflare.com/profile/api-tokens?");
  });

  it("says where Accounts and Sending are, and quotes a turned down token in its tool's own words", () => {
    const text = md(true);
    expect(text).toContain("Your accounts for code and posts (GitHub, GitLab, LinkedIn and X) stay under **Accounts**");
    expect(text).toContain("Email sending is set up under [Settings › Sending]");
    expect(text).not.toMatch(/Mailchimp/);
    expect(text).toContain("Cloudflare turned the token down. Vizzy can't read it until you reconnect.");
    expect(md(false)).toContain("Cloudflare turned the token down. Nobody can read it until you reconnect.");
    // With two connections to one tool, Connected says which one.
    expect(text).toContain('each banner and activity line on Connected says which one, as in "Cloudflare for acme.example paused".');
    expect(text).toContain(tokenRefusedMessage("Cloudflare", "connecting", true));
    // Only token connectors can have a token turned down.
    expect(text).not.toContain("Google Search Console turned the token down");
    expect(text).toContain("Open Google Search Console under Settings › Connections › Browse, then press Sign in with Google.");
    expect(text).toContain("The address gets the **Restricted** role");
    expect(text).toContain("The address gets the **Viewer** role");
    expect(text).toContain("**Analytics sessions**");
    expect(text).toContain("at most 100 sign ins for one Google account");
    expect(text).toContain("myaccount.google.com/permissions");
  });

  it("says what the Beta tag means, and that the Papermark, Carta and ChartMogul connectors are in beta under their summaries, and no other is", () => {
    const text = md(true);
    expect(text).toContain("The Papermark connector is in beta. It was built from Papermark's own documentation and not yet tried with a real account. If something looks wrong, tell whoever runs your copy of YouGrow.");
    expect(text).toContain("The Carta connector is in beta. It was built from Carta's own documentation and plugin, and not yet tried with a real account. If something looks wrong, tell whoever runs your copy of YouGrow.");
    expect(text).toContain("The ChartMogul connector is in beta. It was built from ChartMogul's own documentation and not yet tried with a real account. If something looks wrong, tell whoever runs your copy of YouGrow.");
    expect(text.split("connector is in beta.").length).toBe(4);
    // Under the Status table, after the connector sections it points up to.
    expect(text.indexOf(BETA_HELP)).toBeGreaterThan(text.indexOf("The Papermark connector is in beta."));
    expect(text.indexOf(BETA_HELP)).toBeGreaterThan(text.indexOf("Turned off here"));
  });

  it("lists a tool that finds investors, with its mark, only while finding investors is on", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const page = (findInvestors: boolean, connectorsChat = true) => HELP_BODIES["connected-data"]!({ connectorsChat, findInvestors });
    const text = (findInvestors: boolean, connectorsChat = true) => docToMarkdown(page(findInvestors, connectorsChat), "https://app.example.com");
    const on = text(true);
    expect(on).toMatch(/^## Fund Momentum$/m);
    expect(on).toContain("Fund Momentum finds investors by the filters an admin picks.");
    expect(on).toContain("For Fund Momentum: a Fund Momentum account, and a normal API key made there");
    expect(on).toContain("Investors that fit, by stage, sector, place and latest close");
    expect(on).toContain("Create an API key there, not an agent key.");
    expect(on).toContain("Never. YouGrow sends only your key and the filters you pick, never your people, companies, deck or raise.");
    expect(on).toContain("Fund Momentum is searched by admins only, so whether Vizzy can search for them is the one choice there.");
    expect(on).toContain("This is an agent key, which charges for every fund in a search.");
    expect(on).toContain(keyKindMessage("Fund Momentum", "key_kind_unknown"));
    expect(on).toContain(quotaUsedMessage("Fund Momentum"));
    for (const words of [FIRMS_ERRORS.query_refused, FIRMS_ERRORS.body_too_large]) expect(on).toContain(words);
    // Its answers name no account, so a key is never refused for being another account's.
    expect(on).not.toContain(otherAccountKeyMessage("Fund Momentum"));
    expect(on).toContain(FIRMS_GRANTS_MESSAGE);
    expect(on).toContain(tokenRefusedMessage("Fund Momentum", "connected", true));
    // Its firms are no numbers, so it is in neither list of them.
    expect(on).not.toMatch(/Bring numbers from[^\n]*Fund Momentum[^\n]*into YouGrow/);
    expect(on.split("Vizzy reads those from")[1]!.split(".")[0]).not.toContain("Fund Momentum");
    expect(text(true, false)).toContain("Fund Momentum is searched by admins only.");
    expect(renderToStaticMarkup(page(true) as never)).toContain("/marks/connectors/fund-momentum/icon.svg");
    for (const chat of [true, false]) expect(text(false, chat)).not.toMatch(/Fund Momentum|an agent key, which charges|finds? investors/);
    expect(renderToStaticMarkup(page(false) as never)).not.toContain("fund-momentum");
  });

  it("says Vizzy reads only the connectors whose numbers it reads, so Papermark's stay out of its questions", () => {
    const text = md(true);
    expect(text).not.toContain("read live when you or Vizzy ask");
    const line = text.split("\n").find((l) => l.includes("Vizzy reads those from"))!;
    expect(line).toContain("Cloudflare");
    expect(line.split("Vizzy reads those from")[1]).not.toContain("Papermark");
    expect(md(false)).not.toContain("Vizzy reads those from");
  });

  it("has a ChartMogul section from its manifest: its key, what a month adds, and its quoted messages (ADR-0053)", () => {
    const text = md(true);
    expect(text).toMatch(/^## ChartMogul$/m);
    expect(text).toContain("For ChartMogul: a plan that includes its API, and an API key with the access level Read-only");
    expect(text).toContain("Add an API key and set its access level to Read-only, so the key can't change anything.");
    // A key goes with the person who made it: said before one is made, when one is turned down and when it is deleted.
    expect(text).toContain("Sign in to ChartMogul as someone who sees the revenue reports and will stay on the account. Their key stops working when they leave.");
    expect(text).toContain("A ChartMogul key stops when the person who made it leaves, and is turned down when they can't see the revenue reports, so have someone who sees them and will stay make the new one.");
    expect(text).toContain("For a key someone else made, an Owner or Admin opens Settings, Security & Access, then Team API Keys.");
    expect(text).toContain("YouGrow never reads a customer, a subscription or an invoice, and never changes anything in ChartMogul.");
    expect(text).toContain("**Annual recurring revenue**");
    // Its days are listed; what only a month has waits on a switch of its own, so the page says it in words.
    expect(text).toContain("Where your copy reads ChartMogul by month, each month also gives its customer churn, and your net revenue retention over the 12 months to its end.");
    expect(text).not.toContain("**Monthly customer churn**");
    expect(text).toContain("Its annual recurring revenue is its monthly figure times 12, not what customers have signed for a year.");
    expect(text).toContain("Amounts in a currency without two decimal places, such as yen, are left out, because they haven't been checked against a real ChartMogul account yet.");
    expect(text).toContain("For ChartMogul, the key is for another ChartMogul account: paste a key from the one you connected.");
    for (const words of [tokenRefusedMessage("ChartMogul", "connected", true), tokenRefusedMessage("ChartMogul", "connecting", true), otherAccountKeyMessage("ChartMogul"), "This ChartMogul plan has no API. Check in ChartMogul that your plan includes it and hasn't passed its limit, then connect again."]) expect(text).toContain(words);
    expect(text.split("Vizzy reads those from")[1]!.split(".")[0]).toContain("ChartMogul");
  });

  it("has a Vizzybl section from its manifest: the key's steps, what it never does, and its quoted messages (ADR-0019)", () => {
    const text = md(true);
    expect(text).toMatch(/^## Vizzybl$/m);
    expect(text).toContain("### With an API key");
    expect(text).toContain("Make a key with the scope read:*, or with read:brand, read:visibility, read:prompts and read:citations. Leave every write scope off.");
    expect(text).toContain("**API key**: A key with read scopes only. YouGrow seals it and never shows it again.");
    expect(text).toContain("YouGrow never runs an audit, adds a prompt or scrapes one, so it spends none of your Vizzybl credits.");
    expect(text).toContain("**AI share of voice**");
    expect(text).toContain("For Vizzybl: a plan that comes with API keys (Ultra or Enterprise), and a key with read scopes only");
    expect(text).toContain(tokenRefusedMessage("Vizzybl", "connected", true));
    expect(text).toContain(tokenRefusedMessage("Vizzybl", "connecting", true));
    expect(text).toContain(CONNECTOR_ERRORS.tool_missing);
    // A Reconnect with another account's key, only for a tool connected by key.
    expect(text).toContain(otherAccountKeyMessage("Vizzybl"));
    expect(text).not.toContain(otherAccountKeyMessage("Cloudflare"));
    // A key whose check its MCP server refused: only for a connector that connects with a key.
    expect(text).toContain(keyCheckRefusedMessage("Vizzybl"));
    expect(text).not.toContain(keyCheckRefusedMessage("Cloudflare"));
  });

  it("lists only the statuses Connected shows, and says where a disconnected connection goes", () => {
    const text = md(true);
    for (const label of STATE_LABELS) expect(text, label).toMatch(new RegExp(`^\\| ${label} \\|`, "m"));
    // Connected lists only connections still connected, so Disconnected is never a status there.
    expect(text).not.toMatch(/^\| Disconnected \|/m);
    expect(text).toContain(HEALTH_HELP.disconnected);
  });

  it("says which days a read covers for each tool, as its own report counts them", () => {
    const text = md(false);
    expect(text).toContain("the same days as Search Console's own report: complete days in Pacific time, ending on its last complete day");
    expect(text).toContain("end yesterday in the property's own time zone, as Google Analytics reports do");
    expect(text).toContain("Set Cloudflare's dashboard to UTC to compare them with its Traffic tab.");
    expect(text).toContain("**Cloudflare unique visitors**");
    expect(md(true)).toContain("YouGrow reads the same days as the tool's own report, in its time zone, and Vizzy says which days those are.");
  });

  it("says the chat names the tool the numbers came from, only while Vizzy reads connected data", () => {
    const line = "Under an answer that read a connection, the chat says which tool the numbers came from, with a link to that tool, so you can check them there.";
    expect(md(true)).toContain(line);
    expect(md(false)).not.toContain(line);
  });

  it("puts each connector's mark beside its heading on the page, and keeps the Markdown words only", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const page = renderToStaticMarkup(HELP_BODIES["connected-data"]!({ connectorsChat: true, findInvestors: true }) as never);
    for (const c of allConnectors()) {
      const heading = page.match(new RegExp(`<h2 id="${c.id}"[^>]*>((?:(?!</h2>).)*)</h2>`))![1]!;
      // Without a mark (a fallback only), the heading is the name alone.
      if (c.icon) expect(heading, c.id).toContain(`<img src="${c.icon.light}" alt=""`);
      else expect(heading, c.id).not.toContain("<img");
      expect(heading.replace(/<[^>]+>/g, ""), c.id).toBe(c.name);
    }
    const text = docToMarkdown(HELP_BODIES["connected-data"]!({ connectorsChat: true, findInvestors: true }), "https://app.example.com");
    for (const c of allConnectors()) expect(text, c.id).toMatch(new RegExp(`^## ${c.name}$`, "m"));
    expect(text).not.toContain("![");
    expect(text).not.toContain("/marks/");
  });

  it("explains letting Vizzy read only while Vizzy reads connected data", () => {
    expect(md(true)).toContain("## Letting Vizzy read it");
    expect(md(true)).toContain("Vizzy can read it when someone asks");
    expect(md(false)).not.toContain("Letting Vizzy read it");
    expect(md(false)).not.toContain("Vizzy can read it when someone asks");
  });

  it("says what is collected, when, for how long and what erases it, only while collected numbers are on", () => {
    const collected = (on: boolean) => docToMarkdown(HELP_BODIES["connected-data"]!({ connectorsChat: true, connectorsCollect: on }), "https://app.example.com");
    const text = collected(true);
    expect(text).toContain("## Collected numbers");
    expect(text).toContain("keeps them 90 days in your brand's region");
    expect(text).toContain("Collected once a day and kept 90 days in your brand's region. An article's own totals stay with it. Disconnect deletes them all. Search Console finishes a day 2 to 3 days later. Each day keeps the top 500 pages and the top 500 searches.");
    expect(text).toContain("Each day keeps the zone's totals. Visits by people reach back about 31 days, and older days count all traffic.");
    expect(text).toMatch(/^\| Filling 90 days: 34 of 90 \|/m);
    expect(text).toContain("Disconnect deletes everything YouGrow collected for a connection, at once, whatever any switch says.");
    // What else goes for Search Console, in the product's own words: the Freshness card, Review's list and Next up.
    expect(text).toContain(COLLECT_HELP.erase);
    expect(COLLECT_HELP.erase).toContain("For Search Console, both also take its figures off article Freshness cards, past refreshes and Articles due a refresh, and drop the Next up picks that weighed them.");
    expect(text).toContain("Data sources that need you");
    const off = collected(false);
    expect(off).not.toContain("Collected numbers");
    expect(off).not.toContain("kept 90 days");
    // Lost access is quoted whatever collect says: Check access can find it too.
    expect(off).toContain(CONNECTOR_ERRORS.share_access_lost);
  });

  it("explains Vizzy and collected numbers only while Vizzy reads connected data and numbers are collected", () => {
    const page = (connectorsChat: boolean, connectorsCollect: boolean) => docToMarkdown(HELP_BODIES["connected-data"]!({ connectorsChat, connectorsCollect }), "https://app.example.com");
    const text = page(true, true);
    expect(text).toContain("## Vizzy and your collected numbers");
    expect(text).toContain(VIZZY_COLLECTED_HELP.what);
    expect(text).toContain("Collected numbers, 24 Oct to 20 Nov 2026, Pacific time. Search Console finishes a day 2 to 3 days later, so 21 and 22 Nov aren't in yet.");
    expect(text).toContain("Active users and unique visitors can't be added across days, so for more than a day Vizzy reads those live too.");
    // The source line's own words, and the grant that allows it, as Connected names it.
    expect(text).toContain(`the chat puts ${SOURCE_COPY.collected} after the tool's name`);
    expect(text).toContain("tick **Vizzy can read it when someone asks**");
    expect(text).toContain("as [Who can read it](https://app.example.com/help/connected-data.md) explains.");
    for (const [chat, collect] of [
      [false, true],
      [true, false],
      [false, false],
    ] as const) {
      expect(page(chat, collect), `${chat} ${collect}`).not.toContain("Vizzy and your collected numbers");
    }
    for (const line of Object.values(VIZZY_COLLECTED_HELP)) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("says what Search Console puts into brand search, who finds it and what removes it, only while both switches are on", () => {
    const page = (connectorsChat: boolean, connectorsCollect: boolean, connectorsSearchText: boolean) =>
      docToMarkdown(HELP_BODIES["connected-data"]!({ connectorsChat, connectorsCollect, connectorsSearchText }), "https://app.example.com");
    const text = page(true, true, true);
    expect(text).toContain("## Google searches in brand search");
    expect(text).toContain("puts the top 200 searches of its last 28 collected days into brand search");
    expect(text).toContain("labelled Research");
    expect(text).toContain(SEARCH_TEXT_HELP.why);
    expect(text).toContain(SEARCH_TEXT_HELP.vizzy);
    expect(text).toContain("Disconnect and Change property take them out of brand search at once, whatever any switch says.");
    expect(text).toContain("[What search covers](https://app.example.com/help/search.md)");
    // Vizzy's line only while Vizzy reads connected data.
    expect(page(false, true, true)).not.toContain(SEARCH_TEXT_HELP.vizzy);
    expect(page(false, true, true)).toContain(SEARCH_TEXT_HELP.who);
    for (const [collect, searchText] of [
      [true, false],
      [false, true],
    ] as const) {
      expect(page(true, collect, searchText), `${collect} ${searchText}`).not.toContain("Google searches in brand search");
    }
    for (const line of Object.values(SEARCH_TEXT_HELP)) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("is listed after Connected accounts, and Connected accounts points to it", () => {
    const slugs = shownHelpPages().map((p) => p.slug);
    expect(slugs.indexOf("connected-data")).toBe(slugs.indexOf("connected-accounts") + 1);
    expect(helpPageMarkdown("connected-accounts", "https://app.example.com")).toContain("[Connected data](https://app.example.com/help/connected-data.md)");
  });
});

describe("Search", () => {
  it("lists Search Console's searches under What search covers, and who finds them, only while they go into brand search", () => {
    const md = (connectorsSearchText: boolean) => docToMarkdown(HELP_BODIES.search!({ connectorsSearchText }), "https://app.example.com");
    const on = md(true);
    expect(on).toContain("Google searches from your [Search Console connection](https://app.example.com/help/connected-data.md)");
    expect(on).toContain(SEARCH_TEXT_HELP.why);
    expect(on).toContain(SEARCH_TEXT_HELP.who);
    // People's own words stay out either way.
    expect(on).toContain("It leaves out people's own words");
    const off = md(false);
    expect(off).not.toContain("Google searches");
    expect(off).not.toContain(SEARCH_TEXT_HELP.why);
  });

  it("says on Your brand that a note naming a customer reaches articles only by its subject (ADR-0025, ADR-0040)", () => {
    vi.stubEnv("NEXT_PUBLIC_BRAND_NOTES_ENABLED", "true");
    const md = docToMarkdown(HELP_BODIES["your-brand"]!({}), "https://app.example.com");
    expect(md).toContain("A note ticked as naming a customer goes into an article only when it is linked to the article's subject");
    vi.unstubAllEnvs();
  });

  it("names the card Who we watch on Your brand and explains Publishers, only with PUBLISHERS_ENABLED on", () => {
    const md = () => docToMarkdown(HELP_BODIES["your-brand"]!({}), "https://app.example.com");
    const on = md();
    expect(on).toContain("## Watch publishers in your field");
    expect(on).toContain("Brand › Who we watch");
    expect(on).toContain(`**${NO_FEED_MESSAGE}**`);
    expect(on).toContain("we look again 6 hours later");
    expect(on).toContain("until it has 30 days of its own posts");
    // The form's own words.
    expect(on).toContain("**Name (optional)**");
    expect(on).toContain(`**${NOT_SORTED}**`);
    // With the watch limits on: the plans' numbers and the line saying what the signals need.
    expect(on).toContain(`How many publishers you can watch at once depends on your plan: ${watchByPlanText("publishers", "watched")}.`);
    expect(on).toContain(SIGNAL_NEEDS[1]);
    vi.stubEnv("PUBLISHERS_ENABLED", "");
    const off = md();
    expect(off).not.toContain("publishers");
    expect(off).not.toContain("Who we watch");
    expect(off).toContain("Brand › Competitors");
    vi.unstubAllEnvs();
  });

  it("explains publisher reads on Your brand and Plan and usage, only with PUBLISHER_ARTICLES_ENABLED on", () => {
    const md = () => docToMarkdown(HELP_BODIES["your-brand"]!({}), "https://app.example.com");
    const plan = () => docToMarkdown(HELP_BODIES["plan-and-usage"]!({}), "https://app.example.com");
    const on = md();
    // The screens' own words, quoted exactly.
    expect(on).toContain(`**${readsMonthText(14, 20)}**`);
    expect(on).toContain(`**${namesLine(0, [{ name: "Heel Clinic", times: 3 }])}**`);
    expect(on).toContain("**This month: 212 posts, 14 on your subjects, 14 articles read**");
    expect(on).toContain(`**${THEIR_OWN_RESEARCH}**`);
    expect(on).toContain(`**${NO_SOURCE_NAMED}**`);
    expect(on).toContain(`**${NONE_READ_YET}**`);
    expect(on).toContain("**What they wrote**");
    expect(on).toContain("never its text");
    expect(on).toContain(`Each month we read up to the number your plan allows: ${watchByPlanText("publishers", "reads")}.`);
    expect(on).toContain("Stopping watching a publisher doesn't give its reads back.");
    expect(on).toContain("a page we have to read again uses another");
    // Without the watch limits, the number every brand gets.
    vi.stubEnv("WATCH_LIMITS_ENABLED", "");
    expect(md()).toContain("Each month we read up to 80, unless whoever runs your copy of YouGrow sets another number for your brand.");
    expect(md()).not.toContain("your plan allows");
    vi.stubEnv("WATCH_LIMITS_ENABLED", "true");
    expect(plan()).toContain("publisher articles read");
    expect(plan()).toContain(`And how many of their articles are read each month: ${watchByPlanText("publishers", "reads")}, shown as Publisher articles read.`);
    vi.stubEnv("PUBLISHER_ARTICLES_ENABLED", "");
    const off = md();
    expect(off).toContain("## Watch publishers in your field");
    for (const gone of ["What they wrote", "Reads used this month", THEIR_OWN_RESEARCH]) expect(off).not.toContain(gone);
    expect(plan()).not.toContain("publisher articles read");
    expect(plan()).not.toContain("And how many of their articles are read each month");
    vi.unstubAllEnvs();
  });

  it("explains What the press says on Write and schedule, only with PUBLISHER_SOURCES_ENABLED on", () => {
    const md = () => docToMarkdown(HELP_BODIES["write-and-schedule"]!({}), "https://app.example.com");
    // The #write section: from its heading to the next one.
    const write = (text: string) => {
      const at = text.indexOf("## Write a draft");
      return text.slice(at, text.indexOf("\n## ", at + 1));
    };
    const on = write(md());
    // The screen's own words, quoted exactly.
    for (const words of [PRESS_TITLE, PRESS_SOURCES_TITLE, READ_FIGURE_FOUND, PRESS_LEFT_OUT_TITLE, pressBadge(5, 4, "checked")]) expect(on).toContain(`**${words}**`);
    expect(on).toContain(`**${leftOutLine({ figure: "20%", via: "Runners Weekly", domain: "heelclinic.example", reason: "competitor", name: "Heel Clinic" })}**`);
    expect(on).toContain("the publishers it watches ([Your brand](https://app.example.com/help/your-brand.md))");
    expect(on).toContain(`the list says how many more, such as **${leftOutMoreLine(3)}**`);
    vi.stubEnv("PUBLISHER_SOURCES_ENABLED", "");
    expect(write(md())).not.toContain(PRESS_TITLE);
    vi.unstubAllEnvs();
  });

  it("explains the outline on Write and schedule's #outline, in the box's own words, only with CREATE_BLOG_OUTLINE_ENABLED on", () => {
    const md = () => docToMarkdown(HELP_BODIES["write-and-schedule"]!({}), "https://app.example.com");
    const on = md();
    const at = on.indexOf(`## ${OUTLINE_TITLE}`);
    expect(at).toBeGreaterThan(-1);
    const section = on.slice(at, on.indexOf("\n## ", at + 1));
    for (const words of [OUTLINE_MAKE, OUTLINE_WRITE, OUTLINE_CHANGE, OUTLINE_MAKE_AGAIN, "Missing figure", "Would make it stronger"]) expect(section).toContain(`**${words}**`);
    expect(section).toContain(OUTLINE_STALE);
    expect(section).toContain("Outlines come with some plans");
    vi.stubEnv("CREATE_BLOG_OUTLINE_ENABLED", "");
    expect(md()).not.toContain(`## ${OUTLINE_TITLE}`);
    vi.unstubAllEnvs();
  });

  it("explains approving a product's figures and how an article states them, in the server's own limits, only with Your figures on", () => {
    const md = (slug: string, props: HelpBodyProps = {}) => docToMarkdown(HELP_BODIES[slug]!(props), "https://app.example.com");
    const section = (text: string, heading: string) => {
      const at = text.indexOf(`## ${heading}`);
      return at < 0 ? "" : text.slice(at, text.indexOf("\n## ", at + 1));
    };
    const tab = section(md("connect-your-product"), "What we can say");
    for (const words of ["Approve", "In an article", "Approve for articles", "Too few", "Not yet", "Too old for new articles", "Withdraw", "Withdraw it"]) expect(tab).toContain(`**${words}**`);
    // The limits the server keeps.
    expect(tab).toContain(`at least ${FIGURE_FLOOR} different people behind it, and no count in it is under ${FIGURE_FLOOR}`);
    expect(tab).toContain(`A share has ${FIGURE_FLOOR} or more on each side`);
    expect(tab.replace(/\s+/g, " ")).toContain(`begin once it has come from ${ARRIVED_FROM} different people`);
    expect(tab).toContain(`reads up to ${TOTAL_LIMITS.EVENT_ROWS.toLocaleString("en-GB")} of one event for a month`);
    expect(tab).toContain(`${TOTAL_LIMITS.LATE_DAYS} days after it ends, and what people do in their first week ${TOTAL_LIMITS.LATE_DAYS + TOTAL_LIMITS.FIRST_DAYS} days after`);
    expect(tab).toContain(`the ${TOTAL_LIMITS.EVENTS} events that happen most`);
    expect(tab).toContain(`still counts for ${TOTAL_LIMITS.SETTLE_DAYS} days`);
    expect(tab).toContain(`After ${BRAND_FIGURE_LIMITS.MONTHS_USABLE} months`);
    expect(tab).toContain(`up to ${BRAND_FIGURE_LIMITS.MAX_APPROVED} approved figures`);
    // The figure and the note as the code writes them.
    const clinics = { kind: "who", event: "booking.made", step: null, label: "Booking made", thing: "clinics", value: 140, unit: "count", part: null, base: null, people: 140, clockDays: null, period: { from: "2026-11-01", to: "2026-11-30" }, productName: "Acme app" } as const;
    const line = figureLine(clinics, "clinics took a booking");
    expect(tab.replace(/\s+/g, " ")).toContain(`"${line}"`);
    const written = section(md("write-and-schedule"), "Your own figures in an article");
    expect(written.replace(/\s+/g, " ")).toContain(`"${line} (${ownDataNote(clinics, { brand: "Acme", sayPeriod: false })})."`);
    expect(written).toContain("(https://app.example.com/help/connect-your-product.md)");
    for (const kind of ["own_newer", "own_withdrawn"] as const) expect(written).toContain(`**${KIND_SAID[kind]}**`);
    expect(written).toContain("then press **Done**");
    expect(md("write-and-schedule")).toContain(NOTHING_FITS_SAID);
    // The drawer is told by the shell; off, neither page says a word of it.
    expect(drawerBodyProps({ brandFigures: true } as never).brandFigures).toBe(true);
    expect(drawerBodyProps(null as never).brandFigures).toBe(false);
    for (const slug of ["connect-your-product", "write-and-schedule"]) expect(md(slug, { brandFigures: false })).not.toMatch(/What we can say|approved figures|Your own figures/);
  });

  it("explains newer sources on Write and schedule's #freshness and #refresh, only with PUBLISHER_REFRESH_ENABLED on", () => {
    const md = () => docToMarkdown(HELP_BODIES["write-and-schedule"]!({}), "https://app.example.com");
    const section = (text: string, heading: string) => {
      const at = text.indexOf(heading);
      return text.slice(at, text.indexOf("\n## ", at + 1));
    };
    const freshness = section(md(), "## Article freshness");
    // The reason's own words, quoted exactly.
    expect(freshness).toContain(`**${newerSourceDetail(NEWER_SOURCE_EXAMPLE)}**`);
    expect(freshness).toContain("a newer source is a strong reason too");
    expect(freshness).toContain("first look after it was off for more than 2 days: what they published before then never counts");
    expect(freshness).toContain("the publishers it watches ([Your brand](https://app.example.com/help/your-brand.md))");
    expect(section(md(), "## Refresh an article")).toContain("It also weighs newer sources the press led to");
    vi.stubEnv("PUBLISHER_REFRESH_ENABLED", "");
    expect(md()).not.toContain("newer source");
    vi.unstubAllEnvs();
  });

  it("says where suggested publishers come from, and Dismiss, only with PUBLISHER_SUGGEST_ENABLED on", () => {
    const md = () => docToMarkdown(HELP_BODIES["your-brand"]!({}), "https://app.example.com");
    const on = md();
    expect(on).toContain("Under **Suggested** we suggest up to 10 publishers you could watch");
    expect(on).toContain("If we couldn't read your AI answers tool, we try again the next day, and keep its last numbers for up to 3 weeks.");
    expect(on).toContain("**AI answers cite it 9 times for your monitored prompts**");
    expect(on).toContain(`**${WATCH_AS_PUBLISHER}**`);
    expect(on).toContain("Press **Dismiss** and it is never suggested again.");
    expect(on).toContain(`**${NO_SUGGESTIONS}**`);
    vi.stubEnv("PUBLISHER_SUGGEST_ENABLED", "");
    const off = md();
    expect(off).toContain("## Watch publishers in your field");
    expect(off).not.toContain("we suggest up to 10 publishers");
    expect(off).not.toContain(WATCH_AS_PUBLISHER);
    expect(off).not.toContain(NO_SUGGESTIONS);
    vi.unstubAllEnvs();
  });

  it("says on Languages that a deck is made in one of the brand's languages, only with RAISE_DECK_LANGUAGES_ENABLED and the Raise kit on", () => {
    const md = (raiseKit: boolean, deckLanguages: boolean) => docToMarkdown(HELP_BODIES.languages!({ raiseKit, deckLanguages }), "https://app.example.com");
    const on = md(true, true);
    expect(on).toContain("A new deck or lender pack from the [Raise kit](https://app.example.com/help/raise-kit.md) starts in your default language.");
    expect(on).toContain("Everything Vizzy writes for you, except Raise kit updates, intros and application answers for now, is in your language");
    expect(on).not.toContain("are in English for now, whatever your language");
    expect(md(true, false)).toContain("are in English for now, whatever your language");
    expect(md(false, true)).not.toContain("Raise kit");
  });

  it("says on the Raise kit page how a deck in another language is made and checked, only with RAISE_DECK_LANGUAGES_ENABLED", () => {
    const kit = (deckLanguages: boolean, slidesExport = true) => docToMarkdown(HELP_BODIES["raise-kit"]!({ deckLanguages, slidesExport }), "https://app.example.com");
    const on = kit(true);
    expect(on).toContain("## A deck in another language");
    expect(on).toContain(`pick the deck's **${RAISE_LIST_WORDS.language}**`);
    expect(on).toContain(RAISE_LIST_WORDS.languageLine);
    expect(on).toContain(DECK_CHECK_WORDS.englishOnly);
    expect(on).toContain(DECK_CHECK_WORDS.notesNumbersUnread("Thai"));
    expect(on).toContain("every language except Hindi, Marathi, Bengali, Tamil, Telugu and Thai");
    expect(on).toContain("every language except Russian and Ukrainian, where they are grammar");
    expect(on).toContain(SLIDES_WORDS.scriptFont("Japanese", "Noto Sans JP"));
    expect(on).toContain("The Google Slides copy keeps the layout as it is");
    expect(on).toContain(DECK_MESSAGES.languageNotOffered);
    expect(on).not.toContain("Vizzy writes decks in English for now");
    expect(on).toContain(`A deck in another language has no English word in the name, such as ${SLIDES_WORDS.fileName("Acme", 5, "fr")}.`);
    expect(SLIDES_WORDS.fileName("Acme", 5, "fr")).toBe("Acme, v5");
    expect(kit(false)).not.toContain("no English word in the name");
    expect(kit(true, false)).not.toContain("Noto");
    expect(kit(true, false)).not.toContain("Google Slides copy keeps the layout");
    const off = kit(false);
    expect(off).toContain("Vizzy writes decks in English for now, even when your brand has another default language.");
    expect(off).not.toContain("A deck in another language");
    expect(off).not.toContain(DECK_MESSAGES.languageNotOffered);
  });

  it("says on the Raise kit page how pitch scripts are written, read and rehearsed, only with RAISE_SCRIPTS_ENABLED", () => {
    const kit = (pitchScripts: boolean) => docToMarkdown(HELP_BODIES["raise-kit"]!({ pitchScripts }), "https://app.example.com");
    const on = kit(true);
    expect(on).toContain("## Pitch scripts");
    expect(on).toContain(`find **${SCRIPT_WORDS.card}**`);
    expect(on).toContain(`choose **${SCRIPT_WORDS.writeIt}**`);
    expect(on).toContain(SCRIPT_WORDS.stale(4, 6));
    expect(on).toContain("Writing a script never makes a new version of the deck.");
    expect(on).toContain(SCRIPT_WORDS.errors.not_written);
    expect(on).toContain(SCRIPT_WORDS.errors.deck_full);
    expect(on).toContain(SCRIPT_WORDS.onlyAdmins);
    const off = kit(false);
    expect(off).not.toContain("Pitch scripts");
    expect(off).not.toContain(SCRIPT_WORDS.errors.not_written);
  });

  it("says on Languages that decks stay in English for now, only while the Raise kit is on", () => {
    const md = (raiseKit: boolean) => docToMarkdown(HELP_BODIES.languages!({ raiseKit }), "https://app.example.com");
    expect(md(true)).toContain("Decks and lender packs from the [Raise kit](https://app.example.com/help/raise-kit.md) are in English for now, whatever your language.");
    expect(md(false)).not.toContain("Raise kit");
    expect(md(true)).toContain("Everything Vizzy writes for you, except Raise kit decks and lender packs for now, is in your language");
    expect(md(false)).toContain("Everything Vizzy writes for you is in your language");
  });

  it("says on Review and approvals that decks aren't in the agent record, only while the Raise kit is on", () => {
    const md = (raiseKit: boolean) => docToMarkdown(HELP_BODIES["review-and-approvals"]!({ agentRecord: true, raiseKit, agentRecordDecks: false }), "https://app.example.com");
    expect(md(true)).toContain("Decks and lender packs from the [Raise kit](https://app.example.com/help/raise-kit.md) aren't in it either: each deck keeps its own versions on its page.");
    expect(md(false)).not.toContain("Decks and lender packs");
  });

  it("says what keeps or dismisses a deck version Vizzy saved, only with deck versions in the agent record", () => {
    const review = (agentRecordDecks: boolean) => docToMarkdown(HELP_BODIES["review-and-approvals"]!({ agentRecord: true, raiseKit: true, agentRecordDecks }), "https://app.example.com");
    expect(review(true)).toContain("Deck versions Vizzy saves in the [Raise kit](https://app.example.com/help/raise-kit.md) from the chat, or with a three alike fix, are in it too.");
    expect(review(true)).toContain("A deck made with New deck isn't counted until Vizzy changes its words.");
    expect(review(true)).toContain("Decks never wait here: each keeps its versions on its page.");
    expect(review(true)).not.toContain("aren't in it either");
    expect(review(false)).not.toContain("Deck versions Vizzy saves");
    const kit = (agentRecordDecks: boolean) => docToMarkdown(HELP_BODIES["raise-kit"]!({ agentRecordDecks }), "https://app.example.com");
    expect(kit(true)).toContain("Putting an older version back or deleting the deck dismisses it");
    expect(kit(true)).toContain("the versions it saved from the chat, or with a three alike fix");
    expect(kit(true)).toContain("A deck made with New deck isn't counted until Vizzy changes its words.");
    expect(kit(false)).not.toContain("what happened to the decks you drafted?");
  });

  it("quotes on the Raise kit page every message the claim check gives on its made-up slide, one a rule", () => {
    expect(RAISE_CLAIMS).toHaveLength(6);
    const text = helpPageMarkdown("raise-kit", "https://app.example.com")!;
    for (const m of RAISE_CLAIMS) expect(text).toContain(m);
  });

  it("lists the Raise kit's decks in what search covers only while the Raise kit is on, as the drawer is told", () => {
    const md = (raiseKit: boolean) => docToMarkdown(HELP_BODIES.search!({ raiseKit }), "https://app.example.com");
    expect(md(true)).toContain("Decks and lender packs from the [Raise kit](https://app.example.com/help/raise-kit.md), slide by slide");
    expect(md(false)).not.toContain("Decks and lender packs");
    expect(drawerBodyProps({ raiseKit: true } as never).raiseKit).toBe(true);
    expect(drawerBodyProps(null as never).raiseKit).toBe(false);
  });

  it("says a subject is found by its first questions, and how soon the brand map is found, only with the family switch on (ADR-0025)", () => {
    const md = (searchFamily: boolean) => docToMarkdown(HELP_BODIES.search!({ searchFamily }), "https://app.example.com");
    const on = md(true);
    expect(on).toContain("A subject on your brand map is also found by its first questions.");
    expect(on).toContain("Proposed subjects and buying situations don't show here until you add them to your map.");
    expect(on).toContain("Subjects, buying situations and What we've seen notes are found as soon as you save them, and a competitor's article as soon as it is read.");
    const off = md(false);
    expect(off).not.toContain("first questions");
    expect(off).toContain("New and changed things are found within about 10 minutes. An article you save is usually found straight away.");
  });
});

describe("What your numbers suggest (CONNECTOR_SIGNALS_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const connected = (connectorsCollect: boolean, connectorSignals: boolean, connectorsChat = true) =>
    docToMarkdown(HELP_BODIES["connected-data"]!({ connectorsChat, connectorsCollect, connectorSignals }), "https://app.example.com");
  const review = (connectorsCollect: boolean, connectorSignals: boolean) =>
    docToMarkdown(HELP_BODIES["review-and-approvals"]!({ connectorsCollect, connectorSignals }), "https://app.example.com");

  it("says on Connected data what the numbers suggest, from which connections, and what ends them, only while collect and signals are on", () => {
    const text = connected(true, true);
    expect(text).toContain("## What your numbers suggest");
    for (const line of [SIGNALS_HELP.what, ...SIGNALS_HELP.rules, SIGNALS_HELP.planning, SIGNALS_HELP.strict, SIGNALS_HELP.review, SIGNALS_HELP.map, SIGNALS_HELP.nextUp, SIGNALS_HELP.vizzy, SIGNALS_HELP.erase]) {
      expect(text, line).toContain(line);
    }
    expect(connected(true, true, false)).not.toContain(SIGNALS_HELP.vizzy);
    expect(connected(true, false)).not.toContain("What your numbers suggest");
    expect(connected(false, true)).not.toContain("What your numbers suggest");
  });

  it("says a decided suggestion's numbers are kept longer than the 90 days, and what deletes them, only while picks are kept (PICKS_KEPT_ENABLED)", () => {
    const page = (picksKept: boolean) =>
      docToMarkdown(HELP_BODIES["connected-data"]!({ connectorsCollect: true, connectorSignals: true, picksKept } as HelpBodyProps), "https://app.example.com");
    const line = page(true).split("\n").find((l) => l.includes("YouGrow keeps which they did")) ?? "";
    for (const said of [`for up to ${LOOP_RULES.picksDays} days after the last one`, "never the search or the page", "Disconnect and Change property delete these too"]) expect(line).toContain(said);
    expect(dashesIn(line)).toEqual([]);
    expect(aiTellsIn(line)).toEqual([]);
    expect(page(false)).not.toContain("YouGrow keeps which they did");
  });

  it("says an article's totals outlive its days, and what deletes them, only while results are kept (RULE_RESULTS_KEPT_ENABLED)", () => {
    const page = (resultsKept: boolean) =>
      docToMarkdown(HELP_BODIES["connected-data"]!({ connectorsCollect: true, connectorSignals: true, picksKept: true, resultsKept } as HelpBodyProps), "https://app.example.com");
    for (const n of ["NEXT_PUBLIC_BLOG_DATES_ENABLED", "NEXT_PUBLIC_BLOG_FRESHNESS_ENABLED"]) vi.stubEnv(n, "true");
    const on = page(true);
    expect(on).toContain("YouGrow adds up what each live article got from Search Console before they do");
    expect(on).toContain("Disconnect and Change property delete these too, and what your team did about articles that were losing clicks.");
    expect(page(false)).toContain("Disconnect and Change property delete these too.");
    expect(page(false)).not.toContain("adds up what each live article got");
  });

  it("lists What your numbers suggest in Review, with Plan an article and Dismiss, only while both are on", () => {
    const text = review(true, true);
    expect(text).toContain("**What your numbers suggest**: searches and pages from Search Console worth an article");
    expect(text).toContain("## Plan or dismiss what your numbers suggest");
    expect(text).toContain("It won't come back for 30 days.");
    expect(text).toContain(SUGGESTION_BUSY);
    expect(review(true, false)).not.toContain("What your numbers suggest");
    expect(review(false, true)).not.toContain("What your numbers suggest");
  });

  it("explains questions from Google searches on the brand map, Edit included, and the Search Console chip in Next up", () => {
    const text = helpPageMarkdown("brand-map", "https://app.example.com")!;
    expect(text).toContain("## Questions from Google searches");
    expect(text).toContain("Press **Edit** to put the search into your own words");
    expect(text).toContain('a **Search Console** chip gives the numbers for the search with the question\'s own words, such as "880 impressions, position 11.3"');
    expect(helpPageMarkdown("write-and-schedule", "https://app.example.com")).toContain("Writing next from your numbers: fewer Google clicks to /pricing.");
  });

  it("draws the brand map and Write and schedule sections from the switches the How to drawer passes", () => {
    // The drawer is a client: it can't read the server's switches, so it passes them as props.
    const was = { signals: process.env.CONNECTOR_SIGNALS_ENABLED, scale: process.env.BRAND_MAP_SCALE_ENABLED };
    process.env.CONNECTOR_SIGNALS_ENABLED = "false";
    process.env.BRAND_MAP_SCALE_ENABLED = "false";
    try {
      const map = (connectorSignals: boolean, brandMapScale: boolean) => docToMarkdown(HELP_BODIES["brand-map"]!({ connectorSignals, brandMapScale }), "https://app.example.com");
      expect(map(true, true)).toContain("Press **Edit** to put the search into your own words");
      expect(map(true, true)).toContain("a **Search Console** chip gives the numbers");
      expect(map(true, false)).toContain("it waits in Review under **What your numbers suggest**");
      expect(map(false, true)).not.toContain("Questions from Google searches");
      const write = (connectorSignals: boolean) => docToMarkdown(HELP_BODIES["write-and-schedule"]!({ connectorSignals }), "https://app.example.com");
      expect(write(true)).toContain("Writing next from your numbers: fewer Google clicks to /pricing.");
      expect(write(false)).not.toContain("Writing next from your numbers");
    } finally {
      process.env.CONNECTOR_SIGNALS_ENABLED = was.signals;
      process.env.BRAND_MAP_SCALE_ENABLED = was.scale;
    }
  });

  it("explains the AI answers chip in Next up only while Next up weighs AI answers (ADR-0019)", () => {
    const map = (aiAnswers: boolean) => docToMarkdown(HELP_BODIES["brand-map"]!({ aiAnswers }), "https://app.example.com");
    expect(map(true)).toContain('an **AI answers** chip gives the numbers of a prompt it monitors that is close in wording to the question, such as "best geo tools" answered by 6 engines, you named 0 times');
    expect(map(true)).toContain("[Connected data](https://app.example.com/help/connected-data.md)");
    expect(map(false)).not.toContain("AI answers");
  });

  it("explains the Strategy tab while its switch is on, and leaves it out while it is off", () => {
    const text = helpPageMarkdown("brand-map", "https://app.example.com")!;
    expect(text).toContain("## Approve your strategy");
    expect(text).toContain("One marked **gap** has no proof yet");
    const was = process.env.NEXT_PUBLIC_BRAND_STRATEGY_ENABLED;
    process.env.NEXT_PUBLIC_BRAND_STRATEGY_ENABLED = "false";
    try {
      expect(helpPageMarkdown("brand-map", "https://app.example.com")).not.toContain("Approve your strategy");
    } finally {
      process.env.NEXT_PUBLIC_BRAND_STRATEGY_ENABLED = was;
    }
  });

  it("explains How it went on the Strategy tab with the words the tab says", () => {
    const text = helpPageMarkdown("brand-map", "https://app.example.com")!;
    expect(text).toContain("**How it went** shows each month from the 2nd of the next");
    expect(text).toContain(`**${HOW_IT_WENT_WORDS.tooEarly}**`);
    expect(text).toContain("**Rest of your map**");
    expect(text).toContain('"Connect Google Analytics 4 to see which focus situations bring sign-ups."');
    expect(text).toContain('"Share Google Search Console with your team and Vizzy to see which focus situations people find you for in search."');
    expect(text).toContain("**What we can measure:**");
    expect(text).toContain("approve on 20 November and December comes first, added up on 2 January");
    expect(text).toContain("In **Rest of your map**, a question on two of your situations counts in each.");
    expect(text).toContain("the month waits a day and tries again, twice at most");
  });

  it("explains the month's suggestion with the words Review and the tab say", () => {
    const text = helpPageMarkdown("brand-map", "https://app.example.com")!;
    expect(text).toContain(`**${SUGGEST_WORDS.title}**`);
    expect(text).toContain(`**${SUGGEST_WORDS.onTab}**`);
    expect(text).toContain("**Write or move these 3**");
    expect(text).toContain("Not a priority, Already doing it, The numbers are wrong or Other");
    expect(text).toContain("stays away 60 days, or 90 for connecting a tool");
    expect(text).toContain("The next suggestion comes when the next month is added up, early next month");
    expect(text).toContain(`"${basedOnLine({ basedOn: { builtIn: ["articles"], measured: [{ kind: "search", connector: "Google Search Console" }] } })} ${cantSeeLine({ keyWord: null, cantSee: [{ kind: "key_actions", why: "not_connected", connector: "Google Analytics 4", href: null }] })}"`);
    const review = helpPageMarkdown("review-and-approvals", "https://app.example.com")!;
    expect(review).toContain(`**${REVIEW_SECTIONS.strategy_suggest.title}**`);
    expect(review).toContain(`**${SUGGEST_WORDS.notNow}**`);
  });

  it("explains the Content plan while its switch is on, and leaves it out while it is off", () => {
    const text = helpPageMarkdown("brand-map", "https://app.example.com")!;
    expect(text).toContain("## Plan the quarter's content");
    expect(text).toContain("**Not articles (done by hand for now)**");
    expect(text).toContain("Next up takes 3 of every 4 picks from the approved plan");
    const was = process.env.NEXT_PUBLIC_CONTENT_STRATEGY_ENABLED;
    process.env.NEXT_PUBLIC_CONTENT_STRATEGY_ENABLED = "false";
    try {
      expect(helpPageMarkdown("brand-map", "https://app.example.com")).not.toContain("Plan the quarter's content");
    } finally {
      process.env.NEXT_PUBLIC_CONTENT_STRATEGY_ENABLED = was;
    }
  });

  it("explains the Content plan tab and its buttons while plan actions are on, and the old place while off", () => {
    const map = (planActions: boolean) => docToMarkdown(HELP_BODIES["brand-map"]!({ planActions }), "https://app.example.com");
    const on = map(true);
    expect(on).toContain(`The **${PLAN_TAB_LABEL}** tab, next to Strategy`);
    expect(on).toContain(`"${PLAN_TAB_POINTER}" with **${OPEN_PLAN_TAB}**`);
    expect(on).toContain(`"${PLAN_APPROVED_CHOOSING_NOTE}"`);
    expect(on).toContain(`**${ENTRY_STATUS.to_write}**: **${WRITE_IT}** starts the article`);
    expect(on).toContain(`**${START_REFRESH}** starts a refresh review of the live article`);
    expect(on).toContain(COMBINE_WORDS.redirect);
    expect(on).toContain(`Press **${COMBINE_WORDS.done}**`);
    expect(on).toContain(`"${NO_PROGRAMME_SAID}"`);
    expect(on).toContain(`"${NEXT_UP_FROM_PLAN}" with **${SEE_THE_PLAN}**`);
    expect(on).toContain(`${PICK_KIND_SAID.write}, ${PICK_KIND_SAID.close}, ${PICK_KIND_SAID.refresh} or ${PICK_KIND_SAID.combine}. Its main`);
    for (const code of ["monthly_limit", "autopilot_running", "not_written_here", "not_included"]) {
      expect(isAppMessage(ACT_FAILED[code]!), code).toBe(true);
      expect(on, code).toContain(ACT_FAILED[code]!);
    }
    expect(dashesIn(on)).toEqual([]);
    expect(aiTellsIn(on)).toEqual([]);
    const off = map(false);
    expect(off).toContain("Under the strategy, the **Content plan**");
    expect(off).not.toContain(PLAN_TAB_POINTER);
    expect(off).not.toContain(NEXT_UP_FROM_PLAN);
    expect(off).not.toContain(ACT_FAILED.monthly_limit!);
  });

  it("keeps the section other pages link to with the brand map's scale switch off, sending rising searches to Review", () => {
    const was = process.env.BRAND_MAP_SCALE_ENABLED;
    process.env.BRAND_MAP_SCALE_ENABLED = "false";
    try {
      const text = helpPageMarkdown("brand-map", "https://app.example.com")!;
      expect(text).toContain("## Questions from Google searches");
      expect(text).toContain("it waits in Review under **What your numbers suggest**");
      expect(text).not.toContain("Press **Edit**");
    } finally {
      process.env.BRAND_MAP_SCALE_ENABLED = was;
    }
  });

  it("uses no dashes as punctuation and none of the AI tells", () => {
    for (const line of [SIGNALS_HELP.what, ...SIGNALS_HELP.rules, SIGNALS_HELP.planning, SIGNALS_HELP.noChat, SIGNALS_HELP.strict, SIGNALS_HELP.review, SIGNALS_HELP.map, SIGNALS_HELP.nextUp, SIGNALS_HELP.vizzy, SIGNALS_HELP.erase]) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});


describe("what an erase takes from article freshness", () => {
  it("says it in the product's own words on Connected data and Shared connections, and never calls them notes", () => {
    const connected = docToMarkdown(HELP_BODIES["connected-data"]!({ connectorsChat: true, connectorsCollect: true, sharing: true } as never), "https://app.example.com");
    const shared = docToMarkdown(HELP_BODIES["shared-connections"]!({}), "https://app.example.com");
    for (const [name, text] of [["connected-data", connected], ["shared-connections", shared]] as const) {
      expect(text, name).toContain(SEARCH_CONSOLE_FRESHNESS_ERASED);
      expect(text, name).not.toContain("freshness notes");
      expect(dashesIn(text), name).toEqual([]);
      expect(aiTellsIn(text), name).toEqual([]);
    }
    expect(shared.split(SEARCH_CONSOLE_FRESHNESS_ERASED).length - 1).toBe(4);
  });
});

describe("Tell Vizzy about your business (ONBOARDING_ENABLED)", () => {
  const hub = (props: HelpBodyProps) => HELP_BODIES[""]!(props);
  const ids = (props: HelpBodyProps) =>
    elements(hub(props))
      .filter((e) => e.type === H2)
      .map((e) => String(e.props.id));
  const md = (props: HelpBodyProps) => docToMarkdown(hub(props), "https://app.example.com");

  it("is on the hub after the brand while the switch is on, and the Lead says Home starts where you are", () => {
    expect(ids({ onboarding: true }).slice(0, 2)).toEqual(["brand", "about-you"]);
    const text = md({ onboarding: true });
    expect(text).toContain("## Tell Vizzy about your business");
    expect(text).toContain("Five stages. Home shows where you are and your next action.");
    expect(text).not.toContain("unlocks");
    // The server's own answer, as /help and its Markdown copy read it.
    expect(anchorsOf("").has("about-you")).toBe(true);
  });

  it("is gone with the switch off, and the Lead is as before", () => {
    expect(ids({ onboarding: false })).not.toContain("about-you");
    const text = md({ onboarding: false });
    expect(text).not.toContain("Tell Vizzy about your business");
    expect(text).toContain("Five stages, in order. Each one unlocks the next.");
  });

  it("names the buttons in the screens' own words, with no voice while it can't be had", () => {
    const text = md({ onboarding: true, onboardingVoice: false });
    for (const words of [WELCOME_WORDS.questions, WELCOME_WORDS.skip, QUESTIONS_WORDS.skip, QUESTIONS_WORDS.back, QUESTIONS_WORDS.done, QUESTIONS_WORDS.next]) {
      expect(text).toContain(`**${words}**`);
    }
    expect(text).not.toContain("Talk with Vizzy");
    expect(text).not.toContain("audio");
  });

  it("says how Here's what I learned works only with voice, in the screen's own words", () => {
    const words = [LEARNED_WORDS.title, FACT_WORDS.remove, LEARNED_WORDS.undo, LEARNED_WORDS.readTranscript, LEARNED_WORDS.looksRight];
    const voice = md({ onboarding: true, onboardingVoice: true });
    for (const w of words) expect(voice).toContain(`**${w}**`);
    const section = voice.slice(voice.indexOf("## Tell Vizzy about your business"), voice.indexOf("## 1. Get ready"));
    for (const line of section.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
    const off = md({ onboarding: true, onboardingVoice: false });
    for (const w of [LEARNED_WORDS.looksRight, LEARNED_WORDS.readTranscript]) expect(off).not.toContain(w);
  });

  it("says how Talk with Vizzy works only with voice: the buttons, what is kept, and every message it shows", () => {
    const voice = md({ onboarding: true, onboardingVoice: true });
    for (const w of [WELCOME_WORDS.talk, VOICE_WORDS.mute, VOICE_WORDS.end, "Skip for now"]) expect(voice).toContain(`**${w}**`);
    expect(voice).toContain("It moves on to the next one by itself.");
    expect(voice).toContain("Vizzy keeps the words, never the audio.");
    expect(voice).toContain("Gemini API");
    expect(voice).toContain("one call a day");
    for (const m of [VOICE_WORDS.blocked, VOICE_WORDS.usedToday, VOICE_WORDS.full, VOICE_WORDS.unavailable, VOICE_WORDS.dropped]) {
      expect(voice).toContain(`"${m}"`);
    }
    const off = md({ onboarding: true, onboardingVoice: false });
    for (const w of [VOICE_WORDS.usedToday, VOICE_WORDS.blocked, "Gemini API", "microphone"]) expect(off).not.toContain(w);
  });

  it("says where to change the answers later", () => {
    const text = md({ onboarding: true, onboardingVoice: false });
    expect(text).toContain(`**${ABOUT_WORDS.title}**`);
    expect(text).toContain(`**${BASICS_WORDS.notPicked}**`);
    expect(text).toContain("(https://app.example.com/admin/account/settings)");
    // Reading and deleting conversations, and talking again, come with voice.
    for (const w of [ABOUT_WORDS.view, ABOUT_WORDS.talkAgain]) expect(text).not.toContain(w);
    const voice = md({ onboarding: true, onboardingVoice: true });
    for (const w of [ABOUT_WORDS.view, ABOUT_WORDS.delete, ABOUT_WORDS.talkAgain]) expect(voice).toContain(`**${w}**`);
    expect(voice).toContain("What Vizzy learned from it stays until you remove it.");
  });

  it("says what Vizzy reads in every chat, and how something heard in a later chat waits for Keep", () => {
    const text = md({ onboarding: true, onboardingVoice: false });
    expect(text).toContain("Vizzy reads your answers and the facts you kept in every chat");
    expect(text).toContain("it reads the four answers only");
    expect(text).toContain(`"${SUGGESTION_WORDS.waiting("25 Nov")}"`);
    for (const w of [SUGGESTION_WORDS.keep, FACT_WORDS.remove]) expect(text).toContain(`**${w}**`);
    for (const m of [SUGGESTION_WORDS.full, SUGGESTION_WORDS.decided]) expect(text).toContain(`"${m}"`);
    const review = (onboarding: boolean) => docToMarkdown(HELP_BODIES["review-and-approvals"]!({ onboarding }), "https://app.example.com");
    expect(review(true)).toContain("**About your business**: something new Vizzy heard about your business in a chat");
    expect(review(true)).toContain("([Tell Vizzy about your business](");
    expect(review(false)).not.toContain("About your business");
  });

  it("says how the answers order Home's next action", () => {
    const text = md({ onboarding: true, onboardingVoice: false });
    expect(text).toContain(`**${HOME_WORDS.nextAction}**`);
    expect(text).toContain("A shop or a service never starts with connecting an app.");
    expect(md({ onboarding: false })).not.toContain(HOME_WORDS.nextAction);
  });

  it("says what the sidebar shows, in Coming up's own words, only while the switch is on", () => {
    expect(ids({ onboarding: true })).toContain("sidebar");
    expect(anchorsOf("").has("sidebar")).toBe(true);
    const text = md({ onboarding: true, onboardingVoice: false, ideaWords: true });
    for (const w of [COMING_UP_WORDS.title, COMING_UP_WORDS.openEarly]) expect(text).toContain(`**${w}**`);
    expect(text).toContain("## What the sidebar shows");
    expect(text).toContain("Home, Review, Ideas, Brand and Settings always show.");
    expect(text).toContain("nothing that shows is ever hidden again");
    expect(text).toContain("If you skip the welcome, or answer only in Settings, you see every section as before.");
    expect(md({ onboarding: true, ideaWords: false })).toContain("Home, Review, Launches, Brand and Settings always show.");
    expect(ids({ onboarding: false })).not.toContain("sidebar");
    expect(md({ onboarding: false })).not.toContain(COMING_UP_WORDS.title);
  });

  it("counts voice conversations on Plan and usage: sign-up voice chats always, Talk with Vizzy with voice", () => {
    vi.stubEnv("NEXT_PUBLIC_USAGE_METER_ENABLED", "true");
    const plan = (onboardingVoice: boolean) => docToMarkdown(HELP_BODIES["plan-and-usage"]!({ onboardingVoice }), "https://app.example.com");
    expect(plan(true)).toContain(
      "**Voice conversations**: the seconds of each Talk with Vizzy call, from its start to its end, counted once the call ends, and of each voice chat on your sign-up pages",
    );
    expect(plan(false)).toContain("**Voice conversations**: the seconds of each voice chat on your sign-up pages.");
    expect(plan(false)).not.toContain("Talk with Vizzy");
    for (const text of [plan(true), plan(false)]) {
      // A sign-up voice chat counts only once it is saved: one closed early or with nothing said never reaches the meter.
      expect(text).toContain(
        "A sign-up voice chat is counted when it is saved, once for each sign-up: the length the person's browser reported, at most 5 minutes.",
      );
      expect(text).toContain(
        "Not counted: the model Google runs for Vizzy's memory, and a sign-up voice chat that is never saved (the person closed it early or said nothing).",
      );
      expect(text).not.toContain("voice chat on your sign-up pages, from its start to its end");
      expect(text).not.toContain("voice chat on your waitlist pages");
    }
  });

  it("explains AI credits with every price and what is free, only while their switch is on", async () => {
    const { CREDIT_ACTIONS, FREE_SUMMARY } = await import("@/lib/plans/credits");
    const plan = () => docToMarkdown(HELP_BODIES["plan-and-usage"]!({}), "https://app.example.com");
    expect(plan()).not.toContain("## AI credits");
    expect(plan()).toContain("Emails and AI credits show as **Not counted yet**");
    vi.stubEnv("NEXT_PUBLIC_AI_CREDITS_ENABLED", "true");
    const text = plan();
    expect(text).toContain("## AI credits");
    for (const a of CREDIT_ACTIONS) expect(text).toContain(`| ${a.label} |`);
    expect(text).toContain("| Vizzy builds something | 20, plus what it makes |");
    expect(text).toContain(FREE_SUMMARY);
    expect(text).toContain("Nothing is charged yet, and nothing stops when the allowance is used up.");
    // What a brand without the voice chat sees: what the pages do (src/lib/waitlist/voiceOffered.ts).
    expect(text).toContain("sign-up pages and their embeds offer no voice chat");
    expect(text).not.toContain("Emails and AI credits show as");
    expect(dashesIn(text)).toEqual([]);
    expect(aiTellsIn(text)).toEqual([]);
    vi.unstubAllEnvs();
  });

  it("counts search vectors on Plan and usage, and no longer lists them as not counted", () => {
    vi.stubEnv("NEXT_PUBLIC_USAGE_METER_ENABLED", "true");
    const plan = (onboardingVoice: boolean) => docToMarkdown(HELP_BODIES["plan-and-usage"]!({ onboardingVoice }), "https://app.example.com");
    for (const voice of [true, false]) {
      expect(plan(voice)).toContain(`**${RESOURCES.embedding_tokens.label}**: the tokens the embedding models read`);
      expect(plan(voice)).not.toContain("turning your knowledge into search");
      for (const p of RESOURCES.embedding_tokens.purposes) expect(plan(voice).toLowerCase()).toContain(purposeLabel(p).toLowerCase());
    }
    expect(plan(true)).toContain("how much of its AI model use was read, written or spent thinking");
  });

  it("says how Your next action works only while Vizzy's card is on, in the card's own words", () => {
    const text = md({ onboarding: true, nextActionCard: true });
    expect(ids({ onboarding: true, nextActionCard: true })).toContain("next-action");
    expect(anchorsOf("").has("next-action")).toBe(true);
    expect(text).toContain(`## ${NEXT_ACTION_WORDS.title}`);
    for (const w of [NEXT_ACTION_WORDS.dismiss, NEXT_ACTION_WORDS.another, ABOUT_WORDS.title]) expect(text).toContain(`**${w}**`);
    expect(text).toContain("won't suggest that step again for 30 days");
    expect(text).toContain("Members see the steps list.");
    expect(text).toContain("Removing a fact or deleting a conversation clears the card");
    expect(text).toContain("a step you dismissed still stays off it");
    expect(text).toContain(`marked ${NEXT_ACTION_WORDS.doneToday} on the day you did it`);
    for (const m of [
      NEXT_ACTION_WORDS.answerWaiting,
      NEXT_ACTION_WORDS.answerTooMany,
      NEXT_ACTION_WORDS.answerFull,
      NEXT_ACTION_WORDS.answerNotSaved,
      NEXT_ACTION_WORDS.limited,
      NEXT_ACTION_WORDS.tooFast,
      NEXT_ACTION_WORDS.anotherFailed,
      NEXT_ACTION_WORDS.cardChanged,
    ]) {
      expect(text).toContain(`"${m}"`);
    }
    const section = text.slice(text.indexOf(`## ${NEXT_ACTION_WORDS.title}`), text.indexOf("## What the sidebar shows"));
    for (const line of section.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
    for (const props of [{ onboarding: true, nextActionCard: false }, { onboarding: false, nextActionCard: true }]) {
      expect(ids(props), JSON.stringify(props)).not.toContain("next-action");
      expect(md(props)).not.toContain(NEXT_ACTION_WORDS.another);
    }
  });

  it("uses no dashes as punctuation and none of the AI tells", () => {
    const text = md({ onboarding: true });
    const section = text.slice(text.indexOf("## Tell Vizzy about your business"), text.indexOf("## 1. Get ready"));
    expect(section.length).toBeGreaterThan(100);
    for (const line of section.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

describe("What YouGrow learned (IMAGE_STYLE_VERSIONS_ENABLED)", () => {
  const section = (text: string, heading: string) => {
    const from = text.indexOf(`## ${heading}`);
    const next = text.indexOf("\n## ", from + 3);
    return text.slice(from, next === -1 ? undefined : next);
  };

  it("says Vizzy reads the reasons and the newest notes it is given, and never that notes stay with the brand's data", async () => {
    const { VIZZY_NOTES } = await import("@/lib/loops/learnedWords");
    const text = helpPageMarkdown("what-yougrow-learned", "https://app.example.com")!;
    const vizzy = section(text, "Ask Vizzy");
    expect(vizzy).toContain("reasons given with votes");
    expect(vizzy).toContain(`${VIZZY_NOTES} newest notes`);
    expect(text).not.toContain("Notes stay with your brand");
    expect(section(text, "How your votes teach it")).toContain("Vizzy and the model that learns looks read them");
    expect(section(text, "Where it is kept")).toContain("with any note Vizzy read in one");
  });

  it("explains the counts across brands while the learning loops are on, worded for question 4, and Vizzy's read of the brand's own", () => {
    const page = (loops: boolean) => docToMarkdown(HELP_BODIES["what-yougrow-learned"]!({ loops }), "https://app.example.com");
    const on = page(true);
    const counts = section(on, "Counts across brands");
    expect(counts).toContain("It counts organisations and numbers only, never images, words or people. Only the people who run this copy see these counts.");
    // Question 4, yes: counts of organisations below 10 show to the people who run the copy, and never set defaults.
    expect(counts).toContain("Numbers of things made, kept and liked show only from 10 organisations.");
    expect(counts).toContain("even when fewer than 10, and those counts never set defaults.");
    expect(counts).not.toContain("Nothing shows for fewer than 10 organisations.");
    expect(counts).toContain("stay inside this copy of YouGrow");
    expect(counts).toContain("turn off **Help check that learning works**");
    expect(section(on, "About 1 image in 20")).toContain("also leaves your brand out of the counts across brands");
    expect(section(on, "Ask Vizzy")).toContain("own learning counts for the last 90 days");
    // Where the Help board puts it: after Ask Vizzy, right before Messages.
    const headings = on.split("\n").filter((l) => l.startsWith("## ")).map((l) => l.slice(3));
    expect(headings.slice(headings.indexOf("Where it is kept"))).toEqual(["Where it is kept", "Ask Vizzy", "Counts across brands", "Messages"]);
    const off = page(false);
    expect(off).not.toContain("Counts across brands");
    expect(off).not.toContain("counts across brands");
    expect(off).not.toContain("learning counts");
    // The drawer passes the server's switch.
    expect(drawerBodyProps({ loops: true } as never).loops).toBe(true);
    expect(drawerBodyProps(null).loops).toBe(false);
  });

  it("with only the learning loops on, is listed and says what is counted and how a brand leaves, with nothing about image looks", () => {
    const versions = process.env.IMAGE_STYLE_VERSIONS_ENABLED;
    try {
      process.env.IMAGE_STYLE_VERSIONS_ENABLED = "false";
      process.env.LOOPS_ENABLED = "true";
      expect(shownHelpPages().some((p) => p.slug === "what-yougrow-learned")).toBe(true);
      // Its summary, which the list, its description, llms.txt and Vizzy's help list give, speaks of the counts alone.
      const summary = "What YouGrow counts across brands, who sees the counts, and how your brand leaves them.";
      expect(shownHelpPages().find((p) => p.slug === "what-yougrow-learned")?.summary).toBe(summary);
      expect(helpMetadata("what-yougrow-learned").description).toBe(summary);
      expect(helpLlmsTxt("https://app.example.com").split("\n").find((l) => l.includes("what-yougrow-learned"))).toContain(summary);
      expect(dashesIn(summary)).toEqual([]);
      expect(aiTellsIn(summary)).toEqual([]);
      process.env.IMAGE_STYLE_VERSIONS_ENABLED = "true";
      expect(helpPage("what-yougrow-learned")?.summary).toMatch(/^See the look each image style learned from your votes/);
      process.env.IMAGE_STYLE_VERSIONS_ENABLED = "false";
      process.env.LOOPS_ENABLED = "false";
      expect(shownHelpPages().some((p) => p.slug === "what-yougrow-learned")).toBe(false);
    } finally {
      process.env.IMAGE_STYLE_VERSIONS_ENABLED = versions;
      delete process.env.LOOPS_ENABLED;
    }
    const only = docToMarkdown(HELP_BODIES["what-yougrow-learned"]!({ loops: true, imageVersions: false }), "https://app.example.com");
    const counts = section(only, "Counts across brands");
    expect(counts).toContain("turn off **Help check that learning works**");
    expect(counts).toContain("Your brand's own learning carries on.");
    expect(only).not.toContain("1 in 20");
    expect(only).not.toContain("A look for each style");
    expect(section(only, "Ask Vizzy")).toContain("own learning counts for the last 90 days");
    for (const line of only.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
    // The drawer passes the server's switch for image looks too.
    expect(drawerBodyProps({ imageVersions: true } as never).imageVersions).toBe(true);
    expect(drawerBodyProps(null).imageVersions).toBe(false);
  });
});

describe("What YouGrow learned: drafts your team changes (AI_DRAFTS_KEPT_ENABLED)", () => {
  const page = (props: Record<string, boolean>) => docToMarkdown(HELP_BODIES["what-yougrow-learned"]!(props as HelpBodyProps), "https://app.example.com");

  it("says which drafts are kept and what is noted, in both layouts, only while drafts are kept", () => {
    for (const layout of [{ loops: true, imageVersions: true }, { loops: true, imageVersions: false }]) {
      const on = page({ ...layout, draftsKept: true });
      const from = on.indexOf("## Drafts your team changes");
      expect(from, JSON.stringify(layout)).toBeGreaterThan(-1);
      const next = on.indexOf("\n## ", from + 3);
      const drafts = on.slice(from, next === -1 ? undefined : next);
      expect(drafts).toContain("a product journey, or a launch's welcome emails");
      expect(drafts).toContain("kept, changed, moved, removed or added");
      for (const kept of ["an email's layout on a content plan", "an eBook chapter", "the workflow laid out for a plan", "the sources research found", "Suggest another"]) expect(drafts).toContain(kept);
      expect(drafts).toContain("The last 3 drafts of each are kept");
      expect(drafts).toContain("a content plan's go with the plan");
      expect(drafts).toContain("Nothing learns from the changes yet.");
      for (const line of drafts.split("\n")) {
        expect(dashesIn(line), line).toEqual([]);
        expect(aiTellsIn(line), line).toEqual([]);
      }
      expect(page({ ...layout, draftsKept: false })).not.toContain("Drafts your team changes");
    }
  });
});

describe("What YouGrow learned: what your team picks (PICKS_KEPT_ENABLED)", () => {
  const page = (props: Record<string, boolean>) => docToMarkdown(HELP_BODIES["what-yougrow-learned"]!(props as HelpBodyProps), "https://app.example.com");

  it("says what is kept, for how long and what never is, in both layouts, only while picks are kept", () => {
    for (const layout of [{ loops: true, imageVersions: true }, { loops: true, imageVersions: false }]) {
      const on = page({ ...layout, draftsKept: true, picksKept: true });
      const from = on.indexOf("## What your team picks");
      expect(from, JSON.stringify(layout)).toBeGreaterThan(-1);
      const next = on.indexOf("\n## ", from + 3);
      const picks = on.slice(from, next === -1 ? undefined : next);
      for (const kept of ["What's new would have written about", "angle in the Create wizard", "the style your team chose for an image", "the kind of win your team set", "took one of your notes out of", "the looks Vizzy offered"]) expect(picks).toContain(kept);
      for (const never of ["never whose they were", "never the search or the page", "never which investor"]) expect(picks).toContain(never);
      expect(picks).toContain(`for up to ${LOOP_RULES.picksDays} days after the last one`);
      // What stays longer than those lists: on the image, on the task and its Log, and on an angle with no plan to go with.
      for (const longer of ["also on the image in Content › Library, for as long as you keep it", "newsletters and launch emails aren't there, so for those only a style your team picked is kept", "also on the task and in Work's Log", "until it goes. An angle your team didn't use", "so it stays with your brand"]) expect(picks).toContain(longer);
      expect(picks).toContain("deletes the numbers kept from it");
      expect(picks).toContain("Nothing learns from these choices yet.");
      for (const line of picks.split("\n")) {
        expect(dashesIn(line), line).toEqual([]);
        expect(aiTellsIn(line), line).toEqual([]);
      }
      // An angle is kept as a draft, so without drafts kept there is none to say.
      for (const angle of ["angle in the Create wizard", "An angle your team didn't use"]) expect(page({ ...layout, draftsKept: false, picksKept: true })).not.toContain(angle);
      expect(page({ ...layout, draftsKept: true, picksKept: false })).not.toContain("What your team picks");
    }
  });
});

describe("What each article got from Google, and why it was due (RULE_RESULTS_KEPT_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const md = (slug: string, props: Record<string, boolean>) => docToMarkdown(HELP_BODIES[slug]!(props as HelpBodyProps), "https://app.example.com");
  const clean = (text: string) => {
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  };

  it("says what is added up, when, what a missing day is and what deletes it, only while it is kept", () => {
    for (const n of ["NEXT_PUBLIC_BLOG_DATES_ENABLED", "NEXT_PUBLIC_BLOG_FRESHNESS_ENABLED"]) vi.stubEnv(n, "true");
    const on = md("write-and-schedule", { resultsKept: true });
    const from = on.indexOf("## What each article got from Google");
    expect(from).toBeGreaterThan(-1);
    const part = on.slice(from, on.indexOf("\n## ", from + 3));
    for (const said of ["days 1 to 28 after it went live, days 29 to 56, and days 57 to 90", "from the day your page shows a refresh", "A missing day is never counted as zero", "They say what happened, not why", "its numbers show as not known", "when you delete the article or its programme, or when Search Console is disconnected"]) expect(part).toContain(said);
    clean(part);
    expect(md("write-and-schedule", { resultsKept: false })).not.toContain("What each article got from Google");
  });

  it("adds articles due a refresh and quiet follow-ups to what your team picks, in both layouts", () => {
    for (const layout of [{ loops: true, imageVersions: true }, { loops: true, imageVersions: false }]) {
      const on = md("what-yougrow-learned", { ...layout, picksKept: true, resultsKept: true });
      for (const said of ["whether your team changed something or found nothing to change, by why it was due", "never which investor. For the newest 50 raised because they went quiet", "Search Console suggestions, articles due a refresh and investor follow-ups", "deletes the numbers kept from it, and what your team did about articles with fewer clicks."]) expect(on, JSON.stringify(layout)).toContain(said);
      clean(on);
      const off = md("what-yougrow-learned", { ...layout, picksKept: true, resultsKept: false });
      expect(off).not.toContain("by why it was due");
      expect(off).toContain("deletes the numbers kept from it.");
    }
  });
});

describe("Fixed rules a brand may move (Work task 53)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const md = (slug: string, props: Record<string, boolean>) => docToMarkdown(HELP_BODIES[slug]!(props as HelpBodyProps), "https://app.example.com");
  /** What a page says only with the switch on: checked for house style. */
  const added = (slug: string, prop: string, props: Record<string, boolean> = {}) => {
    const off = new Set(md(slug, { ...props, [prop]: false }).split("\n"));
    const lines = md(slug, { ...props, [prop]: true }).split("\n").filter((l) => !off.has(l));
    for (const line of lines) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
    return lines.join("\n");
  };

  it("says what Review's offer of another number does, and where to put it back, in the screens' own words", () => {
    const review = added("review-and-approvals", "signalCutoffs", { connectorsCollect: true, connectorSignals: true });
    for (const w of [offerTitle("rising_search", { from: 50, to: 100 }), `**${CUTOFF_WORDS.take(100)}**`, `**${CUTOFF_WORDS.keep(50)}**`, `**${CUTOFF_WORDS.back}**`, `1 in ${LOOP_RULES.cutoffStillShown} of the smaller ones still shows`, `answered ${LOOP_RULES.offerRest} more`]) expect(review).toContain(w);
    const connected = added("connected-data", "signalCutoffs", { connectorsCollect: true, connectorSignals: true });
    for (const w of [`**${CUTOFF_WORDS.heading}**`, `**${CUTOFF_WORDS.back}**`, "it stays if you disconnect"]) expect(connected).toContain(w);
  });

  it("says when a reason is offered as look soon, which ones, and what stays due", () => {
    for (const n of ["NEXT_PUBLIC_BLOG_DATES_ENABLED", "NEXT_PUBLIC_BLOG_FRESHNESS_ENABLED"]) vi.stubEnv(n, "true");
    const write = added("write-and-schedule", "refreshReasons");
    for (const w of [`When ${LOOP_RULES.reasonNothing.nothing} of the last ${LOOP_RULES.reasonNothing.of} articles`, `**${REASON_WORDS.move}**`, `**${REASON_WORDS.keep}**`, "losing clicks, old figures, a competitor's new points and a newer source", "A link that no longer opens is always due now"]) expect(write).toContain(w);
  });

  it("says who sets Quiet after, to what, and what a longer one clears, and says 14 days alone without it", () => {
    const board = added("investors-and-funding", "quietAfter", { raiseFollowUps: true });
    for (const w of [`**${QUIET_WORDS.label}** to 7, 14, 21 or 30 days`, `${LOOP_RULES.quietDismissed.dismissed} of the last ${LOOP_RULES.quietDismissed.of} follow-ups`, `**${QUIET_WORDS.take(21)}**`, `**${QUIET_WORDS.keep(14)}**`, "clears the follow-ups in Review that came up sooner", "14 or more days ago, or as many as your Quiet after says, or"]) expect(board).toContain(w);
    const off = md("investors-and-funding", { raiseFollowUps: true, quietAfter: false });
    expect(off).not.toContain(QUIET_WORDS.label);
    expect(off).toContain("someone in a stage in play has a Last touch 14 or more days ago, or");
    expect(off).toContain("Quiet means in a stage in play with a Last touch 14 or more days ago. Past their next step date");
    expect(added("review-and-approvals", "quietAfter", { raiseFollowUps: true })).toContain("quiet for 14 days, or as long as your [Quiet after]");
    expect(md("review-and-approvals", { raiseFollowUps: true, quietAfter: false })).toContain("quiet for 14 days, or whose next step date has passed");
  });
});

describe("Articles you change (BLOG_EDITS_LEARNING_ENABLED)", () => {
  const md = (slug: string, props: Record<string, boolean>) => docToMarkdown(HELP_BODIES[slug]!(props as HelpBodyProps), "https://app.example.com");
  const section = (text: string, heading: string) => {
    const from = text.indexOf(`## ${heading}`);
    if (from === -1) return "";
    const next = text.indexOf("\n## ", from + 3);
    return text.slice(from, next === -1 ? undefined : next);
  };
  const plain = (text: string) => {
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  };

  it("says on Your brand what is learned from changed articles, where the card is, and that nothing is looked for, only with the switch on", () => {
    const on = section(md("your-brand", { articleLearning: true }), ARTICLE_CARD_TITLE);
    expect(on).toContain("Nobody gives it a list of things to look for");
    expect(on).toContain(`at least ${LOOP_RULES.learningPairs} changed articles`);
    expect(on).toContain("Only the passages your team changed are read");
    expect(on).toContain("The names on your brand map stay");
    expect(on).toContain("are always used");
    expect(on).toContain("/admin/brand-kit/voice#learned-articles");
    expect(on).toContain(ARTICLE_KEEP);
    plain(on);
    expect(md("your-brand", { articleLearning: false })).not.toContain(ARTICLE_CARD_TITLE);
  });

  it("points to it from What YouGrow learned, in both layouts, only with the switch on", () => {
    for (const layout of [{ loops: true, imageVersions: true }, { loops: true, imageVersions: false }]) {
      const on = section(md("what-yougrow-learned", { ...layout, articleLearning: true }), "Articles you change");
      expect(on, JSON.stringify(layout)).toContain("/help/your-brand");
      expect(on).toContain("It looks for nothing in particular");
      plain(on);
      expect(md("what-yougrow-learned", { ...layout, articleLearning: false })).not.toContain("Articles you change");
    }
  });
});

describe("What's new lines you change (WHATS_NEW_LEARNING_ENABLED)", () => {
  const md = (slug: string, props: Record<string, boolean>) => docToMarkdown(HELP_BODIES[slug]!(props as HelpBodyProps), "https://app.example.com");
  const section = (text: string, heading: string) => {
    const from = text.indexOf(`## ${heading}`);
    if (from === -1) return "";
    const next = text.indexOf("\n## ", from + 3);
    return text.slice(from, next === -1 ? undefined : next);
  };
  const plain = (text: string) => {
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  };

  it("says on What's new from pull requests what is learned from changed lines, where the card is, and that nothing is looked for, only with the switch on", () => {
    const on = section(md("whats-new-from-pull-requests", { whatsNewLearning: true }), WHATS_NEW_CARD_TITLE);
    expect(on).toContain("Nobody gives it a list of things to look for");
    expect(on).toContain(`at least ${LOOP_RULES.learningPairs} changed drafts`);
    expect(on).toContain("Only the lines your team changed are read");
    expect(on).toContain("not which pull requests you ticked in or out");
    expect(on).toContain("the names on your brand map stay");
    expect(on).toContain("/admin/products");
    expect(on).toContain(WHATS_NEW_KEEP);
    plain(on);
    expect(md("whats-new-from-pull-requests", { whatsNewLearning: false })).not.toContain(WHATS_NEW_CARD_TITLE);
  });

  it("points to it from What YouGrow learned, in both layouts, only with the switch on", () => {
    for (const layout of [{ loops: true, imageVersions: true }, { loops: true, imageVersions: false }]) {
      const on = section(md("what-yougrow-learned", { ...layout, whatsNewLearning: true }), "What's new lines you change");
      expect(on, JSON.stringify(layout)).toContain("/help/whats-new-from-pull-requests");
      expect(on).toContain("It looks for nothing in particular");
      plain(on);
      expect(md("what-yougrow-learned", { ...layout, whatsNewLearning: false })).not.toContain("What's new lines you change");
    }
  });
});

describe("Choices that teach (Work task 54)", () => {
  const md = (slug: string, props: Record<string, boolean>) => docToMarkdown(HELP_BODIES[slug]!(props as HelpBodyProps), "https://app.example.com");
  const section = (text: string, heading: string) => {
    const from = text.indexOf(`## ${heading}`);
    if (from === -1) return "";
    const next = text.indexOf("\n## ", from + 3);
    return text.slice(from, next === -1 ? undefined : next);
  };
  const plain = (text: string) => {
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  };
  const LAYOUTS = [{ loops: true, imageVersions: true }, { loops: true, imageVersions: false }];

  it("says on What's new from pull requests what ticks teach, what a rule never does and where the card is, only with the switch on", () => {
    const on = section(md("whats-new-from-pull-requests", { whatsNewPicksLearning: true }), WHATS_NEW_PICKS_CARD_TITLE);
    expect(on).toContain("Nobody gives it a list of things to look for");
    expect(on).toContain(`at least ${LOOP_RULES.learningPairs} drafts`);
    expect(on).toContain(`${LOOP_RULES.editsFloor.pairs} approved drafts whose ticks you changed, from ${LOOP_RULES.editsFloor.days} different days`);
    // Each pull request a rule chose says so, in the screen's own words.
    expect(on).toContain(`"${WHATS_NEW_WORDS.reasons.learned_out}" or "${WHATS_NEW_WORDS.reasons.learned_in}"`);
    expect(on).toContain("Your own ticks always win");
    expect(on).toContain("never writes about a pull request that says it ships turned off");
    expect(on).toContain("Neither does ticking in a pull request the fixed rules above left out, or one that says it ships turned off.");
    expect(on).toContain("Nor does a tick on one the AI sorts as something else");
    // What each kind means is said once, above, and says there that a rule can change it.
    const sorted = (props: Record<string, boolean>) => section(md("whats-new-from-pull-requests", props), "What we read, and what we never read");
    expect(sorted({ whatsNewPicksLearning: true })).toContain("its rules can change which of these are written about");
    expect(sorted({ whatsNewPicksLearning: false })).not.toContain("its rules can change");
    expect(on).toContain("the names on your brand map stay");
    expect(on).toContain("/admin/products");
    expect(on).toContain(WHATS_NEW_PICKS_KEEP);
    plain(on);
    expect(md("whats-new-from-pull-requests", { whatsNewLearning: true, whatsNewPicksLearning: false })).not.toContain(WHATS_NEW_PICKS_CARD_TITLE);
  });

  it("says on Write and schedule what angles teach, what teaches nothing and where the card is, only with the switch on", () => {
    const on = section(md("write-and-schedule", { angleLearning: true }), ANGLE_CARD_TITLE);
    expect(on).toContain("Nobody gives it a list of things to look for");
    expect(on).toContain(`at least ${LOOP_RULES.learningPairs} workflows`);
    expect(on).toContain("as written or with a word or two changed, teaches nothing");
    expect(on).toContain("closes without building the workflow");
    expect(on).toContain("the angle showing isn't counted as turned down");
    expect(on).toContain("another keeps the same side while the piece is about the same thing");
    expect(on).toContain("The names on your brand map stay");
    expect(on).toContain("/admin/brand-kit/voice#learned-angles");
    expect(on).toContain(ANGLE_KEEP);
    plain(on);
    expect(md("write-and-schedule", { angleLearning: false })).not.toContain(ANGLE_CARD_TITLE);
    // The card is on Brand voice, so Your brand points to where it is explained.
    const voice = section(md("your-brand", { articleLearning: false, angleLearning: true }), "Write your brand voice");
    expect(voice).toContain("The same page shows what Vizzy learned from the angles your team turns down or changes in the Create wizard.");
    expect(voice).toContain("/help/write-and-schedule");
    plain(voice);
    expect(md("your-brand", { angleLearning: false })).not.toContain(ANGLE_CARD_TITLE);
  });

  it("says on Work what overruled decisions teach, what teaches nothing and where the card is, only with Vizzy's Work tools and the switch on", () => {
    const page = md("work", { workVizzy: true, decisionLearning: true });
    const on = section(page, WORK_DECISION_CARD_TITLE);
    expect(on).toContain("Nobody gives it a list of things to look for");
    expect(on).toContain(`at least ${LOOP_RULES.learningPairs} decisions`);
    expect(on).toContain("They change its pick and its reason, never the question or the options, and a person still chooses.");
    expect(on).toContain("A decision where you took Vizzy's pick teaches nothing");
    expect(on).toContain("a coding agent's never do");
    expect(on).toContain("Why is optional: without it, Vizzy only sees which option you chose.");
    expect(on).toContain("When you overruled Vizzy and change the pick later, the new one counts. One changed back to Vizzy's pick teaches nothing, and nor does one changed in a coding agent's chat. A pick you first took from Vizzy and changed later isn't read.");
    expect(on).toContain("Vizzy learns only from decisions on tasks everyone in the brand sees. With more than one brand, one on a task for the whole business or for another brand teaches it nothing. A task you move there later, or delete, teaches it nothing more. If a rule it already taught should go too, use Edit or Forget on the card.");
    expect(on).toContain(`Vizzy learns once there are ${LOOP_RULES.editsFloor.pairs} decisions where you overruled it, from ${LOOP_RULES.editsFloor.days} different days, and again when ${LOOP_RULES.newEdits} more arrive`);
    expect(on).toContain("On about 1 day in 20 for each person, Vizzy picks without what it learned");
    expect(on).toContain(`${WORK_DECISION_CARD_WORDS.pause} from the card's menu`);
    expect(on).toContain("your team's too");
    expect(on).toContain("The names on your brand map stay");
    expect(on).toContain("/admin/work");
    expect(on).toContain(WORK_DECISION_KEEP);
    plain(on);
    // Where decisions are recorded, one line points to it.
    expect(section(page, "Decisions")).toContain(`Vizzy learns from the decisions it drafted where you overruled it. [${WORK_DECISION_CARD_TITLE}](https://app.example.com/help/work.md) says how.`);
    // Whole, so the How to drawer opens the page, not the card behind it, whose anchor is the same.
    const links = (slug: string, props: Record<string, boolean>) => elements(HELP_BODIES[slug]!(props as HelpBodyProps)).map((e) => String(e.props.href ?? ""));
    expect(links("work", { workVizzy: true, decisionLearning: true })).toContain("/help/work#learned-decisions");
    expect(links("whats-new-from-pull-requests", { whatsNewPicksLearning: true })).toContain("/help/whats-new-from-pull-requests#learned-whats-new-ticks");
    for (const off of [{ workVizzy: true, decisionLearning: false }, { workVizzy: false, decisionLearning: true }]) expect(md("work", off), JSON.stringify(off)).not.toContain(WORK_DECISION_CARD_TITLE);
  });

  it("points to each from What YouGrow learned, in both layouts, only with its switch on, at sections that are there", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const html = (slug: string, props: Record<string, boolean>) => renderToStaticMarkup(HELP_BODIES[slug]!(props as HelpBodyProps) as never);
    expect(html("whats-new-from-pull-requests", { whatsNewPicksLearning: true })).toContain('id="learned-whats-new-ticks"');
    expect(html("write-and-schedule", { angleLearning: true })).toContain('id="learned-angles"');
    expect(html("work", { workVizzy: true, decisionLearning: true })).toContain('id="learned-decisions"');
    for (const layout of LAYOUTS) {
      const linked = html("what-yougrow-learned", { ...layout, whatsNewPicksLearning: true, angleLearning: true, decisionLearning: true });
      for (const href of ["/help/whats-new-from-pull-requests#learned-whats-new-ticks", "/help/write-and-schedule#learned-angles", "/help/work#learned-decisions"]) expect(linked, JSON.stringify(layout)).toContain(`href="${href}"`);
      const off = md("what-yougrow-learned", { ...layout, whatsNewPicksLearning: false, angleLearning: false, decisionLearning: false });
      for (const [prop, heading] of [
        ["whatsNewPicksLearning", "Pull requests you tick"],
        ["angleLearning", "Angles you turn down or change"],
        ["decisionLearning", "Decisions where you overrule Vizzy"],
      ] as const) {
        const text = section(md("what-yougrow-learned", { ...layout, [prop]: true }), heading);
        expect(text, JSON.stringify(layout)).toContain("It looks for nothing in particular");
        plain(text);
        expect(off).not.toContain(heading);
      }
    }
  });

  it("says which kept choices and drafts teach something, and that the rest teach nothing yet", () => {
    for (const layout of LAYOUTS) {
      const kept = (props: Record<string, boolean>) => {
        const page = md("what-yougrow-learned", { ...layout, draftsKept: true, picksKept: true, angleLearning: false, whatsNewPicksLearning: false, ...props });
        return { drafts: section(page, "Drafts your team changes"), picks: section(page, "What your team picks") };
      };
      expect(kept({}).drafts).toContain("Nothing learns from the changes yet.");
      expect(kept({}).picks).toContain("Nothing learns from these choices yet.");
      const both = kept({ angleLearning: true, whatsNewPicksLearning: true });
      expect(both.drafts).toContain("It learns from the angles your team turns down or changes, as above. Nothing learns from the other changes yet.");
      expect(both.picks).toContain("Vizzy learns from the pull requests your team ticks and the angles your team turns down or changes, as above. Nothing learns from the other choices yet.");
      const ticks = kept({ whatsNewPicksLearning: true });
      expect(ticks.drafts).toContain("Nothing learns from the changes yet.");
      expect(ticks.picks).toContain("Vizzy learns from the pull requests your team ticks, as above. Nothing learns from the other choices yet.");
      const angles = kept({ angleLearning: true });
      expect(angles.drafts).toContain("It learns from the angles your team turns down or changes, as above.");
      expect(angles.picks).toContain("Vizzy learns from the angles your team turns down or changes, as above. Nothing learns from the other choices yet.");
      for (const text of [both.drafts, both.picks, ticks.picks, angles.picks]) plain(text);
    }
  });

  /** The places that learn by counting, each with the prop that is its switch and what its line starts with. */
  const COUNTED = {
    kindLearning: "The kind of win for a task.",
    imagePicks: "The style of an image.",
    notesRemovedRest: "Your team's notes.",
    linesTurnedDown: "AI lines in journey emails.",
    signalCutoffs: "How big a number a suggestion needs.",
    refreshReasons: "What makes an article due a refresh.",
    quietAfter: "When an investor has gone quiet.",
  } as const;
  /** The ones that ask an admin before anything changes; kinds and notes move by themselves. */
  const ASKS = ["imagePicks", "linesTurnedDown", "signalCutoffs", "refreshReasons", "quietAfter"];
  const REPEATS = "Choices your team repeats";
  const only = (...on: Array<keyof typeof COUNTED>) => Object.fromEntries(Object.keys(COUNTED).map((k) => [k, on.includes(k as keyof typeof COUNTED)]));
  const everywhere = only("kindLearning", "imagePicks", "notesRemovedRest", "linesTurnedDown", "signalCutoffs", "refreshReasons", "quietAfter");

  it("says on What YouGrow learned what is learned by counting, a line for each place that is on, in both layouts", () => {
    for (const layout of LAYOUTS) {
      const page = (props: Record<string, boolean>) => section(md("what-yougrow-learned", { ...layout, ...props }), REPEATS);
      expect(page(only()), JSON.stringify(layout)).toBe("");
      for (const place of Object.keys(COUNTED) as Array<keyof typeof COUNTED>) {
        const one = page(only(place));
        expect(one).toContain("by counting what your team picks, with no AI");
        expect(one).toContain("Only the newest choices count");
        for (const [other, line] of Object.entries(COUNTED)) expect(one.includes(`**${line}**`), `${place}: ${line}`).toBe(other === place);
        expect(one.includes("A setting never changes by itself"), place).toBe(ASKS.includes(place));
        plain(one);
      }
      const all = page(everywhere);
      const { picks, days, same } = LOOP_RULES.picksFloor;
      expect(all.split(`${same} of the last ${picks}`).length - 1).toBe(2);
      expect(all.split(`at least ${days} different days`).length - 1).toBe(2);
      expect(all).toContain(`takes out of ${LOOP_RULES.noteTakenOut} articles`);
      expect(all).toContain(`When ${LOOP_RULES.linesTurnedDown.down} of the last ${LOOP_RULES.linesTurnedDown.of} your team decided for an email were swapped`);
      expect(all).toContain(`**${TURNED_DOWN_WORDS.section}**`);
    }
  });

  it("links each of them to the section that says more, and that is there", () => {
    const hrefs = (props: Record<string, boolean>) => elements(HELP_BODIES["what-yougrow-learned"]!({ loops: true, imageVersions: true, ...props })).map((e) => String(e.props.href ?? ""));
    const before = new Set(hrefs(only()));
    const added = hrefs(everywhere).filter((h) => h.startsWith("/") && !before.has(h));
    expect(added).toEqual(["/help/work#measure", "/help/your-brand#image-style", "/help/your-brand#seen", "/help/review-and-approvals#ai-lines", "/help/review-and-approvals#numbers", "/help/write-and-schedule#freshness", "/help/investors-and-funding#quiet-after"]);
    // The Quiet after section is there while its switch is on, as this link is.
    const sections = (props: HelpBodyProps) => elements(HELP_BODIES["investors-and-funding"]!(props)).filter((e) => e.type === H2).map((e) => e.props.id);
    expect(sections({ quietAfter: true })).toContain("quiet-after");
    expect(sections({ quietAfter: false })).not.toContain("quiet-after");
    for (const href of added.filter((h) => !h.endsWith("#quiet-after"))) expectHelpPath(href, "/help/what-yougrow-learned");
  });

  it("names, under what your team picks, the choices that are counted beside the ones Vizzy learns from", () => {
    for (const layout of LAYOUTS) {
      const kept = (props: Record<string, boolean>) => section(md("what-yougrow-learned", { ...layout, picksKept: true, draftsKept: true, angleLearning: false, whatsNewPicksLearning: false, ...only(), ...props }), "What your team picks");
      expect(kept(only("notesRemovedRest"))).toContain("YouGrow counts the notes your team takes out, as above. Nothing learns from the other choices yet.");
      const all = kept({ ...everywhere, angleLearning: true, whatsNewPicksLearning: true });
      expect(all).toContain(
        "Vizzy learns from the pull requests your team ticks, the angles your team turns down or changes and the styles an admin dismisses, as above. YouGrow counts the kinds of win your team sets, the image styles your team picks, the notes your team takes out, the AI lines your team swaps or skips, the Search Console suggestions your team uses or dismisses, the articles due a refresh that needed no change and the follow-ups for someone quiet that your team dismisses, as above. Nothing learns from the other choices yet.",
      );
      expect(all).not.toContain("Nothing learns from these choices yet.");
      plain(all);
      // Dismissed styles teach only while image styles are learned, and the line on images says so.
      expect(kept({ ...only("notesRemovedRest"), whatsNewPicksLearning: true })).not.toContain("styles an admin dismisses");
      expect(section(md("what-yougrow-learned", { ...layout, ...only("imagePicks") }), "Choices your team repeats")).toContain("Vizzy reads this before it suggests a style, and leaves out the styles an admin dismissed.");
    }
  });

  it("says on Work when it suggests the kind of win a team keeps setting, in the screen's own words, only with the switch on", () => {
    const measure = (kindLearning: boolean) => section(md("work", { workVizzy: true, kindLearning }), "How we'll know it worked");
    const on = measure(true);
    expect(on).toContain('Work suggests that kind instead and says how often, such as "Your team picked it for 4 of the last 5 tasks like this."');
    expect(on).toContain("with no AI");
    plain(on);
    expect(measure(false)).not.toContain("Your team picked it");
    // The rest of the section reads the same.
    expect(on.split("\n").filter((line) => !line.includes("Your team picked it"))).toEqual(measure(false).split("\n"));
  });

  it("says on Your brand when Image style offers a style, what each button does and what counts, only with the switch on", () => {
    const style = (imagePicks: boolean) => section(md("your-brand", { imagePicks }), "Pick your image style");
    const on = style(true);
    expect(on).toContain(`**${STYLE_OFFER_WORDS.title("Line art", "LinkedIn")}**`);
    expect(on).toContain(`**${STYLE_OFFER_WORDS.take("Line art")}**`);
    expect(on).toContain(`won't ask about that channel again for ${LOOP_RULES.quietDays} days`);
    expect(on).toContain("Nothing changes until an admin presses one.");
    expect(on).toContain("Only a style someone picked for an image counts");
    expect(on).toContain("Vizzy reads this before it suggests a style in chat. It leaves out a style an admin dismissed and a channel you kept, unless you ask for one by name.");
    plain(on);
    expect(style(false)).not.toContain("asks if new images there");
  });

  it("says on Your brand and Write and schedule that a note taken out rests too, only with the switch on", () => {
    const says = (notesRemovedRest: boolean) => ({
      brand: section(md("your-brand", { notesRemovedRest }), "Add what your team has seen"),
      write: md("write-and-schedule", { notesRemovedRest }),
    });
    const on = says(true);
    expect(on.brand).toContain(`A note your team takes out of ${LOOP_RULES.noteTakenOut} articles rests too, until someone uses it in one again. Press **Ready**`);
    expect(on.write).toContain(`A note another article used lately, or your team took out of ${LOOP_RULES.noteTakenOut}, rests: it is listed apart with the reason, and **Use anyway** adds it.`);
    plain(on.brand);
    const off = says(false);
    expect(off.brand).toContain("**How often a note goes in**. Press **Ready**");
    expect(off.write).toContain("A note another article used lately rests: it is listed apart with the reason, and **Use anyway** adds it.");
  });

  it("lists on Review and approvals the emails whose AI lines are turned down, where Review draws them, with what each button does", () => {
    const review = (linesTurnedDown: boolean) => md("review-and-approvals", { work: true, workVizzy: true, linesTurnedDown });
    const on = review(true);
    const what = section(on, "What lands in Review");
    const at = (title: string) => what.indexOf(`**${title}**`);
    expect(REVIEW_SECTIONS.lines_turned_down.title).toBe(TURNED_DOWN_WORDS.section);
    expect(what.split(`**${TURNED_DOWN_WORDS.section}**`).length - 1).toBe(1);
    expect(REVIEW_ORDER.indexOf("lines_turned_down")).toBeLessThan(REVIEW_ORDER.indexOf("failed_post"));
    expect(at(REVIEW_SECTIONS.work_ready.title)).toBeLessThan(at(TURNED_DOWN_WORDS.section));
    expect(at(TURNED_DOWN_WORDS.section)).toBeLessThan(at(REVIEW_SECTIONS.failed_post.title));
    expect(what).toContain("Only admins see these");
    const lines = section(on, "Approve AI lines");
    for (const w of [TURNED_DOWN_WORDS.open, TURNED_DOWN_WORDS.notNow, TURNED_DOWN_WORDS.section]) expect(lines).toContain(`**${w}**`);
    expect(lines).toContain(`When ${LOOP_RULES.linesTurnedDown.down} of the last ${LOOP_RULES.linesTurnedDown.of} AI lines your team decided for an email`);
    expect(lines).toContain(`doesn't list it again for ${LOOP_RULES.quietDays} days`);
    expect(lines).toContain("until an admin publishes the journey with its AI line off");
    // A person part way through stays on the version they started on, line and all.
    expect(lines).toContain("People already in the journey stay on their version, so lines for them can still come after that.");
    plain(on);
    expect(review(false)).not.toContain(TURNED_DOWN_WORDS.section);
  });

  it("says on Onboarding journeys where an email's AI line is and that Review lists one nobody uses, only with the switch on", () => {
    const build = (linesTurnedDown: boolean) => section(md("onboarding-journeys", { linesTurnedDown }), "Build it from the 7-day template");
    expect(build(true)).toContain("set its **AI line** to **Reviewed**");
    expect(build(true)).toContain(`**${TURNED_DOWN_WORDS.section}**`);
    expect(build(true)).toContain("/help/review-and-approvals");
    plain(build(true));
    expect(build(false)).not.toContain("AI line");
  });
});

describe("Work drafts you change (WORK_DRAFT_LEARNING_ENABLED)", () => {
  const md = (slug: string, props: Record<string, boolean>) => docToMarkdown(HELP_BODIES[slug]!(props as HelpBodyProps), "https://app.example.com");
  const section = (text: string, heading: string) => {
    const from = text.indexOf(`## ${heading}`);
    if (from === -1) return "";
    const next = text.indexOf("\n## ", from + 3);
    return text.slice(from, next === -1 ? undefined : next);
  };
  const plain = (text: string) => {
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  };

  it("says on Work what is learned from changed tasks and notes, where the card is, and that nothing is looked for, only with Vizzy's Work tools and the switch on", () => {
    const on = section(md("work", { workVizzy: true, workLearning: true }), WORK_CARD_TITLE);
    expect(on).toContain("Nobody gives it a list of things to look for");
    expect(on).toContain(`at least ${LOOP_RULES.learningPairs} changed drafts`);
    expect(on).toContain("Only the words are read");
    expect(on).toContain("a coding agent's suggestions and the weekly retro's never do");
    expect(on).toContain("your team's too");
    expect(on).toContain("The names on your brand map stay");
    expect(on).toContain("/admin/work");
    expect(on).toContain(WORK_KEEP);
    plain(on);
    expect(md("work", { workVizzy: true, workLearning: false })).not.toContain(WORK_CARD_TITLE);
    expect(md("work", { workVizzy: false, workLearning: true })).not.toContain(WORK_CARD_TITLE);
  });

  it("points to it from What YouGrow learned, in both layouts, only with the switch on", () => {
    for (const layout of [{ loops: true, imageVersions: true }, { loops: true, imageVersions: false }]) {
      const on = section(md("what-yougrow-learned", { ...layout, workLearning: true }), "Work drafts you change");
      expect(on, JSON.stringify(layout)).toContain("/help/work");
      expect(on).toContain("It looks for nothing in particular");
      plain(on);
      expect(md("what-yougrow-learned", { ...layout, workLearning: false })).not.toContain("Work drafts you change");
    }
  });
});

describe("The weekly retro (LOOPS_RETRO_ENABLED)", () => {
  const md = (slug: string, props: HelpBodyProps = {}) => docToMarkdown(HELP_BODIES[slug]!(props), "https://app.example.com");
  const section = (text: string, heading: string) => {
    const from = text.indexOf(`## ${heading}`);
    const next = text.indexOf("\n## ", from + 3);
    return text.slice(from, next === -1 ? undefined : next);
  };

  it("is listed right after What YouGrow learned, only while its switch is on, and served the same way", () => {
    expect(isHelpPageShown({ onlyWhen: "loops_retro" })).toBe(true);
    const slugs = shownHelpPages().map((p) => p.slug);
    expect(slugs.indexOf("weekly-retro")).toBe(slugs.indexOf("what-yougrow-learned") + 1);
    expect(helpPage("weekly-retro")).toMatchObject({ label: "The weekly retro", group: "grow", path: "/help/weekly-retro" });
    expect(helpLlmsTxt("https://app.example.com")).toContain("https://app.example.com/help/weekly-retro.md");
    // Settings › Loops links it.
    expect(RETRO_HELP_HREF).toBe("/help/weekly-retro");
    const on = process.env.LOOPS_RETRO_ENABLED;
    try {
      process.env.LOOPS_RETRO_ENABLED = "false";
      expect(isHelpPageShown({ onlyWhen: "loops_retro" })).toBe(false);
      expect(shownHelpPages().some((p) => p.slug === "weekly-retro")).toBe(false);
      for (const file of ["page.tsx", "../weekly-retro.md/route.ts"]) expect(readFileSync(join(SRC, "app", "help", "weekly-retro", file), "utf8"), file).toContain("isLoopsRetroOn()");
    } finally {
      process.env.LOOPS_RETRO_ENABLED = on;
    }
  });

  it("says what it reads and when, who sees it, what it suggests, the follow ups, the repo and Vizzy, as the plan names them", () => {
    const text = md("weekly-retro");
    const headings = text.split("\n").filter((l) => l.startsWith("## ")).map((l) => l.slice(3));
    expect(headings).toEqual(["What it reads, and when", "Who sees what", "What it suggests", "How a task it led to is followed up", "Your repo", "Two examples", "Ask Vizzy", "What it keeps", "Messages"]);
    expect(section(text, "What it reads, and when")).toContain("never before Tuesday 00:00 UTC");
    const who = section(text, "Who sees what");
    expect(who).toContain("Only the people whose addresses are in this copy's operator setting");
    expect(who).toContain("With no address set, nobody does.");
    expect(who).toContain("A task you add from a card is an ordinary task");
    expect(who).toContain("Counts of fewer than 10 organisations show only in the Loops section");
    expect(who).toContain("No coding agent reads the retro");
    const suggests = section(text, "What it suggests");
    expect(suggests).toContain(`Up to ${LOOP_RULES.retroSuggestions} tasks a week`);
    for (const words of ["**Add to Work**", "**Edit then add**", "**Dismiss**", "Not now, Not for us, Already on it, Wrong", "**No reason**", "It wakes sooner if its number doubles."]) expect(suggests, words).toContain(words);
    expect(section(text, "How a task it led to is followed up")).toContain("It counts from when the task went on for users");
    const repo = section(text, "Your repo");
    for (const words of ["never your code", "**fix/**", "**hotfix/**", '"fix:"', '"fix("', '"Revert"', "**revert-**", "by name", "Commits pushed straight to the branch, without a pull request, aren't read.", "pull request, checks and commit status reads"]) {
      expect(repo, words).toContain(words);
    }
    const vizzy = section(text, "Ask Vizzy");
    expect(vizzy).toContain("without giving it");
    expect(vizzy).toContain("Vizzy across brands: not read yet.");
    // Vizzy's own week in your brand is read only while its weekly counts are on.
    const ownWeek = "In your own brand the retro reads how Vizzy did that week";
    expect(section(md("weekly-retro", { vizzyTrace: true }), "Ask Vizzy")).toContain(ownWeek);
    expect(section(md("weekly-retro", { vizzyTrace: false }), "Ask Vizzy")).not.toContain(ownWeek);
    expect(section(text, "What it keeps")).toContain("Never titles, descriptions, authors, file paths, commit ids or code.");
  });

  it("quotes the messages the plan names, in the app's own words", () => {
    const text = md("weekly-retro");
    for (const message of [
      "Only the people who run this copy of YouGrow can read the retro.",
      "Nothing to suggest this week.",
      "Counts across brands are off on this copy.",
      "Turn on Work to use the weekly retro.",
      "Pick where the retro writes again",
      "Pull requests aren't read: Work's delivery line is off on this copy.",
    ]) {
      expect(section(text, "Messages"), message).toContain(`"${message}"`);
      expect(isAppMessage(message), message).toBe(true);
    }
  });

  it("uses made up businesses only, a software team's copy and a bakery's own, and keeps to house style", () => {
    const text = md("weekly-retro");
    expect(section(text, "Two examples")).toContain("Acme runs a copy");
    expect(section(text, "Two examples")).toContain("Hearth Bakery runs its own copy");
    expect(text.toLowerCase()).not.toContain("vizzybl");
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("is linked from Work's help, Review and approvals and What YouGrow learned only while its switch is on", () => {
    const link = "(https://app.example.com/help/weekly-retro.md)";
    const work = (loopsRetro: boolean) => section(md("work", { workVizzy: true, loopsRetro }), "Work in Review, and Vizzy");
    expect(work(true)).toContain("If you run your own copy of YouGrow, its weekly retro can suggest tasks here. See [The weekly retro]");
    expect(work(true)).toContain(link);
    expect(work(false)).not.toContain("weekly retro");
    const review = (loopsRetro: boolean) => md("review-and-approvals", { work: true, workVizzy: true, loopsRetro });
    expect(review(true)).toContain(`**${REVIEW_SECTIONS.work_retro.title}**`);
    expect(review(false)).not.toContain(REVIEW_SECTIONS.work_retro.title);
    const learned = (loopsRetro: boolean, imageVersions: boolean) => section(md("what-yougrow-learned", { loops: true, imageVersions, loopsRetro }), "Counts across brands");
    for (const imageVersions of [true, false]) {
      expect(learned(true, imageVersions)).toContain("once a week in their weekly retro");
      expect(learned(true, imageVersions)).toContain(link);
      expect(learned(false, imageVersions)).not.toContain("weekly retro");
    }
    // The drawer passes the server's switch.
    expect(drawerBodyProps({ loopsRetro: true } as never).loopsRetro).toBe(true);
    expect(drawerBodyProps(null).loopsRetro).toBe(false);
  });
});

describe("Drafts from Vizzy and the agent record (AGENT_RECORD_ENABLED)", () => {
  const review = (agentRecord: boolean) => docToMarkdown(HELP_BODIES["review-and-approvals"]!({ agentRecord }), "https://app.example.com");

  it("says which rows the record adds to Drafts from Vizzy, and what Vizzy answers from it, only while it is on", () => {
    const on = review(true);
    expect(on).toContain("Admins also see an email or image style Vizzy suggested, which opens Brand › Email style or Brand › Image style");
    expect(on).toContain("one row for the notes Vizzy suggested in your chats, which opens What we've seen");
    expect(on).toContain("what happened to the drafts you made this month?");
    expect(on).toContain("older drafts aren't in it");
    const off = review(false);
    expect(off).not.toContain("email or image style Vizzy suggested");
    expect(off).not.toContain("what happened to the drafts");
    for (const line of on.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("says Work's suggestions and drafts aren't in the record, only while the record and Vizzy's Work tools are both on", () => {
    const page = (p: { agentRecord: boolean; work: boolean; workVizzy: boolean }) => docToMarkdown(HELP_BODIES["review-and-approvals"]!(p), "https://app.example.com");
    const both = page({ agentRecord: true, work: true, workVizzy: true });
    expect(both).toContain("Tasks Vizzy suggests, and the Log notes and decisions it drafts for Work, aren't in that record");
    expect(both).toContain("a draft nobody saves is set aside after 7 days ([Work in Review, and Vizzy](");
    expect(both).toContain("what happened to the drafts you made this month?");
    for (const p of [
      { agentRecord: true, work: true, workVizzy: false },
      { agentRecord: true, work: false, workVizzy: true },
      { agentRecord: false, work: true, workVizzy: true },
    ]) {
      expect(page(p), JSON.stringify(p)).not.toContain("aren't in that record");
    }
    // Work's own rows still show with the record off.
    expect(page({ agentRecord: false, work: true, workVizzy: true })).toContain("**Tasks Vizzy suggests**");
    for (const line of both.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("says what Drafts from Vizzy on Work's Log shows only while the record is on, in the Log's own words (ADR-0031)", () => {
    const work = (p: { agentRecord: boolean; workVizzy: boolean }) => docToMarkdown(HELP_BODIES.work!(p), "https://app.example.com");
    const logOf = (md: string) => md.slice(md.indexOf("## The Log"), md.indexOf("## Import your backlog"));
    const on = logOf(work({ agentRecord: true, workVizzy: true }));
    expect(on).toContain(`**${WORK_COPY.draftsTitle}** lists what Vizzy drafted that day`);
    expect(on).toContain("such as Waiting, Published, Dismissed, Saved again later, Gone or Nobody decided");
    expect(on).toContain("They are the drafts Review lists while they wait, not a copy of them.");
    expect(on).toContain(`**${WORK_COPY.openInReview}** opens its row in Review`);
    expect(on).toContain("the tasks it suggested for Work");
    expect(on).toContain("the task links back to this row");
    expect(on).toContain("Members don't see the styles and notes Vizzy suggested.");
    expect(on).toContain(`a day before that says "${WORK_COPY.noDraftsPast}"`);
    // Without Vizzy's Work tools there are no task suggestions to name.
    const noTasks = logOf(work({ agentRecord: true, workVizzy: false }));
    expect(noTasks).toContain(WORK_COPY.draftsTitle);
    expect(noTasks).not.toContain("the tasks it suggested for Work");
    expect(noTasks).not.toContain("links back to this row");
    for (const workVizzy of [true, false]) expect(logOf(work({ agentRecord: false, workVizzy }))).not.toContain(WORK_COPY.draftsTitle);
    // A draft Review doesn't list opens on its own page, and brand map research reads as decided once the map is.
    expect(on).toContain(`When Review doesn't list a draft, such as Vizzy's changes to a journey that is already live, its row's **${WORK_COPY.openDraft}** opens the draft itself.`);
    expect(on).toContain("Brand map research reads as decided as soon as every one of its suggestions is accepted or dismissed on the map.");
    // A suggestion someone already added names the task on Review's row and its add page: the Messages say so, with Vizzy's Work tools on.
    const already = alreadyAddedLine(12, "Check the test accounts");
    expect(work({ agentRecord: false, workVizzy: true })).toContain(already);
    expect(work({ agentRecord: false, workVizzy: true })).toContain("Someone added it already. Open the task from the link next to it; nothing was added twice.");
    expect(work({ agentRecord: true, workVizzy: false })).not.toContain(already);
    for (const line of on.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

describe("What's new from pull requests (NEWSLETTER_WHATS_NEW_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const SLUG = "whats-new-from-pull-requests";
  const md = () => docToMarkdown(HELP_BODIES[SLUG]!(), "https://app.example.com");

  it("is listed after Onboarding journeys, with its sections, and linked from Connect your product and Write and schedule", () => {
    const i = HELP_PAGES.findIndex((p) => p.slug === SLUG);
    expect(HELP_PAGES[i - 1]?.slug).toBe("onboarding-journeys");
    expect(HELP_PAGES[i]).toMatchObject({ label: "What's new from pull requests", group: "retain", onlyWhen: "whats_new" });
    expect([...anchorsOf(SLUG)]).toEqual(["turn-on", "what-we-read", "draft", "newsletter", "checks", "vizzy", "check", "messages"]);
    expect(anchorsOf("connect-your-product").has("whats-new")).toBe(true);
    for (const page of ["connect-your-product", "write-and-schedule"]) {
      expect(docToMarkdown(HELP_BODIES[page]!(), "https://app.example.com"), page).toContain(`(https://app.example.com/help/${SLUG}.md)`);
    }
  });

  it("is hidden and not served while the switch is off, and so are its lines elsewhere", () => {
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "");
    expect(shownHelpPages().some((p) => p.slug === SLUG)).toBe(false);
    expect(helpLlmsTxt("https://app.example.com")).not.toContain(`/help/${SLUG}.md`);
    expect(docToMarkdown(HELP_BODIES["write-and-schedule"]!(), "https://app.example.com")).not.toContain(`/help/${SLUG}`);
    expect(docToMarkdown(HELP_BODIES["launch-and-waitlist"]!(), "https://app.example.com")).not.toContain(`/help/${SLUG}`);
    vi.stubEnv("NEWSLETTER_WHATS_NEW_ENABLED", "true");
    expect(shownHelpPages().some((p) => p.slug === SLUG)).toBe(true);
  });

  it("names the buttons in the screens' own words, with a non software example, and the price and daily limit the server uses", () => {
    const text = md();
    for (const w of [WHATS_NEW_WORDS.toggle, WHATS_NEW_WORDS.repos, WHATS_NEW_WORDS.save, WHATS_NEW_WORDS.check, WHATS_NEW_WORDS.draft, WHATS_NEW_WORDS.draftAgain, WHATS_NEW_WORDS.edit, WHATS_NEW_WORDS.approve, WHATS_NEW_WORDS.addToNewsletter, WHATS_NEW_WORDS.copy]) {
      expect(text).toContain(`**${w}**`);
    }
    for (const k of WHATS_NEW_KINDS) expect(text).toContain(WHATS_NEW_WORDS.kinds[k]);
    for (const c of ["passed", "rewritten", "flagged", "unchecked"] as const) expect(text).toContain(WHATS_NEW_WORDS.checks[c]);
    expect(text).toContain(WHATS_NEW_WORDS.releaseNoteTip);
    expect(text).toContain("gift wrapping");
    expect(WHATS_NEW_HELP_CREDITS).toBe(CURRENT_CREDIT_TABLE.whats_new_draft);
    expect(WHATS_NEW_HELP_A_DAY).toBe(WHATS_NEW_DRAFTS_A_DAY);
    expect(text).toContain(`${WHATS_NEW_HELP_CREDITS} AI credits`);
    expect(WHATS_NEW_HELP_SORTED).toBe(MAX_CANDIDATES);
    expect(text).toContain(`up to ${MAX_CANDIDATES} pull requests in one draft`);
  });

  it("says where a newsletter's product is picked, in the screens' words, and how recent its section must be", () => {
    const text = md();
    for (const w of [WHATS_NEW_WORDS.fromProduct, WHATS_NEW_WORDS.noProduct, WHATS_NEW_WORDS.addToNewsletter, "Then add them to the weekly newsletter", "Communication"]) {
      expect(text).toContain(`**${w}**`);
    }
    for (const m of [WHATS_NEW_WORDS.intoNewsletter, WHATS_NEW_WORDS.handOffFirst, WHATS_NEW_WORDS.productGone]) expect(text).toContain(`"${m}"`);
    expect(WHATS_NEW_HELP_FRESH_DAYS).toBe(SECTION_FRESH_DAYS);
    expect(text).toContain(`approved in the last ${SECTION_FRESH_DAYS} days`);
    const write = docToMarkdown(HELP_BODIES["write-and-schedule"]!(), "https://app.example.com");
    expect(write).toContain(`pick a product under **${WHATS_NEW_WORDS.fromProduct}**`);
    const launch = docToMarkdown(HELP_BODIES["launch-and-waitlist"]!(), "https://app.example.com");
    // A launch's product isn't what its newsletter takes: the product is picked when you write the newsletter.
    expect(launch).toContain("Which product a newsletter takes What's new from is picked when you write it.");
    expect(launch).not.toContain("Its weekly newsletter takes What's new from that product.");
    expect(launch).toContain(`(https://app.example.com/help/${SLUG}.md)`);
  });

  it("quotes the messages a person can see, and keeps to house style", () => {
    const text = md();
    for (const m of [
      WHATS_NEW_WORDS.errors.github_app_needed,
      WHATS_NEW_WORDS.errors.classic,
      WHATS_NEW_WORDS.errors.permission,
      WHATS_NEW_WORDS.errors.nothing_merged,
      WHATS_NEW_WORDS.errors.too_many_today,
      WHATS_NEW_WORDS.errors.too_long,
      WHATS_NEW_WORDS.notSorted,
      WHATS_NEW_WORDS.notWritten,
      WHATS_NEW_WORDS.reasons.group_off,
      WHATS_NEW_WORDS.reasons.not_analysed,
      WHATS_NEW_WORDS.approveWaits,
    ]) {
      expect(text).toContain(`"${m}"`);
    }
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

describe("the What's new block in journey emails (LIFECYCLE_WHATS_NEW_BLOCK_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const journeys = () => docToMarkdown(HELP_BODIES["onboarding-journeys"]!(), "https://app.example.com");

  it("says how to add the block only while it is on, with the 14 days the send uses", () => {
    vi.stubEnv("LIFECYCLE_WHATS_NEW_BLOCK_ENABLED", "");
    expect(journeys()).not.toContain("{{block.whats_new}}");
    vi.stubEnv("LIFECYCLE_WHATS_NEW_BLOCK_ENABLED", "true");
    const text = journeys();
    expect(text).toContain("`{{block.whats_new}}`");
    expect(text).toContain(`approved in the last ${SECTION_FRESH_DAYS} days`);
    expect(text).toContain("(https://app.example.com/help/whats-new-from-pull-requests.md)");
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

describe("Investors and funding (RAISE_PIPELINE_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const SLUG = "investors-and-funding";
  const md = (raiseFollowUps: boolean) => docToMarkdown(HELP_BODIES[SLUG]!({ raiseFollowUps }), "https://app.example.com");
  const ids = (raiseFollowUps: boolean) =>
    elements(HELP_BODIES[SLUG]!({ raiseFollowUps }))
      .filter((e) => e.type === H2)
      .map((e) => String(e.props.id));

  it("is listed after Your audience in Grow audience, with every section while follow-ups are on", () => {
    const i = HELP_PAGES.findIndex((p) => p.slug === SLUG);
    expect(HELP_PAGES[i - 1]?.slug).toBe("your-audience");
    expect(HELP_PAGES[i]).toMatchObject({ label: "Investors and funding", group: "grow", onlyWhen: "raise_pipeline" });
    expect(ids(true)).toEqual(["set-up", "board", "passed", "follow-ups", "vizzy", "check", "messages"]);
    expect(anchorsOf(SLUG).has("follow-ups")).toBe(true);
  });

  it("leaves out follow-ups while they are off", () => {
    expect(ids(false)).not.toContain("follow-ups");
    const off = md(false);
    expect(off).not.toContain(FOLLOW_UP_WORDS.title);
    expect(off).not.toContain(FOLLOW_UP_WORDS.errors.stale);
    expect(off).not.toContain("Review reminds you");
    expect(off).not.toContain(`**${BOARD_WORDS.followUpChip}**`);
  });

  it("is hidden and not served while the board is off", () => {
    vi.stubEnv("RAISE_PIPELINE_ENABLED", "");
    expect(shownHelpPages().some((p) => p.slug === SLUG)).toBe(false);
    expect(helpLlmsTxt("https://app.example.com")).not.toContain(`/help/${SLUG}.md`);
    vi.stubEnv("RAISE_PIPELINE_ENABLED", "true");
    expect(shownHelpPages().some((p) => p.slug === SLUG)).toBe(true);
  });

  it("names the buttons and lines in the screens' own words, with the plant shop as the second example", () => {
    const text = md(true);
    for (const w of [SETUP_WORDS.title, SETUP_WORDS.kits.raising.button, SETUP_WORDS.kits.funding.button, SETUP_WORDS.amountsIn, SETUP_WORDS.openBoard, BOARD_WORDS.moveTo, PASS_WORDS.title, PASS_WORDS.save, PASS_WORDS.blank, PASS_WORDS.cancel, FOLLOW_UP_WORDS.title, FOLLOW_UP_WORDS.followedUp, FOLLOW_UP_WORDS.dismiss]) {
      expect(text).toContain(`**${w}**`);
    }
    expect(text).toContain(`"${BOARD_WORDS.guidance}"`);
    expect(text).toContain(`"${PASS_WORDS.line}"`);
    expect(text).toContain("Fernhill Plants");
    expect(text).toContain("Research, Contacted, Replied, First meeting, Next meeting, Meeting, Diligence, Term sheet, Committed, Money in and Passed");
    expect(text).toContain(`after ${FOLLOWUP_EXPIRY_DAYS} days`);
    expect(text).toContain(`(https://app.example.com${BOARD_HREF})`);
  });

  it("lists every reason under its area, lender reasons under Deal and the grant reason under Fit", () => {
    const text = md(true);
    for (const r of RAISE_REASONS) expect(text).toContain(r.label);
    expect(text).toMatch(/\| Deal \| [^|]*Not enough trading history[^|]*Repayments look too high/);
    expect(text).toMatch(/\| Fit \| [^|]*Not eligible for this scheme/);
  });

  it("quotes every message a person can see on it, and keeps to house style", () => {
    const text = md(true);
    for (const m of [
      SETUP_WORDS.nothing,
      SETUP_WORDS.doneUses,
      SETUP_WORDS.uses(["Stage"]),
      SETUP_WORDS.usesStage("Stage"),
      SETUP_WORDS.errors.field_list_full,
      SETUP_WORDS.errors.fields_changed,
      BOARD_WORDS.errors.not_set_up,
      BOARD_WORDS.errors.stale,
      BOARD_WORDS.membersOnly,
      FOLLOW_UP_WORDS.errors.stale,
    ]) {
      expect(text).toContain(`"${m}"`);
    }
    for (const line of [...text.split("\n"), ...md(false).split("\n")]) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("says how to find investors only while that and Paste a list are on, quoting the panel", () => {
    const find = (p: HelpBodyProps) => docToMarkdown(HELP_BODIES[SLUG]!({ raiseFollowUps: true, ...p }), "https://app.example.com");
    const on = find({ paste: true, findInvestors: true });
    expect(on).toMatch(/^## Find investors$/m);
    const ids = (p: HelpBodyProps) => elements(HELP_BODIES[SLUG]!(p)).filter((e) => e.type === H2).map((e) => String(e.props.id));
    expect(ids({ raiseFollowUps: true, paste: true, findInvestors: true })).toEqual(["set-up", "board", "find-investors", "passed", "follow-ups", "vizzy", "check", "messages"]);
    for (const w of [FIND_WORDS.button, FIND_WORDS.connect, FIND_WORDS.notForUs, FIND_WORDS.search]) expect(on).toContain(`**${w}**`);
    for (const w of [FIND_WORDS.here, NEXT_LINE, FIND_WORDS.none, FIND_MESSAGES.firms_gone, FIND_MESSAGES.all_here, FIND_MESSAGES.rate_limited]) expect(on).toContain(`"${w}"`);
    expect(on).toContain("Find seed funds in Denmark");
    for (const p of [{ paste: true, findInvestors: false }, { paste: false, findInvestors: true }]) {
      expect(find(p)).not.toContain(FIND_WORDS.button);
      expect(find(p)).not.toContain("Find seed funds");
    }
    for (const line of on.split("\n")) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
  });

  it("says how to add a person at each firm found only while that is on as well, quoting the list and its messages", () => {
    const all: HelpBodyProps = { raiseFollowUps: true, paste: true, findInvestors: true, foundFirms: true };
    const page = (p: HelpBodyProps) => docToMarkdown(HELP_BODIES[SLUG]!({ ...all, ...p }), "https://app.example.com");
    const on = page({});
    expect(on).toMatch(/^## A person at each firm$/m);
    const ids = elements(HELP_BODIES[SLUG]!(all)).filter((e) => e.type === H2).map((e) => String(e.props.id));
    expect(ids).toEqual(["set-up", "board", "find-investors", "a-person-at-each-firm", "passed", "follow-ups", "vizzy", "check", "messages"]);
    for (const w of [FIND_WORDS.addPeople, FIND_WORDS.profile, FIND_WORDS.lookOnLinkedIn, FIND_WORDS.addToBoard, FIND_WORDS.draftIntro, FIND_WORDS.putOnBoard, FIND_WORDS.someoneElse]) {
      expect(on).toContain(`**${w}**`);
    }
    for (const w of [
      nobodyLine(3),
      startLine("Research"),
      worksThere("Jo Example"),
      placedLine("placed", "Jo Example", "Research"),
      elsewhereLine("Jo Example", "Teal Ventures", "Stage"),
      FIND_MESSAGES.bad_reach,
      FIND_MESSAGES.company_page,
      FIND_MESSAGES.not_in_everyone,
      FIND_MESSAGES.not_placed,
      FIND_MESSAGES.firms_not_loaded,
    ]) {
      expect(on).toContain(`"${w}"`);
    }
    expect(on).toContain(`${FOUND_DAYS} days after you added it`);
    expect(on).toContain("Which firms still need a person?");
    expect(on).toContain(`Press ${FIND_WORDS.tryAgain}, next to the message.`);
    for (const line of on.split("\n")) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);

    // Off, the page is what it was; and with no search, or no Paste a list to add firms with, there is no firm to add anyone at.
    for (const p of [{ foundFirms: false }, { paste: false }, { findInvestors: false }]) {
      expect(page(p)).not.toMatch(/person at each firm$|Add a person at each|still need a person|nobody on the board|Look on LinkedIn/m);
    }
    expect(page({ foundFirms: false })).toContain(`"${NEXT_LINE}"`);

    const intros = (foundFirms: boolean) => docToMarkdown(HELP_BODIES["investor-intros"]!({ foundFirms }), "https://app.example.com");
    expect(intros(true)).toContain("starts ticked for people from a pasted list, and for anyone you added at a firm a tool found.");
    for (const [atFirm, where] of [[false, "in a list of investors"], [true, "while looking for investors"]] as const) {
      expect(PRIVACY_LINE("Acme", atFirm)).toContain(`I found your details ${where}.`);
      expect(intros(true)).toContain(where);
    }
    expect(intros(false)).toContain("starts ticked for people from a pasted list. Ask your lawyer about its wording.");

    expect(drawerBodyProps({ foundFirms: true } as never).foundFirms).toBe(true);
    expect(drawerBodyProps(null as never).foundFirms).toBe(false);
  });

  it("says how Find investors' own page works only while that is on, with or without a tool, quoting it", () => {
    const all: HelpBodyProps = { raiseFollowUps: true, paste: true, findInvestors: false, foundFirms: false, raiseBrief: true };
    const page = (p: HelpBodyProps, slug = SLUG) => docToMarkdown(HELP_BODIES[slug]!({ ...all, ...p }), "https://app.example.com");
    const ids = (p: HelpBodyProps) => elements(HELP_BODIES[SLUG]!({ ...all, ...p })).filter((e) => e.type === H2).map((e) => String(e.props.id));
    const on = page({});
    expect(ids({})).toEqual(["set-up", "board", "find-investors", "a-person-at-each-firm", "passed", "follow-ups", "vizzy", "check", "messages"]);
    for (const w of [FIND_WORDS.button, BRIEF_WORDS.raising, BRIEF_WORDS.lists, BRIEF_WORDS.addPerson, BRIEF_WORDS.nobodyOnly, FIND_WORDS.draftIntro, FIND_WORDS.lookOnLinkedIn, FIND_WORDS.addToBoard]) expect(on).toContain(`**${w}**`);
    for (const w of [BRIEF_FROM.round, BRIEF_WORDS.nobodyThere, inPeople(["Jo Example"], 0), atStage("Jo Example", "Shortlist"), silentLine(24, false), silentLine(24, true), "None of your 24 firms fit all of this. Without Home, 6 do.", FIND_MESSAGES.bad_reach, BRIEF_MESSAGES.firms_not_loaded]) expect(on).toContain(`"${w}"`);
    // No tool is switched on, so nothing speaks of one's search, nor of the list it has while this is off.
    for (const w of [FIND_WORDS.connect, FIND_WORDS.search, FIND_WORDS.profile, FIND_WORDS.addPeople]) expect(on).not.toContain(`**${w}**`);
    expect(on).not.toMatch(/still need a person|firms added from a search|after you added it|Fund Finder/);
    // Its form doesn't say where they start, as the list on the board does.
    expect(on).not.toContain(startLine("Research"));
    expect(on).toContain(`${BRIEF_WORDS.needsSite}`);

    // With one, its search is a way to add more, in a section of its own.
    const tool = page({ findInvestors: true, foundFirms: true });
    expect(ids({ findInvestors: true })).toEqual(["set-up", "board", "find-investors", "search-with-a-tool", "a-person-at-each-firm", "passed", "follow-ups", "vizzy", "check", "messages"]);
    expect(tool).toContain(`press the button with the tool's name, such as **${searchWith(["Fund Finder"])}**.`);
    expect(tool).toContain(`They start from ${BRIEF_WORDS.raising}`);
    expect(tool).toContain("Which firms still need a person?");
    expect(tool).toContain(`An admin adds each person in ${FIND_WORDS.button}.`);
    // The last screen after its firms are added has a sentence of its own here, as this page links to no profile.
    expect(tool).toContain(`"${NEXT_LINE_HERE}"`);
    expect(tool).not.toContain(NEXT_LINE);

    for (const p of [{ raiseBrief: false }, { paste: false }]) expect(page(p)).not.toContain(BRIEF_WORDS.raising);
    // The other two pages say so, and Paste a list links here.
    expect(elements(HELP_BODIES["paste-a-list"]!(all)).map((e) => e.props.href)).toContain(`/help/${SLUG}#find-investors`);
    expect(page({}, "paste-a-list")).toContain("kept as investors");
    expect(page({ raiseBrief: false }, "paste-a-list")).not.toContain("kept as investors");
    expect(page({}, "investor-intros")).toContain("and for anyone you added at a firm in Find investors.");
    // Vizzy reads the same firms, and a shortlist starts from what was saved there.
    expect(on).toContain("Which of our investors fit what we're raising?");
    expect(on).toContain("no score, and nobody best");
    const [shortlist, before] = [page({}, "investor-shortlist"), page({ raiseBrief: false }, "investor-shortlist")];
    expect(shortlist).toMatch(new RegExp(`\\*\\*${BRIEF_WORDS.raising}\\*\\* saved in \\[${FIND_WORDS.button}\\]\\([^)]*/help/${SLUG}[^)]*\\), or an investor deck in the`));
    expect(shortlist).toContain("With no round saved or on your decks, it asks which round you are raising.");
    expect(before).toContain("With no round on your decks, it asks which round you are raising.");
    expect(before).not.toContain(BRIEF_WORDS.raising);
    for (const line of [on, tool, shortlist, before, page({}, "paste-a-list"), page({}, "investor-intros")].flatMap((t) => t.split("\n"))) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);

    expect(drawerBodyProps({ raiseBrief: true } as never).raiseBrief).toBe(true);
    expect(drawerBodyProps(null as never).raiseBrief).toBe(false);
  });

  it("says what happens to an intro when its deck's numbers change, on both pages, only while that is on", () => {
    const page = (slug: "investor-intros" | "investors-and-funding", staleIntros: boolean) => docToMarkdown(HELP_BODIES[slug]!({ staleIntros }), "https://app.example.com");
    const intros = page("investor-intros", true);
    expect(intros).toMatch(/^## When your deck's numbers change$/m);
    expect(intros).toContain(INTRO_WORDS.oldNumber("People on the waitlist", "1,100", "1,240"));
    for (const w of [INTRO_WORDS.oldNumbersBoard(2), INTRO_WORDS.numbersUnchecked, INTRO_WORDS.boardUnchecked]) expect(intros).toContain(w);
    const board = page("investors-and-funding", true);
    expect(board).toContain(`"${INTRO_WORDS.oldNumbersBoard(2)}"`);
    expect(board).toContain("/help/investor-intros");
    for (const line of [...intros.split("\n"), ...board.split("\n")]) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
    for (const slug of ["investor-intros", "investors-and-funding"] as const) expect(page(slug, false)).not.toMatch(/old one|numbers change|has changed since|numbers weren't checked/);
    expect(drawerBodyProps({ staleIntros: true } as never).staleIntros).toBe(true);
    expect(drawerBodyProps(null as never).staleIntros).toBe(false);
  });

  it("says how a follow-up is drafted, and that a quiet one opens there, only while that is on", () => {
    const page = (slug: "investor-intros" | "investors-and-funding", followUpDrafts: boolean) => docToMarkdown(HELP_BODIES[slug]!({ followUpDrafts, raiseFollowUps: true }), "https://app.example.com");
    const intros = page("investor-intros", true);
    expect(intros).toMatch(/^## Draft a follow-up$/m);
    for (const w of [INTRO_WORDS.draftFollowUp, INTRO_WORDS.news, INTRO_WORDS.findEmail, INTRO_WORDS.newIntro, SAID_MESSAGES.follow_up_route!, SAID_MESSAGES.nothing_sent!, SAID_MESSAGES.follow_up_closed!, INTRO_WORDS.toIntroducer]) expect(intros).toContain(w);
    const board = page("investors-and-funding", true);
    expect(board).toMatch(/\[drafts the follow-up\]\([^)]*\/help\/investor-intros[^)]*\)/);
    for (const line of [...intros.split("\n"), ...board.split("\n")]) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
    expect(page("investor-intros", false)).not.toMatch(/Draft a follow-up|Anything new to tell them|Find your email/);
    expect(page("investors-and-funding", false)).not.toContain("drafts the follow-up");
    // Every section this page can show links to a screen that exists, whatever is on.
    const all = docToMarkdown(HELP_BODIES["investor-intros"]!({ followUpDrafts: true, staleIntros: true, introLearning: true, introKeep: true, messageHistory: true } as never), "");
    const links = [...all.matchAll(/\]\((\/admin[^)\s]*)\)/g)].map((m) => m[1]!);
    expect(links).toContain("/admin/approvals");
    for (const href of links) expect(adminRouteExists(href), href).toBe(true);
    expect(drawerBodyProps({ followUpDrafts: true } as never).followUpDrafts).toBe(true);
    expect(drawerBodyProps(null as never).followUpDrafts).toBe(false);
  });

  it("puts Follow-ups from your board on Review and approvals only while they are on", () => {
    const review = (raiseFollowUps: boolean) => docToMarkdown(HELP_BODIES["review-and-approvals"]!({ raiseFollowUps }), "https://app.example.com");
    expect(review(true)).toContain(`**${FOLLOW_UP_WORDS.title}**`);
    expect(review(true)).toContain(`[Follow-ups in Review](https://app.example.com/help/${SLUG}.md)`);
    expect(review(false)).not.toContain(FOLLOW_UP_WORDS.title);
  });

  it("follow what the How to drawer is told", () => {
    expect(drawerBodyProps({ raiseFollowUps: true } as never).raiseFollowUps).toBe(true);
    expect(drawerBodyProps(null as never).raiseFollowUps).toBe(false);
  });
});

describe("Review and approvals with Work and the board's follow-ups", () => {
  /** Every other line the page can show, so each combination is read beside them. */
  const REST: HelpBodyProps = { vizzyFields: true, vizzyAddPerson: true, connectorsCollect: true, connectorSignals: true, sharing: true, onboarding: true, agentRecord: true };
  const page = (p: { work: boolean; workVizzy: boolean; raiseFollowUps: boolean; loopsRetro: boolean }) => docToMarkdown(HELP_BODIES["review-and-approvals"]!({ ...REST, ...p }), "https://app.example.com");
  const COMBOS = [false, true].flatMap((work) =>
    [false, true].flatMap((workVizzy) => [false, true].flatMap((raiseFollowUps) => [false, true].map((loopsRetro) => ({ work, workVizzy, raiseFollowUps, loopsRetro })))),
  );

  it("lists Work's sections, the weekly retro's and the follow-ups once each, only while their switches are on, in Review's own order", () => {
    for (const p of COMBOS) {
      const text = page(p);
      const what = text.slice(text.indexOf("## What lands in Review"), text.indexOf("## Check Vizzy"));
      const shows = { work_check: p.work, work_ready: p.work, work_suggestion: p.work && p.workVizzy, work_retro: p.work && p.loopsRetro, raise_followup: p.raiseFollowUps } as const;
      for (const [kind, on] of Object.entries(shows)) {
        const title = `**${REVIEW_SECTIONS[kind as keyof typeof shows].title}**`;
        expect(what.split(title).length - 1, `${kind} ${JSON.stringify(p)}`).toBe(on ? 1 : 0);
      }
      // Up to About your business, the sections the page names come in the order Review draws them
      // (Your next article and What your numbers suggest are the page's last lines, so they are left out here).
      const near = REVIEW_ORDER.slice(0, REVIEW_ORDER.indexOf("business_fact") + 1).filter((k) => k !== "next_article" && k !== "data_signal");
      const at = near.map((k) => what.indexOf(`**${REVIEW_SECTIONS[k].title}**`)).filter((i) => i >= 0);
      expect(at.length, JSON.stringify(p)).toBeGreaterThanOrEqual(Object.values(shows).filter(Boolean).length);
      expect(at, JSON.stringify(p)).toEqual([...at].sort((a, b) => a - b));
      // Who sees them: Work's checks and the follow-ups are for everyone on the team.
      if (p.work) expect(what).toContain("Everyone on the team sees these");
      if (p.raiseFollowUps) expect(what).toContain("Everyone on the team sees them; admins press");
      // The weekly retro's cards are for the people who run the copy only, and link its page.
      if (p.work && p.loopsRetro) expect(what).toContain("Only the people who run this copy of YouGrow see them, and nothing goes on Work until one of them adds it ([The weekly retro]");
      if (p.work && p.workVizzy && p.loopsRetro) expect(what.indexOf("**Tasks Vizzy suggests**")).toBeLessThan(what.indexOf(`**${REVIEW_SECTIONS.work_retro.title}**`));
      for (const line of text.split("\n")) {
        expect(dashesIn(line), line).toEqual([]);
        expect(aiTellsIn(line), line).toEqual([]);
      }
    }
  });

  it("follows what the How to drawer is told for all four", () => {
    const told = drawerBodyProps({ work: true, workVizzy: true, raiseFollowUps: true, loopsRetro: true } as never);
    expect([told.work, told.workVizzy, told.raiseFollowUps, told.loopsRetro]).toEqual([true, true, true, true]);
    const none = drawerBodyProps(null as never);
    expect([none.work, none.workVizzy, none.raiseFollowUps, none.loopsRetro]).toEqual([false, false, false, false]);
  });
});

describe("Review and approvals with From your coding agents (WORK_KEYS_ENABLED)", () => {
  const page = (p: { work: boolean; workKeys: boolean }) => docToMarkdown(HELP_BODIES["review-and-approvals"]!({ workVizzy: true, ...p }), "https://app.example.com");
  const els = (p: { work: boolean; workKeys: boolean }) => elements(HELP_BODIES["review-and-approvals"]!({ workVizzy: true, ...p }));
  const title = `**${REVIEW_SECTIONS.work_agent.title}**`;

  it("lists the section once, between Checks due today and Ready to start as Review draws it, with how to answer each card", () => {
    const text = page({ work: true, workKeys: true });
    const what = text.slice(text.indexOf("## What lands in Review"), text.indexOf("## Check Vizzy"));
    expect(what.split(title).length - 1).toBe(1);
    const at = (k: "work_check" | "work_agent" | "work_ready") => what.indexOf(`**${REVIEW_SECTIONS[k].title}**`);
    expect(REVIEW_ORDER.indexOf("work_agent")).toBe(REVIEW_ORDER.indexOf("work_check") + 1);
    expect(at("work_check")).toBeLessThan(at("work_agent"));
    expect(at("work_agent")).toBeLessThan(at("work_ready"));
    expect(what).toContain("Each plan, decision and task shows only to the key's person and your organisation's owners, and a key about to expire or a hook to update only to its person");
    expect(what).toContain("the hook on your computer when it needs updating");
    // The hook card, quoted as Review draws it, with where to read more.
    expect(text).toContain(hookAlertTitle("old_scan", "Laptop", "2 Dec"));
    expect(text).toContain(hookAlertTitle("caught", "Laptop", "2 Dec"));
    expect(text).toContain("[Full transcripts](https://app.example.com/help/work-keys.md");
    expect(text).toContain("## Answer your coding agents");
    for (const words of ["**Approve**", "**Change it**", "**Not now**", "**Read the plan**", "**Open Work keys**", "**Add to Work**", "**Edit then add**", "12 lines and 1,200 characters"]) expect(text, words).toContain(words);
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("links only to sections and app pages that exist", () => {
    const hrefs = els({ work: true, workKeys: true })
      .map((e) => e.props.href)
      .filter((h): h is string => typeof h === "string");
    expect(hrefs).toEqual(expect.arrayContaining(["/help/review-and-approvals#coding-agents", "/admin/work/keys", "/help/work-keys#transcripts"]));
    for (const href of hrefs) {
      if (href.startsWith("/help")) expectHelpPath(href, "/help/review-and-approvals");
      else if (href.startsWith("/admin")) expect(adminRouteExists(href), href).toBe(true);
    }
  });

  it("says nothing of coding agents while Work keys or Work are off", () => {
    for (const p of [
      { work: true, workKeys: false },
      { work: false, workKeys: true },
    ]) {
      const text = page(p);
      expect(text, JSON.stringify(p)).not.toContain(REVIEW_SECTIONS.work_agent.title);
      expect(text, JSON.stringify(p)).not.toContain("## Answer your coding agents");
    }
  });

  it("follows what the How to drawer is told", () => {
    expect(drawerBodyProps({ workKeys: true } as never).workKeys).toBe(true);
    expect(drawerBodyProps(null as never).workKeys).toBe(false);
  });
});

describe("Use Work from Claude Code, Cursor or a script (WORK_KEYS_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const SLUG = "work-keys";
  const md = () => docToMarkdown(HELP_BODIES[SLUG]!(), "https://app.example.com");
  const section = (text: string, id: string, next: string) => text.slice(text.indexOf(id), text.indexOf(next));

  it("is listed right after Work, only while Work keys are on, with the sections the plan names", () => {
    const i = HELP_PAGES.findIndex((p) => p.slug === SLUG);
    expect(HELP_PAGES[i - 1]?.slug).toBe("work");
    expect(HELP_PAGES[i]).toMatchObject({ label: "Work keys", group: "start", path: "/help/work-keys", onlyWhen: "work_keys" });
    const ids = elements(HELP_BODIES[SLUG]!())
      .filter((e) => e.type === H2)
      .map((e) => String(e.props.id));
    // Apps that sign in shows while MCP_SIGN_IN_ENABLED is on (website builder 9), as it is here.
    expect(ids).toEqual(["make-a-key", "connect", "keep-it-safe", "what-it-can-do", "plans", "agent-can-build", "review", "sessions", "transcripts", "revoke", "connected-apps", "limits", "check", "messages"]);
    expect(isHelpPageShown(HELP_PAGES[i]!)).toBe(true);
    vi.stubEnv("WORK_KEYS_ENABLED", "");
    expect(isHelpPageShown(HELP_PAGES[i]!)).toBe(false);
    expect(shownHelpPages().map((p) => p.slug)).not.toContain(SLUG);
    // Work keys need Work.
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("WORK_ENABLED", "");
    expect(isHelpPageShown(HELP_PAGES[i]!)).toBe(false);
  });

  it("quotes the messages the plan names, and screen 7c's refusals, in the app's own words", () => {
    const text = md();
    for (const m of ["To make a key, sign in again.", "Free plans connect read only. Writing back to Work comes with Pro.", "When someone leaves, revoke their keys here."]) {
      expect(text, m).toContain(m);
    }
    expect(WORK_KEY_MESSAGES.sign_in_again.startsWith("To make a key, sign in again.")).toBe(true);
    expect(text).toContain(`"${WORK_KEY_LINES.readOnlyPlan}"`);
    expect(text).toContain(`"${WORK_KEY_LINES.leavers}"`);
    // Screen 7c: a suggestion for another region, and a full Review.
    expect(text).toContain(`"${agentSuggestionOtherRegion("Lumen Docs", "Lumen Notes")}"`);
    expect(text).toContain(`"${KEY_CALL_MESSAGES.suggestions_waiting}"`);
    // Review shows every one the limit counts, and one past its expiry leaves both (Work task 41).
    expect(text).toContain("Review shows every one of them.");
    expect(text).toContain(agentWaitingExpiryLine(SUGGESTION_DAYS, DRAFT_DAYS));
    // An expiring key's row says how many days it has left, as keyExpiryWords gives it, not a date.
    const expiring = keyExpiryWords({ state: "expiring", expiresAt: "2026-12-02T09:00:00.000Z", expiresDay: "2026-12-02", revokedAt: null, revokedBy: null, revokedWhyLabel: null, stopped: null }, new Date("2026-11-26T09:00:00.000Z"));
    expect(expiring).toEqual({ text: "expires in 6 days", tone: "amber" });
    expect(text).toContain(`says how many days it has left in amber, such as "${expiring.text}"`);
    // What a person or their agent can see from a key, each with what to do.
    const messages = section(text, "## If you see this", "Next: ");
    for (const m of [
      WORK_KEY_MESSAGES.sign_in_again,
      WORK_KEY_MESSAGES.keys_full_person,
      WORK_KEY_MESSAGES.keys_full_organisation,
      WORK_KEY_MESSAGES.key_invalid,
      WORK_KEY_MESSAGES.key_expired,
      WORK_KEY_MESSAGES.key_revoked,
      WORK_KEY_MESSAGES.not_on_team,
      WORK_KEY_MESSAGES.account_disabled,
      WORK_KEY_MESSAGES.brand_unavailable,
      KEY_CALL_MESSAGES.work_off,
      KEY_CALL_MESSAGES.read_only,
      KEY_CALL_MESSAGES.plan_read_only,
      KEY_CALL_MESSAGES.suggestions_waiting,
      KEY_CALL_MESSAGES.drafts_waiting,
      WORK_MESSAGES.agent_entries_full,
      WORK_MESSAGES.plan_build_first,
      WORK_MESSAGES.agent_build_no_repo,
      WORK_MESSAGES.plan_text_admins,
    ]) {
      expect(messages, m).toContain(`"${m}"`);
    }
  });

  it("says what a coding session records, how it finds its task, Today, Remove, and the lines an agent reads", () => {
    const part = section(md(), "## Coding sessions", "## Revoke a key");
    for (const words of [
      SESSION_COPY.record,
      "`feat/work-42-order-cutoff`",
      "`fix/issue-12`",
      "`link_session`",
      `"${SESSION_AGENT_LINES.notLinked(42)}"`,
      SESSION_COPY.notLinked,
      SESSION_COPY.copyResume,
      SESSION_COPY.closingNote,
      `"${SESSION_COPY.removeAbout}"`,
      `"${STOPPED_LINES.key_revoked}"`,
      "Never put keys, passwords or anyone's personal details in a session note.",
      "Hearth Bakery",
      // The hook: its install line (the third Claude Code line), the settings it changes, uninstall and the cloud.
      "`npx -y @yougrowai/node@0.8.0 work-hook install https://your-yougrow-address`",
      "`~/.claude/settings.json`",
      "`npx -y @yougrowai/node@0.8.0 work-hook uninstall`",
      "`npx -y @yougrowai/node@0.8.0 work-hook entries --cloud`",
      "`YOUGROW_WORK_URL`",
      // Sessions named after their chat (WORK_SESSION_TITLES_ENABLED): what is kept, where it shows, and on every key.
      "its name, who ran it",
      "the chat's name when it changed",
      "A session shows under its chat's name",
      "`/rename`",
      "on every key, also one that keeps no transcript",
      "Everyone who sees the session sees its name.",
      "`WORK_SESSION_TITLES_ENABLED`",
      // What the chat is doing now (WORK_SESSION_STATUS_ENABLED), in the app's own words.
      "it tells Work what the chat is doing now",
      "never your prompt or the notification's text",
      `"${SESSION_STATUS_WORDS.working()}"`,
      `"${SESSION_STATUS_WORDS.waiting("you")}"`,
      `"${SESSION_STATUS_WORDS.permission("you")}"`,
      `"${SESSION_STATUS_WORDS.question("you")}"`,
      `"${SESSION_STATUS_WORDS.failed()}"`,
      `"${SESSION_STATUS_WORDS.waiting("Tom")}"`,
      "After 30 minutes",
      "`WORK_SESSION_STATUS_ENABLED`",
    ]) {
      expect(part, words).toContain(words);
    }
    expect(connectLines("claude_code", workKeyUrls("")).hookLine).toBe("npx -y @yougrowai/node@0.8.0 work-hook install https://your-yougrow-address");
    // The plan's quoted lines, in the app's own words.
    expect(STOPPED_LINES.key_revoked).toBe("Work isn't recording this chat: the Work key on this computer was revoked. Make a new one on Work keys.");
    expect(SESSION_AGENT_LINES.notLinked(76)).toBe("This session isn't linked to a task yet. If it works on #76, call link_session.");
    const messages = section(md(), "## If you see this", "Next: ");
    for (const m of [STOPPED_LINES.key_revoked, STOPPED_LINES.read_only, STOPPED_LINES.sessions_off, KEY_CALL_MESSAGES.sessions_at_once, WORK_MESSAGES.session_tasks_full, WORK_MESSAGES.session_note_text_admins]) expect(messages, m).toContain(`"${m}"`);
    const limits = section(md(), "## Limits", "## Check it worked");
    expect(limits).toContain(`${WORK_KEY_LIMITS.day.sessions} new a day a key, ${WORK_SESSION_LIMITS.newPerOrganisationDay} an organisation; ${WORK_SESSION_LIMITS.activeAtOnce} active at once a key`);
  });

  it("says what a full transcript keeps and leaves out, the two scans, who opens one, 180 days and the out of date hook, in the app's words", () => {
    const part = section(md(), "## Full transcripts", "## Revoke a key");
    for (const words of [
      TRANSCRIPT_COPY.orgTitle,
      TRANSCRIPT_COPY.keyTick,
      "`WORK_TRANSCRIPTS_ENABLED`",
      "addon:work-transcripts",
      "`[removed: API key]`",
      "`[removed: contents of .env.local]`",
      "180 days",
      "`read_transcript`",
    ]) {
      expect(part, words).toContain(words);
    }
    // The plan's quoted lines, in the app's own words.
    for (const m of [
      "Transcripts aren't kept in Europe on this copy.",
      "Only Tom, Hearth Bakery's admins and its owners can open this transcript.",
      "Your hook on Laptop is out of date, so its transcripts stopped on 2 Dec.",
    ]) {
      expect(part, m).toContain(`"${m}"`);
    }
    expect(transcriptOpenersLine({ person: "Tom", mine: false, brandName: "Hearth Bakery", organisationName: "Hearth Bakery" })).toBe("Only Tom, Hearth Bakery's admins and its owners can open this transcript.");
    const messages = section(md(), "## If you see this", "Next: ");
    for (const m of [transcriptOffLine("copy", { region: "Europe", organisation: null }), transcriptOffLine("key", { region: "Europe", organisation: null }), TRANSCRIPT_MESSAGES.uploads_busy, KEY_CALL_MESSAGES.transcript_reads_limited, WORK_MESSAGES.transcript_forbidden, WORK_MESSAGES.transcripts_owners]) {
      expect(messages, m).toContain(`"${m}"`);
    }
    expect(section(md(), "## Limits", "## Check it worked")).toContain("200 MB a session, 1 GB a day a key, 20 GB a month an organisation");
  });

  it("says how to keep a key safe: user scope, the global Cursor file, never a project's file or a chat, the scanning pattern, and nothing secret in a plan", () => {
    const safe = section(md(), "## Keep it safe", "## What a key can do");
    for (const words of ["`--scope user`", "`--scope project`", "`~/.cursor/mcp.json`", "`.cursor/mcp.json`", "never ask your agent to print one", WORK_KEY_LINES.keepItOut, WORK_KEY_LINES.shownOnce]) {
      expect(safe, words).toContain(words);
    }
    expect(safe).toContain(`\`\`\`\n${WORK_KEY_SCAN_PATTERN}\n\`\`\``);
    expect(safe).toContain("Never put keys, passwords or anyone's personal details in a plan. If one gets in, an admin can remove that version's text.");
  });

  it("shows the lines Work keys shows for every app, with a stand in for the address", () => {
    const text = section(md(), "## Connect your app", "## Keep it safe");
    // Antigravity's lines are on Build your page in Antigravity, and an app builder's settings on that
    // builder's own page: Work keys links to each (slice 4, Work tasks 34 and 85). VS Code's show only
    // while SITES_MORE_EDITORS_ENABLED is on (website builder 8).
    for (const app of WORK_KEY_APPS.filter((a) => a !== "antigravity" && !isBuilderKeyApp(a) && a !== "vscode")) {
      const l = connectLines(app, workKeyUrls(""));
      expect(text, app).toContain(`### ${l.label}`);
      expect(text, app).toContain(l.lines.join("\n"));
      expect(text, app).toContain(l.note);
    }
    expect(text).toContain("https://your-yougrow-address/api/mcp/work");
  });

  it("says when an agent builds, in the task page's words", () => {
    const build = section(md(), "## Agent can build", "## In Review");
    expect(build).toContain(`"${WORK_COPY.agentCanBuildHint}"`);
    expect(build).toContain("saved after the plan's approval");
    expect(build).toContain("asks you before it pushes");
    expect(build).toContain("lowers no other gate");
  });

  it("gives the limits the gate and the tools hold a key to", () => {
    const limits = section(md(), "## Limits", "## Check it worked");
    const n = (x: number) => x.toLocaleString("en-GB");
    for (const words of [
      `${KEY_CALL_LIMIT.burstLimit} a minute and ${n(KEY_CALL_LIMIT.hourlyLimit)} an hour a key, ${n(KEY_CALL_ORG_LIMIT.hourlyLimit)} an hour an organisation`,
      `${KEY_LIST_LIMIT.hourlyLimit} an hour a key, ${KEY_LIST_ORG_LIMIT.hourlyLimit} an hour an organisation`,
      `${KEY_WRITE_LIMIT.burstLimit} a minute and ${KEY_WRITE_LIMIT.hourlyLimit} an hour a key`,
      `${WORK_KEY_LIMITS.day.logs} log entries, ${WORK_KEY_LIMITS.day.suggestions} suggestions, ${WORK_KEY_LIMITS.day.drafts} drafted decisions and ${WORK_KEY_LIMITS.day.plans} plan versions`,
      `${WORK_LIMITS.agentEntriesPerDay} log entries from coding agents; people keep their own ${WORK_LIMITS.entriesPerDay}`,
      `${AGENT_WAITING_MAX} suggestions and ${AGENT_WAITING_MAX} drafted decisions`,
      `${KEY_LIST_MAX} tasks a list; a long plan in parts of ${n(PLAN_PART_CHARS)} characters`,
      `${WORK_KEY_LIMITS.livePerPerson} a person in an organisation, ${WORK_KEY_LIMITS.livePerOrganisation} an organisation`,
      `${WORK_LIMITS.planVersions} versions for each step of a task, ${n(WORK_LIMITS.planText)} characters a version`,
    ]) {
      expect(limits, words).toContain(words);
    }
  });

  it("links to Work, Connected accounts, Review's coding agents section, Work keys and the developer page", () => {
    const hrefs = elements(HELP_BODIES[SLUG]!())
      .map((e) => e.props.href)
      .filter((h): h is string => typeof h === "string");
    expect(hrefs).toEqual(expect.arrayContaining(["/help/work", "/help/connected-accounts#github", "/help/review-and-approvals#coding-agents", "/admin/work/keys", "/developers/work", "/help/work-keys#connect"]));
  });

  it("uses made up businesses only, and keeps to house style", () => {
    const text = md();
    expect(text).toContain("Hearth Bakery");
    expect(text).toContain("Lumen Notes");
    expect(text).not.toMatch(/vizzybl/i);
    for (const line of text.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });
});

describe("Work with coding agents on Work's help (WORK_KEYS_ENABLED)", () => {
  const md = (workKeys: boolean) => docToMarkdown(HELP_BODIES.work!({ workKeys }), "https://app.example.com");
  const section = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)));

  it("has #agents only while Work keys are on, after Work in Review", () => {
    const ids = (workKeys: boolean) =>
      elements(HELP_BODIES.work!({ workKeys }))
        .filter((e) => e.type === H2)
        .map((e) => String(e.props.id));
    expect(ids(true)).toContain("agents");
    expect(ids(true).indexOf("agents")).toBe(ids(true).indexOf("vizzy") + 1);
    expect(ids(false)).not.toContain("agents");
    expect(md(false)).not.toContain(WORK_COPY.copyForAgent);
  });

  it("quotes what the list, the task page and the Log say about coding agents, in the app's own words", () => {
    const part = section(md(true), "## Work with coding agents", "## Check it worked");
    for (const words of [
      `**${WORK_COPY.connectApp}**`,
      `${WORK_COPY.keysFoot} ${WORK_COPY.keysFootLink}`,
      `**${WORK_COPY.forCodingAgents}**`,
      `"${WORK_COPY.agentCanBuildHint}"`,
      `**${WORK_COPY.nextForAgent}**`,
      `**${WORK_COPY.copyForAgent}**`,
      `"${copyForAgentLine(76)}"`,
      '"Plan · v1 · Kept in Work · 38 lines · Claude Code, with your key"',
      `"${WORK_COPY.planWaitingForYou}"`,
      `"${WORK_COPY.planWaitingForPerson}"`,
      `"${WORK_COPY.planOutside}"`,
      `**${WORK_COPY.planWaiting}**`,
      `**${SESSION_COPY.title}**`,
      "Claude Code, with Nina's key",
      "From your coding agents",
    ]) {
      expect(part, words).toContain(words);
    }
    expect(copyForAgentLine(76)).toBe("Work on Work task 76: call get_task and follow next.");
    const log = section(md(true), "## The Log", "## Import your backlog");
    for (const words of [`**${SESSION_COPY.notLinked}**`, `**${SESSION_COPY.linkIt}**`, "Carry over leaves it out"]) expect(log, words).toContain(words);
    expect(section(md(false), "## The Log", "## Import your backlog")).not.toContain(SESSION_COPY.notLinked);
  });

  it("says a coding agent's suggestions and drafts aren't in Drafts from Vizzy, only while the agent record is on", () => {
    const page = (agentRecord: boolean) => section(docToMarkdown(HELP_BODIES.work!({ workKeys: true, agentRecord }), "https://app.example.com"), "## Work with coding agents", "## Check it worked");
    const line = `They aren't in **${WORK_COPY.draftsTitle}** on the Log, which lists only what Vizzy drafted.`;
    expect(page(true)).toContain(line);
    expect(page(false)).not.toContain(WORK_COPY.draftsTitle);
    expect(dashesIn(line)).toEqual([]);
    expect(aiTellsIn(line)).toEqual([]);
  });

  it("links to Work keys help, its Sessions and Full transcripts, Review's coding agents section and Work keys", () => {
    const hrefs = elements(HELP_BODIES.work!({ workKeys: true }))
      .map((e) => e.props.href)
      .filter((h): h is string => typeof h === "string");
    expect(hrefs).toEqual(expect.arrayContaining(["/help/work-keys", "/help/work-keys#sessions", "/help/work-keys#transcripts", "/help/review-and-approvals#coding-agents", "/admin/work/keys"]));
  });

  it("lists the messages a coding agent's plans and the tick can bring, each with what to do", () => {
    const messages = section(md(true), "## If you see this", "Next: ");
    for (const m of [
      WORK_MESSAGES.agent_not_allowed,
      WORK_MESSAGES.agent_entries_full,
      WORK_MESSAGES.agent_build_no_repo,
      WORK_MESSAGES.plan_kept_only,
      WORK_MESSAGES.plan_closed,
      WORK_MESSAGES.plans_full,
      WORK_MESSAGES.plan_too_long,
      WORK_MESSAGES.plan_empty,
      WORK_MESSAGES.plan_build_first,
      WORK_MESSAGES.plan_missing,
      WORK_MESSAGES.plan_decided,
      WORK_MESSAGES.plan_text_admins,
      WORK_MESSAGES.plan_text_removed,
    ]) {
      expect(messages, m).toContain(`"${m}"`);
    }
    expect(section(md(false), "## If you see this", "Next: ")).not.toContain(WORK_MESSAGES.plan_kept_only);
  });

  it("keeps to house style, and Work keys help names the list's lines and the line to copy", () => {
    for (const line of md(true).split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
    const keys = docToMarkdown(HELP_BODIES["work-keys"]!(), "https://app.example.com");
    const make = section(keys, "## Make a key", "## Connect your app");
    expect(make).toContain(`**${WORK_COPY.connectApp}**`);
    expect(make).toContain(`"${WORK_COPY.keysFoot} ${WORK_COPY.keysFootLink}"`);
    const build = section(keys, "## Agent can build", "## In Review");
    expect(build).toContain(`"${copyForAgentLine(76)}"`);
    expect(build).toContain(`**${WORK_COPY.planWaiting}**`);
  });
});

describe("Delivery on Work's help (WORK_DELIVERY_ENABLED, ADR-0038)", () => {
  const md = (workDelivery: boolean, workKeys = true) => docToMarkdown(HELP_BODIES.work!({ workDelivery, workKeys }), "https://app.example.com");
  const section = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from)));
  const ids = (workDelivery: boolean, workKeys = true) =>
    elements(HELP_BODIES.work!({ workDelivery, workKeys, workShipPath: false, workRules: false }))
      .filter((e) => e.type === H2)
      .map((e) => String(e.props.id));
  const hrefs = (workDelivery: boolean) =>
    elements(HELP_BODIES.work!({ workDelivery }))
      .map((e) => e.props.href)
      .filter((h): h is string => typeof h === "string");

  it("has #delivery only while it is on, after Work in Review and coding agents, before Check it worked", () => {
    expect(ids(true)).toContain("delivery");
    expect(ids(true).indexOf("delivery")).toBe(ids(true).indexOf("agents") + 1);
    expect(ids(true, false).indexOf("delivery")).toBe(ids(true, false).indexOf("vizzy") + 1);
    expect(ids(true).indexOf("check")).toBe(ids(true).indexOf("delivery") + 1);
    expect(ids(false)).not.toContain("delivery");
    expect(hrefs(false)).not.toContain("/help/work#delivery");
    expect(md(false)).not.toContain(DELIVERY_WORDS.checkNow);
  });

  it("links to it from Connected to and from How we'll know it worked, and to Connected accounts' GitHub section", () => {
    // Links in the Markdown copy drop their anchors, so the elements are read.
    const before = (id: string) => {
      const els = elements(HELP_BODIES.work!({ workDelivery: true }));
      const from = els.findIndex((e) => e.type === H2 && e.props.id === id);
      const to = els.findIndex((e, i) => i > from && e.type === H2);
      return els.slice(from, to).map((e) => e.props.href);
    };
    expect(before("links")).toContain("/help/work#delivery");
    expect(before("measure")).toContain("/help/work#delivery");
    expect(hrefs(true)).toEqual(expect.arrayContaining(["/help/work#delivery", "/help/connected-accounts#github", "/admin/account/connections"]));
  });

  it("names the seven steps in order, with what each reads, and where a measure looks from", () => {
    const part = section(md(true), "## Delivery", "## Check it worked");
    const rungs = ["planned", "building", "in_review", "merged", "in_this_copy", "on_for_users", "measured"] as const;
    const at = rungs.map((k) => part.indexOf(`**${DELIVERY_RUNG_WORDS[k]}**:`));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    for (const words of [
      "PR 118 · In review",
      '"3 of 5 checks passed, 2 running."',
      "This copy is the YouGrow you're signed in to",
      "each with its own database",
      "`LOOPS_SOURCE_REPO`",
      "ends at Merged",
      '"This copy runs acme/yougrow at commit 1a2b3c4 on main. It read that from git when it was built."',
      `"${DELIVERY_WORDS.otherRepo}", this copy counts another repo as its own`,
      "merge or fast forward. Never squash or cherry pick",
      "GitHub compares commits without it only in a public repo",
      `**${DELIVERY_WORDS.onForSome}**`,
      `**${DELIVERY_WORDS.notASwitch}**`,
      `"${DELIVERY_WORDS.waitingForGitHub}"`,
      `"${DELIVERY_WORDS.appMissing}"`,
      `"${permissionLine("acme")}"`,
      `"${DELIVERY_WORDS.notInstalled}"`,
      "tried again after a day",
      "once a minute on each task, and 30 times an hour across your organisation",
      "never keeps the description, comments, author or code",
      "A title is cleared 30 days after Work can no longer read the pull request",
      "get each title as GitHub's words, quoted",
      `"${lookWords({ days: 14 }, "on_for_users")}"`,
      `"${changeWords("check", null, { at: "2026-12-09T08:00:00.000Z" }, { tool: "delivery_lane", timeZone: "Europe/London" })}"`,
      "beside Work saw it go on for users",
      "A push adds no row",
      "without adding to the Log or moving a check",
      "`Work task: 76`",
      `"${stampLine(76)}"`,
    ]) {
      expect(part, words).toContain(words);
    }
    const measure = section(md(true), "## How we'll know it worked", "## Checks");
    expect(measure).toContain(`"${lookWords({ days: 14 }, "on_for_users")}"`);
    expect(section(md(false), "## How we'll know it worked", "## Checks")).not.toContain("On for users");
  });

  it("lists every line Delivery, the list and Check now can show, each with what to do, only while it is on", () => {
    const messages = section(md(true), "## If you see this", "Next: ");
    const W = DELIVERY_WORDS;
    for (const m of [
      W.waitingForGitHub,
      W.notReadYet,
      W.closed,
      W.appMissing,
      permissionLine("acme"),
      permissionLine(null),
      W.notInstalled,
      W.classic,
      W.noApp,
      W.gitlab,
      W.notFound,
      W.error,
      stampLine(76),
      W.commitUnknown,
      W.commitNotOnGitHub,
      W.noOwnRepo,
      W.compareOff,
      W.otherRepo,
      W.notYet,
      W.notASwitch,
      slowDownLine("14:20"),
      W.checksWaiting,
      W.left,
      // The Check now refusals.
      WORK_MESSAGES.delivery_too_soon,
      WORK_MESSAGES.delivery_org_busy,
      WORK_MESSAGES.delivery_slow_down,
    ]) {
      expect(messages, m).toContain(`"${m}"`);
    }
    // The compare without code access: GitHub refuses it in a private repo, and the line says so.
    expect(DELIVERY_WORDS.compareOff).toBe("GitHub won't compare commits in this repository without code access, so the line stops at Merged.");
    expect(messages).toContain(`"${DELIVERY_WORDS.compareOff}"`);
    const off = section(md(false), "## If you see this", "Next: ");
    for (const m of [DELIVERY_WORDS.appMissing, DELIVERY_WORDS.compareOff, WORK_MESSAGES.delivery_too_soon]) expect(off, m).not.toContain(m);
  });

  it("keeps to house style", () => {
    for (const line of md(true).split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("says on Connected accounts what the app's three reads are and how an owner accepts them, only while it is on", () => {
    const page = (workDelivery: boolean) => section(docToMarkdown(HELP_BODIES["connected-accounts"]!({ workDelivery }), "https://app.example.com"), "## Connect GitHub or GitLab", "## Disconnect an account");
    const on = page(true);
    for (const words of [
      "three more reads: pull requests, checks and commit statuses",
      "Knowledge and Learn from repo keep working without them",
      `**${DELIVERY_WORDS.reviewOnGitHub}**`,
      `"${permissionLine("acme")}"`,
      `"${DELIVERY_WORDS.accepted}"`,
      `"${DELIVERY_WORDS.appMissing}"`,
    ]) {
      expect(on, words).toContain(words);
    }
    const links = (workDelivery: boolean) => elements(HELP_BODIES["connected-accounts"]!({ workDelivery })).map((e) => e.props.href);
    expect(links(true)).toContain("/help/work#delivery");
    expect(links(false)).not.toContain("/help/work#delivery");
    const off = page(false);
    expect(off).not.toContain("pull requests, checks and commit statuses");
    const messages = section(docToMarkdown(HELP_BODIES["connected-accounts"]!({ workDelivery: true }), "https://app.example.com"), "## If you see this", "Next: ");
    expect(messages).toContain(`"${permissionLine("acme")}"`);
    expect(messages).toContain(`"${permissionLine(null)}"`);
    expect(messages).toContain(`"${DELIVERY_WORDS.appMissing}"`);
    for (const line of docToMarkdown(HELP_BODIES["connected-accounts"]!({ workDelivery: true }), "https://app.example.com").split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("follows what the How to drawer is told", () => {
    expect(drawerBodyProps({ workDelivery: true } as never).workDelivery).toBe(true);
    expect(drawerBodyProps(null as never).workDelivery).toBe(false);
  });
});

describe("Paste a list (RAISE_PASTE_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const page = () => HELP_PAGES.find((p) => p.slug === "paste-a-list")!;
  const md = (slug: string, props: HelpBodyProps = {}) => docToMarkdown(HELP_BODIES[slug]!(props), "https://app.example.com");
  const ids = (props: HelpBodyProps) =>
    elements(HELP_BODIES["paste-a-list"]!(props))
      .filter((e) => e.type === H2)
      .map((e) => String(e.props.id));

  it("is listed after the People pages (Your audience, then Investors and funding), and only while the switch is on", () => {
    const slugs = HELP_PAGES.map((p) => p.slug);
    expect(slugs.indexOf("paste-a-list")).toBe(slugs.indexOf("investors-and-funding") + 1);
    expect(isHelpPageShown(page())).toBe(true);
    expect(shownHelpPages().map((p) => p.slug)).toContain("paste-a-list");
    vi.stubEnv("RAISE_PASTE_ENABLED", "");
    expect(isHelpPageShown(page())).toBe(false);
    expect(shownHelpPages().map((p) => p.slug)).not.toContain("paste-a-list");
    // It needs New person too.
    vi.stubEnv("RAISE_PASTE_ENABLED", "true");
    vi.stubEnv("AUDIENCE_ADD_PERSON_ENABLED", "");
    expect(isHelpPageShown(page())).toBe(false);
  });

  it("quotes the kit's credit, the three guidance lines and why a row is left out", () => {
    const text = md("paste-a-list", { vizzyPaste: false });
    expect(text).toContain(PUBLIC_LIST.credit);
    expect(text).toContain(`[${PUBLIC_LIST.kit.label}](${PUBLIC_LIST.kit.url})`);
    for (const o of PUBLIC_LIST.others) expect(text).toContain(`[${o.label}](${o.url})`);
    for (const g of PUBLIC_LIST.guidance) expect(text).toContain(g);
    expect(text).toContain(PUBLIC_LIST.footnote);
    expect(text).toContain("Needs an email, a phone or a web address");
    expect(text).toContain("Pasted on People, no AI reads your rows: the app's own code does");
    expect(text).toContain("Fernhill Plants, a plant shop raising a loan");
    // The kit's rows have no email or phone, so only the firm columns are kept from them.
    expect(text).toContain("From The AI Fundraising Kit: Company Name and Website are kept. First Name and Last Name are kept only on a row where you added an email or a phone yourself");
    expect(text).toContain("A short link, or a page on a site many firms share");
    // A pipeline kept in Metal comes in through its own export, never its investor profiles (Metal's terms).
    expect(text).toContain("Keep your pipeline in an investor tool such as Metal? Export it as a spreadsheet");
    expect(text).toContain("Metal keeps its own investor profiles out of it, and its terms keep them in Metal.");
  });

  it("lists every message the sheet shows, word for word", () => {
    const text = md("paste-a-list");
    for (const m of [
      ...Object.values(ROW_REASONS),
      PASTE_MESSAGES.source_needed,
      PASTE_MESSAGES.no_header,
      PASTE_MESSAGES.too_many_rows,
      PASTE_MESSAGES.too_many_columns,
      PASTE_MESSAGES.too_long,
      PASTE_MESSAGES.too_large,
      PASTE_MESSAGES.nothing_to_add,
      PASTE_MESSAGES.paste_gone,
      PASTE_MESSAGES.changed,
      COMPANY_REMOVE.has_people,
    ]) {
      expect(text).toContain(m);
    }
  });

  it("shows pasting into Ask Vizzy only while that is on too", () => {
    expect(ids({ vizzyPaste: true })).toContain("vizzy");
    expect(md("paste-a-list", { vizzyPaste: true })).toContain("Vizzy never records that anyone agreed to emails");
    // Pasted into the chat, the model does see the rows: the page says so.
    expect(md("paste-a-list", { vizzyPaste: true })).toContain("Vizzy sees the rows you paste in the chat and passes them, as pasted, to the same code");
    expect(ids({ vizzyPaste: false })).not.toContain("vizzy");
    expect(md("paste-a-list", { vizzyPaste: false })).not.toContain("Ask Vizzy");
    expect(ids({ vizzyPaste: false, lists: false })).toEqual(["paste", "rows", "columns", "source", "add", "public-list", "remove", "check", "messages"]);
    expect(ids({ vizzyPaste: false, lists: true })).toEqual(["paste", "rows", "columns", "source", "add", "list", "public-list", "remove", "check", "messages"]);
  });

  it("names your own fields only while fields are on", () => {
    expect(md("paste-a-list", { fields: true })).toContain("fills that field");
    // The columns a firm row never keeps, named from the list the code uses.
    expect(md("paste-a-list", { fields: true })).toContain(`A firm row never fills a field from a column headed ${PERSON_ONLY_HEADERS.slice(0, -1).join(", ")} or ${PERSON_ONLY_HEADERS.at(-1)}, with Investor before it or not, or their plurals.`);
    // How a field named by two columns is filled, as columns.ts and rows.ts do it.
    expect(md("paste-a-list", { fields: true })).toContain("A column fills the field of its exact name, or else one a plural s away.");
    expect(md("paste-a-list", { fields: true })).toContain("each row keeps the first cell that fits it, trying the column of its exact name first");
    expect(md("paste-a-list", { fields: true })).toContain("On a person, Stages also fills a People field named Stage when you have no People field called Stages");
    expect(md("paste-a-list", { fields: false })).not.toContain("fills that field");
  });

  it("points to it from the investor board's page only while it is on", () => {
    const board = (paste: boolean) => md("investors-and-funding", { raiseFollowUps: true, paste });
    expect(board(true)).toContain("**Paste a list**, beside How the board works ([Paste a list](https://app.example.com/help/paste-a-list.md))");
    expect(board(true)).toContain(`"${boardStageHint("Stage")}"`);
    expect(board(true)).toContain(`On an Investors board with no one on it yet, Paste a list opens ${PUBLIC_LIST.title} too`);
    expect(board(true)).toContain("a column named like your board's Stage field, which the empty board names for you");
    expect(board(true)).toContain("such as Research (Plan on a Funding board). It can go anywhere in the list");
    expect(board(true)).toContain("Someone already in People is left as they are");
    // The page's Next link still names Paste a list, the page after it.
    expect(board(false)).not.toContain("beside How the board works");
    expect(board(false)).not.toContain(boardStageHint("Stage"));
    for (const line of board(true).split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("points to it from People and from Review only while it is on", () => {
    const audience = (paste: boolean) => md("your-audience", { people: true, fields: true, addPerson: true, paste });
    expect(audience(true)).toContain("To add many at once, use [Paste a list](https://app.example.com/help/paste-a-list.md).");
    expect(audience(false)).not.toContain("To add many at once");
    const review = (paste: boolean) => md("review-and-approvals", { paste });
    expect(review(true)).toContain("**Pasted lists**: lists your team pasted on People, waiting for an admin to add them");
    expect(review(false)).not.toContain("Pasted lists");
  });

  it("uses no dashes as punctuation and none of the AI tells, with every section shown", () => {
    for (const props of [{ vizzyPaste: true, fields: true, people: true }, { vizzyPaste: false, fields: false, people: false }]) {
      for (const line of md("paste-a-list", props).split("\n")) {
        expect(dashesIn(line), line).toEqual([]);
        expect(aiTellsIn(line), line).toEqual([]);
      }
    }
  });
});

describe("Languages with translated journey emails", () => {
  const md = (assetTranslations: boolean) =>
    docToMarkdown(HELP_BODIES["languages"]!({ languageReaders: true, assetTranslations }), "https://app.example.com");

  it("covers translations only while the switch is on, in house style", () => {
    const on = md(true);
    const off = md(false);
    for (const heading of ["## Journey emails in other languages", "## Who gets which version", "## After you change an email"]) {
      expect(on).toContain(heading);
      expect(off).not.toContain(heading);
    }
    for (const line of on.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("names the Review section by its own title", () => {
    const review = docToMarkdown(HELP_BODIES["review-and-approvals"]!({ assetTranslations: true }), "https://app.example.com");
    expect(review).toContain(`**${REVIEW_SECTIONS.translation_check.title}**`);
    expect(docToMarkdown(HELP_BODIES["review-and-approvals"]!({ assetTranslations: false }), "https://app.example.com")).not.toContain(
      REVIEW_SECTIONS.translation_check.title,
    );
  });

  it("gets the switch in the How to drawer from the admin shell", () => {
    expect(drawerBodyProps({ assetTranslations: true } as never).assetTranslations).toBe(true);
    expect(drawerBodyProps(null as never).assetTranslations).toBe(false);
  });
});

describe("Languages with articles and sign-up pages in each language", () => {
  const md = (pageLanguages: boolean, ideaWords = false) =>
    docToMarkdown(HELP_BODIES["languages"]!({ languageReaders: true, assetTranslations: true, pageLanguages, ideaWords }), "https://app.example.com");

  it("covers them only while the switch is on, in house style, with ideas in the words too", () => {
    for (const heading of ["## Where each language goes", "## Articles in other languages", "## Sign-up pages in other languages"]) {
      expect(md(true)).toContain(heading);
      expect(md(false)).not.toContain(heading);
    }
    for (const text of [md(true), md(true, true)]) {
      for (const line of text.split("\n")) {
        expect(dashesIn(line), line).toEqual([]);
        expect(aiTellsIn(line), line).toEqual([]);
      }
    }
    expect(md(true, true)).toContain("Each language your idea offers");
  });

  it("names the Review section by its own title, and the drawer gets the switch", () => {
    const review = docToMarkdown(HELP_BODIES["review-and-approvals"]!({ pageLanguages: true }), "https://app.example.com");
    expect(review).toContain(`**${REVIEW_SECTIONS.page_translation.title}**`);
    expect(drawerBodyProps({ pageLanguages: true } as never).pageLanguages).toBe(true);
    expect(drawerBodyProps(null as never).pageLanguages).toBe(false);
  });
});

describe("How long Vizzy keeps chats (VIZZY_CHAT_EXPIRY_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const md = (slug: string, props: HelpBodyProps) =>
    docToMarkdown(HELP_BODIES[slug]!({ imageVersions: true, vizzyPaste: true, ...props }), "https://app.example.com");
  const kept = (text: string) => text.split("\n").find((l) => l.includes("Vizzy's chats are kept where Vizzy runs")) ?? "";

  it("says a chat is deleted its days after it starts only while the switch is on, in house style", () => {
    const on = md("what-yougrow-learned", { vizzyChatDays: 180 });
    expect(kept(on)).toContain("Vizzy's chats are kept where Vizzy runs, with any note Vizzy read in one, and each chat is deleted 180 days after it starts.");
    expect(kept(md("what-yougrow-learned", { vizzyChatDays: 1 }))).toContain("deleted 1 day after it starts.");
    // Off: today's words.
    expect(kept(md("what-yougrow-learned", { vizzyChatDays: null }))).toContain("Vizzy's chats are kept where Vizzy runs, with any note Vizzy read in one.");
    expect(md("what-yougrow-learned", { vizzyChatDays: null })).not.toContain("deleted");

    const paste = md("paste-a-list", { vizzyChatDays: 180 });
    expect(paste).toContain("What you paste stays in your chat history, like anything you type there, until the chat is deleted 180 days after it starts. Only admins can.");
    expect(md("paste-a-list", { vizzyChatDays: null })).toContain("What you paste stays in your chat history, like anything you type there. Only admins can.");

    for (const text of [on, paste]) {
      for (const line of text.split("\n")) {
        expect(dashesIn(line), line).toEqual([]);
        expect(aiTellsIn(line), line).toEqual([]);
      }
    }
  });

  it("says on Why isn't this working what Ask Vizzy answers in a chat that has ended, only while the switch is on", async () => {
    const { CHAT_ENDED_MESSAGE } = await import("@/lib/agents/chatExpiry");
    const on = docToMarkdown(HELP_BODIES["troubleshooting"]!({ vizzyChatDays: 180 }), "https://app.example.com");
    expect(on).toContain("## Ask Vizzy says the chat has ended");
    expect(on).toContain("Each chat with Vizzy is deleted 180 days after it starts.");
    expect(on).toContain(`Ask Vizzy answers "${CHAT_ENDED_MESSAGE}"`);
    const off = docToMarkdown(HELP_BODIES["troubleshooting"]!({ vizzyChatDays: null }), "https://app.example.com");
    expect(off).not.toContain("chat has ended");
    for (const line of [...on.split("\n"), CHAT_ENDED_MESSAGE]) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("reads the server's switch and days on /help, and the drawer gets them from the shell", () => {
    expect(kept(docToMarkdown(HELP_BODIES["what-yougrow-learned"]!({ imageVersions: true }), "https://app.example.com"))).not.toContain("deleted");
    vi.stubEnv("VIZZY_CHAT_EXPIRY_ENABLED", "true");
    vi.stubEnv("VIZZY_CHAT_DAYS", "90");
    expect(kept(docToMarkdown(HELP_BODIES["what-yougrow-learned"]!({ imageVersions: true }), "https://app.example.com"))).toContain("deleted 90 days after it starts.");
    expect(drawerBodyProps({ vizzyChatDays: 180 } as never).vizzyChatDays).toBe(180);
    expect(drawerBodyProps(null as never).vizzyChatDays).toBeNull();
  });
});

describe("Lists and boards (LISTS_ENABLED, piece E)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const page = () => HELP_PAGES.find((p) => p.slug === "lists-and-boards")!;
  const md = (slug: string, props: HelpBodyProps = {}) => docToMarkdown(HELP_BODIES[slug]!(props), "https://app.example.com");
  const ids = (props: HelpBodyProps) =>
    elements(HELP_BODIES["lists-and-boards"]!(props))
      .filter((e) => e.type === H2)
      .map((e) => String(e.props.id));

  it("is listed after Paste a list, and only while the switch is on", () => {
    const slugs = HELP_PAGES.map((p) => p.slug);
    expect(slugs.indexOf("lists-and-boards")).toBe(slugs.indexOf("paste-a-list") + 1);
    expect(isHelpPageShown(page())).toBe(true);
    vi.stubEnv("LISTS_ENABLED", "");
    expect(isHelpPageShown(page())).toBe(false);
    expect(shownHelpPages().map((p) => p.slug)).not.toContain("lists-and-boards");
    // It needs fields too.
    vi.stubEnv("LISTS_ENABLED", "true");
    vi.stubEnv("AUDIENCE_FIELDS_ENABLED", "");
    expect(isHelpPageShown(page())).toBe(false);
  });

  it("has the plan's sections, with Vizzy's drafts only while they are on", () => {
    expect(ids({ listsVizzy: true })).toEqual(["make", "table", "board", "add", "settings", "person", "vizzy", "limits", "history", "check", "messages"]);
    expect(md("lists-and-boards", { listsVizzy: true })).toContain("Nobody is added until an admin presses Add.");
    expect(md("lists-and-boards", { listsVizzy: false })).not.toContain("presses Add");
    expect(md("lists-and-boards", { listsVizzy: false })).toContain("It never sees a name or an address from a list.");
  });

  it("quotes every fixed message: the Free notice, the stale move, consent, admins only, the 2,000 notice and the ceiling", () => {
    const text = md("lists-and-boards", { listsVizzy: true, people: true });
    for (const m of [FREE_NOTICE, LIST_MESSAGES.stale, LIST_MESSAGES.consent, LIST_MESSAGES.adminsOnly, LIST_MESSAGES.addCap, LIST_MESSAGES.ceiling, LIST_PLAN.freeLine]) {
      expect(text, m).toContain(m);
    }
    expect(text).toContain("Up to 2,000 at once.");
    expect(text).toContain("A brand keeps up to 50 lists in use and 200 in all.");
    for (const line of [...md("lists-and-boards", { listsVizzy: true, people: true }).split("\n"), ...md("lists-and-boards", { listsVizzy: false, people: false }).split("\n")]) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("opens from a list's own page, with People on too", () => {
    expect(helpFor("/admin/crm/lists/lst_a1b2c3d4e5f6")).toBe("/help/lists-and-boards");
    expect(helpFor("/admin/crm/lists/lst_a1b2c3d4e5f6", { people: true })).toBe("/help/lists-and-boards");
    expect(helpFor("/admin/crm", { people: true })).toBe("/help/your-audience");
  });

  it("is pointed to from People, a person, the investor board, Paste a list, Plan and usage, Review, Search and History only while on", () => {
    const pairs: Array<[string, HelpBodyProps, HelpBodyProps, string]> = [
      ["your-audience", { people: true, lists: true }, { people: true, lists: false }, "the **Lists** tab keeps people or companies in a process"],
      ["people", { people: true, lists: true }, { people: true, lists: false }, "**In lists**: the lists they are in"],
      ["investors-and-funding", { lists: true }, { lists: false }, "It moves into a list with the round."],
      ["paste-a-list", { lists: true }, { lists: false }, "## Into a list"],
      ["plan-and-usage", { lists: true }, { lists: false }, LIST_PLAN.freeLine],
      ["review-and-approvals", { listsVizzy: true }, { listsVizzy: false }, LIST_REVIEW.sectionAddDescription],
      ["search", { lists: true }, { lists: false }, "never who is in them"],
      ["history-and-restore", { lists: true }, { lists: false }, "## Lists"],
    ];
    for (const [slug, on, off, words] of pairs) {
      expect(md(slug, on), slug).toContain(words);
      expect(md(slug, off), slug).not.toContain(words);
      for (const line of md(slug, on).split("\n")) {
        expect(dashesIn(line), `${slug}: ${line}`).toEqual([]);
        expect(aiTellsIn(line), `${slug}: ${line}`).toEqual([]);
      }
    }
    expect(md("history-and-restore", { lists: true })).toContain(RESTORE_MESSAGES.lists_limit);
  });

  it("says a move Vizzy suggests can be dismissed from Review too, only while Vizzy's lists are on", () => {
    const line = `where an admin can press **${LIST_WORDS.dismiss}**, or **${LIST_REVIEW.moveAction}** to confirm it`;
    expect(md("lists-and-boards", { listsVizzy: true })).toContain(`"${LIST_REVIEW.moveTitle("Beta testers", "Gave feedback")}", ${line}`);
    expect(md("review-and-approvals", { listsVizzy: true })).toContain(`A suggested move has **${LIST_WORDS.dismiss}** beside **${LIST_REVIEW.moveAction}**`);
    expect(md("review-and-approvals", { listsVizzy: false })).not.toContain(LIST_REVIEW.moveAction);
  });

  it("says a suggestion is one timeline entry with what came of it, on lists and on People", () => {
    expect(md("lists-and-boards", { listsVizzy: true })).toContain("Their timeline shows the suggestion once, with what came of it, such as who dismissed it.");
    const people = md("your-audience", { people: true, fields: true, vizzyFields: true, timeline: true });
    expect(people).toContain("Each one shows on their timeline once, with what came of it.");
    expect(people).not.toContain("Each step shows on their timeline.");
  });

  it("says how Add people finishes: what it added, then Done", () => {
    const text = md("lists-and-boards", { listsVizzy: true, people: true });
    expect(text).toContain(`it says what it added, such as "${addedText("person", 3, 1)}", and **${LIST_WORDS.done}** closes it`);
  });

  it("names the person page's own controls: the Add to a list menu and the Add to list button", () => {
    const text = md("lists-and-boards", { listsVizzy: true, people: true });
    expect(text).toContain(`pick the list in **${LIST_WORDS.addToList}** and its stage, then press **${LIST_WORDS.addToListShort}**`);
    expect(text).not.toContain(`press **${LIST_WORDS.addToList}**`);
  });

  it("gets its switches from the shell in the drawer", () => {
    expect(drawerBodyProps(null as never)).toMatchObject({ lists: false, listsVizzy: false });
    expect(drawerBodyProps({ lists: true, listsVizzy: true } as never)).toMatchObject({ lists: true, listsVizzy: true });
  });
});

describe("The cap table in the Raise kit (RAISE_CAP_TABLE_ENABLED)", () => {
  const md = (slug: string, props: HelpBodyProps) => docToMarkdown(HELP_BODIES[slug]!(props), "https://app.example.com");

  it("links the data room's section to application drafts only while they show the cap table", () => {
    expect(md("data-room", { raiseCapTable: true, applicationsCapTable: true })).toContain("[Application drafts](https://app.example.com/help/application-drafts.md)");
    expect(md("data-room", { raiseCapTable: true, applicationsCapTable: false })).not.toContain("/help/application-drafts");
  });

  it("lists the post money valuation among the totals, a round's first currency by name, and one offer per application", () => {
    const text = md("data-room", { raiseCapTable: true, applicationsCapTable: true });
    expect(text).toContain("the latest priced round's post money valuation, and SAFEs and notes. Never who holds what.");
    expect(text).toContain("An amount your tool gives with no currency is left out, and the Room says so; when that is the latest priced round's post money, no older round's takes its place.");
    expect(text).toContain("When nothing else from the rounds can be shown because your tool's login can't see them, the Room says that instead.");
    expect(text).toContain('A round whose cash your tool lists in more than one entry, such as in two currencies, shows the first entry, named, such as "$500,000 raised in USD", never as the round\'s total');
    expect(text).toContain("Each application draft is offered these figures once, as one list for the whole application");
  });

  it("says Vizzy's chat keeps what it read until the chat is deleted, and when, while chats expire", () => {
    expect(md("application-drafts", { raiseCapTable: true, applicationsVizzy: true, vizzyChatDays: 30 })).toContain("until the chat is deleted, 30 days after it starts");
    const kept = md("application-drafts", { raiseCapTable: true, applicationsVizzy: true, vizzyChatDays: null });
    expect(kept).toContain("until the chat is deleted.");
    expect(kept).not.toContain("days after it starts");
  });

  it("says the read keeps no figure, and a figure put in an answer is saved with it and stays out of brand search", () => {
    const text = md("application-drafts", { raiseCapTable: true, applicationsVizzy: true });
    expect(text).toContain("Reading the figures keeps none of them.");
    expect(text).toContain("saved with the answer, like anything you type");
    expect(text).toContain("stays out of brand search, so it never turns up in search or in Vizzy's other work; its question still does");
    // The one hold rule, in the code's terms: any reason the connection couldn't be read whole holds, and only no connection doesn't.
    expect(text).toContain("While your cap table connection can't be read whole for any reason");
    expect(text).toContain("an answer saved with a figure that could be one of its figures, such as $2.5M, 950 or 25,000, stays out of brand search too: any number with at least two digits, however it is grouped, in figures or words, or one digit with a currency or a scale word, such as $8M, other than a year in a date, such as in 2023, Spring 2026, YC W24 or FY26 (2023 users is a number), a percentage, a multiple or an ordinal.");
    expect(text).toContain("While your tool's count of SAFEs can't be read, such as when it gives it in a form YouGrow doesn't read, a number of two or more digits next to the word SAFE stays out of brand search too, a count or money, such as 14 SAFEs, 14 outstanding SAFEs, 14 existing SAFEs, fourteen (14) SAFEs, SAFEs: 14, SAFE count: 14, SAFEs (14), SAFEs and 14 in a table row, or a $500,000 SAFE. The word SAFE counts in capitals, and in lower case after post-money, pre-money, uncapped, capped, MFN or YC or before notes, agreements or instruments, such as 14 post-money safes or 14 safe notes. The word safe on its own in lower case, as in 12 safe houses, never counts, and nor does a year or a batch label before SAFE, as in our 2023 SAFE, our W24 YC SAFE or our FY24 post-money SAFE.");
    expect(text).toContain("Only a brand with no cap table connected is never held.");
    expect(text).toContain("A held answer stays held until its words change: saving it again unchanged, even once your cap table can be read whole, never lets it back into brand search. When you or Vizzy change its words, it is checked again");
    expect(text).toContain("A save that reads your cap table whole decides by the new words alone, so it lets the answer go when they have none of your cap table's figures.");
    expect(text).toContain("Any other save keeps it held while its new words still have a figure that could be one of your cap table's, even once your cap table is disconnected.");
    expect(text).toContain("The hold goes with the words: a held answer moved to another question stays held the same way, and so do its words put in the name, or a held name's words put in an answer.");
    expect(text).toContain("The application's name is held by the same rule, and brand search then calls it Application.");
    expect(text).toContain("another figure your tool gives, such as an earlier round, a count of any size copied whole, such as one share class's 7,450 shares, or one written rounded,");
    expect(text).toContain("Any save, yours or Vizzy's, that reads one of your cap table's figures in an answer that wasn't held holds it too, even an answer the save left as it was.");
    expect(text).toContain("A number in an answer holds it when your cap table gives that number, with any currency written or none, in any script's digits.");
    expect(text).toContain("One with a decimal point and three or more digits holds by its first digits, rounded or cut short, whatever follows, such as 19.85, 19.9, 19.8 or 19,85 Millionen for a post money of 19,850,000.");
    expect(text).toContain("Any other holds to the digits shown, with its scale word, such as 19,850,000, $20M, 124 lacs or 1,985万, and a count of any size, in figures or words, such as 950 shares.");
    expect(text).toContain("It needs at least two significant digits, or one with a currency or a scale word, such as $8M, which holds only a number of exactly that value, 8,000,000. A single digit on its own or a zero, such as 4 share classes, never holds an answer, nor does 4,000 against 4 rounds, a percentage or a multiple.");
    // The owner's rule: every save that couldn't read the cap table whole says so, with the words people see.
    expect(text).toContain("Every save like that says so beside Saved, and Vizzy says so in the chat, so you know to check the figures; a new application whose name has such a number says so before it opens.");
    expect(text).toContain(CAP_TABLE_COPY.saveNotice(""));
    expect(text).toContain(CAP_TABLE_COPY.nameNotice(""));
    // Round 7: saving again lifts nothing, and a cap table never read whole keeps answers with a number out of search.
    expect(text).toContain("Saving again changes nothing: change an answer's words while your cap table tool can be read to have it checked again.");
    // Round 8 M5 and M6: a cause that lasts has its own notice, which points to the reason, and the help says who changes each.
    expect(text).toContain(CAP_TABLE_COPY.saveLastingNotice(""));
    expect(text).toContain(CAP_TABLE_COPY.nameLastingNotice(""));
    expect(text).toContain("Until it changes, your cap table is never read whole, so an answer with a number stays out of brand search.");
    expect(text).toContain("figures in a form YouGrow can't read or more rows than it reads at once, which whoever runs your copy of YouGrow can look into.");
    expect(text).not.toContain("save again once");
    // Round 7 security pagefail: the page is never silent when neither ask for the cap table gets an answer.
    expect(text).toContain("When neither ask gets an answer, the page says the numbers couldn't be checked and offers Try again, and a flagged figure says it couldn't be checked.");
    expect(text).toContain(APPLICATION_WORDS.capLost);
    // Round 7 security vizzyread: Vizzy's reads say so too.
    expect(text).toContain("Vizzy says so too when it reads an application it couldn't check against your cap table, and when a member asks it about one while a cap table is connected, since a member's chat doesn't check the numbers.");
    expect(text).not.toContain("opening the application does");
    expect(md("application-drafts", { raiseCapTable: false, applicationsVizzy: true })).not.toContain(CAP_TABLE_COPY.saveNotice(""));
    // The shared reader's Known limits, as the hold meets them.
    expect(text).toContain("A number in kanji, one split across lines, and one in two parts with a comma between, such as $19 million, 850 thousand, are read in parts or not at all.");
    // Copied from the list: never flagged, whatever its size or currency.
    expect(text).toContain('A figure copied from the list is never flagged as made up, whatever its size or currency, such as "4" share classes or "CHF 1,500,000", when it is copied whole: $2M, 2 Cr, 2 francs, 2% or 2 times is still flagged when the list shows 2 SAFEs.');
    expect(text).toContain("money with its currency shown");
    expect(text).toContain("When your tool lists two or more rounds with cash, each in one entry and every one naming its cash in the same currency, it also gives raised to date, the sum of those rounds.");
    expect(text).toContain("When it lasts until something changes, it says what and who can change it: your tool's login not seeing part of it, or your tool giving some amounts with no currency or a round's cash in more than one entry, is changed in the tool; some figures in a form YouGrow can't read, or more rows than YouGrow reads at once, by whoever runs your copy of YouGrow.");
    expect(md("data-room", { raiseCapTable: true })).toContain("When your tool gives some figures in a form YouGrow can't read, or more rows than YouGrow reads at once, the line says what YouGrow left out, and a round whose cash is in more than one entry says that it shows only the first.");
    // The page asks again only when the read failed or took too long, as the code does.
    expect(text).toContain("when the read failed or took too long, the page asks once more");
    expect(text).not.toContain("and the page asks again");
  });
});

describe("Work's signals (WORK_SIGNALS_ENABLED)", () => {
  const md = (slug: string, workSignals: boolean) => docToMarkdown(HELP_BODIES[slug]!({ work: true, workKeys: true, workSignals }), "https://app.example.com");

  it("says each ask, that it can be skipped and what is lost, only with the switch on", () => {
    const words: Record<string, string[]> = {
      work: [APPROVE_REASON_LABEL.as_written, APPROVE_REASON_LABEL.after_chat, APPROVE_REASON_LABEL.good_enough, SIGNAL_COPY.approveSkip, `**${CHAT_CHOICE_COPY.record}**`, `**${SIGNAL_COPY.found}**`],
      "review-and-approvals": [APPROVE_REASON_LABEL.as_written, SIGNAL_COPY.approveSkip, `**${CHAT_CHOICE_COPY.record}**`, CHAT_CHOICE_COPY.dismissed],
      "work-keys": [`**${SIGNAL_COPY.found}**`, SIGNAL_COPY.foundNone, SIGNAL_COPY.foundSkipped, "a hook from 0.8.0 adds the chat's own session", SESSION_AGENT_LINES.passSession],
      "weekly-retro": ["the tasks whose fix merged within 3 days", "waited in Review for more than 3 days"],
    };
    for (const [slug, quotes] of Object.entries(words)) {
      const [on, off] = [md(slug, true), md(slug, false)];
      for (const q of quotes) {
        expect(on, slug).toContain(q);
        expect(off, slug).not.toContain(q);
      }
      for (const line of on.split("\n").filter((l) => !off.includes(l))) {
        expect(dashesIn(line), line).toEqual([]);
        expect(aiTellsIn(line), line).toEqual([]);
      }
    }
  });

  it("follows what the How to drawer is told", () => {
    expect(drawerBodyProps({ workSignals: true } as never).workSignals).toBe(true);
    expect(drawerBodyProps(null as never).workSignals).toBe(false);
  });
});

describe("How you ship (WORK_SHIP_PATH_ENABLED, Work task 63)", () => {
  const props = { work: true, workKeys: true, workDelivery: true, loopsRetro: true };
  const md = (slug: string, over: HelpBodyProps) => docToMarkdown(HELP_BODIES[slug]!({ ...props, ...over }), "https://app.example.com");
  const ship = (over: HelpBodyProps = {}) => {
    const text = md("work", { workShipPath: true, ...over });
    return text.slice(text.indexOf(`## ${SHIP_COPY.title}`), text.indexOf("## Check it worked"));
  };
  const NEXT = nextShipWords({ kind: "promoted", where: "main", heads: ["dev"], here: false, seen: 9, of: 11, who: "person", waitHours: 5, checks: [] }, "25 Nov");
  const LOGGED = '"Deployed to production, by an agent"';

  it("says what the card shows, what agents read and that a step can be left out, only with the switch on", () => {
    const words: Record<string, string[]> = {
      work: [`**${SHIP_COPY.title}**, above Today`, `the last ${SHIP_LIMITS.tasks} tasks`, "**Promotion from dev to main**", "9 of 11 tasks", '"median 26 hours from merge to users"', `"${NEXT}"`, LOGGED, "until that workstream's next entry or until it is done", "a promotion once there were 2 of them", "by their usual names, such as main, staging or production", "a branch with a name of your own", "Work can't learn that step", "fewer than half of its tasks say who", SHIP_LATE, SHIP_MISSING, SHIP_COPY.gitlab, SHIP_COPY.logOnly],
      "work-keys": [`"${NEXT}"`, `"${SHIP_AGENT_NOTE}"`, LOGGED, "Work can't learn that step"],
      "weekly-retro": ["the middle time from a merge to your users, and how many of the steps people take"],
      "connected-accounts": ["to learn the steps your code takes to your users"],
    };
    for (const [slug, quotes] of Object.entries(words)) {
      const [on, off] = [md(slug, { workShipPath: true }), md(slug, { workShipPath: false })];
      for (const q of quotes) {
        expect(on, slug).toContain(q);
        expect(off, slug).not.toContain(q);
      }
      for (const line of on.split("\n").filter((l) => !off.includes(l))) {
        expect(dashesIn(line), line).toEqual([]);
        expect(aiTellsIn(line), line).toEqual([]);
      }
    }
    expect(md("connected-accounts", { workShipPath: false })).toContain("only Work's delivery line uses them, to show where a task's pull request is");
  });

  it("names only the places steps come from on this copy", () => {
    const both = ship();
    expect(both.indexOf("GitHub: the pull requests your tasks link")).toBeGreaterThan(0);
    expect(both).toContain("This copy of YouGrow, for its own repo only");
    expect(both).toContain("The Log, for what GitHub can't show");
    const logOnly = ship({ workDelivery: false });
    expect(logOnly).not.toContain("GitHub: the pull requests");
    expect(logOnly).not.toContain(SHIP_COPY.checks);
    expect(ship({ workKeys: false })).not.toContain("The Log, for what GitHub can't show");
    expect(ship({ workKeys: false })).not.toContain(WORK_COPY.nextForAgent);
  });

  it("has its section after Delivery, before Check it worked", () => {
    const ids = elements(HELP_BODIES.work!({ ...props, workShipPath: true, workRules: false }))
      .filter((e) => e.type === H2)
      .map((e) => String(e.props.id));
    expect(ids.slice(ids.indexOf("delivery"), ids.indexOf("check") + 1)).toEqual(["delivery", "how-you-ship", "check"]);
  });

  it("follows what the How to drawer is told", () => {
    expect(drawerBodyProps({ workShipPath: true } as never).workShipPath).toBe(true);
    expect(drawerBodyProps(null as never).workShipPath).toBe(false);
  });
});

describe("Rules for your coding agents (WORK_RULES_ENABLED, Work task 68)", () => {
  const props = { work: true, workKeys: true };
  const md = (slug: string, over: HelpBodyProps) => docToMarkdown(HELP_BODIES[slug]!({ ...props, ...over }), "https://app.example.com");
  const ACTS = "Push once the checks pass, without asking.";

  it("says what the card shows, who decides, what a rule never lifts and what agents read, only with the switch on", () => {
    const words: Record<string, string[]> = {
      work: [
        `**${RULES_COPY.title}**, above Today`,
        `"${foldedWords(2, 9)}"`,
        RULES_COPY.optional,
        RULES_COPY.member,
        `"${RULES_COPY.dropped}"`,
        `up to ${RULE_LIMITS.kept} rules, and up to ${RULE_LIMITS.waiting} wait`,
        `${RULE_LIMITS.chars} characters`,
        `"${ACTS}"`,
        `"${confirmLine(actNames(ACTS))}"`,
        RULES_COPY.limitsStay,
        `"${RULE_NOTE}"`,
        `"${RULES_UNREAD_AGENT}"`,
        RULES_COPY.unread,
        ...Object.entries(WORK_MESSAGES).filter(([code]) => /^rules?_/.test(code) && code !== "rule_confirm" && code !== "rules_pause_admins").map(([, message]) => message),
      ],
      "work-keys": [KEY_CAN_RULES_WORDS.write, KEY_CAN_RULES_WORDS.never, "`suggest_rule`", `"${OFFER_SAYS.suggested}"`, "20 suggested a day a key", KEY_CALL_MESSAGES.rules_waiting, KEY_CALL_MESSAGES.rules_full_key],
      "review-and-approvals": [`**${RULES_COPY.title}**`, "No agent reads one until you keep it"],
      "connect-an-ai-app": [KEY_CAN_RULES_WORDS.write],
    };
    for (const [slug, quotes] of Object.entries(words)) {
      const [on, off] = [md(slug, { workRules: true }), md(slug, { workRules: false })];
      for (const q of quotes) {
        expect(on, slug).toContain(q);
        expect(off, slug).not.toContain(q);
      }
      for (const line of on.split("\n").filter((l) => !off.includes(l))) {
        expect(dashesIn(line), line).toEqual([]);
        expect(aiTellsIn(line), line).toEqual([]);
      }
    }
  });

  it("says what is read of recorded chats, what is left out, Said again, In the repo and Pause, only while rules are learned from them", () => {
    const words: Record<string, string[]> = {
      work: [
        `newest ${RULE_LIMITS.sessions} recorded chats from the last ${RULE_LIMITS.days} days`,
        `"${seenWords({ chats: 3, of: 9, people: 2 })}"`,
        `"${againWords({ chats: 1, of: 6, whole: true })}"`,
        "Neither does a chat on a task not everyone in the brand sees",
        `**${RULES_COPY.toRepo}**`,
        `**${RULES_COPY.inRepo}**`,
        `**${RULES_COPY.pause}**`,
        `"${RULES_COPY.paused}"`,
        readWords(undefined, "UTC"),
        RULES_COPY.notKept,
        WORK_MESSAGES.rules_pause_admins,
      ],
      "work-keys": [SESSION_COPY.recordRules],
    };
    for (const [slug, quotes] of Object.entries(words)) {
      const [on, off] = [md(slug, { workRules: true, workSessionLearning: true }), md(slug, { workRules: true, workSessionLearning: false })];
      for (const q of quotes) {
        expect(on, slug).toContain(q);
        expect(off, slug).not.toContain(q);
      }
      for (const line of on.split("\n").filter((l) => !off.includes(l))) {
        expect(dashesIn(line), line).toEqual([]);
        expect(aiTellsIn(line), line).toEqual([]);
      }
      // It is part of the list, so nothing of it shows without the list.
      expect(md(slug, { workRules: false, workSessionLearning: true })).toBe(md(slug, { workRules: false, workSessionLearning: false }));
    }
  });

  it("asks once more about a rule the code reads as letting agents act", () => {
    expect(letsAgentsAct(ACTS, false)).toBe(true);
    expect(letsAgentsAct("Write plans on a page.", false)).toBe(false);
  });

  it("isn't there without Work keys, whose agents read them", () => {
    for (const slug of ["work", "review-and-approvals"]) expect(md(slug, { workRules: true, workKeys: false }), slug).not.toContain(RULES_COPY.title);
  });

  it("has its section after How you ship, before Check it worked", () => {
    const ids = elements(HELP_BODIES.work!({ ...props, workShipPath: true, workRules: true }))
      .filter((e) => e.type === H2)
      .map((e) => String(e.props.id));
    expect(ids.slice(ids.indexOf("how-you-ship"), ids.indexOf("check") + 1)).toEqual(["how-you-ship", "rules", "check"]);
  });

  it("follows Drafts from Vizzy on Review and approvals, as Review draws it", () => {
    const text = md("review-and-approvals", { workRules: true, assetTranslations: true });
    const at = [REVIEW_SECTIONS.agent_draft.title, REVIEW_SECTIONS.work_rules.title, REVIEW_SECTIONS.translation_check.title].map((t) => text.indexOf(`**${t}**: `));
    expect(at.every((i) => i > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it("follows what the How to drawer is told", () => {
    expect(drawerBodyProps({ workRules: true } as never).workRules).toBe(true);
    expect(drawerBodyProps({ workSessionLearning: true } as never).workSessionLearning).toBe(true);
    expect(drawerBodyProps(null as never).workSessionLearning).toBe(false);
    expect(drawerBodyProps(null as never).workRules).toBe(false);
  });
});
