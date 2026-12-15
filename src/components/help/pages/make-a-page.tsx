import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { ideaWord } from "@/lib/nav/terms";
import { place } from "@/lib/nav/places";
import { CHECK_WORDS, checkLine, PAGE_CARD_WORDS, SITE_PAGE_ERRORS, SITE_PAGE_WORDS, sitePageLine } from "@/lib/sites/words";

/**
 * Make a page for your idea (Work task 23, SITES_EDITOR_ENABLED, src/lib/sites/pages): the Your page
 * card, the first draft, the checks, the team only preview, Publish, Versions and Restore, and what
 * happens when a visitor reports a page. Every label and message is quoted from src/lib/sites/words.ts,
 * as the screens show them; help.test.ts checks the quoted messages are still in the app.
 */
export default function MakeAPageHelp({ ideaWords = isIdeaWordsEnabled() }: HelpBodyProps = {}) {
  const w = ideaWord(ideaWords);
  const sending = place("sending");
  return (
    <article>
      <H1>Make a page for your {w.one}</H1>
      <Lead>
        Give {w.a} its own page at its address, made from what it already says, in your brand&apos;s look. It is free and uses no AI, and
        nothing goes live until an admin presses Publish.
      </Lead>
      <Meta items={["About 3 minutes", "Admins make and publish, everyone on the team can look", "Live as soon as you publish"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              {w.A} with a waitlist (<Open href="/help/launch-and-waitlist#create">Create {w.a}</Open>)
            </li>
            <li>
              Your privacy policy link in {sending.label} (<Open href="/help/email-sending">Email sending</Open>)
            </li>
            <li>
              A look for your brand, or Clean, which every brand starts with (<Open href="/help/brand-look">Your brand&apos;s look</Open>)
            </li>
          </>
        }
        unlocks={
          <>
            <li>A page at the {w.own} address that visitors can join from</li>
            <li>Its visits and sign-ups on the Page card</li>
            <li>Every published version kept, so you can put an older one back</li>
          </>
        }
      />

      <H2 id="make">Make the page</H2>
      <Steps>
        <li>
          Open the {w.own} <strong>Page &amp; widget</strong> tab. <strong>{SITE_PAGE_WORDS.cardTitle}</strong> is the first card.
        </li>
        <li>
          Press <strong>{SITE_PAGE_WORDS.make}</strong>. YouGrow writes the first draft and opens it.
        </li>
        <li>Read the checks, open the preview, then publish.</li>
      </Steps>
      <P>
        Once the {w.one} has a page, the card shows <strong>{sitePageLine(SITE_PAGE_WORDS.live, { n: 1 })}</strong> or{" "}
        <strong>{SITE_PAGE_WORDS.notLive}</strong>, <strong>{SITE_PAGE_WORDS.draftChanged}</strong> when the draft differs from the live
        version, and the page&apos;s <strong>{SITE_PAGE_WORDS.address}</strong>. <strong>{SITE_PAGE_WORDS.edit}</strong> opens the draft;{" "}
        <strong>{SITE_PAGE_WORDS.view}</strong> opens the live page. A link only list keeps its address private, so it gets no page.
      </P>

      <H2 id="draft">What the first draft says</H2>
      <UL>
        <li>
          <strong>Hero</strong>: the {w.own} heading, its product name above it when that is different, and its join button words. The
          line under the heading starts empty.
        </li>
        <li>
          <strong>Waitlist</strong>: the form your waitlist already asks for, with a heading and a line in the page&apos;s language.
        </li>
        <li>
          <strong>Count</strong>: how many people joined, hidden when the {w.one} hides its counts.
        </li>
        <li>
          <strong>Proof</strong> and <strong>FAQ</strong>: empty, so they stay off the page until they have something in them.
        </li>
        <li>
          <strong>Footer</strong>: your brand&apos;s name, your privacy policy link and <strong>Report this page</strong>. On the Free plan
          it also says Made with YouGrow.
        </li>
      </UL>
      <P>The page uses your brand&apos;s look, or Clean when you haven&apos;t picked one.</P>

      <H2 id="checks">Read the checks</H2>
      <P>
        The draft&apos;s page lists <strong>{SITE_PAGE_WORDS.checks}</strong> each time it opens. A check marked{" "}
        <strong>{SITE_PAGE_WORDS.stops}</strong> keeps Publish off until it is fixed. One marked <strong>{SITE_PAGE_WORDS.advice}</strong>{" "}
        doesn&apos;t. <strong>{SITE_PAGE_WORDS.checksNone}</strong> means there is nothing left.
      </P>
      <Messages
        rows={[
          [checkLine(CHECK_WORDS.privacyMissing, { place: sending.label }), <>Stops Publish. Add the link, then open the page again.</>],
          [checkLine(CHECK_WORDS.privacyDefault, { place: sending.label }), <>Advice. The page links to the default policy until you add yours.</>],
          [CHECK_WORDS.consentMissing, <>Stops Publish. Reload the page. If it stays, whoever runs your YouGrow can look at the logs.</>],
          [CHECK_WORDS.consentOff, <>Advice. This copy shows no consent words under forms, so say on the page what people agree to.</>],
          [CHECK_WORDS.heading, <>Stops Publish. Every page needs one main heading.</>],
          [CHECK_WORDS.link, <>Stops Publish. Use an https address or an email address.</>],
          [CHECK_WORDS.weight, <>Advice. The page still works; it just loads slower on a weak connection.</>],
        ]}
      />
      <P>
        Two more checks name what they found. One says some text doesn&apos;t read clearly on its background and stops Publish: pick
        another look. The other names a field with a dash as punctuation or a phrase that reads as written by AI: reword it when you
        can.
      </P>

      <H2 id="preview">Preview it</H2>
      <P>
        Press <strong>{SITE_PAGE_WORDS.preview}</strong> to open the draft as visitors would see it. Only your team can open it, and a bar
        across the top says so. You can join from it to try the form: those sign-ups are tests. They are never counted, they are gone
        in a day, and the confirm email goes only to you.
      </P>

      <H2 id="publish">Publish</H2>
      <Steps>
        <li>
          Press <strong>{SITE_PAGE_WORDS.publish}</strong>. It is off while a check stops it.
        </li>
        <li>
          Read what the box says, then press <strong>{SITE_PAGE_WORDS.publish}</strong> again.
        </li>
      </Steps>
      <UL>
        <li>The version goes live at the {w.own} address straight away, and everyone with the link sees it.</li>
        <li>The first time, the address stops showing your sign-up page and shows this page instead.</li>
        <li>
          {ideaWords ? (
            <>An idea that is Exploring moves to Testing when its page goes live.</>
          ) : (
            <>A launch that is Exploring moves to Testing when its page goes live.</>
          )}
        </li>
        <li>
          Visits and sign-ups count on the Page card, on the row <strong>{sitePageLine(PAGE_CARD_WORDS.hostedVersion, { n: 1 })}</strong> (
          <Open href="/help/page-visits#card">Read the Page card</Open>).
        </li>
      </UL>

      <H2 id="versions">Versions and Restore</H2>
      <P>
        Each publish keeps a version. <strong>{SITE_PAGE_WORDS.versions}</strong> lists them, newest first, with the live one marked{" "}
        <strong>{SITE_PAGE_WORDS.liveBadge}</strong>. Press <strong>{SITE_PAGE_WORDS.restore}</strong> on an older one to put it back: it
        goes live again as a new version, and becomes the draft. Changes in the draft since the live version are lost.
      </P>
      <P>Only admins can make, publish or restore a page. Everyone else on the team can open the draft, its checks and the preview.</P>

      <H2 id="reports">If someone reports the page</H2>
      <P>
        Every page YouGrow hosts has <strong>Report this page</strong> in its footer. A visitor picks what is wrong and can say what they
        saw. The people who run this copy of YouGrow read the reports. When a page breaks the terms they take it down: its address then
        says the page isn&apos;t available, nobody can join from it, and your card says so.
      </P>
      <P>
        Only they can put it back. Until then Publish and Restore stay off. If you think it came down by mistake, ask whoever runs your
        YouGrow.
      </P>

      <H2 id="messages">If you see a message</H2>
      <Messages
        rows={[
          [SITE_PAGE_WORDS.takenDown, <>Ask whoever runs your YouGrow why, and what to change.</>],
          [SITE_PAGE_ERRORS.checks_failed, <>Fix each check marked {SITE_PAGE_WORDS.stops}, then publish.</>],
          [SITE_PAGE_ERRORS.publish_conflict, <>Someone on your team published while you had the page open. Reload it.</>],
          [SITE_PAGE_ERRORS.already_live, <>Nothing to do. Reload to see the list.</>],
          [SITE_PAGE_ERRORS.version_not_found, <>Reload the page.</>],
          [SITE_PAGE_ERRORS.link_only, <>Nothing to do. Share the list by its link.</>],
          [SITE_PAGE_ERRORS.taken_down, <>See If someone reports the page, above.</>],
          [SITE_PAGE_ERRORS.forbidden, <>Ask an admin on your team.</>],
          [SITE_PAGE_ERRORS.failed, <>Try again in a minute. If it keeps happening, whoever runs your YouGrow can look at the logs.</>],
        ]}
      />

      <NextPage slug="make-a-page" ideaWords={ideaWords} />
    </article>
  );
}
