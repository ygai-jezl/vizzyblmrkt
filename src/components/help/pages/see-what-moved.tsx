import type { ReactNode } from "react";
import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { isBrandStrategyUiEnabled } from "@/lib/brandStrategy/flags";
import { isGa4ActionsEnabled } from "@/lib/connectors/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { isLinkTagsEnabled } from "@/lib/linkTags/flags";
import { LINK_TAGS_WORDS } from "@/lib/linkTags/words";
import { TOO_FEW } from "@/lib/results/say";
import { WEEKS_SHOWN } from "@/lib/results/week";
import { RESULT_WORDS as W } from "@/lib/results/words";

/**
 * See what moved (Work task 82, BRAND_RESULT_ENABLED, src/lib/help/pages.ts): pick the one number, read
 * its week on Insights, what counts as coming from something, a week with no number, and where else the
 * number shows. The screens' own words come from src/lib/results/words.ts. With link tags on (`linkTags`,
 * LINK_TAGS_ENABLED) it says to tick them, since a post is matched to a sign-up by its tag. With
 * something on the brand's site to pick too (`siteActions`, CONNECTOR_GA4_ACTIONS_ENABLED) it says how
 * to get it into the list, and what counts as bringing it.
 */
/** The tool that sees a brand's site, as every screen names it. */
const GA = "Google Analytics 4";

export default function SeeWhatMovedHelp({ linkTags = isLinkTagsEnabled(), siteActions = isGa4ActionsEnabled(), ideaWords = isIdeaWordsEnabled() }: HelpBodyProps = {}) {
  // The quarter's goal is on the Strategy tab, where this copy has one.
  const strategy = isBrandStrategyUiEnabled();
  return (
    <article>
      <H1>See what moved</H1>
      <Lead>
        Pick the one number you want more of. Each week you see how it moved, what you sent and what came from it, so you know what to do
        again.
      </Lead>
      <Meta items={["About 3 minutes", "Admins pick the number, everyone sees it", "A new week every Wednesday"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>For waitlist sign-ups, nothing: YouGrow counts them itself</li>
            <li>
              For payments, the tool that takes them connected on <Open href="/admin/account/connections">Settings › Connections</Open>, and
              shared with your team and Vizzy
            </li>
            {siteActions ? (
              <li>
                For something on your site, such as a booking or an order, {GA} connected and shared the same way, with that action marked
                there as a key event
              </li>
            ) : null}
            <li>
              For something in your app, your app connected with its actions (
              <Open href="/help/connect-your-product">Connect your product</Open>)
            </li>
          </>
        }
        unlocks={
          <>
            <li>Your number first on Home</li>
            <li>What brought people in, week by week</li>
            <li>Vizzy&apos;s answer to &quot;{W.askVizzy}&quot;</li>
          </>
        }
      />

      <H2 id="pick">Pick your number</H2>
      <Steps>
        <li>
          Open <Open href="/admin/analytics">Insights › Overview</Open>. At the top it asks <strong>{W.pickTitle}</strong>
        </li>
        <li>
          Choose <strong>{W.signups}</strong>, <strong>{W.payments}</strong>
          {siteActions ? (
            <>
              , <strong>{W.site}</strong>
            </>
          ) : null}{" "}
          or <strong>{W.app}</strong>.{siteActions ? <> For your site, the list is what it marks as a key event in {GA}.</> : null} For your
          app, say which action counts, such as a booking or a first order. With more than one account at a payments tool, say which: one
          you made only to try it, such as a Stripe sandbox, is in the list by its own name.
        </li>
        <li>Look at what it came to last week, beside it. If you see a number there, YouGrow can count it.</li>
        {linkTags ? (
          <li>
            Tick <strong>{LINK_TAGS_WORDS.toggle}</strong>. The tag on a link is how YouGrow matches a sign-up to a post (
            <Open href="/help/write-and-schedule#link-tags">which links get one</Open>).
          </li>
        ) : null}
        <li>
          Press <strong>{W.use}</strong>.
        </li>
      </Steps>
      <P>
        A choice that can&apos;t be counted yet has a link that says what to do: <strong>{W.connect}</strong>, <strong>{W.share}</strong>,{" "}
        <strong>{W.fix}</strong> or <strong>{W.setUp}</strong>. One you don&apos;t see isn&apos;t offered on your copy of YouGrow.
      </P>
      {siteActions ? (
        <P>
          Is what you want missing from your site&apos;s list? In Google Analytics, open <strong>Admin</strong> and press{" "}
          <strong>Events</strong> under <strong>Data display</strong>. Find it on the <strong>Recent events</strong> tab and press the star
          next to it, which takes the Editor role there. Then reload the page in YouGrow. The times it happened before you marked it count
          too.
        </P>
      ) : null}
      <P>
        To pick another, an admin presses <strong>{W.change}</strong>. YouGrow counts the newest week it can for it, usually within the hour.
        The number you had keeps its weeks, so they are there if you go back to it.
      </P>

      <H2 id="week">Read the week</H2>
      <P>
        A week runs from Monday to Sunday in your brand&apos;s time zone, or UTC while it has none. It shows from the Wednesday after, once
        your tools have finished counting Sunday.
      </P>
      <UL>
        <li>
          <strong>Your number</strong>, and how far it is from the week before. A sign-up you delete before the week shows isn&apos;t in it.
          One you delete later still is. An action counts each time your app sends it, so your team&apos;s own tests of it are in there too.
          {siteActions ? (
            <>
              {" "}
              On your site it counts each time Google Analytics saw it, so someone who turned its cookies down may not be in it. If your app
              reports to the same property, what people do there counts too.
            </>
          ) : null}
        </li>
        <li>
          <strong>The last {WEEKS_SHOWN} weeks</strong>, a bar for each. Point at a bar to see its number, or press{" "}
          <strong>{W.showTable}</strong>.
        </li>
        <li>
          <strong>{W.wentOut}</strong>: LinkedIn and X posts, newsletters, broadcasts, articles that went live and journey emails, with how
          many came from each. Something you sent earlier is there too if it brought someone that week.
        </li>
        <li>
          <strong>{W.rest}</strong>: the rest of your number. {W.restWhy}. For something in your app, this includes each time
          someone did it again.
        </li>
      </UL>
      <P>
        A post you put up by hand, or an email you sent from another tool, isn&apos;t listed, because YouGrow can&apos;t see that it went
        out. The emails of a journey you were testing aren&apos;t listed or counted either.
      </P>

      <H2 id="traced">What counts as coming from it</H2>
      <UL>
        <li>
          <strong>{W.signups}</strong>:{" "}
          {linkTags ? (
            <>
              someone signed up on the page a tagged link in it opened or the next one after it, or on the article or straight from it. A form
              embedded on your own page knows the page it is on and the tag that page was opened with, but not the page before it. An
              email your own server adds doesn&apos;t say how that person got there.
            </>
          ) : (
            <>someone signed up on the article, or straight from it. Posts and emails have no count.</>
          )}
        </li>
        <li>
          <strong>{W.app}</strong>: someone clicked a link in a journey email and did it within a day. Each person counts once, however
          often they did it. The journey needs <strong>Track clicks</strong> on, in its Settings. Your app can&apos;t say which post or
          newsletter brought them, so those have no count.
        </li>
        {siteActions ? (
          <li>
            <strong>{W.site}</strong>:{" "}
            {linkTags ? (
              <>
                it was done by someone whose last link to your site was a tagged one you posted or sent, or in a visit that began on your
                article. Someone who comes back by typing your address still counts for that link, for up to 90 days. Here a link in a
                newsletter or a journey email counts as one in a post does. A post that links only to a page on YouGrow has no count, because
                your Google Analytics isn&apos;t on that page.
              </>
            ) : (
              <>it was done in a visit that began on your article. Posts and emails have no count.</>
            )}{" "}
            Each time it was done counts.
          </li>
        ) : null}
        <li>
          <strong>{W.payments}</strong>: none can be matched. A payments tool doesn&apos;t say what brought a payment.
        </li>
      </UL>
      <P>
        The real figure is often higher. Someone who comes back on their own a week later {siteActions ? <>usually isn&apos;t</> : <>isn&apos;t</>} in
        it, and for each email YouGrow keeps only a person&apos;s first click.
      </P>
      <P>
        So <strong>{W.noneTraced}</strong> means YouGrow saw nobody come from it, never that nobody did. In a week when your number is 0,
        everything says it. <strong>{W.cantTell}</strong>
        {linkTags ? <> Newsletters usually have no number for sign-ups, because the people who read them have already joined.</> : null}
      </P>
      <P>
        When fewer than {TOO_FEW} came from everything together, the card says <strong>{W.tooFew}</strong> Two people more or less can be
        luck.
      </P>

      <H2 id="no-number">When a week has no number</H2>
      <P>
        If a tool can&apos;t be read, the week waits a day and is tried again, twice at most. Then it is kept as{" "}
        <strong>{W.noNumber}</strong>, with the tool, the reason and <strong>{W.checkTool}</strong> to go and look. It is never shown as 0.
        The reason is as it was on the day YouGrow looked, so it stays there after you put it right. The next week is then counted, and the
        one that was missed stays empty.
      </P>
      <P>
        An action your app has never sent has no number either, because a 0 would say nobody did it. Its first week starts on the day the
        first one arrives. If your brand was stopped for some of a week, that week has no number for sign-ups or for something in your
        app: nobody could sign up then and what your app sent was refused, so a count would be too low.
        {siteActions ? (
          <>
            {" "}
            For something on your site a week with none is a 0, and the card says when the last one before it was: a site that has stopped
            sending them looks the same as a quiet week. If your site first sent one part way through a week, that week is counted from that
            day.
          </>
        ) : null}
      </P>
      <P>
        If you stop your team or Vizzy reading the tool your number comes from, no new week is counted, and the weeks you have stay for
        everyone to see. If you disconnect it, they are deleted with everything else YouGrow kept from it. Connected again, it counts as new, and so does an app:
        press <strong>{W.change}</strong> and pick your number again.
        {siteActions ? (
          <>
            {" "}
            If you press <strong>Change property</strong> on {GA}, the weeks counted from the old property are deleted, and the next one is
            counted from the new.
          </>
        ) : null}
      </P>

      <H2 id="elsewhere">Where else you see it</H2>
      <UL>
        <li>
          <Open href="/admin">Home</Open> shows it first, with how it changed. Press it to open the week.
        </li>
        {strategy ? (
          <li>
            The quarter&apos;s goal, on the Strategy tab of <Open href="/admin/brand-kit/map">Brand › Brand map</Open>, shows it as{" "}
            <strong>{W.goalKnow}</strong>, so there is one number and not two.
          </li>
        ) : null}
        <li>
          Vizzy reads the same weeks. Ask &quot;{W.askVizzy}&quot; or press <strong>{W.ask}</strong> under the week. The weeks hold counts
          and titles, never who anyone is.
        </li>
      </UL>

      <H2 id="messages">If you see a message</H2>
      <Messages
        rows={[
          [W.notCounted, <>You can still pick it. The week is counted again on its own.</>],
          [W.lastNotIn, <>The tool is still finishing its Sunday. You can still pick it: the week shows on Wednesday.</>],
          [W.notChecked, <>Reload the page. The other choices still work.</>],
          [
            W.neverSent("Your app"),
            <>
              You can still pick it. Ask whoever builds your app to send it (<Open href="/help/connect-your-product">Connect your product</Open>
              ).
            </>,
          ],
          ...(siteActions
            ? ([
                [W.nothingMarked(GA), <>Mark it there as above. Until then you can pick one of the others.</>],
                [W.notMarkedNow(GA), <>It counts by its name, marked or not. Mark it there again to see it in the list.</>],
                [
                  W.lastOne("Tuesday 9 February", "Sunday 21 February", GA),
                  <>
                    If you know you had one, do it once yourself on your site, and look for it in the Realtime report in Google Analytics. If it
                    isn&apos;t there, whoever looks after your site can put it back.
                  </>,
                ],
                [
                  W.inexact(GA),
                  <>
                    Google worked it out from part of your visits, left some out to protect people, or put some under &quot;other&quot;. Take it as
                    about right. It isn&apos;t set beside the week before.
                  </>,
                ],
                [W.numberIn(GA), <>YouGrow asks again for up to two days. After that the week shows with its number alone.</>],
                [W.notTraced(GA), <>Your number is right. Only what brought them is missing.</>],
                [W.inexactTrace(GA), <>Your number is right. More may have come from each thing you sent than it says.</>],
              ] as Array<[string, ReactNode]>)
            : []),
          [W.notOffered, <>The tool or the action was changed while you were choosing. Reload the page and pick again.</>],
          [W.member, <>Ask an admin of your brand to pick or change it.</>],
          [
            W.noneSeen,
            <>
              Your number is right. They may have come another way, or later.{" "}
              {linkTags ? (
                <>
                  For sign-ups{siteActions ? " and your site" : null}, tick <strong>{LINK_TAGS_WORDS.toggle}</strong> if it isn&apos;t ticked, so
                  new posts can show who they brought.
                </>
              ) : (
                <>For sign-ups{siteActions ? " and your site" : null}, only an article can show who it brought.</>
              )}{" "}
              For something in your app, turn on <strong>Track clicks</strong> in the Settings of the journeys you send.
            </>,
          ],
          [W.capped, <>Your number is right. Some of what went out, or what came from it, may not be listed.</>],
          [W.unread, <>If it keeps happening, whoever runs your YouGrow can look at the logs.</>],
        ]}
      />

      <NextPage slug="see-what-moved" ideaWords={ideaWords} />
    </article>
  );
}
