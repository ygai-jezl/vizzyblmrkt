import { Code, H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { buildersHelp } from "@/lib/help/builders";
import type { HelpBodyProps } from "@/lib/help/pages";
import { ideaWord } from "@/lib/nav/terms";
import { place } from "@/lib/nav/places";
import { isSitesEditorDoorEnabled, isSitesLooksEnabled, isSitesMoreEditorsEnabled } from "@/lib/sites/flags";
import { SITES_WRITE_WORDS } from "@/lib/sites/mcp/words";
import { EDITOR_DOOR_WORDS, MORE_EDITORS_WORDS, PAGE_ADDRESS_WORDS, PAGE_REFUSALS, PANEL_WORDS } from "@/lib/sites/words";

const SNIPPET = `<script src="https://YOUR-YOUGROW/sites.js" defer></script>
<yg-waitlist key="ygp_..."></yg-waitlist>`;

const MORE_PARTS = `<yg-count key="ygp_..."></yg-count>
<yg-leaderboard key="ygp_..."></yg-leaderboard>
<yg-status key="ygp_..."></yg-status>
<yg-share key="ygp_..."></yg-share>`;

const REACT = `<yg-waitlist page-key="ygp_..."></yg-waitlist>`;

const STYLE = `yg-waitlist {
  --yg-accent: #1f6f43;
  --yg-accent-text: #ffffff;
  --yg-radius: 999px;
}`;

/**
 * Shown only while SITES_COMPONENTS_ENABLED and SITES_PAGE_KEYS_ENABLED are on
 * (src/lib/help/pages.ts). Every message a page can be refused with is quoted from
 * src/lib/sites/words.ts, as the form shows it.
 */
export default function WaitlistOnAnyPageHelp({ ideaWords = isIdeaWordsEnabled(), builders = buildersHelp() }: HelpBodyProps = {}) {
  const w = ideaWord(ideaWords);
  const sending = place("sending");
  // The brand's look gives the parts their button colours (SITES_LOOKS_ENABLED); read on the server only.
  const looks = isSitesLooksEnabled();
  // Build in Antigravity on the same tab (SITES_EDITOR_DOOR_ENABLED); read on the server only.
  const editor = isSitesEditorDoorEnabled();
  // Build in your editor in its place (SITES_MORE_EDITORS_ENABLED); read on the server only.
  const moreEditors = isSitesMoreEditorsEnabled();
  // Grow your Base44 app and Grow your Lovable app, each while its builder is on.
  const { base44, lovable } = builders.on ?? {};
  // Page addresses proven by a tag (SITES_TAG_VERIFY_ENABLED).
  const { tagAddresses } = builders;
  return (
    <article>
      <H1>Put your waitlist on any page</H1>
      <Lead>
        Add your {w.own} waitlist to a page you host, such as a Lovable, Webflow or hand made page. It looks like your page and uses the
        same questions, consent words, confirmation email and referral link as your waitlist page.
      </Lead>
      <Meta items={["About 10 minutes", "Admins make the key, anyone can paste the snippet", "Once per page"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              Your site&apos;s domain verified in <Open href={sending.href}>{sending.label}</Open>, so it can take real sign-ups
            </li>
            <li>A page you can add a script to</li>
          </>
        }
        unlocks={
          <>
            <li>Sign-ups from your own page, confirmed by the same email</li>
            <li>Share links that bring friends back to your page</li>
            <li>Places, counts and Check my place on your page</li>
          </>
        }
      />

      <H2 id="key">Make a page key</H2>
      <Steps>
        <li>
          On the {w.own} <strong>Page &amp; widget</strong> tab, choose <strong>{PANEL_WORDS.pill}</strong>.
        </li>
        <li>
          Press <strong>{PANEL_WORDS.make}</strong>.
        </li>
        <li>
          Press <strong>{PANEL_WORDS.copy}</strong>.
        </li>
      </Steps>
      <P>
        The page key is public, like the snippet it sits in. It names this {w.one} and only works on pages on your verified domains. An
        updates list is joined only from its private link, so it never gets one.
      </P>

      <H2 id="snippet">Add the snippet</H2>
      <P>Paste it where the form should go. Load the script once on each page.</P>
      <Code title="Your page">{SNIPPET}</Code>
      <P>The same script has four more parts, each with the same key:</P>
      <Code title="More parts">{MORE_PARTS}</Code>
      <UL>
        <li>
          <strong>yg-count</strong> shows how many people have joined, unless the {w.one} hides counts.
        </li>
        <li>
          <strong>yg-leaderboard</strong> shows the top referrers, as your waitlist page does.
        </li>
        <li>
          <strong>yg-status</strong> lets people check their place with their email.
        </li>
        <li>
          <strong>yg-share</strong> shows the share link and buttons once someone joins on the page.
        </li>
      </UL>
      <P>
        When someone confirms their email, the link brings them back to the page they signed up on, showing their place and share link.
        Their share link points at that page too.
      </P>
      <P>In React and Next.js, write page-key in place of key. {SITES_WRITE_WORDS.reactKey}</P>
      <Code title="React">{REACT}</Code>
      {editor ? (
        <P>
          Building the page with an AI editor? Press <strong>{moreEditors ? MORE_EDITORS_WORDS.button : EDITOR_DOOR_WORDS.button}</strong> on
          the same tab: the steps are in{" "}
          {moreEditors ? (
            <Open href="/help/build-in-your-editor">Build your page in your editor</Open>
          ) : (
            <Open href="/help/build-in-antigravity">Build your page in Antigravity</Open>
          )}
          .
        </P>
      ) : null}
      {base44 ? (
        <P>
          Built your app with Base44? Its AI puts the snippet in the page&apos;s body for you: the steps are in{" "}
          <Open href="/help/grow-your-base44-app#waitlist">Grow your Base44 app</Open>.
        </P>
      ) : null}
      {lovable ? (
        <P>
          Built your app with Lovable? Its AI puts the snippet in for you, in newer apps and older ones: the steps are in{" "}
          <Open href="/help/grow-your-lovable-app#waitlist">Grow your Lovable app</Open>.
        </P>
      ) : null}

      <H2 id="domain">Verify your domain</H2>
      <P>
        A page takes real sign-ups only on one of your verified domains. <strong>{PANEL_WORDS.worksOn}</strong> lists them. To add one,
        verify it in <Open href={sending.href}>{sending.label}</Open> and turn on serving pages from it.
        {tagAddresses ? <> On an address you can&apos;t add DNS records to, prove it with a tag instead (below).</> : null} A page on any
        other site is refused with a message.
      </P>

      {tagAddresses ? (
        <>
          <H2 id="address">Pages on an address you can&apos;t add DNS records to</H2>
          <P>
            Some builders put your pages on their own address, such as yourapp.base44.app{lovable ? " or yourapp.lovable.app" : ""},
            where you can&apos;t add DNS records. You prove that address with a tag on its home page instead. An admin does this once
            for the brand, and every {w.one} can use it.
          </P>
          <P>{PAGE_ADDRESS_WORDS.beta}</P>
          <Steps>
            <li>
              On any {w.own} <strong>Page &amp; widget</strong> tab, under <strong>{PAGE_ADDRESS_WORDS.title}</strong>, type the address
              and press <strong>{PAGE_ADDRESS_WORDS.add}</strong>.
            </li>
            <li>
              Press <strong>{PAGE_ADDRESS_WORDS.copyTag}</strong> and put the tag in the head of the home page at that address. In a
              builder, ask its AI chat to add the tag to the head of the page, for example in index.html. If that address sends visitors
              on to another page, such as a sign in page, put the tag in the head of every page.
            </li>
            <li>Publish, so the live page carries the tag.</li>
            <li>
              Press <strong>{PAGE_ADDRESS_WORDS.check}</strong>. Once the tag is found, the address says{" "}
              <strong>{PAGE_ADDRESS_WORDS.states.proven}</strong> and pages there can take sign-ups.
            </li>
          </Steps>
          <UL>
            <li>
              YouGrow reads only the page that address sends, and only to find the tag. It keeps none of the page&apos;s words.
            </li>
            <li>The tag only counts in the page&apos;s head, as it is sent before any script runs.</li>
            <li>
              We look for the tag once a week. Leave it in place: if it is missing two weeks running, pages there stop taking sign-ups
              until you put it back and check again.
            </li>
            <li>
              An address belongs to one brand: the first to prove it. A brand that adds a DNS record on the address&apos;s own domain
              takes it over, as that is the stronger proof: while another brand holds the address by its tag, turning on serving pages
              from that domain asks for the record. Removing an address stops sign-ups from pages there within a minute.
            </li>
          </UL>
          <Messages
            rows={[
              [PAGE_ADDRESS_WORDS.results.not_in_head, <>Move the tag into the head of the page, publish, then check again.</>],
              [PAGE_ADDRESS_WORDS.results.missing, <>The live page doesn&apos;t carry the tag yet. Publish after adding it.</>],
              [
                PAGE_ADDRESS_WORDS.results.unreachable,
                <>
                  Open the address in a browser. It must be published and open to anyone. If it takes you to your own domain,{" "}
                  <Open href="#domain">verify that domain</Open> instead.
                </>,
              ],
              [PAGE_ADDRESS_WORDS.results.taken, <>Someone else proved this address first. Ask whoever runs your YouGrow if it should be yours.</>],
              [
                PAGE_ADDRESS_WORDS.dropped.tag_gone,
                <>
                  Put the tag back in the head of the home page, or of every page if the home page sends visitors on, publish, then press
                  Check.
                </>,
              ],
            ]}
          />
        </>
      ) : null}

      <H2 id="test">Try it on your computer</H2>
      <P>
        Open your page from localhost or 127.0.0.1 and every sign-up is a test. To try a live page, add the test attribute:
        <code className="font-mono text-xs"> &lt;yg-waitlist key=&quot;ygp_...&quot; test&gt;</code>.
      </P>
      <UL>
        <li>A test never counts anywhere: not in your count, the leaderboard, People, journeys or exports.</li>
        <li>No person record, consent record or referral credit is made, and nothing goes to your email audience.</li>
        <li>Every test is confirmed at once, so the form shows its place and share link straight away.</li>
        <li>
          On {ideaWords ? "an idea" : "a launch"} that asks people to confirm, your team&apos;s own addresses also get the confirmation
          email, so you can see it and where its link goes. No one else is emailed.
        </li>
        <li>Each test is gone after a day.</li>
      </UL>

      <H2 id="style">Make it match your page</H2>
      <P>The form uses your page&apos;s font and colours. To change the rest, set these on the part or on your page:</P>
      <Code title="Your page's CSS">{STYLE}</Code>
      <P>
        You can also set --yg-button-radius, --yg-border, --yg-gap, --yg-field-bg and --yg-muted. The form, its button and its messages
        can be styled with the part names form, button, joined, error and note.
      </P>
      {looks ? (
        <P>
          Once you pick a look on <Open href="/help/brand-look">Brand › Look</Open>, the button takes its colours and corners. Anything
          your page sets here wins.
        </P>
      ) : null}

      <H2 id="replace">Replace the key</H2>
      <P>
        Press <strong>{PANEL_WORDS.replace}</strong> if a key ends up somewhere it shouldn&apos;t. Pages with the old key stop taking
        sign-ups within a minute, until you paste the new snippet.
      </P>

      <H2 id="messages">If the form shows a message</H2>
      <Messages
        rows={[
          [
            PAGE_REFUSALS.origin_not_verified,
            tagAddresses ? (
              <>Verify the page&apos;s domain, prove its address under {PAGE_ADDRESS_WORDS.title}, or use a page on one listed under Works on.</>
            ) : (
              <>Verify the page&apos;s domain, or use a page on one listed under Works on.</>
            ),
          ],
          [PAGE_REFUSALS.page_key_unknown, <>The key was replaced. Copy the snippet again.</>],
          [PAGE_REFUSALS.page_key_other_launch, <>The snippet came from another {w.one}. Copy it from this {w.own} tab.</>],
          [PAGE_REFUSALS.tests_off, <>Whoever runs your YouGrow needs to turn on SITES_TEST_SIGNUPS_ENABLED, or use a page on a verified domain.</>],
          [PAGE_REFUSALS.origin_missing, <>The page was opened from a file or a privacy tool hid its address. Serve it from a web address.</>],
          [PAGE_REFUSALS.too_many, <>The page sent too many requests. It works again after a minute.</>],
          [PAGE_REFUSALS.unknown_tenant, <>The brand is paused. Whoever runs your YouGrow can say why.</>],
          [PAGE_REFUSALS.unavailable, <>YouGrow had a problem. Try again in a minute.</>],
        ]}
      />

      <NextPage slug="waitlist-on-any-page" ideaWords={ideaWords} />
    </article>
  );
}
