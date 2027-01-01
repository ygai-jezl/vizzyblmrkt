import { C, H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { Messages, NextPage, Open, Steps } from "@/components/help/blocks";
import { isSiteSignupsEnabled } from "@/lib/waitlist/siteFlags";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { ideaWord } from "@/lib/nav/terms";
import { chatDaysWords, vizzyChatExpiryDays } from "@/lib/agents/flags";
import { CHAT_ENDED_MESSAGE } from "@/lib/agents/chatExpiry";
import { isConsentCheckEnabled, isConsentRecordEnabled } from "@/lib/consent/flags";
import { WHY_SENTENCE } from "@/lib/consent/words";
import { isOneNewsletterEnabled } from "@/lib/newsletter/flags";
import { SETTINGS_WORDS } from "@/lib/newsletter/words";
import { broadcastErrorText } from "@/lib/email/broadcastErrors";
import { AUTH_MESSAGES } from "@/lib/auth/messages";
import { STOPPED_AS_IT_WENT, STOPPED_WHEN_DUE } from "@/lib/brands/notSent";
import { postFailureText } from "@/lib/distribute/uiModel";

/**
 * With ideas in the words (`ideaWords`, isIdeaWordsEnabled()) a launch is called an idea. With chat
 * expiry on (`vizzyChatDays`, VIZZY_CHAT_EXPIRY_ENABLED: the drawer passes the server's) it says
 * what Ask Vizzy answers in a chat that has been deleted. With every send asking the consent record
 * (`consentCheck` and `consentRecord`, CONSENT_CHECK_ENABLED, F2) it says why someone wasn't emailed.
 */
export default function TroubleshootingHelp({
  ideaWords = isIdeaWordsEnabled(),
  vizzyChatDays = vizzyChatExpiryDays(),
  consentRecord = isConsentRecordEnabled(),
  consentCheck = isConsentCheckEnabled(),
}: HelpBodyProps = {}) {
  const w = ideaWord(ideaWords);
  const live = consentRecord && consentCheck;
  return (
    <article>
      <H1>Why isn&apos;t this working?</H1>
      <Lead>Find what you&apos;re seeing. Each one says why it happens and how to fix it.</Lead>

      <H2 id="brand-stopped">Signing in says my brand is stopped</H2>
      <P>
        Whoever runs your YouGrow stopped it. Nobody can open the brand, its pages are closed and nothing goes out for it, but
        nothing is deleted. Ask them to start it again, then sign in as you always do.
      </P>
      <P>
        If it is a brand you had switched to, you are still signed in, and the button takes you to your own. What you typed in
        the stopped brand after it closed wasn&apos;t saved, in it or in yours.
      </P>
      <Messages
        rows={[
          [AUTH_MESSAGES.brandStopped, "Your sign-in works: it's the brand that is closed. Press Sign out to sign in with another account, or the button that names your own brand."],
          [AUTH_MESSAGES.brandGone, "The brand you had switched to was deleted by whoever runs your YouGrow. Your own brand is untouched."],
          [AUTH_MESSAGES.brandUnreadable, "YouGrow couldn't tell whether your brand is open, so it let nobody in. Wait a minute, then sign in again."],
        ]}
      />

      <H2 id="brand-started">My brand was started again, and some things didn&apos;t go out</H2>
      <P>
        Nothing goes out late. What came due while the brand was stopped is marked not sent, so you choose what still makes
        sense. Anything due later goes at its time.
      </P>
      <P>
        If your app is connected, start with it. What it sent while the brand was stopped was refused, but for people who said no
        to email. Events from then aren&apos;t kept, so your app&apos;s numbers for those days stay too low.
      </P>
      <Steps>
        <li>
          Wait a minute, then have your app send every user&apos;s current state again. Without it, people who were active look
          quiet, and a journey for quiet people emails them.
        </li>
        <li>Turn your journeys on again.</li>
        <li>
          Have your app send everyone once more. A journey for new users then takes in whoever signed up meanwhile, unless it is
          longer ago than <strong>Ignore events older than (hours)</strong> or <strong>Stop after (days)</strong> in the
          journey&apos;s settings.
        </li>
      </Steps>
      <P>
        A journey that starts from something else, such as somebody opting in, doesn&apos;t take in the people who did that while
        the brand was stopped.
      </P>
      <P>Then go through the rest:</P>
      <UL>
        <li>
          <strong>Journeys</strong> come back paused, with everyone&apos;s place kept. Turn each one on again in{" "}
          <Open href="/admin/lifecycle">Journeys</Open>, or on {w.a}&apos;s journey page for its welcome emails. Whoever has
          waited too long by then leaves instead of getting a late email: over 90 days for welcome emails, or past{" "}
          <strong>Stop after (days)</strong> in the settings of the others.
        </li>
        <li>
          <strong>Posts</strong> show as failed on the Calendar tab and in <Open href="/admin/approvals">Review</Open>. Press{" "}
          <strong>Reschedule</strong> on the ones you still want.
        </li>
        <li>
          <strong>Newsletters and emails</strong> show as failed. Send or schedule them again.
        </li>
        <li>
          <strong>Invites</strong>: start a new wave. It can pick the people who missed theirs.
        </li>
        <li>
          <strong>Investor updates</strong>: open the update. It says how many people haven&apos;t had it, and{" "}
          <strong>Finish sending</strong> sends it to them.
        </li>
        <li>
          <strong>Offboarding emails</strong> that were due can&apos;t be sent again. Write to those people yourself. Nor can a
          comment that was waiting for a post to do well, once the post&apos;s three days are over.
        </li>
      </UL>
      <Messages
        rows={[
          [postFailureText(STOPPED_WHEN_DUE), "It never went out, so rescheduling it can't post it twice."],
          [postFailureText(STOPPED_AS_IT_WENT), "Look for it on the account. If it's there, leave it as it is."],
          [broadcastErrorText(STOPPED_WHEN_DUE), "Nobody got it. Check it still reads right, then send it."],
          [broadcastErrorText(STOPPED_AS_IT_WENT), "Press Send again. If Mailchimp has sent it already, YouGrow only marks it sent."],
        ]}
      />

      <H2 id="default-address">My emails come from an address that isn&apos;t mine</H2>
      <P>
        Your sending domain isn&apos;t verified yet, or your From address isn&apos;t on it. Until then, emails go out from a
        shared default address. <Open href="/help/email-sending">Set up email sending</Open>.
      </P>

      <H2 id="welcome-everyone">My welcome email went to everyone on my waitlist</H2>
      <P>
        When you first publish {w.a}&apos;s welcome email with people already on the list, YouGrow asks whether they should
        get it too. <strong>Send to them too</strong> sends it to everyone already verified, and it can&apos;t be called back.
        Choose <strong>Only people who join from now</strong> to leave them out.{" "}
        <Open href="/help/launch-and-waitlist#welcome">Turn on the welcome email</Open>.
      </P>

      <H2 id="brand-map">Blog articles ignore my brand map</H2>
      <P>
        Your brand map isn&apos;t saved. Until it is, articles are written without it. Press <strong>Save brand map</strong> in{" "}
        <Open href="/admin/brand-kit/map">Brand › Brand map</Open>. Articles already written stay as they are.
      </P>

      <H2 id="post-failed">My post failed</H2>
      <P>
        The post on your programme&apos;s <strong>Calendar</strong> tab says why. Usually the account was disconnected
        before it was due, or its connection expired: <Open href="/admin/approvals">Review</Open> shows &quot;Connect LinkedIn
        to publish this post&quot; or the same for X. Ask an admin to connect it in{" "}
        <Open href="/admin/account/connections">Settings › Connections</Open>, then press <strong>Reschedule</strong>. If
        Settings › Connections says &quot;This connection needs reconnecting.&quot;, an admin presses <strong>Reconnect</strong>{" "}
        next to it before you reschedule. If it says LinkedIn or X may have posted it, check there first so it doesn&apos;t go
        out twice.
      </P>

      <H2 id="newsletter-not-sent">My weekly newsletter didn&apos;t send</H2>
      <P>
        Nobody on that {w.one} has reached the weekly newsletter step of its welcome journey yet, so there was nobody to send it
        to. YouGrow says so when you press Send or Schedule.{" "}
        <Open href="/help/write-and-schedule#newsletter">Send the weekly newsletter</Open>.
      </P>

      {isOneNewsletterEnabled() ? (
        <>
          <H2 id="your-newsletter-not-sent">My newsletter&apos;s issue didn&apos;t send</H2>
          <P>
            This week shows why. Most often no sign-up lists are ticked in the newsletter&apos;s Settings, or nobody on the ticked
            lists has reached their {w.one}&apos;s weekly newsletter step yet. Tick lists under{" "}
            <strong>{SETTINGS_WORDS.whoTitle}</strong>, then send again.{" "}
            <Open href="/help/write-and-schedule#this-week">Send this week&apos;s issue</Open>.
          </P>
          <Messages
            rows={[
              [broadcastErrorText("newsletter_no_lists"), `Tick lists under ${SETTINGS_WORDS.whoTitle} in the newsletter's Settings and press ${SETTINGS_WORDS.save}.`],
              [broadcastErrorText("newsletter_nobody"), "Tick another list, or send once people reach the weekly newsletter step."],
              [broadcastErrorText("newsletter_audience:unreadable"), "Send again in a few minutes. Nothing went out."],
            ]}
          />
        </>
      ) : null}

      {isSiteSignupsEnabled() ? (
        <>
          <H2 id="site-no-confirmation">My site&apos;s sign-ups get no confirmation email</H2>
          <P>
            Look at what the call answered. <C>recently_sent</C>: a confirmation went to that address in the last day.{" "}
            <C>blocked</C>: email to it bounced or was reported as spam, so it&apos;s never emailed. <C>removed</C>:
            someone took them off the {w.one}. A 503 means the email couldn&apos;t go: check{" "}
            <Open href="/help/email-sending">Email sending</Open>, then call again.{" "}
            <Open href="/help/newsletter-from-your-site#call">Send each sign-up from your server</Open>.
          </P>

          <H2 id="site-no-welcome">People who confirmed didn&apos;t get the welcome email</H2>
          <P>
            Publish the {w.own} journey: its <strong>Emails</strong> tab should show <strong>Welcome &amp; nurture</strong>{" "}
            as Live. Journey emails also need your privacy policy link in{" "}
            <Open href="/help/email-sending">Email sending</Open>. People who confirmed before you published join when you
            first publish.
          </P>
        </>
      ) : null}

      <H2 id="sandbox">My sandbox doesn&apos;t count as my product</H2>
      <P>
        That&apos;s on purpose: a sandbox is only for trying things. Home leaves &quot;Connect your product&quot; unticked, and
        invites can&apos;t go to it. <Open href="/help/connect-your-product#connect">Connect your real app</Open>.
      </P>

      <H2 id="no-steps">Learn from repo found no onboarding steps</H2>
      <P>
        It read a repository without your sign-up and setup flow. Run it again on the one that has it, or add the steps yourself
        on the product&apos;s <strong>Catalog</strong> tab. <Open href="/help/connect-your-product#learn">Learn from repo</Open>.
      </P>

      <H2 id="lost-secret">I lost my product&apos;s secret</H2>
      <P>
        It&apos;s shown only once. Press <strong>Rotate secret</strong> on the product&apos;s <strong>Settings</strong> tab in{" "}
        <Open href="/admin/products">Products</Open>. The old one keeps working for 24 hours, while your developer swaps it.
      </P>

      <H2 id="no-users">No users arrive from my app</H2>
      <P>
        Open the product&apos;s <strong>Events</strong> tab. Empty means your developer hasn&apos;t sent anything yet. Anything
        refused is under <strong>Recent rejections</strong>, with the reason. Each user must be sent before their events:{" "}
        <Open href="/developers/users">sending users</Open>.
      </P>

      <H2 id="invites-locked">I can&apos;t invite my waitlist</H2>
      <P>The locked button says why:</P>
      <UL>
        <li>
          &quot;Connect your product first.&quot; Connect your real app. A sandbox doesn&apos;t count.
        </li>
        <li>&quot;Connect your production app&quot;. Invites go to production, not staging.</li>
        <li>
          &quot;Add your app&apos;s sign-up link in Products › Settings.&quot; Add it as <strong>Sign-up link</strong> on the
          product&apos;s <strong>Settings</strong> tab.
        </li>
        <li>&quot;Invite links aren&apos;t set up yet.&quot; Whoever runs your YouGrow needs to set them up.</li>
      </UL>
      <P>
        <Open href="/help/invite-your-waitlist">Invite your waitlist</Open>.
      </P>

      <H2 id="wont-publish">My journey won&apos;t publish</H2>
      <P>The list of things to fix, above the tabs, says why. The usual ones:</P>
      <UL>
        <li>
          &quot;An email shows the onboarding checklist or next step, but this product has no onboarding steps yet.&quot; Add
          steps with <Open href="/help/connect-your-product#learn">Learn from repo</Open>, then make a new journey from the
          template.
        </li>
        <li>&quot;Add at least one email.&quot; Add an email on the Canvas tab.</li>
        <li>
          &quot;Add at least one branch.&quot; or &quot;Connect every branch to a next step.&quot; Finish each split on the
          Canvas tab.
        </li>
      </UL>

      <H2 id="nobody-joins">Nobody joins my journey</H2>
      <UL>
        <li>
          <strong>Not published, or paused.</strong> Press <strong>Publish</strong>, or <strong>Resume</strong>. While a live
          journey is paused, its page says who can still join then. Whoever finishes the journey before it meanwhile, or does
          what starts it, isn&apos;t taken in later: add them under <strong>Enrol someone now</strong> on its{" "}
          <strong>People</strong> tab once it is on.
        </li>
        <li>
          <strong>Test mode.</strong> Only listed test users join. Add them on the <strong>Delivery</strong> tab, or switch to
          shadow or live.
        </li>
        <li>
          <strong>Signed up too long ago.</strong> It only takes people who signed up in the last 72 hours. Raise{" "}
          <strong>Ignore events older than (hours)</strong> on its <strong>Settings</strong> tab, up to 720, and{" "}
          <strong>Stop after (days)</strong> too if that is shorter. For people who have signed up already, publish that and
          press <strong>Pause</strong>: its page then says who can still join when you press <strong>Resume</strong>.
        </li>
        <li>
          <strong>Already been through it.</strong> Each person joins a sign-up journey once.
        </li>
        <li>
          <strong>No sign-up sent.</strong> If the product&apos;s <strong>Events</strong> tab doesn&apos;t show them, your app
          hasn&apos;t sent their sign-up.
        </li>
      </UL>
      <P>
        <Open href="/help/onboarding-journeys#test">Publish it in test mode</Open>.
      </P>

      <H2 id="only-welcome">Only the welcome email arrives</H2>
      <P>
        The other emails in the journey are marked <strong>Marketing</strong>, which goes only to people who said yes. The
        person&apos;s page says &quot;Service emails only&quot;. Getting started emails don&apos;t need a yes, but an older journey
        may still have them as marketing:
      </P>
      <Steps>
        <li>
          Open the journey in <Open href="/admin/lifecycle">Journeys</Open>, and go to its <strong>Content</strong> tab.
        </li>
        <li>
          Open each email that helps people get started, and set its <strong>Type</strong> to <strong>Service</strong>. Leave it on
          Marketing if the email sells or promotes.
        </li>
        <li>
          Press <strong>Save draft</strong>, then <strong>Publish</strong>. People who join from then on get them. People already in the
          journey stay on their version.
        </li>
      </Steps>
      <P>
        For emails that are marketing, ask your developer to send the consent people gave at sign-up:{" "}
        <Open href="/developers/users">sending users</Open>.
      </P>

      <H2 id="no-link">The buttons in my emails don&apos;t go anywhere</H2>
      <P>
        Your steps have no links, or the links aren&apos;t on your app&apos;s domain. Run{" "}
        <Open href="/help/connect-your-product#learn">Learn from repo</Open> again, fill in{" "}
        <strong>Your app&apos;s web address</strong> and tick the steps again. Or give each step a full link on the{" "}
        <strong>Catalog</strong> tab, with its domain in <strong>Allowed link domains</strong> on the <strong>Settings</strong>{" "}
        tab.
      </P>

      <H2 id="cant-go-live">I can&apos;t switch a journey to live</H2>
      <P>
        Live needs a From address on a verified sending domain, and marketing emails also need your postal address. Add both
        in <Open href="/admin/account">Settings › Sending</Open>. If the <strong>Delivery</strong> tab says this environment only
        allows test or shadow, whoever runs your YouGrow must raise it.
      </P>

      <H2 id="ai-line">An AI line didn&apos;t go out</H2>
      <P>
        Usually nobody approved it in time, so the email went out in its standard wording. Approve lines in{" "}
        <Open href="/admin/approvals">Review</Open> well before they&apos;re due. Ones too close to their send time can&apos;t
        be approved.
      </P>

      {vizzyChatDays ? (
        <>
          <H2 id="chat-ended">Ask Vizzy says the chat has ended</H2>
          <P>
            Each chat with Vizzy is deleted {chatDaysWords(vizzyChatDays)} after it starts. A page left open longer still
            holds that chat, so Ask Vizzy answers &quot;{CHAT_ENDED_MESSAGE}&quot; Reload the page, then ask again: your
            message goes to a new chat.
          </P>
        </>
      ) : null}

      {live ? (
        <>
          <H2 id="not-emailed">Someone didn&apos;t get an email</H2>
          <P>
            Every email asks the person&apos;s <Open href="/help/your-audience#consent">consent record</Open> before it goes, and one
            it stops is skipped with the reason. Open their page: <strong>Can email</strong>{" "}
            and the <strong>Consent</strong> card say where they stand.
          </P>
          <Messages
            rows={[
              [WHY_SENTENCE.never_agreed, `Nothing on their record lets this email go. They agree by joining ${w.a}, by confirming, or when an admin presses Record that they agreed.`],
              [WHY_SENTENCE.not_confirmed, "They joined but haven't pressed the link in their confirmation email yet."],
              [
                WHY_SENTENCE.unsubscribed,
                `They turn it back on by confirming ${w.a} again, which turns on only that one. An admin can record that they agreed only when they told you they want email again.`,
              ],
              [WHY_SENTENCE.withdrew, "Your team withdrew it. An admin can press Record that they agreed if they agree again."],
              [WHY_SENTENCE.topic_off, "They turned this kind of email off in one click. Other kinds still go."],
              [WHY_SENTENCE.product_says_no, "Your product says they haven't agreed, or they unsubscribed in it. It changes when your product sends their consent."],
              [WHY_SENTENCE.bounced, "The address doesn't work. Ask them for another one."],
              [WHY_SENTENCE.spam, "They reported you, so nothing more goes to them, ever."],
            ]}
          />
        </>
      ) : null}

      <NextPage slug="troubleshooting" />
    </article>
  );
}
