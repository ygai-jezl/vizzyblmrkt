import { H1, H2, H3, Lead, P, UL } from "@/components/developers/Doc";
import { Messages, NextPage, Open, Warning } from "@/components/help/blocks";
import { isIdeaStartEnabled } from "@/lib/auth/flags";
import { isIdeaOfferEnabled, isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { isPhoneLayoutEnabled, isVizzyPanelSizesEnabled } from "@/lib/nav/flags";
import { PHONE_WORDS } from "@/lib/nav/phoneWords";
import { VIZZY_PANEL_WORDS as VP } from "@/lib/nav/vizzyPanelWords";
import { isOnboardingEnabled, isOnboardingVoiceEnabled } from "@/lib/onboarding/flags";
import { isNextActionCardEnabled } from "@/lib/nextAction/flags";
import { NEXT_ACTION_WORDS } from "@/lib/nextAction/words";
import { ABOUT_WORDS, BASICS_WORDS, COMING_UP_WORDS, FACT_WORDS, HOME_WORDS, SUGGESTION_WORDS, VOICE_WORDS, WELCOME_WORDS } from "@/lib/onboarding/words";
import type { HelpBodyProps } from "@/lib/help/pages";

/**
 * The /help hub: the five setup stages in order, and where the order matters. With ideas in the
 * words (`ideaWords`) stage 2 is Idea, as Home calls it; its anchor stays #launch, and stage 4 stays
 * Launch product. With getting to know a new brand on (`onboarding`), #about-you says what the
 * welcome asks, and Home starts where the brand is rather than at stage 1. With voice too
 * (`onboardingVoice`), it says how Talk with Vizzy works, what is kept and what isn't, and how
 * Here's what I learned works after a call. It also says where to change the answers later (Settings,
 * About your business) and how they order Home's Your next action, what Vizzy reads in every chat,
 * and how something new Vizzy hears in a later chat waits for an admin's Keep. #sidebar says how the
 * sidebar's Coming up works for a brand that answered on the welcome. With the phone layout on
 * (`phoneLayout`), #phone says where the menu, Vizzy and How to are on a phone. With Vizzy's card on Home
 * (`nextActionCard`), #next-action says how Your next action works: the steps and their why, the
 * buttons, a quick question's answer waiting in About your business, Dismiss, Show another, when a
 * new card comes, and the messages it shows. With the panel's sizes on (`vizzySizes`, Work task 38),
 * Ask Vizzy says how to make the panel wider: its edge, Split screen, then Full screen. With
 * IDEA_START_ENABLED (`ideaStart`, Work task 81), the welcome also comes to a brand that has only the
 * idea made with it, and the card starts with a page that waits to be published. With IDEA_OFFER_ENABLED
 * (`ideaOffer`, Work task 87), stage 4 says when Home leaves it out.
 */
export default function GetSetUpHelp({
  ideaWords = isIdeaWordsEnabled(),
  onboarding = isOnboardingEnabled(),
  onboardingVoice = isOnboardingVoiceEnabled(),
  nextActionCard = isNextActionCardEnabled(),
  phoneLayout = isPhoneLayoutEnabled(),
  vizzySizes = isVizzyPanelSizesEnabled(),
  ideaStart = isIdeaStartEnabled(),
  ideaOffer = isIdeaOfferEnabled(),
}: HelpBodyProps = {}) {
  const ownIdea = ideaStart ? " The idea made from your sentence as you named your brand doesn't count." : "";
  return (
    <article>
      <H1>Get set up</H1>
      <Lead>
        {onboarding
          ? "Five stages. Home shows where you are and your next action."
          : "Five stages, in order. Each one unlocks the next. Home shows where you are and what to do next."}
      </Lead>

      <H2 id="brand">First, your brand</H2>
      <P>
        Everything in YouGrow belongs to a brand. Make one from the brand switcher at the top of the sidebar with{" "}
        <strong>Add Brand</strong>, or <Open href="/admin/brands/new">here</Open>. You need its name, your website (such as
        yourbrand.com) and a <strong>Data region</strong>. The region is where its data lives, and it can&apos;t be changed
        later. <strong>Add Brand</strong> shows for the people on your YouGrow&apos;s admin list.
      </P>

      {onboarding ? (
        <>
          <H2 id="about-you">Tell Vizzy about your business</H2>
          {onboardingVoice ? (
            <P>
              The first time an admin opens Home for a new brand, YouGrow opens a welcome page. Choose{" "}
              <strong>{WELCOME_WORDS.talk}</strong> to talk it through by voice in 3 to 5 minutes, or answer 4 quick questions
              instead. <strong>Skip for now</strong> goes straight to Home. It shows once per brand. Members don&apos;t see it,
              and a brand that already has something in it never gets it.{ownIdea}
            </P>
          ) : (
            <P>
              The first time an admin opens Home for a new brand, YouGrow opens a welcome page. Choose{" "}
              <strong>Answer 4 quick questions</strong>, or <strong>Skip for now</strong> to go straight to Home. It shows
              once per brand. Members don&apos;t see it, and a brand that already has something in it never gets it.{ownIdea}
            </P>
          )}
          <P>
            The questions ask who you are, what you run, where it is today and what you want from YouGrow first. Each answer
            saves as soon as you pick it, so closing the page keeps what you picked. Press 1, 2 or 3 to pick from the keyboard,{" "}
            <strong>Skip</strong> to leave a question blank, or <strong>Back</strong> to change the one before.
          </P>
          <P>
            After the fourth, <strong>That&apos;s all four</strong> lists your answers. Choose{" "}
            <strong>See your next action</strong> to go to Home.
          </P>
          {onboardingVoice ? (
            <>
              <P>
                Your browser asks to use your microphone the first time. Vizzy listens only on the welcome page. During the
                call, Vizzy makes sure it hears who you are, what you run, where it is today and what you want first, and
                ticks each one off as you talk. It moves on to the next one by itself. Talk about anything else too.{" "}
                <strong>{VOICE_WORDS.mute}</strong> stops sending your voice, and <strong>{VOICE_WORDS.end}</strong> finishes
                the call. It ends by itself after 5 minutes.
              </P>
              <P>
                Vizzy keeps the words, never the audio. Your voice goes to Google&apos;s Gemini API for the call and isn&apos;t
                stored. The transcript stays with your brand until you delete it in Settings, under About your business. Each
                brand has one call a day.
              </P>
              <Messages
                rows={[
                  [VOICE_WORDS.blocked, "Allow the microphone for this site in your browser, then open the welcome again."],
                  [VOICE_WORDS.usedToday, "Answer the 4 quick questions now, or talk with Vizzy tomorrow (UTC)."],
                  [VOICE_WORDS.full, "Delete a conversation you no longer need in Settings, under About your business."],
                  [VOICE_WORDS.unavailable, "Answer the 4 quick questions, or try again later."],
                  [
                    VOICE_WORDS.dropped,
                    "Choose See what I learned when it shows: Vizzy works from the words you said before it dropped. When it doesn't, your words so far are in Settings, under About your business, and you can answer the 4 quick questions instead.",
                  ],
                ]}
              />
            </>
          ) : null}
          {onboardingVoice ? (
            <P>
              After a call with Vizzy, <strong>Here&apos;s what I learned</strong> shows the four answers and what else Vizzy
              heard, each with your own words. Change an answer, or <strong>Remove</strong> anything that&apos;s off (
              <strong>Undo</strong> brings it back). <strong>Read the transcript</strong> shows the whole conversation. Nothing
              is saved until you choose <strong>Looks right</strong>.
            </P>
          ) : null}
          <P>
            Change your answers any time in <Open href="/admin/account/settings">Settings › General</Open>, under{" "}
            <strong>{ABOUT_WORDS.title}</strong>. Each one saves as soon as you pick it, and a question you skipped reads{" "}
            <strong>{BASICS_WORDS.notPicked}</strong> until you answer it. Only admins see it.
          </P>
          {onboardingVoice ? (
            <P>
              It also lists what Vizzy learned, each with your own words. <strong>{FACT_WORDS.remove}</strong> takes one out for
              good. Under Conversations, <strong>{ABOUT_WORDS.view}</strong> reads a call again and{" "}
              <strong>{ABOUT_WORDS.delete}</strong> removes its transcript for good. What Vizzy learned from it stays until you
              remove it. <strong>{ABOUT_WORDS.talkAgain}</strong> opens the welcome for another call.
            </P>
          ) : null}
          <P>
            Vizzy reads your answers and the facts you kept in every chat, so its answers fit your business. When a member
            chats with Vizzy, it reads the four answers only.
          </P>
          <P>
            When you tell Vizzy something new about the business in a later chat, such as a deadline, a channel or a goal, it
            reads it back and asks before it adds it. It then waits at the top of <strong>{ABOUT_WORDS.learned}</strong>,
            marked &quot;{SUGGESTION_WORDS.waiting("25 Nov")}&quot;, and in Review. <strong>{SUGGESTION_WORDS.keep}</strong>{" "}
            adds it, with the chat under Conversations, and <strong>{FACT_WORDS.remove}</strong> drops it. Vizzy uses it only
            once an admin keeps it, and one nobody decides goes after 30 days.
          </P>
          <Messages
            rows={[
              [SUGGESTION_WORDS.full, `Remove a fact you no longer need under ${ABOUT_WORDS.learned}, then press Keep again.`],
              [SUGGESTION_WORDS.decided, "Another admin decided it a moment ago. Refresh Settings to see where it went."],
            ]}
          />
          <P>
            Home&apos;s <strong>{HOME_WORDS.nextAction}</strong> starts with the stage that fits your answers: the waitlist
            first for an idea, content first when you want an audience, and your product first for an app that wants
            customers. A shop or a service never starts with connecting an app. With no answers, it starts at the first stage
            not done.
            {ideaStart
              ? ` While you have one ${ideaWords ? "idea" : "launch"} and its page is written but not published, it starts there, whatever you answered or skipped.`
              : null}
          </P>

          {nextActionCard ? (
            <>
              <H2 id="next-action">{NEXT_ACTION_WORDS.title}</H2>
              <P>
                Once you&apos;ve told Vizzy about your business, it writes <strong>{NEXT_ACTION_WORDS.title}</strong> on Home
                for you: 1 to 3 steps that fit your business and where it is, each with a line on why, in your own words. Only
                admins see it, because it&apos;s written from About your business. Members see the steps list.
              </P>
              <P>
                A step&apos;s button opens the page that does it, or asks Vizzy in the chat below. Some steps ask one quick
                question: your answer waits in <strong>{ABOUT_WORDS.title}</strong> for you to keep, and Vizzy plans with it once
                you do. A goal you named shows how far you&apos;ve got, and counts as done once you get there. What you&apos;ve
                done moves to the top of the card as a green note, marked {NEXT_ACTION_WORDS.doneToday} on the day you did it.
              </P>
              {ideaStart ? (
                <P>
                  While you have one {ideaWords ? "idea" : "launch"} and its page is written but not published, the first step
                  opens that page. Opening it isn&apos;t publishing it, so the step stays on the card until you do. Vizzy offers to
                  write a page only where your plan includes it. If you named your brand without a website, it suggests nothing that
                  needs one until you add yours as the Primary domain on <Open href="/admin/account">Settings › Sending</Open>.
                </P>
              ) : null}
              <P>
                <strong>{NEXT_ACTION_WORDS.dismiss}</strong> takes a step off the card. Add a reason if you like: Vizzy reads it,
                and won&apos;t suggest that step again for 30 days. <strong>{NEXT_ACTION_WORDS.another}</strong> asks Vizzy for a
                different card.
              </P>
              <P>
                Vizzy writes a new card when something changes, such as {ideaStart ? "a new idea" : "your first idea"}, your first
                sign-ups or a fact you kept, and once every step on the card is done or dismissed. It never writes one on every
                visit, and Home never waits for it. Removing a fact or deleting a conversation clears the card and everything it
                said, and Vizzy writes a new one; a step you dismissed still stays off it. When Vizzy can&apos;t write one, Home
                lists the steps of the stage that fits your answers instead, and tries again later.
              </P>
              <Messages
                rows={[
                  [NEXT_ACTION_WORDS.answerWaiting, `Open Settings › General, under ${ABOUT_WORDS.title}, and press Keep on it.`],
                  [NEXT_ACTION_WORDS.answerTooMany, `Keep or remove what waits under ${ABOUT_WORDS.title} in Settings › General. Your answer is on the card.`],
                  [NEXT_ACTION_WORDS.answerFull, `Remove a fact you no longer need under ${ABOUT_WORDS.title} in Settings › General.`],
                  [NEXT_ACTION_WORDS.answerNotSaved, `Your answer is on the card. Tell Vizzy in the chat if you want it in ${ABOUT_WORDS.title}.`],
                  [NEXT_ACTION_WORDS.limited, "Vizzy writes up to 20 cards a brand a day. The card you have stays until tomorrow."],
                  [NEXT_ACTION_WORDS.tooFast, "Wait a minute, then press Show another again."],
                  [NEXT_ACTION_WORDS.anotherFailed, "The card you have still works. Press Show another again in a minute."],
                  [NEXT_ACTION_WORDS.cardChanged, "Vizzy wrote a new card, for example in another tab. Refresh Home to see it."],
                ]}
              />
            </>
          ) : null}

          <H2 id="sidebar">What the sidebar shows</H2>
          <P>
            When you tell Vizzy about your business on the welcome, the sidebar starts with the sections that fit it. Home,
            Review, {ideaWords ? "Ideas" : "Launches"}, Brand and Settings always show. The rest wait under{" "}
            <strong>{COMING_UP_WORDS.title}</strong>, each with a line on when it comes in.
          </P>
          <P>
            <strong>{COMING_UP_WORDS.openEarly}</strong> shows one now, and it stays. A section also shows by itself once it has
            something of yours in it, or once you open its page another way, and nothing that shows is ever hidden again. ⌘K
            (Ctrl K on Windows) finds every section, shown or not.
          </P>
          <P>
            If you skip the welcome, or answer only in Settings, you see every section as before. Changing an answer later only
            ever adds sections.
          </P>
        </>
      ) : null}

      <H2 id="ready">1. Get ready</H2>
      <P>About 30 minutes plus DNS time, once per brand. Do this before anything goes out.</P>
      <UL>
        <li>
          <Open href="/help/email-sending#domain">Verify your sending domain</Open>
        </li>
        <li>
          <Open href="/help/email-sending#sender">Add your sender details</Open>: From address, privacy policy link and postal
          address
        </li>
        <li>
          <Open href="/help/your-brand#logo">Add your logo</Open> and{" "}
          <Open href="/help/your-brand#voice">set your brand voice</Open>
        </li>
        <li>
          <Open href="/help/email-style">Style your emails</Open>
        </li>
      </UL>

      <H2 id="launch">{ideaWords ? "2. Idea" : "2. Launch"}</H2>
      <P>{ideaWords ? "Test an idea with a waitlist before you build it." : "Start a waitlist for what you're building."}</P>
      <UL>
        <li>
          <Open href="/help/launch-and-waitlist#create">{ideaWords ? "Create an idea" : "Create a launch"}</Open>
        </li>
        {ideaStart ? (
          <li>
            <Open href="/help/make-a-page#publish">Publish your page</Open>, if you wrote one here
          </li>
        ) : null}
        <li>
          <Open href="/help/launch-and-waitlist#welcome">Turn on the welcome email</Open>
        </li>
        <li>
          <Open href="/help/launch-and-waitlist#share">Share your waitlist page</Open>
        </li>
      </UL>

      <H2 id="grow">3. Grow audience</H2>
      <P>Write content that brings people to your waitlist.</P>
      <UL>
        <li>
          <Open href="/help/programmes-and-knowledge#start">Start a content programme</Open> and{" "}
          <Open href="/help/programmes-and-knowledge#knowledge">add your website to its knowledge</Open>
        </li>
        <li>
          <Open href="/help/brand-map">Save your brand map</Open>, if you&apos;ll write blog articles
        </li>
        <li>
          <Open href="/help/connected-accounts#social">Connect LinkedIn or X</Open>, then{" "}
          <Open href="/help/write-and-schedule#schedule">schedule your first post</Open>
        </li>
        <li>
          <Open href="/help/write-and-schedule#newsletter">Send a newsletter to your waitlist</Open>
        </li>
      </UL>

      <H2 id="product">4. Launch product</H2>
      <P>Connect your app so YouGrow knows what each person does in it. Part of this is for your developer.</P>
      {ideaOffer ? (
        <P>
          Run a shop or a service? Once you&apos;ve said so on the welcome or on your{" "}
          <Open href="/help/launch-and-waitlist#what-it-is">{ideaWords ? "idea" : "launch"}</Open>, Home leaves this stage and the next one
          out. Connect something, and they come back.
        </P>
      ) : null}
      <UL>
        <li>
          <Open href="/help/connect-your-product#sandbox">Try a sandbox</Open> to see the whole flow first (optional)
        </li>
        <li>
          <Open href="/help/connect-your-product#connect">Connect your product</Open> and{" "}
          <Open href="/help/connect-your-product#learn">learn it from your repo</Open>
        </li>
        <li>
          <Open href="/help/connect-your-product#developer">Hand the rest to your developer</Open>, and wait for your first
          sign-up
        </li>
        <li>
          <Open href="/help/invite-your-waitlist">Invite your waitlist</Open>
        </li>
      </UL>

      <H2 id="retain">5. Onboard &amp; retain</H2>
      <P>Email each person about what they have and haven&apos;t done yet.</P>
      <UL>
        <li>
          <Open href="/help/onboarding-journeys#build">Build an onboarding journey</Open>
        </li>
        <li>
          <Open href="/help/onboarding-journeys#test">Test it on real people</Open>
        </li>
        <li>
          <Open href="/help/onboarding-journeys#live">Switch it to live</Open>
        </li>
      </UL>

      <H2 id="order">Where the order matters</H2>
      <Warning>
        <strong>Domain first.</strong> Until it&apos;s verified, your emails come from a shared default address and no journey
        can go live.
      </Warning>
      <Warning>
        <strong>Welcome email before you share your page.</strong> Then everyone gets it from the start. Publish it later and
        YouGrow asks whether the people already on the list should get it too.
      </Warning>
      <Warning>
        <strong>Journey before sign-ups flow.</strong> A journey only takes people who signed up in the last 3 days, unless you
        widen that in its Settings.
      </Warning>
      <Warning>
        <strong>Accounts before posts.</strong> YouGrow won&apos;t schedule a LinkedIn or X post until its account is connected.
      </Warning>

      {phoneLayout ? (
        <>
          <H2 id="phone">On your phone</H2>
          <P>
            YouGrow works in your phone&apos;s browser, at the same address. The page takes the whole screen. The button with
            three lines at the top left is <strong>{PHONE_WORDS.menu}</strong>: your sections, your brands, search, the theme
            and your account. Pick a page and the menu closes by itself.
          </P>
          <P>
            The star at the top right is <strong>{PHONE_WORDS.vizzy}</strong>. Vizzy opens over the page, and closing it takes
            you back to where you were, with your conversation and anything you hadn&apos;t sent yet kept. Home has no star,
            as Vizzy is on the page there. The book beside it is <strong>How to</strong>. A wide table scrolls sideways in
            its own box. Long jobs, such as arranging a page on the canvas, are easier on a bigger screen.
          </P>
        </>
      ) : null}

      <H2 id="help">Getting help</H2>
      <H3>Ask Vizzy</H3>
      <P>
        Vizzy is the assistant inside YouGrow. Ask it &quot;What should I set up first?&quot; and it reads where you are. It
        drafts things for you, and nothing goes live until you publish it.
      </P>
      {vizzySizes ? (
        <P>
          Press <strong>Ask Vizzy</strong> (⌘J) to open Vizzy beside any page. Need more room? Drag the panel&apos;s left edge
          to make it wider, or press <strong>{VP.split}</strong> in its header to give the page and Vizzy half each. In split
          screen, <strong>{VP.full}</strong> gives Vizzy all the space beside the sidebar, and <strong>{VP.exitFull}</strong>{" "}
          brings the page back, with anything you typed still there. From the keyboard, Tab to the edge: the arrow keys change its width and Enter
          switches split screen. This browser remembers your width and split screen for next time.
        </P>
      ) : null}
      <H3>Something not working?</H3>
      <P>
        Start with <Open href="/help/troubleshooting">Why isn&apos;t this working?</Open>
      </P>
      <H3>For developers</H3>
      <P>
        Connecting your app is in the <Open href="/developers">developer docs</Open>. They also work as instructions for a
        coding agent.
      </P>

      <NextPage slug="" ideaWords={ideaWords} />
    </article>
  );
}
