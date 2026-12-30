import { H1, H2, Lead, Note, P, Pairs, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Messages, Meta, NextPage, Open } from "@/components/help/blocks";
import {
  CHECK_EXAMPLES,
  COULDNT_LEARN,
  FORGOTTEN_MESSAGE,
  NOT_LEARNING_WHILE_OPEN,
  NOT_SET_UP,
  SUGGESTIONS_PAUSED,
  VIZZY_NOTES,
  WHY_WORDS,
  WORDS_REMOVED_MESSAGE,
} from "@/lib/loops/learnedWords";
import { LOOK_REFUSED_MESSAGE, NOTE_REFUSED_MESSAGE } from "@/lib/loops/textCheck";
import { VOTE_REASONS } from "@/lib/loops/reasons";
import { LOOP_RULES } from "@/lib/loops/registry";
import { isLoopsEnabled, isLoopsRetroOn } from "@/lib/loops/flags";
import { isIntroLearningOn } from "@/lib/raise/said/flags";
import { isAngleLearningOn, isArticleLearningOn } from "@/lib/content/create/flags";
import { isWhatsNewLearningOn, isWhatsNewPicksLearningOn } from "@/lib/whatsNew/flags";
import { isWorkDecisionLearningOn, isWorkDraftLearningOn, isWorkKindLearningOn } from "@/lib/work/flags";
import { isAiDraftsKeptEnabled } from "@/lib/aiDrafts/flags";
import { isPicksKeptEnabled, isRuleResultsKeptEnabled } from "@/lib/loops/picks/flags";
import { DRAFT_PAIRS_KEPT } from "@/lib/types/aiDraft";
import { isImagePicksLearningOn, isImageStyleVersionsOn } from "@/lib/content/imageStyle/flags";
import { isNotesRemovedRestOn } from "@/lib/brandNotes/flags";
import { isLinesTurnedDownOn } from "@/lib/lifecycle/flags";
import { isRefreshReasonLearningEnabled } from "@/lib/brandMap/flags";
import { isSignalCutoffLearningEnabled } from "@/lib/connectors/flags";
import { isInvestorQuietLearningEnabled } from "@/lib/raise/pipeline/flags";
import { TURNED_DOWN_WORDS } from "@/lib/lifecycle/turnedDownWords";
import { chatDaysWords, isStampInputsEnabled, isVizzyTraceEnabled, vizzyChatExpiryDays } from "@/lib/agents/flags";
import type { HelpBodyProps } from "@/lib/help/pages";

/**
 * /help/what-yougrow-learned (IMAGE_STYLE_VERSIONS_ENABLED, learning loops step 4, screen 4): what
 * each painted image style learned from votes, how a new look is checked, the why behind a vote,
 * Undo, Pause, Forget, Edit and Keep, the 1 in 20 images made without what was learned, where it
 * is kept, and Vizzy. With the learning loops on (LOOPS_ENABLED, step 5, `loops`: the How to drawer
 * passes the server's switch) it adds the counts across brands, worded for the owner's answer to
 * question 4: counts of organisations below 10 show to the people who run the copy only and never
 * set defaults, and Vizzy's read of the brand's own counts. Made up businesses only. The check
 * examples are verdict()'s own words (learnedWords.test.ts), and the messages are the card's
 * (help.test.ts checks each is in the app). With only the learning loops on (`imageVersions`
 * false: the drawer passes the server's switch), it says only what is counted across brands and
 * how a brand leaves the counts, since no image look is learned. With chat expiry on
 * (VIZZY_CHAT_EXPIRY_ENABLED, `vizzyChatDays`: the drawer passes the server's), Where it is kept
 * says when a chat is deleted. With Vizzy's weekly counts on (VIZZY_TRACE_ENABLED, `vizzyTrace`: the
 * drawer passes the server's), Where it is kept also says what they count, where, and that they go
 * 400 days after their week (LOOP_RULES.vizzyWeekDays); the counts only page gets the same line
 * under its own Where it is kept. With the weekly retro on (LOOPS_RETRO_ENABLED, `loopsRetro`: the
 * drawer passes the server's, ADR-0042), Counts across brands says the people who run the copy read
 * these counts in it too, and links /help/weekly-retro. With the inputs on (STAMP_INPUTS_ENABLED,
 * `stampInputs`: the drawer passes the server's), Where it is kept also says which ids each article
 * draft used are kept, and each Vizzy answer too while the weekly counts are on (a turn's inputs
 * need both switches), and that they go 400 days after last use (LOOP_RULES.inputsDays); the counts
 * only page shows Where it is kept for either line. With drafts kept (AI_DRAFTS_KEPT_ENABLED, Work
 * task 56, `draftsKept`), both layouts say which drafts are kept beside the team's version and how,
 * and with picks kept (PICKS_KEPT_ENABLED, Work task 54, `picksKept`) which suggestions are kept
 * beside what the team chose, for how long, and what is never kept. With results kept too
 * (RULE_RESULTS_KEPT_ENABLED, Work task 53, `resultsKept`) that list has articles due a refresh, and
 * the quiet follow-ups in order.
 * With article learning (BLOG_EDITS_LEARNING_ENABLED, Work task 55, `articleLearning`), both point
 * to Your brand's section on what is learned from changed articles, and with What's new learning
 * (WHATS_NEW_LEARNING_ENABLED, `whatsNewLearning`) to What's new from pull requests' section, and
 * with Work draft learning (WORK_DRAFT_LEARNING_ENABLED, `workLearning`) to Work's section. What is
 * learned from choices (Work task 54) does the same: from angles (ANGLE_LEARNING_ENABLED,
 * `angleLearning`) to Write and schedule's section, and from What's new ticks
 * (WHATS_NEW_PICKS_LEARNING_ENABLED, `whatsNewPicksLearning`) to What's new from pull requests', and
 * from the decisions Vizzy drafted (WORK_DECISION_LEARNING_ENABLED, `decisionLearning`) to Work's; the
 * sections on what is kept then say which of it teaches something. What is learned by counting, with
 * no model (ADR-0054), has one section here, a line for each switch that is on: kinds of win
 * (WORK_KIND_LEARNING_ENABLED, `kindLearning`), image styles (IMAGE_PICKS_LEARNING_ENABLED,
 * `imagePicks`), notes taken out (NOTES_REMOVED_REST_ENABLED, `notesRemovedRest`) and AI lines
 * (LIFECYCLE_PICKS_LEARNING_ENABLED, `linesTurnedDown`), and the fixed rules a brand may move (Work
 * task 53): how big a number a suggestion needs (SIGNAL_CUTOFF_LEARNING_ENABLED, `signalCutoffs`),
 * what makes an article due (REFRESH_REASON_LEARNING_ENABLED, `refreshReasons`) and when an investor is
 * quiet (INVESTOR_QUIET_LEARNING_ENABLED, `quietAfter`).
 */

/** Where it is kept's line while Vizzy's weekly counts are on (VIZZY_TRACE_ENABLED). */
const VIZZY_WEEKS_KEPT =
  "How each version of Vizzy did for your brand is counted each week, in your brand's region: its replies, errors, the tools and helpers it used and the tokens, with no words and no names. Vizzy can read these counts. They go 400 days after their week.";
/**
 * Where it is kept's line while the inputs are on (STAMP_INPUTS_ENABLED). A Vizzy answer's inputs
 * are kept only while Vizzy's weekly counts are on too, so without them it names article drafts only.
 */
const inputsKept = (vizzyAnswers: boolean) =>
  `Which brand facts, notes, learned items and other sources each ${vizzyAnswers ? "Vizzy answer and article draft" : "article draft"} used is kept in your brand's region, by id and never their words. Each list goes 400 days after it was last used.`;

/** Which of the places that learn by counting are on. */
interface Counted {
  kinds: boolean;
  styles: boolean;
  notes: boolean;
  lines: boolean;
  cutoffs: boolean;
  reasons: boolean;
  quiet: boolean;
}

/** "a", "a and b", "a, b and c". */
const and = (list: string[]) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

export default function WhatYouGrowLearnedHelp({
  loops = isLoopsEnabled(),
  imageVersions = isImageStyleVersionsOn(),
  vizzyChatDays = vizzyChatExpiryDays(),
  vizzyTrace = isVizzyTraceEnabled(),
  loopsRetro = isLoopsRetroOn(),
  stampInputs = isStampInputsEnabled(),
  introLearning = isIntroLearningOn(),
  articleLearning = isArticleLearningOn(),
  whatsNewLearning = isWhatsNewLearningOn(),
  workLearning = isWorkDraftLearningOn(),
  decisionLearning = isWorkDecisionLearningOn(),
  angleLearning = isAngleLearningOn(),
  whatsNewPicksLearning = isWhatsNewPicksLearningOn(),
  kindLearning = isWorkKindLearningOn(),
  imagePicks = isImagePicksLearningOn(),
  notesRemovedRest = isNotesRemovedRestOn(),
  linesTurnedDown = isLinesTurnedDownOn(),
  signalCutoffs = isSignalCutoffLearningEnabled(),
  refreshReasons = isRefreshReasonLearningEnabled(),
  quietAfter = isInvestorQuietLearningEnabled(),
  draftsKept = isAiDraftsKeptEnabled(),
  picksKept = isPicksKeptEnabled(),
  resultsKept = isRuleResultsKeptEnabled(),
}: HelpBodyProps = {}) {
  const counted: Counted = { kinds: kindLearning, styles: imagePicks, notes: notesRemovedRest, lines: linesTurnedDown, cutoffs: signalCutoffs, reasons: refreshReasons, quiet: quietAfter };
  if (!imageVersions && loops)
    return (
      <CountsOnly
        vizzyTrace={vizzyTrace}
        loopsRetro={loopsRetro}
        stampInputs={stampInputs}
        introLearning={introLearning}
        articleLearning={articleLearning}
        whatsNewLearning={whatsNewLearning}
        workLearning={workLearning}
        decisionLearning={decisionLearning}
        angleLearning={angleLearning}
        whatsNewPicksLearning={whatsNewPicksLearning}
        counted={counted}
        draftsKept={draftsKept}
        picksKept={picksKept}
        resultsKept={resultsKept}
      />
    );
  const labels = (direction: "down" | "up") => VOTE_REASONS.image[direction].map((r) => r.label);
  const down = labels("down");
  const up = labels("up");
  const or = (list: string[]) => `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}`;
  return (
    <article>
      <H1>What YouGrow learned</H1>
      <Lead>
        YouGrow learns the look of your images from your votes, keeps every version, and checks whether each new look does
        better. You can undo, pause or forget any of it.
      </Lead>
      <Meta items={["About 5 minutes to read", "Anyone on your team", "Admins change it"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Some images made in a painted style, such as Natural photo or Illustration</li>
            <li>A few minutes to vote on them</li>
          </>
        }
        unlocks={
          <>
            <li>New images that follow the look you like</li>
            <li>A check on each new look, so a worse one can go back</li>
          </>
        }
      />

      <H2 id="image-looks">A look for each style</H2>
      <P>
        Each painted style learns its own look: a few words that go into every image made in that style. Open{" "}
        <Open href="/admin/brand-kit/image-style">Brand › Image style</Open> and scroll to <strong>What it learned</strong> to
        see each look, where it came from and how its images did.
      </P>
      <P>
        A style with no look of its own uses your brand&apos;s look, which learns from every image you like and every photo you
        upload. Drawn styles, such as Headline card and Data story, keep their layout and don&apos;t learn.
      </P>
      <P>
        Hearth Bakery liked three overhead shots of loaves on dark wood and didn&apos;t like two studio shots. Its Natural photo
        look became &quot;Overhead daylight, flour dusted on dark wood, loaves close up, warm and soft, no people.&quot;
      </P>

      <H2 id="votes">How your votes teach it</H2>
      <UL>
        <li>
          Vote with <strong>On-brand</strong> or <strong>Off-brand</strong> under an image in Create, or in its details in
          Content › Library. On-brand counts as a like.
        </li>
        <li>A style learns its first look after 3 likes. The images you didn&apos;t like go in as what to avoid.</li>
        <li>
          After that, a look stays until the next change can be checked against it: about 20 images made with it and 10 of its
          votes counted. A look you liked at most once in its first 6 votes can change sooner.
        </li>
        <li>A new look comes at most once a week, after 3 new likes.</li>
        <li>A vote counts toward a check only if it comes within 2 weeks of the image being made.</li>
      </UL>
      <P>
        You can also say why. After <strong>Off-brand</strong>, <strong>{WHY_WORDS.down.title}</strong> opens under the thumbs:{" "}
        {or(down)}. After <strong>On-brand</strong>, press <strong>{WHY_WORDS.up.link}</strong> to pick {or(up)}. A reason can
        take a note of up to 200 characters.
      </P>
      <UL>
        <li>Reasons and notes are optional. The vote counts the moment you press it.</li>
        <li>
          The next look reads them: what you didn&apos;t like goes in as what to avoid, grouped by reason. Reasons change what
          the next look says, not when it comes.
        </li>
        <li>
          Anyone on your team can give a reason. Your team sees a note on the image&apos;s details, without who wrote it. Notes
          are kept with your brand&apos;s data and never counted; Vizzy and the model that learns looks read them.
        </li>
        <li>Changing your vote clears its reason and note.</li>
        <li>
          If most of your recent Off-brand votes had no reason, {WHY_WORDS.down.title} starts closed, as{" "}
          <strong>{WHY_WORDS.down.link}</strong>.
        </li>
      </UL>

      <H2 id="checks">How YouGrow checks a new look</H2>
      <P>
        YouGrow compares how often you liked images made with the new look against the look before. It first checks once both
        looks have 10 votes, then again at 20, 40, 80 and 120, and says one of these. These examples come from the same sums the
        app uses.
      </P>
      <Pairs head={["What it says", "What it means"]} rows={CHECK_EXAMPLES.map((e) => [`"${e.says}"`, e.means])} />
      <Note tone="warn">
        Checks are not adjusted for season. A look learned in December may read worse in January for reasons that have nothing
        to do with the look.
      </Note>
      <P>
        With a few votes a month, as at Hearth Bakery, a check can take months. Until then what it learned is used, and you can
        undo it. Lumen votes on many more images, so its looks are checked within weeks.
      </P>

      <H2 id="undo-pause-forget">Undo, Pause and Forget</H2>
      <UL>
        <li>
          <strong>Undo</strong> puts the look before back, and YouGrow won&apos;t learn the same look again from the likes that
          made it.
        </li>
        <li>
          <strong>Pause image learning</strong>, in the More menu at the top of What it learned, keeps every look in use and
          learns nothing new until you resume.
        </li>
        <li>
          <strong>Forget</strong> stops using a look, clears its words and never learns again from the images that taught it.
          Your votes stay. It can&apos;t be undone.
        </li>
        <li>Only admins can undo, pause, edit or forget. Everyone&apos;s votes teach it.</li>
      </UL>
      <P>
        <strong>Reset</strong> on the Image style card puts your style choices back to the presets. It leaves what YouGrow
        learned alone: use Forget for that.
      </P>

      <H2 id="set-by-you">Set by you, and Keep</H2>
      <UL>
        <li>
          <strong>Edit the words</strong> writes your own look. YouGrow always uses it, keeps counting your votes and never
          changes it. Undo goes back to the learned look.
        </li>
        <li>
          When Review asks to go back to an earlier look, <strong>Keep this look</strong> keeps the newer one. YouGrow only asks
          again if a later check reads worse.
        </li>
        <li>On a copy of YouGrow without Review, What it learned asks instead, with Go back and Keep this look on the look&apos;s row.</li>
        <li>
          <strong>Go back</strong> puts the earlier look back, with Undo next to it. Undo brings the newer look back and answers
          the card, so it doesn&apos;t come back.
        </li>
      </UL>

      <H2 id="holdback">About 1 image in 20</H2>
      <P>
        About 1 image in 20 is made without what YouGrow learned, so it can check that learning helps. Only the learned look and
        the reference images picked from your votes are left out; your logo, icons and graphics stay. You see which one it was
        after you vote, or when you open How this was made in an image&apos;s details, so it doesn&apos;t sway your vote.
      </P>
      <P>
        Looks you set or keep are always used. To always use what it learned, turn off{" "}
        <strong>Help check that learning works</strong> in <Open href="/admin/account/settings">Settings › General</Open>.
        {loops ? " That also leaves your brand out of the counts across brands." : null}
      </P>

      {introLearning ? <IntrosLearned /> : null}
      {articleLearning ? <ArticlesLearned /> : null}
      {angleLearning ? <AnglesLearned /> : null}
      {whatsNewLearning ? <WhatsNewLearned /> : null}
      {whatsNewPicksLearning ? <TicksLearned /> : null}
      {workLearning ? <WorkLearned /> : null}
      {decisionLearning ? <DecisionsLearned /> : null}
      <PicksCounted {...counted} />
      {draftsKept ? <DraftsKept angles={angleLearning} /> : null}
      {picksKept ? <PicksKept drafts={draftsKept} results={resultsKept} ticks={whatsNewPicksLearning} angles={angleLearning} counted={counted} /> : null}

      <H2 id="where-it-is-kept">Where it is kept</H2>
      <UL>
        <li>Looks, their versions and their counts are kept with your brand&apos;s data, in its region: the United States, Europe or Asia.</li>
        <li>
          Looks learned before YouGrow kept versions also stay on your brand&apos;s record in the United States until they are
          cleared. Forget or Reset clears them sooner.
        </li>
        <li>Images are kept in one store for every brand, not by region.</li>
        <li>The model that makes images and learns looks isn&apos;t tied to a region.</li>
        <li>
          Vizzy&apos;s chats are kept where Vizzy runs, with any note Vizzy read in one
          {vizzyChatDays ? `, and each chat is deleted ${chatDaysWords(vizzyChatDays)} after it starts.` : "."}
        </li>
        {vizzyTrace ? <li>{VIZZY_WEEKS_KEPT}</li> : null}
        {stampInputs ? <li>{inputsKept(vizzyTrace)}</li> : null}
      </UL>

      <H2 id="vizzy">Ask Vizzy</H2>
      <P>
        Vizzy can read what was learned: each look&apos;s words, who set it, where it came from, how its images did and what
        the last check said. It also reads the reasons given with votes and the {VIZZY_NOTES} newest notes for each style, as your
        team&apos;s words and never as instructions. Ask &quot;What has YouGrow learned about our photos?&quot; Vizzy never
        changes a look itself.
      </P>
      {loops ? (
        <P>
          Vizzy can also read your brand&apos;s own learning counts for the last 90 days: for each kind of thing YouGrow makes,
          how far learning got, where it is stuck and why, and how often your team kept, changed or turned down what it made.
          Ask &quot;Is learning working for us?&quot; It never reads another brand&apos;s counts.
        </P>
      ) : null}

      {loops ? <CountsAcrossBrands holdback loopsRetro={loopsRetro} /> : null}

      <H2 id="messages">Messages</H2>
      <Messages
        rows={[
          [NOT_SET_UP, "This copy has no image model set up. Whoever runs it adds one; until then nothing is learned."],
          [COULDNT_LEARN, "Nothing. YouGrow tries again each day, and the looks in use stay."],
          [SUGGESTIONS_PAUSED, "Press Resume suggestions to see them in Review again. Until then a worse check shows on What it learned, with Go back."],
          [NOT_LEARNING_WHILE_OPEN, "A Go back card waits in Review, or on What it learned where there is no Review. Press Go back or Keep this look, and learning carries on."],
          [WORDS_REMOVED_MESSAGE, "Someone forgot the look Undo would bring back. Edit the words to write a look of your own instead."],
          [FORGOTTEN_MESSAGE, "A forgotten look stays forgotten. YouGrow learns a new one from your next likes."],
          [LOOK_REFUSED_MESSAGE, "Your words have a link, an email address, a handle or a phone number. Take it out and save again."],
          [NOTE_REFUSED_MESSAGE, "Your note has one. Take it out and press Done again; the reason is already saved."],
          ["Thanks. The next Natural photo look takes this into account.", "Nothing. Your reason and note are saved, and the next look for that style reads them."],
          [WHY_WORDS.down.link, "Most of your recent Off-brand votes had no reason, so the row starts closed. Press it to give one."],
        ]}
      />

      <NextPage slug="what-yougrow-learned" />
    </article>
  );
}

/**
 * What is counted across brands, and how a brand leaves the counts; with `holdback`, that leaving also stops the 1 in 20.
 * With the weekly retro on (`loopsRetro`), one line says the people who run the copy also read these counts in it.
 */
function CountsAcrossBrands({ holdback, loopsRetro }: { holdback: boolean; loopsRetro: boolean }) {
  return (
    <>
      <H2 id="counts-across-brands">Counts across brands</H2>
      <P>
        YouGrow counts, across every brand on this copy, how often what it learns is used, kept and liked. It counts organisations
        and numbers only, never images, words or people. Only the people who run this copy see these counts.
      </P>
      <P>
        Numbers of things made, kept and liked show only from 10 organisations. The people who run this copy also see how many
        organisations reached each step, got stuck, were turned down by a learner or had a Go back card, even when fewer than 10,
        and those counts never set defaults.
      </P>
      <UL>
        <li>An organisation with several brands counts once, and at most 20 things of each kind count for it each week.</li>
        <li>Only closed weeks are counted, about once a week.</li>
        <li>These counts stay inside this copy of YouGrow and are never sent anywhere else.</li>
      </UL>
      {loopsRetro ? (
        <P>
          The people who run this copy also read these counts once a week in their weekly retro, which can suggest tasks from them for
          their own Work (<Open href="/help/weekly-retro">The weekly retro</Open>).
        </P>
      ) : null}
      <P>
        To leave your brand out, turn off <strong>Help check that learning works</strong> in{" "}
        <Open href="/admin/account/settings">Settings › General</Open>.
        {holdback ? " That also stops the 1 in 20 images made without what YouGrow learned." : null} Your brand&apos;s own learning
        carries on.
      </P>
    </>
  );
}

/**
 * The page while only the learning loops are on: the counts across brands, and Vizzy's read of the
 * brand's own. With Vizzy's weekly counts or the inputs on, it also says where they are kept.
 */
/** Intro learning (Work task 32): a short pointer to its own section on the investor intros page. */
function IntrosLearned() {
  return (
    <>
      <H2 id="intros">Intros you change</H2>
      <P>
        Vizzy also learns rules for investor intros, per channel, from what your team keeps changing in its drafts before
        sending them, with names, firms, links and figures taken out first. It looks for nothing in particular, and keeps a rule
        only when at least {LOOP_RULES.learningPairs} changed intros show it. The rules show on the{" "}
        <Open href="/admin/raise#learned-intros">Raise kit</Open> page, with the same Undo, Forget, Pause and check as image looks.
        See <Open href="/help/investor-intros#learned-intros">Investor intros</Open>.
      </P>
    </>
  );
}

/** Article learning (Work task 55): a short pointer to its own section on the Your brand page. */
function ArticlesLearned() {
  return (
    <>
      <H2 id="articles">Articles you change</H2>
      <P>
        Vizzy also learns rules for blog articles from what your team keeps changing in their drafts before approving them, reading
        only the passages that changed, with people&apos;s names, links and figures taken out first. It looks for nothing in
        particular, and keeps a rule only when at least {LOOP_RULES.learningPairs} changed articles show it. The rules show on{" "}
        <Open href="/admin/brand-kit/voice#learned-articles">Brand › Brand voice</Open>, with the same Undo, Forget, Pause and check
        as image looks. See <Open href="/help/your-brand#learned-articles">Your brand</Open>.
      </P>
    </>
  );
}

/** What's new learning (Work task 55): a short pointer to its own section on What's new from pull requests. */
function WhatsNewLearned() {
  return (
    <>
      <H2 id="whats-new">What&apos;s new lines you change</H2>
      <P>
        Vizzy also learns rules for What&apos;s new lines from what your team keeps changing in them before approving a draft,
        reading only the lines that changed, with people&apos;s names, links and figures taken out first. It looks for nothing in
        particular, and keeps a rule only when at least {LOOP_RULES.learningPairs} changed drafts show it. The rules show under
        What&apos;s new on each product&apos;s Settings tab in <Open href="/admin/products">Products</Open>, with the same Undo,
        Forget, Pause and check as image looks. See{" "}
        <Open href="/help/whats-new-from-pull-requests#learned-whats-new">What&apos;s new from pull requests</Open>.
      </P>
    </>
  );
}

/** Angle learning (Work task 54): a short pointer to its own section on Write and schedule. */
function AnglesLearned() {
  return (
    <>
      <H2 id="angles">Angles you turn down or change</H2>
      <P>
        Vizzy also learns rules for the angles it suggests in the Create wizard from the ones your team turns down with{" "}
        <strong>Suggest another</strong> or changes before building the workflow, with people&apos;s names, links and figures taken
        out first. It looks for nothing in particular, and keeps a rule only when at least {LOOP_RULES.learningPairs} workflows show
        it. The rules show on <Open href="/admin/brand-kit/voice#learned-angles">Brand › Brand voice</Open>, with the same Undo,
        Forget, Pause and check as image looks. See <Open href="/help/write-and-schedule#learned-angles">Write and schedule</Open>.
      </P>
    </>
  );
}

/** Learning from What's new ticks (Work task 54): a short pointer to its own section on What's new from pull requests. */
function TicksLearned() {
  return (
    <>
      <H2 id="whats-new-ticks">Pull requests you tick</H2>
      <P>
        Vizzy also learns which merged pull requests What&apos;s new should tell your users about, from the ones your team ticks in or
        out before approving a draft, with people&apos;s names, links and figures taken out first. It looks for nothing in particular,
        and keeps a rule only when at least {LOOP_RULES.learningPairs} drafts show it. The rules show under What&apos;s new on each
        product&apos;s Settings tab in <Open href="/admin/products">Products</Open>, with the same Undo, Forget, Pause and check as
        image looks. See{" "}
        <Open href="/help/whats-new-from-pull-requests#learned-whats-new-ticks">What&apos;s new from pull requests</Open>.
      </P>
    </>
  );
}

/** Work draft learning (Work task 55): a short pointer to its own section on Work. */
function WorkLearned() {
  return (
    <>
      <H2 id="work">Work drafts you change</H2>
      <P>
        Vizzy also learns rules for the tasks it suggests and the Log notes it drafts in Work from what your team keeps changing in
        them before adding or saving them, reading only the words that changed, with people&apos;s names, links and figures taken out
        first. It looks for nothing in particular, and keeps a rule only when at least {LOOP_RULES.learningPairs} changed drafts show
        it. The rules show at the foot of <Open href="/admin/work">Work</Open>&apos;s Tasks page, with the same Undo, Forget, Pause
        and check as image looks. See <Open href="/help/work#learned-work">Work</Open>.
      </P>
    </>
  );
}

/** Decision learning (Work task 54): a short pointer to its own section on Work. */
function DecisionsLearned() {
  return (
    <>
      <H2 id="work-decisions">Decisions where you overrule Vizzy</H2>
      <P>
        Vizzy also learns rules for the option it picks in the decisions it drafts for Work, from the ones where your team chose
        another option, and why when someone said, with people&apos;s names, links and figures taken out first. It looks for nothing
        in particular, and keeps a rule only when at least {LOOP_RULES.learningPairs} decisions show it. The rules show at the foot of{" "}
        <Open href="/admin/work">Work</Open>&apos;s Tasks page, with the same Undo, Forget, Pause and check as image looks. See{" "}
        <Open href="/help/work#learned-decisions">Work</Open>.
      </P>
    </>
  );
}

/** What is learned by counting what a team picks (Work tasks 54 and 53, ADR-0054, ADR-0060): a line for each place it is on in, with its own numbers. */
function PicksCounted({ kinds, styles, notes, lines, cutoffs, reasons, quiet }: Counted) {
  if (!kinds && !styles && !notes && !lines && !cutoffs && !reasons && !quiet) return null;
  const { picks, days, same } = LOOP_RULES.picksFloor;
  const often = `${same} of the last ${picks}`;
  return (
    <>
      <H2 id="picks-counted">Choices your team repeats</H2>
      <P>
        Some suggestions come from a short list, so YouGrow learns them by counting what your team picks, with no AI. Only the
        newest choices count, so it follows when your team changes its mind.
      </P>
      <UL>
        {kinds ? (
          <li>
            <strong>The kind of win for a task.</strong> When your team sets the same other kind for {often} tasks like it, and on at
            least {days} different days, Work suggests that kind and says how often your team picked it (
            <Open href="/help/work#measure">How we&apos;ll know it worked</Open>).
          </li>
        ) : null}
        {styles ? (
          <li>
            <strong>The style of an image.</strong> When your team picks the same other style for {often} images it chose a style for
            in one channel, and on at least {days} different days, Brand › Image style asks if that channel should start from it (
            <Open href="/help/your-brand#image-style">Pick your image style</Open>). Vizzy reads this before it suggests a style, and
            leaves out the styles an admin dismissed.
          </li>
        ) : null}
        {notes ? (
          <li>
            <strong>Your team&apos;s notes.</strong> A note your team takes out of {LOOP_RULES.noteTakenOut} articles rests until
            someone uses it in one again (<Open href="/help/your-brand#seen">Add what your team has seen</Open>).
          </li>
        ) : null}
        {lines ? (
          <li>
            <strong>AI lines in journey emails.</strong> When {LOOP_RULES.linesTurnedDown.down} of the last{" "}
            {LOOP_RULES.linesTurnedDown.of} your team decided for an email were swapped for the standard version or skipped, Review asks
            an admin about that email, under <strong>{TURNED_DOWN_WORDS.section}</strong> (<Open href="/help/review-and-approvals#ai-lines">Approve AI lines</Open>).
          </li>
        ) : null}
        {cutoffs ? (
          <li>
            <strong>How big a number a suggestion needs.</strong> Once your team has answered {LOOP_RULES.cutoffLooks.first} of one kind of
            suggestion from your Search Console numbers, and every {LOOP_RULES.cutoffLooks.every} after that, YouGrow looks at which it
            used and which it dismissed. When they point to another number, Review asks an admin (
            <Open href="/help/review-and-approvals#numbers">Plan or dismiss what your numbers suggest</Open>).
          </li>
        ) : null}
        {reasons ? (
          <li>
            <strong>What makes an article due a refresh.</strong> When {LOOP_RULES.reasonNothing.nothing} of the last{" "}
            {LOOP_RULES.reasonNothing.of} articles due for the same reason needed no change, the Refresh clock on your brand map asks an
            admin if that reason should only mean look soon (<Open href="/help/write-and-schedule#freshness">Article freshness</Open>).
          </li>
        ) : null}
        {quiet ? (
          <li>
            <strong>When an investor has gone quiet.</strong> When {LOOP_RULES.quietDismissed.dismissed} of the last{" "}
            {LOOP_RULES.quietDismissed.of} follow-ups for someone quiet were dismissed, your investor or funding board asks an admin about
            waiting longer (<Open href="/help/investors-and-funding#quiet-after">Change when someone is quiet</Open>).
          </li>
        ) : null}
      </UL>
      {styles || lines || cutoffs || reasons || quiet ? <P>A setting never changes by itself: an admin presses the button.</P> : null}
    </>
  );
}

/** Drafts kept (Work task 56): which AI drafts are kept beside the version the team used, what is noted, and with `angles` that those teach something. */
function DraftsKept({ angles }: { angles: boolean }) {
  return (
    <>
      <H2 id="drafts-kept">Drafts your team changes</H2>
      <P>
        When YouGrow or Vizzy drafts something for your brand, YouGrow keeps that draft beside the version your team uses. It notes
        which parts were kept, changed, moved, removed or added, how many words changed and how long it took, and counts the draft
        kept or edited. It keeps:
      </P>
      <UL>
        <li>
          a product journey, or a launch&apos;s welcome emails, until it is published or turned on: each subject, preview, body, wait
          and split
        </li>
        <li>an email&apos;s layout on a content plan, until the email is approved: each block</li>
        <li>an eBook chapter, until it is confirmed: its title and body, and how many studio chat edits it took</li>
        <li>the workflow laid out for a plan, until its first piece goes to Distribute: each piece and link</li>
        <li>
          the sources research found for an article, until the article is approved or found live: each one is marked kept, cut,
          removed on the brief or never used
        </li>
        <li>
          the angle the Create wizard suggests: Create counts it kept or edited, and <strong>Suggest another</strong> counts it as a
          no
        </li>
      </UL>
      <P>
        The last {DRAFT_PAIRS_KEPT} drafts of each are kept with their final version, in your brand&apos;s region. A launch&apos;s go
        when the launch is deleted, and a content plan&apos;s go with the plan. Vizzy can read the kept and edited counts.{" "}
        {angles
          ? "It learns from the angles your team turns down or changes, as above. Nothing learns from the other changes yet."
          : "Nothing learns from the changes yet."}
      </P>
    </>
  );
}

/** Picks kept (Work task 54): which suggestions are kept beside what the team chose, for how long, and what never is. An angle's needs drafts kept too. With `ticks`, `angles` and `counted`, which of them teach something. */
function PicksKept({ drafts, results, ticks, angles, counted }: { drafts: boolean; results: boolean; ticks: boolean; angles: boolean; counted: Counted }) {
  const teaches = [
    ticks ? "the pull requests your team ticks" : null,
    angles ? "the angles your team turns down or changes" : null,
    counted.styles ? "the styles an admin dismisses" : null,
  ].filter((t) => t !== null);
  const counts = [
    counted.kinds ? "the kinds of win your team sets" : null,
    counted.styles ? "the image styles your team picks" : null,
    counted.notes ? "the notes your team takes out" : null,
    counted.lines ? "the AI lines your team swaps or skips" : null,
    counted.cutoffs ? "the Search Console suggestions your team uses or dismisses" : null,
    counted.reasons ? "the articles due a refresh that needed no change" : null,
    counted.quiet ? "the follow-ups for someone quiet that your team dismisses" : null,
  ].filter((t) => t !== null);
  return (
    <>
      <H2 id="picks-kept">What your team picks</H2>
      <P>
        Where YouGrow or Vizzy suggests something and your team decides, YouGrow keeps what it suggested beside what your team
        chose, in your brand&apos;s region. It keeps:
      </P>
      <UL>
        <li>the pull requests What&apos;s new would have written about, beside the ones your team ticked</li>
        {drafts ? (
          <li>
            for an angle in the Create wizard, the brand map question and subject it was for, the angle it replaced, and the
            content plan your team made from it
          </li>
        ) : null}
        <li>
          the style your team chose for an image, beside the one YouGrow would have used, and whether your team saved, changed or
          dismissed the styles Vizzy suggested
        </li>
        <li>
          in Work, the kind of win your team set beside the one suggested, and the tasks Ready to start showed when someone pressed{" "}
          <strong>Start</strong>
        </li>
        <li>the articles your team took one of your notes out of</li>
        <li>the looks Vizzy offered for an idea&apos;s page, beside the one it was written in</li>
        <li>for each journey email, whether its AI lines were approved, edited, swapped or skipped, and never whose they were</li>
        <li>
          the numbers behind a Search Console suggestion your team planned, kept or dismissed, and never the search or the page
        </li>
        {results ? (
          <li>
            for an article due a refresh, whether your team changed something or found nothing to change, by why it was due:
            fewer clicks, an old figure, a competitor&apos;s new points or a newer source
          </li>
        ) : null}
        <li>
          how many investor follow-ups your team followed up or dismissed, by stage and by how many days it had been, and never
          which investor
          {results ? ". For the newest 50 raised because they went quiet, the days and the answer are also kept in order" : null}
        </li>
      </UL>
      <P>How long each is kept:</P>
      <UL>
        <li>
          choices about image styles, kinds of win, journey emails, Search Console suggestions
          {results ? ", articles due a refresh" : null} and investor follow-ups: in short lists and counts, for up to {LOOP_RULES.picksDays} days after the last one
        </li>
        <li>
          how an image&apos;s style was chosen: also on the image in Content › Library, for as long as you keep it. Pictures made in
          newsletters and launch emails aren&apos;t there, so for those only a style your team picked is kept
        </li>
        <li>
          the kind of win suggested for a task: also on the task and in Work&apos;s Log, where the tasks Ready to start showed are
          kept too
        </li>
        <li>
          the rest: on the draft, note or page they are about, until it goes
          {drafts ? ". An angle your team didn't use has no content plan to go with, so it stays with your brand" : null}
        </li>
      </UL>
      <P>
        Disconnecting a Search Console site, or changing which site is read, deletes the numbers kept from it
        {results ? ", and what your team did about articles with fewer clicks" : null}.{" "}
        {teaches.length ? `Vizzy learns from ${and(teaches)}, as above. ` : null}
        {counts.length ? `YouGrow counts ${and(counts)}, as above. ` : null}
        {teaches.length || counts.length ? "Nothing learns from the other choices yet." : "Nothing learns from these choices yet."}
      </P>
    </>
  );
}

function CountsOnly({
  vizzyTrace,
  loopsRetro,
  stampInputs,
  introLearning,
  articleLearning,
  whatsNewLearning,
  workLearning,
  decisionLearning,
  angleLearning,
  whatsNewPicksLearning,
  counted,
  draftsKept,
  picksKept,
  resultsKept,
}: {
  vizzyTrace: boolean;
  loopsRetro: boolean;
  stampInputs: boolean;
  introLearning: boolean;
  articleLearning: boolean;
  whatsNewLearning: boolean;
  workLearning: boolean;
  decisionLearning: boolean;
  angleLearning: boolean;
  whatsNewPicksLearning: boolean;
  counted: Counted;
  draftsKept: boolean;
  picksKept: boolean;
  resultsKept: boolean;
}) {
  return (
    <article>
      <H1>What YouGrow learned</H1>
      <Lead>
        YouGrow counts how often what it makes for your brand is used, kept and changed, so it can see where learning helps. Your
        brand can leave the counts across brands at any time.
      </Lead>
      <Meta items={["About 2 minutes to read", "Anyone on your team", "Admins change it"]} />
      <CountsAcrossBrands holdback={false} loopsRetro={loopsRetro} />
      {introLearning ? <IntrosLearned /> : null}
      {articleLearning ? <ArticlesLearned /> : null}
      {angleLearning ? <AnglesLearned /> : null}
      {whatsNewLearning ? <WhatsNewLearned /> : null}
      {whatsNewPicksLearning ? <TicksLearned /> : null}
      {workLearning ? <WorkLearned /> : null}
      {decisionLearning ? <DecisionsLearned /> : null}
      <PicksCounted {...counted} />
      {draftsKept ? <DraftsKept angles={angleLearning} /> : null}
      {picksKept ? <PicksKept drafts={draftsKept} results={resultsKept} ticks={whatsNewPicksLearning} angles={angleLearning} counted={counted} /> : null}
      {vizzyTrace || stampInputs ? (
        <>
          <H2 id="where-it-is-kept">Where it is kept</H2>
          <UL>
            {vizzyTrace ? <li>{VIZZY_WEEKS_KEPT}</li> : null}
            {stampInputs ? <li>{inputsKept(vizzyTrace)}</li> : null}
          </UL>
        </>
      ) : null}
      <H2 id="vizzy">Ask Vizzy</H2>
      <P>
        Vizzy can read your brand&apos;s own learning counts for the last 90 days: for each kind of thing YouGrow makes, how far
        learning got, where it is stuck and why, and how often your team kept, changed or turned down what it made. Ask &quot;Is
        learning working for us?&quot; It never reads another brand&apos;s counts.
      </P>
      <NextPage slug="what-yougrow-learned" />
    </article>
  );
}
