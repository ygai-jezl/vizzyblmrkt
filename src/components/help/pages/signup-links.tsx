import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { isIdeaStartEnabled } from "@/lib/auth/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { SIGNUP_LINK_DEFAULTS, SIGNUP_LINK_LIMITS } from "@/lib/signupLinks/types";
import { SIGNUP_LINKS_ERRORS, SIGNUP_LINKS_WORDS as W, START_WORDS } from "@/lib/signupLinks/words";

const TAB = "/admin/account/signup-links";

/** A message that names a brand, with a made-up one, as the tab fills it. */
export const signupLinksExample = (message: string): string => message.replace("{name}", "Tidewell Bike Repairs");

/**
 * /help/signup-links: Settings › Sign-up links, for the people who run a copy of YouGrow (Work task 81,
 * SIGNUP_LINKS_ENABLED; the page is listed and served only while it is on, and the tab shows only to
 * the people LOOPS_OPERATOR_EMAILS names). What a founder sees is /help/start-your-brand. The words it
 * quotes are the tab's own (src/lib/signupLinks/words.ts).
 */
export default function SignupLinksHelp({ ideaStart = isIdeaStartEnabled() }: HelpBodyProps = {}) {
  return (
    <article>
      <H1>Sign-up links</H1>
      <Lead>
        For the people who run a copy of YouGrow. Make a link and send it to a founder, and they make a brand of their own on
        your copy. They never see your brand, and you can stop theirs.
      </Lead>
      <Meta items={["About 4 minutes", "The people who run this copy", "Each time you invite founders"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              Your address in this copy&apos;s operator setting, <code>LOOPS_OPERATOR_EMAILS</code>
            </li>
            <li>
              A few settings checked once, as the self-host guide in the source code says (<code>docs/self-host.md</code>, under
              &quot;Let founders in with a link&quot;)
            </li>
          </>
        }
        unlocks={
          <>
            <li>Founders with a brand of their own here, without you setting anything up for each</li>
            <li>A list of those brands, and a way to stop one and start it again</li>
          </>
        }
      />

      <H2 id="make">Make a link</H2>
      <Steps>
        <li>
          Open <Open href={TAB}>Settings › Sign-up links</Open> and press <strong>{W.newLink}</strong>.
        </li>
        <li>
          Give it a <strong>{W.name}</strong> that says who it is for, such as the event or the person. The list of brands says
          which link each one came with. Only the people who run this copy see it.
        </li>
        <li>
          Set its <strong>{W.places}</strong>, how many brands can be made with it: {SIGNUP_LINK_DEFAULTS.places} unless you
          change it, and up to {SIGNUP_LINK_LIMITS.places}. Then <strong>{W.days}</strong>: {SIGNUP_LINK_DEFAULTS.days}, up to{" "}
          {SIGNUP_LINK_LIMITS.days}.
        </li>
        <li>
          Press <strong>{W.make}</strong>.
        </li>
        <li>
          Press <strong>{W.copy}</strong> and send it yourself. YouGrow emails it to nobody.
        </li>
      </Steps>
      <UL>
        <li>
          Anyone who has the link can use a place until it ends, so send it to people, not to a public page. A few links with a
          few places each are easier to end than one with many.
        </li>
        <li>A place is used when a brand is made, not when the link is opened, and it doesn&apos;t come back if that brand is deleted.</li>
        <li>A link ends at the end of its last day, by UTC, or when you press <strong>{W.end}</strong>. Brands made with it stay.</li>
      </UL>

      <H2 id="founder">What a founder gets</H2>
      <P>
        <Open href="/help/start-your-brand">Start your brand</Open> is written for them: send it along if they get stuck.
      </P>
      <UL>
        <li>A brand on the Free plan, with them as its one admin. On a copy with plans off it has every feature.</li>
        {ideaStart ? (
          <li>
            Their first idea, with a page that waits for them to publish it, when they answer{" "}
            <strong>{START_WORDS.idea}</strong> as they name their brand. You don&apos;t see what they typed.
          </li>
        ) : null}
        <li>No way into any other brand here, and no Add Brand.</li>
        <li>
          Emails that say <strong>via</strong> and this copy&apos;s name after theirs, until they verify a domain of their own.
          They can do that only on a copy that sends with Mandrill. Answers to them come to your copy&apos;s address until they set a <strong>Reply-to address</strong>, and their forms
          and emails link your copy&apos;s privacy policy until they add their own. Settings › Sending takes the two together. An
          idea&apos;s own <strong>Settings</strong> tab takes a <strong>Reply-to</strong> without a policy.
        </li>
        <li>Newsletters only from a Mailchimp account of their own, never from yours.</li>
      </UL>
      <P>
        What they make with AI and the emails they send go on your copy&apos;s bill. Their plan&apos;s AI credits and emails a
        month are shown to them, but going over either stops nothing yet, so start with a few places. Somebody who has a brand
        here already can&apos;t use a link: the page tells them so, and no place is used.
      </P>

      <H2 id="brands">{W.brands}</H2>
      <P>
        The list shows each brand&apos;s name, the day it was made, when somebody last opened it and the name of its link, and
        nothing inside it. <strong>Last opened</strong> is kept once a day, and only on a copy with AI credits on. A brand
        nobody has opened for weeks is worth a message, and the link&apos;s name says who to.
      </P>

      <H2 id="stop">Stop a brand, and start it again</H2>
      <P>
        Press <strong>{W.stop}</strong> beside the brand, then <strong>{W.stop}</strong> again. Nobody can open it, its pages
        close and nothing is sent or posted for it. Its work is kept, and unsubscribe links in its old emails go on working. It
        can take a few minutes for a page or a job that was already open. It closes the brand, not the link: to keep somebody
        out, end the link too, or they can make a new brand with another account.
      </P>
      <P>
        <strong>{W.start}</strong> opens it. Its people sign in as before. What came due meanwhile is marked not sent, and its
        journeys come back paused, so they choose what still makes sense:{" "}
        <Open href="/help/troubleshooting#brand-started">My brand was started again</Open> goes through it with them.
      </P>
      <P>
        Deleting a brand has no button here. A founder who asks for that gets it from whoever runs the copy, a day after the
        brand was stopped: <code>docs/self-host.md</code> has the steps, under &quot;Stop or delete a brand&quot;.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>
          Open the link in a private window: it says <strong>You&apos;re invited to YouGrow</strong>. That uses no place.
        </li>
        <li>Once a founder has named their brand, the link shows one more place used and the brand is on the list.</li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [signupLinksExample(SIGNUP_LINKS_ERRORS.people_left), <>The brand is closed already. Press <strong>{W.tryAgain}</strong> to sign out the people who are left. Gone from the page since? Press <strong>{W.start}</strong>, then <strong>{W.stop}</strong>.</>],
          [signupLinksExample(SIGNUP_LINKS_ERRORS.people_unsure), <>Press <strong>{W.tryAgain}</strong>. It signs out whoever is left, or says nothing more when nobody is.</>],
          [signupLinksExample(SIGNUP_LINKS_ERRORS.pages_left), <>Press <strong>{W.tryAgain}</strong> to close them. YouGrow also closes them itself within a day.</>],
          [signupLinksExample(SIGNUP_LINKS_ERRORS.pages_not_back), "Nothing to do. Its people can work meanwhile, and the pages come back on their own."],
          [signupLinksExample(SIGNUP_LINKS_ERRORS.not_started), <>What came due while it was stopped couldn&apos;t all be held back, so it stays closed rather than send something late. <strong>{W.tryAgain}</strong>, where it shows too, only finishes the Stop.</>],
          [SIGNUP_LINKS_ERRORS.main_brand_unknown, <>Put it in your settings file and roll out. <code>docs/self-host.md</code> says how to find the id, under &quot;Stop or delete a brand&quot;.</>],
          [SIGNUP_LINKS_ERRORS.deleting, "Somebody began to delete it from a terminal, and there is no way back from that."],
          [SIGNUP_LINKS_ERRORS.not_found, "Somebody else who runs this copy changed it meanwhile."],
          [SIGNUP_LINKS_ERRORS.no_answer, "The answer was lost on the way back. Look for what you changed on the list: if it isn't there, try again."],
          ["This brand couldn't be read just now.", "Its record didn't answer. Reload the page in a minute."],
          [W.everything, "Turn plans on if founders should have Free's features and limits. Brands made with a link before that are on Free from then on too, and keep everything they made."],
        ]}
      />

      <NextPage slug="signup-links" />
    </article>
  );
}
