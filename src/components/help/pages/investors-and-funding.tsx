import { H1, H2, Lead, P, Pairs, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { isConnectorInvestorsEnabled } from "@/lib/connectors/flags";
import { isPasteEnabled } from "@/lib/crm/paste/flags";
import { PUBLIC_LIST } from "@/lib/crm/paste/publicLists";
import { boardStageHint, PASTE_WORDS } from "@/lib/crm/paste/words";
import { isListsEnabled } from "@/lib/lists/flags";
import { LIST_WORDS } from "@/lib/lists/words";
import type { HelpBodyProps } from "@/lib/help/pages";
import { LOOP_RULES } from "@/lib/loops/registry";
import { QUIET_AFTER_CHOICES } from "@/lib/types/ruleNumbers";
import { QUIET_AFTER_DAYS } from "@/lib/raise/pipeline/due";
import { isInvestorQuietLearningEnabled, isRaiseFollowupsEnabled } from "@/lib/raise/pipeline/flags";
import { FIELD_PRESETS, FUNDING_STAGES, RAISING_STAGES, ROOM_SHARED_PRESET } from "@/lib/raise/pipeline/presets";
import { BOARD_WORDS, NOUNS, PASS_WORDS, QUIET_WORDS, REVIEW_WORDS, SETUP_WORDS } from "@/lib/raise/pipeline/words";
import { isFoundFirmsEnabled } from "@/lib/raise/find/flags";
import { isPickSheetEnabled, isRaiseBriefEnabled } from "@/lib/raise/brief/flags";
import { ROUND_LABEL, SECTOR_LABEL } from "@/lib/raise/brief/labels";
import { allWritten, atStage, BRIEF_FROM, BRIEF_MESSAGES, BRIEF_WORDS, GROUP_WORDS, inPeople, noneFit, searchWith, seeAll, silentLine, STAGE_LABEL } from "@/lib/raise/brief/words";
import { SHEET_WORDS } from "@/lib/crm/paste/sheetWords";
import { atFirmFound, elsewhereLine, FIND_MESSAGES, FIND_WORDS, FOUND_DAYS, foundSource, NEXT_LINE, NEXT_LINE_HERE, nobodyLine, placedLine, showingLine, startLine, suggestLine, worksThere } from "@/lib/raise/find/words";
import { RAISE_AREAS, RAISE_REASONS } from "@/lib/raise/reasons";
import { isStaleIntrosEnabled, isFollowUpDraftsEnabled } from "@/lib/raise/said/flags";
import { INTRO_WORDS } from "@/lib/raise/said/words";
import type { RaiseBriefAnswers } from "@/lib/types/raiseBrief";

/**
 * /help/investors-and-funding (RAISE_PIPELINE_ENABLED): Set up for raising or funding in Settings ›
 * Data model, the board on People, why each one passed, and Vizzy's counts. Follow-ups in Review
 * show while RAISE_FOLLOWUPS_ENABLED is on too (`raiseFollowUps`; the How to drawer passes the
 * shell's answer), Paste a list on the board while RAISE_PASTE_ENABLED is on (`paste`), Find
 * investors while finding them through a connected tool is on too (`findInvestors`), and A person at
 * each firm while RAISE_FOUND_FIRMS_ENABLED is as well (`foundFirms`). While RAISE_BRIEF_ENABLED is on
 * (`raiseBrief`) Find investors is a page of its own, with or without a tool, and with Google Drive on too
 * (`pickSheet`) it takes a Google Sheet. Whose intro says an old number shows
 * while RAISE_STALE_INTROS_ENABLED is on (`staleIntros`), and that a quiet one opens where a follow-up is
 * drafted while RAISE_FOLLOWUP_DRAFTS_ENABLED is (`followUpDrafts`). A brand's own Quiet after, and the
 * offer of a longer one, show while INVESTOR_QUIET_LEARNING_ENABLED is on (`quietAfter`). Every word it quotes is the app's own (src/lib/raise/pipeline/words.ts, src/lib/crm/paste/words.ts for pasting
 * and src/lib/raise/find/words.ts for finding), and the reason table comes from src/lib/raise/reasons.ts, so neither
 * can drift. Client safe: the drawer loads it in the browser, so it imports no server code
 * (help.test.ts checks the 14 day expiry and the board's address against the server's).
 */

/** People › Investors (BOARD_HREF in src/lib/raise/pipeline/setup.ts). */
const BOARD_HREF = "/admin/crm?tab=investors";
/** A follow-up nobody decides goes after this many days (FOLLOWUP_EXPIRY_DAYS in followups.ts). */
const EXPIRY_DAYS = 14;

/** A home refill business, for Find investors' own page. */
const EXAMPLE: RaiseBriefAnswers = { round: "pre_seed", amount: 250_000, currency: "GBP", sectors: ["home"], country: "GB", stage: "idea" };

/** "Research, Contacted and Passed". */
const list = (words: readonly string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : (words[0] ?? ""));
const names = (items: ReadonlyArray<{ label: string }>) => list(items.map((i) => i.label));
const reasonNames = (audience: string) => list(RAISE_REASONS.filter((r) => r.audience === audience).map((r) => r.label));

export default function InvestorsAndFundingHelp({ raiseFollowUps = isRaiseFollowupsEnabled(), paste = isPasteEnabled(), lists = isListsEnabled(), findInvestors = isConnectorInvestorsEnabled(), foundFirms = isFoundFirmsEnabled(), raiseBrief = isRaiseBriefEnabled(), pickSheet = isPickSheetEnabled(), staleIntros = isStaleIntrosEnabled(), followUpDrafts = isFollowUpDraftsEnabled(), quietAfter = isInvestorQuietLearningEnabled() }: HelpBodyProps = {}) {
  // YouGrow's own number, and that an admin may have changed it while they can.
  const daysAgo = quietAfter ? `${QUIET_AFTER_DAYS} or more days ago, or as many as your ${QUIET_WORDS.label} says,` : `${QUIET_AFTER_DAYS} or more days ago`;
  // The firms picked become a Paste a list card, so finding them needs that on too.
  const find = findInvestors && paste;
  const found = find && foundFirms;
  // Find investors' own page, which adds a person at any firm on the brand's lists.
  const own = raiseBrief && paste;
  const atFirms = own || found;
  return (
    <article>
      <H1>Investors and funding</H1>
      <Lead>
        {raiseFollowUps
          ? "Keep a raise, or a loan or grant, on People: one press sets up the fields, a board shows who is at which stage, and Review reminds you who has gone quiet."
          : "Keep a raise, or a loan or grant, on People: one press sets up the fields, and a board shows who is at which stage and why each one passed."}
      </Lead>
      <Meta items={["About 5 minutes", "Admins set it up and move people; your whole team reads it", "Once per brand"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>The board turned on in your copy of YouGrow</li>
            <li>An admin on your brand&apos;s team</li>
          </>
        }
        unlocks={
          <>
            <li>A board of everyone you are raising from or applying to</li>
            <li>Why each one said no, counted</li>
            {own ? <li>Which investors on your own lists fit what you&apos;re raising</li> : null}
            {raiseFollowUps ? <li>Follow-ups in Review</li> : null}
          </>
        }
      />

      <H2 id="set-up">Set up for raising or funding</H2>
      <Steps>
        <li>
          Open <Open href="/admin/account/data-model">Settings › Data model</Open>. The <strong>{SETUP_WORDS.title}</strong> box is at the
          top, for admins.
        </li>
        <li>
          Pick <strong>{SETUP_WORDS.kits.raising.button}</strong> for investors, or <strong>{SETUP_WORDS.kits.funding.button}</strong> for a
          loan or a grant. The one that fits your business comes first.
        </li>
        <li>
          Pick <strong>{SETUP_WORDS.amountsIn}</strong>: the currency of the Cheque field. It starts from your brand&apos;s time zone.
        </li>
        <li>
          Read what the press adds, which of your own fields it uses, and what it keeps as it is. Nothing changes yet, and the button
          waits until the box shows the kit and currency you picked.
        </li>
        <li>
          Press the button. It says what it added and where the board is, with <strong>{SETUP_WORDS.openBoard}</strong>.
        </li>
      </Steps>
      <P>
        Both add the same {FIELD_PRESETS.length} fields to People: {names(FIELD_PRESETS)}. {SETUP_WORDS.kits.raising.button} gives Stage{" "}
        {names(RAISING_STAGES)}. {SETUP_WORDS.kits.funding.button} gives Stage {names(FUNDING_STAGES)}, and Relationship gains Lender and
        Bank. A brand raising from investors and applying for a loan can press both: one board holds both sets of stages.
      </P>
      <P>
        Fernhill Plants (a made-up plant shop) is applying for a bank loan. An admin presses {SETUP_WORDS.kits.funding.button}: Stage gets
        Plan, Applied, Decision, Funds in and Passed, Relationship gets Lender and Bank, and People gains a Funding tab.
      </P>
      <UL>
        <li>Pressing again adds only what is missing. With nothing missing it says so and saves nothing.</li>
        <li>
          Nothing you have is renamed or removed. A Stage field you already have is used as it is: your own stages keep their names and
          their place, and the missing ones go in beside the nearest ones. Research, Contacted, Meeting, Diligence, Committed and Passed
          become Research, Contacted, Replied, First meeting, Next meeting, Meeting, Diligence, Term sheet, Committed, Money in and Passed.
        </li>
        <li>
          A field of yours with a ready-made name, such as Stage, Tier or Cheque, is used rather than added again, and the box names it
          first: &quot;{SETUP_WORDS.uses(["Stage"])}&quot; With your own Stage it adds &quot;{SETUP_WORDS.usesStage("Stage")}&quot; If your
          Stage means something else, such as a customer&apos;s stage at a plant shop, rename it in Data model before you press.
        </li>
        <li>A field of yours with the same name but another type stays as it is, and the box says so. The board needs Stage to be a select or status field.</li>
        <li>A field or an option you archived stays archived and isn&apos;t added again. Bring it back in Data model if you want it.</li>
        <li>The press is saved as one change to your fields, by you. Renaming a field or a stage later doesn&apos;t move it off the board.</li>
        <li>
          Where <Open href="/help/investor-intros">investor intros</Open> are on, it also adds Deck sent, a text field I sent it fills
          with the deck version each investor got.
        </li>
      </UL>

      <H2 id="board">The board</H2>
      <P>
        Open <Open href={BOARD_HREF}>People › {NOUNS.raising.tab}</Open>, or {NOUNS.funding.tab} when you set up for funding
        only. Each stage is a column, in the order your Stage field has them, with a card for each person at that stage. Everyone on your
        team sees it.
      </P>
      <UL>
        <li>A card shows their name (or address), firm and tier, and opens their page.</li>
        <li>
          Their Next step date, such as &quot;{BOARD_WORDS.nextStep("2026-12-03")}&quot;, reads &quot;{BOARD_WORDS.nextStepWas("2026-12-03")}&quot;
          once it has passed.
        </li>
        <li>
          &quot;{BOARD_WORDS.quietFor(16)}&quot; when their Last touch was {daysAgo} while they are in a stage in play.
        </li>
        {raiseFollowUps ? (
          <li>
            A <strong>{BOARD_WORDS.followUpChip}</strong> chip while a follow-up for them waits in Review.
          </li>
        ) : null}
      </UL>
      <P>
        The top of the board says &quot;{BOARD_WORDS.guidance}&quot; and counts the people on it, such as &quot;
        {BOARD_WORDS.counts("raising", 31, 5, 2, QUIET_AFTER_DAYS)}&quot;. Quiet means in a stage in play with a Last touch{" "}
        {quietAfter ? daysAgo.slice(0, -1) : daysAgo}. Past their next step date means not yet in Money in, Funds in or Passed, with a Next step date
        before today. Days are your brand&apos;s own, in its time zone.
      </P>
      <P>
        Admins drag a card onto another column, or pick a stage from the card&apos;s <strong>{BOARD_WORDS.moveTo}</strong> menu, which works
        with a keyboard and on a phone. It changes their Stage, just as changing it on their page does. Members read the board only.
      </P>
      {staleIntros ? (
        <P>
          When a deck&apos;s numbers change, admins see who has an intro draft that still says an old one: &quot;{INTRO_WORDS.oldNumbersBoard(2)}&quot;
          and their names. Each name opens the Intro panel on their page, which says which number (
          <Open href="/help/investor-intros#old-numbers">When your deck&apos;s numbers change</Open>).
        </P>
      ) : null}
      {paste ? (
        <P>
          Admins add people and firms from a sheet with <strong>{PASTE_WORDS.button}</strong>, beside {BOARD_WORDS.howItWorks} (
          <Open href="/help/paste-a-list">Paste a list</Open>). The new people you paste join the board once they have a Stage: add
          a column named like your board&apos;s Stage field, which the empty board names for you, with one of your stages in each
          row, such as{" "}
          {RAISING_STAGES[0]!.label} ({FUNDING_STAGES[0]!.label} on a {NOUNS.funding.tab} board). It can go anywhere in the list, even
          beside the kit&apos;s own Stages column. An empty board says so: &quot;{boardStageHint("Stage")}&quot; Someone already in People is left as they are, so
          give them a Stage on their page. A firm with no one to reach goes to Companies, not onto the board
          {own ? (
            <>
              , and <Open href="/help/investors-and-funding#find-investors">Find investors</Open> shows it
            </>
          ) : null}
          . On an{" "}
          {NOUNS.raising.tab} board with no one on it yet, {PASTE_WORDS.button} opens {PUBLIC_LIST.title} too.
        </P>
      ) : null}
      {lists ? (
        <P>
          The board is also the <strong>{LIST_WORDS.investors}</strong> card on People&apos;s <strong>{LIST_WORDS.tab}</strong> tab.{" "}
          {LIST_WORDS.investorsCard} For anything else you work through in stages, such as beta testers or event partners, make a
          list of its own (<Open href="/help/lists-and-boards">Lists and boards</Open>).
        </P>
      ) : null}
      <UL>
        <li>{BOARD_WORDS.capped}</li>
        <li>
          A stage you archived in Data model shows as <strong>{BOARD_WORDS.archivedColumn}</strong> while people are still in it. Move them
          to a stage in use.
        </li>
      </UL>

      {quietAfter ? (
        <>
          <H2 id="quiet-after">Change when someone is quiet</H2>
          <P>
            At the top of the board, an admin sets <strong>{QUIET_WORDS.label}</strong> to {QUIET_AFTER_CHOICES.slice(0, -1).join(", ")} or{" "}
            {QUIET_AFTER_CHOICES.at(-1)} days. It is one number for your whole team: the board, the follow-ups in Review, each
            person&apos;s page and Vizzy all go by it.
          </P>
          {raiseFollowUps ? (
            <UL>
              <li>
                A longer one clears the follow-ups in Review that came up sooner. They come back once those people have been quiet for
                that long. A shorter one brings new ones the next morning.
              </li>
              <li>
                When your team dismissed {LOOP_RULES.quietDismissed.dismissed} of the last {LOOP_RULES.quietDismissed.of} follow-ups for
                someone quiet, the board asks an admin to use the next number up. <strong>{QUIET_WORDS.take(21)}</strong> changes it.{" "}
                <strong>{QUIET_WORDS.keep(QUIET_AFTER_DAYS)}</strong> leaves it, and YouGrow won&apos;t ask again until your team has
                answered {LOOP_RULES.offerRest} more.
              </li>
              <li>It never changes by itself, and only answers since it last changed count.</li>
            </UL>
          ) : null}
        </>
      ) : null}

      {own ? (
        <>
          <H2 id="find-investors">Find investors</H2>
          <P>
            See which investors on your own lists fit what you&apos;re raising, and who to write to at each. On an {NOUNS.raising.tab}{" "}
            board, an admin presses <strong>{FIND_WORDS.button}</strong>, beside {BOARD_WORDS.howItWorks}. It goes by the words
            on your lists, not AI, and nothing is sent.
          </P>
          <Steps>
            <li>
              Fill in <strong>{BRIEF_WORDS.raising}</strong> and press <strong>{BRIEF_WORDS.save}</strong>. What YouGrow knows already is
              there, with where it came from, such as &quot;{BRIEF_FROM.round}&quot;. You always type the amount yourself.{" "}
              <strong>{BRIEF_WORDS.change}</strong> opens it again.
            </li>
            <li>
              With no investors yet, add some: <strong>{PASTE_WORDS.button}</strong> takes{" "}
              {pickSheet ? (
                <>
                  the rows you copy, <Open href="/help/paste-a-list#google-sheet">{SHEET_WORDS.pick}</Open> reads one from the Google
                  Drive you connected,
                </>
              ) : (
                "a sheet of your own,"
              )}{" "}
              and <strong>{PUBLIC_LIST.title}</strong> names free directories to copy from. {BRIEF_WORDS.needsSite}
            </li>
            <li>
              Read the firms that fit under <strong>{BRIEF_WORDS.lists}</strong>. Beside each is what its list says: a tick for what
              fits, a cross for what doesn&apos;t, and a question mark for what YouGrow can&apos;t tell.
            </li>
            <li>Press a filter over the list to leave it out, and again to bring it back.</li>
            <li>
              Press <strong>{FIND_WORDS.draftIntro}</strong> where someone there is on your board, or{" "}
              <strong>{BRIEF_WORDS.addPerson}</strong> where nobody is.
            </li>
          </Steps>
          <P>
            A firm fits when its rounds or its sectors do and nothing on its list rules it out. For a home refill business raising
            £250,000 in the United Kingdom, that is:
          </P>
          <Pairs
            head={["What you say", "What a firm's list has to say"]}
            rows={[
              [ROUND_LABEL.pre_seed, `${ROUND_LABEL.pre_seed}, the same in other words such as Prototype, or any round. Only other rounds rule it out.`],
              [SECTOR_LABEL.home, `${SECTOR_LABEL.home}, a wider word such as Consumer, or any sector. Only other sectors rule it out.`],
              ["United Kingdom", "It invests there, in Europe or anywhere, or is based there. Investing only somewhere else rules it out, and being based abroad doesn't."],
              ["£250,000", "Its smallest cheque is that or less. Any more rules it out. A cheque in another currency is shown, never compared."],
              [STAGE_LABEL.idea, "It backs ideas or first versions. Wanting sales first rules it out."],
            ]}
          />
          <UL>
            <li>There is no score. Firms whose lists answer more of your filters come first, then the newest.</li>
            <li>
              YouGrow knows the usual words for rounds, sectors and places. One it doesn&apos;t know counts as not known, never as a no.
              What a list says a firm leaves out is a no: &quot;No consumer&quot; rules out {SECTOR_LABEL.home}.
            </li>
            <li>
              A filter shows only when at least one list answers it. When none says which rounds or sectors, it tells you which columns
              to add: &quot;{silentLine(24, false)}&quot; When yours say it another way, it tells you that: &quot;{silentLine(24, true)}
              &quot;
            </li>
            <li>
              When nothing fits, it names the filter to leave out: &quot;
              {noneFit(24, { filter: "sector", fit: 6 }, EXAMPLE, "United Kingdom")}&quot;
            </li>
            <li>
              <strong>{seeAll(24)}</strong> shows the rest too, under {GROUP_WORDS.matches}, {GROUP_WORDS.written}, {GROUP_WORDS.unsaid} and{" "}
              {GROUP_WORDS.out}.
            </li>
            <li>
              A firm counts as written to once someone there is past your board&apos;s first stage, or has a day in Last touch or{" "}
              {ROOM_SHARED_PRESET.label}. When that is all of them it says so: &quot;{allWritten(4)}&quot; A stage you added yourself
              doesn&apos;t say either way, so the firm stays and names it: &quot;{atStage("Jo Example", "Shortlist")}&quot;
            </li>
            <li>
              Only investors are here: firms you add from this board, firms a connected tool found, and firms with someone on the board.
              A list you pasted before that counts when at least half its firms give a cheque, a fund size or several rounds. A
              customer&apos;s company is here only when it is one of those too.
            </li>
            <li>It lists firms, so an angel you added as a person with no firm is on the board and not here. One with an address at a company you have shows at that company.</li>
          </UL>
        </>
      ) : null}

      {find ? (
        <>
          {own ? <H2 id="search-with-a-tool">Search with a connected tool</H2> : <H2 id="find-investors">Find investors</H2>}
          <P>
            On an {NOUNS.raising.tab} board, admins can search for firms that fit through a tool that finds investors. Until one is
            connected {own ? `${FIND_WORDS.button} suggests` : "the board suggests"} it in one line, such as &quot;{suggestLine("Fund Finder", ["stage", "sector", "country"])}&quot;{" "}
            <strong>{FIND_WORDS.connect}</strong> opens that tool under Connections, and <strong>{FIND_WORDS.notForUs}</strong> hides the
            line for your whole brand. The tool stays in <Open href="/admin/account/connections/browse">Settings › Connections</Open>, and
            its steps are on <Open href="/help/connected-data">Connected data</Open>. A {NOUNS.funding.tab} board never shows it.
          </P>
          <Steps>
            {own ? (
              <li>
                In {FIND_WORDS.button}, press the button with the tool&apos;s name, such as <strong>{searchWith(["Fund Finder"])}</strong>.
              </li>
            ) : (
              <li>
                Press <strong>{FIND_WORDS.button}</strong>, beside {BOARD_WORDS.howItWorks}.
              </li>
            )}
            <li>
              Pick what fits: {FIND_WORDS.stage}, {FIND_WORDS.sector}, {FIND_WORDS.where} and {FIND_WORDS.closed}, as far as the tool can
              search by them. {own ? `They start from ${BRIEF_WORDS.raising}, and it says which.` : `${FIND_WORDS.stage} starts at the round your investor deck is for.`}
            </li>
            <li>
              Press <strong>{FIND_WORDS.search}</strong>. Each search uses one of your plan&apos;s reads with that tool, and the panel says how
              many you have used.
            </li>
            <li>
              Tick the firms you want and press Review. That searches once more, so the details come from the tool and not from your
              browser.
            </li>
            <li>
              Check the card, as you would a pasted list, and add them. It waits in Review for 7 days if you leave it.
            </li>
          </Steps>
          <UL>
            <li>
              A search shows as many as the tool gives at once: &quot;{showingLine(10, 35, true, "country")}&quot; They come in the
              tool&apos;s own order, not ranked for you.
            </li>
            <li>
              A firm marked &quot;{FIND_WORDS.here}&quot; can&apos;t be ticked. One with no website of its own can&apos;t either, as Companies
              keeps each firm by its web address.
              {own ? ` If one you have already isn't under ${BRIEF_WORDS.lists}, paste its name and web address here to show it.` : ""}
            </li>
            <li>Searching keeps nothing. Each firm you add says which tool it came from and when.</li>
            <li>
              Once you have added some, your search is still there with those marked &quot;{FIND_WORDS.here}&quot;, so you can pick more
              from it.
            </li>
            <li>
              The firms go to Companies, not onto the board. The last screen says so: &quot;{own ? NEXT_LINE_HERE : NEXT_LINE}&quot;
              {atFirms ? (
                <>
                  {" "}
                  Its <strong>{FIND_WORDS.addPeople}</strong> button is the quick way, as below.
                </>
              ) : null}
            </li>
            {atFirms ? (
              <li>
                You can start a search from <Open href="/admin/account/connections/connected">Settings › Connections › Connected</Open>{" "}
                too: a tool that finds investors has <strong>{FIND_WORDS.button}</strong> on its card.
              </li>
            ) : null}
            <li>
              A plant shop raising to open a second site might search for pre-seed funds in food and drink in its own country, then widen
              the place when few match.
            </li>
          </UL>
        </>
      ) : null}

      {atFirms ? (
        <>
          <H2 id="a-person-at-each-firm">{FIND_WORDS.atEach}</H2>
          <P>
            {own ? (
              <>
                The board shows people, so a firm appears there once someone at it does. Until then {FIND_WORDS.button} says &quot;
                {BRIEF_WORDS.nobodyThere}&quot; beside it, or who you know there: &quot;{inPeople(["Jo Example"], 0)}&quot;
              </>
            ) : (
              <>
                The board shows people, so a firm you added from a search appears there once someone at it does. Until then the board tells
                admins how many are waiting, such as &quot;{nobodyLine(3)}&quot;
              </>
            )}
          </P>
          <Steps>
            {own ? (
              <li>
                Press <strong>{BRIEF_WORDS.addPerson}</strong> beside the firm. For every firm like it, press {seeAll(24)} and tick{" "}
                <strong>{BRIEF_WORDS.nobodyOnly}</strong>.
              </li>
            ) : (
              <li>
                Press <strong>{FIND_WORDS.addPeople}</strong> on that line, or on the last screen after you add firms.
              </li>
            )}
            <li>
              Find who to write to.{" "}
              {own ? null : (
                <>
                  <strong>{FIND_WORDS.profile}</strong> opens the firm&apos;s page in the tool that found it, where it has one.{" "}
                </>
              )}
              <strong>{FIND_WORDS.lookOnLinkedIn}</strong> opens a LinkedIn search for the firm&apos;s people in a new tab. YouGrow
              doesn&apos;t look anyone up.
            </li>
            <li>
              Type their {FIND_WORDS.firstName.toLowerCase()} and their {FIND_WORDS.reach}, then press <strong>{FIND_WORDS.addToBoard}</strong>.
              Their last name can wait.
            </li>
            <li>
              Press <strong>{FIND_WORDS.draftIntro}</strong> to go to the {INTRO_WORDS.title} panel on their page, as{" "}
              <Open href="/help/investor-intros">Investor intros</Open> explains.
              {own ? ` On a plan without the Raise kit it is ${FIND_WORDS.openPage}.` : ""}
            </li>
          </Steps>
          <UL>
            <li>
              They join your board&apos;s first stage with their firm filled in
              {own ? <>. Adding them sends nothing: you write to them yourself.</> : <>: &quot;{startLine(RAISING_STAGES[0]!.label)}&quot;</>}
            </li>
            <li>
              When someone in People works there already, they come first: &quot;{worksThere("Jo Example")}&quot; Press{" "}
              <strong>{FIND_WORDS.putOnBoard}</strong>, or <strong>{FIND_WORDS.someoneElse}</strong> for a new person.
            </li>
            <li>
              Someone in People already isn&apos;t added twice when you type the email address or LinkedIn page they have there:
              &quot;{placedLine("placed", "Jo Example", RAISING_STAGES[0]!.label)}&quot; Only an empty name, firm or Stage is filled in, so nobody
              moves back a stage.
            </li>
            <li>
              Their page says who added them, and where you found the firm, such as &quot;Added by hand by Sam Example on Fri 25
              Dec{atFirmFound(own ? "An event list" : foundSource("Fund Finder", "2026-12-24"))}.&quot;
            </li>
            {own ? null : (
              <li>
                A firm stops waiting once someone there has a Stage, or someone on the board has its name as their Firm. It also stops{" "}
                {FOUND_DAYS} days after you added it, so one you decide against goes by itself. It stays in Companies.
              </li>
            )}
          </UL>
        </>
      ) : null}

      <H2 id="passed">When someone passes</H2>
      <P>
        Moving someone onto Passed asks <strong>{PASS_WORDS.title}</strong> &quot;{PASS_WORDS.line}&quot;
      </P>
      <Steps>
        <li>Tap the area: {names(RAISE_AREAS)}.</li>
        <li>
          Tap the reason, then <strong>{PASS_WORDS.save}</strong>.
        </li>
        <li>
          <strong>{PASS_WORDS.blank}</strong> moves them with no reason. <strong>{PASS_WORDS.cancel}</strong> leaves them where they were.
        </li>
      </Steps>
      <Pairs head={["Area", "Reasons"]} rows={RAISE_AREAS.map((a) => [a.label, list(RAISE_REASONS.filter((r) => r.area === a.key).map((r) => r.label))])} />
      <UL>
        <li>
          A lender&apos;s reasons sit under Deal ({reasonNames("lender")}) and a grant&apos;s under Fit ({reasonNames("grant")}). On a
          Funding board they come first.
        </li>
        <li>Reasons you added to Pass reason yourself sit under Other.</li>
        <li>Each reason keeps a fixed key, so you can rename it in Data model and its count carries on.</li>
        <li>Moving someone out of Passed clears their reason. With no Pass reason field, a move onto Passed doesn&apos;t ask.</li>
      </UL>

      {raiseFollowUps ? (
        <>
          <H2 id="follow-ups">Follow-ups in Review</H2>
          <P>
            Review&apos;s <strong>{REVIEW_WORDS.title}</strong> lists people who need a nudge. YouGrow checks each morning, in your
            brand&apos;s time zone, and adds one when:
          </P>
          <UL>
            <li>someone in a stage in play has a Last touch {daysAgo}{quietAfter ? "" : ","} or</li>
            <li>someone not yet in Money in, Funds in or Passed has a Next step date before today.</li>
          </UL>
          <P>
            Each person gets one at most for each reason in each stage, and the same quiet spell or the same date never brings a second
            while they stay in that stage{quietAfter ? <>, unless a longer {QUIET_WORDS.label} cleared the first</> : null}. A row says how long they have been quiet, or that their next step date passed, and their stage,
            never their name: <strong>{REVIEW_WORDS.open}</strong> goes to their page.
          </P>
          <UL>
            <li>
              <strong>{REVIEW_WORDS.followedUp}</strong>, on a quiet one, sets their Last touch to today and clears it.
            </li>
            {followUpDrafts ? (
              <li>
                For an admin, <strong>{REVIEW_WORDS.open}</strong> on a quiet one goes to their Intro panel, which{" "}
                <Open href="/help/investor-intros#follow-ups">drafts the follow-up</Open> once a message to them is kept.
              </li>
            ) : null}
            <li>
              <strong>{REVIEW_WORDS.dismiss}</strong> clears it.
            </li>
            <li>A new Last touch or Next step date on their page, or a move on the board, clears it at once.</li>
            <li>
              A move doesn&apos;t change their Last touch. Still quiet, or still past their date, in their new stage? One more comes the next
              morning for that stage, so set their Last touch when you were in touch.
            </li>
            <li>Archive the Stage field and the board goes, and so do its follow-ups in Review.</li>
            <li>One nobody decides goes after {EXPIRY_DAYS} days.</li>
            <li>Everyone on the team sees the list. Only admins see the buttons.</li>
          </UL>
        </>
      ) : null}

      <H2 id="vizzy">Ask Vizzy</H2>
      <P>
        Ask &quot;How many investors are overdue?&quot; or &quot;Why are investors passing?&quot;. Vizzy answers with counts by stage and by
        reason, and how many are quiet or past their next step date. It never names anyone: for who, open the board. It only reads:
        moving people and logging reasons happen on the board.
      </P>
      {own ? (
        <P>
          Where Vizzy works on your raise, an admin can also ask &quot;Which of our investors fit what we&apos;re raising?&quot;. Vizzy
          reads the same firms as <Open href="#find-investors">{FIND_WORDS.button}</Open>, and says what each one&apos;s list says and
          whether you know someone there, never who. It gives you facts and leaves the choice to you: no score, and nobody best. It
          reads only the fields it may, and names any it left out.
        </P>
      ) : null}
      {find ? (
        <P>
          Where Vizzy works on your raise and a tool that finds investors is connected, an admin can also ask &quot;Find seed funds in
          Denmark&quot;. Vizzy searches with it, lists what it found, and puts the firms you name on one card for you to add. It never adds
          one itself. An admin first allows Vizzy to read that connection in{" "}
          <Open href="/admin/account/connections/connected">Settings › Connections › Connected</Open>.
          {found ? (
            <>
              {" "}
              Ask &quot;Which firms still need a person?&quot; and Vizzy names those with nobody on the board. That needs no tool, so it
              uses none of your plan&apos;s reads. An admin adds each person {own ? `in ${FIND_WORDS.button}` : "on the board"}.
            </>
          ) : null}
        </P>
      ) : null}

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>People has a {NOUNS.raising.tab} (or {NOUNS.funding.tab}) tab with a column for each stage.</li>
        <li>Pressing the button again says nothing was added.</li>
        {raiseFollowUps ? <li>A Next step date in the past brings one follow-up in Review the next morning, and only one.</li> : null}
      </Checks>

      <H2 id="messages">Messages you might see</H2>
      <Messages
        rows={[
          [SETUP_WORDS.nothing, "Nothing to do: every field and option the board needs is there."],
          [SETUP_WORDS.doneUses, "The press started using fields you already had, such as your own Stage. Nothing new was made."],
          [SETUP_WORDS.errors.field_list_full, "Archive fields you no longer use in Data model, then press again."],
          [SETUP_WORDS.errors.fields_changed, "Someone saved your fields at the same time. Press again."],
          [BOARD_WORDS.errors.not_set_up, "An admin presses one of the two buttons in Settings › Data model."],
          [BOARD_WORDS.errors.stale, "Someone changed them meanwhile. Move them again if you still want to."],
          [BOARD_WORDS.membersOnly, "Ask an admin on your team to move them."],
          ...(find
            ? ([
                [FIND_WORDS.none, "Set a filter back to any, or pick a region in place of a country."],
                [FIND_MESSAGES.firms_gone, "The tool's list changed between your two searches."],
                [FIND_MESSAGES.all_here, "Nothing to add: look for them in Companies."],
                [FIND_MESSAGES.rate_limited, "Each search counts, and so does each Review."],
              ] as Array<[string, string]>)
            : []),
          ...(atFirms
            ? ([
                [FIND_MESSAGES.bad_reach, "Open their own page on LinkedIn and copy its address, or use their work email."],
                [FIND_MESSAGES.company_page, "Find someone who works there first, then paste their page."],
                [elsewhereLine("Jo Example", "Teal Ventures", "Stage"), "Someone in People keeps the company or Firm they have. If Jo has moved, set their Stage and Firm on their page."],
                [FIND_MESSAGES.not_in_everyone, "They're still in People, and search finds them. The board shows them again if they come back."],
                [FIND_MESSAGES.not_placed, "Only their stage wasn't saved. One more press finishes it."],
                [own ? BRIEF_MESSAGES.firms_not_loaded : FIND_MESSAGES.firms_not_loaded, `Nothing is lost: the firms are in Companies. Press ${FIND_WORDS.tryAgain}, next to the message.`],
              ] as Array<[string, string]>)
            : []),
          ...(raiseFollowUps ? ([[REVIEW_WORDS.errors.stale, "Someone decided it, or changed them, meanwhile. Open their page to check."]] as Array<[string, string]>) : []),
        ]}
      />

      <NextPage slug="investors-and-funding" />
    </article>
  );
}
