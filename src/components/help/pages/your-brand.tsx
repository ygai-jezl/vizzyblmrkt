import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { isAngleLearningOn, isArticleLearningOn } from "@/lib/content/create/flags";
import { ANGLE_CARD_TITLE } from "@/lib/loops/editLoops/angleWords";
import { ARTICLE_CARD_TITLE, ARTICLE_KEEP } from "@/lib/loops/editLoops/articleWords";
import { LOOP_RULES } from "@/lib/loops/registry";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning } from "@/components/help/blocks";
import { SCREENSHOT_WORDS } from "@/lib/carousel/words";
import { isCarouselsEnabled } from "@/lib/carousel/flags";
import { isShowProductOn } from "@/lib/productScreens/flags";
import { SHOW_WORDS } from "@/lib/productScreens/words";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isBrandNotesQuestionsUiEnabled, isBrandNotesRestUiEnabled, isBrandNotesUiEnabled, isNotesRemovedRestOn } from "@/lib/brandNotes/flags";
import { isCompetitorCoverageEnabled, isCompetitorsUiEnabled } from "@/lib/competitors/flags";
import { isTheirFiguresEnabled } from "@/lib/content/blog/flags";
import { isBlogHeroUiEnabled, isImagePicksLearningOn, isSiteFontsUiEnabled } from "@/lib/content/imageStyle/flags";
import { STYLE_OFFER_WORDS } from "@/lib/content/imageStyle/offerWords";
import { watchByPlanText } from "@/lib/plans/catalog";
import { PUBLISHER_ARTICLE_LIMITS } from "@/lib/types/publisher";
import { isPlansUiEnabled, isWatchLimitsEnabled } from "@/lib/plans/flags";
import { isPublisherArticlesEnabled, isPublisherSuggestEnabled, isPublishersEnabled } from "@/lib/publishers/flags";
import { aiAnswersText, NO_SUGGESTIONS, SUGGESTED_HEADING, WATCH_AS_PUBLISHER } from "@/lib/publishers/suggestWords";
import {
  ALREADY_WATCHING,
  NO_FEED_MESSAGE,
  NO_SOURCE_NAMED,
  NONE_READ_YET,
  NOT_SORTED,
  PROBLEM_TEXT,
  SIGNAL_NEEDS,
  THEIR_OWN_RESEARCH,
  monthLine,
  namesLine,
  readsMonthText,
} from "@/lib/publishers/words";

/**
 * With ideas in the words (`ideaWords`, isIdeaWordsEnabled()) a launch's emails are waitlist emails,
 * as Brand voice says. "Such as a launch or an award" is the general sense and stays. A note that
 * names a customer reaches an article only through its subject (decision 40, ADR-0025): never in
 * brand search, and without it no note is matched by meaning at all (ADR-0040). With the watch
 * limits per plan (WATCH_LIMITS_ENABLED), how many competitors a brand watches follows its plan. With Publishers (PUBLISHERS_ENABLED) the card is Who
 * we watch, with a Publishers tab beside Competitors, and its own section; with publisher reads
 * (PUBLISHER_ARTICLES_ENABLED) that section says how the posts on your subjects are read, and with
 * Suggested publishers (PUBLISHER_SUGGEST_ENABLED) where suggestions come from, and Dismiss. With
 * article learning (BLOG_EDITS_LEARNING_ENABLED, Work task 55, `articleLearning`) Brand voice also
 * says what Vizzy learns from how the team changes article drafts, and where the card is; with
 * angle learning (ANGLE_LEARNING_ENABLED, Work task 54, `angleLearning`) it points to the card for
 * angles, which Write and schedule explains. With image style learning (IMAGE_PICKS_LEARNING_ENABLED,
 * Work task 54, `imagePicks`) it says when Image style offers a style the team keeps picking, and
 * with notes taken out resting (NOTES_REMOVED_REST_ENABLED, `notesRemovedRest`) that those rest too.
 * With carousels (CAROUSELS_ENABLED, Work task 90, `carousels`) it says who can open a screenshot, what
 * to write about one, and that a carousel's words follow the guidelines too.
 */
export default function YourBrandHelp({
  ideaWords = isIdeaWordsEnabled(),
  articleLearning = isArticleLearningOn(),
  angleLearning = isAngleLearningOn(),
  imagePicks = isImagePicksLearningOn(),
  notesRemovedRest = isNotesRemovedRestOn(),
  carousels = isCarouselsEnabled(),
  showProduct = isShowProductOn(),
}: HelpBodyProps = {}) {
  const competitors = isCompetitorsUiEnabled();
  const theirFigures = isTheirFiguresEnabled();
  const coverage = isCompetitorCoverageEnabled();
  const watchLimits = isWatchLimitsEnabled();
  const publishers = competitors && isPublishersEnabled();
  const publisherReads = publishers && isPublisherArticlesEnabled();
  const suggest = publishers && isPublisherSuggestEnabled();
  // With Publishers on, the card and its page are Who we watch, with a Competitors tab.
  const watchPage = publishers ? "Brand › Who we watch" : "Brand › Competitors";
  return (
    <article>
      <H1>Your brand</H1>
      <Lead>Add your logo, colours and fonts, and write your brand voice, so everything Vizzy makes looks and sounds like you.</Lead>
      <Meta items={["About 15 minutes", "Anyone on your team", "Once per brand"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Your logo as a PNG or JPG file</li>
            <li>
              Your website as the brand&apos;s <strong>Primary domain</strong> (you added it when you made the brand)
            </li>
            <li>Your brand guidelines PDF, if you have one</li>
          </>
        }
        unlocks={
          <>
            <li>Posts, articles and emails written in your voice</li>
            <li>
              Your logo and colours on your emails, through <Open href="/help/email-style">Email style</Open>
            </li>
          </>
        }
      />

      <Warning>
        Reading a guidelines PDF adds the colours and fonts it finds to yours. It never removes or renames the ones you
        already have.
      </Warning>

      <H2 id="logo">Add your logo</H2>
      <Steps>
        <li>
          Open <Open href="/admin/brand-kit/logos">Brand › Logos</Open>.
        </li>
        <li>
          Press <strong>Add logo</strong> and pick your file. It can be up to 8 MB.
        </li>
        <li>
          Your first logo becomes the <strong>Primary</strong>. To change it, press the three dots on another logo and choose{" "}
          <strong>Set as primary</strong>.
        </li>
      </Steps>
      <P>Use a PNG or JPG. A WebP logo uploads, but your emails can&apos;t use it, because Outlook can&apos;t show it.</P>

      <H2 id="guidelines">Add your guidelines PDF (optional)</H2>
      <Steps>
        <li>
          Open <Open href="/admin/brand-kit/guidelines">Brand › Guidelines</Open>.
        </li>
        <li>
          Press <strong>Upload brand guidelines (PDF)</strong>. It can be up to 14MB.
        </li>
        <li>Wait while it reads the file. It fills in the fields below, such as Colours, Fonts and Tone.</li>
        <li>
          Fix anything that&apos;s wrong, then press <strong>Save brand kit</strong>.
        </li>
      </Steps>
      <P>
        The tone and voice from your PDF guide images and email layouts. Written copy follows your brand voice.
        {carousels ? " The words on a carousel follow both, and your brand voice wins where they disagree." : null}
      </P>

      <H2 id="colours">Add your colours</H2>
      <Steps>
        <li>
          Open <Open href="/admin/brand-kit/colours">Brand › Colours</Open>.
        </li>
        <li>
          Under <strong>Build a palette</strong>, press <strong>Pull from website</strong>. You can also try{" "}
          <strong>Extract from PDF</strong>, <strong>Generate AI theme</strong> or <strong>From logo</strong>.
        </li>
        <li>
          Remove any colours you don&apos;t want, then press <strong>Add to Colour palette</strong>.
        </li>
        <li>
          Name your main colour &quot;Primary&quot; and your button colour &quot;Accent&quot;. Email style looks for these
          names.
        </li>
        <li>
          Press <strong>Save colours</strong>.
        </li>
      </Steps>

      <H2 id="fonts">Set your fonts</H2>
      <Steps>
        <li>
          Open <Open href="/admin/brand-kit/fonts">Brand › Fonts</Open>.
        </li>
        <li>
          Click <strong>Heading</strong>, choose its <strong>Font</strong> and press the tick. Do the same for{" "}
          <strong>Body</strong>. Each one saves by itself.
        </li>
        <li>
          Have your own font file? Press <strong>+</strong>, then <strong>Upload a font</strong>. WOFF2, WOFF, TTF or OTF, up
          to 5 MB.
        </li>
      </Steps>
      <P>Emails can use some of the listed fonts, but never a font you upload.</P>
      <P>
        Images can use a font you upload (TTF, OTF, WOFF or WOFF2).
        {isSiteFontsUiEnabled()
          ? " Without one, they use the fonts your website uses, or the closest free font. Press Check my site under Found on your site to see which."
          : ""}
      </P>

      <H2 id="image-style">Pick your image style</H2>
      <P>
        Every image Vizzy makes starts from your image style: social posts, eBook images, email images
        {isBlogHeroUiEnabled() ? " and the hero image on every blog article" : ""}. Anyone making an image can pick
        another style for that image only.
      </P>
      <Steps>
        <li>
          Open <Open href="/admin/brand-kit/image-style">Brand › Image style</Open>.
        </li>
        <li>
          Pick a <strong>Default style</strong>. Drawn styles (
          Product noir, Headline card, Data story, Type poster, Split card, Line art)
          show your words exactly; painted styles show no words.
        </li>
        <li>
          Under <strong>Per channel</strong>, give a channel its own style if you want one.
        </li>
        <li>
          Choose your <strong>Accent</strong>, and whether social images carry your logo and the post&apos;s headline.
        </li>
        <li>
          Press <strong>Save</strong>.
        </li>
      </Steps>
      <P>
        Product noir is built from screens of your product. The first time you use it, you&apos;re asked for one to five
        screenshots, kept in <Open href="/admin/brand-kit/screenshots">Brand › Screenshots</Open>. Crop out customer
        names, emails and private numbers first.
      </P>
      <P>
        Data story draws a chart from numbers in your post or article. It only uses numbers written there, and never
        one the fact check couldn&apos;t trace. With fewer than two, you&apos;re asked to add yours, or it&apos;s made
        as a Type poster.
      </P>
      <P>
        Formats work in any style. Pick <strong>Format</strong> next to Style on a post, the hero card or the eBook
        cover: a <strong>Portrait card</strong> (someone&apos;s words, their name and role), a{" "}
        <strong>Partner lockup</strong> (your logo and a partner&apos;s name) or a <strong>Report cover</strong>. The
        picture is a painted scene: never a person, and never a partner&apos;s logo.
      </P>
      {imagePicks ? (
        <P>
          When your team picks the same other style for {LOOP_RULES.picksFloor.same} of the last {LOOP_RULES.picksFloor.picks} images it
          chose a style for in one channel, and on at least {LOOP_RULES.picksFloor.days} different days, the page asks if new images
          there should start from it, such as <strong>{STYLE_OFFER_WORDS.title("Line art", "LinkedIn")}</strong> Press{" "}
          <strong>{STYLE_OFFER_WORDS.take("Line art")}</strong>, or keep the one you have and it won&apos;t ask about that channel again for{" "}
          {LOOP_RULES.quietDays} days. Nothing changes until an admin presses one. Only a style someone picked for an image counts, and
          each image counts once. Vizzy reads this before it suggests a style in chat. It leaves out a style an admin dismissed and a
          channel you kept, unless you ask for one by name.
        </P>
      ) : null}

      {carousels ? (
        <>
          <H2 id="screenshots">Keep your screenshots ready</H2>
          <P>
            If your brand can make <Open href="/help/make-a-carousel">carousels</Open>, the same screenshots go on them. A photo of what you sell
            belongs there too. For each one, press <strong>{SCREENSHOT_WORDS.sayWhat}</strong>, or <strong>{SCREENSHOT_WORDS.edit}</strong> to change what it says.
          </P>
          <UL>
            <li>
              <strong>{SCREENSHOT_WORDS.shows}</strong>: one sentence, read out to people who can&apos;t see the picture.
            </li>
            <li>
              <strong>{SCREENSHOT_WORDS.madeUp}</strong>: tick it, and every slide that shows the picture says so.
            </li>
            <li>
              <strong>{SCREENSHOT_WORDS.inImages}</strong>: tick it only when anyone may see all of the picture. On a slide you can cover a name. An
              image style shows everything.
            </li>
          </UL>
          {showProduct ? (
            <P>
              <strong>{SHOW_WORDS.title}</strong>, at the top of Brand › Screenshots, takes pictures of your app or your site for you. See{" "}
              <Open href="/help/show-vizzy-your-product">Show Vizzy your product</Open>.
            </P>
          ) : null}
          <P>
            Only people in your brand can open a screenshot you add now. One added before that still opens for anyone who has its link, and says so
            under it. To make it private, add it again and delete the old one.
          </P>
        </>
      ) : null}

      <H2 id="voice">Write your brand voice</H2>
      <P>
        This is how your brand writes. Posts, articles, {ideaWords ? "waitlist" : "launch"} and journey emails and Vizzy&apos;s drafts all follow it. Once
        saved, it&apos;s used instead of any voice set on a single programme.
      </P>
      <Steps>
        <li>
          Open <Open href="/admin/brand-kit/voice">Brand › Brand voice</Open>.
        </li>
        <li>
          Press <strong>Generate with AI</strong>. It reads your website and drafts a voice.
        </li>
        <li>
          Edit the <strong>Summary</strong>, the <strong>Do</strong> and <strong>Don&apos;t</strong> lists (one per line) and
          the <strong>Guidelines</strong>.
        </li>
        <li>
          Press <strong>Save brand voice</strong>.
        </li>
      </Steps>
      {angleLearning ? (
        <P>
          The same page shows what Vizzy learned from the angles your team turns down or changes in the Create wizard. See{" "}
          <Open href="/help/write-and-schedule#learned-angles">{ANGLE_CARD_TITLE}</Open>.
        </P>
      ) : null}

      {articleLearning ? <ArticlesLearned /> : null}

      {isBrandNotesUiEnabled() ? (
        <>
          <H2 id="seen">Add what your team has seen</H2>
          <P>
            What we&apos;ve seen holds your team&apos;s first-hand experience: customer stories, things you tested, mistakes you
            see, objections you hear, your own numbers, and where you disagree with common advice. A blog article uses a note
            when it fits the article&apos;s question, so it speaks from experience instead of only explaining.
          </P>
          <Steps>
            <li>
              Open <Open href="/admin/brand-kit/notes">Brand › What we&apos;ve seen</Open>.
            </li>
            <li>
              Answer the question under <strong>Add a note</strong>, in your own words. Press <strong>Another question</strong>{" "}
              for a different one.
            </li>
            <li>
              Check the <strong>Kind</strong> and the <strong>Subjects</strong> it suggests, then press <strong>Save note</strong>.
            </li>
            <li>
              Have a call transcript or a case study? Press <strong>Paste a call or document</strong>, tick the notes it finds
              and press <strong>Add ticked</strong>. The pasted text isn&apos;t kept.
            </li>
          </Steps>
          <P>
            Write one story, test or result per note. Name a customer only if they agreed, and tick the box that says so;
            otherwise articles keep them anonymous. The panels beside your notes show which kinds you have least of, and which
            subjects on your brand map have no note yet.
          </P>
          <P>
            A note ticked as naming a customer goes into an article only when it is linked to the article&apos;s subject, never
            because it is close in meaning, and Vizzy&apos;s search of your notes leaves it out. Link it to its subjects so the
            right articles still find it.
          </P>
          {isBrandNotesQuestionsUiEnabled() ? (
            <P>
              {isBrandNotesRestUiEnabled()
                ? "Every blog article asks your team three new questions, written to avoid what you already have."
                : "When none of your notes fits a blog article, the article asks your team questions."}{" "}
              Each one is kept here as an open question, linked to the articles that asked it. Press <strong>Open questions</strong> to see them, and answer one in
              its box: it saves as you type, and every article that asked it can use the answer. Once answered, it is a note like
              any other, with its question above it.
            </P>
          ) : null}
          {isBrandNotesRestUiEnabled() ? (
            <P>
              Each note says how many articles used it and when. Once an article uses a note, it rests: other articles leave it
              out for 30 days, and after 3 articles it goes in only when someone adds it, so the same story doesn&apos;t spread
              across your blog. Change both numbers under <strong>How often a note goes in</strong>.{" "}
              {notesRemovedRest ? (
                <>
                  A note your team takes out of {LOOP_RULES.noteTakenOut} articles rests too, until someone uses it in one again.{" "}
                </>
              ) : null}
              Press{" "}
              <strong>Ready</strong>, <strong>Resting</strong> or <strong>Used up</strong> to see those notes, and{" "}
              <strong>Where it was used</strong> on a note to see its articles.
            </P>
          ) : null}
        </>
      ) : null}

      {competitors ? (
        <>
          <H2 id="competitors">Watch your competitors</H2>
          <P>
            Competitors watches the businesses you compete with. We read a competitor&apos;s sitemap, the list of pages a site
            publishes for search engines, and learn how their site is built: its sections, what its pages are about, and the
            pages worth knowing about, such as prices, locations or comparisons. Then we check their news or blog page every
            week for new posts, and their whole sitemap every month for pages they added or removed.
          </P>
          <Steps>
            <li>
              Open <Open href="/admin/brand-kit/competitors">{watchPage}</Open>
              {publishers ? (
                <>
                  {" "}
                  and stay on the <strong>Competitors</strong> tab
                </>
              ) : null}
              .
            </li>
            <li>
              Type their website under <strong>Their website</strong>. Check the <strong>Name</strong>, then press{" "}
              <strong>Monitor</strong>.
            </li>
            <li>
              Wait while it reads their site. It shows how far it has got, and it carries on if you leave the page.
            </li>
            <li>
              Press <strong>Open</strong> to see <strong>How their site is built</strong>, their <strong>News page</strong> and,
              later, <strong>What changed</strong>.
            </li>
          </Steps>
          <P>
            The name goes on your brand map as an alternative, beside the ones you have. If you haven&apos;t saved your brand map
            yet, it waits there under Suggestions instead. On the brand map, an alternative you watch says{" "}
            <strong>Monitoring</strong>, and one you don&apos;t has a <strong>Monitor</strong> button next to{" "}
            <strong>Find</strong>.
          </P>
          <P>
            New posts and site changes show on the competitor&apos;s card and in <Open href="/admin/approvals">Review</Open>, until
            someone presses <strong>Mark seen</strong>.{" "}
            {watchLimits
              ? `How many competitors you can watch at once depends on your plan: ${watchByPlanText("competitors", "watched")}. Your plan also sets how many of their articles are read each month: ${watchByPlanText("competitors", "reads")}. The list says how many you watch, for example Watching 1 of 1 on your plan. On other plans, or with no plan, you can watch up to 10.`
              : "You can watch up to 10 competitors."}{" "}
            We read only public pages, and we don&apos;t read a page their robots.txt asks robots to leave alone. If we can&apos;t
            find their sitemap or news page, paste it on the competitor&apos;s page.
          </P>
          {watchLimits ? (
            <P>
              If your plan changes to one that watches fewer, every competitor you watch is kept and still checked. You can add
              another once you watch fewer than your plan allows.
              {isPlansUiEnabled() ? (
                <>
                  {" "}
                  See <Open href="/help/plan-and-usage#watching">Plan and usage</Open>.
                </>
              ) : null}
            </P>
          ) : null}
          <P>
            Some sites put a screen in front of them that turns away automated readers like ours. When this copy of YouGrow
            allows it, we read their news through Google instead: the card says <strong>news only, read through Google</strong>,
            we check their posts every week, and there are no monthly site checks because we can&apos;t see the rest of their
            site. Otherwise the competitor&apos;s page says we couldn&apos;t read it.
          </P>
          <P>
            When this copy of YouGrow joins Competitors to your strategy, this page and the Strategy tab on{" "}
            <Open href="/admin/brand-kit/map">Brand › Brand map</Open> share one list. Each card, and each competitor&apos;s page,
            has a group, the same groups the strategy uses, such as <strong>Does most of what you do</strong>. An admin picks it
            with <strong>Choose a group</strong> on either page, and the other shows it. <strong>Find competitors</strong> here runs
            the same search as on the Strategy tab, and counts the same way. What it finds waits under{" "}
            <strong>Suggested by the finder</strong>: press <strong>Monitor</strong> to watch one, or{" "}
            <strong>Not a competitor</strong> so it isn&apos;t suggested again.
          </P>
          <H2 id="competitor-articles">See what they write</H2>
          <P>
            When this copy of YouGrow reads their articles, a competitor&apos;s page has a <strong>What they write</strong> tab. We
            read each new post in full, and the newest 20 from before you started watching. When their site gives no dates, we take
            each post&apos;s date from their news page, so the newest are read first. Open an article to see what it covers
            and its angle, who it is written for, each result it reports in numbers with the sentence it came from, the sites it
            cites, what it asks the reader to do and which of their own pages it sends readers to. Dates, prices, product settings
            and made up examples don&apos;t count as results. A link that only names a company, such as an investor or a partner,
            shows under <strong>Also links to</strong> and doesn&apos;t count as a site they cite. A page that only lists other
            posts, such as a category page, is skipped. We keep what we found and short quotes, never the article itself, and read
            up to {watchLimits ? "as many articles a month as your plan allows" : "200 articles a month"} for your brand.
          </P>
          <P>
            The tab&apos;s totals say when the articles read were published, who they are written for, what they ask for, and the
            pages they send readers to most, named by their own link words and the part of their site each sits in. On{" "}
            <strong>What changed</strong>, a card for new posts adds what they were once we have read them, for example &quot;2
            case studies, for SEO leads. Both ask for a free trial.&quot;
          </P>
          <P>
            When we improve how articles are read, the ones already read are read again while no new post is waiting, keeping{" "}
            {watchLimits ? "a quarter" : "50"} of the month&apos;s reads for new posts. If reading one again finds nothing, it
            keeps what we found before.
          </P>
          {coverage ? (
            <P>
              Each article we read also keeps up to 8 of its main points, in our own words and with no numbers. Articles read
              before that are read again for their points, newest first, while no new post is waiting. Each counts as a read, and{" "}
              {watchLimits
                ? "a quarter of the month's reads stay kept for new posts, so with 80 a month up to 60 go on this until all are done."
                : "50 of the month's reads stay kept for new posts, so with 200 a month up to 150 go on this until all are done."}
              Reading one again keeps the day we first read it, so an article with no date of its own never looks new.
            </P>
          ) : null}
          <P>
            <strong>What they write about</strong>, on <Open href="/admin/brand-kit/competitors">{watchPage}</Open>,
            puts your brand map&apos;s subjects beside how many articles each competitor wrote on them in the last 90 days, and how
            many of each subject&apos;s questions you have answered, drafted or planned. Each subject says what that means:{" "}
            <strong>Gap</strong> when they write about it and you don&apos;t yet, <strong>Open</strong> when nobody does,{" "}
            <strong>Crowded</strong> when a new angle would stand out, or <strong>You lead</strong>. On a big brand map it lists the
            subjects they write about, then the open subjects with the most questions.
          </P>
          <P>
            Below the table are the subjects they write about that your map doesn&apos;t have. A competitor&apos;s news about
            itself, such as a launch or an award, isn&apos;t listed. One already waiting on your map says{" "}
            <strong>Suggested</strong>. An admin ticks the ones to keep and presses <strong>Add to my map</strong>. They move to{" "}
            <strong>On your map now</strong>, and the articles they came from count on their row in the table. When your brand map
            isn&apos;t split into subjects yet, the button is <strong>Suggest for my map</strong>, and you decide on them in your
            brand map&apos;s Suggestions.
          </P>
          <P>
            Press a subject in the table, or <strong>Plan it</strong> beside a Gap, Open or Crowded one, to open its{" "}
            <strong>Competitors on this</strong> box. <strong>Their questions</strong> lists questions their articles answer that
            the subject doesn&apos;t have yet. An admin presses <strong>Add</strong> on one, then <strong>Write this next</strong>{" "}
            starts an article on it. This works even for a subject with no questions of its own yet.
          </P>
          <P>
            On <Open href="/admin/brand-kit/map">Brand › Brand map</Open>, each subject in the Subjects list shows how many
            articles competitors wrote on it and what that means, and a subject&apos;s <strong>Competitors on this</strong> box
            shows who wrote on it, the angles they took and what <strong>Nobody has</strong>: your questions none of their articles
            answer, and kinds of article nobody has written on it. <strong>Suggest an angle</strong> opens Write this next on the
            best of those questions, with an angle that steers away from theirs. Their questions are there too, to add.
          </P>
          <P>
            Suggest an angle, blog research and the writer also read what competitors wrote on a subject, so a new article takes a
            different angle.
            {coverage ? (
              <>
                {" "}
                For a blog article, research and the writer read the points their articles on its question make instead, so your
                article covers the ones that matter to your reader and goes further: see{" "}
                <Open href="/help/write-and-schedule#write">Write and schedule</Open>.
              </>
            ) : null}{" "}
            A competitor&apos;s own numbers are never used as facts in your articles: only an outside source&apos;s
            number, checked again at its source.
            {theirFigures
              ? " The writer may still see their questions, angles and titles, but a number in them never counts as checked in your article unless your own material, a checked source or something you typed states it."
              : null}
          </P>
        </>
      ) : null}

      {publishers ? (
        <>
          <H2 id="publishers">Watch publishers in your field</H2>
          <P>
            Publishers are the big independent sites that write about your field, such as a magazine, a news site or a
            trade blog. They aren&apos;t businesses you compete with, so they are kept apart from your competitors: they
            never go on your brand map, and nothing about your competitors counts them.
          </P>
          <Steps>
            <li>
              Open <Open href="/admin/brand-kit/competitors?tab=publishers">Brand › Who we watch</Open> and press the{" "}
              <strong>Publishers</strong> tab.
            </li>
            <li>
              Type the address of the site, one of its sections (for example its running page), or its feed under{" "}
              <strong>Its address</strong>. Add a name under <strong>Name (optional)</strong> if you like, then press{" "}
              <strong>Watch</strong>.
            </li>
            <li>
              Wait while we find its feed. Press <strong>Open</strong> to see this month&apos;s posts and its latest posts.
            </li>
          </Steps>
          <P>
            We need a feed to watch a publisher: its RSS or Atom feed, or a news sitemap that gives each post&apos;s title.
            We look for the feed the page links to, the usual feed addresses and the sitemaps its robots.txt names. If we find
            none, the publisher says <strong>{NO_FEED_MESSAGE}</strong> Find its feed (its address often ends in /feed or
            /rss) and paste it under <strong>Change the address</strong> on the publisher&apos;s page.
          </P>
          <P>
            We read the whole feed once a day and count each new post once. When every post in the feed is new, we may have
            missed some, so we look again 6 hours later. Each post&apos;s title is matched by meaning to up to 3 of the
            subjects on your brand map, so you see how many of a publisher&apos;s posts this month are on your subjects, and
            which ones. A post we haven&apos;t sorted by subject yet (there are many at once, or your brand map has no
            subjects yet) says <strong>{NOT_SORTED}</strong> and counts toward your subjects once it is sorted. We keep each
            post&apos;s title and address for 120 days, never its text.
          </P>
          <P>
            When a publisher runs on WordPress, we also count its posts from the last 90 days when you start watching it.
            Otherwise it shows <strong>learning</strong> with the days left, until it has 30 days of its own posts.
          </P>
          <P>
            {watchLimits
              ? `How many publishers you can watch at once depends on your plan: ${watchByPlanText("publishers", "watched")}. On other plans, or with no plan, you can watch up to 10. The list says how many you watch, for example Watching 1 of 1 on your plan. Some of what we will show from publishers needs several of them, so on a plan that watches fewer the list says so: ${SIGNAL_NEEDS[1]}`
              : "You can watch up to 10 publishers."}{" "}
            A publisher whose feed we couldn&apos;t find or keep reading shows in <Open href="/admin/approvals">Review</Open>{" "}
            until you fix it or press <strong>Try again</strong>.
          </P>
          {publisherReads ? (
            <>
              <P>
                We also read in full the posts on your subjects, newest first, up to 2 at a time, and never the same post
                twice.{" "}
                {watchLimits
                  ? `Each month we read up to the number your plan allows: ${watchByPlanText("publishers", "reads")}.`
                  : `Each month we read up to ${PUBLISHER_ARTICLE_LIMITS.DEFAULT_MONTHLY_READS}, unless whoever runs your copy of YouGrow sets another number for your brand.`}{" "}
                The Publishers tab says how many reads you have used, for example <strong>{readsMonthText(14, 20)}</strong>.
                Every page we read uses one, including a page that turns out to only list other posts, and a page we have to read
                again uses another, so it can be more than the articles a publisher&apos;s line says were read. Stopping
                watching a publisher doesn&apos;t give its reads back.
                A post we haven&apos;t read within 30 days of it coming out isn&apos;t read. We follow each site&apos;s
                robots.txt, and skip a page that is too short to be an article.
              </P>
              <P>
                From each article we keep what it says, never its text: the question it answers, up to 8 of its main points
                in our own words (with no figures or names), the figures it uses with the sentence each sits in, and who it
                names. A figure from the publication&apos;s own survey, study or data is marked <strong>{THEIR_OWN_RESEARCH}</strong>;
                one it quotes from someone else shows the site it names, for example <strong>from example.org</strong>, or{" "}
                <strong>{NO_SOURCE_NAMED}</strong>. Your competitors&apos; names are looked for in every article, so each
                publisher&apos;s line says how often its articles this month name you and the competitors they name most, for
                example <strong>{namesLine(0, [{ name: "Heel Clinic", times: 3 }])}</strong>, and its month says how many
                were read: <strong>{monthLine({ postsThisMonth: 212, onSubjectsThisMonth: 14, readThisMonth: 14 })}</strong>.
              </P>
              <P>
                Press <strong>Open</strong> on a publisher to see <strong>What they wrote</strong>: each article read, newest
                first, with its question, its points, its figures and who it names. Before any is read it says{" "}
                <strong>{NONE_READ_YET}</strong> What they wrote is kept apart from your competitors: it never counts as what a
                competitor covers. When you stop watching a publisher, its articles go too.
              </P>
            </>
          ) : null}
          {suggest ? (
            <P>
              Under <strong>{SUGGESTED_HEADING}</strong> we suggest up to 10 publishers you could watch. We work them out once a
              week, again soon after you connect an AI answers tool or mark a site Not a competitor, and every day while we find
              none. They come from the pages AI answers cite for your monitored prompts (from an AI answers tool your team and
              Vizzy may both read, see <Open href="/help/connected-data#who-can-read">Who can read it</Open>), the sites in
              Google&apos;s top 10 or its AI Overview for at least 3 of your questions, and the sites you marked Not a
              competitor. If we couldn&apos;t read your AI answers tool, we try again the next day, and keep its last numbers
              for up to 3 weeks. Each says why, for example <strong>{aiAnswersText(9)}</strong>. Your own site, your competitors, the
              publishers you watch and big platforms such as encyclopedias, video sites, forums, social networks and
              marketplaces are left out. Admins press <strong>Watch</strong>, or <strong>{WATCH_AS_PUBLISHER}</strong> on a
              site you marked Not a competitor, to start watching it. Press <strong>Dismiss</strong> and it is never suggested
              again. Until there are some, the section says <strong>{NO_SUGGESTIONS}</strong>
            </P>
          ) : null}
        </>
      ) : null}

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>
          Brand › Logos shows your logo with a <strong>Primary</strong> badge.
        </li>
        <li>
          Brand › Colours lists your colours under <strong>Colour palette</strong>.
        </li>
        <li>
          On <Open href="/admin">Home</Open>, &quot;Add your logo&quot; and &quot;Set your brand voice&quot; are ticked.
        </li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          ["Upload a PNG, JPG or WebP image.", "Save your logo as a PNG or JPG and try again."],
          [
            "Set your Primary Domain in",
            <>
              Open <Open href="/admin/account">Settings › Sending</Open>, enter your website under <strong>Primary domain</strong>{" "}
              and press <strong>Save</strong>. Then try again.
            </>,
          ],
          ["Couldn't generate a brand voice", "Press Generate with AI again, or write the voice yourself."],
          ["Couldn’t find colours from that source", "Try another source, or add colours by hand with + Add colour."],
          ["That PDF is too large (max 14MB).", "Upload a smaller copy of the PDF, or fill in the fields by hand."],
          ["Extraction failed", "Press Re-extract, try another PDF, or fill in the fields by hand."],
          ...(competitors
            ? ([
                ["You're already watching this site.", "Open it from Brand › Competitors instead of adding it again."],
                ["We couldn't find a sitemap for this site.", "Paste their sitemap or their news page on the competitor's page, under Settings or News page."],
                watchLimits
                  ? [
                      "You can watch up to",
                      "Stop watching one under its Settings, then add the new one. To watch more, ask whoever runs your copy of YouGrow about another plan.",
                    ]
                  : ["You can watch up to 10 competitors.", "Stop watching one under its Settings, then add the new one."],
                [
                  "Their site turns away automated readers like ours, so we couldn't read it.",
                  "Press Try again another day, as some sites let us in later. If it still says this, watch a different competitor.",
                ],
              ] as [string, string][])
            : []),
          ...(publishers
            ? ([
                [NO_FEED_MESSAGE, "Find the page's feed (its address often ends in /feed or /rss) and paste it under Change the address on the publisher's page."],
                [ALREADY_WATCHING, "Open it from the Publishers tab instead of adding it again."],
                [PROBLEM_TEXT.check_failed, "Nothing to do: we try again by ourselves, waiting a little longer each time. Its posts are counted once a check works."],
              ] as [string, string][])
            : []),
          ...(suggest
            ? ([
                [
                  NO_SUGGESTIONS,
                  "Connect an AI answers tool that your team and Vizzy may both read, or look your questions up on Google from your brand map. While there are none, we look again every day.",
                ],
              ] as [string, string][])
            : []),
          ["is built from screens of your product", "Press Add screenshots, or Make it without a screenshot, or pick another style."],
          ["Can't be used in images. Upload it as TTF, OTF or WOFF.", "Upload the same font as a TTF, OTF or WOFF file."],
        ]}
      />

      <NextPage slug="your-brand" />
    </article>
  );
}

/** Article learning (Work task 55): what Vizzy learns from how the team changes article drafts, under Brand voice. */
function ArticlesLearned() {
  return (
    <>
      <H2 id="learned-articles">{ARTICLE_CARD_TITLE}</H2>
      <P>
        When your team changes an article draft and then approves it, Vizzy learns what your team keeps changing, for your brand
        only. Nobody gives it a list of things to look for: it learns whatever the changes show, and keeps a rule only when at
        least {LOOP_RULES.learningPairs} changed articles show it. The next article follows the rules.
      </P>
      <UL>
        <li>
          Articles learn once there are {LOOP_RULES.editsFloor.pairs} changed articles from {LOOP_RULES.editsFloor.days} different
          days, and again when {LOOP_RULES.newEdits} more arrive, at most once a week. Up to {LOOP_RULES.ruleItems} rules are kept,
          and only rules: no article is kept as an example.
        </li>
        <li>
          Only the passages your team changed are read. Before anything is learned, YouGrow takes out the article&apos;s author,
          other names, links, email addresses, handles, phone numbers and figures. The names on your brand map stay, whole, as your
          brand&apos;s own. A rule that still holds another name is left out. It is a careful check, not a promise: read the rules
          on the card, and use Edit or Forget if one carries a detail it shouldn&apos;t.
        </li>
        <li>
          The article writer&apos;s own rules on facts, sources and links always win over what Vizzy learned. Articles approved
          before article learning came to YouGrow aren&apos;t read.
        </li>
        <li>
          About 1 article in 20 is written without what Vizzy learned, so YouGrow can check that learning helps. Rules your team
          set with Edit or kept with {ARTICLE_KEEP} are always used, and so are all rules when{" "}
          <strong>Help check that learning works</strong> is off in <Open href="/admin/account/settings">Settings › General</Open>.
          If the rules read worse, a Go back card waits in <Open href="/admin/approvals">Review</Open>: Go back, or {ARTICLE_KEEP}.
        </li>
        <li>
          The rules show on <Open href="/admin/brand-kit/voice#learned-articles">Brand › Brand voice</Open>, under the voice.
          Admins can Undo, Edit the rules (set by your team, so Vizzy leaves them alone), Forget (no rules, and never learn from
          those articles again), see History, and Pause article learning from the card&apos;s menu.
        </li>
      </UL>
    </>
  );
}
