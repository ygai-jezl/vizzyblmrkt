import type { ReactNode } from "react";
import type { HelpBodyProps } from "@/lib/help/pages";
import GetSetUpHelp from "./pages/get-set-up";
import PlanAndUsageHelp from "./pages/plan-and-usage";
import SignInAndPasswordsHelp from "./pages/sign-in-and-passwords";
import SignupLinksHelp from "./pages/signup-links";
import StartYourBrandHelp from "./pages/start-your-brand";
import WorkHelp from "./pages/work";
import WorkKeysHelp from "./pages/work-keys";
import EmailSendingHelp from "./pages/email-sending";
import YourBrandHelp from "./pages/your-brand";
import EmailStyleHelp from "./pages/email-style";
import LaunchAndWaitlistHelp from "./pages/launch-and-waitlist";
import NewsletterFromYourSiteHelp from "./pages/newsletter-from-your-site";
import WaitlistOnAnyPageHelp from "./pages/waitlist-on-any-page";
import MakeAPageHelp from "./pages/make-a-page";
import PageVisitsHelp from "./pages/page-visits";
import BrandLookHelp from "./pages/brand-look";
import BuildInAntigravityHelp from "./pages/build-in-antigravity";
import BuildInYourEditorHelp from "./pages/build-in-your-editor";
import PublishABuiltPageHelp from "./pages/publish-a-built-page";
import ConnectAnAiAppHelp from "./pages/connect-an-ai-app";
import GrowYourBase44AppHelp from "./pages/grow-your-base44-app";
import GrowYourLovableAppHelp from "./pages/grow-your-lovable-app";
import ConnectYourN8nProductHelp from "./pages/connect-your-n8n-product";
import WhatsNewFromPullRequestsHelp from "./pages/whats-new-from-pull-requests";
import ProgrammesAndKnowledgeHelp from "./pages/programmes-and-knowledge";
import BrandMapHelp from "./pages/brand-map";
import SkillsHelp from "./pages/skills";
import MakeACarouselHelp from "./pages/make-a-carousel";
import WriteAPressReleaseHelp from "./pages/write-a-press-release";
import ShowVizzyYourProductHelp from "./pages/show-vizzy-your-product";
import WriteAndScheduleHelp from "./pages/write-and-schedule";
import SeeWhatMovedHelp from "./pages/see-what-moved";
import WhatYouGrowLearnedHelp from "./pages/what-yougrow-learned";
import WeeklyRetroHelp from "./pages/weekly-retro";
import RaiseKitHelp from "./pages/raise-kit";
import InvestorUpdatesHelp from "./pages/investor-updates";
import InvestorIntrosHelp from "./pages/investor-intros";
import InvestorShortlistHelp from "./pages/investor-shortlist";
import DataRoomHelp from "./pages/data-room";
import ApplicationDraftsHelp from "./pages/application-drafts";
import SendTheRoomHelp from "./pages/send-the-room";
import AskTheRoomHelp from "./pages/ask-the-room";
import ConnectedAccountsHelp from "./pages/connected-accounts";
import ConnectedDataHelp from "./pages/connected-data";
import SharedConnectionsHelp from "./pages/shared-connections";
import OrganisationBrandsHelp from "./pages/organisation-brands";
import ConnectYourProductHelp from "./pages/connect-your-product";
import InviteYourWaitlistHelp from "./pages/invite-your-waitlist";
import OnboardingJourneysHelp from "./pages/onboarding-journeys";
import ReviewAndApprovalsHelp from "./pages/review-and-approvals";
import PeopleHelp from "./pages/people";
import SearchHelp from "./pages/search";
import LanguagesHelp from "./pages/languages";
import YourAudienceHelp from "./pages/your-audience";
import InvestorsAndFundingHelp from "./pages/investors-and-funding";
import PasteAListHelp from "./pages/paste-a-list";
import ListsAndBoardsHelp from "./pages/lists-and-boards";
import HistoryAndRestoreHelp from "./pages/history-and-restore";
import TroubleshootingHelp from "./pages/troubleshooting";

/** Each help page's body by slug ("" = Get set up): the /help routes, their Markdown copies and llms-full.txt render these. */
export const HELP_BODIES: Record<string, (props?: HelpBodyProps) => ReactNode> = {
  "": GetSetUpHelp,
  "plan-and-usage": PlanAndUsageHelp,
  "organisation-brands": OrganisationBrandsHelp,
  "signup-links": SignupLinksHelp,
  "start-your-brand": StartYourBrandHelp,
  "sign-in-and-passwords": SignInAndPasswordsHelp,
  "work": WorkHelp,
  "work-keys": WorkKeysHelp,
  "email-sending": EmailSendingHelp,
  "your-brand": YourBrandHelp,
  "email-style": EmailStyleHelp,
  "languages": LanguagesHelp,
  "launch-and-waitlist": LaunchAndWaitlistHelp,
  "newsletter-from-your-site": NewsletterFromYourSiteHelp,
  "waitlist-on-any-page": WaitlistOnAnyPageHelp,
  "make-a-page": MakeAPageHelp,
  "page-visits": PageVisitsHelp,
  "brand-look": BrandLookHelp,
  "build-in-antigravity": BuildInAntigravityHelp,
  "build-in-your-editor": BuildInYourEditorHelp,
  "publish-a-built-page": PublishABuiltPageHelp,
  "connect-an-ai-app": ConnectAnAiAppHelp,
  "grow-your-base44-app": GrowYourBase44AppHelp,
  "grow-your-lovable-app": GrowYourLovableAppHelp,
  "connect-your-n8n-product": ConnectYourN8nProductHelp,
  "whats-new-from-pull-requests": WhatsNewFromPullRequestsHelp,
  "programmes-and-knowledge": ProgrammesAndKnowledgeHelp,
  "brand-map": BrandMapHelp,
  "skills": SkillsHelp,
  "write-and-schedule": WriteAndScheduleHelp,
  "make-a-carousel": MakeACarouselHelp,
  "write-a-press-release": WriteAPressReleaseHelp,
  "show-vizzy-your-product": ShowVizzyYourProductHelp,
  "see-what-moved": SeeWhatMovedHelp,
  "what-yougrow-learned": WhatYouGrowLearnedHelp,
  "weekly-retro": WeeklyRetroHelp,
  "raise-kit": RaiseKitHelp,
  "investor-updates": InvestorUpdatesHelp,
  "investor-intros": InvestorIntrosHelp,
  "investor-shortlist": InvestorShortlistHelp,
  "data-room": DataRoomHelp,
  "application-drafts": ApplicationDraftsHelp,
  "send-the-room": SendTheRoomHelp,
  "ask-the-room": AskTheRoomHelp,
  "connected-accounts": ConnectedAccountsHelp,
  "connected-data": ConnectedDataHelp,
  "shared-connections": SharedConnectionsHelp,
  "connect-your-product": ConnectYourProductHelp,
  "invite-your-waitlist": InviteYourWaitlistHelp,
  "onboarding-journeys": OnboardingJourneysHelp,
  "review-and-approvals": ReviewAndApprovalsHelp,
  "people": PeopleHelp,
  "search": SearchHelp,
  "your-audience": YourAudienceHelp,
  "investors-and-funding": InvestorsAndFundingHelp,
  "paste-a-list": PasteAListHelp,
  "lists-and-boards": ListsAndBoardsHelp,
  "history-and-restore": HistoryAndRestoreHelp,
  "troubleshooting": TroubleshootingHelp,
};
