import { H1, H2, Lead, P, Pairs, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { WHATS_NEW_WORDS as W } from "@/lib/whatsNew/words";
import { JUST_A_LIST } from "@/lib/ideas/words";
import { isOneNewsletterEnabled } from "@/lib/newsletter/flags";
import { LAUNCH_WORDS, PRODUCT_WORDS, SECTION_WORDS, SETTINGS_WORDS, THIS_WEEK_WORDS } from "@/lib/newsletter/words";
import { LOOP_RULES } from "@/lib/loops/registry";
import { WHATS_NEW_PICKS_CARD_TITLE, WHATS_NEW_PICKS_KEEP } from "@/lib/loops/editLoops/whatsNewPicksWords";
import { WHATS_NEW_CARD_TITLE, WHATS_NEW_KEEP } from "@/lib/loops/editLoops/whatsNewWords";
import { isWhatsNewLearningOn, isWhatsNewPicksLearningOn } from "@/lib/whatsNew/flags";
import type { HelpBodyProps } from "@/lib/help/pages";

/**
 * /help/whats-new-from-pull-requests (NEWSLETTER_WHATS_NEW_ENABLED, Work task 39): turn What's new
 * on in a product's Settings, what is read and what never is, the card on the Weekly page, a
 * newsletter's own product (Create, a waitlist's journey and Settings), how each line is checked,
 * Vizzy, and the messages. Every label and message is quoted from
 * src/lib/whatsNew/words.ts, so the page and the screens can't drift. Client safe: the How to drawer
 * loads it in the browser, so it imports only words, the learning rules' numbers and switch reads. With the brand's one newsletter
 * (NEWSLETTER_ONE_PER_BRAND_ENABLED, Work task 57) the section comes from the newsletter's Settings.
 * With What's new learning (WHATS_NEW_LEARNING_ENABLED, Work task 55, `whatsNewLearning`) it says
 * what is learned from the lines a team changes, what is taken out first, and where the card is; and
 * with learning from ticks (WHATS_NEW_PICKS_LEARNING_ENABLED, Work task 54, `whatsNewPicksLearning`)
 * the same of the pull requests it ticks in or out, and what a rule never does.
 */

/** A draft's price in AI credits and the drafts a product may make a day (credits.ts, types/whatsNew.ts; help.test.ts checks both). */
export const WHATS_NEW_HELP_CREDITS = 5;
export const WHATS_NEW_HELP_A_DAY = 10;
/** Pull requests AI sorts in one draft: MAX_CANDIDATES in src/lib/whatsNew/candidates.ts. */
export const WHATS_NEW_HELP_SORTED = 150;
/** How recent an approved section must be to go into a new newsletter: SECTION_FRESH_DAYS in src/lib/whatsNew/newsletter.ts. */
export const WHATS_NEW_HELP_FRESH_DAYS = 14;

export default function WhatsNewFromPullRequestsHelp({
  whatsNewLearning = isWhatsNewLearningOn(),
  whatsNewPicksLearning = isWhatsNewPicksLearningOn(),
}: HelpBodyProps & { whatsNewLearning?: boolean; whatsNewPicksLearning?: boolean } = {}) {
  const oneNewsletter = isOneNewsletterEnabled();
  return (
    <article>
      <H1>What&apos;s new from pull requests</H1>
      <Lead>
        Draft the What&apos;s new part of your newsletter from the pull requests your team merged. YouGrow sorts out what people
        would notice, writes it in plain words without changing what it means, and you approve every line.
      </Lead>
      <Meta items={["About 10 minutes to set up", "Admins set it up and approve; your whole team reads it", "Each week"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              A connected product (<Open href="/help/connect-your-product">Connect your product</Open>)
            </li>
            <li>
              The YouGrow GitHub App connected in <Open href="/admin/account/connections">Account › Connections</Open>, with your
              product&apos;s repositories
            </li>
          </>
        }
        unlocks={
          <>
            <li>A What&apos;s new section drafted from each week&apos;s merged pull requests</li>
            <li>Each line checked against the pull requests it comes from</li>
            <li>The section in your weekly newsletter with one press</li>
          </>
        }
      />

      <H2 id="turn-on">Turn it on for a product</H2>
      <Steps>
        <li>
          Open <Open href="/admin/products">Products</Open>, pick your product and open its <strong>Settings</strong> tab. The{" "}
          <strong>{W.title}</strong> section is below <strong>Save settings</strong>.
        </li>
        <li>
          Turn on <strong>{W.toggle}</strong>.
        </li>
        <li>
          Under <strong>{W.repos}</strong>, tick up to 3. The ones Learn from repo read are ticked for you.
        </li>
        <li>
          Leave <strong>{W.branch}</strong> empty to read each repository&apos;s default branch. Add any <strong>{W.skipLabels}</strong>, such
          as internal
          {oneNewsletter ? "." : <>, and change the <strong>{W.heading}</strong> if your newsletter calls it something else.</>}
        </li>
        <li>
          Press <strong>{W.save}</strong>, then <strong>{W.check}</strong>. It reads GitHub now, without AI, and says how many pull
          requests were merged, such as &quot;{W.counts(14, 5)}&quot;
        </li>
      </Steps>
      <P>{W.releaseNoteTip}</P>
      {oneNewsletter ? (
        <P>
          The section&apos;s heading is set in your newsletter&apos;s Settings, so the product has no {W.heading} field. In its place
          it says where the section goes: &quot;{PRODUCT_WORDS.goesInto("Acme weekly", "What's new")}&quot; or &quot;
          {PRODUCT_WORDS.notTicked("Acme weekly")}&quot;
        </P>
      ) : (
        <P>
          The same switch shows when you set up a newsletter, on a waitlist&apos;s journey and in its Settings. It is always the
          product&apos;s own setting: &quot;{W.shared("Acme Reports")}&quot;
        </P>
      )}
      <P>
        No {W.title} section in your product&apos;s Settings? Your brand doesn&apos;t have What&apos;s new yet. Every place
        it shows, from {oneNewsletter ? <strong>{THIS_WEEK_WORDS.tab}</strong> : "the Weekly page"} to your newsletters and Vizzy, stays hidden until it does.
      </P>

      <H2 id="what-we-read">What we read, and what we never read</H2>
      <P>
        YouGrow reads the pull requests merged since your last approved section: their titles, labels, descriptions and file
        names. It never reads your code, and it keeps only each one&apos;s title, labels, link and a short quote that backs what it
        was sorted as.
      </P>
      <P>First, fixed rules leave some out, with no AI. You can tick any of them back in:</P>
      <UL>
        <li>{W.reasons.skip_label}</li>
        <li>{W.reasons.release_note_none}</li>
        <li>{W.reasons.bump}</li>
        <li>{W.reasons.revert}</li>
        <li>{W.reasons.chore_title}</li>
        <li>{W.reasons.only_tests_ci_docs}</li>
      </UL>
      <P>Then AI sorts the rest, and must point to the words in each pull request that back its answer:</P>
      <Pairs
        head={["Sorted as", "What it means"]}
        rows={[
          [W.kinds.feature, "Something people can do that they couldn't before. Written about."],
          [W.kinds.improvement, "Something that works better or faster. Written about."],
          [W.kinds.fix, "Something that works again. Left out unless you tick it in."],
          [W.kinds.internal, "Nothing people would notice. Left out."],
          [W.kinds.unclear, "The words don't say. Left out unless you tick it in."],
        ]}
      />
      {whatsNewPicksLearning ? (
        <P>
          Once Vizzy has learned from your ticks, its rules can change which of these are written about: a fix can go in, and
          something new can stay out. <Open href="/help/whats-new-from-pull-requests#learned-whats-new-ticks">{WHATS_NEW_PICKS_CARD_TITLE}</Open> says how.
        </P>
      ) : null}
      <P>
        A pull request that says it ships turned off stays unticked, marked &quot;{W.off}&quot; A shop selling plants would see the same
        thing: a merged change called &quot;Add gift wrapping at checkout&quot; becomes a line, and &quot;Update dependencies&quot; is left out.
      </P>
      <P>
        When AI finds pull requests that make one change together and one of them says it ships turned off, the whole change
        waits, marked &quot;{W.reasons.group_off}&quot; AI sorts up to {WHATS_NEW_HELP_SORTED} pull requests in one draft. Any
        more are marked &quot;{W.reasons.not_analysed}&quot; for you to sort. Tick one in, or say what it is, and it is read in your next
        draft.
      </P>

      <H2 id="draft">Draft and approve it each week</H2>
      <Steps>
        {oneNewsletter ? (
          <li>
            Open your newsletter&apos;s <strong>{THIS_WEEK_WORDS.tab}</strong> tab. Each product ticked in its Settings has a card.
          </li>
        ) : (
          <li>
            On your programme&apos;s <strong>Overview</strong>, press <strong>Send this week&apos;s newsletter</strong>. Each product with
            What&apos;s new on has a card at the top.
          </li>
        )}
        <li>
          Press <strong>{W.draft}</strong>. It takes up to two minutes.
        </li>
        <li>
          Read the lines. Under each one is its check and the pull requests it comes from.
        </li>
        <li>
          Open the list of pull requests to see what each was sorted as and why. Tick one in or out, or change what it is, then
          press <strong>{W.draftAgain}</strong>. Your ticks are kept. Until you do, <strong>{W.approve}</strong> waits and the
          card says &quot;{W.approveWaits}&quot;
        </li>
        <li>
          Press <strong>{W.edit}</strong> to change or remove a line, then <strong>{W.saveEdits}</strong>.
        </li>
        <li>
          Press <strong>{W.approve}</strong>, or <strong>{W.decline}</strong> to drop it.
        </li>
        {oneNewsletter ? (
          <li>
            There is nothing to add: the card says &quot;{THIS_WEEK_WORDS.whatsNewNote}&quot; Press <strong>{W.copy}</strong> to
            paste it anywhere else. The next draft starts where this one ended.
          </li>
        ) : (
          <li>
            Pick a ready newsletter and press <strong>{W.addToNewsletter}</strong>, or press <strong>{W.copy}</strong> to paste it
            anywhere. The next draft starts where this one ended.
          </li>
        )}
      </Steps>
      <P>
        A draft the AI wrote uses {WHATS_NEW_HELP_CREDITS} AI credits. A product can make {WHATS_NEW_HELP_A_DAY} drafts a day.
      </P>

      <H2 id="newsletter">In your newsletter</H2>
      {oneNewsletter ? (
        <P>
          In your newsletter&apos;s Settings, under <strong>{SECTION_WORDS.whats_new.label}</strong>, tick the products and set the{" "}
          <strong>{SETTINGS_WORDS.heading}</strong>, then press <strong>{SETTINGS_WORDS.save}</strong>. Each issue you write takes
          each product&apos;s newest section approved in the last {WHATS_NEW_HELP_FRESH_DAYS} days, word for word, in the place
          set under <strong>{SETTINGS_WORDS.sectionsTitle}</strong>. See{" "}
          <Open href="/help/write-and-schedule#your-newsletter">Your newsletter</Open>.
        </P>
      ) : null}
      {oneNewsletter ? (
        <P>
          A waitlist&apos;s welcome journey says <strong>{LAUNCH_WORDS.addTo("Acme weekly")}</strong> on its <strong>End</strong> step,
          with your newsletter&apos;s name, and shows no product there or in its Settings. In their place it says &quot;
          {LAUNCH_WORDS.whatsNewMoved("Acme weekly")}&quot;
        </P>
      ) : (
        <>
          <P>Pick a newsletter&apos;s product once, and each new one starts with that product&apos;s approved section.</P>
          <Steps>
            <li>
              In <Open href="/help/write-and-schedule#write">Write a draft</Open>, choose <strong>Newsletter</strong> as the{" "}
              <strong>Hub channel</strong>.
            </li>
            <li>
              Under <strong>{W.fromProduct}</strong>, pick the product. With one product, it is picked for you. Choose{" "}
              <strong>{W.noProduct}</strong> to leave it out.
            </li>
            <li>
              Check its <strong>{W.toggle}</strong> switch is on, then press <strong>Build workflow</strong>.
            </li>
          </Steps>
          <P>
            Under the switch it says &quot;{W.intoNewsletter}&quot; It takes the newest section approved in the last{" "}
            {WHATS_NEW_HELP_FRESH_DAYS} days. With none, the newsletter is written as before, and you can add one later with{" "}
            <strong>{W.addToNewsletter}</strong>.
          </P>
          <P>
            A waitlist&apos;s welcome journey can hand people to the weekly newsletter. You see the product the waitlist was handed off
            to (<Open href="/help/launch-and-waitlist#hand-off">Hand it off to your product</Open>), with its switch, in two places, so you
            can turn What&apos;s new on there:
          </P>
          <UL>
            <li>
              On the journey&apos;s <strong>End</strong> step, under <strong>Then add them to the weekly newsletter</strong>
            </li>
            <li>
              On the waitlist&apos;s <strong>Settings</strong> tab, under <strong>Communication</strong>
            </li>
          </UL>
          <P>
            Not handed off yet? An admin can pick the product in either place once its status is Launched, or once it is marked{" "}
            {JUST_A_LIST}. The newsletter itself takes What&apos;s new from the product picked when you write it, as above.
          </P>
        </>
      )}

      <H2 id="checks">How each line is checked</H2>
      <P>
        A second AI step reads each line against its pull requests, and fixed rules look for a number, a name or a plan the pull
        requests don&apos;t have. Under each line you see one of these:
      </P>
      <UL>
        <li>{W.checks.passed}</li>
        <li>{W.checks.rewritten}: the first words show under it.</li>
        <li>{W.checks.flagged}: what to look for follows, such as &quot;{W.problems.new_number}&quot;</li>
        <li>{W.checks.unchecked}</li>
        <li>{W.editedByPerson}</li>
      </UL>

      {whatsNewLearning ? <WhatsNewLearned /> : null}
      {whatsNewPicksLearning ? <TicksLearned /> : null}

      <H2 id="vizzy">Ask Vizzy</H2>
      <P>
        Ask &quot;What did we ship this week?&quot; and Vizzy reads the latest draft. An admin can ask it to draft this week&apos;s What&apos;s new.
        Vizzy saves a draft only: approving, editing and adding it to a newsletter stay with you, on{" "}
        {oneNewsletter ? <strong>{THIS_WEEK_WORDS.tab}</strong> : "the Weekly page"}.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>
          <strong>{W.check}</strong> says how many pull requests were merged.
        </li>
        <li>
          The card on {oneNewsletter ? <strong>{THIS_WEEK_WORDS.tab}</strong> : "the Weekly page"} shows a line for each new or better
          thing, each with its check.
        </li>
        {oneNewsletter ? (
          <li>The next issue you write has the {W.title} section, under the heading set in your newsletter&apos;s Settings.</li>
        ) : (
          <li>After you add it, the newsletter has a {W.title} section, and adding it again replaces it.</li>
        )}
      </Checks>

      <H2 id="messages">Messages you might see</H2>
      <Messages
        rows={[
          [W.errors.github_app_needed, "Connect the YouGrow GitHub App, then pick your repositories."],
          [W.errors.classic, "Connect the YouGrow GitHub App. Your older connection keeps working for Learn from repo."],
          [W.errors.repo_not_on_install, "On GitHub, add the repository to the App's list, then come back."],
          [W.errors.permission, "Someone who owns the App's install on GitHub accepts the new permissions."],
          [W.errors.not_installed, "Install the App again, then pick your repositories."],
          [W.errors.slow_down, "Wait, then press again."],
          [W.errors.off, "Turn it on in the product's Settings."],
          [W.errors.no_repos, "Tick at least one repository and save."],
          [W.errors.nothing_merged, "Nothing to write about yet. Come back after your next merge."],
          [W.errors.too_many_today, "Edit the draft you have, or come back tomorrow."],
          [W.errors.plan, "See Plan and usage for the plans that include it."],
          [W.notSorted, "Tick the ones to write about, then press Draft again."],
          [W.notWritten, "Press Draft again in a minute."],
          [W.errors.not_approved, "Approve the draft first."],
          [W.errors.newsletter_scheduled, "Pick a newsletter that isn't scheduled yet."],
          [W.errors.autopilot_working, "Wait for the autopilot to finish, then add it."],
          [W.errors.too_long, "Shorten the newsletter or the section, then add it again."],
          [W.handOffFirst, `Set its status to Launched and hand it off, or mark it ${JUST_A_LIST}.`],
          [W.productGone, "Pick another product, or connect it again in Products."],
        ]}
      />

      <NextPage slug="whats-new-from-pull-requests" />
    </article>
  );
}

/** What's new learning (Work task 55): what is learned from the lines a team changes, and where the card is. */
function WhatsNewLearned() {
  return (
    <>
      <H2 id="learned-whats-new">{WHATS_NEW_CARD_TITLE}</H2>
      <P>
        When your team changes the lines of a What&apos;s new draft and then approves it, Vizzy learns what your team keeps changing,
        for your brand only, across all its products. Nobody gives it a list of things to look for: it learns whatever the changes
        show, and keeps a rule only when at least {LOOP_RULES.learningPairs} changed drafts show it. The next draft&apos;s lines
        follow the rules.
      </P>
      <UL>
        <li>
          What&apos;s new learns once there are {LOOP_RULES.editsFloor.pairs} changed drafts from {LOOP_RULES.editsFloor.days}{" "}
          different days, and again when {LOOP_RULES.newEdits} more arrive, at most once a week. Up to {LOOP_RULES.ruleItems} rules
          are kept, and only rules: no line is kept as an example. Drafts your team approved before it was switched on count too.
        </li>
        <li>
          Only the lines your team changed are read: not which pull requests you ticked in or out, and not a new heading. Before
          anything is learned, YouGrow takes out people&apos;s names, links, email addresses, handles, phone numbers and figures.
          Your product&apos;s name, its onboarding steps and glossary, and the names on your brand map stay, whole. A rule that still
          holds another name is left out. It is a careful check, not a promise: read the rules on the card, and use Edit or Forget if
          one carries a detail it shouldn&apos;t.
        </li>
        <li>
          The writer&apos;s own rules always win over what Vizzy learned: one line for each change, only what its pull requests say,
          and every line still goes through the check above.
        </li>
        <li>
          About 1 draft in 20 is written without what Vizzy learned, so YouGrow can check that learning helps. Draft again keeps the
          same side until a draft is approved, and a draft you decline counts as not used. Rules your team set with Edit or kept with{" "}
          {WHATS_NEW_KEEP} are always used, and so are all rules when <strong>Help check that learning works</strong> is off in{" "}
          <Open href="/admin/account/settings">Settings › General</Open>. If the rules read worse, a Go back card waits in{" "}
          <Open href="/admin/approvals">Review</Open>: Go back, or {WHATS_NEW_KEEP}.
        </li>
        <li>
          The rules show under {W.title} on the <strong>Settings</strong> tab of each product with What&apos;s new on, in{" "}
          <Open href="/admin/products">Products</Open>, the same rules on every product. Admins can Undo, Edit the rules (set by your
          team, so Vizzy leaves them alone), Forget (no rules, and never learn from those edits again), see History, and Pause
          learning from edits from the card&apos;s menu. Vizzy can read the rules too.
        </li>
      </UL>
    </>
  );
}

/** Learning from ticks (Work task 54): what is learned from the pull requests a team ticks in or out, what a rule never does, and where the card is. */
function TicksLearned() {
  return (
    <>
      <H2 id="learned-whats-new-ticks">{WHATS_NEW_PICKS_CARD_TITLE}</H2>
      <P>
        When your team ticks pull requests in or out of a What&apos;s new draft and then approves it, Vizzy learns which ones your
        team tells its users about, for your brand only, across all its products. Nobody gives it a list of things to look for: it
        learns whatever the ticks show, and keeps a rule only when at least {LOOP_RULES.learningPairs} drafts show it. The next
        draft follows the rules when it sorts your pull requests, and each one a rule chose says so: &quot;{W.reasons.learned_out}
        &quot; or &quot;{W.reasons.learned_in}&quot;
      </P>
      <UL>
        <li>
          Vizzy learns once there are {LOOP_RULES.editsFloor.pairs} approved drafts whose ticks you changed, from{" "}
          {LOOP_RULES.editsFloor.days} different days, and again when {LOOP_RULES.newEdits} more arrive, at most once a week. Up to{" "}
          {LOOP_RULES.ruleItems} rules are kept. A draft approved with the ticks it came with teaches nothing. Neither does ticking
          in a pull request the fixed rules above left out, or one that says it ships turned off. Nor does a tick on one the AI
          sorts as something else when you press <strong>{W.draftAgain}</strong>, though your tick still holds. Drafts approved
          before it was switched on count too, from when YouGrow began to keep what you tick.
        </li>
        <li>
          It reads as many of a draft&apos;s pull requests as fit, those whose ticks you changed first: each one&apos;s title and labels, what
          it was sorted as and what it does, beside your ticks. One whose line you removed isn&apos;t read. Before anything is learned, YouGrow takes out people&apos;s names, links, email
          addresses, handles, phone numbers and figures. Your product&apos;s name, its onboarding steps and glossary, and the names
          on your brand map stay, whole. A rule that still holds another name is left out. It is a careful check, not a promise: read
          the rules on the card, and use Edit or Forget if one carries a detail it shouldn&apos;t.
        </li>
        <li>
          Your own ticks always win over what Vizzy learned. A rule never writes about a pull request that says it ships turned off
          or whose words don&apos;t say what changed, and never one the fixed rules above left out.
        </li>
        <li>
          About 1 draft in 20 is sorted without what Vizzy learned, so YouGrow can check that learning helps. Draft again keeps the
          same side until a draft is approved. Rules your team set with Edit or kept with {WHATS_NEW_PICKS_KEEP} are always used, and
          so are all rules when <strong>Help check that learning works</strong> is off in{" "}
          <Open href="/admin/account/settings">Settings › General</Open>. If the rules read worse, a Go back card waits in{" "}
          <Open href="/admin/approvals">Review</Open>: Go back, or {WHATS_NEW_PICKS_KEEP}.
        </li>
        <li>
          The rules show under {W.title} on the <strong>Settings</strong> tab of each product with What&apos;s new on, in{" "}
          <Open href="/admin/products">Products</Open>, the same rules on every product. Admins can Undo, Edit the rules (set by your
          team, so Vizzy leaves them alone), Forget (no rules, and never learn from those ticks again), see History, and Pause
          learning from ticks from the card&apos;s menu. Vizzy can read the rules too.
        </li>
      </UL>
    </>
  );
}
