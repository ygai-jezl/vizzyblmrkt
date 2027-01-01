import { H1, H2, H3, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning } from "@/components/help/blocks";
import { isEditModeEmailsEnabled, isEditModeVizzyEnabled } from "@/lib/content/editor/flags";
import { isConsentCheckEnabled, isConsentRecordEnabled } from "@/lib/consent/flags";
import { WHY_SENTENCE } from "@/lib/consent/words";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isLinesTurnedDownOn, isWhatsNewBlockEnabled } from "@/lib/lifecycle/flags";
import { TURNED_DOWN_WORDS } from "@/lib/lifecycle/turnedDownWords";

/**
 * With every send asking the consent record (`consentCheck` and `consentRecord`, CONSENT_CHECK_ENABLED,
 * F2) it says which of a journey's emails need agreement on the record, and what a skip says. While
 * AI lines a team keeps turning down are counted (LIFECYCLE_PICKS_LEARNING_ENABLED, Work task 54,
 * `linesTurnedDown`), it says where an email's AI line is and that Review asks about one nobody uses.
 */
export default function OnboardingJourneysHelp({
  consentRecord = isConsentRecordEnabled(),
  consentCheck = isConsentCheckEnabled(),
  linesTurnedDown = isLinesTurnedDownOn(),
}: HelpBodyProps = {}) {
  const live = consentRecord && consentCheck;
  return (
    <article>
      <H1>Build an onboarding journey</H1>
      <Lead>Email each new user about what they have and haven&apos;t done yet. Test it on real people, then switch it to live.</Lead>
      <Meta items={["About 20 minutes, then a few days of testing", "Admins", "Once per product"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              <Open href="/help/connect-your-product">Your product connected</Open>, with onboarding steps in its catalog
            </li>
            <li>
              To go live: <Open href="/help/email-sending">email sending</Open> set up
            </li>
          </>
        }
        unlocks={
          <>
            <li>A welcome, reminders and tips for every new user</li>
            <li>Journeys that follow on from another, or start when someone goes quiet</li>
          </>
        }
      />

      <Warning>
        Publish it before your developer starts sending sign-ups. A journey only takes people who signed up in the last 72 hours.
        To reach further back, raise <strong>Ignore events older than (hours)</strong> on its <strong>Settings</strong> tab, up
        to 720, and <strong>Stop after (days)</strong> too if that is shorter. While a live journey is paused, its page says who
        can still join when you resume it.
      </Warning>

      <H2 id="build">Build it from the 7-day template</H2>
      <Steps>
        <li>
          Open <Open href="/admin/lifecycle">Journeys</Open> and press <strong>New journey</strong>. A product journey needs a
          connected product or a sandbox first.
        </li>
        <li>
          If it asks who enters it, choose <strong>Users of a connected product</strong>.
        </li>
        <li>
          Pick your <strong>Product</strong>. Keep <strong>Start from</strong> on{" "}
          <strong>7-day onboarding (splits on progress)</strong>.
        </li>
        <li>
          Press <strong>Create draft</strong>.
        </li>
      </Steps>
      <P>
        The template sends a welcome 15 minutes after sign-up. Then it emails the next business morning, and on about days 3, 5
        and 7. People who have finished onboarding get an education email. The rest get a reminder.
      </P>
      <P>
        These are all service emails, so they go to everyone who signs up, whether or not they agreed to marketing, until they
        unsubscribe. Keep them to help with your product. An email that sells or promotes is marketing: set its{" "}
        <strong>Type</strong> to <strong>Marketing</strong> on the <strong>Content</strong> tab, and it goes only to people with
        marketing consent.
      </P>
      <P>
        Change the words on the <strong>Content</strong> tab and the timing on the <strong>Canvas</strong> tab. Press{" "}
        <strong>Save draft</strong> as you go. <strong>Timeline preview</strong> shows when each email would arrive.
      </P>
      {isEditModeEmailsEnabled() ? (
        <P>
          To write an email the way it will look, press <strong>Edit mode</strong> above its <strong>Body</strong>. Add
          headings, bold, lists and links, and put in a token such as <code>{"{{user.first_name|there}}"}</code> from{" "}
          <strong>Merge values</strong> beside the text. Press <strong>Done</strong>, then <strong>Save draft</strong>. An email
          that has HTML Edit mode can&apos;t keep, such as an image or a table, opens as HTML with a note saying what it is.
        </P>
      ) : null}
      {isEditModeEmailsEnabled() && isEditModeVizzyEnabled() ? (
        <P>
          The <strong>Vizzy</strong> tab in Edit mode changes an email&apos;s text the same way as an article&apos;s: select words
          and ask, or ask with nothing selected for edits across the email. Vizzy keeps every merge value and{" "}
          <code>{"{{block}}"}</code> line as it is, and nothing is saved until you press <strong>Done</strong>, then{" "}
          <strong>Save draft</strong> (<Open href="/help/write-and-schedule#write">how Vizzy edits work</Open>).
        </P>
      ) : null}
      {linesTurnedDown ? (
        <P>
          An email can also carry one personal line that AI writes and an admin approves: set its <strong>AI line</strong> to{" "}
          <strong>Reviewed</strong>. If your team keeps swapping or skipping the lines of one email, Review lists it under{" "}
          <strong>{TURNED_DOWN_WORDS.section}</strong>, so you can turn it off (
          <Open href="/help/review-and-approvals#ai-lines">Approve AI lines</Open>).
        </P>
      ) : null}
      {isWhatsNewBlockEnabled() ? (
        <P>
          To tell people what changed in your product lately, put <code>{"{{block.whats_new}}"}</code> on a line of its own. It
          shows your product&apos;s newest What&apos;s new section approved in the last 14 days, the same for everyone. With none,
          it shows nothing and the email still goes, so keep the words around it true either way. Sections come from{" "}
          <Open href="/help/whats-new-from-pull-requests">What&apos;s new from pull requests</Open>.
        </P>
      ) : null}

      <H2 id="test">Publish it in test mode</H2>
      <P>A new journey starts in test mode: only the test users you list join, and they get real emails.</P>
      <Steps>
        <li>
          On the <strong>Delivery</strong> tab, under <strong>Test users</strong>, add your own user id or email address in your
          app, one per line. A sandbox&apos;s test users are already there.
        </li>
        <li>
          Press <strong>Save delivery settings</strong>.
        </li>
        <li>
          Press <strong>Publish</strong> and confirm. If it lists things to fix before publishing, fix those first.
        </li>
        <li>
          Sign up to your app as a test user. Or enter someone by hand with <strong>Enrol someone now</strong> on the{" "}
          <strong>People</strong> tab.
        </li>
      </Steps>
      <P>
        Then try <strong>Shadow</strong> on the <strong>Delivery</strong> tab. Everyone moves through the journey, but every
        email goes to your <strong>Shadow inbox</strong> instead, saying who it was for.
      </P>

      <H2 id="live">Switch it to live</H2>
      <P>Live sends real emails to everyone who signs up. First, check that:</P>
      <UL>
        <li>
          Your From address is on a verified sending domain, in <Open href="/admin/account">Settings › Sending</Open>.
        </li>
        <li>Your postal address is saved there too. Marketing emails are held without one.</li>
        <li>
          Your app sends consent with each sign-up, if any email in the journey is marked <strong>Marketing</strong>. Those go only to
          people with marketing consent. Getting started emails go without it.
        </li>
      </UL>
      <Steps>
        <li>
          On the <strong>Delivery</strong> tab, choose <strong>Live</strong>.
        </li>
        <li>
          Press <strong>Save delivery settings</strong>.
        </li>
      </Steps>
      <P>
        People already in the journey keep the mode they started in. Changed an email? Press <strong>Publish</strong> again.
        People already in it stay on their version.
      </P>

      <H2 id="more">Follow-on journeys and quiet users</H2>
      <P>
        These two start without a sign-up. If you can&apos;t see their options, whoever runs your YouGrow hasn&apos;t switched
        them on.
      </P>
      <H3>A journey that continues from another</H3>
      <Steps>
        <li>
          Press <strong>New journey</strong> and pick the first journey under <strong>Starts after another journey?</strong>
        </li>
        <li>
          Keep <strong>Follow-on sequence (4 emails, 3 days apart)</strong> and press <strong>Create draft</strong>.
        </li>
      </Steps>
      <P>
        People join when they reach the end of the first journey, and its waits count from then. Nobody finishes the first
        journey until it&apos;s live. Whoever finishes it while this one is paused isn&apos;t taken in later.
      </P>
      <H3>A journey for people who go quiet</H3>
      <P>Your catalog needs a date fact, such as when someone was last active. Your developer sends it.</P>
      <Steps>
        <li>
          On the journey&apos;s <strong>Settings</strong> tab, under <strong>Starts when</strong>, pick the date in{" "}
          <strong>Or when a date passes</strong>.
        </li>
        <li>
          Set <strong>Start when it was at least (days ago)</strong>. The default is 14.
        </li>
        <li>
          Leave <strong>Stop when the date moves on</strong> ticked, so people who come back get no more of it.
        </li>
      </Steps>
      <P>
        A daily check from 07:00 UTC lets people in. <strong>Check now</strong> on the <strong>People</strong> tab runs it at
        once. In a sandbox, try it with <strong>Went quiet 15 days ago</strong> on the <strong>Sandbox</strong> tab.
      </P>

      {live ? (
        <>
          <H2 id="consent">Consent before each email</H2>
          <P>
            Each email asks the person&apos;s <Open href="/help/your-audience#consent">consent record</Open> as well as your product:
          </P>
          <UL>
            <li>
              Marketing emails go when your product says they may, as before, unless the record stops them. What your product says
              is kept on the record. A marketing email the record stops is skipped and the journey goes on.
            </li>
            <li>
              Service emails (help with getting started) need no agreement. They stop only when the person unsubscribed from
              everything, marked an email as spam, their address bounced, turned this kind of email off, or your product says they
              unsubscribed in it.
            </li>
            <li>When your team withdraws someone&apos;s agreement, their marketing emails stop and their service emails keep going.</li>
            <li>
              Their own unsubscribe from everything stops both, and your product can&apos;t turn it back on: only they can, by
              confirming one of your waitlists or newsletters again.
            </li>
          </UL>
          <P>
            A skipped email shows on the person&apos;s page with why, such as &quot;{WHY_SENTENCE.withdrew}&quot; A journey the record
            stops for good ends with its reason, such as &quot;{WHY_SENTENCE.unsubscribed}&quot;
          </P>
        </>
      ) : null}

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>Under the journey&apos;s name, the badges say active and test, then live.</li>
        <li>
          The <strong>People</strong> tab lists everyone who has joined.
        </li>
        <li>
          On <Open href="/admin">Home</Open>, Onboard &amp; retain says &quot;In test mode&quot;, then &quot;Live&quot;.
        </li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [
            "An email shows the onboarding checklist or next step, but this product has no onboarding steps yet.",
            <>
              Add steps with <Open href="/help/connect-your-product#learn">Learn from repo</Open>, then make a new journey from
              the template.
            </>,
          ],
          [
            "Add at least one branch.",
            "The journey was made before your product had steps. Add them, then make a new journey from the template.",
          ],
          ["The journey must be published and active.", "Press Publish. If it's paused, press Resume."],
          [
            "In test mode only listed test users can be enrolled.",
            "Add them under Test users on the Delivery tab, or switch to shadow.",
          ],
          [
            "Live sending needs a From address on a verified sending domain.",
            <>
              Finish <Open href="/help/email-sending">email sending</Open>, then choose Live again.
            </>,
          ],
        ]}
      />

      <NextPage slug="onboarding-journeys" />
    </article>
  );
}
