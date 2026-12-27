import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isRoomChatEnabled } from "@/lib/raise/room/chat/flags";
import { CONNECTED_COPY } from "@/components/admin/connectors/words";
import { isRaiseRoomLinksEnabled, isRaiseRoomVizzyEnabled, isRoomDriveEnabled, isRoomStoryEnabled, isRoomViewsEnabled, isRoomViewsPeopleEnabled } from "@/lib/raise/room/flags";
import { isApplicationsCapTableEnabled, isRoomCapTableEnabled } from "@/lib/raise/capTable/flags";
import { CAP_TABLE_COPY, capUnpickedWords, capWhyWords } from "@/lib/raise/capTable/words";
import { STORY_LIMITS, STORY_PARTS, type StoryPartKey } from "@/lib/raise/room/story/types";
import { STORY_MESSAGES, STORY_PART_WORDS, STORY_UK_REMINDER, STORY_WORDS } from "@/lib/raise/room/story/words";
import { starterItem } from "@/lib/raise/room/types";
import { ROOM_DRIVE_WORDS, ROOM_KIT_WORDS, ROOM_MESSAGES, ROOM_STATUS_WORDS, ROOM_VIEWS_WORDS, ROOM_VIZZY_WORDS, ROOM_WHERE_WORDS, ROOM_WORDS } from "@/lib/raise/room/words";

/** "What you do, The problem, What you do about it and The ask". */
const partsOf = (keys: readonly StoryPartKey[]) => {
  const names = keys.map((k) => STORY_PART_WORDS[k]);
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
};

/**
 * /help/data-room, shown only while RAISE_ROOM_ENABLED is on. The tab's words are quoted from
 * src/lib/raise/room/words.ts, so the page says what the screen says. The examples use a made-up
 * app, Acme. With RAISE_ROOM_VIZZY_ENABLED (`roomVizzy`), a section on asking Vizzy about the room.
 * With Pick from Drive (`roomDrive`, isRoomDriveEnabled), how to pick a file from Google Drive, what
 * the room keeps and checks about it, and its lines and messages. With RAISE_ROOM_VIEWS_ENABLED
 * (`roomViews`, isRoomViewsEnabled), who opened an item's Papermark link and what is kept about them;
 * with data room links and names from connected tools too (`roomViewsPerson`), that an admin sees
 * on the page of a person on the Investors board the items they opened. With RAISE_CAP_TABLE_ENABLED
 * (`raiseCapTable`, isRoomCapTableEnabled), the connected cap table's lines under three items, for the
 * team only; with application drafts on too (`applicationsCapTable`), a link to their cap table section.
 * With RAISE_ROOM_STORY_ENABLED (`roomStory`, isRoomStoryEnabled), Your story: how to start it from a
 * deck, change it and turn it on. Its words are quoted from src/lib/raise/room/story/words.ts.
 */
export default function DataRoomHelp({
  ideaWords,
  roomChat = isRoomChatEnabled(),
  roomVizzy = isRaiseRoomVizzyEnabled(),
  roomDrive = isRoomDriveEnabled(),
  roomViews = isRoomViewsEnabled(),
  roomStory = isRoomStoryEnabled(),
  roomViewsPerson = isRaiseRoomLinksEnabled() && isRoomViewsPeopleEnabled(),
  raiseCapTable = isRoomCapTableEnabled(),
  applicationsCapTable = isApplicationsCapTableEnabled(),
}: HelpBodyProps = {}) {
  const D = ROOM_DRIVE_WORDS;
  const VW = ROOM_VIEWS_WORDS;
  const S = STORY_WORDS;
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
        {roomDrive ? (
          <li>
            For a file in Google Drive, press <strong>{D.pick}</strong> on the item instead and choose the file in Google&apos;s Picker.
            YouGrow asks Drive for the file&apos;s name and link, and fills in the link and where it lives for you. Picking doesn&apos;t
            mark the item {ROOM_STATUS_WORDS.ready}. The button shows once you connect your own Google account in{" "}
            <Open href="/admin/account/connections/browse">{D.connectOwnPage}</Open>; only the admin who connected an account picks
            with it.
          </li>
        ) : null}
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
        {roomDrive ? (
          <li>
            For a file picked from Google Drive: its name, kind, link and edit date, and the last check. The check says whether the file
            is in the trash and who can open it (anyone on the internet, anyone with the link, people at your organisation, or only
            people you add), never who by name. YouGrow never changes who can open a file.
          </li>
        ) : null}
        {roomViews ? (
          <li>
            For an item in Papermark: how many times its link was opened and by how many people, and, when your YouGrow names people
            from connected tools, which of your own people opened it. Each is kept by their place in People, never their name or
            email, and the Room tab shows the name People has. <Open href="#papermark-views">Who opened a Papermark link</Open> has the
            rest.
          </li>
        ) : null}
        {roomStory ? (
          <li>
            Your story: its words, the numbers you ticked as they stood in that version of your deck, and who on your team saved it.{" "}
            <Open href="#your-story">Your story</Open> has the rest.
          </li>
        ) : null}
        {raiseCapTable ? (
          <li>
            No cap table figure: its lines are read from your cap table tool each time the Room tab opens, and the connection keeps only
            a line saying who read it and when.{" "}
            <Open href="#cap-table">Your cap table under three items</Open> has the rest.
          </li>
        ) : null}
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

      {roomStory ? (
        <>
          <H2 id="your-story">Your story</H2>
          <P>
            The few lines an investor or lender reads first, above the files on their room page. It is off until an admin turns it on,
            and the room works without it.
          </P>
          <Steps>
            <li>
              On the Room tab, under <strong>{S.title}</strong>, choose <strong>{S.write}</strong>.
            </li>
            <li>
              Pick a deck under <strong>{S.startFrom}</strong> and press <strong>{S.fill}</strong>. Each part starts in that deck&apos;s own
              words: its slide&apos;s headline, or the first point when the headline only names the section. {STORY_PART_WORDS.what} comes from
              the cover, or from your brand map when the cover only has your name. No AI writes it, no credits are used and nothing is
              saved yet.
            </li>
            <li>
              An investor round starts from your investor decks, a loan or a grant from your lender packs, and never from a copy you made
              for one fund. With no deck, write the parts yourself.
            </li>
            <li>
              Change the words. An investor round has {partsOf(STORY_PARTS.investor)}. A loan or a grant has {partsOf(STORY_PARTS.funding)}. A
              part you leave empty doesn&apos;t show.
            </li>
            <li>
              Under <strong>{S.numbers}</strong>, tick up to {STORY_LIMITS.numbers} of that deck&apos;s numbers. Each shows as it stood in that version of
              the deck, with its date and where it came from.
            </li>
            <li>
              Press <strong>{S.preview}</strong> to look at the page as they will, then <strong>{S.save}</strong>.
            </li>
            <li>
              Press <strong>{S.turnOn}</strong>. YouGrow says how many room links you&apos;ve already made will show it, then press{" "}
              <strong>{S.confirm}</strong>.
            </li>
          </Steps>
          <UL>
            <li>
              Everyone with a room link sees the same story. Once it&apos;s on, a change shows as soon as you save it.{" "}
              <strong>{S.turnOff}</strong> takes it off every page and keeps the words.
              {roomChat ? <> An answer Ask the room already gave from it stays on that investor&apos;s page.</> : null}
            </li>
            <li>
              When your deck moves on, the story stays as you saved it and the card says so, for example &quot;{S.stale(4, 6)}&quot;{" "}
              <strong>{S.fillAgain}</strong> starts every part again from the newest version, and investors see nothing new until you save.
            </li>
            <li>
              There is one story, for one kind of raise. Switch the room&apos;s list and the story leaves the room page; switch back and it
              returns. Saving a story for the other list replaces it.
            </li>
            <li>Email addresses and links are taken out of its words and its numbers&apos; names.</li>
            {roomChat ? (
              <li>
                While it&apos;s on, <Open href="/help/ask-the-room">Ask the room</Open> can answer from it.
              </li>
            ) : null}
            <li>
              Before a story for an investor round goes on, YouGrow shows this reminder: &quot;{STORY_UK_REMINDER}&quot;
            </li>
          </UL>
          <Messages
            rows={[
              [S.emptyParts(STORY_PART_WORDS.problem), "The deck has no slide for that part, its headline only names the section and it has no points, or its lines name a number the deck still needs."],
              [S.noNumbers, "The deck has none with a figure yet, or only charts in another language. Add a number, or fill its gaps, then press " + S.fill + " again."],
              [S.terms, "The deck's own check on The ask says the same. A number named as a valuation starts unticked. It is a reminder: you can still save."],
              [S.termsUnread, "The deck it was filled from is in another language, so the reminder above can't run on it."],
              [S.deckGone, "Someone deleted that deck. The numbers you ticked stay too. Fill it from another deck when you like."],
              [S.otherKit.investor, "The room is on the list for a loan or a grant now. Switch it back to bring the story back."],
              [S.otherKit.funding, "The room is on the list for an investor round now. Switch it back to bring the story back."],
              [STORY_MESSAGES.deck_gone!, "Someone deleted the deck, or it has had so many versions since that the one you filled from isn't kept."],
              [STORY_MESSAGES.wrong_kit!, "Someone switched the room's list while you had the page open. Nothing was saved."],
              [STORY_MESSAGES.changed!, "Another admin saved it, or turned it on or off, after you opened the page. You read their words before yours replace them."],
              [S.boxesClosed, "The boxes were open when you picked the other list. Press " + S.write + " or " + S.change + " to start again."],
              [STORY_MESSAGES.empty!, "A story with no words and no numbers has nothing to show."],
            ]}
          />
        </>
      ) : null}

      {roomDrive ? (
        <>
          <H2 id="drive-checks">Files picked from Drive</H2>
          <P>
            Under an item with a picked file, the Room tab shows the file, for example &quot;
            {D.file("Seed deck v7", "Google Slides", "2 days ago")}&quot;, when it was last checked, and what the check found.
          </P>
          <UL>
            <li>
              YouGrow checks the file when you pick it, when an admin presses <strong>{D.checkAgain}</strong>, and when someone opens the
              Room tab, for up to 10 files not checked for 6 hours.
            </li>
            <li>
              Pasting another link, or choosing another place for where it lives, drops the file and its checks. The link you paste
              stays. Clearing where it lives keeps the file.
            </li>
            <li>
              A file Google can only say so much about, such as one in a shared drive or one you can&apos;t share, shows no line about who can
              open it.
            </li>
            <li>
              While the connection is paused, disconnected or signed out, YouGrow can&apos;t check the file. What Drive said at the last
              check stays, with that check&apos;s date: the file was in the trash, Drive couldn&apos;t find it or didn&apos;t let YouGrow check it,
              or anyone with the link or anyone on the internet could open it. A check Drive answers, or picking the file again, replaces
              it.
            </li>
            <li>
              An investor&apos;s room page shows no {ROOM_WORDS.open} for a file in the trash or one Drive can&apos;t find, and doesn&apos;t
              count it as ready. It reads the last check Drive answered, even while the connection can&apos;t be used, and never asks
              Drive. People a trashed file is shared with may still open it until it&apos;s deleted forever.
            </li>
          </UL>
          <Messages
            rows={[
              [D.link, "Change the file's sharing in Drive to only the people you add, then press Check again."],
              [D.public, "Change the file's sharing in Drive, then press Check again."],
              [D.people, "Investors you send the room to need access from you in Drive, or they see Google's request access screen."],
              [D.domain, "Add investors in Drive, or they see Google's request access screen."],
              [D.trashed, "Its owner, or a manager of its shared drive, can restore it and change its sharing, or delete it forever. Then press Check again."],
              [D.gone, "Pick the file again, or paste a new link with Edit."],
              [D.noAccess, "Pick the file again so Drive lets YouGrow check it."],
              [
                D.lastTrashed("12 Dec"),
                "Its owner, or a manager of its shared drive, can restore it and change its sharing, or delete it forever. Once the connection works again, press Check again.",
              ],
              [D.lastGone("12 Dec"), "Pick the file again, or paste a new link with Edit."],
              [D.lastNoAccess("12 Dec"), "Once the connection works again, pick the file again so Drive lets YouGrow check it."],
              [D.lastPublic("12 Dec"), "Change the file's sharing in Drive. Once the connection works again, press Check again."],
              [D.lastLink("12 Dec"), "Change the file's sharing in Drive to only the people you add. Once the connection works again, press Check again."],
              [D.paused, "Resume the connection on Settings › Connections › Connected, then press Check again."],
              [D.disconnected, "Connect the account again from Browse, then pick the file again."],
              [D.signinEnded, "Press Sign in again on the connection's card, then press Check again."],
            ]}
          />
        </>
      ) : null}

      {roomViews ? (
        <>
          <H2 id="papermark-views">Who opened a Papermark link</H2>
          <P>
            For an item whose file lives in {ROOM_WHERE_WORDS.papermark}, the Room tab shows under it how often its link was opened, for
            example &quot;{VW.opened(7, 3)}&quot;. When your YouGrow names people from connected tools, a second line names the people in
            your People who opened it, with when and for how long, for example &quot;{VW.person("Ada Example", "2 days ago", "4 min")} ·{" "}
            {VW.more(2)}&quot;.
          </P>
          <UL>
            <li>
              YouGrow reads it from a Papermark connection on Settings › Connections › Connected that has both{" "}
              <strong>{CONNECTED_COPY.members}</strong> and <strong>{CONNECTED_COPY.vizzy}</strong> ticked. It finds the item by its link:
              capitals in the site&apos;s name, a leading www., a slash at the end and anything after a ? or # make no difference, and a
              link with /view/ and its id is found by that id too.
            </li>
            <li>
              A link to one document inside a data room (it has /d/ after the link&apos;s id) shows no totals and no one: Papermark counts
              views for the data room&apos;s own link, whichever document someone opened. When your YouGrow names people, add that link
              as an item to see who opened the room.
            </li>
            <li>
              It checks when someone opens the Room tab, for up to 3 items not checked for an hour (1 when it names people, so an
              admin&apos;s <strong>{VW.checkAgain}</strong> still fits in Papermark&apos;s limit), and when an admin presses{" "}
              <strong>{VW.checkAgain}</strong>. An item with no check yet shows &quot;{VW.notChecked}&quot;. A check that couldn&apos;t
              finish keeps the last one and waits an hour too, so the other items get their turn. When YouGrow&apos;s own limit on
              Papermark calls stops a check, the item doesn&apos;t wait: it goes first next time. When YouGrow can&apos;t check who is in
              your People, the item waits 10 minutes instead of an hour. When your YouGrow starts naming people, items checked before
              are checked again.
            </li>
            <li>
              Only people already in your People are named. Anyone else who opened the link is only counted, as &quot;{VW.more(1)}&quot;,
              or &quot;{VW.outside(1)}&quot; when no one is named: YouGrow keeps no email address or name for them.
            </li>
            <li>
              Names come from the email a visitor types into Papermark. Papermark checks that the email is theirs only when Verify email
              is on for the link, so without it, someone could type another person&apos;s email.
            </li>
            <li>
              The Room tab names each person in one line, with the name read from People each time: YouGrow keeps only their place in
              People. Delete someone from People and they drop off the item, counted with everyone else. When your YouGrow stops naming
              people, the next time the Room tab opens drops them from every item.
            </li>
            <li>One check reads a link&apos;s newest 500 views. When there are more, a line says the list may go on.</li>
            {roomViewsPerson ? (
              <li>
                On the page of a person on your Investors board, an admin sees the items they opened, for example &quot;
                {VW.personOpened(VW.personItem("Pitch deck", "2 days ago", "4 min"))}&quot;.
              </li>
            ) : null}
            <li>
              A data room link in Papermark has no totals, so the first line says so. When your YouGrow names people, those who opened it
              are still named. When some visitors typed no email, a line says to turn on Require email, for either kind of link.
            </li>
            <li>
              Pasting another link on the item, choosing another place for where it lives or clearing it{roomDrive ? ", or picking a file from Drive," : ""} drops
              the last check.
            </li>
          </UL>
          <Messages
            rows={[
              [VW.needsEmail, "Papermark only knows who someone is from the email they type. Turn on Require email on that link in Papermark, and Verify email so Papermark checks it."],
              [VW.noTotals, "Papermark gives totals only for a document link. Who opened it is still shown when your YouGrow names people."],
              [VW.noLinkTotals, "Papermark had no totals for that document link when YouGrow asked. The next check asks again."],
              [VW.inRoom, "Add the data room's own link, the one without /d/ and a document after it, as another item that lives in Papermark."],
              [VW.inRoomNoNames, "A data room's own link shows no totals either, and shows who opened the room only when your YouGrow names people."],
              [VW.notListed, "Check the item has the link Papermark gives you for sharing, from the account you connected."],
              [VW.noConnection, `Connect Papermark from Browse, then tick ${CONNECTED_COPY.members} and ${CONNECTED_COPY.vizzy} on its row on Connected.`],
              [VW.peopleMore, "One check reads a link's newest 500 views, so people who only opened it before those aren't listed."],
              [VW.untimed, "YouGrow asks Papermark for each time spent on its own. When that stops partway, the people after show no time. The next check asks again."],
              [VW.cutShort, "YouGrow reads up to 500 of your Papermark links in one check. Check the item has the link Papermark gives you for sharing."],
              [VW.failed, `An admin can press ${VW.checkAgain} to see why. The last check that finished still shows.`],
              [VW.peopleTried, "YouGrow's own look at your People didn't answer, not Papermark. Nothing new was kept, and YouGrow tries again in 10 minutes."],
            ]}
          />
        </>
      ) : null}

      {raiseCapTable ? (
        <>
          <H2 id="cap-table">Your cap table under three items</H2>
          <P>
            With your cap table tool connected, such as Carta, the Room tab shows one line from it under{" "}
            <strong>{starterItem("s_cap_table")?.name}</strong>, <strong>{starterItem("s_option_pool")?.name}</strong> and{" "}
            <strong>{starterItem("s_earlier_rounds")?.name}</strong>, for example &quot;From Carta: 10,000,000 fully diluted, 4 share classes. Add
            Carta&apos;s export as the file.&quot; Only your team sees these lines.
          </P>
          <UL>
            <li>
              YouGrow reads it from a cap table connection on Settings › Connections › Connected that has both{" "}
              <strong>{CONNECTED_COPY.members}</strong> and <strong>{CONNECTED_COPY.vizzy}</strong> ticked, each time the Room tab opens
              with at least one of these three items shown, as the person who opened it. With all three hidden, or on a list without
              them, nothing is read. The read keeps no figure: the connection&apos;s activity only says who read it and when.
            </li>
            <li>
              Totals only: fully diluted shares, share classes, the option pool, the latest round and the cash it raised, the latest
              priced round&apos;s post money valuation, and SAFEs and notes. Never who holds what. A round whose cash your tool lists
              in more than one entry, such as in two currencies, shows the first entry, named, such as &quot;$500,000 raised in
              USD&quot;, never as the round&apos;s total. An amount your tool gives with no currency is left out, and the Room says so; when that is the latest
              priced round&apos;s post money, no older round&apos;s takes its place. When nothing else from the rounds can be shown
              because your tool&apos;s login can&apos;t see them, the Room says that instead. When your tool gives some figures in a
              form YouGrow can&apos;t read, or more rows than YouGrow reads at once, the line says what YouGrow left out, and a round
              whose cash is in more than one entry says that it shows only the first.
            </li>
            <li>
              Investors never see these lines: not on their room page, in Ask the room or in what Vizzy says about the room. Decks and
              investor updates never show cap table figures either.
            </li>
            <li>Marking an item Ready still needs your own link to the file, such as the export from your cap table tool.</li>
            <li>
              When your cap table can&apos;t be read at all, such as after too many reads or a sign in that ended, one line says why
              under the first of the three items the room shows. Hiding that item reads the cap table again.
            </li>
            {applicationsCapTable ? (
              <li>
                Each application draft is offered these figures once, as one list for the whole application, and an answer that holds
                one isn&apos;t flagged as made up: <Open href="/help/application-drafts#cap-table">Application drafts</Open> says how.
              </li>
            ) : null}
          </UL>
          <Messages
            rows={[
              [CAP_TABLE_COPY.none, `Connect your cap table tool from Browse, then tick ${CONNECTED_COPY.members} and ${CONNECTED_COPY.vizzy} on its row on Connected.`],
              [capUnpickedWords("Carta", "company"), "Carta is signed in, but nobody has chosen which company this brand reads. The person who signed in chooses it on the connection's row on Connected."],
              [CAP_TABLE_COPY.busy, "YouGrow reads your cap table tool at most a few times a minute and a set number of times an hour for your brand. Open the Room tab again later: after a lot of reads in one hour, it can take up to an hour."],
              [CAP_TABLE_COPY.roomLost, "The Room tab couldn't reach your cap table, or YouGrow couldn't read its answer. Open the Room tab again later; the rest of the room works as before."],
              [capWhyWords("role_refused", "Carta"), "The Carta login that was connected can't see that part. A Carta admin can give that login more access, then open the Room tab again."],
              [capWhyWords("signin_again", "Carta"), "Carta ended YouGrow's sign in. Only the person who connected Carta can sign in again, on the connection's row on Connected."],
              [capWhyWords("account_refused", "Carta", "company"), "The Carta login can't read the company this brand picked any more, or Carta answered for another company. Whoever connected Carta signs in again with a login that can see it, or picks another company, on Connected."],
              [capWhyWords("account_unconfirmed", "Carta", "company"), "Carta's answer didn't say which company it was for, so YouGrow showed nothing rather than guess. Open the Room tab again; if it stays, sign in to Carta again on Connected."],
              [capWhyWords("paused", "Carta"), "Someone paused the connection on Connected. An admin presses Resume on its row."],
              [capWhyWords("slowed", "Carta", "company", { minutes: 12 }), "Carta asked YouGrow to slow down, so reading it is paused for a while and starts again by itself. When YouGrow knows when, the line says so."],
              [capWhyWords("no_read_grant", "Carta"), `The connection isn't given to members and Vizzy. An admin ticks ${CONNECTED_COPY.members} and ${CONNECTED_COPY.vizzy} on its row on Connected.`],
              [capWhyWords("connector_off", "Carta"), "Carta is switched off on this copy of YouGrow. Ask whoever runs it to turn it on."],
              [capWhyWords("failed", "Carta"), "Carta didn't answer this time. Open the Room tab again later."],
            ]}
          />
        </>
      ) : null}

      {roomVizzy ? (
        <>
          <H2 id="ask-vizzy">Ask Vizzy about your room</H2>
          <P>
            Ask &quot;{ROOM_VIZZY_WORDS.askPrompt}&quot; in Ask Vizzy, or press <strong>{ROOM_VIZZY_WORDS.ask}</strong> on the Room tab. Vizzy
            says how many items are ready and asks about one missing item at a time.
          </P>
          <UL>
            <li>Vizzy reads each item&apos;s name, status, where it lives and your note. It never sees a link and never opens a file.</li>
            {roomDrive ? (
              <li>
                For a file picked from Drive, Vizzy reads its name, kind and edit date and the line under it from the last check, such as
                &quot;{D.link}&quot;, and tells you about a warning. It never sees the file&apos;s link and never changes who can open it.
              </li>
            ) : null}
            {roomViews ? (
              <li>
                For an item in Papermark, Vizzy reads the same lines about who opened its link, from the last check. It never sees an
                email address.
              </li>
            ) : null}
            {roomStory ? (
              <li>
                Vizzy reads <Open href="#your-story">your story</Open> and whether investors see it. It never writes it, changes it or turns it
                on.
              </li>
            ) : null}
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
        {roomDrive ? <li>A file you pick from Drive shows its name and &quot;{D.checked("just now")}&quot; under its item.</li> : null}
        {roomViews ? <li>An item with a Papermark link shows how often it was opened and &quot;{VW.checked("just now")}&quot; under it.</li> : null}
        {roomStory ? <li>With {S.title} turned on, a room link opened in a private window shows it above the files.</li> : null}
        {raiseCapTable ? <li>With your cap table connected, the Cap table item shows a line that starts &quot;From&quot; and your tool&apos;s name.</li> : null}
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
          ...(roomDrive
            ? ([
                [ROOM_MESSAGES.not_signer!, "Google's Picker shows the whole Drive of the account it opens on, so only the admin who connected it picks with it."],
                [ROOM_MESSAGES.file_gone!, "The file was deleted, or that Google account can't open it any more."],
                [ROOM_MESSAGES.file_no_access!, "Drive refused this file. Pick it again in the Picker."],
                [ROOM_MESSAGES.file_no_link!, "Drive sent no link to open the file with, so there is nothing to put on the item."],
                [ROOM_MESSAGES.drive_paused!, "An admin paused the connection. Resume it, then pick or check again."],
                [ROOM_MESSAGES.drive_disconnected!, "The Google account was disconnected. Connect it again, then pick the file again."],
                [ROOM_MESSAGES.drive_signin_ended!, "Google ended the sign in, for example after a password change. Sign in again on the connection's card."],
                [ROOM_MESSAGES.drive_vault_unconfigured!, "This copy of YouGrow is missing a setting it needs to keep sign ins safe. Ask whoever runs it to add it, then try again. Nothing was changed."],
                [ROOM_MESSAGES.drive_signin_unconfigured!, "This copy of YouGrow is missing its Google sign in settings, so signing in again won't help. Ask whoever runs it to set them up, then try again. Nothing was changed."],
                [
                  ROOM_MESSAGES.drive_held!,
                  "Calls on that Google connection failed several times, or Google asked YouGrow to slow down, so YouGrow waits up to an hour before calling again. The connection shows Paused on Settings › Connections › Connected until then. Nothing was changed.",
                ],
                [ROOM_MESSAGES.drive_later!, "Too many requests at once, at Google or within YouGrow's own limits, or Google didn't answer in time. Nothing was changed."],
                [ROOM_MESSAGES.no_file!, "Someone pasted another link on the item since the page loaded."],
              ] as Array<[string, string]>)
            : []),
          ...(roomViews
            ? ([
                [ROOM_MESSAGES.no_papermark_link!, "Someone changed the item's link, or where it lives, since the page loaded."],
                [
                  ROOM_MESSAGES.views_later!,
                  "Papermark allows only so many calls a minute, and YouGrow has its own limit too. The last check that finished still shows. When Papermark said to slow down, the try shows under it and the item waits an hour; when it was YouGrow's own limit, nothing is noted and the item goes first next time.",
                ],
                [ROOM_MESSAGES.views_slow!, "The last check that finished still shows, with this try under it. The item is checked again in an hour."],
                [ROOM_MESSAGES.views_paused!, "An admin paused it, or YouGrow paused it for a while after Papermark asked it to slow down. An admin can resume it there."],
                [ROOM_MESSAGES.views_people!, "Nothing new was kept, and the item stays as it was, with this try under it. YouGrow tries again in 10 minutes."],
                [ROOM_MESSAGES.views_failed!, "The connection's row says if Papermark turned the token down or your plan has no API."],
              ] as Array<[string, string]>)
            : []),
        ]}
      />

      <NextPage slug="data-room" ideaWords={ideaWords} />
    </article>
  );
}
