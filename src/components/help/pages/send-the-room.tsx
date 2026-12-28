import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isRoomChatEnabled } from "@/lib/raise/room/chat/flags";
import { SEND_CHECK_WORDS } from "@/lib/raise/ready/checkWords";
import { isRoomDriveEnabled, isRoomStoryEnabled, isRoomViewsEnabled, isSendCheckEnabled } from "@/lib/raise/room/flags";
import { STORY_LIMITS } from "@/lib/raise/room/story/types";
import { STORY_WORDS } from "@/lib/raise/room/story/words";
import { ROOM_PAGE_WORDS, ROOM_REVIEW_WORDS, ROOM_SEND_MESSAGES, ROOM_SEND_WORDS, ROOM_WORDS } from "@/lib/raise/room/words";

/**
 * /help/send-the-room, shown only while RAISE_ROOM_LINKS_ENABLED is on. The panel's and the room
 * page's words are quoted from src/lib/raise/room/words.ts, so the page says what the screens say.
 * The examples use a made-up app, Acme, and a made-up investor, Jo Example at Meadow Seed Fund.
 * With RAISE_ROOM_VIEWS_ENABLED (`roomViews`, isRoomViewsEnabled), a pointer to who opened a Papermark item.
 * With Pick from Drive (`roomDrive`, isRoomDriveEnabled), what a file in the trash or gone looks like
 * to them, in the note and on the panel. With RAISE_ROOM_STORY_ENABLED (`roomStory`,
 * isRoomStoryEnabled), the brand's own story above the files. With RAISE_SEND_CHECK_ENABLED (`sendCheck`,
 * isSendCheckEnabled), the line on what to look at first.
 */
export default function SendTheRoomHelp({ ideaWords, roomChat = isRoomChatEnabled(), roomDrive = isRoomDriveEnabled(), roomViews = isRoomViewsEnabled(), roomStory = isRoomStoryEnabled(), sendCheck = isSendCheckEnabled() }: HelpBodyProps = {}) {
  return (
    <article>
      <H1>Send your data room</H1>
      <Lead>
        Give each investor or lender their own link to your <Open href="/help/data-room">data room</Open>. It opens a private page with
        your logo, what is ready and what is on its way. Ready items open the file in your own Google Drive, Dropbox or Notion.
      </Lead>
      <Meta items={["Two minutes", "Admins share it", "At diligence"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              Your <Open href="/help/data-room">data room</Open> started, with links to your files
            </li>
            <li>
              The person on your <Open href="/help/investors-and-funding">Investors or Funding board</Open>, with a Stage
            </li>
            <li>Each file shared in your own tool so the people you send it to can open it</li>
          </>
        }
        unlocks={
          <>
            <li>One link per investor that you can switch off at any time</li>
            <li>A note with the link and what is still on its way, sent from your own mailbox</li>
            <li>Room shared on the person, so your board shows who has the room</li>
          </>
        }
      />

      <H2 id="send">Send it</H2>
      <Steps>
        <li>
          Open the person on your board. Under <strong>{ROOM_SEND_WORDS.title}</strong>, choose <strong>{ROOM_SEND_WORDS.make}</strong>.
        </li>
        <li>
          Read the note: it has their link and the items still on their way. Change it as you like, then choose{" "}
          <strong>{ROOM_SEND_WORDS.gmail}</strong>, <strong>{ROOM_SEND_WORDS.mailApp}</strong> or <strong>{ROOM_SEND_WORDS.copy}</strong>.{" "}
          {ROOM_SEND_WORDS.never}
        </li>
        <li>
          Once it&apos;s sent, choose <strong>{ROOM_SEND_WORDS.sentIt}</strong>. Room shared and Last touch become today.
        </li>
      </Steps>
      {sendCheck ? (
        <P>
          Once they have a link, a line such as &quot;{SEND_CHECK_WORDS.send.deck("Acme seed deck", 6, 3)}&quot; says what to look at
          first. <Open href="/help/raise-kit#before-you-send">{SEND_CHECK_WORDS.title}</Open> on Raise kit has the list. It never stops you sending.
        </P>
      ) : null}
      <P>
        Room shared is a field that Set up for raising or Set up for funding adds in Settings › Data model. If you set up before it
        existed, press it again: it only adds what is missing.
      </P>

      <H2 id="what-they-see">What they see</H2>
      <UL>
        <li>
          Your logo and &quot;{ROOM_PAGE_WORDS.title("Acme")}&quot;, then &quot;{ROOM_PAGE_WORDS.sharedWith("Jo Example", "Meadow Seed Fund")}&quot;.
        </li>
        {roomStory ? (
          <li>
            <Open href="/help/data-room#your-story">{STORY_WORDS.title}</Open>, once you turn it on: a few lines on what you do and what you&apos;re
            raising, with up to {STORY_LIMITS.numbers} numbers from your deck.
          </li>
        ) : null}
        <li>How much is ready, for example &quot;{ROOM_WORDS.progress(11, 14)}&quot;.</li>
        <li>
          Each section with its items. A Ready item with a link shows <strong>{ROOM_PAGE_WORDS.open}</strong>, which opens your file in
          your own tool. A Missing item shows &quot;{ROOM_PAGE_WORDS.onItsWay}&quot;.
        </li>
        {roomDrive ? (
          <li>
            A Ready item whose file from Google Drive is in the Drive trash, or one Drive can&apos;t find, shows &quot;
            {ROOM_PAGE_WORDS.onItsWay}&quot; and doesn&apos;t count as ready, even while the connection is paused or disconnected, until
            Drive answers again. The note lists it as still on its way, and the count on the panel says what they will see. See <Open href="/help/data-room#drive-checks">Files picked from Drive</Open>.
          </li>
        ) : null}
        <li>It is live: mark an item Ready and it is there the next time they open the link.</li>
        {roomChat ? (
          <li>
            With <Open href="/help/ask-the-room">Ask the room</Open> on, a box where they ask questions, answered only from what you approved
            for investors.
          </li>
        ) : null}
      </UL>
      <P>They never see your notes, items you marked Not needed, your other investors, your board, or where each file lives.</P>

      <H2 id="private">How the link stays private</H2>
      <UL>
        <li>No sign in: the link itself is the key, so send it only to the person it is for.</li>
        <li>
          It is kept out of search engines, runs no script, and opening a file from the page doesn&apos;t tell the file&apos;s site which
          page it came from.
        </li>
        <li>Each link can only be opened so many times a minute, so it can&apos;t be hammered.</li>
        <li>
          <strong>{ROOM_SEND_WORDS.switchOff}</strong> stops it working at once: the page then says &quot;{ROOM_PAGE_WORDS.goneTitle}&quot;.{" "}
          <strong>{ROOM_SEND_WORDS.newLink}</strong> gives them a fresh link and stops the old one.
        </li>
        <li>
          It keeps working when their email comes later in a list you paste, or changes in a product you connected. When that joins two
          records of one person and each had a link, the newest link stays and the other stops.
        </li>
        <li>Files stay in your own tool. Each file&apos;s own sharing setting decides who can open it.</li>
        <li>Erasing the person stops their link too.</li>
        <li>
          Who opened the room page, and when, isn&apos;t counted.
          {roomViews ? (
            <>
              {" "}
              For an item in Papermark, when your YouGrow names people from connected tools, the person&apos;s page shows when they opened its link, as{" "}
              <Open href="/help/data-room#papermark-views">the data room&apos;s help</Open> says.
            </>
          ) : null}
        </li>
      </UL>

      <H2 id="review">In Review</H2>
      <P>
        <strong>{ROOM_REVIEW_WORDS.title}</strong> lists people at Diligence, or Decision on a loan or a grant, while your room still has
        items missing, for example &quot;{ROOM_REVIEW_WORDS.rowDetail(["IP assignments", "Use of funds"])}&quot;
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>Open their link in a private window: you see your room as they will, with no sign in.</li>
        <li>After {ROOM_SEND_WORDS.sentIt}, their Room shared shows today.</li>
        <li>After {ROOM_SEND_WORDS.switchOff}, the link says &quot;{ROOM_PAGE_WORDS.goneTitle}&quot;.</li>
      </Checks>

      <H2 id="messages">Messages you might see</H2>
      <Messages
        rows={[
          [ROOM_SEND_MESSAGES.setup_needed!, "Settings › Data model › Set up for raising adds Room shared."],
          [ROOM_SEND_MESSAGES.no_link!, `Choose ${ROOM_SEND_WORDS.make} on their page.`],
          [ROOM_SEND_MESSAGES.not_on_board!, "Room links are for people on your Investors or Funding board: give them a Stage first."],
          [ROOM_SEND_MESSAGES.full!, "A room keeps up to 500 links."],
          [ROOM_PAGE_WORDS.goneLine, "What an investor sees when their link is switched off, or was never one."],
        ]}
      />

      <NextPage slug="send-the-room" ideaWords={ideaWords} />
    </article>
  );
}
