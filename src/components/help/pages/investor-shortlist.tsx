import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import type { HelpBodyProps } from "@/lib/help/pages";
import { LIST_REVIEW, LIST_WORDS } from "@/lib/lists/words";
import { isRaiseBriefEnabled } from "@/lib/raise/brief/flags";
import { BRIEF_WORDS } from "@/lib/raise/brief/words";
import { FIND_WORDS } from "@/lib/raise/find/words";
import { firmsLine, SHORTLIST_WORDS } from "@/lib/raise/shortlist/words";

/**
 * /help/investor-shortlist, shown only while RAISE_SHORTLIST_ENABLED is on. The card's words are
 * quoted from src/lib/raise/shortlist/words.ts and the lists' words, so the page says what the
 * screens say. The examples use a made-up app, Acme, and made-up funds. While RAISE_BRIEF_ENABLED is on
 * (`raiseBrief`) the round comes from What you're raising first.
 */
export default function InvestorShortlistHelp({ ideaWords, raiseBrief = isRaiseBriefEnabled() }: HelpBodyProps = {}) {
  const raising = (
    <>
      <strong>{BRIEF_WORDS.raising}</strong> saved in <Open href="/help/investors-and-funding#find-investors">{FIND_WORDS.button}</Open>
    </>
  );
  return (
    <article>
      <H1>Investors that fit</H1>
      <Lead>
        Ask Vizzy which investors on your board fit your brand. It reads each firm&apos;s own fields, says why each one fits, and
        puts the people at the firms you pick in a shortlist list for you to add.
      </Lead>
      <Meta items={["A minute", "Admins add the shortlist, the team reads", "Before you send intros"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              The Investors board with firms on it: paste your list from the board with{" "}
              <Open href="/help/investor-intros#pasted">a stage picked</Open>, with a web address or a firm name for each investor
            </li>
            <li>
              Your category saved in the <Open href="/help/brand-map">brand map</Open>, and {raiseBrief ? <>{raising}, or </> : null}an
              investor deck in the <Open href="/help/raise-kit">Raise kit</Open> for its round. Without them, Vizzy asks.
            </li>
            <li>The Raise kit on your plan</li>
          </>
        }
        unlocks={
          <>
            <li>The firms that fit, best first, each with why</li>
            <li>A shortlist list of the people at those firms, added when you say so</li>
          </>
        }
      />

      <H2 id="ask">Ask for a shortlist</H2>
      <Steps>
        <li>
          In Ask Vizzy, ask for example &quot;Which investors on my board should I contact first? They should fit our category.&quot;
        </li>
        <li>
          Vizzy reads every firm on your board with its fields, whatever you called them, such as stages, sectors or how many
          investments it made, and your category and {raiseBrief ? "what you're raising" : "round"}. With no round{" "}
          {raiseBrief ? "saved or " : ""}on your decks, it asks which round you are raising.
        </li>
        <li>It answers with the firms that fit, best first, each with one line on why, and which firms it left out.</li>
        <li>
          Say yes to a shortlist. Vizzy shows one card under its reply that adds the people at those firms, such as &quot;
          {firmsLine(["Meadow Seed Fund", "Harbour Health"], 6)}&quot;. Choose <strong>{LIST_REVIEW.addAction}</strong>, then{" "}
          <strong>{LIST_REVIEW.addButton(9, "person")}</strong> in the box that opens on the list.
        </li>
      </Steps>
      <P>
        With no list by that name yet, Vizzy fills in New list for you. {SHORTLIST_WORDS.draftNote} Save it, and the new list opens
        with the box showing: press <strong>{LIST_REVIEW.addButton(9, "person")}</strong>, or <strong>{LIST_WORDS.dismiss}</strong>.
        Closed it to decide later? The top of the list says &quot;{LIST_REVIEW.waiting(9, "person", "Shortlisted")}&quot; Press{" "}
        <strong>{LIST_REVIEW.waitingAction}</strong> to open the box again. The card waits in Review too.
      </P>
      <P>{SHORTLIST_WORDS.progress}</P>

      <H2 id="what-it-reads">What Vizzy reads</H2>
      <UL>
        <li>Firms, never people: their names, web addresses and the fields Vizzy may read, and how many of their people are at each stage.</li>
        <li>A text field only as whether it is set. To use its words, Vizzy reads one firm at a time, with people&apos;s names and addresses taken out.</li>
        <li>Nobody is added to a list, contacted or emailed until you choose to. Intros are drafted on each investor&apos;s page.</li>
      </UL>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>Vizzy names firms from your board, not public directories, and each reason matches that firm&apos;s fields.</li>
        <li>The box on the list counts the people at the firms you picked, and adds them to the list at its first stage.</li>
      </Checks>

      <H2 id="messages">Messages you might see</H2>
      <Messages
        rows={[
          [SHORTLIST_WORDS.notAdded, "The people at those firms are already in the list, or no longer linked to them. Ask Vizzy for a shortlist again."],
          [SHORTLIST_WORDS.off, "Ask whoever runs your YouGrow to add the Raise kit to your plan."],
        ]}
      />

      <NextPage slug="investor-shortlist" ideaWords={ideaWords} />
    </article>
  );
}
