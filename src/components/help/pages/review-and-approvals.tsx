import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { isAutopilotEnabled, isNextUpKeepUpEnabled } from "@/lib/autopilot/flags";
import { isBlogLiveWatchEnabled } from "@/lib/brandMap/flags";
import { isVizzyAddPersonEnabled, isVizzyFieldsEnabled } from "@/lib/audience/peopleFlags";
import { isConnectorsCollectEnabled, isConnectorSignalsEnabled, isConnectorsSharingEnabled, isSignalCutoffLearningEnabled } from "@/lib/connectors/flags";
import { CUTOFF_WORDS, offerTitle } from "@/lib/connectors/signals/cutoffWords";
import { isOnboardingEnabled } from "@/lib/onboarding/flags";
import { isAgentRecordDecksEnabled, isAgentRecordEnabled } from "@/lib/agentRecord/flags";
import { isRaiseKitEnabled } from "@/lib/raise/docs/flags";
import { QUIET_AFTER_DAYS } from "@/lib/raise/pipeline/due";
import { isInvestorQuietLearningEnabled, isRaiseFollowupsEnabled } from "@/lib/raise/pipeline/flags";
import { isAssetTranslationsEnabled, isPageLanguagesEnabled } from "@/lib/i18n/flags";
import { REVIEW_WORDS as FOLLOW_UP_WORDS } from "@/lib/raise/pipeline/words";
import { isPasteEnabled } from "@/lib/crm/paste/flags";
import { isListsVizzyEnabled } from "@/lib/lists/flags";
import { LIST_REVIEW, LIST_WORDS } from "@/lib/lists/words";
import { SUGGEST_WORDS } from "@/lib/brandStrategy/suggestRules";
import { SIGNALS_HELP } from "@/lib/connectors/helpText";
import { CHAT_CHOICE_COPY } from "@/lib/work/draft";
import { isWorkEnabled, isWorkKeysEnabled, isWorkRulesEnabled, isWorkSignalsEnabled, isWorkVizzyEnabled } from "@/lib/work/flags";
import { APPROVE_REASON_LABEL, SIGNAL_COPY } from "@/lib/work/words";
import { isLoopsRetroOn } from "@/lib/loops/flags";
import { LOOP_RULES } from "@/lib/loops/registry";
import { isLinesTurnedDownOn } from "@/lib/lifecycle/flags";
import { TURNED_DOWN_WORDS } from "@/lib/lifecycle/turnedDownWords";
import { PLAN_CARD_MAX, WORK_REVIEW_COPY } from "@/lib/work/reviewCards";
import { RULES_COPY } from "@/lib/work/rules/words";
import { hookAlertTitle } from "@/lib/work/sessions/transcriptWords";
import { isVoiceInsightsEnabled } from "@/lib/voiceInsights/flags";
import { isSitesEditorEnabled, isSitesPublishEnabled } from "@/lib/sites/flags";
import { PAGE_REPORT_WORDS } from "@/lib/sites/words";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning } from "@/components/help/blocks";
import type { HelpBodyProps } from "@/lib/help/pages";

/**
 * Vizzy's suggestions about people show while AUDIENCE_VIZZY_FIELDS_ENABLED or
 * AUDIENCE_VIZZY_ADD_PERSON_ENABLED is on, data sources that need someone while
 * CONNECTORS_COLLECT_ENABLED is, and what your numbers suggest while CONNECTOR_SIGNALS_ENABLED is
 * too (the How to drawer passes the shell's answers). While organisations share connections
 * (CONNECTORS_SHARING_ENABLED, a server switch), a data source your organisation gives your brand
 * names the organisation and who can fix it. Work's sections show while WORK_ENABLED is on, and
 * Tasks Vizzy suggests while WORK_VIZZY_ENABLED is too (both server switches, from the shell), and
 * From your coding agents while WORK_KEYS_ENABLED is (a server switch, from the shell too).
 * While getting to know a brand is on (ONBOARDING_ENABLED), admins also see what Vizzy heard about
 * the business in a chat. While the agent record is on (AGENT_RECORD_ENABLED), Drafts from Vizzy
 * also lists, for admins, the email and image style and the notes Vizzy suggested, and Vizzy can
 * say what happened to the drafts it made; with Vizzy's Work tools on too, the page says Work's
 * suggestions and drafts aren't in that record, as Vizzy's get_drafts line does, and with the Raise
 * kit on (`raiseKit`) that decks aren't either, or, with deck versions in the record
 * (`agentRecordDecks`, AGENT_RECORD_DECKS_ENABLED), what keeps or dismisses one.
 * While the investor and funding board's follow-ups are on (RAISE_FOLLOWUPS_ENABLED), the team
 * sees Follow-ups from your board.
 * While Paste a list is on (RAISE_PASTE_ENABLED), admins also see pasted lists waiting to be added.
 * While Vizzy drafts lists (LISTS_VIZZY_ENABLED, piece E), admins also see its list drafts and adds.
 * While voice chat insights are on (VOICE_INSIGHTS_ENABLED), a suggestion about a person names the
 * sign-up page whose voice chat it came from.
 * While the weekly retro is on (LOOPS_RETRO_ENABLED, with Work; a server switch, from the shell too),
 * From the weekly retro follows Tasks Vizzy suggests, for the people who run the copy only.
 * While Work's signals are on (WORK_SIGNALS_ENABLED, `workSignals` from the shell too), Answer your
 * coding agents names the optional reasons to approve and Record it, and what skipping each costs.
 * While a brand keeps rules for its coding agents (WORK_RULES_ENABLED, `workRules` from the shell
 * too), Rules for your coding agents follows Drafts from Vizzy, for those who can keep one.
 * While AI lines a team keeps turning down are counted (LIFECYCLE_PICKS_LEARNING_ENABLED, Work task
 * 54, `linesTurnedDown`), admins also see the emails they were for, and Approve AI lines says what
 * each button does.
 * While a brand may move the fixed rules behind them (Work task 53), Plan or dismiss what your
 * numbers suggest says what the offer of another number does (SIGNAL_CUTOFF_LEARNING_ENABLED,
 * `signalCutoffs`), and Follow-ups from your board that the days are the brand's own
 * (INVESTOR_QUIET_LEARNING_ENABLED, `quietAfter`).
 */
export default function ReviewAndApprovalsHelp({
  vizzyFields = isVizzyFieldsEnabled(),
  vizzyAddPerson = isVizzyAddPersonEnabled(),
  connectorsCollect = isConnectorsCollectEnabled(),
  connectorSignals = isConnectorSignalsEnabled(),
  sharing = isConnectorsSharingEnabled(),
  work = isWorkEnabled(),
  workVizzy = isWorkVizzyEnabled(),
  workKeys = isWorkKeysEnabled(),
  workSignals = isWorkSignalsEnabled(),
  workRules = isWorkRulesEnabled(),
  onboarding = isOnboardingEnabled(),
  agentRecord = isAgentRecordEnabled(),
  agentRecordDecks = isAgentRecordDecksEnabled(),
  raiseFollowUps = isRaiseFollowupsEnabled(),
  raiseKit = isRaiseKitEnabled(),
  paste = isPasteEnabled(),
  listsVizzy = isListsVizzyEnabled(),
  assetTranslations = isAssetTranslationsEnabled(),
  pageLanguages = isPageLanguagesEnabled(),
  loopsRetro = isLoopsRetroOn(),
  linesTurnedDown = isLinesTurnedDownOn(),
  signalCutoffs = isSignalCutoffLearningEnabled(),
  quietAfter = isInvestorQuietLearningEnabled(),
}: HelpBodyProps = {}) {
  const numbers = connectorsCollect && connectorSignals;
  const agents = work && workKeys;
  // Voice chat insights (VOICE_INSIGHTS_ENABLED, ADR-0032), a server switch.
  const voiceInsights = isVoiceInsightsEnabled();
  // Page reports (SITES_PUBLISH_ENABLED, website builder slice 5), a server switch: only the people who run the copy see them.
  const pageReports = isSitesPublishEnabled();
  // /help/make-a-page is served only while the editor is on too.
  const pageHelp = isSitesEditorEnabled();
  return (
    <article>
      <H1>Review and approvals</H1>
      <Lead>One place for every decision waiting on you. Vizzy drafts. You decide what goes out.</Lead>
      <Meta items={["A few minutes a day", "Admins", "Whenever Review shows a count"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Admin access to your brand</li>
            <li>For AI lines: a connected product that sends an insight for each person</li>
          </>
        }
        unlocks={
          <>
            <li>Vizzy&apos;s drafts going live, once you&apos;ve checked them</li>
            <li>Personal AI lines in your journey emails</li>
          </>
        }
      />

      <Warning>
        AI lines have a deadline. They appear about 12 hours before their email is due, and anything you don&apos;t decide in
        time goes out as the standard version.
      </Warning>

      <H2 id="what">What lands in Review</H2>
      <P>
        Open <Open href="/admin/approvals">Review</Open> in the sidebar. Each item links to where you act on it.
      </P>
      <UL>
        <li>
          <strong>AI lines for upcoming emails</strong>: personal lines waiting for approval.
        </li>
        {work ? (
          <>
            <li>
              <strong>Checks due today</strong>: tasks in Work to look at again today. A measure&apos;s check asks if the task
              worked, with Better, Same, Worse and Too soon to tell; any other check has Done and Tomorrow. Everyone on the team
              sees these (<Open href="/help/work#checks">Checks</Open>).
            </li>
            {agents ? (
              <li>
                <strong>{WORK_REVIEW_COPY.fromYourAgents}</strong>: plans a coding agent asked you to approve through a Work key,
                decisions it drafted, tasks it suggested, your own Work keys about to expire, and the hook on your computer when it
                needs updating. Each plan, decision and task shows only to the key&apos;s person and your organisation&apos;s
                owners, and a key about to expire or a hook to update only to its person (
                <Open href="/help/review-and-approvals#coding-agents">Answer your coding agents</Open>).
              </li>
            ) : null}
            <li>
              <strong>Ready to start</strong>: To do tasks with nothing in their way. Start moves one to In progress (
              <Open href="/help/work#tasks">Your tasks</Open>).
            </li>
          </>
        ) : null}
        {linesTurnedDown ? (
          <li>
            <strong>{TURNED_DOWN_WORDS.section}</strong>: journey emails whose AI lines your team mostly swaps for the standard version or
            skips. Only admins see these (<Open href="/help/review-and-approvals#ai-lines">Approve AI lines</Open>).
          </li>
        ) : null}
        <li>
          <strong>Posts that need you</strong>: scheduled posts that couldn&apos;t publish.
        </li>
        <li>
          <strong>Connection problems</strong>: your product&apos;s context endpoint keeps failing.
        </li>
        {connectorsCollect ? (
          <li>
            <strong>Data sources that need you</strong>: a connected tool that can&apos;t be read, has no property chosen, has
            failed to collect for 3 days, or was paused a week ago, so no new numbers are collected for it. Admins only. Its
            link opens it on Connected (<Open href="/help/connected-data#collected">Collected numbers</Open>). Google Drive and
            Slides collects no numbers, so it shows only when its sign in stopped working, with Sign in with Google again to pick
            files, or when it was paused a week ago.
            {sharing ? (
              <>
                {" "}
                A site, property or zone your organisation gives your brand names the organisation instead, as in &quot;Search
                Console from Acme Group can&apos;t be read since 21 Nov&quot;, because only its owners can fix it. An owner
                gets <strong>Fix</strong>, which opens Settings › Organisation, and any other admin <strong>See it</strong>, which
                opens it on Connected (<Open href="/help/connected-data#from-organisation">A part from your organisation</Open>).
              </>
            ) : null}
          </li>
        ) : null}
        {work && workVizzy ? (
          <li>
            <strong>Tasks Vizzy suggests</strong>: tasks Vizzy suggested in chat, with Add to Work, Edit then add and Dismiss.
            Nothing goes on Work until someone adds it (<Open href="/help/work#vizzy">Work in Review, and Vizzy</Open>).
          </li>
        ) : null}
        {work && loopsRetro ? (
          <li>
            <strong>{WORK_REVIEW_COPY.fromTheWeeklyRetro}</strong>: up to 3 tasks a week that this copy&apos;s weekly retro suggests, with
            Add to Work, Edit then add and Dismiss. Only the people who run this copy of YouGrow see them, and nothing goes on Work
            until one of them adds it (<Open href="/help/weekly-retro">The weekly retro</Open>).
          </li>
        ) : null}
        {pageReports ? (
          <li>
            <strong>{PAGE_REPORT_WORDS.title}</strong>: what visitors sent with Report this page on the pages this copy hosts, from every
            brand. Only the people who run this copy of YouGrow see them. Open goes to Settings › Page reports, where they take a page
            down, dismiss a report or put a page back
            {pageHelp ? (
              <>
                {" "}
                (<Open href="/help/make-a-page#reports">If someone reports the page</Open>)
              </>
            ) : null}
            .
          </li>
        ) : null}
        <li>
          <strong>Drafts from Vizzy</strong>: journeys, welcome emails, invite waves and content plans.
          {agentRecord
            ? " Admins also see an email or image style Vizzy suggested, which opens Brand › Email style or Brand › Image style, and one row for the notes Vizzy suggested in your chats, which opens What we've seen."
            : ""}
        </li>
        {agents && workRules ? (
          <li>
            <strong>{RULES_COPY.title}</strong>: one row while rules a coding agent offered wait, for the brand&apos;s admins and your
            organisation&apos;s owners. <strong>Read them</strong> opens them on Work&apos;s Log, to keep, edit or drop there. No
            agent reads one until you keep it, so leaving them is fine (<Open href="/help/work#rules">{RULES_COPY.title}</Open>).
          </li>
        ) : null}
        {assetTranslations ? (
          <li>
            <strong>Emails in other languages</strong>: translations of your journey emails, one row per journey. Open shows each
            email&apos;s language tabs, and admins can press <strong>Approve all languages</strong> here (
            <Open href="/help/languages#translations">Journey emails in other languages</Open>).
          </li>
        ) : null}
        {pageLanguages ? (
          <li>
            <strong>Pages in other languages</strong>: articles and sign-up pages in other languages, one row each. Open goes to where
            it lives, and admins can press <strong>Approve all languages</strong> here (
            <Open href="/help/languages#articles">Articles in other languages</Open>).
          </li>
        ) : null}
        {vizzyFields ? (
          <li>
            <strong>Suggestions about people</strong>: changes to someone&apos;s fields that Vizzy suggested. Each opens their page,
            where an admin confirms or dismisses it (<Open href="/help/your-audience#vizzy">Vizzy and their fields</Open>).
            {voiceInsights ? " One that came from a sign-up voice chat names the sign-up page it came from, never what was said." : ""}
            {vizzyAddPerson ? " Admins also see New person forms Vizzy filled in, which open the form to check and add them." : ""}
          </li>
        ) : vizzyAddPerson ? (
          <li>
            <strong>Suggestions about people</strong>: New person forms Vizzy filled in, listed for admins only. Each opens the form,
            where an admin checks it, says how they agreed and adds them (<Open href="/help/your-audience#add">Add someone by hand</Open>).
          </li>
        ) : null}
        {raiseFollowUps ? (
          <li>
            <strong>{FOLLOW_UP_WORDS.title}</strong>: people on your investor or funding board who have been quiet for {QUIET_AFTER_DAYS} days
            {quietAfter ? <>, or as long as your <Open href="/help/investors-and-funding#quiet-after">Quiet after</Open> says</> : null}, or whose
            next step date has passed. Everyone on the team sees them; admins press <strong>{FOLLOW_UP_WORDS.followedUp}</strong> or{" "}
            <strong>{FOLLOW_UP_WORDS.dismiss}</strong> (<Open href="/help/investors-and-funding#follow-ups">Follow-ups in Review</Open>).
          </li>
        ) : null}
        {paste ? (
          <li>
            <strong>Pasted lists</strong>: lists your team pasted on People, waiting for an admin to add them, listed for admins
            only. <strong>Open</strong> opens the list on People, where an admin checks it and adds everyone on it, or dismisses it (
            <Open href="/help/paste-a-list#add">Add them in one go</Open>).
          </li>
        ) : null}
        {listsVizzy ? (
          <>
            <li>
              <strong>{LIST_REVIEW.sectionDraft}</strong>: {LIST_REVIEW.sectionDraftDescription} Listed for admins only.{" "}
              <strong>{LIST_REVIEW.draftAction}</strong> opens New list or List settings, filled in (
              <Open href="/help/lists-and-boards#vizzy">Lists and boards</Open>).
            </li>
            <li>
              <strong>{LIST_REVIEW.sectionAdd}</strong>: {LIST_REVIEW.sectionAddDescription} Listed for admins only. A card such as
              &quot;{LIST_REVIEW.addTitle(12, "person", "Beta testers", "Invited")}&quot; finds the people again when an admin
              presses Add, so anyone who joined since is added too. A suggested move has <strong>{LIST_WORDS.dismiss}</strong> beside{" "}
              <strong>{LIST_REVIEW.moveAction}</strong>, where an admin confirms it.
            </li>
          </>
        ) : null}
        {onboarding ? (
          <li>
            <strong>About your business</strong>: something new Vizzy heard about your business in a chat, listed for admins
            only. <strong>Check</strong> opens Settings, About your business, where an admin keeps or removes it (
            <Open href="/help#about-you">Tell Vizzy about your business</Open>).
          </li>
        ) : null}
        <li>
          <strong>Learned from your repo</strong>: steps, events and facts to accept into your catalog.
        </li>
        <li>
          <strong>Brand map suggestions</strong> and <strong>Content waiting for approval</strong>.
        </li>
        <li>
          <strong>Your strategy against competitors</strong>: where your copy of YouGrow checks your approved strategy each
          week, one row when your competitors moved on it, with each reason in full. <strong>Review the strategy</strong> opens
          the Strategy tab, and an admin can <strong>Dismiss</strong> it for 30 days (
          <Open href="/help/brand-map">Brand map</Open>).
        </li>
        <li>
          <strong>{SUGGEST_WORDS.title}</strong>: where your copy of YouGrow suggests one change to your strategy a month,
          one row with the suggestion, what it was based on and what it couldn&apos;t see. Everyone on the team sees it.{" "}
          <strong>{SUGGEST_WORDS.review}</strong> opens the Strategy tab, or a tool&apos;s Connect page when it suggests
          connecting one, and an admin can press <strong>{SUGGEST_WORDS.notNow}</strong> and say why (
          <Open href="/help/brand-map#strategy">Approve your strategy</Open>).
        </li>
        {isAutopilotEnabled() ? (
          <li>
            <strong>Your next article</strong>: a question autopilot sorted and left ready to write, questions a draft asks
            your team, and a run that couldn&apos;t finish (<Open href="/help/brand-map#autopilot">Autopilot</Open>).
            {isNextUpKeepUpEnabled()
              ? " A ready or questions row closes once another article answers its question, such as one you wrote yourself."
              : ""}
          </li>
        ) : null}
        {numbers ? (
          <li>
            <strong>What your numbers suggest</strong>: searches and pages from Search Console worth an article, with Plan an
            article and Dismiss. Admins only (<Open href="/help/review-and-approvals#numbers">Plan or dismiss them</Open>).
          </li>
        ) : null}
      </UL>

      <H2 id="drafts">Check Vizzy&apos;s drafts</H2>
      <P>
        Vizzy only ever saves drafts. It never publishes a journey, sends an invite or turns anything on. That stays with you.
      </P>
      <Steps>
        <li>
          Under <strong>Drafts from Vizzy</strong>, press <strong>Open</strong>.
        </li>
        <li>Read the draft and change anything you like.</li>
        <li>When you&apos;re happy, publish it, send it or approve it on that page. It then leaves Review.</li>
      </Steps>
      {agentRecord ? (
        <>
          <P>
            A style Vizzy suggested leaves Review once an admin saves it or dismisses it on its page. The notes row counts the notes
            nobody has kept or removed yet on <Open href="/admin/brand-kit/notes">What we&apos;ve seen</Open>, and says 50 or more
            once there are that many. Articles use only the notes you keep.
          </P>
          <P>
            YouGrow keeps a record of what Vizzy, research and autopilot drafted for your brand: when each was saved, and whether
            someone kept it as it was, kept it after changing it, or dismissed it. Ask Vizzy &quot;what happened to the drafts you
            made this month?&quot; and it answers from that record. The record starts when it was turned on for your brand, so
            older drafts aren&apos;t in it. A draft nobody decides closes after 90 days, which never counts as a no.
            {work && workVizzy ? (
              <>
                {" "}
                Tasks Vizzy suggests, and the Log notes and decisions it drafts for Work, aren&apos;t in that record: Vizzy answers
                about them from Work, where a draft nobody saves is set aside after 7 days (
                <Open href="/help/work#vizzy">Work in Review, and Vizzy</Open>).
              </>
            ) : null}
            {raiseKit && agentRecordDecks ? (
              <>
                {" "}
                Deck versions Vizzy saves in the <Open href="/help/raise-kit">Raise kit</Open> from the chat, or with a three
                alike fix, are in it too. A deck made with New deck isn&apos;t counted until Vizzy changes its words. One counts as
                kept when someone saves a version over it, marks it or a later version sent, or copies the deck for a fund, and
                as dismissed when they put an older version back or delete the deck. Saving a PDF or presenting doesn&apos;t
                count. Decks never wait here: each keeps its versions on its page.
              </>
            ) : raiseKit ? (
              <>
                {" "}
                Decks and lender packs from the <Open href="/help/raise-kit">Raise kit</Open> aren&apos;t in it either: each deck
                keeps its own versions on its page.
              </>
            ) : null}
          </P>
        </>
      ) : null}
      {isBlogLiveWatchEnabled() ? (
        <P>
          A blog article you publish on your own site doesn&apos;t need approving here: once YouGrow finds it live, it is
          approved and its rows leave Review on their own (<Open href="/help/write-and-schedule#live">Check it&apos;s live</Open>).
        </P>
      ) : null}

      {numbers ? (
        <>
          <H2 id="numbers">Plan or dismiss what your numbers suggest</H2>
          <P>
            Once a day YouGrow looks at your Search Console numbers for pages losing Google clicks, questions on your brand
            map that sit just off Google&apos;s first page, and searches more people make. Each suggestion says what it saw,
            with its numbers and days.
          </P>
          <Steps>
            <li>
              Under <strong>What your numbers suggest</strong>, read the suggestion and its numbers.
            </li>
            <li>
              Press <strong>Plan an article</strong>. With more than one programme, choose which one. Drafts opens with the
              question, the page or the search filled in.
            </li>
            <li>
              Or press <strong>Dismiss</strong>. It won&apos;t come back for 30 days.
            </li>
          </Steps>
          {signalCutoffs ? (
            <P>
              Those answers count. When your team keeps dismissing the small ones of a kind and using the bigger ones, an admin
              sees a question at the top of the list, such as &quot;{offerTitle("rising_search", { from: 50, to: 100 })}&quot;, with how many were
              dismissed and used. <strong>{CUTOFF_WORDS.take(100)}</strong> changes the number for your brand, and takes away nothing
              already waiting. 1 in {LOOP_RULES.cutoffStillShown} of the smaller ones still shows, so YouGrow can offer the lower number
              again if your team starts using them. <strong>{CUTOFF_WORDS.keep(50)}</strong> leaves it, and YouGrow won&apos;t ask again
              until your team has answered {LOOP_RULES.offerRest} more. To change it back later, press{" "}
              <strong>{CUTOFF_WORDS.back}</strong> on the connection (<Open href="/help/connected-data#suggestions">What your numbers suggest</Open>).
            </P>
          ) : null}
          <P>
            {SIGNALS_HELP.planning} A search more people make waits on your brand map as a proposed question instead, when
            your map is kept at any size (<Open href="/help/brand-map#from-searches">Questions from Google searches</Open>).
          </P>
        </>
      ) : null}

      {agents ? (
        <>
          <H2 id="coding-agents">Answer your coding agents</H2>
          <P>
            A coding agent such as Claude Code or Cursor works in Work through a person&apos;s Work key, made on{" "}
            <Open href="/admin/work/keys">Work keys</Open>. It never approves, chooses or adds anything itself: it asks, drafts and
            suggests, and waits for a person under <strong>{WORK_REVIEW_COPY.fromYourAgents}</strong>. Each card names the app
            and whose key it came through, such as &quot;Claude Code, with your key&quot;.
          </P>
          <Steps>
            <li>
              A plan up to {PLAN_CARD_MAX.lines} lines and {PLAN_CARD_MAX.chars.toLocaleString("en-GB")} characters shows whole on
              its card. Press <strong>{WORK_REVIEW_COPY.approve}</strong>, or <strong>{WORK_REVIEW_COPY.changeIt}</strong> and
              say what should change, or <strong>{WORK_REVIEW_COPY.notNow}</strong>.
              {workSignals ? (
                <>
                  {" "}
                  You can say why you approve: <strong>{APPROVE_REASON_LABEL.as_written}</strong>,{" "}
                  <strong>{APPROVE_REASON_LABEL.after_chat}</strong>, <strong>{APPROVE_REASON_LABEL.good_enough}</strong> or a
                  note. &quot;{SIGNAL_COPY.approveSkip}&quot;
                </>
              ) : null}
            </li>
            <li>
              A longer plan, or one on an outside page, has <strong>{WORK_REVIEW_COPY.readThePlan}</strong> in place of Approve. It
              opens the plan&apos;s own page, where you read it whole and approve it.
            </li>
            <li>
              A decision it drafted shows its pick and why. Press the option you choose, or <strong>{WORK_REVIEW_COPY.dismiss}</strong>.
              Nothing is recorded on the task until you choose.
            </li>
            {workSignals ? (
              <li>
                A choice you already made in the chat says so, with the option you picked. Press{" "}
                <strong>{CHAT_CHOICE_COPY.record}</strong> to keep it as your decision, or choose another. Dismiss it, and the
                card says &quot;{CHAT_CHOICE_COPY.dismissed}&quot; An owner who sees it chooses as themselves.
              </li>
            ) : null}
            <li>
              A task it suggested has <strong>{WORK_REVIEW_COPY.addToWork}</strong>, <strong>{WORK_REVIEW_COPY.editThenAdd}</strong>{" "}
              and <strong>{WORK_REVIEW_COPY.dismiss}</strong>, as Vizzy&apos;s do.
            </li>
            <li>
              A key of yours with 7 days or fewer left says when it stops. Press <strong>{WORK_REVIEW_COPY.openWorkKeys}</strong>{" "}
              and make a new one before then.
            </li>
            <li>
              The hook that records your Claude Code chats needs updating when Work stops taking its transcripts, &quot;
              {hookAlertTitle("old_scan", "Laptop", "2 Dec")}&quot;, or when Work removed something it missed, &quot;
              {hookAlertTitle("caught", "Laptop", "2 Dec")}&quot;. Only you see it, for your own key. Run the line it shows in
              your own terminal on that computer, which installs the newest hook (
              <Open href="/help/work-keys#transcripts">Full transcripts</Open>).
            </li>
          </Steps>
          <P>
            Only the key&apos;s person and your organisation&apos;s owners see a card here, so the count beside Review can differ
            from one person to the next. Anyone else who sees the task can still decide on a plan from its own page. Suggestions
            and drafted decisions wait in the Review of the brand the key was made in.
          </P>
        </>
      ) : null}

      <H2 id="ai-lines">Approve AI lines</H2>
      <P>
        An email in a product journey can carry one personal line, written from that person&apos;s own results. Turn it on
        per email: on the journey&apos;s <strong>Content</strong> tab, set <strong>AI line</strong> to{" "}
        <strong>Reviewed</strong>. Numbers only ever come from your product&apos;s insight. The AI line can&apos;t add any.
      </P>
      <Steps>
        <li>
          In Review, start with <strong>AI lines for upcoming emails</strong>. It always comes first.
        </li>
        <li>
          Read the product&apos;s insight and the AI line after it. Press <strong>Preview</strong> to see the whole email.
        </li>
        <li>Edit the line or the subject if you need to.</li>
        <li>
          Press <strong>Approve</strong> (<strong>Save &amp; approve</strong> after an edit). Or choose{" "}
          <strong>Use standard version</strong> or <strong>Skip this email</strong>.
        </li>
      </Steps>
      <P>
        An approved line goes out only if the insight is still current and the line still passes the checks. Otherwise the
        standard version sends. If a line is marked <strong>backfill</strong>, nothing sends to that person unless you approve
        it or choose the standard version.
      </P>
      {linesTurnedDown ? (
        <P>
          When {LOOP_RULES.linesTurnedDown.down} of the last {LOOP_RULES.linesTurnedDown.of} AI lines your team decided for an email were
          swapped for the standard version or skipped, Review lists that email under <strong>{TURNED_DOWN_WORDS.section}</strong>. Press{" "}
          <strong>{TURNED_DOWN_WORDS.open}</strong> to reach its <strong>AI line</strong> on the Content tab, turn it off and publish the
          journey. Or press <strong>{TURNED_DOWN_WORDS.notNow}</strong>, and Review doesn&apos;t list it again for {LOOP_RULES.quietDays}{" "}
          days. The email keeps asking for lines until an admin publishes the journey with its AI line off. People already in the
          journey stay on their version, so lines for them can still come after that.
        </P>
      ) : null}

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>When everything is handled, Review says &quot;Nothing needs you right now.&quot;</li>
        <li>
          The count next to <strong>Review</strong> in the sidebar goes down.
        </li>
        <li>
          On the AI lines&apos; <strong>Decided</strong> tab, each line shows what happened, such as &quot;Sent with the AI
          line&quot;.
        </li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [
            "Nothing waiting. New lines appear about 12 hours before their email is due.",
            "Nothing to do yet. Lines only appear for emails with AI line set to Reviewed.",
          ],
          ["That one's too close to its send time", "The deadline has passed. That email goes out as the standard version."],
          ["no decision before the send", "Shown on the Decided tab. Nobody decided in time, so the standard version went out."],
          [
            "the product had no insight for this person",
            <>
              Your product sent no insight for them, so the standard version went out. Ask your developer, and see{" "}
              <Open href="/help/connect-your-product">Connect your product</Open>.
            </>,
          ],
          [
            "Your product's context endpoint keeps failing",
            "Open the product from Connection problems and fix the endpoint with your developer. Until then, AI lines fall back to the standard version.",
          ],
          ...(numbers
            ? ([
                ["Dismissed. It won't come back for 30 days.", "The suggestion left Review. If its numbers still say the same after 30 days, it can come back."],
                [
                  "That suggestion was decided already. Refresh Review to see what is waiting.",
                  "Someone on your team planned or dismissed it a moment ago. Refresh Review.",
                ],
                ["Choose the programme to write it in, or add one first.", "Press Plan an article again and choose a programme, or add one under Content first."],
                ["That suggestion couldn't be checked just now. Try again in a minute.", "A check behind it didn't answer for a moment. The suggestion is still there: press Plan an article again."],
              ] as Array<[string, string]>)
            : []),
          [
            "AI lines are switched off",
            "Whoever runs your YouGrow has switched AI lines off. Emails send as the standard version until they're back on.",
          ],
        ]}
      />

      <NextPage slug="review-and-approvals" />
    </article>
  );
}
