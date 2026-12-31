import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { ideaWord } from "@/lib/nav/terms";
import { AI_ANSWER_HOSTS } from "@/lib/sites/sources";
import { isSitesEditorEnabled } from "@/lib/sites/flags";
import { PAGE_CARD_WORDS, PAGE_STATUS_WORDS, SOURCE_WORDS, YOUR_PAGES_ERRORS, YOUR_PAGES_WORDS, sitePageLine } from "@/lib/sites/words";

/**
 * See how your page is doing (Work task 20, SITES_PAGES_ENABLED, src/lib/help/pages.ts): the Page
 * card, what counts as a visit, the six sources, Your pages with Connect a page, and Vizzy. Every
 * check result and message is quoted from src/lib/sites/words.ts, as the screens show them.
 */
export default function PageVisitsHelp({ ideaWords = isIdeaWordsEnabled() }: HelpBodyProps = {}) {
  const w = ideaWord(ideaWords);
  const engines = AI_ANSWER_HOSTS.slice(0, 6).join(", ");
  // Pages made in YouGrow (SITES_EDITOR_ENABLED, a server switch that needs publish): the drawer reads it off and leaves the line out.
  const published = isSitesEditorEnabled();
  return (
    <article>
      <H1>See how your page is doing</H1>
      <Lead>
        The Page card on each {w.own} Overview shows how many people visit the pages that carry its waitlist, how many sign up, and where
        they came from. Use it to tell {ideaWords ? "an idea" : "a launch"} people don&apos;t want from a page nobody visits.
      </Lead>
      <Meta items={["About 3 minutes", "Everyone on the team can read it", "Visits show within a minute"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Your waitlist page, or a page of your own with the waitlist parts or the embed</li>
          </>
        }
        unlocks={
          <>
            <li>The sign-up rate for each page and each source</li>
            <li>How many visits come from AI answers</li>
            <li>Answers from Vizzy to &quot;how is my page doing?&quot;</li>
          </>
        }
      />

      <H2 id="visits">What counts as a visit</H2>
      <UL>
        <li>One page load of your waitlist page, of a page with the waitlist parts, or of a page with the embed.</li>
        <li>Only browsers count. Bots and scripts are left out.</li>
        <li>
          A visit keeps its page&apos;s address without anything after the ?, where it came from and the kind of browser. It keeps no
          cookie and no address of the person, so one person visiting twice counts twice.
        </li>
        <li>A test page never counts: localhost, 127.0.0.1 or a part with the test attribute.</li>
      </UL>

      <H2 id="card">Read the Page card</H2>
      <P>
        It sits on the {w.own} Overview, before the tiles. Choose <strong>{PAGE_CARD_WORDS.days7}</strong> or{" "}
        <strong>{PAGE_CARD_WORDS.days30}</strong>.
      </P>
      <UL>
        <li>
          <strong>{PAGE_CARD_WORDS.visits}</strong> and <strong>{PAGE_CARD_WORDS.signups}</strong> in those days, and the{" "}
          <strong>{PAGE_CARD_WORDS.rate}</strong>: sign-ups divided by visits.
        </li>
        <li>
          <strong>{PAGE_CARD_WORDS.ai}</strong>: the share of visits that came from an answer engine.
        </li>
        <li>
          <strong>{PAGE_CARD_WORDS.pages}</strong>: <strong>{PAGE_CARD_WORDS.hosted}</strong> first, then each of your pages.{" "}
          <strong>{PAGE_CARD_WORDS.other}</strong> counts pages that aren&apos;t on your list and visits from before pages were counted.
        </li>
        {published ? (
          <li>
            Once you publish a page made in YouGrow, the first row reads <strong>{sitePageLine(PAGE_CARD_WORDS.hostedVersion, { n: 2 })}</strong>,
            with the version that is live. It keeps counting the same address, so the days before carry on (
            <Open href="/help/make-a-page#publish">Publish</Open>).
          </li>
        ) : null}
        <li>
          A sign-up counts for the page it came from. One from the embed counts for the page around it once that page is on your list.
          On a site that isn&apos;t one of your verified domains, YouGrow keeps the site and not the page: visits to an embed there count
          under <strong>{PAGE_CARD_WORDS.other}</strong>, and its sign-ups under <strong>{PAGE_CARD_WORDS.hosted}</strong>.
        </li>
        <li>
          Spam, removed sign-ups and sign-ups from your own form through a site key aren&apos;t on the card, since that form&apos;s visits
          can&apos;t be counted.
        </li>
      </UL>
      <P>A few visits make a rate swing. Read it once a page has had a few dozen visits.</P>

      <H2 id="sources">Where people came from</H2>
      <UL>
        <li>
          <strong>{SOURCE_WORDS.search}</strong>: a search engine, or a search ad&apos;s tags.
        </li>
        <li>
          <strong>{SOURCE_WORDS.ai}</strong>: an answer engine&apos;s own address, such as {engines}, or the tag it adds to its links.
          Google&apos;s AI answers come from google.com, so they count as search.
        </li>
        <li>
          <strong>{SOURCE_WORDS.social}</strong>: LinkedIn, X, Facebook, Instagram, Reddit, YouTube and other social sites, or a social
          tag.
        </li>
        <li>
          <strong>{SOURCE_WORDS.email}</strong>: a newsletter&apos;s tags, or a link opened in webmail.
        </li>
        <li>
          <strong>{SOURCE_WORDS.direct}</strong>: nothing said where the visit came from, or a link from the page&apos;s own site.
        </li>
        <li>
          <strong>{SOURCE_WORDS.other}</strong>: any other site or tag.
        </li>
      </UL>
      <P>Tags are the utm_source and utm_medium values in a link. They win over the site a visit came from.</P>

      <H2 id="your-pages">Your pages</H2>
      <P>
        On the {w.own} <strong>Page &amp; widget</strong> tab, <strong>{YOUR_PAGES_WORDS.title}</strong> lists the pages of your own that
        carry its waitlist. A page with the parts or the embed shows there after its first visit, but only on one of your verified domains.
      </P>
      <Steps>
        <li>
          Paste the page&apos;s address under <strong>{YOUR_PAGES_WORDS.address}</strong>.
        </li>
        <li>
          Press <strong>{YOUR_PAGES_WORDS.connect}</strong>. YouGrow reads the page once, now, and says what it found.
        </li>
      </Steps>
      <P>
        A connected page is checked again each day. Press <strong>{YOUR_PAGES_WORDS.checkAgain}</strong> to check it now, or{" "}
        <strong>{YOUR_PAGES_WORDS.remove}</strong> to take it off the list. YouGrow only reads pages on your verified domains, over https,
        and never keeps their words.
      </P>
      <P>
        A page found by a visit is read once to confirm it. If it isn&apos;t on one of your verified domains, it leaves the list. If
        YouGrow can&apos;t read it, it shows <strong>{PAGE_STATUS_WORDS.unreachable.label}</strong> until its next visit. {ideaWords ? "An idea" : "A launch"} keeps up to 50 connected pages and, apart from them, up to 20
        pages found by a visit: a new one makes room by dropping the one visited longest ago. A page that isn&apos;t on the list still
        counts its visits, under {PAGE_CARD_WORDS.other}.
      </P>

      <H2 id="checks">What a check says</H2>
      <Messages
        rows={[
          [PAGE_STATUS_WORDS.live.text, <>Nothing to do.</>],
          [PAGE_STATUS_WORDS.not_seen.text, <>If the page builds itself in the browser, open it once. Otherwise add the snippet again.</>],
          [PAGE_STATUS_WORDS.not_verified.text, <>Verify the page&apos;s domain, then press {YOUR_PAGES_WORDS.checkAgain}.</>],
          [PAGE_STATUS_WORDS.unreachable.text, <>Open the address yourself. Fix it or make the page public, then check again.</>],
        ]}
      />

      <H2 id="vizzy">Ask Vizzy</H2>
      <P>
        Ask &quot;how is my page doing?&quot; or &quot;where do my sign-ups come from?&quot; on the {w.own} pages. Vizzy reads the same
        totals as the card, never a visit or a person.
      </P>

      <H2 id="messages">If you see a message</H2>
      <Messages
        rows={[
          [YOUR_PAGES_ERRORS.invalid_address, <>Copy the address from the browser&apos;s address bar.</>],
          [YOUR_PAGES_ERRORS.https_only, <>Use the https address. A page without https can&apos;t be checked.</>],
          [YOUR_PAGES_ERRORS.too_many_checks, <>Wait a minute, then check again.</>],
          [YOUR_PAGES_ERRORS.page_not_found, <>Someone removed it. Reload the page.</>],
          [PAGE_CARD_WORDS.failed, <>Reload the page. If it keeps happening, whoever runs your YouGrow can look at the logs.</>],
          [YOUR_PAGES_WORDS.loadError, <>Reload the page.</>],
        ]}
      />

      <NextPage slug="page-visits" ideaWords={ideaWords} />
    </article>
  );
}
