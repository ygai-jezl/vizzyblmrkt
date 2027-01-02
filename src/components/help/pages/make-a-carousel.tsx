import { H1, H2, Lead, P, Pairs, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { isBrandSkillsWritersEnabled } from "@/lib/brandSkills/flags";
import { KINDS } from "@/lib/carousel/edit";
import { CAROUSEL_LIMITS as L } from "@/lib/carousel/types";
import { ASK_WORDS, CAPTURE_WORDS, CHECK_WORDS, CHOOSE_WORDS, CROP_WORDS, EDITOR_WORDS as W, FIELD_WORDS, FILE_WORDS, KIND_WORDS, OWN_POST_WORDS, SCREENSHOT_WORDS } from "@/lib/carousel/words";
import { isShowProductOn } from "@/lib/productScreens/flags";
import { SHOW_WORDS } from "@/lib/productScreens/words";
import { OWN_POST } from "@/lib/content/create/ownPost";
import { CURRENT_CREDIT_TABLE as COSTS } from "@/lib/plans/credits";
import type { HelpBodyProps } from "@/lib/help/pages";

/**
 * /help/make-a-carousel (CAROUSELS_ENABLED, Work task 90): a LinkedIn post of its own, its slides,
 * the pictures on them and what may show of those, the checks, and taking the files to LinkedIn. With
 * BRAND_SKILLS_WRITERS_ENABLED (`skillsWriters`), that its words follow the brand's skills, and while
 * a brand can show Vizzy its product (`showProduct`), the quicker ways to take a picture of it.
 * Every label is quoted from src/lib/carousel/words.ts, as the screens show them. Client safe: the
 * How to drawer loads it.
 */
export default function MakeACarouselHelp({ ideaWords, skillsWriters = isBrandSkillsWritersEnabled(), showProduct = isShowProductOn() }: HelpBodyProps = {}) {
  return (
    <article>
      <H1>Make a carousel</H1>
      <Lead>
        Give a LinkedIn post slides people swipe through, with screens of your product or photos of what you sell. They&apos;re drawn in your
        brand&apos;s own colours and fonts.
      </Lead>
      <Meta items={["About 20 minutes for your first one", "Anyone on your team", "Making it by hand uses no AI credits"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              Your colours, fonts and logo (<Open href="/help/your-brand">Your brand</Open>)
            </li>
            <li>A LinkedIn post to put it on, or a programme to start one in</li>
            <li>One thing to say, and a screen or a photo that shows it</li>
          </>
        }
        unlocks={
          <>
            <li>A PDF that LinkedIn shows as a carousel</li>
            <li>Every slide as a picture, for anywhere else</li>
          </>
        }
      />

      <H2 id="start">Start one</H2>
      <Steps>
        <li>
          Open your programme, then <strong>Drafts</strong>, and open a workflow that has a LinkedIn post. To start with the post itself, press{" "}
          <strong>+ New workflow</strong> and pick <strong>{OWN_POST}</strong> as the <strong>Hub channel</strong>. You get that one post and
          nothing round it. Press <strong>{OWN_POST_WORDS.generate}</strong> to have it written, which uses AI credits.
        </li>
        <li>
          Click the post. Under <strong>{W.card}</strong>, press <strong>{W.make}</strong>.
        </li>
        <li>
          Type <strong>{W.name}</strong> at the top. LinkedIn shows it on the carousel.
        </li>
      </Steps>
      <P>
        Your slides save by themselves as you work, and <strong>{W.undo}</strong> takes back any change. A carousel can have up to {L.slides} slides.
        If the post was approved, changing a slide means it needs approving again.
      </P>

      <H2 id="vizzy">Have Vizzy make it</H2>
      <P>
        Ask in the Vizzy panel, such as: make a carousel for this post, and show how an order comes in. Vizzy writes the slides from the
        post&apos;s words, in your brand&apos;s voice, and uses only figures the post or your brand&apos;s facts say. It picks the part of your
        screenshots that shows each point, covers people&apos;s details, looks at every slide as it will be drawn, and puts right what it can.
        It takes a minute or two.
      </P>
      <UL>
        <li>
          You get a draft on the post. Vizzy never approves, schedules or posts it, and it leaves a post alone once someone has approved it.
        </li>
        <li>
          In the chat you can ask for one change at a time: a slide&apos;s words, what it shows, a new slide, or one moved or taken out.
        </li>
        <li>
          On the slide itself, type what should change under <strong>{ASK_WORDS.title}</strong> and press <strong>{ASK_WORDS.ask}</strong>. Only
          that slide changes, and <strong>{W.undo}</strong> takes it back. When something came off it, such as another picture, Vizzy says so.
        </li>
        <li>
          Press <strong>{ASK_WORDS.suggest}</strong> beside a screenshot to have Vizzy pick the part that shows what the slide says.
        </li>
        <li>
          When no part of a screenshot shows what a slide says, Vizzy leaves the picture out and tells you which slide. It doesn&apos;t pick a part
          that is mostly people&apos;s names or details. If those are made up, tick <strong>{SCREENSHOT_WORDS.madeUp}</strong> on the screenshot, and ask again.
        </li>
        <li>
          The words follow your <Open href="/help/your-brand#voice">brand voice</Open>, then the tone, do&apos;s and don&apos;ts in{" "}
          <Open href="/admin/brand-kit/guidelines">Brand › Guidelines</Open>. Your colours, fonts and logo come from Brand too.
          {skillsWriters ? (
            <>
              {" "}
              A <Open href="/help/skills#writers">skill</Open> that is on, ticked for Posts and right for this carousel is followed as well. Vizzy
              names it in the chat, and so does the post, under <strong>{W.card}</strong>.
            </>
          ) : null}
        </li>
        <li>Vizzy can&apos;t see everything a person can. Look at each slide for a name, an email or a private number before you use it.</li>
      </UL>
      <P>
        A whole carousel costs {COSTS.vizzy_build} AI credits and a changed slide {COSTS.carousel_change}. Moving a slide or taking one out is free, and so
        is everything you do by hand. Your screenshots are where most of it comes from, so add a few in{" "}
        <Open href="/admin/brand-kit/screenshots">Brand › Screenshots</Open> first.
      </P>

      <H2 id="slides">Write the slides</H2>
      <P>
        Pick what kind a slide is and fill in its words. YouGrow places them, chooses their size and breaks the lines, so there is nothing to
        line up. You see the slide change as you type.
      </P>
      <Pairs head={["Kind of slide", "What it's for"]} rows={KINDS.map((kind) => [KIND_WORDS[kind].name, KIND_WORDS[kind].about])} />
      <UL>
        <li>
          {FIELD_WORDS.headlineHint} They come out in your accent colour, which you set in <Open href="/admin/brand-kit/image-style">Brand › Image style</Open>.
        </li>
        <li>
          Looking through the kinds of slide loses nothing. Go back to the one you had, and your words are there.
        </li>
        <li>
          Under <strong>{FIELD_WORDS.extras}</strong> you can make one slide light or dark, change its corner, and say what its pictures show.
        </li>
        <li>
          On a slide of numbers, <strong>{FIELD_WORDS.source}</strong> isn&apos;t drawn. It is there for whoever checks the number.
        </li>
      </UL>

      <H2 id="pictures">Add your pictures</H2>
      <Steps>
        <li>
          Press <strong>{FIELD_WORDS.choose}</strong>, and pick one from <strong>{CHOOSE_WORDS.screenshots}</strong> or{" "}
          <strong>{CHOOSE_WORDS.graphics}</strong>. To bring a new one, press <strong>{CHOOSE_WORDS.add}</strong>.
        </li>
        <li>
          Or press <strong>{CAPTURE_WORDS.open}</strong> on a computer. Your browser asks which tab or window to show. Open the page you want
          there, come back, and press <strong>{CAPTURE_WORDS.take}</strong>. Only that one picture is kept.
        </li>
        {showProduct ? (
          <li>
            Or press <strong>{SHOW_WORDS.title}</strong> to take several at once, from your app or from a link. See{" "}
            <Open href="/help/show-vizzy-your-product">Show Vizzy your product</Open>.
          </li>
        ) : null}
        <li>
          Fill in <strong>{SCREENSHOT_WORDS.shows}</strong> in one sentence. It is read out to people who can&apos;t see the slide.
        </li>
        <li>
          Tick <strong>{SCREENSHOT_WORDS.madeUp}</strong> when they are. Every slide that shows the picture then says so.
        </li>
      </Steps>
      <P>
        A screenshot you add is kept in <Open href="/admin/brand-kit/screenshots">Brand › Screenshots</Open>, and only people in your brand can open
        it. A photo works as well as a screen: the loaf, the room, the finished job.
      </P>

      <H2 id="crop">Show the part that matters</H2>
      <P>A whole screen is too small to read on a phone, so show one part of it.</P>
      <UL>
        <li>
          Drag the blue box, or its sides. A side you let go of moves to the nearest gap, so it doesn&apos;t cut through a word. The arrow keys
          move a side one step at a time, and ten with Shift.
        </li>
        <li>
          Turn on <strong>{CROP_WORDS.ringOne}</strong> to draw a line round the one thing to look at.
        </li>
        <li>
          Press <strong>{CROP_WORDS.coverNames}</strong> and drag across a name, an email or a private number. It is covered on every slide of
          this carousel that shows the picture. It isn&apos;t covered in Brand, or in another carousel.
        </li>
        <li>
          Press <strong>{CROP_WORDS.larger}</strong> when you need to see more.
        </li>
      </UL>

      <H2 id="checks">Read the checks</H2>
      <P>
        Under each slide, <strong>{CHECK_WORDS.title}</strong> says what is left to do and what would make it better. A dot marks a slide that
        isn&apos;t finished. You can&apos;t download a carousel until every slide is finished. The rest is advice, and yours to take or leave.
      </P>
      <UL>
        <li>{CHECK_WORDS.advice.tiny_picture}</li>
        <li>{CHECK_WORDS.advice.tiny_words}</li>
        <li>{CHECK_WORDS.cutThrough}</li>
        <li>{CHECK_WORDS.advice.low_ring}</li>
        <li>{CHECK_WORDS.advice.to_fill_in}</li>
      </UL>
      <P>
        When a slide has none of these, it says that it reads on a phone, and whether anything on it is cut off. It says that it{" "}
        <strong>should</strong> read on a phone when a picture&apos;s file doesn&apos;t say how sharp the screen was. Then look at the slide on
        your own phone.
      </P>

      <H2 id="post">Put it on LinkedIn</H2>
      <Steps>
        <li>
          Press <strong>{FILE_WORDS.preview}</strong> to see the post and its slides as people will meet them.
        </li>
        <li>
          Press <strong>{FILE_WORDS.download}</strong>, then <strong>{FILE_WORDS.pdf}</strong>.
        </li>
        <li>On LinkedIn, start a post, choose Add a document, and pick the PDF. Paste in the post&apos;s words.</li>
      </Steps>
      <P>
        YouGrow can&apos;t post a carousel for you yet. If you schedule the post, only its words go out. <strong>{FILE_WORDS.pictures}</strong>{" "}
        gives you every slide as a picture, for a newsletter, a deck or another site.
      </P>

      <H2 id="together">When two people change it</H2>
      <P>
        If someone else saves the carousel while you have it open, nothing of yours goes over theirs. You&apos;re asked which one to keep:{" "}
        <strong>{W.useTheirs}</strong> or <strong>{W.keepMine}</strong>. After {W.useTheirs}, {W.undo} brings yours back. When Vizzy changes it
        from the chat, its slides show at once if yours are all saved.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>The post&apos;s {W.card} card says how many slides it has.</li>
        <li>Open the PDF on your phone. You can read every slide without zooming in.</li>
        <li>No customer&apos;s name, email or private number shows on any slide.</li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [CHECK_WORDS.name, "Type a name at the top of the page, then download again."],
          [CHECK_WORDS.pictureGone, "Someone deleted it in Brand › Screenshots or Brand › Graphics, or its file is damaged. Press Change picture and pick another."],
          [CHECK_WORDS.advice.soft_picture, "Drag the blue box larger, or capture the screen again on a sharper one."],
          [CHECK_WORDS.brand.logo, "Upload the logo again as a PNG, JPG or WebP, then refresh the page."],
          [W.changed, "Pick one. Undo brings the other back if you picked theirs."],
          [ASK_WORDS.failed, "The slide is as it was, and nothing was counted. Say what you want in a few plain words, or change it by hand."],
          [ASK_WORDS.guessed, "Drag the blue box to the part you want, or ask again and name it: show the total."],
          ...(skillsWriters ? ([[W.cardUnread, "The check took too long or didn't work. The slides are complete, just not written with a skill."]] as Array<[string, string]>) : []),
          [W.tooBig, "Make this carousel in a new workflow, or take a slide away."],
          [CAPTURE_WORDS.blocked, "On a Mac, open System Settings, Privacy & Security, Screen Recording, and allow your browser."],
          [OWN_POST_WORDS.notIncluded, "Ask whoever runs your copy of YouGrow. Carousels can be open to some brands before others."],
        ]}
      />

      <NextPage slug="make-a-carousel" ideaWords={ideaWords} />
    </article>
  );
}
