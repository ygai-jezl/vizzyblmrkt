import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning } from "@/components/help/blocks";
import { CAPTURE_WORDS, EDITOR_WORDS, FIELD_WORDS } from "@/lib/carousel/words";
import { ADDON_SAYS, KEEP_WORDS as K, SHOW_WORDS as W } from "@/lib/productScreens/words";
import type { HelpBodyProps } from "@/lib/help/pages";

/**
 * /help/show-vizzy-your-product (PRODUCT_SCREENS_ENABLED with CAROUSELS_ENABLED, Work task 90): taking
 * pictures of a product with the Chrome add-on, from a public link or from a file, what the add-on can
 * and can't see, and keeping or binning each. Every label is quoted from src/lib/productScreens/words.ts,
 * as the screens show them. Client safe: the How to drawer loads it.
 */
export default function ShowVizzyYourProductHelp({ ideaWords }: HelpBodyProps = {}) {
  return (
    <article>
      <H1>Show Vizzy your product</H1>
      <Lead>
        Put the real thing in your posts. Take pictures of your app, your shop or any page of your site, and keep only the ones you want. Vizzy
        uses them on your carousels.
      </Lead>
      <Meta items={["About 5 minutes", "Anyone on your team", "Uses no AI credits"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Chrome on a computer, for pages people sign in to see</li>
            <li>An account with made-up people in it, if your app shows customers&apos; details</li>
          </>
        }
        unlocks={
          <>
            <li>
              Slides that show your product (<Open href="/help/make-a-carousel">Make a carousel</Open>)
            </li>
            <li>Screenshots ready for every post after this one</li>
          </>
        }
      />

      <H2 id="open">Open it</H2>
      <P>
        Go to <Open href="/admin/brand-kit/screenshots">Brand › Screenshots</Open>. It&apos;s at the top. You also meet it when you{" "}
        <Open href="/help/connect-your-product#show">connect a product</Open>, and on a slide: press <strong>{FIELD_WORDS.choose}</strong>, then{" "}
        <strong>{W.title}</strong>.
      </P>

      <H2 id="addon">Take pictures with the Chrome add-on</H2>
      <P>Use this for the pages of your app that people sign in to see.</P>
      <Steps>
        <li>
          Beside <strong>{W.take}</strong>, press <strong>{W.add}</strong>, and add YouGrow there. You do this once.
        </li>
        <li>
          Go back to YouGrow and leave that tab open. It says <strong>{W.ready}</strong> when it&apos;s ready.
        </li>
        <li>
          In another tab, open a page of your product. Press the YouGrow button at the top of Chrome, then <strong>{ADDON_SAYS.take}</strong>.
        </li>
        <li>
          Do the same on any other page you want. Then press <strong>{ADDON_SAYS.see}</strong>.
        </li>
      </Steps>
      <P>
        Can&apos;t see the button? Press the puzzle piece at the top of Chrome, then pin YouGrow. If YouGrow offers{" "}
        <strong>{CAPTURE_WORDS.open}</strong> in place of the add-on, press that, and share the tab your app is in. It covers nothing, so look
        closely at what it shows.
      </P>

      <H2 id="sees">What the add-on can see</H2>
      <UL>
        <li>Only the page you&apos;re on when you press its button. It never knows which other pages you visit.</li>
        <li>It can&apos;t press, type or change anything on that page.</li>
        <li>
          Before it takes the picture, it covers the emails and phone numbers it finds, and any part of the page that comes from another site. When
          it can&apos;t tell, it covers. Then it takes the covers off again.
        </li>
        <li>The picture goes to your open YouGrow tab and nowhere else. YouGrow stores it only once you keep it.</li>
      </UL>
      <Warning>
        It can&apos;t tell a person&apos;s name from any other word, and it can&apos;t cover words inside a drawing, a chart or a photo. It can miss a
        short phone number when nothing on the page says it&apos;s one. Look at each picture before you keep it.
      </Warning>

      <H2 id="link">Paste a link</H2>
      <P>
        Use this for a page anyone can open, such as your prices. Paste its address under <strong>{W.link}</strong> and press{" "}
        <strong>{W.linkTake}</strong>. YouGrow opens the page itself and takes two pictures of it: as it looks on a computer, and on a phone. It
        takes about a minute.
      </P>
      <UL>
        <li>Nothing is covered on these, because anyone can already see the page.</li>
        <li>
          They wait for you to keep or bin them, and only people in your brand can open them. If nobody keeps one, YouGrow deletes it about a day
          later.
        </li>
        <li>It leaves out most cookie notices. If one shows, bin that picture and take it yourself with the add-on.</li>
        <li>It can&apos;t open a page that needs someone to sign in. Use the add-on for those.</li>
        <li>
          Don&apos;t see <strong>{W.link}</strong>? Your copy of YouGrow isn&apos;t set up to open links. Take the picture yourself.
        </li>
      </UL>

      <H2 id="upload">Upload some</H2>
      <P>
        Already have screenshots, or photos of what you sell? Press <strong>{W.uploadButton}</strong> and pick them. They can be PNG or JPG, up to
        8 MB each. Nothing is covered on these either.
      </P>

      <H2 id="keep">Keep or bin each one</H2>
      <Steps>
        <li>Look at each picture for a name, an email or a private number.</li>
        <li>Untick the ones you don&apos;t want. Those are binned, and never reach Brand.</li>
        <li>
          Say <strong>{K.shows.toLowerCase()}</strong> in a few words, on each one you keep. Vizzy goes by it when it picks a picture, and it&apos;s read
          out to people who can&apos;t see the slide.
        </li>
        <li>
          Tick <strong>{K.madeUp}</strong> when they are. Every slide that shows one then says so.
        </li>
        <li>
          Press the button underneath. It says how many you&apos;re keeping, such as <strong>{K.keep(3, 1)}</strong>.
        </li>
      </Steps>
      <P>
        The ones you took, captured or uploaded are only in that tab until you keep them, so keep them before you close it or go to another page.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>
          Your pictures are in <Open href="/admin/brand-kit/screenshots">Brand › Screenshots</Open>, each with a line saying what it shows.
        </li>
        <li>
          On a LinkedIn post, press <strong>{EDITOR_WORDS.make}</strong>, then <strong>{FIELD_WORDS.choose}</strong>. They&apos;re there to pick.
        </li>
        <li>No customer&apos;s name, email or private number shows on any of them.</li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [ADDON_SAYS.noPanel, `Press ${ADDON_SAYS.openYouGrow}, sign in if it asks, and go to Brand › Screenshots. Then go back to your product and press the YouGrow button again.`],
          [ADDON_SAYS.notAllowed, "Chrome keeps add-ons off its own pages and its store. For anything else that gives you this, take a screenshot with your computer and upload it."],
          [ADDON_SAYS.keepsMoving, "Close a video, a chat bubble or a banner that moves. If it still says this, press Capture a screen on a slide, or upload a screenshot."],
          [ADDON_SAYS.drawing, "You see this on a page with a chart or a drawing. Look at it closely in YouGrow, and bin it if it shows someone's details."],
          [ADDON_SAYS.failed, "If it happens twice on one page, take a screenshot with your computer and upload it."],
          [W.badLink, "Copy the address from the top of your browser. It has to start with https, and open without signing in."],
          [W.tooMany, "They go by themselves about a day after you asked for them, too."],
          [W.cantLook, `Press ${W.lookAgain}. If it says this again, check that you're online and still signed in.`],
          [K.notKept, "The picture is still there. If it keeps saying this, check that you're still signed in, and that it's a PNG or JPG of 8 MB or less."],
          [K.otherBrand, "Your browser is in one brand at a time, in every tab. Your pictures are still there, for the brand you took them for."],
          [K.cantOpen, "A picture from a link is deleted about a day after you asked for it, or someone in your brand has dealt with it already."],
        ]}
      />
      <P>
        Don&apos;t see <strong>{W.title}</strong> at all? It can be open to some brands before others. Ask whoever runs your copy of YouGrow.
      </P>

      <NextPage slug="show-vizzy-your-product" ideaWords={ideaWords} />
    </article>
  );
}
