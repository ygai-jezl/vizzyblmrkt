import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning } from "@/components/help/blocks";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { isConsentCheckEnabled, isConsentRecordEnabled, isConsentWordingEnabled } from "@/lib/consent/flags";
import { WORDING_WORDS } from "@/lib/consent/words";
import { DEFAULT_WORDING, WORDING_LABELS } from "@/lib/consent/wording";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isLinkTagsEnabled } from "@/lib/linkTags/flags";
import { LINK_TAGS_WORDS } from "@/lib/linkTags/words";
import { ideaWord } from "@/lib/nav/terms";

/**
 * With ideas in the words (`ideaWords`, isIdeaWordsEnabled()) a launch is called an idea. With
 * consent in one place on (`consentRecord`, CONSENT_RECORD_ENABLED) it says each unsubscribe is
 * kept as proof, and with every send asking the record (`consentCheck`, CONSENT_CHECK_ENABLED, F2)
 * what each email checks before it goes. With what people agree to on (`consentWording`,
 * CONSENT_WORDING_ENABLED, F3) it explains Settings › Sending › What people agree to. With link tags
 * (`linkTags`, LINK_TAGS_ENABLED) it says what a tag changes in an email.
 */
export default function EmailSendingHelp({
  ideaWords = isIdeaWordsEnabled(),
  consentRecord = isConsentRecordEnabled(),
  consentCheck = isConsentCheckEnabled(),
  consentWording = isConsentWordingEnabled(),
  linkTags = isLinkTagsEnabled(),
}: HelpBodyProps = {}) {
  const w = ideaWord(ideaWords);
  const live = consentRecord && consentCheck;
  return (
    <article>
      <H1>Set up email sending</H1>
      <Lead>Send every email from your own domain, with the footer details the law asks for.</Lead>
      <Meta items={["About 10 minutes, plus DNS time", "Admins", "Once per brand"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Your brand in YouGrow</li>
            <li>Access to your domain&apos;s DNS settings</li>
          </>
        }
        unlocks={
          <>
            <li>Sign-up, waitlist and invite emails from your own address</li>
            <li>Journeys that send to real people</li>
          </>
        }
      />

      <Warning>
        Do this first. Until a domain is verified, your emails go out from the platform&apos;s shared default address, and no
        journey can go live.
      </Warning>

      <H2 id="domain">Verify your sending domain</H2>
      <Steps>
        <li>
          Open <Open href="/admin/account">Settings › Sending</Open>.
        </li>
        <li>
          Under <strong>Your domains</strong>, type the domain you&apos;ll send from and press <strong>Add domain</strong>. A
          subdomain such as mail.yourbrand.com keeps email separate from your website.
        </li>
        <li>
          Copy each DNS record it shows into your DNS provider. Each one has a copy button. Add every record in the list,
          even if the domain already says Verified: it can say that before the last records are in.
        </li>
        <li>
          Press <strong>Verify</strong>. If a record isn&apos;t valid yet, DNS hasn&apos;t updated: wait a while and press it
          again.
        </li>
      </Steps>
      <P>
        Sometimes the list has one more record at the end, and the page says so. That&apos;s when the domain, or one above it,
        was already in use here: by another brand, by whoever runs your YouGrow, or by you, if you took it off and added it
        again. The record shows the domain is yours, so nobody else here can send as you. A domain that already says Verified
        isn&apos;t asked for it.
      </P>
      <P>
        A domain that says Verified doesn&apos;t change after one look that finds a record missing. The page says we
        couldn&apos;t confirm it, and we look again by ourselves a few minutes later. Only when the record is still
        missing does the domain go back to Pending.
      </P>

      <H2 id="sender">Add your sender details</H2>
      <P>
        These are under <strong>Default email sender</strong> on the same page. Every {w.one} and journey uses them unless you
        change them there.
      </P>
      <Steps>
        <li>
          Enter a <strong>Sender name</strong>, such as your brand or your team.
        </li>
        <li>
          Choose your <strong>From address</strong>: the part before the @, and your verified domain.
        </li>
        <li>
          Add a <strong>Reply-to address</strong> if replies should go somewhere else.
        </li>
        <li>
          Add your <strong>Privacy Policy URL</strong>. Every email footer links to it.
        </li>
        <li>
          Add your <strong>Postal address</strong>. Marketing emails are held without one.
        </li>
        <li>
          Press <strong>Save sender</strong>.
        </li>
      </Steps>

      {consentWording ? (
        <>
          <H2 id="what-people-agree-to">{WORDING_WORDS.title}</H2>
          <P>
            Under <strong>{WORDING_WORDS.title}</strong> on the same page are the words every sign-up form shows under its button,
            and the Confirm page under Confirm subscription, beside a link to your <strong>Privacy Policy URL</strong>. Until you
            change them, YouGrow&apos;s own words name your brand and the {w.one}, such as &quot;{DEFAULT_WORDING[1]!.signup}&quot;
          </P>
          <UL>
            <li>
              <strong>{WORDING_LABELS.signup}</strong> is what {w.a}&apos;s waitlist says, and <strong>{WORDING_LABELS.newsletter}</strong> what a
              list ticked Just a list says. Press <strong>{WORDING_WORDS.edit}</strong>, change the words and press{" "}
              <strong>{WORDING_WORDS.save}</strong>. Write {"{brand}"} and {"{idea}"} where the names go.{" "}
              <strong>{WORDING_WORDS.useDefault}</strong> takes YouGrow&apos;s words back.
            </li>
            <li>
              <strong>{WORDING_LABELS.offers}</strong> is a second box on your forms for all of your marketing email. It stays off until you
              tick <strong>{WORDING_WORDS.offersOn}</strong>, and it is never ticked for anyone. Someone who ticks it is recorded as
              agreeing to all of your marketing, with the box&apos;s own words.
            </li>
            <li>
              <strong>{WORDING_WORDS.handLabel}</strong> lists the ways your team can record that someone agreed. It is a fixed list.
            </li>
            <li>
              {WORDING_WORDS.versions} The version shows beside each statement, and every change is in{" "}
              <Open href="/help/history-and-restore">Settings › History</Open>, read only.
            </li>
            <li>Each {w.one} can have words of its own, on its Settings tab.</li>
            <li>Everyone on the team can read these. {WORDING_WORDS.adminsOnly}</li>
            <li>
              Without a Privacy Policy URL of your own, forms link to the default one your YouGrow was set up with, as email footers do,
              and the card asks you to add yours.
            </li>
          </UL>
          <P>
            The words are shown in the language you write them in, whatever language the page is in.
          </P>
        </>
      ) : null}

      {live ? (
        <>
          <H2 id="unsubscribes">Unsubscribes and consent</H2>
          <P>
            Every unsubscribe, spam report and confirmation is kept on the person&apos;s{" "}
            <Open href="/help/your-audience#consent">consent record</Open>, with when and how, as proof, and every email asks that
            record before it goes:
          </P>
          <UL>
            <li>
              Marketing email ({w.a}&apos;s emails, broadcasts, invites, investor updates) goes to people who agreed to that {w.one}, or
              to all of your marketing.
            </li>
            <li>
              One unsubscribe from everything, or a spam report, stops all of your marketing and product email. Only they can lift it,
              by confirming {w.a} again by email or on your site, and that turns on only that {w.one}. Signing up again without
              confirming asks them to confirm first.
            </li>
            <li>An admin&apos;s Withdraw stops all of your marketing email. Product emails keep going.</li>
            <li>
              Confirmation emails go unless the address bounced or reported spam. Offboarding emails do too, and also skip anyone who
              unsubscribed while your email style is on, as before. Sign-in codes always go.
            </li>
            <li>
              Broadcasts go through Mailchimp, which can&apos;t read the record. Everyone it stops for all of your marketing carries
              your brand&apos;s stop tag there (it starts <strong>yg-stop-</strong>), anyone it stops for one {w.one} is taken off that{" "}
              {w.one}&apos;s tag, and every broadcast goes to the {w.one}&apos;s tag and leaves the stop tag out. Leave the tags alone.
            </li>
            <li>Emails sent through Resend carry the inbox&apos;s one-click Unsubscribe button too, as Mandrill&apos;s do.</li>
          </UL>
          <P>
            An email the record stops is skipped, and the skip keeps its reason. If someone confirmed but their agreement isn&apos;t on
            the record yet, their email waits and tries again for up to 7 days, then is skipped too. Before you send a broadcast or an
            invite wave, the confirm shows how many get it and why not for the rest.
          </P>
          <P>
            Whoever runs your YouGrow tags the people stopped before the check was on once, with the re-tag script in the repository,
            before turning the check on. After that every unsubscribe, spam report, bounce, Withdraw and confirm keeps the tags in step.
          </P>
        </>
      ) : consentRecord ? (
        <>
          <H2 id="unsubscribes">Unsubscribes and consent</H2>
          <P>
            Every unsubscribe, spam report and confirmation is also kept on the person&apos;s{" "}
            <Open href="/help/your-audience#consent">consent record</Open>, with when and how, as proof. An unsubscribe from an
            inbox&apos;s own button is kept as one-click. Who gets each email doesn&apos;t change yet: sends check the same things as
            before.
          </P>
        </>
      ) : null}

      {linkTags ? (
        <>
          <H2 id="link-tags">Tags on your links</H2>
          <P>
            With <strong>{LINK_TAGS_WORDS.toggle}</strong> ticked on <Open href="/admin/analytics">Insights › Overview</Open>, links to
            your own pages carry a tag in newsletters, broadcasts and live journeys, so Insights can name the email someone came
            from. <Open href="/help/write-and-schedule#link-tags">See which posts and emails bring people in</Open> says which links
            get one and what it holds.
          </P>
          <UL>
            <li>The words of a link stay as you wrote them. A web address you typed out becomes a link with the same words.</li>
            <li>
              The plain text copy inside each email shows the whole address with its tag. So does a journey email without
              formatting that quotes someone&apos;s answers from your form or has its own unsubscribe link.
            </li>
            <li>Links in the footer, and links made for one person, such as their referral link, have no tag.</li>
            <li>
              In a journey for your app&apos;s users, a step&apos;s link gets a tag when it is the one on your app&apos;s{" "}
              <strong>Catalog</strong> tab and goes to a page of your own. A link your app sends for one person goes out as your
              app sent it.
            </li>
          </UL>
        </>
      ) : null}

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>Your domain shows a tick against every DNS record.</li>
        <li>The From address picker lists your domain.</li>
        <li>
          On <Open href="/admin">Home</Open>, &quot;Verify your sending domain&quot; and &quot;Add your sender details&quot; are
          ticked.
        </li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          ["Verify a domain first", "The From address picker needs a verified domain. Finish the first set of steps."],
          ["That doesn't look like a valid domain (e.g. mail.yourbrand.com).", "Type the domain only, with no https:// and no slash."],
          [
            "One more record is needed to show this domain is yours.",
            "Copy the last record in the list into your DNS provider, beside the others, then press Verify. You also see this when you take a domain off and add it again.",
          ],
          [
            "We couldn't look it up just now. Press Verify to try again.",
            "DNS didn't answer. Give it a few minutes first. Nothing you published is lost.",
          ],
          ["Enter a valid Privacy Policy URL (https://…)", "Use the full address of your privacy policy, starting https://."],
          [
            "Live sending needs a From address on a verified sending domain.",
            "A journey tried to go live first. Finish this page, then switch the journey to live again.",
          ],
          [
            "Live verification needs an email provider (MANDRILL_API_KEY) configured.",
            "Whoever runs your YouGrow needs to add an email provider key. If you run it yourself, see the setup guide in the repository.",
          ],
          ...(consentWording
            ? ([
                [WORDING_WORDS.changed, "Someone saved a change to what people agree to while you were editing. Look at the newest words, then change them again."],
                [WORDING_WORDS.adminsOnly, "Ask an admin of your brand to change the words."],
                [WORDING_WORDS.invalid, "Keep the words on one line, under 300 characters, with no angle brackets, then save again."],
              ] as Array<[string, string]>)
            : []),
        ]}
      />

      <NextPage slug="email-sending" />
    </article>
  );
}
