import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isRoomChatEnabled } from "@/lib/raise/room/chat/flags";
import { ROOM_KIT_WORDS, ROOM_MESSAGES, ROOM_STATUS_WORDS, ROOM_WHERE_WORDS, ROOM_WORDS } from "@/lib/raise/room/words";

/**
 * /help/data-room, shown only while RAISE_ROOM_ENABLED is on. The tab's words are quoted from
 * src/lib/raise/room/words.ts, so the page says what the screen says. The examples use a made-up
 * app, Acme.
 */
export default function DataRoomHelp({ ideaWords, roomChat = isRoomChatEnabled() }: HelpBodyProps = {}) {
  return (
    <article>
      <H1>Data room</H1>
      <Lead>
        One checklist of what investors or lenders usually ask for in diligence, on Content › Raise kit › {ROOM_WORDS.tab}. Each
        item points at the file where it already lives, in your own Google Drive, Dropbox or Notion. YouGrow keeps the link, the
        status and a short note, never the file.
      </Lead>
      <Meta items={["Ten minutes to start", "Admins change it, the team reads", "Before diligence"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              The <Open href="/help/raise-kit">Raise kit</Open> on your plan
            </li>
            <li>Your files in your own tool, each shared so the right people can open it</li>
          </>
        }
        unlocks={
          <>
            <li>One place that says what is ready and what is still missing</li>
            <li>A link per item, so you can find each file fast when an investor asks</li>
          </>
        }
      />

      <H2 id="start">Start your room</H2>
      <Steps>
        <li>
          Open Content › Raise kit and choose the <strong>{ROOM_WORDS.tab}</strong> tab.
        </li>
        <li>
          Pick the list for your raise: <strong>{ROOM_KIT_WORDS.investor}</strong> or <strong>{ROOM_KIT_WORDS.funding}</strong>. Switching
          later keeps every item you filled in.
        </li>
        <li>
          For each item, choose <strong>{ROOM_WORDS.edit}</strong>, paste the link from your own tool, pick where it lives, such as{" "}
          {ROOM_WHERE_WORDS.google_drive}, and mark it <strong>{ROOM_STATUS_WORDS.ready}</strong>, <strong>{ROOM_STATUS_WORDS.missing}</strong>{" "}
          or <strong>{ROOM_STATUS_WORDS.not_needed}</strong>.
        </li>
        <li>
          Hide what doesn&apos;t apply to you, and use <strong>{ROOM_WORDS.add}</strong> for anything else, such as a lease for a shop or a
          licence for a clinic.
        </li>
      </Steps>
      <P>
        The line at the top counts what is ready, for example &quot;{ROOM_WORDS.progress(9, 14)}&quot;. Items marked{" "}
        {ROOM_STATUS_WORDS.not_needed} don&apos;t count.
      </P>

      <H2 id="what-is-kept">What YouGrow keeps</H2>
      <UL>
        <li>Each item&apos;s name, status, the link you pasted, where it lives and a one line note. Never the file.</li>
        <li>Links must start with https. Email addresses and links are taken out of notes, so keep personal details out of them.</li>
        <li>Your team sees the room. Only admins change it.</li>
        {roomChat ? (
          <li>
            <Open href="/help/ask-the-room">Ask the room</Open> answers investors from each item&apos;s name and status only, never a file, its
            link or your note.
          </li>
        ) : null}
        <li>
          The starter lists are a common pattern, not legal advice. Your investor or lender may ask for more, or less.
        </li>
      </UL>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>An item you marked Ready shows {ROOM_WORDS.open}, and it opens your file in your own tool.</li>
        <li>The count at the top goes up as you mark items Ready.</li>
      </Checks>

      <H2 id="messages">Messages you might see</H2>
      <Messages
        rows={[
          [ROOM_MESSAGES.bad_link!, "Copy the share link from your tool again: it starts with https."],
          [ROOM_MESSAGES.room_full!, "You can add up to 30 items of your own."],
          [ROOM_MESSAGES.not_included!, "Ask whoever runs your YouGrow to add the Raise kit to your plan."],
        ]}
      />

      <NextPage slug="data-room" ideaWords={ideaWords} />
    </article>
  );
}
