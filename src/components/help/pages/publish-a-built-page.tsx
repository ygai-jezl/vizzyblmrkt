import { C, H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning } from "@/components/help/blocks";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { place } from "@/lib/nav/places";
import { ideaWord } from "@/lib/nav/terms";
import { addressError, builtError } from "@/lib/sites/built/cardState";
import { ADDRESS_ERRORS, BUILT_CARD_WORDS as W, BUILT_ERRORS } from "@/lib/sites/built/words";
import { BUILT_PAGE_LIMITS } from "@/lib/types/builtPage";
import { SITE_ADDRESS_MAX, SITE_ADDRESS_MIN, SITE_ADDRESSES_A_BRAND } from "@/lib/types/siteAddress";

/**
 * Publish a page you built (Work task 28, website builder 10, `publishesPages()`): the brand's
 * address, Preview, Publish, Versions and Take offline on Page from your editor. Every label and
 * message is quoted from src/lib/sites/built/words.ts. It renders in the browser too (the How to
 * drawer), so it imports only words and plain data.
 */
export default function PublishABuiltPageHelp({ ideaWords = isIdeaWordsEnabled() }: HelpBodyProps = {}) {
  const w = ideaWord(ideaWords);
  const sending = place("sending");
  return (
    <article>
      <H1>Publish a page you built</H1>
      <Lead>
        Your editor saved a page to YouGrow. Put it on the web at an address of your brand&apos;s own, with its waitlist working. Try it
        first with a preview, and go back to an earlier version whenever you like.
      </Lead>
      <Meta items={["About 5 minutes", "Admins publish, everyone on the team can look", "Again each time you change the page"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              A page saved from your editor, on the {w.own} <strong>Page &amp; widget</strong> tab under <strong>{W.title}</strong>
            </li>
            <li>
              Nothing in its checks marked <strong>{W.results.stops}</strong>
            </li>
            <li>
              Your privacy policy link in {sending.label} (<Open href="/help/email-sending">Email sending</Open>)
            </li>
          </>
        }
        unlocks={
          <>
            <li>A live page, with nothing to set up at a hosting company</li>
            <li>Sign ups that go straight to the {w.own} waitlist</li>
            <li>A way back: the last {BUILT_PAGE_LIMITS.versions} versions are kept</li>
          </>
        }
      />
      <P>
        Fernhill Plants built a page for its {w.one} Rare plant box in Claude Code and saved it. Its admin picks the name <C>fernhill</C>,
        sends the preview to a colleague, then publishes. The page is live at an address such as{" "}
        <C>https://fernhill.pages.example.com/rare-plant-box/</C>.
      </P>

      <H2 id="address">Pick your brand&apos;s address</H2>
      <P>You do this once. Every page your brand publishes from here goes under the same name.</P>
      <Steps>
        <li>
          Open the {w.one}, then its <strong>Page &amp; widget</strong> tab, and find <strong>{W.title}</strong>.
        </li>
        <li>
          Under <strong>{W.address}</strong>, keep the name YouGrow offers or type your own. Use {SITE_ADDRESS_MIN} to {SITE_ADDRESS_MAX} small
          letters, numbers and hyphens.
        </li>
        <li>
          Press <strong>{W.addressSave}</strong>.
        </li>
      </Steps>
      <UL>
        <li>The name stays your brand&apos;s, even after you change it. Nobody else can ever use it.</li>
        <li>
          To change it, press <strong>{W.addressChange}</strong>. The old address then sends visitors on to the new one. A brand can have{" "}
          {SITE_ADDRESSES_A_BRAND} names in all, the first one included.
        </li>
        <li>Some names are kept back, such as ones that read like a sign in page or a bank.</li>
      </UL>

      <H2 id="preview">Preview it</H2>
      <P>
        Press <strong>{W.preview}</strong>. YouGrow opens the draft at a private link that works for a day. Copy it under{" "}
        <strong>{W.previewLabel}</strong> to try the page on your phone or send it to a colleague.
      </P>
      <UL>
        <li>Anyone with the link can open the page, so send it only to people who may see it. Search engines are told to leave it out.</li>
        <li>Sign ups on a preview are tests. They&apos;re never counted, and they&apos;re gone after a day.</li>
        <li>
          Press <strong>{W.previewClose}</strong> to stop the link early. A preview of a newer draft replaces the one before.
        </li>
        <li>
          You can preview a page that isn&apos;t ready, such as one with no title. A page that asks for people&apos;s details itself, loads
          code from other sites or sends visitors away gets no preview: fix that first.
        </li>
      </UL>

      <H2 id="publish">Publish it</H2>
      <Steps>
        <li>
          Read the checks. When one is marked <strong>{W.results.stops}</strong>, copy the line under <strong>{W.askLabel}</strong> into your
          editor: it fixes the page and saves it again.
        </li>
        <li>
          Press <strong>{W.publish}</strong>. YouGrow says which address the page goes to, and which version it replaces.
        </li>
        <li>
          Press <strong>{W.publish}</strong> again. The checks run once more on the page as it is now, and it&apos;s live within a minute.
        </li>
        <li>
          Press <strong>{W.view}</strong> to see it as visitors do.
        </li>
      </Steps>
      <P>
        If the {w.own} status is Exploring, it moves to Testing. To change the page later, change it in your editor, save it again, then
        publish the new draft. Visitors see the live version until you do.
      </P>
      <Warning>
        A saved draft is never public by itself, and your editor&apos;s AI can&apos;t publish it. Only an admin can, here.
      </Warning>

      <H2 id="versions">Put an earlier version back</H2>
      <P>
        Each Publish makes a version. Open <strong>Versions</strong> to see them, and press <strong>{W.restore}</strong> beside the one you
        want. The same page goes live again as a new version, once the checks have run on it. Your draft stays as it is. YouGrow keeps the
        last {BUILT_PAGE_LIMITS.versions}.
      </P>

      <H2 id="offline">Take it offline</H2>
      <P>
        Press <strong>{W.offline}</strong>. Within a minute the address shows that there&apos;s no page there. Someone who has the page open
        already can still join until they close it. An open preview closes too. Nothing is deleted: publish the draft or restore a version to bring the page back. People who already joined
        stay on the waitlist.
      </P>
      <P>
        When something goes wrong on the way, the card says that the address hasn&apos;t caught up and shows <strong>{W.tryAgain}</strong>.
        YouGrow also looks again once a day by itself.
      </P>

      <H2 id="limits">What a published page can do</H2>
      <P>A page here runs on its own server, apart from YouGrow itself, with the same rules for every brand:</P>
      <UL>
        <li>Its own scripts, styles, fonts and pictures work. Ones from other sites don&apos;t load, so keep them in the page&apos;s folder.</li>
        <li>Sign ups go through YouGrow&apos;s waitlist only. A form that sends anywhere else does nothing.</li>
        <li>It can&apos;t show other sites inside it, and other sites can&apos;t show it inside theirs.</li>
        <li>It can&apos;t ask for the visitor&apos;s camera, microphone, place or payment details.</li>
        <li>
          Every page ends with a small <strong>Report this page</strong> line, for visitors who see something wrong.
        </li>
      </UL>

      <H2 id="results">See how it&apos;s doing</H2>
      <P>
        Paste the page&apos;s address under <strong>Your pages</strong> on the same tab. Its visits and sign ups then have a line of their own on
        the {w.own} Page card (<Open href="/help/page-visits">See how your page is doing</Open>).
      </P>

      <H2 id="reports">If someone reports the page</H2>
      <P>
        The people who run this copy of YouGrow read each report. When a page breaks the terms they take it down: visitors can&apos;t open it,
        its preview closes, and nobody can join until they put it back. The card then says so.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>
          The card shows a green <strong>Live version</strong> badge with the version&apos;s number.
        </li>
        <li>The address opens on your phone, with your waitlist on it.</li>
        <li>A sign up of your own shows on the {w.own} <strong>Signups</strong> tab.</li>
      </Checks>

      <H2 id="messages">If you see a message</H2>
      <Messages
        rows={[
          [addressError("taken"), <>Another brand picked it first. Add a word, such as your town or what you sell.</>],
          [ADDRESS_ERRORS.letters, <>Take out spaces, capitals, dots and accents.</>],
          [addressError("too_many"), <>Press {W.addressChange} and type one of your brand&apos;s earlier names.</>],
          [BUILT_ERRORS.checks_failed, <>Something changed since the page was saved, such as your privacy policy link or the page key. Read the checks, then save the page again.</>],
          [BUILT_ERRORS.draft_changed, <>A colleague or your editor saved a newer draft. Look it over, then publish that one.</>],
          [BUILT_ERRORS.publish_conflict, <>The card now shows what&apos;s live. Publish again if you still want to.</>],
          [builtError("version_not_found"), <>Restore a newer version, or save the page again from your editor.</>],
          [BUILT_ERRORS.behind, <>Press {W.tryAgain}. If it keeps saying so, tell whoever runs your copy of YouGrow.</>],
          [BUILT_ERRORS.taken_down, <>Ask the people who run your copy what to change.</>],
          [BUILT_ERRORS.busy, <>Your draft is still there. Press the button again.</>],
          [W.closed, <>Ask the people who run your copy of YouGrow to turn hosting on for your brand again.</>],
        ]}
      />

      <NextPage slug="publish-a-built-page" ideaWords={ideaWords} />
    </article>
  );
}
