import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isRoomChatEnabled } from "@/lib/raise/room/chat/flags";
import { isRaiseRoomVizzyEnabled } from "@/lib/raise/room/flags";
import { ROOM_KIT_WORDS, ROOM_MESSAGES, ROOM_STATUS_WORDS, ROOM_VIZZY_WORDS, ROOM_WHERE_WORDS, ROOM_WORDS } from "@/lib/raise/room/words";

/**
 * /help/data-room, shown only while RAISE_ROOM_ENABLED is on. The tab's words are quoted from
 * src/lib/raise/room/words.ts, so the page says what the screen says. The examples use a made-up
 * app, Acme. With RAISE_ROOM_VIZZY_ENABLED (`roomVizzy`), a section on asking Vizzy about the room.
 */
export default function DataRoomHelp({ ideaWords, roomChat = isRoomChatEnabled(), roomVizzy = isRaiseRoomVizzyEnabled() }: HelpBodyProps = {}) {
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

      {roomVizzy ? (
        <>
          <H2 id="ask-vizzy">Ask Vizzy about your room</H2>
          <P>
            Ask &quot;{ROOM_VIZZY_WORDS.askPrompt}&quot; in Ask Vizzy, or press <strong>{ROOM_VIZZY_WORDS.ask}</strong> on the Room tab. Vizzy
            says how many items are ready and asks about one missing item at a time.
          </P>
          <UL>
            <li>Vizzy reads each item&apos;s name, status, where it lives and your note. It never sees a link and never opens a file.</li>
            <li>
              Answer that an item isn&apos;t ready yet, or isn&apos;t needed, and Vizzy suggests {ROOM_STATUS_WORDS.missing} or{" "}
              {ROOM_STATUS_WORDS.not_needed} with a short note. The suggestion waits under the item on the Room tab and in Review, for
              example: <strong>{ROOM_VIZZY_WORDS.suggests(ROOM_STATUS_WORDS.missing, "Contractor hasn't signed yet")}</strong>.
            </li>
            <li>
              Nothing changes until an admin presses <strong>{ROOM_VIZZY_WORDS.confirm}</strong>. <strong>{ROOM_VIZZY_WORDS.dismiss}</strong>{" "}
              leaves the item as it is. A suggestion waits 30 days.
            </li>
            <li>
              Vizzy never marks an item {ROOM_STATUS_WORDS.ready}. Paste the link with {ROOM_WORDS.edit}, then mark it {ROOM_STATUS_WORDS.ready}{" "}
              yourself.
            </li>
            <li>
              For Use of funds, What the money is for, Founder bios or Business plan, Vizzy offers to draft the matching slide in a deck,
              as a draft for you to check.
            </li>
          </UL>
        </>
      ) : null}

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>An item you marked Ready shows {ROOM_WORDS.open}, and it opens your file in your own tool.</li>
        <li>The count at the top goes up as you mark items Ready.</li>
        {roomVizzy ? <li>A suggestion you confirm shows on its item, and its line goes from the Room tab and from Review.</li> : null}
      </Checks>

      <H2 id="messages">Messages you might see</H2>
      <Messages
        rows={[
          [ROOM_MESSAGES.bad_link!, "Copy the share link from your tool again: it starts with https."],
          [ROOM_MESSAGES.room_full!, "You can add up to 30 items of your own."],
          [ROOM_MESSAGES.not_included!, "Ask whoever runs your YouGrow to add the Raise kit to your plan."],
          ...(roomVizzy
            ? ([[ROOM_MESSAGES.suggestion_stale!, "Someone changed the item after Vizzy suggested it, so nothing was changed. Ask Vizzy again if it still fits."]] as Array<[string, string]>)
            : []),
        ]}
      />

      <NextPage slug="data-room" ideaWords={ideaWords} />
    </article>
  );
}
