import type { ReactNode } from "react";
import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { isIdeaStartEnabled, isSignupLinksEnabled } from "@/lib/auth/flags";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { ideaWord } from "@/lib/nav/terms";
import { place } from "@/lib/nav/places";
import { PAGE_LOOK_WORDS } from "@/lib/looks/words";
import { canvasLine, CHECK_WORDS, checkLine, PAGE_CARD_WORDS, PAGE_PICTURE_WORDS, SITE_CANVAS_WORDS, SITE_EDITOR_WORDS, SITE_PAGE_ERRORS, SITE_PAGE_WORDS, sitePageLine } from "@/lib/sites/words";
import { PAGE_PICTURE_LIMITS, PAGE_PICTURES_BUDGET } from "@/lib/sites/blocks/pictures";
import { isSitesCanvasEnabled, isSitesFullEditorEnabled, isVizzySitesEnabled } from "@/lib/sites/flags";
import { HIDEABLE_BLOCKS, type HideableKind } from "@/lib/sites/blocks/schema";
import { CARD_WORDS, EDITOR_WORDS, LOOK_REASONS, WAY_IN_WORDS } from "@/lib/sites/vizzy/words";
import { CREDIT_ACTIONS } from "@/lib/plans/credits";

/**
 * Make a page for your idea (Work task 23, SITES_EDITOR_ENABLED, src/lib/sites/pages): the Your page
 * card, the first draft, changing it in the editor (words, show and hide, the look, the size, Undo),
 * the checks, the team only preview, Publish, Versions and Restore, and what happens when a visitor
 * reports a page. Every label and message is quoted from src/lib/sites/words.ts,
 * as the screens show them; help.test.ts checks the quoted messages are still in the app.
 * With VIZZY_SITES_ENABLED (`vizzySites`, Work task 24), how to ask Vizzy to plan, write and change
 * the page, select a block in the editor and ask about it, Fix with Vizzy, Undo after Vizzy's
 * change, quoted from src/lib/sites/vizzy/words.ts, and what it costs.
 * With SITES_FULL_EDITOR_ENABLED (`sitesFullEditor`, Work task 25), every block and what it shows,
 * arranging the page (add, move, hide, remove, by mouse and by keyboard), the Leaderboard's and
 * Status check's rules, Tablet, page pictures (made smaller and stripped of their details, public,
 * described, copied from Images), the Image band, View a version, and their messages.
 * With SITES_CANVAS_ENABLED (`sitesCanvas`, Work task 25), the page canvas: where it opens, sizes,
 * zoom, the look, asking Vizzy about a block, comparing a plan's looks, Edit by hand and the way back.
 */
export default function MakeAPageHelp({
  ideaWords = isIdeaWordsEnabled(),
  vizzySites = isVizzySitesEnabled(),
  sitesFullEditor = isSitesFullEditorEnabled(),
  sitesCanvas = isSitesCanvasEnabled(),
  ideaStart = isIdeaStartEnabled(),
  signupLinks = isSignupLinksEnabled(),
}: HelpBodyProps = {}) {
  const full = sitesFullEditor;
  const W = SITE_EDITOR_WORDS;
  const C = SITE_CANVAS_WORDS;
  const w = ideaWord(ideaWords);
  const sending = place("sending");
  const credits = (id: string) => CREDIT_ACTIONS.find((a) => a.id === id)?.credits ?? 0;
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
          Press <strong>{SITE_PAGE_WORDS.make}</strong>. YouGrow writes the first draft and opens it in the editor.
        </li>
        <li>Change what you like, read the checks, open the preview, then publish.</li>
      </Steps>
      <P>
        Once the {w.one} has a page, the card shows <strong>{sitePageLine(SITE_PAGE_WORDS.live, { n: 1 })}</strong> or{" "}
        <strong>{SITE_PAGE_WORDS.notLive}</strong>, <strong>{SITE_PAGE_WORDS.draftChanged}</strong> when the draft differs from the live
        version, when the draft last saved (<strong>{sitePageLine(SITE_PAGE_WORDS.draftSavedAt, { when: "16:42" })}</strong>, in your own
        time), and the page&apos;s <strong>{SITE_PAGE_WORDS.address}</strong>. The draft saves by itself. <strong>{SITE_PAGE_WORDS.edit}</strong> opens the draft in the editor;{" "}
        <strong>{SITE_PAGE_WORDS.view}</strong> opens the live page. A link only list keeps its address private, so it gets no page.
      </P>

      <H2 id="draft">What the first draft says</H2>
      <UL>
        <li>
          <strong>Hero</strong>: the {w.own} heading, its product name above it when that is different, and its join button words. The
          line under the heading starts empty{ideaStart && signupLinks ? <>, or with the sentence you typed as you <Open href="/help/start-your-brand#idea">started your brand</Open></> : null}.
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

      {full ? (
        <>
          <H2 id="blocks">The blocks</H2>
          <P>
            A page has up to {HIDEABLE_BLOCKS.length + 3} blocks, each once. Hero, Waitlist and Footer are on every page; add any of the
            others from <strong>{W.addTitle}</strong>.
          </P>
          <UL>
            {(HIDEABLE_BLOCKS as readonly HideableKind[]).map((kind) => (
              <li key={kind}>
                <strong>{W.blocks[kind]}</strong>: {W.blockLines[kind]}
              </li>
            ))}
          </UL>
          <UL>
            <li>
              The Leaderboard shows the top referrers as your sign-up page does: a first name and an initial, and how many each brought
              in. It needs Show the referral leaderboard turned on in the {w.own} Settings, under Gamification, with a Leaderboard length
              above 0. Its rows are read each time the page is drawn and never kept in the draft or a version, and search leaves the block out. While
              the leaderboard is off, the editor still shows the block, empty, so you can move or remove it, and the page leaves it out.
            </li>
            <li>
              The Status check puts the status check on the page, open. The Waitlist then leaves out its own Check your status link, so
              the page has it once.
            </li>
            <li>
              How it works has two to four steps, and Benefits two to four items. In <strong>{W.fieldsTitle}</strong>,{" "}
              <strong>{W.addStep}</strong>, <strong>{sitePageLine(W.moveStepUp, { n: 2 })}</strong> and{" "}
              <strong>{sitePageLine(W.removeStep, { n: 2 })}</strong> keep them in that range, and so do the same buttons for benefits.
            </li>
          </UL>

          <H2 id="arrange">Arrange the page</H2>
          <Steps>
            <li>
              Press <strong>{SITE_PAGE_WORDS.edit}</strong>, then select a block: click it on the page, or pick it in{" "}
              <strong>{W.blocksTitle}</strong> beside the page.
            </li>
            <li>
              Use its bar: <strong>{W.moveUp}</strong>, <strong>{W.moveDown}</strong>, <strong>{W.hide}</strong> or{" "}
              <strong>{W.remove}</strong>. After a move the keyboard stays on the button you pressed.
            </li>
            <li>
              Or drag a block by its handle in <strong>{W.blocksTitle}</strong>, with the mouse or a finger. The list shows where it will
              go, and letting go moves it there.
            </li>
          </Steps>
          <UL>
            <li>
              <strong>{W.addTitle}</strong> lists the blocks the page doesn&apos;t have. A new one goes below the selected block, or above
              the Footer, with starting words in the page&apos;s language. It uses no AI and no credits, and the keyboard goes to its
              first field with those words selected: type to replace them, or press an arrow key to keep them. Count&apos;s line holds{" "}
              {"{count}"}, so there the keyboard goes after its words instead.
            </li>
            <li>
              <strong>{W.hide}</strong> keeps a block&apos;s words; <strong>{W.showBlock}</strong> beside it in{" "}
              <strong>{W.blocksTitle}</strong> brings it back. <strong>{W.remove}</strong> takes it off the page and back to{" "}
              <strong>{W.addTitle}</strong>. An empty Proof or FAQ isn&apos;t on the page: in <strong>{W.blocksTitle}</strong> it says{" "}
              <strong>{W.emptyBlock}</strong>, with <strong>{W.addQuote}</strong> or <strong>{W.addQuestion}</strong>, which takes you to its
              fields in <strong>{W.fieldsTitle}</strong>, and its <strong>{W.remove}</strong>.
            </li>
            <li>
              <strong>{W.undo}</strong> takes back each move, add, hide or remove, one at a time.
            </li>
            <li>The Hero is always first and the Footer always last. The Waitlist can move, but is always on.</li>
            <li>
              A screen reader hears each change, for example &quot;{W.moved(W.blocks.how_it_works, 4, 8, W.blocks.waitlist)}&quot;, and each
              Undo or Redo of one, for example &quot;{W.undoneSay} {W.backSay(W.blocks.faq)}&quot;. Escape lets the selected block go.
            </li>
          </UL>

          <H2 id="pictures">Add pictures</H2>
          <P>The Hero can have a picture under its button, and the Image band is one wide picture with a caption.</P>
          <Steps>
            <li>
              Press <strong>{SITE_PAGE_WORDS.edit}</strong>. In <strong>{W.fieldsTitle}</strong>, under the Hero or the Image band, press{" "}
              <strong>{W.choosePicture}</strong>.
            </li>
            <li>
              In <strong>{W.pickerPageTab}</strong>, pick one of your page pictures, or press <strong>{W.pickerUpload}</strong> to add one.
              Or open <strong>{W.pickerImagesTab}</strong> and press <strong>{W.pickerCopyShort}</strong> on one of your brand&apos;s images
              in YouGrow: it is made smaller and kept the same way as an upload.
            </li>
            <li>
              In <strong>{W.fields.pictureDescription}</strong>, say what the picture shows, then press <strong>{W.pickerUse}</strong>.
            </li>
          </Steps>
          <UL>
            <li>
              Before a picture leaves your device, your browser makes it smaller: at most 2,000 pixels wide, and under 900 KB when it can
              be. A photo is saved again, so it turns the right way up. Pictures with see-through parts keep them.
            </li>
            <li>
              PNG, JPG and WebP pictures that don&apos;t move. Each can be up to 4 MB and {PAGE_PICTURE_LIMITS.width.toLocaleString("en-GB")}{" "}
              pixels on each side, and a brand keeps up to {PAGE_PICTURE_LIMITS.count} page pictures.
            </li>
            <li>
              Every picture is kept without its details, such as where and when it was taken and the camera it came from, whichever tab it
              came from.
            </li>
            <li>
              Page pictures are public: anyone can see them on your page, and anyone with a picture&apos;s address can open it. Your
              images in YouGrow stay private. {W.pickerImagesTab} makes a public copy, and says so before you copy: &quot;{W.pickerPublic}&quot;
            </li>
            <li>
              The description is what people who can&apos;t see the picture hear or read instead. Leave it empty only when the picture is
              decoration. The checks give advice for a picture with no description.
            </li>
            <li>
              The Image band stays off the page until it has a picture; its caption is optional. Below the Hero, pictures load as visitors
              scroll to them.
            </li>
            <li>
              <strong>{W.pickerTakeOff}</strong> takes the picture off the block, and it stays in {W.pickerPageTab}.{" "}
              <strong>{W.undo}</strong> takes back a picture as it takes back any change.
            </li>
            <li>
              <strong>{W.pickerDeleteShort}</strong> in {W.pickerPageTab} deletes a picture from YouGrow. A picture in a draft can&apos;t be
              deleted until it&apos;s taken off, and one on a live page until you publish without it. An older version that had it shows
              without it. Browsers and caches that already saved a copy can keep showing it at its old address for up to a day, so
              check a picture before you publish it.
            </li>
            <li>
              The checks count pictures apart from the page, and give advice once a page&apos;s pictures come to more than{" "}
              {(PAGE_PICTURES_BUDGET / 1000).toLocaleString("en-GB")} KB.
            </li>
          </UL>
        </>
      ) : null}

      {vizzySites ? (
        <>
          <H2 id="vizzy">Ask Vizzy to write it</H2>
          <P>
            Vizzy can write the page for you from what your brand already knows. It writes a draft only, and it never publishes: you read
            the draft, change what you like and publish it yourself.
          </P>
          <Steps>
            <li>
              Press <strong>{WAY_IN_WORDS.button}</strong> on the {w.own} <strong>Page &amp; widget</strong> tab, beside{" "}
              <strong>{SITE_PAGE_WORDS.make}</strong>, or ask Vizzy in the chat, for example &quot;{WAY_IN_WORDS.ask("Acme Pro")}&quot;.
              The button shows until the {w.one} has a page.
            </li>
            <li>
              Vizzy answers with a plan: what each block will say and where it comes from, and up to three looks to pick from. A plan is
              free.
            </li>
            <li>
              Pick a look and press <strong>{CARD_WORDS.write}</strong>. To change something first, press{" "}
              <strong>{CARD_WORDS.changePlan}</strong>, finish the line in the chat box and send it: Vizzy writes with your note.
            </li>
            <li>
              Vizzy writes the draft and says how many checks are left to fix. Press <strong>{CARD_WORDS.open}</strong> to read it in the
              editor.
            </li>
          </Steps>
          <P>What Vizzy puts in each block, and what it never makes up:</P>
          <UL>
            <li>
              <strong>Hero</strong>: the offer in one line, from what the {w.one} says.
            </li>
            <li>
              <strong>Proof</strong>: only quotes it finds word for word in your knowledge, with the name written after them there.
              A quote with no name, or with a web address, an email address or a phone number, is left out, and so is one it
              can&apos;t find word for word. The page never says which file a quote came from. Proof stays hidden when there are
              none.
            </li>
            <li>
              <strong>FAQ</strong>: questions from your brand map that your knowledge or the {w.one} answers. With none answered yet,
              FAQ stays hidden.
            </li>
            <li>
              <strong>Waitlist</strong> and <strong>Count</strong>: a heading and a line written for the {w.one}, with the same form
              and count as the first draft.
            </li>
            <li>
              <strong>Footer</strong>: your brand&apos;s name, your privacy policy link and the reply address from your email
              settings, so check it is one you want on a public page.
            </li>
            <li>
              Every line Vizzy writes keeps to your house rules, uses only numbers your sources have, and has no web address and no
              quote of its own. A line that doesn&apos;t keeps the page&apos;s starting words.
            </li>
          </UL>
          <P>
            The looks: your brand&apos;s look first (<strong>{LOOK_REASONS.yours}</strong>), or Clean when you haven&apos;t picked one
            (<strong>{LOOK_REASONS.clean}</strong>), then two that suit your kind of business, from your brand map. Each one passes the
            readable check in your colours. When none does, Vizzy says so: change your colours on Brand kit, then ask again.
          </P>

          <H2 id="vizzy-change">Ask Vizzy to change it</H2>
          <UL>
            <li>
              Ask Vizzy to rewrite one block, for example &quot;Make the hero shorter&quot;. It changes that block in the draft and
              nothing else. To take a line out, clear it in the editor.
            </li>
            <li>Ask for another look, for example &quot;Use the Friendly look&quot;. The words stay as they are.</li>
            <li>
              If the {w.one} has a draft that isn&apos;t published, the plan says so and the button reads{" "}
              <strong>{CARD_WORDS.replace}</strong>. Writing replaces that draft; a live page stays as it is.
            </li>
            <li>
              A block hidden on your page stays hidden when Vizzy writes. The plan says it stays hidden. Where Vizzy has words for
              it, it still writes them, so they&apos;re ready when you show it. Count also follows the idea&apos;s setting for
              showing counts.
            </li>
            <li>
              When you have the editor open as Vizzy changes the draft, the editor shows the change if you had nothing waiting to
              save, and <strong>{SITE_EDITOR_WORDS.undo}</strong> brings back your words from before it. If you had, or Publish or
              Restore is open, it asks you to reload the page first, and Publish won&apos;t go ahead with a draft you haven&apos;t seen.
            </li>
          </UL>
          <P>Or ask about one block from the editor:</P>
          <Steps>
            <li>
              Select the block: click it on the page, move into its words with the keyboard, or pick it in{" "}
              <strong>{SITE_EDITOR_WORDS.blocksTitle}</strong> beside the page. Escape lets it go.
            </li>
            <li>
              Press <strong>{EDITOR_WORDS.askButton}</strong>, say what should change, and press <strong>{EDITOR_WORDS.ask}</strong>.
            </li>
            <li>
              The editor saves your changes first, then asks in the Vizzy panel, which opens. Keep editing while Vizzy works; only that
              block changes.
            </li>
          </Steps>
          <UL>
            <li>
              If you typed in the page while Vizzy worked, your words win: Vizzy saves nothing and says so. Ask again to change the
              block as it is now.
            </li>
            <li>
              On a check that names a field with a dash as punctuation or a phrase that reads as written by AI, press{" "}
              <strong>{EDITOR_WORDS.fix}</strong> to ask the same way. A quote in Proof has no such button: Vizzy keeps quotes word
              for word, so edit or remove it yourself.
            </li>
            {full ? (
              <li>
                Vizzy writes and changes the blocks a first draft has: Hero, Waitlist, Count, Proof, FAQ and Footer. The blocks you add
                are yours to write. A whole draft from Vizzy keeps your order, the blocks you added and the ones you took off.
              </li>
            ) : null}
          </UL>
          <P>
            What it costs, in AI credits: a plan and a new look are free, a whole draft is {credits("vizzy_build")}, and one block is{" "}
            {credits("page_block_change")}. Vizzy writing pages is part of some plans (
            <Open href="/help/plan-and-usage">Plan and usage</Open>); without it, Vizzy says so and {SITE_PAGE_WORDS.make} still works,
            free. Only admins can ask Vizzy to write or change a page. Vizzy writes a limited number of drafts an hour for each brand,
            so if it says to wait, ask again a little later.
          </P>
        </>
      ) : null}

      {sitesCanvas ? (
        <>
          <H2 id="canvas">See it on the canvas</H2>
          <P>
            The canvas shows the draft at full size in the main pane, with the Vizzy panel beside it. Press{" "}
            <strong>{C.open}</strong> on the Your page card of the {w.own} <strong>Page &amp; widget</strong> tab, or beside{" "}
            <strong>{SITE_PAGE_WORDS.edit}</strong> on the page
            {vizzySites ? <>, or on the card Vizzy shows once it has written or changed the page</> : null}.
          </P>
          <UL>
            <li>
              <strong>{W.desktop}</strong>, <strong>{W.tablet}</strong> and <strong>{W.phone}</strong> draw the page at that size.{" "}
              <strong>{C.zoomOut}</strong> and <strong>{C.zoomIn}</strong> under the page change the zoom, and <strong>{C.fit}</strong>{" "}
              fits the page to the pane again.
            </li>
            <li>
              <strong>{C.look}</strong> changes the page&apos;s look, as <strong>{W.look}</strong> does in the editor. It saves by itself,
              and the saved line beside it says when.
            </li>
            {vizzySites ? (
              <li>
                Click a block and ask Vizzy about it on its bar. Vizzy&apos;s changes show on the canvas as they land, with the line{" "}
                <strong>{C.adopted}</strong>
              </li>
            ) : null}
            {vizzySites ? (
              <li>
                On Vizzy&apos;s plan, <strong>{C.openLooks}</strong> shows each look it offers at full size, with your page&apos;s words
                before Vizzy writes. A look you pick there is picked on the plan too. Press <strong>{CARD_WORDS.write}</strong> on the
                plan, and once Vizzy has written, the canvas shows the draft.
              </li>
            ) : null}
            <li>
              <strong>{C.editByHand}</strong> opens the editor, to change words yourself. <strong>{SITE_PAGE_WORDS.preview}</strong> and{" "}
              <strong>{SITE_PAGE_WORDS.publish}</strong> work as they do on the page.
            </li>
            <li>The canvas is a preview, so its form and links don&apos;t work there. To try the form, use Preview.</li>
            <li>Press ✕ or Escape to go back to where you opened it.</li>
          </UL>
          {vizzySites ? (
            <Messages
              rows={[
                [canvasLine(C.byHand, { block: "How it works" }), <>Vizzy writes only some blocks. Change this one with {C.editByHand}.</>],
                [C.waiting, <>Vizzy changed the draft while your look change was still saving. Reload to see both.</>],
              ]}
            />
          ) : null}
        </>
      ) : null}

      <H2 id="edit">Change the words</H2>
      <Steps>
        <li>
          Press <strong>{SITE_PAGE_WORDS.edit}</strong>.
        </li>
        <li>
          Click any words on the page and type. Or use <strong>{SITE_EDITOR_WORDS.fieldsTitle}</strong> beside the page, which has every
          field with its name, so you can change the whole page with the keyboard alone.
        </li>
        <li>
          Press <strong>{SITE_EDITOR_WORDS.done}</strong> when you finish.
        </li>
      </Steps>
      <UL>
        <li>Everything is plain text. Pasted text arrives without its formatting, and Enter starts a new line only in the longer fields.</li>
        <li>Each field has a most it takes. Near it, the field shows how many characters you have used.</li>
        <li>
          Changes save as you go: the editor says <strong>{SITE_EDITOR_WORDS.waiting}</strong>, <strong>{SITE_EDITOR_WORDS.saving}</strong>{" "}
          and <strong>{SITE_EDITOR_WORDS.saved}</strong>. They stay in the draft, and visitors see none of them until you publish. If you
          close the page before a change has saved, your browser asks first.
        </li>
        <li>
          <strong>{SITE_EDITOR_WORDS.undo}</strong>, or Ctrl or Cmd Z, takes back your last change; <strong>{SITE_EDITOR_WORDS.redo}</strong>,
          or Shift with Ctrl or Cmd Z, puts it back. Undo remembers what you changed since you opened the page.
        </li>
        <li>
          {full ? (
            <>
              <strong>{W.desktop}</strong>, <strong>{W.tablet}</strong> and <strong>{W.phone}</strong> show the page at each size. Tablet
              is 768 pixels wide, where Showcase shows one column.
            </>
          ) : (
            <>
              <strong>{SITE_EDITOR_WORDS.desktop}</strong> and <strong>{SITE_EDITOR_WORDS.phone}</strong> show the page at each size.
            </>
          )}
        </li>
        <li>
          The form shows as visitors see it but doesn&apos;t work in the editor. Try it in <strong>{SITE_PAGE_WORDS.preview}</strong>.
        </li>
        <li>The Contact field in the footer takes an email address or an address that starts with https://.</li>
      </UL>

      <H2 id="show-hide">Show or hide a block</H2>
      <P>
        {full ? <>Every block but the Hero, Waitlist and Footer has</> : <>Count, Proof and FAQ each have</>}{" "}
        <strong>{SITE_EDITOR_WORDS.show}</strong> in <strong>{SITE_EDITOR_WORDS.fieldsTitle}</strong>. Untick it and the block leaves the
        page; tick it to bring it back with what it said. Hero, Waitlist and Footer always show.
      </P>
      <UL>
        <li>
          <strong>{SITE_EDITOR_WORDS.addQuote}</strong> adds a quote to Proof, up to three, each with a name and where they&apos;re from.
        </li>
        <li>
          <strong>{SITE_EDITOR_WORDS.addQuestion}</strong> adds a question to FAQ, up to eight, each with its answer.
        </li>
        <li>An empty quote or question stays off the page, and so does Proof or FAQ with nothing in it.</li>
        <li>
          The Count line keeps <strong>{"{count}"}</strong> where the number goes. It shows once someone has joined, unless the {w.one}{" "}
          hides its counts.
        </li>
      </UL>

      <H2 id="look">Pick a look</H2>
      <P>
        <strong>{SITE_EDITOR_WORDS.look}</strong> beside the page shows the six looks in your colours and fonts:{" "}
        {Object.values(PAGE_LOOK_WORDS)
          .map((l) => l.label)
          .join(", ")}
        . Each lays the page out its own way, so Showcase sets the top and the form side by side on a wide screen, and Friendly puts each
        block on its own card. The page keeps the look you pick here; your brand&apos;s look stays as it is (
        <Open href="/help/brand-look">Your brand&apos;s look</Open>).
      </P>

      <H2 id="someone-else">When someone else changed the draft</H2>
      <P>
        Two people can open the same draft. If one saves while the other has it open, the second one&apos;s editor says{" "}
        <strong>{SITE_EDITOR_WORDS.conflict}</strong> and stops saving, so nobody&apos;s changes are written over. Press{" "}
        <strong>{SITE_EDITOR_WORDS.reload}</strong> to see the draft as it is now, then make your change again. The same happens when
        someone publishes or restores a version while you have the page open, and Publish and Restore check it too: neither goes ahead
        with a draft you haven&apos;t seen.
      </P>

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
          ...(full
            ? ([
                [CHECK_WORDS.leaderboardOff, <>Advice. The block stays off the page until the leaderboard is on.</>],
                [checkLine(CHECK_WORDS.pictureDescription, { field: "The Image band's picture" }), <>Advice. Press {W.changePicture} and fill in {W.fields.pictureDescription}.</>],
                [checkLine(CHECK_WORDS.pictureWeight, { page: "96", pictures: "1,380" }), <>Advice. Upload a smaller copy of the picture, or use fewer pictures.</>],
                [checkLine(CHECK_WORDS.pictureGone, { field: "The Image band's picture" }), <>Advice. Someone deleted it from {W.pickerPageTab}, or an Undo or Restore brought it back. Press {W.choosePicture} to pick another, or {W.pickerTakeOff}.</>],
                [checkLine(CHECK_WORDS.weightWithPictures, { page: "96", pictures: "420" }), <>Advice. The words and blocks are heavy on their own, pictures aside. Shorten the longest answers or quotes.</>],
              ] as Array<[string, ReactNode]>)
            : []),
        ]}
      />
      <P>
        Two more checks name what they found. One says some text doesn&apos;t read clearly on its background and stops Publish: pick
        another look. The other names a field with a dash as punctuation or a phrase that reads as written by AI: reword it when you
        can. On a quote, edit or remove it yourself, since quotes stay word for word.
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
      {full ? (
        <P>
          Press <strong>{W.view}</strong> on any version to look at it in place of the draft. A line at the top says which version and
          when, for example &quot;{W.viewingLine(2, "10 Dec", true)}&quot; Press <strong>{SITE_PAGE_WORDS.restore}</strong> there to put it
          back, or <strong>{W.backToDraft}</strong> to return to the draft just as you left it. If pictures in it were deleted since,
          Restore says so first. Everyone on the team can look at a version.
        </P>
      ) : null}
      <P>Only admins can make, change, publish or restore a page. Everyone else on the team can open the draft, its checks and the preview.</P>

      <H2 id="reports">If someone reports the page</H2>
      <P>
        Every page YouGrow hosts has <strong>Report this page</strong> in its footer. A visitor picks what is wrong and can say what they
        saw. The people who run this copy of YouGrow read the reports. When a page breaks the terms they take it down: its address then
        says the page isn&apos;t available, nobody can join from it, and your card says so.
      </P>
      <P>
        Only they can put it back. Until then Publish and Restore stay off, and deleting the idea and making it again doesn&apos;t bring
        the page back. If you think it came down by mistake, ask whoever runs your YouGrow.
      </P>

      <H2 id="messages">If you see a message</H2>
      <Messages
        rows={[
          [SITE_PAGE_WORDS.takenDown, <>Ask whoever runs your YouGrow why, and what to change.</>],
          [SITE_EDITOR_WORDS.conflict, <>Press {SITE_EDITOR_WORDS.reload}, then make your change again.</>],
          [SITE_EDITOR_WORDS.failed, <>Keep going: the next change saves everything. If it keeps happening, check your connection.</>],
          [SITE_EDITOR_WORDS.invalid, <>Fix the field marked in {SITE_EDITOR_WORDS.fieldsTitle}; it says what it needs.</>],
          [SITE_EDITOR_WORDS.linkProblem, <>The Contact field takes an email address or an https address, nothing else.</>],
          [SITE_EDITOR_WORDS.countProblem, <>Put {"{count}"} back in the Count line.</>],
          [SITE_EDITOR_WORDS.publishWaits, <>Wait a moment for {SITE_EDITOR_WORDS.saved}, then publish.</>],
          [SITE_PAGE_ERRORS.checks_failed, <>Fix each check marked {SITE_PAGE_WORDS.stops}, then publish.</>],
          [SITE_PAGE_ERRORS.publish_conflict, <>Someone on your team published while you had the page open. Reload it.</>],
          [SITE_PAGE_ERRORS.already_live, <>Nothing to do. Reload to see the list.</>],
          [SITE_PAGE_ERRORS.version_not_found, <>Reload the page.</>],
          [SITE_PAGE_ERRORS.link_only, <>Nothing to do. Share the list by its link.</>],
          [SITE_PAGE_ERRORS.taken_down, <>See If someone reports the page, above.</>],
          [SITE_PAGE_ERRORS.forbidden, <>Ask an admin on your team.</>],
          [SITE_PAGE_ERRORS.failed, <>Try again in a minute. If it keeps happening, whoever runs your YouGrow can look at the logs.</>],
          ...(full
            ? ([
                [W.leaderboardNone, <>Turn it on, then open the page again to add the Leaderboard.</>],
                [W.noPicture, <>Press {W.choosePicture} under the Image band in {W.fieldsTitle}.</>],
                [PAGE_PICTURE_WORDS.tooLarge, <>Save a smaller copy and upload that.</>],
                [W.pickerTooBig, <>Save a smaller copy and upload that.</>],
                [PAGE_PICTURE_WORDS.badType, <>Save it as PNG, JPG or WebP. HEIC photos from a phone need saving as JPG first.</>],
                [W.pickerCantRead, <>Open the picture on your device and save it again as PNG, JPG or WebP.</>],
                [PAGE_PICTURE_WORDS.cantRead, <>Save one frame as a still picture, then upload that.</>],
                [PAGE_PICTURE_WORDS.badSize, <>Save a smaller copy and upload that.</>],
                [PAGE_PICTURE_WORDS.limit, <>Delete a picture you no longer use in {W.pickerPageTab}.</>],
                [PAGE_PICTURE_WORDS.failed, <>Try again in a minute.</>],
                [PAGE_PICTURE_WORDS.inUse, <>Take it off every block that has it. If the live page shows it, publish without it too. Then delete it.</>],
                [PAGE_PICTURE_WORDS.inUseOn("Fernhill Sensor"), <>Every idea&apos;s page shares the brand&apos;s pictures. Open that idea&apos;s page, take the picture off, and publish without it if the live page shows it. Then delete it.</>],
                [PAGE_PICTURE_WORDS.deleteFailed, <>The picture may already have stopped showing. Try again in a minute to finish deleting it, and don&apos;t put it on a page meanwhile.</>],
                [W.pickerListFailed, <>Press {W.pickerRetry}, or show {W.pickerPageTab} again. An upload or copy tries again too.</>],
                [W.pickerSaveFirst, <>Fix any field the panel marks, or check your connection, and wait for the draft to save. Then press {W.pickerDeleteShort} again.</>],
                [W.pickerNotFound, <>If you changed brand in another tab, change back to the brand this page belongs to first. Reload shows the picture list as it is now.</>],
                [PAGE_PICTURE_WORDS.imageGone, <>Someone may have deleted it from Images, or the read failed. Try again, copy another, or upload the picture yourself.</>],
                [W.pickerWait, <>The picker is still uploading, copying or deleting a picture. Pick the file again once that&apos;s done.</>],
                [W.pictureGone, <>Press {W.choosePicture} to pick another, or {W.pickerTakeOff} there to leave the block without one.</>],
                [W.pickerFailed, <>Check your connection, then try again.</>],
                [W.viewFailed, <>Check your connection, then press {W.view} again.</>],
                [W.restoreGone(1), <>Restore goes ahead without it. Afterwards, choose another picture for that block if you want one.</>],
              ] as Array<[string, ReactNode]>)
            : []),
          ...(vizzySites
            ? ([
                [EDITOR_WORDS.adopted, <>Nothing to do, unless you want your words back: press {SITE_EDITOR_WORDS.undo}.</>],
                [EDITOR_WORDS.waiting, <>Reload the page to see Vizzy&apos;s change, then make again any change of yours it doesn&apos;t show.</>],
                [CARD_WORDS.replaceNote, <>Publish the draft first to keep it as a version, or press {CARD_WORDS.replace}.</>],
                [EDITOR_WORDS.notSaved.failed, <>Check your connection, then press {EDITOR_WORDS.ask} again.</>],
                [EDITOR_WORDS.notSaved.invalid, <>The field says what it needs. Fix it, then ask.</>],
                [EDITOR_WORDS.notSaved.conflict, <>Press {SITE_EDITOR_WORDS.reload}, then ask again about the block as it is now.</>],
              ] as Array<[string, ReactNode]>)
            : []),
        ]}
      />

      <NextPage slug="make-a-page" ideaWords={ideaWords} />
    </article>
  );
}
