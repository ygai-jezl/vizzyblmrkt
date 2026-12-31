import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { accessDeniedMessage } from "@/lib/auth/accessDenied";
import { isIdeaStartEnabled } from "@/lib/auth/flags";
import { AUTH_LABELS, AUTH_MESSAGES, PASSWORD_MIN_LENGTH } from "@/lib/auth/messages";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isIdeaOfferEnabled, isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { OFFER_LINES } from "@/lib/ideas/offerWords";
import { ideaWord } from "@/lib/nav/terms";
import { isPlansUiEnabled } from "@/lib/plans/flags";
import { MAKING_MAX } from "@/lib/signupLinks/types";
import { START_WORDS } from "@/lib/signupLinks/words";
import { SITE_PAGE_WORDS } from "@/lib/sites/words";

/**
 * /help/start-your-brand: for somebody who was sent a sign-up link (Work task 81, SIGNUP_LINKS_ENABLED;
 * the page is listed and served only while it is on). They read it before they have an account, so it
 * takes nothing for granted. The buttons and messages it names are the screens' own words
 * (src/lib/signupLinks/words.ts, src/lib/auth/messages.ts). With IDEA_START_ENABLED (`ideaStart`), Name
 * your brand asks what they are making too, and #idea says what becomes of the answer. With IDEA_OFFER_ENABLED
 * (`ideaOffer`, Work task 87) it says the sentence is kept on the idea too.
 */
export default function StartYourBrandHelp({ ideaStart = isIdeaStartEnabled(), ideaWords = isIdeaWordsEnabled(), ideaOffer = isIdeaOfferEnabled() }: HelpBodyProps = {}) {
  const w = ideaWord(ideaWords);
  return (
    <article>
      <H1>Start your brand</H1>
      <Lead>
        Somebody sent you a sign-up link. With it you make an account, name your brand, and start testing your idea on their
        YouGrow. Your brand is your own: you never see theirs.
      </Lead>
      <Meta items={["About 3 minutes", "Anyone with a sign-up link", "Once"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>The link you were sent</li>
            <li>A Google account, or an email address whose inbox you can open</li>
            <li>A name for your brand. A website can wait</li>
            {ideaStart ? <li>What you are making, in one sentence, if you know it already</li> : null}
          </>
        }
        unlocks={
          <>
            <li>A brand of your own, with you as its admin</li>
            <li>Home, which shows your next step each time you come back</li>
            {ideaStart ? <li>A page for your idea that says what you are making, ready to check and publish</li> : null}
          </>
        }
      />

      <H2 id="account">Make your account</H2>
      <Steps>
        <li>
          Open the link. The page says <strong>{START_WORDS.title}</strong>.
        </li>
        <li>
          Press <strong>{AUTH_LABELS.google}</strong>. Or, where the page asks for one, type your email address and a password
          of at least {PASSWORD_MIN_LENGTH} characters, and press <strong>{AUTH_LABELS.createAccount}</strong>.
        </li>
        <li>
          With a password, we email you a 6-digit code. Type it within 10 minutes and press{" "}
          <strong>{AUTH_LABELS.confirmEmail}</strong>. With Google there is no code.
        </li>
      </Steps>
      <P>
        Opened the link inside another app, such as LinkedIn or Instagram? Google may not let you sign in there. Open it in
        your browser instead.
      </P>

      <H2 id="name">Name your brand</H2>
      <Steps>
        <li>
          Type your <strong>{START_WORDS.brandName}</strong>, as your customers know it or will. To change it later, ask
          whoever runs your YouGrow.
        </li>
        {ideaStart ? (
          <li>
            Under <strong>{START_WORDS.idea}</strong>, say it in one sentence of up to {MAKING_MAX} characters. It becomes{" "}
            <Open href="/help/start-your-brand#idea">your first idea</Open>. Not sure yet? Leave it empty.
          </li>
        ) : null}
        <li>
          Have a website of your own? Type it under <strong>{START_WORDS.website}</strong>. None yet, or only a page on a site
          such as Instagram or Etsy? Leave it empty, and add one later as the <strong>Primary domain</strong> on{" "}
          <Open href="/admin/account">Settings › Sending</Open>.
        </li>
        <li>
          Look at <strong>{START_WORDS.region}</strong>. YouGrow picks it from your time zone. Change it now if your data has
          to live somewhere else, because you can&apos;t later. Some copies of YouGrow have only one.
        </li>
        <li>
          Press <strong>{START_WORDS.make}</strong>. You land in your brand.
        </li>
      </Steps>
      <P>
        Stopped half way? Open the link again and sign in as you did before: you come back to{" "}
        <strong>{START_WORDS.nameTitle}</strong>. The <Open href="/login">sign-in page</Open> takes you back there too, but only
        in the browser you first opened the link in.
      </P>

      {ideaStart ? (
        <>
          <H2 id="idea">Your first idea</H2>
          <P>
            If you said what you are making, your brand starts with its first idea: a page people can join from. It has your
            brand&apos;s name at the top and your sentence under it, both as you typed them. Nothing on it was written by AI, and
            it used none of your plan&apos;s AI credits.
          </P>
          <P>
            The page is a draft until you publish it. Before that its address shows a plain sign-up page with your brand&apos;s
            name, and nobody else sees your sentence.
          </P>
          {ideaOffer ? (
            <P>
              Your sentence is also kept as <strong>{OFFER_LINES.what}</strong> on the {w.own} Overview. Add who it&apos;s for and the
              price there, and what YouGrow writes for you fits it better:{" "}
              <Open href="/help/launch-and-waitlist#what-it-is">Say what it is</Open> shows how.
            </P>
          ) : null}
          <Steps>
            <li>
              Open <Open href="/admin/launches">{w.Many}</Open> in the sidebar, then the {w.one} with your brand&apos;s name. Its
              page is on the <strong>Page &amp; widget</strong> tab.
            </li>
            <li>
              Press <strong>{SITE_PAGE_WORDS.edit}</strong> and check the words. You can change any of them, and add to the page.{" "}
              <Open href="/help/make-a-page">Make a page for your {w.one}</Open> shows how.
            </li>
            <li>
              Press <strong>{SITE_PAGE_WORDS.publish}</strong>, then share its address.
            </li>
          </Steps>
          <P>
            Don&apos;t see it yet? Your brand is made first, whatever happens to the page. Open Home, and YouGrow finishes it with
            the sentence you typed. Left the question empty? Open {w.Many} and press <strong>New {w.one}</strong> whenever you are
            ready.
          </P>
        </>
      ) : null}

      <H2 id="link">What the link does</H2>
      <UL>
        <li>Opening it uses nothing. One of its places is used when your brand is made.</li>
        <li>
          Anyone who has the link can use a place, so don&apos;t post it anywhere. Somebody else would like one? Ask the person
          who sent you yours.
        </li>
        <li>It ends on a day, or when its places are used. Your brand stays, and you sign in from then on without the link.</li>
        <li>One account makes one brand. If you need another, ask whoever runs your YouGrow.</li>
      </UL>

      <H2 id="emails">Your emails, until your domain is verified</H2>
      <P>
        At first your brand&apos;s emails go from this YouGrow&apos;s own address. So nobody wonders who wrote to them, the name in
        their inbox is yours and then its own, such as <strong>Tidewell Bike Repairs via YouGrow</strong>. Once you have{" "}
        <Open href="/help/email-sending#domain">verified your sending domain</Open> and picked an address on it, they come from
        that address and your name stands alone. Not every YouGrow can verify a domain. If yours says that it needs an email
        provider, ask whoever runs it.
      </P>
      <P>
        Until then, answers to your emails go to this YouGrow&apos;s address, not to you, and the privacy policy your forms and
        emails link to is this YouGrow&apos;s, if it has one. Add a <strong>Reply-to address</strong> and your own{" "}
        <strong>Privacy Policy URL</strong> on <Open href="/admin/account">Settings › Sending</Open> to change both. No privacy
        policy yet? That page can&apos;t save without one, but each idea takes a <strong>Reply-to</strong> of its own: open the
        idea, then its <strong>Settings</strong> tab, and look under <strong>Communication</strong>.
      </P>

      <H2 id="who-sees">Who sees your brand</H2>
      <P>
        Only you can open it. The people who run this YouGrow have a list of the brands made with a link: it shows your
        brand&apos;s name, the link you used, the day you made it and when it was last opened, and nothing inside it. They can
        stop your brand. Then nobody can open it and nothing is sent, but your work is kept, and they can start it again.
      </P>

      <H2 id="next">What to do next</H2>
      <P>
        Follow the steps on Home. <Open href="/help">Get set up</Open> goes through them in order and says what each one is for.
        {isPlansUiEnabled() ? (
          <>
            {" "}
            Your brand starts on the Free plan, and <Open href="/help/plan-and-usage">Plan and usage</Open> says what that
            includes.
          </>
        ) : null}
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>Your brand&apos;s name is at the top of the sidebar.</li>
        {ideaStart ? <li>If you said what you are making, {w.Many} lists it under your brand&apos;s name.</li> : null}
        <li>Sign out and in again: you come straight back to it.</li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [START_WORDS.closedTitle, <>It has ended, or somebody used its last place. Ask the person who sent it for a new one. Made your brand already? Press <strong>{START_WORDS.haveBrand}</strong> and sign in.</>],
          [START_WORDS.closedSince, "You made an account and came back after the link closed. Open the new link and sign in with the same account to go on."],
          [START_WORDS.hereTitle, "The account you are signed in with has a brand on this YouGrow: the one you made with your link, or another. Press the button to go to it."],
          [START_WORDS.refused, "This YouGrow knows that account already, and it can't start a brand. Use another one, or ask the person who sent your link."],
          [accessDeniedMessage("links"), "You signed in where your link isn't known, and you haven't made your brand yet. Open the link in that browser."],
          [AUTH_MESSAGES.popupBlocked, "Allow pop-ups for the page. Inside another app there may be no such setting: open the link in your browser instead."],
          [AUTH_MESSAGES.emailInUse, <>You began before. Press <strong>{AUTH_LABELS.signIn}</strong> and use the same password: you get a new code if your address still needs one. Began with Google? Press <strong>{AUTH_LABELS.google}</strong>.</>],
          [AUTH_MESSAGES.codeHelpOpen, <>Look in your spam folder, then press <strong>{AUTH_LABELS.resendCode}</strong>. Typed the wrong address? Press <strong>{AUTH_LABELS.startAgain}</strong>.</>],
          [START_WORDS.websiteWrong, "Type the address on its own, such as example.com. You can add it later too."],
          [START_WORDS.websiteShared, "YouGrow takes the whole site you type for yours: its icon, its words and its colours. So it has to be one of your own."],
          [START_WORDS.otherNow, <>Somebody signed in as another account in this browser while the page was open. The line under the button says which. To use the one you had, press <strong>{START_WORDS.otherAccount}</strong>. One account makes one brand, so for an account that has a brand nothing is made.</>],
          [START_WORDS.signedOut, "You signed out in another tab. Nothing was made and no place was used: sign in and name your brand again."],
          [START_WORDS.linkUnreadable, "Nothing is wrong with your link. Wait a minute, then try again."],
          [START_WORDS.notMade, "Nothing was made and no place was used. Wait a minute, then press the button again."],
          [START_WORDS.tooSlow, "Wait a minute, then press the button again. That never makes a second brand or uses a second place."],
          [AUTH_MESSAGES.signInAgainTitle, "This can show the first time you use an address, to keep somebody else from taking it. You have lost nothing: sign in again, or make your account again if you used a password."],
        ]}
      />

      <NextPage slug="start-your-brand" />
    </article>
  );
}
