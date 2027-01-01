import { H1, H2, H3, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning, WhoGetsWhichEmails } from "@/components/help/blocks";
import { isEditModeEmailsEnabled } from "@/lib/content/editor/flags";
import { isSiteSignupsEnabled } from "@/lib/waitlist/siteFlags";
import { isSitesEditorEnabled, isSitesFormFollowsPageEnabled } from "@/lib/sites/flags";
import { FORM_CODE_WORDS, FORM_LOOK_WORDS } from "@/lib/sites/words";
import { isIdeaOfferEnabled, isIdeasEnabled, isIdeaSignalsEnabled, isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { OFFER_COPY, OFFER_LINES } from "@/lib/ideas/offerWords";
import { ANSWERS_WORDS, COUNT_WORDS, PROGRESS_WORDS, STEP_WORDS } from "@/lib/ideas/signalWords";
import { OFFER_LIMITS, QUESTION_LIMITS } from "@/lib/types/campaign";
import { QUESTION_COPY } from "@/lib/waitlist/questionWords";
import { isNavV2Enabled } from "@/lib/nav/flags";
import { ideaWord } from "@/lib/nav/terms";
import { WHO_WORDS, ideaMessages } from "@/lib/ideas/words";
import { isBrandMapUiEnabled } from "@/lib/brandMap/flags";
import { isWaitlistAbWinnerEnabled } from "@/lib/lifecycle/waitlist/flags";
import { isResultsChatEnabled } from "@/lib/metrics/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isConsentCheckEnabled, isConsentRecordEnabled, isConsentWordingEnabled } from "@/lib/consent/flags";
import { REACH_REASON, REACH_WORDS, WORDING_WORDS } from "@/lib/consent/words";
import { isVoiceInsightsEnabled, isVoiceInsightsThemesEnabled } from "@/lib/voiceInsights/flags";
import { READ_WITH_AI, SUM_UP_LABEL, THEMES_WORDS, VOICE_INSIGHTS_LABEL } from "@/lib/voiceInsights/words";
import { isWhatsNewEnabled } from "@/lib/whatsNew/flags";
import { isOneNewsletterEnabled } from "@/lib/newsletter/flags";

/**
 * With ideas on (LAUNCH_IDEAS_ENABLED) the page explains a launch's idea, and handing it off; comparing
 * launches and the status filter need the launches list too (nav v2). With ideas in the words
 * (`ideaWords`, isIdeaWordsEnabled()) a launch is called an idea; the slug and anchors stay. With
 * every send asking the consent record (`consentCheck` and `consentRecord`, CONSENT_CHECK_ENABLED,
 * F2) it says who gets each email and what a broadcast's confirm counts. With what people agree to
 * on (`consentWording`, CONSENT_WORDING_ENABLED, F3) it says what the forms say under the button,
 * the offers box, and why confirming starts on in an EU brand. With an idea saying what it is on
 * (`ideaOffer`, IDEA_OFFER_ENABLED, Work task 87) New idea asks What are you making?, and #what-it-is
 * takes the place of Say who it's for. With what happens next counted (`ideaSignals`,
 * IDEA_SIGNALS_ENABLED) #count says what each step counts and #questions how to ask a price. The
 * switches are read on the server, so the How to drawer passes them in.
 */
export default function LaunchAndWaitlistHelp({
  ideas = isIdeasEnabled(),
  ideaWords = isIdeaWordsEnabled(),
  consentRecord = isConsentRecordEnabled(),
  consentCheck = isConsentCheckEnabled(),
  consentWording = isConsentWordingEnabled(),
  ideaOffer = isIdeaOfferEnabled(),
  ideaSignals = isIdeaSignalsEnabled(),
}: HelpBodyProps = {}) {
  const live = consentRecord && consentCheck;
  const compare = ideas && isNavV2Enabled();
  const w = ideaWord(ideaWords);
  const messages = ideaMessages(ideaWords);
  // A server switch: /help and its Markdown copies show the section; the How to drawer leaves it out.
  const abWinner = isWaitlistAbWinnerEnabled();
  // Voice chat insights (VOICE_INSIGHTS_ENABLED, ADR-0032), a server switch like abWinner.
  const voiceInsights = isVoiceInsightsEnabled();
  const voiceThemes = isVoiceInsightsThemesEnabled();
  // What's new from pull requests (NEWSLETTER_WHATS_NEW_ENABLED, Work task 39), a server switch like abWinner.
  const whatsNew = isWhatsNewEnabled();
  // One newsletter per brand (NEWSLETTER_ONE_PER_BRAND_ENABLED, Work task 57): its Settings tick the lists and products.
  const oneNewsletter = isOneNewsletterEnabled();
  // The tidier Page & widget tab (SITES_FORM_FOLLOWS_PAGE_ENABLED, with the page card), a server switch like abWinner.
  const tidyTab = isSitesFormFollowsPageEnabled() && isSitesEditorEnabled();
  return (
    <article>
      <H1>{w.One} and waitlist</H1>
      <Lead>Create a waitlist, greet everyone who joins, then share it.</Lead>
      <Meta items={["About 15 minutes", "Admins", `Once per ${w.one}`]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Your brand in YouGrow</li>
            <li>
              <Open href="/help/email-sending">Email sending</Open> set up, so emails come from your own address
            </li>
          </>
        }
        unlocks={
          <>
            <li>A hosted waitlist page, and a widget for your own site</li>
            <li>A welcome email for everyone who joins</li>
            <li>Inviting your waitlist into your product later</li>
          </>
        }
      />

      <Warning>
        Turn on the welcome email before you share your page, so everyone gets it from the start. If people are already on
        the list when you first publish it, YouGrow asks whether they should get it too.
      </Warning>

      <H2 id="create">Create {w.a}</H2>
      <Steps>
        <li>
          Open <Open href="/admin/launches">{w.Many}</Open> and press <strong>New {w.one}</strong>.
        </li>
        <li>
          Type {ideaWords ? "an" : "a"} <strong>{w.One} name</strong>. It&apos;s the headline on your waitlist page.
        </li>
        {ideaOffer ? (
          <li>
            Admins can also answer <strong>{OFFER_COPY.ask}</strong> in one sentence, and press <strong>{OFFER_COPY.read}</strong>.
            Leave it empty if you like: <Open href="/help/launch-and-waitlist#what-it-is">Say what it is</Open> shows how to add it later.
          </li>
        ) : null}
        {ideas ? (
          <li>
            Admins can also write a <strong>Hypothesis (optional)</strong>: what you expect to happen, and for whom. You can
            change it on the Overview later.
          </li>
        ) : null}
        <li>
          Leave <strong>URL slug</strong> blank to make one from the name. Your page lives at /waitlist/ plus the slug, and
          the slug can&apos;t be changed later.
        </li>
        <li>
          Choose the <strong>Required contact detail</strong>. EMAIL suits most {w.many}.
        </li>
        <li>
          Set <strong>Spots skipped per referral</strong>: how far someone moves up for each friend who joins.
        </li>
        <li>
          Tick <strong>Require email verification (double opt-in)</strong> if people should confirm their email first.
          {consentWording ? " If your brand's data is kept in the EU, it starts ticked: confirming proves each person agreed. It doesn't for a phone only list, which can't confirm by email. You can untick it." : null}
        </li>
        <li>
          Press <strong>Create {w.one}</strong>. Your {w.one} opens on its Overview, with {ideaWords ? "an" : "a"}{" "}
          <strong>{w.One} checklist</strong>.
        </li>
      </Steps>
      <P>
        Only <strong>verified</strong> signups get the welcome email, broadcasts (one-off emails from the Emails tab) and
        invites. With double opt-in on, people are verified once they confirm their email. With it off, everyone is verified
        as soon as they join.
      </P>
      {live ? (
        <>
          <H2 id="consent">Who gets each email</H2>
          <P>
            Every email from your {w.one} asks each person&apos;s <Open href="/help/your-audience#consent">consent record</Open> first.
            It goes to everyone who confirmed, unless they unsubscribed from everything, marked an email as spam, their address
            bounced, or your team withdrew their agreement. If someone who unsubscribed confirms this {w.one} again, only this{" "}
            {w.one} is on again, and the Confirm page tells them so. If they sign up again without confirming, they are asked to
            confirm first.
          </P>
          <P>
            Press <strong>Send now</strong> on a broadcast and the confirm says how many of the people who confirmed get it, such as
            &quot;412 of 450 on the waitlist get it&quot;, with the reasons for the rest: {REACH_REASON.unsubscribed},{" "}
            {REACH_REASON.bounced}, {REACH_REASON.spam}, {REACH_REASON.withdrew}. These are the people Mailchimp leaves out: your
            brand&apos;s stop tag, or this {w.one}&apos;s tag taken off them. Above 20,000 people it says &quot;at least&quot;. Anyone
            who signed up with a phone number only is shown apart. Press <strong>Send to</strong> and the number to send it.
          </P>
          <UL>
            <li>A weekly newsletter asks as before, without a count.</li>
            <li>If the count can&apos;t be worked out in time, Send now asks as before, with a short warning; the tags still leave people out.</li>
          </UL>
        </>
      ) : null}
      {consentWording ? (
        <>
          <H2 id="agree">What people agree to</H2>
          <P>
            Under the button on your waitlist page and the widget, the form says what people agree to, with a link to your privacy
            policy. When they need to confirm, the link in their email confirms them and keeps the words they saw on the form. Only
            sign-ups from your own site see the Confirm page, which shows the words again under Confirm subscription.
          </P>
          <UL>
            <li>
              The words for every {w.one} are in <Open href="/help/email-sending#what-people-agree-to">Settings › Sending › What people agree to</Open>.
            </li>
            <li>
              To give one {w.one} its own, open its <strong>Settings</strong> tab and, under <strong>{WORDING_WORDS.title}</strong>, press{" "}
              <strong>{WORDING_WORDS.ownWords}</strong>. <strong>{WORDING_WORDS.useBrand}</strong> goes back to your brand&apos;s.
            </li>
            <li>
              A change makes a new version. Everyone keeps the version they saw, and their{" "}
              <Open href="/help/your-audience#consent">Proof</Open> shows those exact words.
            </li>
            <li>
              If your brand turned on the offers box, a second box asks to get all of your marketing email too. It is never ticked for
              them, and a tick is recorded on its own, with the box&apos;s words, when they join or confirm.
            </li>
            <li>
              In a brand whose data is kept in the EU, a new {w.one} starts with double opt-in ticked, because confirming proves each
              person agreed, and its Settings say why. A phone only {w.one} doesn&apos;t. {w.Many} you already have don&apos;t change.
            </li>
          </UL>
        </>
      ) : null}
      {isEditModeEmailsEnabled() ? (
        <P>
          In a broadcast or a welcome journey email, press <strong>Edit mode</strong> above the <strong>Body</strong> to write
          it the way it will look, with headings, bold, lists and links. Press <strong>Done</strong> to put it back in the email,
          then save the email as usual.
        </P>
      ) : null}

      {ideas ? (
        <>
          <H2 id="idea">Test it as an idea</H2>
          <P>
            {ideaWords ? "Each idea is tested with its own waitlist." : "Each launch tests an idea."} Its Overview starts with
            the Idea card, so your team can see what you expect and how it went.
          </P>
          <Steps>
            <li>
              Open your {w.one}. The <strong>Idea</strong> card is at the top of the Overview.
            </li>
            <li>
              Under <strong>Status</strong>, pick <strong>Exploring</strong>, <strong>Testing</strong>,{" "}
              <strong>Validated</strong>, <strong>Launched</strong>, <strong>Parked</strong> or <strong>Killed</strong>. It saves
              straight away, with your name and the date, for example &quot;Set to Testing by you on 18 Nov.&quot;
            </li>
            <li>
              Write the <strong>Hypothesis</strong> (up to 500 characters) and, as you learn, the <strong>Outcome</strong>{" "}
              (up to 2,000). Press <strong>Save</strong>.
            </li>
          </Steps>
          <P>
            Only admins change the Idea card. Everyone on your team can read it.{" "}
            {ideaWords
              ? "An idea made before statuses came in has none until someone picks one."
              : "A launch made before ideas has no status until someone picks one."}
          </P>
          <P>
            Parked or Killed leaves the waitlist open: people can still join, and its emails still go out. The card asks what
            to do. Press <strong>Keep it open</strong>, or <strong>Also close the waitlist</strong>, which does what{" "}
            <strong>Archive {w.one}</strong> on the Settings tab does: nobody new can join, its emails pause, scheduled emails go
            back to drafts, and it moves to Archived.
          </P>
          <P>
            For a newsletter or sign up list that isn&apos;t an idea, tick <strong>Just a list</strong> on the card. The card
            becomes one line, the {w.one} shows no status, and it&apos;s left out of comparisons and of{" "}
            <Open href="/help/your-audience#list">In more than one {w.one}</Open>. Press <strong>Make it an idea</strong> to undo
            it.
          </P>
        </>
      ) : null}

      {ideaOffer ? (
        <>
          <H2 id="what-it-is">Say what it is</H2>
          <P>
            An app, something you can hold, a service or an event: say what your {w.one} is in your own words, and what YouGrow
            writes for it says the same. The lines are on the Idea card, at the top of the Overview. Everyone on your team reads
            them, and admins change them.
          </P>
          <Steps>
            <li>
              Under <strong>{OFFER_COPY.ask}</strong>, type one sentence. Say who it&apos;s for and the price too, if you know
              them. For example: &quot;{OFFER_COPY.askEg}&quot;
            </li>
            <li>
              Press <strong>{OFFER_COPY.read}</strong>. Vizzy sorts your words into lines, and never adds a price or a number you
              didn&apos;t give. Or press <strong>{OFFER_COPY.byHand}</strong>.
            </li>
            <li>
              Check each line, change what isn&apos;t right and press <strong>Save the lines</strong>. Any of them can stay empty.
            </li>
          </Steps>
          <P>
            Does the card only say {OFFER_LINES.what}, from the sentence you started with? Press <strong>Change the lines</strong>,
            then <strong>{OFFER_COPY.read}</strong>, and Vizzy sorts that sentence into the rest.
          </P>
          <UL>
            <li>
              <strong>{OFFER_COPY.run}</strong>: an app, a shop or a service, or <strong>{OFFER_COPY.runNone}</strong>. It picks
              the examples you see. When all you run is a shop or a service, Home leaves out the steps for connecting an app until
              you connect something.
            </li>
            <li>
              <strong>{OFFER_LINES.what}</strong>, <strong>{OFFER_LINES.audience}</strong> and <strong>{OFFER_LINES.price}</strong>: what
              we write uses these. With nothing under {OFFER_LINES.audience}, we go by who your brand is for.
            </li>
            <li>
              <strong>{OFFER_LINES.yes}</strong>: how many people have to do what, such as 30 people order a box. Only your team sees
              it: nothing we write says it.
            </li>
            <li>
              <strong>{OFFER_LINES.then}</strong>: up to {OFFER_LIMITS.steps} steps after the waitlist, such as Ordered, then Ordered again. Only
              your team sees them.{" "}
              {ideaSignals ? (
                <>
                  <Open href="/help/launch-and-waitlist#count">Count what happens next</Open> shows what each one can count.
                </>
              ) : (
                <>YouGrow doesn&apos;t count them for you yet.</>
              )}
            </li>
          </UL>
          <H3>Words that need proof</H3>
          <P>
            Some words, such as organic, need proof by law. When your lines or your {w.own} name use one, Vizzy asks{" "}
            <strong>{OFFER_COPY.proofAsk}</strong> A word with no answer is marked on the card as having no proof yet. Press{" "}
            <strong>Change the lines</strong> to answer it later.
          </P>
          <UL>
            <li>
              Pick <strong>{OFFER_COPY.proofHave}</strong> and type what proves it, such as who certified you. What we write can then
              use the word.
            </li>
            <li>
              Pick <strong>{OFFER_COPY.proofNone}</strong> and we leave the word out of what we write from then on. Pages and emails you
              have already don&apos;t change, and neither does your {w.own} name. Read what we write before it goes out: AI can miss a
              hint, or the same claim in another language.
            </li>
          </UL>
          <P>
            The law differs by country, and Vizzy can miss a word or pick one that needs nothing. Check any you&apos;re not sure of.
            This isn&apos;t legal advice.
          </P>
          <H3>What uses these lines</H3>
          <UL>
            <li>This {w.own} own emails, their pictures, its voice chat, and the page Vizzy writes for it.</li>
            <li>
              Your blog articles, posts and newsletters, when they are about it. They only know an {ideaWords ? "idea" : "idea (a launch)"}{" "}
              whose <strong>Status</strong> is Testing, Validated or Launched, and at most the 5 changed last.
            </li>
            <li>Vizzy, when you ask about it in the chat.</li>
          </UL>
        </>
      ) : null}

      {ideaSignals ? (
        <>
          <H2 id="count">Count what happens next</H2>
          <P>
            A waitlist says who is interested. Your steps say who went on to order, book or come back. Connect your shop or app
            first: <Open href="/help/connect-your-product">Connect your product</Open> shows how. With nothing to connect, type
            your counts in, as below.
          </P>
          <Steps>
            <li>
              On the Idea card, press <strong>Change the lines</strong>. Under <strong>{OFFER_LINES.then}</strong>, each step has{" "}
              <strong>{STEP_WORDS.counts}</strong>.
            </li>
            <li>
              Pick something your shop or app sends us, such as Biscuits ordered. Then pick <strong>{STEP_WORDS.once}</strong> or{" "}
              <strong>{STEP_WORDS.twice}</strong>, which counts the people who came back.
            </li>
            <li>
              With more than one step and a number in {OFFER_LINES.yes}, pick which one is your yes: <strong>{STEP_WORDS.isYes}</strong>.
            </li>
            <li>
              Press <strong>Save the lines</strong>. The Overview then shows <strong>{PROGRESS_WORDS.title}</strong> in place of the
              four boxes.
            </li>
          </Steps>
          <UL>
            <li>
              Each person counts once, by their email address, for what they did since you made the {w.one}. For{" "}
              <strong>{STEP_WORDS.twice}</strong>, the latest time has to be since then, and earlier ones count too: the card says so
              when there are any. Staff you left out and people who were deleted don&apos;t count.
            </li>
            <li>
              Beside each step is the number from your waitlist, then how many more found you another way. Your yes counts everyone.
              If somebody joined or ordered without an email address, we can&apos;t tell who is from your waitlist, so the step
              counts everyone and says so.
            </li>
            <li>
              For an app, Signed up and Activated count only the people you invited, also when one is your yes. Activated needs to know what
              finishing onboarding is: add your app&apos;s onboarding steps in Products.
            </li>
            <li>
              Did your shop or app start sending an action after you made the {w.one}? The card says from which day, as what people
              did before that may be missing.
            </li>
            <li>
              A step we can&apos;t count says <strong>{PROGRESS_WORDS.notCounted}</strong> and why. It never shows 0 for something we
              don&apos;t know.
            </li>
            <li>
              Two {w.many} that count the same action count the same people, and both say so. If they&apos;re different products, send
              an action for each.
            </li>
          </UL>
          <H3>{COUNT_WORDS.title}</H3>
          <P>
            Sold at a market, or took bookings by phone? On the Overview, press <strong>{COUNT_WORDS.add}</strong>, and say where or
            what it was, how many, of what, and the day. It shows who typed it and when. These counts stay on their own, and are
            never added to a step, a percentage or your yes. To fix one, press <strong>{COUNT_WORDS.remove}</strong> and type it
            again.
          </P>

          <H2 id="questions">Ask people something as they join</H2>
          <Steps>
            <li>
              Open your {w.one}, then the <strong>Settings</strong> tab. Under <strong>Questions</strong>, press{" "}
              <strong>+ Add question</strong> and type it.
            </li>
            <li>
              Under <strong>{QUESTION_COPY.how}</strong>, pick <strong>In their own words</strong>, <strong>Pick one</strong>,{" "}
              <strong>Pick several</strong> or <strong>A price</strong>. For a price, pick the <strong>{QUESTION_COPY.currency}</strong>{" "}
              and type up to {QUESTION_LIMITS.prices} prices, one per line. People pick the most they would pay.
            </li>
            <li>
              Press <strong>Save changes</strong>.
            </li>
          </Steps>
          <P>
            The Overview adds the answers up under <strong>{ANSWERS_WORDS.title}</strong>: how many picked each one, and never who.
            When {OFFER_LINES.price} is one price in the same currency, such as £12 a box, and within the prices you offer, it also says how many picked that or more. You can change a
            question&apos;s words later, and the answers it has still count.
          </P>
          <P>{QUESTION_COPY.health}</P>
        </>
      ) : null}

      {/* With the lines on, who it's for is one of them. The tone is still picked in Settings. */}
      <H2 id="who-its-for">{ideaOffer ? "Pick another tone" : "Say who it's for"}</H2>
      {ideaOffer ? (
        <P>
          AI writes in your brand voice. To use another tone for one {w.one}, open its <strong>Settings</strong> tab, look under{" "}
          <strong>Strategy &amp; Context</strong>, pick one under <strong>{WHO_WORDS.tone}</strong> and press{" "}
          <strong>Save changes</strong>. To go back, pick <strong>{WHO_WORDS.ownTone}</strong>.
        </P>
      ) : isBrandMapUiEnabled() ? (
        <>
          <P>
            AI can write {w.a}&apos;s emails, make their pictures and run its voice chat. It goes by who your brand is for, on
            your <Open href="/admin/brand-kit/map">brand map</Open>, and by your brand voice. With both written, a new {w.one}{" "}
            needs nothing here.
          </P>
          <Steps>
            <li>
              To check, open your {w.one}, then the <strong>Settings</strong> tab. Look under{" "}
              <strong>Strategy &amp; Context</strong>.
            </li>
            <li>
              Under <strong>{WHO_WORDS.audience}</strong>, a line says whose words we use now: the names under Who it is for on
              your brand map, or its sentence about your brand if there are none. If it says neither, we leave it out.
            </li>
            <li>
              Is this {w.one} for other people, or in another tone? Pick one under <strong>{WHO_WORDS.audience}</strong> or{" "}
              <strong>{WHO_WORDS.tone}</strong>, then press <strong>Save changes</strong>. To go back, pick{" "}
              <strong>{WHO_WORDS.ownAudience}</strong> or <strong>{WHO_WORDS.ownTone}</strong>.
            </li>
          </Steps>
        </>
      ) : (
        <>
          <P>
            AI can write {w.a}&apos;s emails, make their pictures and run its voice chat. Say who the {w.one} is for, and
            they&apos;re written for those people. Until then, we leave it out.
          </P>
          <Steps>
            <li>
              Open your {w.one}, then the <strong>Settings</strong> tab. Look under <strong>Strategy &amp; Context</strong>.
            </li>
            <li>
              Pick one under <strong>{WHO_WORDS.audience}</strong>. The tone is your brand voice unless you pick another under{" "}
              <strong>{WHO_WORDS.tone}</strong>.
            </li>
            <li>
              Press <strong>Save changes</strong>. To go back, pick the first choice in either list.
            </li>
          </Steps>
        </>
      )}

      <H2 id="welcome">Turn on the welcome email</H2>
      <P>Every new {w.one} starts with a draft welcome journey. Nothing sends until you publish it.</P>
      <Steps>
        <li>
          Open your {w.one}, then the <strong>Emails</strong> tab.
        </li>
        <li>
          Next to <strong>Welcome &amp; nurture</strong>, press <strong>Set it up</strong>.
        </li>
        <li>
          On the <strong>Content</strong> tab, press <strong>Content pool</strong>. Write the email&apos;s{" "}
          <strong>Subject</strong> and body.
        </li>
        <li>
          On the <strong>Canvas</strong> tab, press <strong>Email</strong>. Under <strong>Sends from</strong>, choose the
          content you wrote.
        </li>
        <li>
          Connect <strong>Trigger</strong> to the email, and the email to <strong>End</strong>. Delete the old line from
          Trigger straight to End.
        </li>
        <li>
          Press <strong>Save draft</strong>, then <strong>Publish</strong>, and confirm.
        </li>
        <li>
          If people are already on the list, YouGrow asks whether they should get it too. Choose{" "}
          <strong>Send to them too</strong> or <strong>Only people who join from now</strong>.
        </li>
      </Steps>
      <P>
        If Publish is refused, the editor lists what to fix above its tabs. Rather have Vizzy write it? Ask Vizzy (⌘J) for
        welcome emails for this {w.one}. Vizzy saves a draft for you to check here, and it shows in Review. It never
        publishes.
      </P>

      {abWinner ? (
        <>
          <H2 id="pick-a-winner">Pick the winning email</H2>
          <P>When an email in the welcome journey runs an A/B test, you decide which version wins.</P>
          <Steps>
            <li>
              Open your {w.one}, then the <strong>Analytics</strong> tab.
            </li>
            <li>
              Under <strong>Emails</strong>, open the email sequence. Each email with a test lists its versions with their
              opens and clicks.
            </li>
            <li>
              Once a version has 50 sends, press <strong>Promote</strong> next to it, and confirm.
            </li>
          </Steps>
          <P>
            From then on, everyone who reaches that email gets the winner, in whichever journey editor this {w.one} is
            built. People who already had the email keep the version they got. The email shows{" "}
            <strong>A/B promoted</strong>, with <strong>winner</strong> next to the version you picked.
          </P>
          <P>
            To test that email again, turn <strong>A/B test this email</strong> off and on in the new journey editor, then
            publish: the new test runs and the earlier pick stops applying. Until you publish, the Analytics tab shows
            the earlier pick. In the original editor, press <strong>Start a new test</strong>.
            {isResultsChatEnabled()
              ? " Ask Vizzy how the emails did, and it says which version of each test won and when it was picked."
              : null}
          </P>
        </>
      ) : null}

      <H2 id="share">Share your waitlist</H2>
      <Steps>
        <li>
          Open your {w.one}, then the <strong>Page &amp; widget</strong> tab.
        </li>
        {tidyTab ? (
          <>
            <li>
              Once your {w.one}&apos;s page is live, press <strong>Copy</strong> next to its address under{" "}
              <strong>Your page</strong>. Post it anywhere. Before that, choose <strong>Hosted</strong> under{" "}
              <strong>{FORM_CODE_WORDS.title}</strong> and press <strong>Copy link</strong>.
            </li>
            <li>
              To put the form on your own site, go to <strong>{FORM_CODE_WORDS.title}</strong> and choose{" "}
              <strong>Full</strong>, <strong>Mini</strong> or <strong>Docked</strong>. Press{" "}
              <strong>{FORM_CODE_WORDS.copy}</strong> and paste it into your site where the form should go.
            </li>
          </>
        ) : (
          <>
            <li>
              To share the hosted page, choose <strong>Hosted</strong> and press <strong>Copy link</strong>. Post it anywhere.
            </li>
            <li>
              To put the form on your own site, choose <strong>Full</strong>, <strong>Mini</strong> or <strong>Docked</strong>.
              Press <strong>Copy</strong> next to <strong>Embed snippet</strong> and paste it into your page.
            </li>
          </>
        )}
        <li>
          Embedded it? On the {w.own} <strong>Settings</strong> tab, paste that page&apos;s full address into{" "}
          <strong>Waitlist URL</strong>, so referral links point to your site. Press <strong>Save changes</strong>.
        </li>
        <li>
          Back on <strong>Page &amp; widget</strong>, open <strong>Social</strong>. Write a <strong>Share message</strong>,
          pick the share buttons people see after joining, and press <strong>Save</strong>.
        </li>
      </Steps>
      {isSitesFormFollowsPageEnabled() ? (
        <P>
          Once your {w.one} has a live page, the embedded form and Check your status take your page&apos;s look, so the
          form looks the same on your page and on your site. <strong>Branding</strong> names the look. To use your own
          colours in embeds instead, tick <strong>{FORM_LOOK_WORDS.ownLabel}</strong> and press{" "}
          <strong>Save branding</strong>. A form whose colours you changed before keeps them until you untick it, and
          embed code that sets colours of its own keeps those.
        </P>
      ) : null}
      <P>
        Your referral reward is <strong>Spots skipped per referral</strong>, under <strong>Gamification</strong> on the
        Settings tab. Keep it above 0 so people move up when friends join.
      </P>

      {isSiteSignupsEnabled() ? (
        <>
          <H2 id="own-form">Use your own sign-up form</H2>
          <P>
            Rather keep your own box than embed ours? On <strong>Page &amp; widget</strong>, choose{" "}
            <strong>Your own form</strong>: your server adds each email with the {w.own} site key, and YouGrow sends the
            confirmation.{" "}
            {ideaWords
              ? "For a newsletter, use a waitlist just for it, and tick Just a list on its Idea card."
              : "For a newsletter, use a launch just for it."}
            {oneNewsletter ? " Then tick its list in your newsletter's Settings." : ""} See{" "}
            <Open href="/help/newsletter-from-your-site">Newsletter from your own site</Open>.
          </P>
          <WhoGetsWhichEmails ideaWords={ideaWords} />
        </>
      ) : null}

      {compare ? (
        <>
          <H2 id="compare">Compare {w.many} side by side</H2>
          <Steps>
            <li>
              Open <Open href="/admin/launches">{w.Many}</Open>. Each {w.one} shows its status. Pick a status at the top, such
              as <strong>Testing</strong>, to show only those.
            </li>
            <li>
              Tick 2 to 4 {w.many}, then press <strong>Compare side by side</strong>.
            </li>
            <li>
              {ideaSignals ? (
                <>
                  Each {w.one} gets a column: its status, hypothesis and outcome, <strong>Waitlisted</strong> and{" "}
                  <strong>Verified</strong>, then its own steps, how close it is to its yes, and what it costs. Each bar is against
                  that {w.own} own waitlist.
                </>
              ) : (
                <>
                  Each {w.one} gets a column: its status, hypothesis and outcome, then <strong>Waitlisted</strong>,{" "}
                  <strong>Verified</strong>, <strong>Invited</strong>, <strong>Signed up</strong> and <strong>Activated</strong>. Each
                  bar is against that {w.own} own waitlist, and the line under it is the share of the step before.
                </>
              )}
            </li>
          </Steps>
          <P>
            {w.Many} marked Just a list have no box. Press <strong>All {w.many}</strong> to go back.
          </P>
        </>
      ) : null}

      {ideas ? (
        <>
          <H2 id="hand-off">Hand it off to your product</H2>
          <P>Once an idea is built, say which product it became, so the two stay linked.</P>
          <Steps>
            <li>
              On the Idea card, set the status to <strong>Launched</strong>.
            </li>
            <li>
              Under <strong>Hand off to a product</strong>, pick the product. The one your latest invite wave went to is picked
              first. Products come from <Open href="/help/connect-your-product">Connect your product</Open>, and test ones say
              Sandbox.
            </li>
            <li>
              Press <strong>Hand off</strong>. The card says which product, when and who, for example &quot;Handed off to Lumen
              app on 4 Nov by you.&quot;
            </li>
          </Steps>
          <P>
            To change it, pick another product while the status is Launched and press <strong>Hand off</strong> again. Each
            change is kept. The line stays if the status moves on later.
          </P>
          {whatsNew && oneNewsletter ? (
            <P>
              Which products go into your newsletter is chosen in its Settings, not here. See{" "}
              <Open href="/help/whats-new-from-pull-requests#newsletter">What&apos;s new from pull requests</Open>.
            </P>
          ) : whatsNew ? (
            <P>
              You see that product and its What&apos;s new switch on the welcome journey&apos;s <strong>End</strong> step and on the{" "}
              <strong>Settings</strong> tab, under <strong>Communication</strong>, so you can turn it on there. Which product a
              newsletter takes What&apos;s new from is picked when you write it. See{" "}
              <Open href="/help/whats-new-from-pull-requests#newsletter">What&apos;s new from pull requests</Open>.
            </P>
          ) : null}
        </>
      ) : null}

      {voiceInsights ? (
        <>
          <H2 id="voice-insights">{READ_WITH_AI.label}</H2>
          <P>
            The voice chat after someone joins asks why they joined and moves them up the list. AI can also read each chat
            for you: a short summary in their own words, which of your topics came up, and values for their fields that
            someone on your team confirms.
          </P>
          <Steps>
            <li>
              Open your {w.one}, then the <strong>Settings</strong> tab. Under <strong>AI Conversation</strong>, tick{" "}
              <strong>Enable post-signup AI voice conversation</strong> if it isn&apos;t on.
            </li>
            <li>
              Tick <strong>{READ_WITH_AI.label}</strong> and press <strong>Save changes</strong>.
            </li>
          </Steps>
          <P>
            From then on the chat tells people, before they start, that your brand keeps what they say and that AI reads it to
            sum up the chat. Within a few minutes of each chat, its summary and topics show on the person&apos;s page for
            admins, as the conversation does. Members see that a chat happened and on which {w.one}.
          </P>
          <P>
            AI reads only chats saved under that line, so chats from before you ticked the box, or after you untick it, are
            never read. Each brand reads up to 200 chats a day. A chat that waits longer, or that AI couldn&apos;t read after 3
            tries, has <strong>{SUM_UP_LABEL}</strong> on the person&apos;s page for an admin. It needs{" "}
            <strong>{VOICE_INSIGHTS_LABEL}</strong> in your plan: see <Open href="/help/plan-and-usage">Plan and usage</Open>.
          </P>
          {voiceThemes ? (
            <>
              <P>
                Once AI has summed up 10 chats on {w.a}, its Overview shows <strong>{THEMES_WORDS.title}</strong>: up to 8 themes
                several people raised, in AI&apos;s words, each with how many people. A person counts once a theme. AI builds
                them from the summaries only, never from what people said, and builds them again after every 10 new summaries.
                Only chats summed up since {THEMES_WORDS.title} was turned on count toward the first 10, and until then the card
                says how many more it waits for.
                Everyone on your team sees the themes and counts. An admin presses a theme to see who is in it, newest first,
                each with a link to their page, and <strong>Show all</strong> for the rest.
              </P>
              <P>
                When someone is erased they leave every theme, and a theme left with nobody goes. Their export lists the themes
                they are in. Deleting the {w.one} deletes its themes.
              </P>
            </>
          ) : null}
        </>
      ) : null}

      <H2 id="close">Close {w.a}, or delete it</H2>
      <P>
        Both are at the bottom of the {w.own} <strong>Settings</strong> tab, for admins.{" "}
        <strong>Archive {w.one}</strong> closes the waitlist, pauses its emails and keeps everything. You can restore it from
        the same place.
      </P>
      <P>
        Deleting it takes its sign-ups, emails and results for good. The people it added to Mailchimp stay there, and the box
        says which tags to look for.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>
          On the Overview, the checklist ticks &quot;Publish your waitlist&quot;, &quot;Turn on the welcome email&quot; and
          &quot;Offer a referral reward&quot;.
        </li>
        <li>
          The <strong>Emails</strong> tab shows <strong>Welcome &amp; nurture</strong> as <strong>Live</strong>.
        </li>
        <li>
          Join from your own hosted page. The welcome email arrives (confirm your email first if double opt-in is on).
        </li>
        <li>
          <strong>Total signups</strong> and <strong>Verified</strong> on the Overview go up.
        </li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          ideaWords
            ? ["Idea name is required.", "Type an Idea name, then press Create idea again."]
            : ["Launch name is required.", "Type a Launch name, then press Create launch again."],
          [
            "use lowercase letters, numbers and hyphens",
            "The URL slug can only use lowercase letters, numbers and hyphens. Or leave it blank.",
          ],
          [
            ideaWords
              ? "This idea's emails come from a shared default address until you verify your sending domain."
              : "This launch's emails come from a shared default address until you verify your sending domain.",
            <>
              Verify your domain in <Open href="/help/email-sending">Email sending</Open>. Until then, your welcome and invite
              emails don&apos;t come from you.
            </>,
          ],
          ["Add at least one email.", "The welcome journey has no email yet. Add one on the Canvas tab, or ask Vizzy to draft it."],
          ...(live
            ? ([
                [REACH_WORDS.countFailed, "Press OK to send anyway, or Cancel and try again in a moment. Everyone the record stops is still left out."],
                [REACH_WORDS.nobody, "Everyone on this list has a reason not to get it. Check the reasons, then send to people who agreed."],
              ] as Array<[string, string]>)
            : []),
          ["Fix the issues listed before publishing.", "Open the list above the tabs, fix each item, then press Publish again."],
          ...(voiceInsights && voiceThemes
            ? ([[THEMES_WORDS.openFailed, "Press the theme again in a minute. Only admins can open a theme."]] as Array<[string, string]>)
            : []),
          ...(abWinner
            ? ([
                [
                  "Another version already won this test. Reload the page to see it.",
                  "Someone picked the winner of this email after you opened the page. Reload it to see which version won.",
                ],
              ] as Array<[string, string]>)
            : []),
          [
            "Until then, your emails come from a shared default address.",
            <>
              Your sending domain isn&apos;t verified yet. See <Open href="/help/email-sending">Email sending</Open>.
            </>,
          ],
          ...(ideas
            ? ([
                ideaOffer
                  ? [messages.restNotSaved, `The ${w.one} was created, but its lines or its hypothesis didn't save. Press Try again. If that doesn't work either, press Open its Overview and add them on the Idea card.`]
                  : [
                      messages.hypothesisNotSaved,
                      `The ${w.one} was created, but its hypothesis didn't save. Press Open its Overview and write it on the Idea card.`,
                    ],
                [messages.closeFailed, "The new status is kept. Press Also close the waitlist again, or archive it from the Settings tab."],
                [messages.notLaunched, "Pick Launched under Status first, then press Hand off."],
                [messages.productGone, "That product was disconnected. Pick another one, or connect it again."],
              ] as Array<[string, string]>)
            : []),
          ...(ideaOffer
            ? ([
                [OFFER_COPY.notRead, "Press the same button again in a minute, or type the lines yourself. What you typed is still there."],
                [OFFER_COPY.notLooked, "Press Check them now again in a minute. Until it works, make sure yourself that you can prove what the lines say."],
                [OFFER_COPY.used, "Every admin of your brand shares the 30, and each save of new words uses one, as Vizzy looks for words that need proof. Past the 30 the lines still save, and the card says nobody has checked them."],
                [OFFER_COPY.unchecked, "The lines or the name changed, and Vizzy hasn't looked at them since. Press Check them now on the Idea card. Until then, make sure yourself that you can prove what the lines say."],
                [OFFER_COPY.proofBlank, "Type what proves the word, such as who certified you, then save the lines again."],
              ] as Array<[string, string]>)
            : []),
          ...(ideaSignals
            ? ([
                [PROGRESS_WORDS.notPicked, "Press Change the lines on the Idea card, and pick what the step counts."],
                [STEP_WORDS.noProduct, "Press Open Products and connect it. Until then, type your counts in."],
                [PROGRESS_WORDS.unread, "Nothing is lost. Reload the page in a minute."],
                [messages.actionGone, "It stopped being sent, or the shop or app was disconnected, after you opened the page. Pick another one, then save the lines again."],
                [messages.actionsUnread, "Nothing was saved. Press Save the lines again in a minute."],
                [COUNT_WORDS.full, "Press Remove beside one you no longer need."],
                [COUNT_WORDS.future, "Check the day, then press Save it again."],
              ] as Array<[string, string]>)
            : []),
        ]}
      />

      <NextPage slug="launch-and-waitlist" ideaWords={ideaWords} />
    </article>
  );
}
