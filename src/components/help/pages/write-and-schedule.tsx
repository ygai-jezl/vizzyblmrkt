import type { ReactNode } from "react";
import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning } from "@/components/help/blocks";
import { isBrandNotesQuestionsUiEnabled, isBrandNotesRestUiEnabled, isBrandNotesUiEnabled, isNotesRemovedRestOn } from "@/lib/brandNotes/flags";
import { isSiteSignupsEnabled } from "@/lib/waitlist/siteFlags";
import { isBlogAiSummaryUiEnabled, isBlogBarEnabled, isBlogCitableEnabled, isBlogOutlineEnabled } from "@/lib/content/blog/flags";
import { OUTLINE_CHANGE, OUTLINE_MAKE, OUTLINE_MAKE_AGAIN, OUTLINE_STALE, OUTLINE_TITLE, OUTLINE_WITHOUT_IDEAS, OUTLINE_WRITE } from "@/lib/content/blog/outlineView";
import { BAR_TITLE } from "@/lib/competitors/barView";
import {
  isEditModeEnabled,
  isEditModeLearningFollowsVizzyEnabled,
  isEditModeVizzyEnabled,
  isEditModeVizzyLearningEnabled,
} from "@/lib/content/editor/flags";
import { isAiDraftKeptEnabled, isAiOriginalsEnabled, isAngleLearningOn, isApprovedExamplesEnabled } from "@/lib/content/create/flags";
import { isLearnFromPostEditsEnabled, isPostResultsEnabled } from "@/lib/distribute/flags";
import { LINKEDIN_MAX_CHARS } from "@/lib/distribute/preview/linkedin";
import { isLinkTagsEnabled } from "@/lib/linkTags/flags";
import { LINK_TAGS_WORDS } from "@/lib/linkTags/words";
import { isBrandResultEnabled } from "@/lib/results/flags";
import { RESULT_WORDS } from "@/lib/results/words";
import { publishesPages } from "@/lib/sites/built/hosts";
import { isSitesTagVerifyEnabled } from "@/lib/sites/flags";
import { isNewsletterMarkdownEmailUiEnabled } from "@/lib/email/flags";
import { isWhatsNewEnabled } from "@/lib/whatsNew/flags";
import { isOneNewsletterEnabled } from "@/lib/newsletter/flags";
import { POST_GAP_WORDS } from "@/lib/content/create/postGapWords";
import { isIdeaOfferEnabled } from "@/lib/ideas/flags";
import { CARD_WORDS, CREATE_WORDS, GENERATE_AGAIN_NOTE, ISSUE_GAP_WORDS, ISSUES_WORDS, LAUNCH_WORDS, SECTION_WORDS, SETTINGS_WORDS, THIS_WEEK_WORDS, issueSendError, newsletterError } from "@/lib/newsletter/words";
import { broadcastErrorText } from "@/lib/email/broadcastErrors";
import { WHATS_NEW_WORDS } from "@/lib/whatsNew/words";
import { isSignalsDataForSeoEnabled } from "@/lib/signals/flags";
import { isAutopilotEnabled } from "@/lib/autopilot/flags";
import { isBlogDatesUiEnabled, isBlogFreshnessUiEnabled, isBlogLiveWatchEnabled, isBlogRefreshUiEnabled, isRefreshReasonLearningEnabled, isRefreshTheirPointsEnabled } from "@/lib/brandMap/flags";
import { isConnectorSignalsEnabled } from "@/lib/connectors/flags";
import { isCompetitorCoverageEnabled } from "@/lib/competitors/flags";
import { isPublisherRefreshEnabled, isPublisherSourcesEnabled } from "@/lib/publishers/flags";
import { NEWER_SOURCE_EXAMPLE, newerSourceDetail } from "@/lib/content/blog/newerSourceReason";
import { isBrandFiguresEnabled } from "@/lib/brandFigures/flags";
import { KEPT_APPLIED_SAID, KIND_SAID, NOTHING_FITS_SAID } from "@/lib/content/blog/refreshWords";
import { PRESS_LEFT_OUT_TITLE, PRESS_SOURCES_TITLE, PRESS_TITLE, READ_FIGURE_FOUND, leftOutLine, leftOutMoreLine, pressBadge } from "@/lib/publishers/pressWords";
import { MAX_PRESS_LEFT_OUT, MAX_PRESS_PER_PAGE, MAX_PRESS_SOURCES } from "@/lib/types/contentPlan";
import { REASON_NAMES, REASON_WORDS } from "@/lib/content/blog/refreshReasonWords";
import { LOOP_RULES } from "@/lib/loops/registry";
import { REFRESH_DUE_REASONS } from "@/lib/types/articleRefresh";
import { ANGLE_CARD_TITLE, ANGLE_KEEP } from "@/lib/loops/editLoops/angleWords";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { ideaWord } from "@/lib/nav/terms";
import { isMailchimpConnectEnabled } from "@/lib/mailchimp/flags";
import { isRuleResultsKeptEnabled } from "@/lib/loops/picks/flags";
import { isUsageMeterUiEnabled } from "@/lib/plans/flags";
import { isCarouselsEnabled } from "@/lib/carousel/flags";
import { isPressReleasesEnabled } from "@/lib/pressReleases/flags";
import { PRESS_RELEASE } from "@/lib/pressReleases/kind";
import { OWN_POST } from "@/lib/content/create/ownPost";
import { WEB_SEARCH_LIMIT_MESSAGE } from "@/lib/plans/resources";

/** The reasons the Refresh clock may ask about, in its own words: "losing clicks, old figures, a competitor's new points and a newer source". */
const REASONS_ASKED = REFRESH_DUE_REASONS.map((r) => REASON_NAMES[r].charAt(0).toLowerCase() + REASON_NAMES[r].slice(1)).join(", ").replace(/, ([^,]*)$/, " and $1");

/**
 * The How to drawer passes the server's switches (connectorSignals, ideaWords): it can't read them
 * itself. With ideas in the words a launch is called an idea; "about our launch" is the general
 * sense and stays. With angle learning on (ANGLE_LEARNING_ENABLED, Work task 54, `angleLearning`) it
 * says what is learned from the angles a team turns down or changes in the Create wizard, and with
 * notes taken out resting (NOTES_REMOVED_REST_ENABLED, `notesRemovedRest`) that those rest too.
 * With Your figures (BRAND_FIGURES_ENABLED, `brandFigures`) it says how an article states a number the
 * brand approved, and what a check and a refresh review do with it. With results kept
 * (RULE_RESULTS_KEPT_ENABLED, Work task 53, `resultsKept`) it says what is kept of each article's results,
 * and with reasons a brand may move (REFRESH_REASON_LEARNING_ENABLED, `refreshReasons`) when one is
 * offered as look soon and what that changes.
 * With link tags (LINK_TAGS_ENABLED, `linkTags`) it says how to see which posts and emails bring people
 * in, and where the box is while a brand picks its one number (BRAND_RESULT_ENABLED, `brandResult`).
 * With carousels (CAROUSELS_ENABLED, Work task 90, `carousels`) it says that a LinkedIn post can stand on
 * its own, and points to Make a carousel. With press releases (PRESS_RELEASES_ENABLED, Work task 116,
 * `pressReleases`) it says where one starts, and points to Write a press release.
 */
export default function WriteAndScheduleHelp({
  connectorSignals = isConnectorSignalsEnabled(),
  ideaWords = isIdeaWordsEnabled(),
  angleLearning = isAngleLearningOn(),
  notesRemovedRest = isNotesRemovedRestOn(),
  mailchimpConnect = isMailchimpConnectEnabled(),
  brandFigures = isBrandFiguresEnabled(),
  resultsKept = isRuleResultsKeptEnabled(),
  refreshReasons = isRefreshReasonLearningEnabled(),
  linkTags = isLinkTagsEnabled(),
  brandResult = isBrandResultEnabled(),
  carousels = isCarouselsEnabled(),
  pressReleases = isPressReleasesEnabled(),
}: HelpBodyProps = {}) {
  const w = ideaWord(ideaWords);
  return (
    <article>
      <H1>Write and schedule</H1>
      <Lead>Draft posts, articles and newsletters with Vizzy, then put them on your calendar.</Lead>
      <Meta items={["About 15 minutes for your first draft", "Anyone on your team", "Every week"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              A programme with knowledge (<Open href="/help/programmes-and-knowledge">Programmes and knowledge</Open>)
            </li>
            <li>
              LinkedIn or X connected, to post (<Open href="/help/connected-accounts#social">Connected accounts</Open>)
            </li>
            <li>
              {ideaWords ? "A waitlist" : "A launch"}, for the newsletter (
              <Open href="/help/launch-and-waitlist">{w.One} and waitlist</Open>)
            </li>
          </>
        }
        unlocks={
          <>
            <li>Posts that go out on LinkedIn or X at the time you pick</li>
            <li>A weekly newsletter to your waitlist</li>
          </>
        }
      />

      <Warning>
        Connect LinkedIn or X before you schedule. YouGrow won&apos;t schedule a post until the account it goes out from is
        connected.
      </Warning>

      <H2 id="scrapbook">Save clippings in the Scrapbook</H2>
      <P>
        The Scrapbook keeps posts you admire, links, screenshots and quick thoughts, so you can write from them later. Each one
        is a clipping.
      </P>
      <Steps>
        <li>
          Open your programme, then <strong>Scrapbook</strong>.
        </li>
        <li>
          Paste a link, paste the text or jot a thought, or press <strong>Add screenshot</strong>. Any one of them is enough.
        </li>
        <li>
          Press <strong>Save clipping</strong>. It shows below, with where it came from: a site, a screenshot or text.
        </li>
        <li>
          To reuse its shape, press <strong>Templatize</strong>. Vizzy turns it into a template on the{" "}
          <strong>Templates</strong> tab, and the clipping then shows <strong>View template</strong>.
        </li>
        <li>
          To remove a clipping, press <strong>Delete</strong>.
        </li>
      </Steps>
      <P>
        YouGrow can&apos;t read pages on LinkedIn, X, Instagram, Facebook, Threads, TikTok or YouTube from the link alone. For
        those, paste the text or add a screenshot too, so the template comes out right.
      </P>

      <H2 id="write">Write a draft</H2>
      <Steps>
        <li>
          Open your programme, then <strong>Drafts</strong>. If the wizard isn&apos;t open, press <strong>+ New workflow</strong>.
        </li>
        <li>
          <strong>Strategy</strong>: type a <strong>Workflow name</strong> and pick an <strong>Objective</strong>. Press{" "}
          <strong>Next</strong>.
        </li>
        <li>
          <strong>Scope</strong>: pick your <strong>Authority topics</strong> and write the <strong>Spark</strong>, the point
          you want to make. Press <strong>Next</strong>.
        </li>
        <li>
          <strong>Knowledge</strong>: leave <strong>Global</strong> to use all of the programme&apos;s knowledge. Press{" "}
          <strong>Next</strong>.
        </li>
        <li>
          <strong>Topology</strong>: choose a <strong>Hub channel</strong> (Newsletter or Blog) and the{" "}
          <strong>Spoke channels</strong> to post on. Press <strong>Build workflow</strong>.
        </li>
        <li>
          On the canvas, press <strong>Generate hub</strong>. Click the hub, read it, then press <strong>Approve</strong>.
        </li>
        <li>
          Press <strong>Generate spokes &amp; promos</strong>. Read each one and approve the ones you&apos;ll use. Set the
          hub&apos;s web address first if you want them to link to it. Written before that, they have no link, and the canvas
          says so.
        </li>
      </Steps>
      {carousels ? (
        <P>
          To write one post with nothing round it, pick <strong>{OWN_POST}</strong> as the <strong>Hub channel</strong>. Any LinkedIn post can
          have slides too: see <Open href="/help/make-a-carousel">Make a carousel</Open>.
        </P>
      ) : null}
      {pressReleases ? (
        <P>
          To tell the press your news, pick <strong>{PRESS_RELEASE}</strong> as the <strong>Hub channel</strong>. It is written and approved on a page
          of its own: see <Open href="/help/write-a-press-release">Write a press release</Open>.
        </P>
      ) : null}
      {isOneNewsletterEnabled() ? (
        <P>
          Newsletter issues are written in <Open href="/help/write-and-schedule#your-newsletter">your newsletter</Open>. In any other
          programme the <strong>Hub channel</strong> offers <strong>{CREATE_WORDS.blogHub} (SEO/GEO)</strong> and says, with your
          newsletter&apos;s name: &quot;{CREATE_WORDS.elsewhere("Acme weekly")}&quot; In the newsletter itself, the sections come from
          its Settings, so there&apos;s nothing to pick.
        </P>
      ) : isWhatsNewEnabled() ? (
        <P>
          For a <strong>Newsletter</strong> hub, pick a product under <strong>{WHATS_NEW_WORDS.fromProduct}</strong> to start it
          with that product&apos;s approved What&apos;s new section. See{" "}
          <Open href="/help/whats-new-from-pull-requests#newsletter">What&apos;s new from pull requests</Open>.
        </P>
      ) : null}
      <P>
        For a <strong>Blog (SEO/GEO)</strong> hub, <strong>Generate hub</strong> first researches what buyers ask on the web
        and in your cite sources, then writes the article and checks its facts. A statement your material doesn&apos;t
        support is reworded or taken out, with any table left without rows, and{" "}
        <strong>Changed by the fact check</strong> lists each one. It leaves out any figure from two or more
        years ago, so a new article doesn&apos;t start out due a refresh. It follows your brand map once the map is saved.
        Under <strong>Export</strong>, press <strong>Copy Markdown</strong> or <strong>Copy HTML</strong> to put it on
        your site.
      </P>
      {isCompetitorCoverageEnabled() ? (
        <P>
          When your brand reads its competitors&apos; articles (<Open href="/help/your-brand#competitor-articles">Your brand</Open>), a
          blog article&apos;s brief has a <strong>What they cover</strong> section after research. It lists the points their
          articles on its question make, in our own words, with who makes each; <strong>Nobody answers</strong>, the
          article&apos;s questions none of their articles answer; and <strong>Their pages to beat</strong>, with links. Research
          asks the questions those points raise, and the writer covers the points that matter to your reader in its own words
          and goes further with your own proof. It never copies their words or uses their numbers. After each draft the section
          says how many of their points the article covers, such as <strong>You cover 6 of 8 of their points</strong>, with ✓
          beside each point covered and ○ beside each one missing. An article of theirs read before we kept points shows its
          headings instead, for you only: the writer never sees them.
        </P>
      ) : null}
      {isBlogBarEnabled() ? (
        <P>
          Above it, <strong>{BAR_TITLE}</strong> says how deep their articles on the question go, such as{" "}
          <strong>5 to 7 sections, 1,100 to 1,600 words</strong>, what they argue, and what evidence they use, all in our own
          words with no figures or names. The writer is told to go at least as deep where your reader needs it and to back what
          it says with stronger evidence from your own proof. It never states their counts. When research can&apos;t work it out
          in time, the brief has no bar and the article is written as before.
        </P>
      ) : null}
      {isPublisherSourcesEnabled() ? (
        <P>
          When your brand reads the articles of the publishers it watches (<Open href="/help/your-brand#publishers">Your brand</Open>),
          a blog article&apos;s brief has a <strong>{PRESS_TITLE}</strong> section after research. It lists the points their
          articles on its question make, in our own words, with who makes each, and their articles, with links. Under{" "}
          <strong>{PRESS_SOURCES_TITLE}</strong> are the figures your article may use, each cited to its original: the
          publication&apos;s own research, or the page it took the figure from once we read that page and found the figure on it,
          marked <strong>{READ_FIGURE_FOUND}</strong>. The writer covers the points that matter to your reader in its own words
          and cites only those sources, with their links. Google, Microsoft and Apple&apos;s own docs, help and news pages can be
          an original, but never their search results, app stores or pages anyone can write. A figure whose original is a
          competitor or a big platform, such as a video site, a forum or a social network, one that names a competitor as the research behind it, or one that isn&apos;t on the page it came from, is listed under <strong>{PRESS_LEFT_OUT_TITLE}</strong> with why, such as{" "}
          <strong>{leftOutLine({ figure: "20%", via: "Runners Weekly", domain: "heelclinic.example", reason: "competitor", name: "Heel Clinic" })}</strong>{" "}
          So is a figure the article doesn&apos;t need: once it has {MAX_PRESS_SOURCES} sources from the press, or {MAX_PRESS_PER_PAGE} from
          one page. Past {MAX_PRESS_LEFT_OUT} figures, the list says how many more, such as <strong>{leftOutMoreLine(3)}</strong>{" "}
          After each draft the section says how many of the press&apos;s points the article covers, such as{" "}
          <strong>{pressBadge(5, 4, "checked")}</strong>, with ✓ and ○ beside each point.
        </P>
      ) : null}
      {isApprovedExamplesEnabled() ? (
        <P>
          Each newsletter, blog article and workflow email you approve becomes an example of your own writing. When Vizzy
          writes your next newsletter or workflow email, or a blog hub{isBlogCitableEnabled() ? " from a template" : ""}, it
          follows the nearest examples of the same kind for voice, shape and length, without copying their words, facts or
          links.{isBlogLiveWatchEnabled() ? " A blog article found live on your site counts as approved too." : null} YouGrow
          keeps the newest 20 of each kind, takes out email addresses, handles and phone numbers, and keeps merge values such
          as <code>{"{{first_name}}"}</code> as they are, never a reader&apos;s name. Deleting a piece, its workflow or its
          programme removes its examples.
          {isAiOriginalsEnabled() ? <> Vizzy can tell you which examples a draft followed: ask &quot;what did you base this on?&quot;</> : null}
        </P>
      ) : null}
      {connectorSignals ? (
        <P>
          From <Open href="/help/review-and-approvals#numbers">Review</Open>, <strong>Plan an article</strong> on a suggestion
          your numbers made opens the wizard with a line such as &quot;Writing next from your numbers: fewer Google clicks to
          /pricing.&quot; and its page or search as the <strong>Workflow name</strong>. For a page losing clicks, its address is
          filled in as the <strong>Hub URL</strong>; for a question on your brand map, the wizard starts from that question.
        </P>
      ) : null}
      {isEditModeEnabled() ? (
        <P>
          To edit an article or a newsletter the way readers will see it, click the hub and press <strong>Edit mode</strong>{" "}
          beside <strong>Final copy</strong>. Headings, bold, lists, links, tables and boxes such as <strong>Key facts</strong>{" "}
          look as they will on the page, with the article&apos;s checks and an outline beside the text. Press{" "}
          <strong>Save</strong> when you&apos;re done. What&apos;s saved is still Markdown, so <strong>Copy Markdown</strong>, the
          checks and Vizzy work as before, and <strong>Markdown</strong> at the top shows the text itself. Changes you
          haven&apos;t saved stay in this browser until you close the tab, and Edit mode offers them back when you open it again.
        </P>
      ) : null}
      {isEditModeEnabled() && isEditModeVizzyEnabled() ? (
        <P>
          In Edit mode, the <strong>Vizzy</strong> tab beside <strong>Checks</strong> changes the text for you. Select some words
          and press <strong>Ask Vizzy</strong>, or one of <strong>Shorter</strong>, <strong>Plainer</strong> and{" "}
          <strong>Fix grammar</strong>, and say what you want, such as &quot;make this less salesy&quot;. With nothing selected,
          Vizzy edits across the whole piece, such as &quot;use UK spelling&quot;. Each change shows in the text in green with{" "}
          <strong>Keep</strong> and <strong>Undo</strong>, and <strong>Show before</strong> shows what was there. Typing inside a
          change keeps it as yours. Nothing is saved until you press <strong>Save</strong>, which keeps any change you
          haven&apos;t kept or undone. Vizzy follows your brand voice and keeps links and merge values as they are.
        </P>
      ) : null}
      {isEditModeEnabled() && isEditModeVizzyLearningEnabled() ? (
        <P>
          Vizzy also learns how you like your edits from the changes you keep and undo, such as short intros or UK spelling, and
          uses that next time. <strong>What Vizzy remembers about how you edit</strong> on the Vizzy tab lists it. Only you see
          it, in this brand. <strong>Forget</strong> removes one, <strong>Forget everything</strong> removes them all, and
          clearing <strong>Learn from my edits</strong> stops Vizzy learning from them or using them. To learn, Vizzy sends what
          you asked and the words that changed, never the whole article, to Agent Platform Memory Bank in this copy of
          YouGrow&apos;s Google Cloud project. Anything not used for 6 months is forgotten. An admin can press{" "}
          <strong>Add to brand voice</strong> to make one a rule for the whole team in Brand kit.
        </P>
      ) : null}
      {isEditModeEnabled() && isEditModeLearningFollowsVizzyEnabled() ? (
        <P>
          On this copy, learning from your edits in Edit mode comes with Vizzy in Edit mode when your brand keeps its data in
          the region where Vizzy runs. A brand that keeps its data in another region learns from edits only when Vizzy
          learning from edits is in its plan or granted to it. Learning from LinkedIn and X posts always needs Vizzy learning
          from edits in your plan or granted to your brand.
        </P>
      ) : null}
      {isBlogAiSummaryUiEnabled() ? (
        <P>
          Once the article is approved and has its address (the <strong>Hub URL</strong> when you start the draft, or{" "}
          <strong>Article address</strong> on the hub where it shows), <strong>Summarize with AI</strong> under{" "}
          <strong>Export</strong> gives
          links that open ChatGPT, Claude, Perplexity and Google AI Mode with a prompt to summarize the article and cite your
          brand. The prompt is written from the article&apos;s title and its first sections. Press{" "}
          <strong>Copy buttons HTML</strong> or <strong>Copy links Markdown</strong> and paste them near the top or the end of
          the article on your site. Editing the article takes its approval away, so approve it again for links that match.
          Gemini isn&apos;t there yet, because its app can&apos;t take a prompt from a link.
        </P>
      ) : null}
      {isBrandNotesUiEnabled() ? (
        <P>
          Blog articles are written the way a practitioner writes: the answer first, the trade-offs and the common mistakes,
          and your brand kept to the margins. In the hub&apos;s <strong>Brief</strong>, <strong>What we&apos;ve seen</strong>{" "}
          shows the notes from <Open href="/help/your-brand#seen">your team&apos;s experience</Open> that fit the
          article&apos;s question; remove any that don&apos;t belong.{" "}
          {isBrandNotesQuestionsUiEnabled() ? (
            <>
              {isBrandNotesRestUiEnabled() ? (
                <>
                  A note another article used lately{notesRemovedRest ? `, or your team took out of ${LOOP_RULES.noteTakenOut},` : ""} rests:
                  it is listed apart with the reason, and <strong>Use anyway</strong> adds it. Every article also asks your team three new questions, so each one can say something your other
                  articles don&apos;t.
                </>
              ) : (
                <>When nothing fits, it asks your team up to three questions.</>
              )}{" "}
              Press <strong>+</strong> beside one to answer it in its own box. The answer saves as you type: once it says <strong>Saved to What we&apos;ve seen</strong>, it is one of
              your team&apos;s notes. Every question is kept on What we&apos;ve seen too, answered or not, linked to the article,
              so another article that needs the same answer can ask it again.
            </>
          ) : (
            <>When nothing fits, answer one of the questions it suggests and the article can speak from experience.</>
          )}{" "}
          Under <strong>Publisher</strong>, add the author&apos;s role and a short bio for the byline and the author box at the
          end.
        </P>
      ) : null}
      {isAutopilotEnabled() ? (
        <P>
          A workflow the autopilot is writing says <strong>Autopilot is writing this workflow</strong> at the top. Edits
          don&apos;t save until it finishes; press <strong>Take over</strong> to stop it and carry on yourself (
          <Open href="/help/brand-map#autopilot">Autopilot</Open>).
        </P>
      ) : null}
      {isSignalsDataForSeoEnabled() ? (
        <>
          <H2 id="get-from-google">Get from Google</H2>
          <P>
            <strong>Get from Google</strong> under <strong>What buyers ask</strong>, when you create a blog and later in the
            blog hub&apos;s <strong>Brief</strong>, looks the article&apos;s question up on Google for you. Gemini checks each
            thing Google shows (People also ask, and what else people search for) against the article and your brand map,
            and only what fits is added. Under the button, <strong>What was left out, and why</strong> lists the rest: off
            topic, or for another article. It only adds lines, so what you typed stays. Research reads them as leads, like
            anything else you paste there.
          </P>
          <P>
            It searches your brand&apos;s Google market: an admin picks the country and language under{" "}
            <strong>Google market</strong> in <Open href="/admin/account/settings">Settings › General</Open> (United States,
            English until then). An answer usually comes within a minute. A question looked up in the last 90 days is used
            again without counting. Each brand has a number of lookups a month, shown under the button.
          </P>
        </>
      ) : null}
      <P>
        You can also ask Vizzy. Press <strong>Ask Vizzy</strong> in the sidebar and say what you want, such as &quot;Draft a
        LinkedIn series about our launch&quot;. Vizzy only drafts. You approve, schedule and publish.
      </P>

      {angleLearning ? <AnglesLearned /> : null}

      {isBlogOutlineEnabled() ? (
        <>
          <H2 id="outline">{OUTLINE_TITLE}</H2>
          <P>
            Before a blog article is written, YouGrow plans it. <strong>{OUTLINE_TITLE}</strong> on the blog hub&apos;s{" "}
            <strong>Brief</strong> says what the article argues, its format, such as a comparison or a how to, and its sections
            in order. Under each section you see what backs it: your sources, your own proof or what your team has seen.{" "}
            <strong>Missing figure</strong> marks a claim that needs a number and has none behind it, and{" "}
            <strong>Would make it stronger</strong> lists the figures worth adding. The article doesn&apos;t
            wait for them.
          </P>
          <P>
            Press <strong>{OUTLINE_MAKE}</strong> to see it first, or just generate the article: when it has no outline yet,
            one is made on the way. Then press <strong>{OUTLINE_WRITE}</strong>, or <strong>{OUTLINE_CHANGE}</strong> to
            reword what it argues, pick another format, and add, move or remove sections. An outline your team changed stays
            as you left it until you press <strong>{OUTLINE_MAKE_AGAIN}</strong>. One YouGrow made is made again after new
            research, and the box says so: &quot;{OUTLINE_STALE}&quot;
          </P>
          <P>
            When an outline can&apos;t be made in time, the article is written as before. An article that fills a template has
            none, since the template sets its sections.
            {isAutopilotEnabled() ? " The autopilot makes its own outline before it writes, and leaves one your team changed alone." : null}{" "}
            Outlines come with some plans: when yours doesn&apos;t have them, the box isn&apos;t shown.
          </P>
        </>
      ) : null}

      {brandFigures ? (
        <>
          <H2 id="your-figures">Your own figures in an article</H2>
          <P>
            A blog article can state numbers from your own product, once an admin approves them on its{" "}
            <Open href="/help/connect-your-product#figures">What we can say</Open> tab. The writer picks the ones that back what
            the article says, and may use none. It never sees the number: YouGrow puts in the one you approved, with a note that
            says whose data it is and for when, such as &quot;140 clinics took a booking in November 2026 (Acme&apos;s own
            data).&quot; A share also says how many people it is out of.
          </P>
          <UL>
            <li>Numbers from your product don&apos;t go in the Proof box. Approve them on the tab instead.</li>
            <li>
              <strong>Check facts</strong> knows a figure you approved, where YouGrow put it. Change the number by hand, or type
              the same number about something else, and it becomes one to check, like any other.
            </li>
            <li>
              The page title, the address and the cover image never carry one of your figures: they can&apos;t say whose number it
              is, and they stay as they are when it changes.
            </li>
            <li>
              Articles that fill a template, posts and emails aren&apos;t given them. A post made from an article can repeat one the
              article states, so check your posts when you withdraw a figure.
            </li>
            {isBlogRefreshUiEnabled() ? (
              <li>
                A <Open href="#refresh">refresh review</Open> looks at each one the article states.{" "}
                <strong>{KIND_SAID.own_newer}</strong> swaps in a newer month your team approved, and{" "}
                <strong>{KIND_SAID.own_withdrawn}</strong> takes out one they withdrew. Each changes every sentence and table row
                YouGrow put the figure in, all together, and nothing changes until you apply. Two figures of one month said side by
                side change together too, so approve a newer month of both. For one taken out, the change shows how the words beside it read without it.
              </li>
            ) : null}
            {isBlogRefreshUiEnabled() ? (
              <li>
                If you have edited one of those sentences since, the old month is still named close by in other words, or the change
                wouldn&apos;t read well, the review names the figure for you to change yourself, and waits in{" "}
                <Open href="/admin/approvals">Review</Open>. Change it in the article, then press <strong>Done</strong>. Once you
                have put the newer number in by hand, the next review counts it as done.
              </li>
            ) : null}
          </UL>
        </>
      ) : null}

      {isBlogLiveWatchEnabled() ? (
        <>
          <H2 id="live">Check it&apos;s live</H2>
          <P>
            Once you know where a blog article will live, put its address under <strong>Article address</strong> on the hub.
            YouGrow opens the page and looks for the article&apos;s text there, so it finds the article even when your site
            gives the page its own title. It checks as soon as you save the address, then every few hours for two weeks.
          </P>
          <P>
            Or leave the address empty. YouGrow reads your site&apos;s sitemap every few hours while articles are waiting to go
            up. It opens new pages whose address shares the article&apos;s words, and when most of the article&apos;s text is
            on one, it saves that address for you. Your site is the <strong>Site</strong> on your{" "}
            <Open href="/help/brand-map">brand map</Open>, or your brand&apos;s domain.
          </P>
          <P>
            An article found live is approved, as if you had pressed <strong>Approve</strong>: your brand map counts its
            question as answered and its rows leave Review. <strong>Check it&apos;s live</strong> checks straight away.{" "}
            <strong>It&apos;s live</strong> is for a site that turns the check away, and approves it too.{" "}
            <strong>Not live</strong> takes the live mark away and keeps the approval.
          </P>
        </>
      ) : null}

      {isBlogDatesUiEnabled() ? (
        <>
          <H2 id="dates">Article dates</H2>
          <P>
            A blog article shows two dates under its title: <strong>Published</strong>, the day the page went up, and{" "}
            <strong>Updated</strong>, the day it last changed for real. Copy Markdown, Copy HTML and the markup carry the same
            dates, and the markup adds the time in your brand&apos;s time zone, as Google asks.
          </P>
          <P>
            Published comes from your page&apos;s own date when it shows one. Otherwise it is the day YouGrow first saw the
            article live, or the day you give with <strong>It&apos;s live</strong>. Until the article is live, the date line
            says today, the day you copy it.
          </P>
          <P>
            Updated moves only for a real change, never to make a page look new. When your page carries its own updated
            date, a later day shows here too.
          </P>
          <P>
            Set your time zone in <Open href="/admin/account/settings">Settings › General</Open>. Until you do, dates are in
            UTC.
          </P>
        </>
      ) : null}

      {isBlogFreshnessUiEnabled() ? (
        <>
          <H2 id="freshness">Article freshness</H2>
          <P>
            Once a blog article is live, YouGrow looks at it once a day and gives it one of three states:{" "}
            <strong>Fresh</strong>, <strong>Review soon</strong> or <strong>Due a refresh</strong>. The{" "}
            <strong>Freshness</strong> card on the article&apos;s hub says which, and why.
          </P>
          <P>
            Each live article has a clock of 20, 30 or 45 days, counted from the day it went live, was last updated or was last
            checked. YouGrow spreads new articles across the three clocks, so you learn which works for your brand. To use one
            clock for every article, an admin chooses it under <strong>Refresh clock</strong> on{" "}
            <Open href="/admin/brand-kit/map">Brand › Brand map</Open>.
          </P>
          <P>
            An article is due a refresh when it passes its clock, or sooner for a strong reason: fewer Google clicks to its page,
            a link that no longer opens, or a figure it states from two or more years ago. Review soon means it is within 5 days
            of its clock, or has a weaker reason: it sits just off Google&apos;s first page, it cites old sources, its subject has
            new questions that no live page answers, or your page shows no date. The year in a citation is when its source was
            published, so it counts as an old source, not an old figure. For an article&apos;s first 14 days live, and for 14
            days after an update, old figures and old sources don&apos;t count yet.
          </P>
          {isRefreshTheirPointsEnabled() ? (
            <P>
              When your brand reads its competitors&apos; articles (
              <Open href="/help/your-brand#competitor-articles">Your brand</Open>), a competitor publishing on a question one of
              your live articles answers is a strong reason too, when their article covers 2 or more points yours doesn&apos;t.
              The reason says who published, when, and which points, such as &quot;Heel Clinic published on this on 26 Nov and
              covers 2 points yours doesn&apos;t: warm up before deep squats; when a click comes with swelling&quot;. YouGrow
              looks once a day at up to 5 of their new articles, compares their points with your article&apos;s own copy by
              meaning, and raises each of their articles once. Their articles published before this was turned on, or while it
              was off, never count.
              Checking the article, or updating it, lets the reason go.
            </P>
          ) : null}
          {isPublisherRefreshEnabled() ? (
            <P>
              When your brand reads the articles of the publishers it watches (
              <Open href="/help/your-brand#publishers">Your brand</Open>), a newer source is a strong reason too: a
              publication reports a figure on a question one of your live articles answers, from a source with a later year
              than any your article cites, or, when none of them gives a year, than the year it was last updated. The
              figure&apos;s year is the latest one its own sentence names up to its source&apos;s year (a year it looks
              ahead to, such as &quot;by 2030&quot;, doesn&apos;t count), else its source&apos;s, and a publication&apos;s
              own research counts only when its article gives a date. YouGrow checks it the way it checks the press&apos;s
              figures for a brief: the original page, read with the figure found on it, or the publication&apos;s own
              research, and never a competitor&apos;s page or a big platform. A source your article already cites never
              counts. The reason quotes the original, such as <strong>{newerSourceDetail(NEWER_SOURCE_EXAMPLE)}</strong>{" "}
              YouGrow looks once a day at up to 5 of their articles published since its last look, or up to 8 days before
              it, as some are found late, and checks each one once. A page that can&apos;t be read just then is tried again
              on a later day, 3 times at most. The first look after this is turned on only notes the day, and so does the
              first look after it was off for more than 2 days: what they published before then never counts. Checking the
              article, or updating it, lets the reason go.
            </P>
          ) : null}
          <P>
            Due articles show in <Open href="/admin/approvals">Review</Open> under <strong>Articles due a refresh</strong>, and
            with a pill in the programme&apos;s list of articles. Next up can offer one as a pick, and a Search Console
            suggestion about one of your live articles says <strong>Refresh this article</strong>. Vizzy can list them too: ask
            &quot;which articles need refreshing?&quot;
          </P>
          <P>
            Looked, and nothing needs to change? Press <strong>Checked, nothing to change</strong> on the Freshness card. The
            clock starts again from today, and Updated stays as it is, because the page didn&apos;t change. What you checked
            stays checked: the same old figure, link or source doesn&apos;t make the article due again, only one you
            haven&apos;t seen. A drop in clicks, or a page a refresh could lift onto page one, is left for 28 days, so the next
            look has new numbers. A refresh review settles them the same way.
          </P>
          {refreshReasons ? (
            <P>
              When {LOOP_RULES.reasonNothing.nothing} of the last {LOOP_RULES.reasonNothing.of} articles due for the same reason needed no
              change, <strong>Refresh clock</strong> on <Open href="/admin/brand-kit/map">Brand › Brand map</Open> asks an admin to{" "}
              <strong>{REASON_WORDS.move}</strong>. It asks about four reasons: {REASONS_ASKED}. From the next daily look, a reason moved
              there only asks for a look soon, so an article with another strong reason, or past its clock, is still due. A link that no
              longer opens is always due now. <strong>{REASON_WORDS.keep}</strong> leaves it, and YouGrow won&apos;t ask again until your
              team has answered {LOOP_RULES.offerRest} more. An admin can move a reason back there at any time.
            </P>
          ) : null}
          {resultsKept ? (
            <>
              <H2 id="results">What each article got from Google</H2>
              <P>
                When Search Console is connected and shared with your team and with Vizzy, YouGrow adds up the clicks,
                impressions and average position each live article got: days 1 to 28 after it went live, days 29 to 56, and
                days 57 to 90. It starts again from the day your page shows a refresh. Each part is added up a few days after
                it ends, once Google&apos;s numbers are final. Beside them it keeps whether the idea came from Next up, a
                suggestion, the autopilot or a person.
              </P>
              <P>
                Search Console&apos;s days are kept for 90 days, so for an article that is already live it adds up what is
                still there. It says how many days it had, and on how many of them the page was left out because only the
                busiest 500 are kept. A missing day is never counted as zero. If your page is in none of those days, its numbers
                show as not known: the property you connected may not be the one that reads it.
              </P>
              <P>
                To see them, ask Vizzy &quot;what did our latest articles get from Google?&quot; They say what happened, not
                why. They go when you delete the article or its programme, or when Search Console is disconnected or its property changed.
              </P>
            </>
          ) : null}
        </>
      ) : null}

      {isBlogRefreshUiEnabled() ? (
        <>
          <H2 id="refresh">Refresh an article</H2>
          <P>
            On a live article, press <strong>Review for refresh</strong> on its hub. A review takes a few minutes. It moves on
            while the article is open, and on its own in the background. It:
          </P>
          <Steps>
            <li>reads the article, and opens every source it cites again, to find pages that are gone, moved or no longer show their figure;</li>
            <li>looks for newer research on the article&apos;s subject, without changing its brief;</li>
            <li>
              reads the open questions on that subject on your brand map, your own material, What we&apos;ve seen, and the Google
              searches that land on the page. Those searches are read only when Search Console is connected and shared with your
              team and with Vizzy.
            </li>
          </Steps>
          <P>
            It then proposes up to 8 changes, each with the evidence behind it: a newer figure, a section that answers a search
            or a question, a correction about your product, a note from your team, or a dead or moved link. YouGrow checks every
            change before you see it: the words it replaces are in the article exactly, every figure and link it adds comes from
            its evidence, and it keeps to your house style. Nothing changes until you apply.
          </P>
          {isRefreshTheirPointsEnabled() ? (
            <P>
              It also weighs the points competitors&apos; articles on the question make that your article doesn&apos;t cover,
              checked against the article as it is now, and names who makes each. A change standing on one covers it in your own
              words: it never takes their wording, a figure from them, their name or a link to their page.
            </P>
          ) : null}
          {isPublisherRefreshEnabled() ? (
            <P>
              It also weighs newer sources the press led to: the one that made the article due, and those its look for newer
              research finds in what the publishers you watch reported, each the original, checked, and newer than the
              sources your article cites. A change standing on one updates the figure and cites the original, never the
              publication that reported it. Apply adds that source to the article&apos;s brief, so the fact check keeps its
              link.
            </P>
          ) : null}
          <P>
            Tick the changes you want and press <strong>Apply</strong>. YouGrow keeps the copy as it was as a version, makes the
            changes, and sends the article back to you to approve. The fact check then runs on the new copy, as{" "}
            <strong>Check facts</strong> does, and its note shows under the article. A change to the words is a real
            update: Updated becomes today and Published stays. Link fixes alone leave Updated as it is, as Google asks. Copy the
            article again and republish it: until your page shows the new date, the Freshness card says so.
          </P>
          <P>
            The applied copy is never saved over by a page that didn&apos;t see it: one that lost its connection while you
            applied, or the same article open in another tab. Its next save keeps the applied copy, and the page says{" "}
            &quot;{KEPT_APPLIED_SAID}&quot;
          </P>
          <P>
            None of them right? Press <strong>Dismiss them all</strong>. None of them is proposed again for this article, and its
            clock starts again.
          </P>
          <P>
            With the autopilot in Draft mode, a refresh that Next up picks starts a review on its own, and the review waits in{" "}
            <Open href="/admin/approvals">Review</Open> as <strong>Refresh ready</strong>. The autopilot never applies a change.
            Vizzy can run a review too: ask &quot;review our share of voice article&quot;. Reviews count against your plan&apos;s
            refresh reviews each month: 20, unless your plan says otherwise.
          </P>

          <H2 id="versions">Versions</H2>
          <P>
            YouGrow keeps an article&apos;s last 10 versions: the copy just before Apply, Regenerate or Restore replaced it. The{" "}
            <strong>Versions</strong> card on the hub lists them. <strong>Restore</strong> puts one back and keeps the copy it
            replaces as a version, so a Restore can be undone. The live mark and Published stay as they are, and the article goes
            back to you to approve.
          </P>
        </>
      ) : null}

      {isAiOriginalsEnabled() ? (
        <>
          <H2 id="ai-draft">The AI draft</H2>
          <P>
            YouGrow keeps the copy as it was written, so it can learn from how your team edits it. Each time Vizzy, the
            autopilot or Regenerate writes a piece (an article, its teaser, promo, posts or emails), the copy is kept beside the
            one you edit, with the prompt and what the writer read. Applying a refresh review keeps its copy the same way.
          </P>
          <P>
            On an article, the <strong>AI draft</strong> card says who wrote it and when, and how much you changed before you
            approved it: the share of words, sections added or cut, figures and links. <strong>Compare</strong> shows each
            section, with words taken out struck through and new words highlighted. A post shows the same as one line. Vizzy can
            tell you too: ask &quot;how much did we change this draft?&quot;
          </P>
          <P>
            Nothing learns from your edits yet. The record is kept so that, when it does, it starts from everything you changed.
            Edits you make on your own site after copying the article aren&apos;t seen.
          </P>
        </>
      ) : null}

      <H2 id="schedule">Schedule posts</H2>
      <Steps>
        <li>
          An admin connects LinkedIn or X in <Open href="/admin/account/connections">Settings › Connections</Open>.
        </li>
        <li>
          Open your programme, then <strong>Calendar</strong>.
        </li>
        <li>
          Under <strong>Ready to schedule</strong>, find the post. A post shows here once it&apos;s generated.
        </li>
        <li>
          For LinkedIn, choose who to <strong>Post as</strong>, if that choice shows.
        </li>
        <li>
          Pick a date and time in your own time zone and press <strong>Schedule</strong>. The list shows times in UTC.
        </li>
        <li>
          To move or stop a post, press <strong>Reschedule</strong> or <strong>Cancel</strong> on it.
        </li>
      </Steps>
      <P>Only LinkedIn and X posts go out for you. Other items are marked done at their time, so publish those yourself.</P>
      {isAiDraftKeptEnabled() ? (
        <P>
          When you change a LinkedIn or X post Vizzy wrote, its card says how many words you changed. Press{" "}
          <strong>Show changes</strong> to see them: words you took out are struck through and words you put in are highlighted.
        </P>
      ) : null}
      {isLearnFromPostEditsEnabled() ? (
        <P>
          Vizzy also learns how you edit its LinkedIn and X posts, such as cutting emoji or starting with a question, and uses
          that in your next drafts. Once a post you changed is published, Vizzy sends the words you changed, never the whole
          post, to Agent Platform Memory Bank in this copy of YouGrow&apos;s Google Cloud project. <strong>What Vizzy remembers
          about how you edit</strong> on the Calendar lists what it learned, the same list as in Edit mode. Only you see it, in
          this brand, and clearing <strong>Learn from my edits</strong> stops it.
        </P>
      ) : null}
      {isPostResultsEnabled() ? (
        <P>
          Two days after a LinkedIn company page or X post goes out, its card shows <strong>Results</strong>: impressions or
          views, reactions or likes, comments, reposts and, on LinkedIn, clicks. YouGrow reads them again each day until the
          post is a week old, then says whether its engagement rate, how much people did for each view, was above, about or
          below your usual. A post seen at least 200 times that clearly beat your usual, with 5 actions or more, becomes an
          example Vizzy follows when it drafts, unless it repeats an earlier post and does no better. A post whose numbers
          were read late, such as one that was out while your brand was stopped, isn&apos;t compared. Posts from a personal
          LinkedIn profile have no results.
        </P>
      ) : null}

      {isOneNewsletterEnabled() ? (
        <>
          <H2 id="your-newsletter">Your newsletter</H2>
          <P>
            Your brand has one newsletter. It sits first on <Open href="/admin/workspace">Content</Open>, and every issue starts
            from its Settings, so writing one asks nothing. In your newsletter, the <strong>Drafts</strong> tab is called{" "}
            <strong>{ISSUES_WORDS.title}</strong>. It lists every issue, and <strong>{ISSUES_WORDS.newDraft}</strong> there starts
            any other draft, such as a blog article.
          </P>
          <Steps>
            <li>
              Open <Open href="/admin/workspace">Content</Open>. On the newsletter card, check the <strong>{CARD_WORDS.makeName}</strong>{" "}
              and press <strong>{CARD_WORDS.makeButton}</strong>.
            </li>
            <li>
              If you already write newsletter issues in a programme, the card asks <strong>{CARD_WORDS.pickTitle}</strong> instead.
              Press <strong>{CARD_WORDS.pickButton}</strong> to keep that programme and its drafts, or{" "}
              <strong>{CARD_WORDS.pickNew}</strong>.
            </li>
            <li>
              Press <strong>{CARD_WORDS.settings}</strong> on the card.
            </li>
            <li>
              Under <strong>{SETTINGS_WORDS.whoTitle}</strong>, tick the sign-up lists that should get it. Each shows how many people
              are on it.
            </li>
            <li>
              Under <strong>{SETTINGS_WORDS.sectionsTitle}</strong>, use the arrows to set the order and switch off any section you
              don&apos;t want. <strong>{SECTION_WORDS.opening.label}</strong> is always on.
              {isWhatsNewEnabled() ? (
                <>
                  {" "}
                  Under <strong>{SECTION_WORDS.whats_new.label}</strong>, tick the products whose newest approved section goes in,
                  and change the <strong>{SETTINGS_WORDS.heading}</strong> if you like.
                </>
              ) : null}
            </li>
            <li>
              Press <strong>{SETTINGS_WORDS.save}</strong>.
            </li>
          </Steps>
          <P>
            Lists start unticked. People on them signed up for one {w.one}&apos;s updates, so you choose whether they get the
            brand&apos;s newsletter too. Someone on two lists gets one copy, and people who asked to stop never get it.
          </P>
          <P>
            Members can see the newsletter and its Settings. Only a brand admin can make it or save its Settings.
          </P>
          <P>
            A {w.one}&apos;s welcome journey puts people on its list at the end: its <strong>End</strong> step says{" "}
            <strong>{LAUNCH_WORDS.addTo("Acme weekly")}</strong>, with your newsletter&apos;s name. The newsletter sends to that list once
            it is ticked here. Under the tick box the step says which: &quot;{LAUNCH_WORDS.listed("Acme weekly")}&quot; or &quot;
            {LAUNCH_WORDS.notListed("Acme weekly")}&quot; The {w.one}&apos;s <strong>Emails</strong> tab names your newsletter and
            counts the issues sent to its list.
          </P>
          <P>
            A ticked list only gets new people while its {w.one}&apos;s welcome journey is running and ends that way. When it
            doesn&apos;t, Settings says so under the list, with a link to the journey.
          </P>
          <P>
            Ask Vizzy &quot;Who gets our newsletter?&quot; or &quot;What&apos;s in this week&apos;s issue?&quot; It reads your newsletter,
            with counts only. A newsletter Vizzy drafts goes into your newsletter. Writing, sending and Settings stay with you.
          </P>

          <H2 id="this-week">Send this week&apos;s issue</H2>
          <P>
            Your newsletter&apos;s <strong>{THIS_WEEK_WORDS.tab}</strong> tab shows this week&apos;s issue, who gets it and its
            sections.
          </P>
          <Steps>
            <li>
              Press <strong>{CARD_WORDS.write}</strong> on the newsletter card on <Open href="/admin/workspace">Content</Open>, or on{" "}
              <strong>{THIS_WEEK_WORDS.tab}</strong>. The issue opens on the canvas, ready to write. Pressing it again in the same
              week opens the same issue.
            </li>
            <li>
              Press <strong>{ISSUES_WORDS.generate}</strong> and read it. {SECTION_WORDS.opening.label} is written from the clippings in your newsletter&apos;s{" "}
              <Open href="/help/write-and-schedule#scrapbook">Scrapbook</Open> saved since your last issue
              {isWhatsNewEnabled() ? (
                <>
                  , {SECTION_WORDS.whats_new.label} is each ticked product&apos;s newest approved section, word for word,
                </>
              ) : null}{" "}
              and {SECTION_WORDS.from_blog.label} links your newest published article, in the order set in Settings.
            </li>
            <li>
              Back on <strong>{THIS_WEEK_WORDS.tab}</strong>, check the <strong>{THIS_WEEK_WORDS.subject}</strong>.
            </li>
            <li>
              Press <strong>{THIS_WEEK_WORDS.sendNow}</strong>, or pick a time under <strong>{THIS_WEEK_WORDS.scheduleLabel}</strong>{" "}
              and press <strong>{THIS_WEEK_WORDS.schedule}</strong>. Read any warning above the button first, such as
              Mailchimp not being connected.
            </li>
          </Steps>
          <P>
            {SECTION_WORDS.opening.label} uses up to 10 clippings with words in them: pasted text or a quick thought. YouGrow
            doesn&apos;t open a link or read a picture, so paste the words you want too. To ask for something else, write it in the
            issue&apos;s <strong>Brief</strong>. With no clippings and no brief, YouGrow doesn&apos;t make up a topic: the
            other sections go in, and the opening is yours to write.
          </P>
          <P>
            A section with nothing new to show is left out. Once the issue is written, <strong>{THIS_WEEK_WORDS.tab}</strong> lists
            the sections in it under <strong>{THIS_WEEK_WORDS.sectionsIn}</strong>, and the rest under{" "}
            <strong>{THIS_WEEK_WORDS.sectionsOut}</strong> with why. The subject line starts as the issue&apos;s headline.
          </P>
          <P>
            To put a missing section in, press <strong>Regenerate</strong> on the issue. {GENERATE_AGAIN_NOTE} With no clippings and
            no brief, your words stay as they are and only the missing sections are added after them.
          </P>
          <P>
            One send goes to everyone on the lists ticked in Settings, as one Mailchimp campaign. Someone on two lists gets one
            copy, and people who asked to stop never get it.
          </P>
          <P>
            Until a scheduled issue goes, <strong>{THIS_WEEK_WORDS.cancel}</strong> takes it back. If you change the issue after
            scheduling it, press <strong>{THIS_WEEK_WORDS.schedule}</strong> again so the new words go.
          </P>
          <P>
            Members can write the issue. Only a brand admin can send or schedule it.
          </P>
        </>
      ) : null}

      <H2 id="newsletter">Send the weekly newsletter</H2>
      {isOneNewsletterEnabled() ? (
        <P>
          Your brand&apos;s newsletter sends from its <strong>{THIS_WEEK_WORDS.tab}</strong> tab: see{" "}
          <Open href="/help/write-and-schedule#this-week">Send this week&apos;s issue</Open>. Newsletters written before in other
          programmes stay on their Weekly page and send as below, to one {w.one}&apos;s list.
        </P>
      ) : null}
      <P>
        It goes to people on {w.a}&apos;s waitlist who reached the weekly newsletter step of its welcome journey. If nobody
        has yet, YouGrow tells you and sends nothing.
      </P>
      {isSiteSignupsEnabled() ? (
        <P>
          Newsletter sign-ups from your own site join {ideaWords ? "a waitlist" : "a launch"} just for the newsletter, and Send
          this week&apos;s newsletter offers that {ideaWords ? "waitlist" : "launch"} first. See <Open href="/help/newsletter-from-your-site">Newsletter from your own site</Open>.
        </P>
      ) : null}
      <Steps>
        <li>
          Open your {w.one}, then <strong>Emails</strong>, and press <strong>Edit journey</strong>. On an Exit step, tick{" "}
          <strong>{isOneNewsletterEnabled() ? LAUNCH_WORDS.addTo("Acme weekly") : LAUNCH_WORDS.addToWeekly}</strong>
          {isOneNewsletterEnabled() ? ", with your newsletter's name" : ""}. On an older journey, press <strong>Add exit</strong>, then{" "}
          <strong>{isOneNewsletterEnabled() ? LAUNCH_WORDS.subscribeTo("Acme weekly") : LAUNCH_WORDS.subscribeToWeekly}</strong>. Press{" "}
          <strong>Publish</strong>.
        </li>
        <li>
          Write a draft with a <strong>Newsletter</strong> hub and generate it.
        </li>
        <li>
          On your programme&apos;s <strong>Overview</strong>, press <strong>Send this week&apos;s newsletter</strong>.
        </li>
        <li>
          Press <strong>Send this week</strong> on the newsletter you want.
        </li>
        <li>
          Check the <strong>Subject line</strong> and the {w.one}. Press <strong>Send now</strong>, or pick a time under{" "}
          <strong>Schedule for later</strong> and press <strong>Schedule</strong>.
        </li>
      </Steps>

      {isWhatsNewEnabled() ? (
        <P>
          Products with What&apos;s new on have a card at the top of the same page: draft the section from your merged pull
          requests, approve it, then press <strong>Add to a newsletter</strong> before you send. See{" "}
          <Open href="/help/whats-new-from-pull-requests">What&apos;s new from pull requests</Open>.
        </P>
      ) : null}

      {isNewsletterMarkdownEmailUiEnabled() ? (
        <P>
          The newsletter goes out formatted: its headings, bold, lists and links arrive the way the hub&apos;s{" "}
          <strong>Preview</strong> shows them.
        </P>
      ) : null}

      {linkTags ? (
        <>
          <H2 id="link-tags">See which posts and emails bring people in</H2>
          <P>
            On <Open href="/admin/analytics">Insights › Overview</Open>, an admin ticks <strong>{LINK_TAGS_WORDS.toggle}</strong>.{" "}
            {brandResult ? (
              <>
                The box is with the question <strong>{RESULT_WORDS.pickTitle}</strong> Once you have a number, press{" "}
                <strong>{RESULT_WORDS.change}</strong> to get back to it (<Open href="/help/see-what-moved">See what moved</Open>).{" "}
              </>
            ) : null}
            From then on YouGrow adds a tag to the links in your LinkedIn and X posts, newsletters, broadcasts and journey emails
            as they go out. When someone signs up from one, Insights names it, such as{" "}
            <strong>LinkedIn post “A team day in clay”</strong>.
          </P>
          <UL>
            <li>
              Link to the page with your sign-up form, and write the link in full, starting https://. If someone goes to another
              page before they sign up, the tag is usually lost: their sign-up counts, without the name.
              {brandResult ? " Your number's week can still count it for the post, when the form is on the very next page of the same site." : ""}
              {isSiteSignupsEnabled() ? " A form you built yourself with a site key can't send the tag yet, so its sign-ups have no name either." : ""}
            </li>
            <li>
              Only links to your own pages get a tag: your website, your YouGrow page
              {isSitesTagVerifyEnabled() ? ", the page addresses you connected" : ""}
              {publishesPages() ? ", the pages you published from your editor" : ""} and your connected apps. Your website is the{" "}
              <strong>Primary domain</strong> in <Open href="/admin/account">Settings › Sending</Open>.
            </li>
            <li>
              A connected app counts by the web addresses on its <strong>Settings</strong> tab, in{" "}
              <Open href="/admin/products">Products</Open>: its sign-up link and its endpoints, when they are on its{" "}
              <strong>Allowed link domains</strong>. A domain on that list doesn&apos;t count by itself, because it can be a service
              you use, where the other pages are somebody else&apos;s.
            </li>
            <li>
              A shortened link gets no tag, and nor does a link to a file, such as a PDF. The same goes for your page on a site we
              know many businesses share, such as Etsy.
            </li>
            <li>
              A link that already has a tag keeps it. Unsubscribe links, invites and other links made for one person are left
              alone. So is a link with a long code after its question mark, because changing it could stop it opening.
            </li>
            <li>
              A tag holds the name of the draft a post came from, an email&apos;s subject or a journey&apos;s name. Anyone who
              looks at the link can read it. It never says who clicked.
            </li>
            <li>
              Previews, test emails and journeys that aren&apos;t live have no tags. X counts every link as the same length, so a
              tag never makes a post too long there. A LinkedIn post that its tags would take past{" "}
              {LINKEDIN_MAX_CHARS.toLocaleString("en-GB")} characters goes out without them.
            </li>
            <li>
              The names are on Insights › Overview and Insights › Content, and under <strong>UTM Content</strong> on {w.a}&apos;s
              Analytics tab.
            </li>
          </UL>
        </>
      ) : null}

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>A scheduled post shows pending and its time. After that time it shows done and published (linkedin) or published (x).</li>
        <li>
          A LinkedIn or X post that says published (manual) wasn&apos;t posted. Whoever runs your YouGrow needs to switch on
          live posting.
        </li>
        <li>The newsletter shows on the Calendar.</li>
        {isOneNewsletterEnabled() ? (
          <>
            <li>
              Content shows your newsletter first, with &quot;Goes to up to&quot; the people on the lists you ticked.
            </li>
            <li>
              After you send it, <strong>{THIS_WEEK_WORDS.tab}</strong> says &quot;Sent&quot; and the time, and the issue shows on
              the Calendar.
            </li>
          </>
        ) : null}
        {isPostResultsEnabled() ? (
          <li>Two days after a LinkedIn company page or X post went out, its card shows Results with its numbers.</li>
        ) : null}
        {linkTags ? (
          <li>
            With your links tagged, press one in a post or email that went out. The address in your browser has a code in it that
            starts yg-.
          </li>
        ) : null}
        <li>
          On <Open href="/admin">Home</Open>, &quot;Schedule your first post&quot; and &quot;Send a newsletter to your
          waitlist&quot; are ticked.
        </li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          ["Add a link, paste text, or attach a screenshot.", "The Scrapbook saves a clipping only with something in it. Add one, then press Save clipping."],
          [
            "Couldn't save that clipping.",
            "Try again. A screenshot has to be a PNG, JPEG or WebP image of 8MB or less.",
          ],
          ["Give this workflow a name.", "Type a Workflow name on the Strategy step."],
          ...(linkTags
            ? ([
                [
                  LINK_TAGS_WORDS.noMatch,
                  "The post or email was probably deleted here after it went out, or somebody typed the tag themselves. The sign-ups still count.",
                ],
                [LINK_TAGS_WORDS.unnamed, "The number is right. Reload the page to see the name."],
                [LINK_TAGS_WORDS.unread, "Nothing changed. The box to tag your links is back once the page can read it."],
              ] as Array<[string, string]>)
            : []),
          [
            "Research didn't finish. You can still write the article, or try again.",
            "Try again in a minute, or let the article be written without it.",
          ],
          ...(isUsageMeterUiEnabled()
            ? ([
                [
                  WEB_SEARCH_LIMIT_MESSAGE,
                  "Research used your own sources only, and Google wasn't searched. Add pages and facts to the brief by hand, or research again after the 1st.",
                ],
              ] as Array<[string, string]>)
            : []),
          ["That item isn't generated yet", "Open it in Drafts and generate it first."],
          [POST_GAP_WORDS.post_link_left_out, "Nothing is broken: the post was written without its link. Blog hubs have Article address. For any other, add the link to the post yourself."],
          [POST_GAP_WORDS.post_detail_left_out, "Read the post. It is complete without that sentence."],
          [POST_GAP_WORDS.promo_missing_link, "Read the post before you schedule it, as its job is to send people to the hub."],
          ...(isIdeaOfferEnabled()
            ? ([
                [POST_GAP_WORDS.ideas_unread, "Nothing is broken. Read the piece for a price or a claim such as organic, or press Regenerate in a minute."],
                [OUTLINE_WITHOUT_IDEAS, `Nothing is broken. Press ${OUTLINE_MAKE_AGAIN} in a minute, or read the outline for a price or a claim such as organic.`],
              ] as Array<[string, string]>)
            : []),
          [
            "Connect LinkedIn in Settings › Connections first",
            "Ask an admin to connect it in Settings › Connections, then press Schedule again.",
          ],
          ["Connect X in Settings › Connections first", "Ask an admin to connect it in Settings › Connections, then press Schedule again."],
          [
            "That LinkedIn Page isn't connected.",
            "A YouGrow admin who is also an admin of the Page on LinkedIn connects LinkedIn Pages. Or choose to post as yourself.",
          ],
          ideaWords
            ? [
                "Nobody has joined this idea's weekly newsletter yet",
                "Add the weekly newsletter step to the idea's welcome journey (step 1 above), and wait for someone to reach it.",
              ]
            : [
                "Nobody has joined this launch's weekly newsletter yet",
                "Add the weekly newsletter step to the launch's welcome journey (step 1 above), and wait for someone to reach it.",
              ],
          ["Pick a future date and time.", "The newsletter's scheduled time has passed. Pick a later one, or leave it empty to send now."],
          ...(isOneNewsletterEnabled()
            ? ([
                [newsletterError("newsletter_exists"), "Someone made it at the same time. Reload the page, and the card shows it."],
                [newsletterError("newsletter_changed"), "Someone else chose or archived the newsletter while you were choosing. Reload the page and look again."],
                [newsletterError("unknown_list"), "A launch was deleted while you were choosing. Reload the page and tick the lists again."],
                [newsletterError("unknown_product"), "Turn What's new back on in that product's Settings, or untick it."],
                [SETTINGS_WORDS.memberOnly, "Ask an admin of the brand to change them."],
                ...(mailchimpConnect
                  ? [
                      [
                        SETTINGS_WORDS.countsNoMailchimp,
                        <>
                          An admin connects it in Settings › Connections (
                          <Open href="/help/connected-accounts#mailchimp">Connect Mailchimp</Open>). Sending the newsletter needs it too.
                        </>,
                      ],
                      [
                        broadcastErrorText("mailchimp_config:not_connected"),
                        <>
                          Nothing goes out until an admin connects it (<Open href="/help/connected-accounts#mailchimp">Connect Mailchimp</Open>). Then
                          send the issue.
                        </>,
                      ],
                      [broadcastErrorText("stop_catch_up:unreadable"), "Mailchimp was busy or down. Send again in a few minutes. Nothing went out."],
                      [
                        broadcastErrorText("send_unconfirmed", "newsletter"),
                        "This is rare: Mailchimp didn't answer the send, then the brand's account changed. With the earlier account connected, Send now either marks the issue sent or sends it.",
                      ],
                    ]
                  : []),
                [SETTINGS_WORDS.countsMailchimpMissing, "Ask whoever runs your YouGrow to add its Mailchimp account. Your ticks are kept."],
                [SETTINGS_WORDS.countsUnreadable, "Mailchimp didn't answer in time. Reload the page. Your ticks are kept either way."],
                [
                  SETTINGS_WORDS.notFilling.not_running,
                  "Follow the link under the list and turn them on. Check who is waiting there first: they carry on too.",
                ],
                [
                  SETTINGS_WORDS.notFilling.no_step,
                  `Follow the link under the list, click the End step, choose "${LAUNCH_WORDS.subscribeTo("Acme weekly")}" and press Publish. People who already finished the journey aren't added.`,
                ],
                [SETTINGS_WORDS.notFilling.neither, "Do both: change the End step and press Publish, then turn the welcome emails on."],
                [
                  "New people don't reach this sign-up list",
                  `On ${THIS_WEEK_WORDS.tab}, ${THIS_WEEK_WORDS.seeWhy} opens the newsletter's Settings, where the line under that list says why and links to its welcome emails.`,
                ],
                [broadcastErrorText("newsletter_no_lists"), `Open the newsletter's Settings, tick lists under ${SETTINGS_WORDS.whoTitle} and press ${SETTINGS_WORDS.save}.`],
                [broadcastErrorText("newsletter_nobody"), `Nobody on those lists has reached their ${w.one}'s weekly newsletter step yet. Tick another list, or send once people join.`],
                [broadcastErrorText("newsletter_missing"), "Someone archived the newsletter. Make it again or pick a programme on Content, then write the issue there."],
                [broadcastErrorText("newsletter_audience:unreadable"), "Mailchimp was busy or down. Send again in a few minutes. Nothing went out."],
                [issueSendError("issue_not_ready"), `Press ${THIS_WEEK_WORDS.openIt} or ${THIS_WEEK_WORDS.openIssue}, generate the issue, then send it.`],
                [issueSendError("already_sent"), "It went out, or is going now. Each issue goes once. Next week's issue starts on Monday."],
                [issueSendError("already_sending"), "Mailchimp has started sending it, so it can't be stopped from YouGrow."],
                [THIS_WEEK_WORDS.memberOnly, "Ask an admin of the brand to send it."],
                [ISSUE_GAP_WORDS.opening_no_clippings, "Write the opening on the canvas, under the headline. Or paste some text into the Scrapbook and press Regenerate, and it is written for you."],
                [ISSUE_GAP_WORDS.link_left_out, "The writer had no address for a link. Nothing is broken: the sentence isn't in the issue."],
                [ISSUE_GAP_WORDS.from_blog_none_live, "Mark an article live on your blog, then generate the issue again."],
                [ISSUE_GAP_WORDS.not_rewritten, "Nothing was lost. Press Regenerate again in a minute."],
              ] as Array<[string, ReactNode]>)
            : []),
          ...(isBlogLiveWatchEnabled()
            ? ([
                [
                  "The page answers, but it isn't this article yet",
                  "Most of the article's text isn't on that page. Check the address, or wait until the article is up. If it is the right page, press It's live.",
                ],
                ["Your site turned the check away. If the article is up, say so.", "Your site doesn't let checks read it. Press It's live once the article is up."],
              ] as Array<[string, string]>)
            : []),
          ...(isBlogDatesUiEnabled()
            ? ([
                [
                  "Your page shows no date. Paste the date line, or let your site show its own.",
                  "Your live page carries no Published date. Copy the article again and paste its date line, or turn on your site's own post dates.",
                ],
                ["Give the day it went up: today or earlier.", "The day for It's live can't be in the future. Pick the day the page went up."],
              ] as Array<[string, string]>)
            : []),
          ...(isBlogFreshnessUiEnabled()
            ? ([
                [
                  "YouGrow looks at live articles once a day. This one gets its clock at the next look.",
                  "Nothing to do. The article's clock and state show after the next daily look.",
                ],
                ["Checked. The clock starts again from today, and Updated stays as it is.", "Your check is saved. The article is fresh again until its clock runs out."],
                ["Only admins can change the refresh clock.", "Ask an admin to choose the clock on Brand › Brand map."],
              ] as Array<[string, string]>)
            : []),
          ...(isBlogRefreshUiEnabled()
            ? ([
                ["The review found nothing worth changing. The clock starts again, and Updated stays as it is.", "Nothing to do. The article is fresh again until its clock runs out."],
                ["Dismissed. None of these comes back on this article, and the clock starts again.", "Nothing to do. A later review can still find other changes."],
                ["Refresh reviews aren't included in this brand's plan.", "Ask whoever runs your copy of YouGrow to include them, or press Checked, nothing to change once you've looked yourself."],
                ["This brand has used its refresh reviews for this month.", "Reviews start again next month. Meanwhile you can edit the article yourself."],
                [NOTHING_FITS_SAID, "The article, or what a change was based on, isn't as the review read it. A new review looks at it as it is now."],
                ["Your page doesn't show the update yet. Republish it with the new copy and date. Its results count from then.", "Copy the article again and paste it into your site, with its date line. The 28 days after a refresh start once your page shows it."],
                ["Your page shows the new copy with its old date. Republish it with the new date.", "Copy the article's date line again and paste it into your site, and update the page's own date if your site keeps one."],
                ["No earlier versions yet. YouGrow keeps one each time Apply, Regenerate or Restore replaces the copy.", "Nothing to do. A version is kept the next time the copy is replaced."],
              ] as Array<[string, string]>)
            : []),
          ...(isAiOriginalsEnabled()
            ? ([["No AI draft kept for this piece yet. YouGrow keeps one from the next time it is written.", "Nothing to do. Pieces written before this was turned on, or typed by hand, have no AI draft."]] as Array<[string, string]>)
            : []),
          ...(isSignalsDataForSeoEnabled()
            ? ([
                [
                  "This brand has used all its Google lookups for this month.",
                  "Questions looked up in the last 90 days still fill in. New ones can wait for next month, or ask whoever runs your copy of YouGrow for more.",
                ],
                [
                  "Google lookups aren't set up on this copy of YouGrow yet.",
                  "Whoever runs your copy of YouGrow adds a DataForSEO login. Until then, paste what Google shows by hand.",
                ],
                ["Google couldn't be asked just now. Try again in a few minutes.", "Try again later. A lookup that never arrived doesn't count."],
                [
                  "Google's results couldn't be checked for this article just now.",
                  "Nothing was added unchecked. Press Get from Google again in a minute: the results are kept, so it doesn't count twice.",
                ],
              ] as Array<[string, string]>)
            : []),
          ...(isPostResultsEnabled()
            ? ([
                [
                  "Too few views to learn from",
                  "The post's numbers still show. Vizzy only learns from posts that have been seen at least 200 times.",
                ],
                [
                  "No results for posts from a personal profile.",
                  "Results are read for company page posts. Choose your page in Post as when you schedule.",
                ],
                [
                  "Reconnect it in Settings › Connections so your next posts get results.",
                  "An admin reconnects the LinkedIn page or X account. This post's numbers aren't read again, but your next posts get results.",
                ],
                [
                  "wouldn't give this post's numbers, so YouGrow stopped reading them.",
                  "The post may have been deleted, or the account lost access to it. The numbers read before that still show.",
                ],
              ] as Array<[string, string]>)
            : []),
          ...(isBlogAiSummaryUiEnabled()
            ? ([
                ["Approve the article to get its Summarize with AI links.", "Read the article and press Approve."],
                [
                  "Add the article's address to make its links.",
                  "Set the address the article has, or will have, on your site: the Hub URL, or Article address on the hub where it shows.",
                ],
                ["Use the article's own https address to make its links.", "Use the article's full https address, not your home page."],
              ] as Array<[string, string]>)
            : []),
          ...(isEditModeEnabled()
            ? ([
                [
                  "Edit mode can't keep",
                  "The message names the part, such as a table with one column. Change that part in Markdown, or remove it, then press Edit mode again.",
                ],
                [
                  "can't be kept in Markdown, so it will be saved simpler.",
                  "Press Save anyway to save it without that formatting, or Keep editing to change it. Italics inside a word and lists inside lists are the usual causes.",
                ],
                [
                  "Save failed. Your changes are still here, so try again.",
                  "Check your connection and press Save again. Your text stays in this browser until you close the tab.",
                ],
                [
                  "That address can't be a link here.",
                  "Use a web address that starts with https://, a page on your site such as /pricing, or a section of the article such as #faq.",
                ],
                ["Shorten it to save.", "An article or a newsletter holds up to 20,000 characters. Cut it down, then save."],
              ] as Array<[string, string]>)
            : []),
          ...(isEditModeEnabled() && isEditModeVizzyEnabled()
            ? ([
                [
                  "Vizzy's version dropped",
                  "Vizzy keeps every link and merge value, so a change that loses one isn't used. Ask again, or select less.",
                ],
                [
                  "Those words appear more than once, so nothing changed there.",
                  "Select the words you mean and ask again, so Vizzy knows which place to change.",
                ],
                ["The text changed while Vizzy was working. Ask again.", "You edited the selected text while Vizzy worked on it. Ask again."],
                ["Vizzy took too long. Try a shorter piece or a narrower ask.", "Select a part of the text, or ask for one kind of change at a time."],
                [
                  "Vizzy has had a lot of requests from your brand. Try again in a minute.",
                  "Your team has asked Vizzy a lot in the last minute or hour. Wait a little, then ask again.",
                ],
                ["Vizzy editing isn't included for this brand.", "Ask whoever runs your copy of YouGrow to turn it on for your brand."],
                [
                  "kept or undone yet.",
                  "Some of Vizzy's changes are still marked in the text. Press Keep them to go on, or Review them to keep or undo each one.",
                ],
              ] as Array<[string, string]>)
            : []),
          ...(isEditModeEnabled() && isEditModeVizzyLearningEnabled()
            ? ([
                [
                  "Your brand voice already has 12 rules. Edit them in Brand kit first.",
                  "Open Brand kit, remove or merge a rule under Do, then press Add to brand voice again.",
                ],
              ] as Array<[string, string]>)
            : []),
          ...(isBrandNotesQuestionsUiEnabled()
            ? ([
                [
                  "Couldn't save. Your text is kept; it tries again as you type.",
                  "Check your connection and keep typing, or click outside the box. Anything not saved yet is saved before the article is written.",
                ],
              ] as Array<[string, string]>)
            : []),
        ]}
      />

      <NextPage slug="write-and-schedule" ideaWords={ideaWords} />
    </article>
  );
}

/** Angle learning (Work task 54): what is learned from the angles a team turns down or changes in the Create wizard, what teaches nothing, and where the card is. */
function AnglesLearned() {
  return (
    <>
      <H2 id="learned-angles">{ANGLE_CARD_TITLE}</H2>
      <P>
        On the wizard&apos;s <strong>Scope</strong> step, <strong>Suggest an angle</strong> writes a <strong>Spark</strong> for you
        and <strong>Suggest another</strong> writes a different one. When your team turns an angle down or changes it and then
        builds the workflow, Vizzy learns which angles your team likes, for your brand only. Nobody gives it a list of things to look
        for: it learns whatever the choices show, and keeps a rule only when at least {LOOP_RULES.learningPairs} workflows show it.
        The next angle follows the rules.
      </P>
      <UL>
        <li>
          Angles learn once there are {LOOP_RULES.editsFloor.pairs} workflows whose angle you turned down or changed, from{" "}
          {LOOP_RULES.editsFloor.days} different days, and again when {LOOP_RULES.newEdits} more arrive, at most once a week. Up to{" "}
          {LOOP_RULES.ruleItems} rules are kept, and only rules: no angle is kept as an example.
        </li>
        <li>
          Using the only angle suggested, as written or with a word or two changed, teaches nothing. Neither does a wizard your team
          closes without building the workflow, or a workflow deleted before Vizzy learns from it. And if you change what the piece
          is about before you press <strong>Suggest another</strong>, the angle showing isn&apos;t counted as turned down.
        </li>
        <li>
          Before anything is learned, YouGrow takes out people&apos;s names, links, email addresses, handles, phone numbers and
          figures. The names on your brand map stay, whole, as your brand&apos;s own. A rule that still holds another name is left
          out. It is a careful check, not a promise: read the rules on the card, and use Edit or Forget if one carries a detail it
          shouldn&apos;t.
        </li>
        <li>
          Suggest an angle&apos;s own rules always win over what Vizzy learned: it takes only a position your brand&apos;s own
          material supports, and never invents a fact, a figure or a customer.
        </li>
        <li>
          About 1 workflow in 20 gets its angles without what Vizzy learned, so YouGrow can check that learning helps. Suggest
          another keeps the same side while the piece is about the same thing. Rules your team set with Edit or kept with{" "}
          {ANGLE_KEEP} are always used, and so are all rules when <strong>Help check that learning works</strong> is off in{" "}
          <Open href="/admin/account/settings">Settings › General</Open>. If the rules read worse, a Go back card waits in{" "}
          <Open href="/admin/approvals">Review</Open>: Go back, or {ANGLE_KEEP}.
        </li>
        <li>
          The rules show on <Open href="/admin/brand-kit/voice#learned-angles">Brand › Brand voice</Open>, under the voice. Admins can
          Undo, Edit the rules (set by your team, so Vizzy leaves them alone), Forget (no rules, and never learn from those angles
          again), see History, and Pause angle learning from the card&apos;s menu. Vizzy can read the rules too.
        </li>
      </UL>
    </>
  );
}
