import { C, H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { LOOK_PAGE_WORDS, NO_LOOK_YET, PAGE_LOOK_WORDS } from "@/lib/looks/words";
import { STUDIO_WORDS } from "@/lib/raise/docs/words";

/**
 * Your brand's look (Work task 21, SITES_LOOKS_ENABLED, src/lib/help/pages.ts): Brand › Look, the
 * six looks, how their colours are worked out, decks, the waitlist on your own pages, the two links
 * for developers and editors, and Vizzy. Every label and message is quoted from src/lib/looks/words.ts.
 * `ideaWords` names the next page, Launch and waitlist, as the drawer's shell does.
 */
export default function BrandLookHelp({ ideaWords = isIdeaWordsEnabled() }: HelpBodyProps = {}) {
  const W = LOOK_PAGE_WORDS;
  return (
    <article>
      <H1>Your brand&apos;s look</H1>
      <Lead>
        Pick one look for your pages and decks on Brand › Look. Each look is drawn in your colour and fonts, and works out its own text,
        link and button colours so they always read.
      </Lead>
      <Meta items={["About 2 minutes", "Admins pick it, everyone can see it", "Once per brand"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              Your colours in <Open href="/help/your-brand#colours">Brand › Colours</Open>
            </li>
            <li>
              Your fonts in <Open href="/help/your-brand#fonts">Brand › Fonts</Open> (optional)
            </li>
          </>
        }
        unlocks={
          <>
            <li>The waitlist on your own pages in your button colours and corners</li>
            <li>New decks that start in your look</li>
            <li>Two links that give a developer or your editor your look</li>
          </>
        }
      />

      <H2 id="pick">Pick your look</H2>
      <Steps>
        <li>
          Open <Open href="/admin/brand-kit/look">Brand › Look</Open>. Each card shows a sample waitlist drawn in that look, with your
          colour and fonts.
        </li>
        <li>
          Press <strong>{W.use}</strong> on the one you want. The card you picked says <strong>{W.yours}</strong>.
        </li>
      </Steps>
      <P>Only admins can change the look. Everyone on the team can open the page and see it.</P>

      <H2 id="looks">The six looks</H2>
      <UL>
        {Object.values(PAGE_LOOK_WORDS).map((l) => (
          <li key={l.label}>
            <strong>{l.label}</strong>: {l.line}
          </li>
        ))}
      </UL>

      <H2 id="colours">Your colours and type</H2>
      <P>
        Every look starts from your main colour and your heading and body fonts. Change them in Brand › Colours and Brand › Fonts, and
        every look follows. {W.contrast}
      </P>
      <P>
        With no colour in Brand › Colours, the looks use a blue. With no fonts, they use Inter. A look never changes your colours or
        fonts in Brand.
      </P>

      <H2 id="decks">Decks</H2>
      <P>
        Clean, Bold, Dark and Paper are deck looks too, marked <strong>{W.decksToo}</strong>. Pick one of them and new decks and fund
        copies start in it. Decks you already made keep their look.
      </P>
      <P>
        Showcase and Friendly are for pages only: pick one and new decks keep the deck look they had. Ticking{" "}
        <strong>{STUDIO_WORDS.lookMakeDefault}</strong> on a deck&apos;s Look panel makes that look your brand&apos;s look too. More on
        deck looks in <Open href="/help/investor-intros#looks">Investor intros</Open>.
      </P>

      <H2 id="your-pages">The waitlist on your own pages</H2>
      <P>
        The waitlist parts on your own pages take your look&apos;s button colours and corners. Anything your page sets wins: a page that
        sets <C>--yg-accent</C>, <C>--yg-accent-text</C>, <C>--yg-radius</C> or <C>--yg-button-radius</C> keeps its own. The steps
        are in <Open href="/help/waitlist-on-any-page#style">Put your waitlist on any page</Open>.
      </P>

      <H2 id="developers">For developers and your editor</H2>
      <P>
        Once you pick a look, <strong>{W.developers}</strong> on Brand › Look shows two links. Press <strong>{W.copy}</strong> beside
        either one.
      </P>
      <UL>
        <li>
          <strong>{W.cssLabel}</strong>: a CSS file of variables such as <C>--yg-accent</C>, <C>--yg-ink</C> and{" "}
          <C>--yg-heading-font</C>.
        </li>
        <li>
          <strong>{W.tokensLabel}</strong>: the same look as a design tokens file, in the Design Tokens Community Group format that design tools read.
        </li>
      </UL>
      <P>
        A page that links them changes when you change your look, within 5 minutes. The links name your fonts but never share the font
        files you uploaded, so a page that uses them loads your fonts itself. The full list is in the{" "}
        <Open href="/developers/page-components#look">developer docs</Open>.
      </P>

      <H2 id="vizzy">Ask Vizzy</H2>
      <P>
        Ask &quot;what&apos;s our look?&quot; or &quot;what is Friendly like?&quot;. Vizzy reads your look, the six looks and the
        links. It never changes your look: you pick it on Brand › Look.
      </P>

      <H2 id="messages">If you see a message</H2>
      <Messages
        rows={[
          [W.failed, <>Wait a moment and press {W.use} again.</>],
          [W.adminsOnly, <>Ask an admin on your team to pick it.</>],
          [W.pickFirst, <>Press {W.use} on a look. The links show straight away.</>],
          [W.noColour, <>Add your main colour in Brand › Colours.</>],
          [NO_LOOK_YET, <>Vizzy says this until someone picks a look on Brand › Look.</>],
        ]}
      />

      <NextPage slug="brand-look" ideaWords={ideaWords} />
    </article>
  );
}
