import { H1, H2, Lead, P, Pairs, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isConsentCheckEnabled, isConsentRecordEnabled } from "@/lib/consent/flags";
import { BLOCK_SHORT, CHANGE_WARNINGS } from "@/lib/raise/docs/words";
import { CHECK_WORDS, NUMBER_NOTES, UPDATE_ERRORS, UPDATE_WORDS } from "@/lib/raise/updates/words";
import { isBrandResultEnabled } from "@/lib/results/flags";

/**
 * /help/investor-updates, shown only while RAISE_UPDATES_ENABLED is on. Every label and message is
 * quoted from src/lib/raise/updates/words.ts, so the page says what the screens and emails say.
 * The examples use a made-up app, Acme, and made-up figures. With every send asking the consent
 * record (`consentCheck` and `consentRecord`, CONSENT_CHECK_ENABLED, F2) it says what each email checks.
 * With one number a week on (`brandResult`, BRAND_RESULT_ENABLED) it says these people aren't in it.
 */
export default function InvestorUpdatesHelp({ ideaWords, consentRecord = isConsentRecordEnabled(), consentCheck = isConsentCheckEnabled(), brandResult = isBrandResultEnabled() }: HelpBodyProps = {}) {
  const live = consentRecord && consentCheck;
  return (
    <article>
      <H1>Investor updates</H1>
      <Lead>
        After you meet an investor, give them a private link. Each month Vizzy drafts a short update from your real numbers, and
        an admin sends it only to the people who asked for it. What went out is kept exactly as it was.
      </Lead>
      <Meta items={["About 10 minutes a month", "Anyone on the team drafts, admins send", "Monthly, while you raise"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              The <Open href="/help/raise-kit">Raise kit</Open> in your brand&apos;s plan
            </li>
            <li>
              A privacy policy web address in Settings, Sending (<Open href="/help/email-sending">Email sending</Open>). Every
              update links to it, so Send waits for it.
            </li>
            <li>A verified sending domain, if you want updates to come from your own address</li>
          </>
        }
        unlocks={
          <>
            <li>A private page investors join from, kept out of search</li>
            <li>A monthly email with each number&apos;s source and date, and how it moved since the last one</li>
          </>
        }
      />

      <H2 id="set-up">Set up updates</H2>
      <Steps>
        <li>
          Open Content, Raise kit and choose the <strong>{UPDATE_WORDS.tab}</strong> tab.
        </li>
        <li>
          An admin chooses <strong>{UPDATE_WORDS.setUp}</strong>. {UPDATE_WORDS.setUpHint}
        </li>
      </Steps>
      <P>Pressing it again finds the same list: a brand has one.</P>

      <H2 id="link">Share your link</H2>
      <P>
        Under <strong>{UPDATE_WORDS.linkTitle}</strong>, choose <strong>{UPDATE_WORDS.copyLink}</strong> and give the link to an
        investor after you meet, in an email or a message. {UPDATE_WORDS.linkHint}
      </P>
      <UL>
        <li>The page shows your brand, one line on what the emails are, and a form for a name, an email and a firm.</li>
        <li>It never says you are raising, and it shows no counts, no leaderboard and no referral link.</li>
        <li>Search engines are told not to list it, and it isn&apos;t in your sitemap or anywhere YouGrow lists pages.</li>
      </UL>

      <H2 id="confirm">People confirm by email</H2>
      <P>
        After they press <strong>{UPDATE_WORDS.pageButton}</strong>, the page says: &quot;{UPDATE_WORDS.pageCheckEmail}&quot; They get an
        email whose link opens a page with a Confirm subscription button: opening the link changes nothing, so a mail scanner
        can&apos;t confirm for anyone. Only people who confirm get updates. The tab counts who is confirmed, who is waiting to
        confirm and who unsubscribed, and they show in People like anyone who joined a list. Their emails never go to Mailchimp.
        {brandResult ? (
          <>
            {" "}
            They aren&apos;t customers, so they are never in your one number&apos;s sign-ups (
            <Open href="/help/see-what-moved">See what moved</Open>).
          </>
        ) : null}
      </P>

      <H2 id="draft">Draft this month&apos;s update</H2>
      <Steps>
        <li>
          In <strong>{UPDATE_WORDS.briefLabel}</strong>, write a few lines: what shipped, what was hard, where you&apos;d like help.
        </li>
        <li>
          Choose <strong>{UPDATE_WORDS.draftThisMonth}</strong>. Until the 20th, the update is about the month just ended.
        </li>
        <li>
          Edit the <strong>{UPDATE_WORDS.subject}</strong>, the <strong>{UPDATE_WORDS.intro}</strong> and the three lists:{" "}
          <strong>{UPDATE_WORDS.wins}</strong>, <strong>{UPDATE_WORDS.hard}</strong> and <strong>{UPDATE_WORDS.help}</strong>. Then
          choose <strong>{UPDATE_WORDS.save}</strong>.
        </li>
      </Steps>
      <P>
        Vizzy writes from your lines and the last update sent. It never writes a figure of its own, and never writes about a round,
        a valuation, shares or terms. With a cap table tool connected, such as Carta, it leaves out a line that holds one of your
        cap table figures, even in words, and tells you how many lines it left out and why. A draft by Vizzy counts one Update
        drafted by Vizzy on your plan.
      </P>

      <H2 id="numbers">Numbers</H2>
      <P>
        A new update starts from the numbers in the last one sent: YouGrow&apos;s read again as of now, and typed ones as they
        were, with their date. Then it adds numbers YouGrow holds, revenue first, up to four in all. Each shows where it came
        from and when, and how it moved since the last update sent. When another update goes out while you work on one, its
        numbers compare with that one the next time you open it. A number that now comes from a different tool isn&apos;t compared.
      </P>
      <Pairs
        head={["Acme's update shows", "Because"]}
        rows={[
          ["$6,200, Up from $5,400 in the October update, From Stripe, 30 Nov", "Stripe is connected and shared with the team and Vizzy"],
          ["188 active people, Counted by Acme, 30 Nov", "Acme's product sends when each person was last active"],
          ["14 months runway, From our accounts, 30 Nov", `Typed with ${UPDATE_WORDS.typeNumber}`],
        ]}
      />
      <UL>
        <li>
          <strong>{UPDATE_WORDS.refresh}</strong> reads each number again as of now. <strong>{UPDATE_WORDS.addNumber}</strong> adds
          another the brand holds. <strong>{UPDATE_WORDS.typeNumber}</strong> adds one you type, with where it&apos;s from.
        </li>
        <li>
          A tool&apos;s number that can&apos;t be read again keeps the figure and the date it had, and a line under the numbers says
          why. When its connection is gone, or your team and Vizzy can no longer both read it, the number comes from another tool
          that gives it, if there is one, and the line says so.
        </li>
        <li>All figures here are made up.</li>
      </UL>

      <H2 id="checks">Checks</H2>
      <P>
        Anything in the <strong>{UPDATE_WORDS.checks}</strong> box marked with ! is worth a look. What stops Send shows under{" "}
        <strong>{UPDATE_WORDS.cantSendTitle}</strong>:
      </P>
      <UL>
        <li>Words that offer shares or set terms, such as a valuation, a cap with an amount, a SAFE or a term sheet.</li>
        <li>No subject, or nothing said at all.</li>
        <li>A number with no figure.</li>
        <li>No list yet, nobody confirmed, or no privacy policy web address.</li>
      </UL>
      <P>
        A typed number over 30 days old only warns you to check it&apos;s current, and so does a figure written into the words,
        which shows no source or date. Vizzy never writes one there. Subscription numbers from two tools, such as Stripe and
        ChartMogul, warn too, as each can count customers and revenue its own way.
      </P>

      <H2 id="send">Send</H2>
      <Steps>
        <li>
          An admin checks the <strong>{UPDATE_WORDS.from}</strong> line, then chooses <strong>{UPDATE_WORDS.sendTest}</strong> to get
          it in their own inbox first. Nobody else gets the test.
        </li>
        <li>
          Choose <strong>{UPDATE_WORDS.send}</strong>, read the UK reminder, then choose the Send button with the number of people.
        </li>
      </Steps>
      <P>
        It goes to everyone who confirmed, one email each, with their own unsubscribe link and your privacy policy. The email,
        its numbers, its From line and the people it went to are kept as they were, and a sent update can&apos;t change or be
        deleted. People who confirm later get the next one. If another update was sent since you opened this one, Send asks you
        to check the numbers first.
      </P>
      {live ? (
        <P>
          Each email asks the person&apos;s <Open href="/help/your-audience#consent">consent record</Open> just before it goes, so
          nobody gets one after they unsubscribed, marked an email as spam or bounced. Someone who unsubscribed from everything
          and then confirms this list again gets updates again, and nothing else from you. A skipped email keeps its reason.
        </P>
      ) : null}
      <Messages
        rows={[
          [UPDATE_WORDS.ukReminder, "Check with your lawyer which exemption applies before you send. YouGrow shows this before every update goes."],
        ]}
      />

      <H2 id="from">Which address it comes from</H2>
      <P>
        With your domain verified in Settings, Sending, updates come from your own address. Until then they come from the address
        YouGrow sends from, with your brand&apos;s name, and the page says so: &quot;{UPDATE_WORDS.fromHint}&quot;
      </P>

      <H2 id="vizzy">Ask Vizzy</H2>
      <UL>
        <li>&quot;Draft this month&apos;s investor update: we shipped team sharing and need intros to agencies.&quot;</li>
        <li>&quot;Make what&apos;s hard in the update shorter.&quot;</li>
      </UL>
      <P>Vizzy saves drafts only. It can&apos;t change the numbers and never sends an update.</P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>Opening your link in a private window shows your brand and the form, and nothing about raising.</li>
        <li>A test address you join with gets the confirm email, then the update once you send it.</li>
        <li>The sent update shows Sent with the date and how many people it went to.</li>
      </Checks>

      <H2 id="messages">Messages you might see</H2>
      <Messages
        rows={[
          [CHECK_WORDS.noPrivacy, "Add it in Settings, Sending, then open the update again."],
          [CHECK_WORDS.noRecipients, "Share your updates link. Send once at least one person has confirmed."],
          [CHECK_WORDS.noList, "An admin chooses Set up updates on the Updates tab."],
          [CHECK_WORDS.empty, "Write an opening line, or add a number or a line to a list."],
          [NUMBER_NOTES.kept("Stripe", BLOCK_SHORT.mrr, "26 Nov"), "Check the connection on Connected, then refresh the numbers again."],
          [CHANGE_WARNINGS.noFigure("ChartMogul", BLOCK_SHORT.customerChurn), "Check the connection on Connected, then refresh the numbers again."],
          [
            NUMBER_NOTES.moved("Monthly recurring revenue", "ChartMogul", "Stripe"),
            "Read the new figure before you send: two tools can count customers and revenue differently. It isn't compared with the last update.",
          ],
          [UPDATE_ERRORS.not_included!, "Ask whoever runs your YouGrow to add the Raise kit to your plan."],
          [UPDATE_ERRORS.stale_version!, "Reload the page, then make your change again."],
          [UPDATE_ERRORS.already_sent!, "Draft next month's update instead."],
          [UPDATE_ERRORS.sent_kept!, "A sent update stays as what investors were told."],
          [UPDATE_WORDS.notSentStopped(1), `An admin chooses ${UPDATE_WORDS.finishSending} on the update's page. Nobody we know had it gets it again.`],
          [
            UPDATE_WORDS.maybeSentStopped(1),
            `Whoever runs your YouGrow stopped the brand just as that email was going out, so nobody can say whether it arrived. ${UPDATE_WORDS.finishSending} sends it again with the rest. Leave it if you'd rather nobody got it twice.`,
          ],
          [UPDATE_ERRORS.comparisons_changed!, "Read the numbers again on the page, then choose Send again."],
          [UPDATE_ERRORS.draft_limit!, "Send or delete a draft you no longer need, then draft again."],
          [UPDATE_ERRORS.updates_list_locked!, "Change the list's name or colours as you like; these settings stay as they are."],
          [UPDATE_ERRORS.changed_since_viewed!, "Your edits stay on the page. Choose Reload to see the update as it is now, then send."],
          [
            "One line was left out. It had a number that matches a figure in your cap table, and cap table figures stay out of updates.",
            "The draft was saved without that line. Write it again on the update's page if you need it, with no figure from your cap table in it.",
          ],
          [
            "The title was replaced with the brand's name and month. It had a number that matches a figure in your cap table, and cap table figures stay out of updates.",
            `Change the ${UPDATE_WORDS.subject} on the update's page if you like, with no figure from your cap table in it.`,
          ],
          [
            "The title was replaced with the brand's name and month, for the same reason.",
            `Change the ${UPDATE_WORDS.subject} on the update's page if you like, with no figure from your cap table in it.`,
          ],
          [
            "One line was left out. Vizzy can't write this number here for you. Numbers like it are checked against your cap table in Carta first, and only someone who can read that connection can have them checked. Ask an admin.",
            "The draft was saved without that line. Ask an admin to add it, or write it again on the update's page without the number.",
          ],
          [
            "One line was left out. We couldn't check the numbers against your cap table just now. Try again in a minute.",
            "The draft was saved without that line. Write it again on the update's page if you need it, with no figure from your cap table in it. If it keeps happening, ask whoever runs your copy of YouGrow.",
          ],
          [
            "One line was left out. We can't check the numbers against your cap table while Carta is paused. An admin can resume it on Connected.",
            "The draft was saved without that line. An admin resumes Carta on Connected. Write the line again on the update's page if you need it, with no figure from your cap table in it.",
          ],
          [
            "One line was left out. We can't check the numbers against your cap table, as the sign in for Carta needs renewing. An admin can connect it again on Connected.",
            "The draft was saved without that line. An admin connects Carta again on Connected. Write the line again on the update's page if you need it, with no figure from your cap table in it.",
          ],
          [
            "One line was left out. We can't check the numbers against your cap table, as Carta couldn't confirm the company picked: it found none, found more than one, or answered for another. An admin can pick the company again on Connected or sign in again.",
            "The draft was saved without that line. An admin picks the company again on Connected, or signs in to Carta again with the account that holds it. Write the line again on the update's page if you need it, with no figure from your cap table in it.",
          ],
          [
            "One line was left out. We can't check the numbers against your cap table, as the Carta cap table is bigger than this copy of YouGrow reads. Ask whoever runs your copy to raise the limit.",
            "The draft was saved without that line. Ask whoever runs your copy of YouGrow to raise the limit. Write the line again on the update's page if you need it, with no figure from your cap table in it.",
          ],
          [
            "One line was left out. We can't check the numbers against your cap table, as your organisation's Carta connection needs attention. An owner of your organisation can fix it.",
            "The draft was saved without that line. Ask an owner of your organisation to fix the Carta connection. Write the line again on the update's page if you need it, with no figure from your cap table in it.",
          ],
          [
            "One line was left out. We can't check the numbers against your cap table, as this copy of YouGrow can't read Carta just now. Ask whoever runs your copy.",
            "The draft was saved without that line. Ask whoever runs your copy of YouGrow. Write the line again on the update's page if you need it, with no figure from your cap table in it.",
          ],
        ]}
      />

      <NextPage slug="investor-updates" ideaWords={ideaWords} />
    </article>
  );
}
