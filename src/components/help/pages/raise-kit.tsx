import { H1, H2, Lead, P, Pairs, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import type { HelpBodyProps } from "@/lib/help/pages";
import { allConnectors } from "@/lib/connectors/catalog";
import { MEASURES, canType, connectedSource, ownSource, type MeasureEntry, type MeasureKey } from "@/lib/metrics/measures";
import { givesSource } from "@/lib/metrics/outcomes";
import { CLAIMS_SHOWN, SMALL_BASE } from "@/lib/raise/docs/claims";
import { EVIDENCE_ITEMS, EVIDENCE_WANTS, evidenceLabel, type BusinessKind } from "@/lib/raise/docs/evidence";
import type { OutlineId } from "@/lib/raise/docs/types";
import { isRaiseDeckLanguagesEnabled, isRaiseNumbersEnabled, isRaiseScriptsEnabled, isRaiseSlidesExportEnabled } from "@/lib/raise/docs/flags";
import { DASH_IS_GRAMMAR, NOTES_NUMBERS_UNREAD, SCRIPT_FONT, deckLanguageName } from "@/lib/raise/docs/language";
import { SEND_CHECK_WORDS } from "@/lib/raise/ready/checkWords";
import { ROOM_PATH_WORDS } from "@/lib/raise/ready/words";
import { FAQ_WORDS } from "@/lib/raise/said/words";
import { isRoomPathEnabled, isRoomStoryEnabled, isSendCheckEnabled } from "@/lib/raise/room/flags";
import { isAgentRecordDecksEnabled } from "@/lib/agentRecord/flags";
import {
  PRESENT_WORDS,
  BLOCK_SHORT,
  CHANGE_WARNINGS,
  CHECK_WORDS,
  CHECKS_TAB,
  CLAIM_WORDS,
  EDITOR_WORDS,
  EVIDENCE_WORDS,
  KIND_LABEL,
  LABEL_WORDS,
  LIST_WORDS,
  MONTH_NUMBER_WORDS,
  NEW_DECK_WORDS,
  NUMBER_DIALOG,
  PDF_WORDS,
  orList,
  PERIOD_WORDS,
  RAISE_MESSAGES,
  SCRIPT_WORDS,
  SLIDE_RULES,
  SECTION_LABEL,
  SLIDES_WORDS,
  STUDIO_WORDS,
  UK_PROMOTION_REMINDER,
  WHERE_WORDS,
  needCallout,
  needCalloutOnly,
} from "@/lib/raise/docs/words";

/** Where a number comes from, as the page groups the measure registry. */
type NumberGroup = "own" | "product" | "tools" | "typed";

const GROUP_WORDS: Record<NumberGroup, string> = {
  own: "From YouGrow: your sign-ups, People and invites",
  product: "From your product, once it is connected",
  tools: "From your tools, once they are connected",
  typed: "Typed by you: nothing in YouGrow reads these yet",
};

/** The kinds of data this build's connectors give (signals.revenue with a payments tool), as Connected data lists them. Client safe. */
const offeredUses = (): ReadonlySet<string> => new Set(allConnectors().flatMap((m) => m.uses));

/**
 * A number's group: from a tool when one of this build's connectors gives that very number, as
 * Connected data lists them, else typed when a person can type it. Client safe.
 */
function groupOf(e: MeasureEntry): NumberGroup {
  const src = connectedSource(e);
  if (src && allConnectors().some((m) => givesSource(m, src))) return "tools";
  if (canType(e)) return "typed";
  if (src) return "tools";
  return ownSource(e)?.kind === "product" ? "product" : "own";
}

/** The page's own words for a number whose short words name a launch: help says waitlist, whatever ideas are called. */
const SHORT_HERE: Partial<Record<MeasureKey, string>> = { launchSignups: "people on one of your waitlists" };

/** Every number in the measure registry, by where it comes from, in its short words, each once. */
function numberRows(): Array<[string, string]> {
  return (Object.keys(GROUP_WORDS) as NumberGroup[]).map((g) => {
    const names = [...new Set(MEASURES.filter((e) => groupOf(e) === g).map((e) => SHORT_HERE[e.key] ?? BLOCK_SHORT[e.key]))].join(", ");
    return [GROUP_WORDS[g], `${names.charAt(0).toUpperCase()}${names.slice(1)}.`];
  });
}

/** Investors read an app's words; a lender pack a shop's. A shop's investor deck asks for sales in place of recurring revenue. */
const KIND_FOR: Record<OutlineId, BusinessKind> = { investor_pre_seed: "app", investor_seed: "app", lender_loan: "shop" };

/** What each deck's readers look for, slide by slide: expected first, then what helps, from EVIDENCE_WANTS. */
function evidenceRows(outline: OutlineId): Array<[string, string]> {
  const kind = KIND_FOR[outline];
  return Object.entries(EVIDENCE_WANTS[outline]).flatMap(([section, wants]) => {
    const fits = (wants ?? []).filter((w) => !w.for || w.for.includes(kind));
    const named = (expected: boolean) => [
      ...new Set(fits.filter((w) => (w.expected !== undefined) === expected).flatMap((w) => evidenceLabel(w.item, outline, kind) ?? [])),
    ];
    const lower = (xs: string[]) => xs.map((x) => x.charAt(0).toLowerCase() + x.slice(1)).join(", ");
    const parts = [named(true).length ? `Expected: ${lower(named(true))}.` : "", named(false).length ? `Helps: ${lower(named(false))}.` : ""].filter(Boolean);
    return parts.length ? [[SECTION_LABEL[section as keyof typeof SECTION_LABEL], parts.join(" ")] as [string, string]] : [];
  });
}

/**
 * The claim check's messages for a made-up slide: "Weekly sign-ups show strong growing demand from
 * thousands of teams", over 188 active people on Acme app. src/lib/help/help.test.ts checks claimsIn
 * gives these same messages for that slide.
 */
const CLAIM = CHECK_WORDS.claim_beyond_number;

/**
 * /help/raise-kit (RAISE_KIT_ENABLED): decks for investors and packs for lenders. Every label and
 * message comes from src/lib/raise/docs/words.ts, so the page says what the screens say. The How to
 * drawer passes `ideaWords` for the Next link, and `raiseNumbers` (isRaiseNumbersEnabled(), a
 * server switch) for every number in the measure registry, the Needs for numbers investors and
 * lenders expect, and the fix pass. The claim check and its words aren't behind that switch.
 * `deckLanguages` (isRaiseDeckLanguagesEnabled()) says a deck is written in a language picked when
 * it is made, and which checks run in it; off, decks are in English. `pitchScripts`
 * (isRaiseScriptsEnabled()) adds the Pitch scripts section and its messages. `roomPath`
 * (isRoomPathEnabled()) adds Get your room ready, with Your story's step while `roomStory` is on, and
 * `sendCheck` (isSendCheckEnabled()) adds Before you send, which its card becomes.
 */
export default function RaiseKitHelp({
  ideaWords,
  raiseNumbers = isRaiseNumbersEnabled(),
  agentRecordDecks = isAgentRecordDecksEnabled(),
  slidesExport = isRaiseSlidesExportEnabled(),
  deckLanguages = isRaiseDeckLanguagesEnabled(),
  pitchScripts = isRaiseScriptsEnabled(),
  roomPath = isRoomPathEnabled(),
  roomStory = isRoomStoryEnabled(),
  sendCheck = isSendCheckEnabled(),
}: HelpBodyProps = {}) {
  const names = (codes: Iterable<string>) => [...codes].map((c) => deckLanguageName(c));
  const andList = (items: readonly string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
  return (
    <article>
      <H1>Raise kit</H1>
      <Lead>
        Draft a deck for investors or a pack for lenders from what YouGrow already knows about your business, rehearse its
        talk track, present it and save it as a PDF. Every number on a slide says where it came from.
      </Lead>
      <Meta items={["About 10 minutes, including filling in Needs", "Admins make and change decks, everyone can present", "Whenever you raise or borrow"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              Your <Open href="/help/brand-map">brand map</Open>, so Vizzy knows who you serve and what you do
            </li>
            <li>
              Your product connected, if you have one (<Open href="/help/connect-your-product">Connect your product</Open>), so
              Vizzy can read what it does from its repo
            </li>
            <li>The Raise kit in your brand&apos;s plan</li>
          </>
        }
        unlocks={
          <>
            <li>A first draft in about a minute, with Needs where something is missing</li>
            <li>A talk track you can rehearse against a timer</li>
            <li>A PDF with one slide a page, ready to send</li>
          </>
        }
      />

      <H2 id="make">Make a first draft</H2>
      <Steps>
        <li>
          Open <Open href="/admin/workspace">Content</Open> and choose <strong>Open Raise kit</strong>, or go straight to{" "}
          <Open href="/admin/raise">Raise kit</Open>.
        </li>
        <li>
          Under <strong>{LIST_WORDS.legend}</strong>, choose <strong>{LIST_WORDS.investor}</strong> ({LIST_WORDS.preSeed} or{" "}
          {LIST_WORDS.seed}) or <strong>{LIST_WORDS.lender}</strong>.
        </li>
        <li>
          Add anything Vizzy should know in <strong>{LIST_WORDS.brief}</strong>, such as what the money is for.
        </li>
        {raiseNumbers ? (
          <li>
            Read <strong>{NEW_DECK_WORDS.title}</strong> under the choices: what that kind of deck&apos;s readers look for, what is
            ready and what to add. See <Open href="/help/raise-kit#evidence">What investors and lenders look for</Open>.
          </li>
        ) : null}
        {deckLanguages ? (
          <li>
            When your brand writes in a language other than English, pick the deck&apos;s <strong>{LIST_WORDS.language}</strong>. It
            starts on your brand&apos;s own language and lists your other languages and English. {LIST_WORDS.languageLine}
          </li>
        ) : null}
        <li>
          Choose <strong>{LIST_WORDS.make}</strong>. The deck opens when the draft is ready.
        </li>
      </Steps>
      <P>
        Vizzy reads your website, your repo, your brand map, your brand strategy, your competitors, your team list, what you told it
        in About your business, and your sign-ups. Where it can&apos;t find something, the slide shows a Needs callout, such as
        &quot;{needCalloutOnly("team bios")}&quot;, or &quot;{needCallout("team bios")}&quot; when Vizzy can work on decks in your copy of
        YouGrow. Needs show only while you edit: they never present or print.
      </P>
      {deckLanguages ? (
        <P>
          Vizzy writes the deck in the language you picked. See <Open href="/help/raise-kit#language">A deck in another language</Open>.
        </P>
      ) : (
        <P>Vizzy writes decks in English for now, even when your brand has another default language.</P>
      )}
      <P>
        When Vizzy can work on decks in your copy, you can also ask in the chat, for example &quot;Make me a 10 slide pre-seed
        deck&quot; or &quot;Make a lender pack for a stock loan&quot;. Vizzy saves a draft and gives you a card to open it. Nothing is
        sent or shared.{deckLanguages ? " Name one of your brand's languages, or English, and Vizzy makes it in that one; otherwise it uses your brand's own language." : null}
      </P>

      {roomPath ? (
        <>
          <H2 id="room-ready">{ROOM_PATH_WORDS.title}</H2>
          <P>
            Until you&apos;ve made your first private room link, a card at the top of Raise kit says what comes next. Each step ticks
            itself from what is there, and unticks if you undo it. You never tick one by hand.
          </P>
          <UL>
            <li>
              <strong>Your deck:</strong> done once you have one for the kind of raise your room&apos;s list is on, an investor deck or a
              lender pack. A copy made for one fund doesn&apos;t count.
            </li>
            {roomStory ? (
              <li>
                <strong>Your story:</strong> done once it&apos;s written and turned on, so it shows at the top of the room. See{" "}
                <Open href="/help/data-room#your-story">Your story</Open>.
              </li>
            ) : null}
            <li>
              <strong>Your files:</strong> done once every item on the <Open href="/help/data-room">data room</Open>&apos;s list is ready or not
              needed. A file in your Drive&apos;s trash counts as missing. As soon as one file is ready, the card moves on to the next step.
            </li>
            <li>
              <strong>Your first investor, lender or funder:</strong> done once someone on <Open href="/help/investors-and-funding">your board</Open>{" "}
              has a Stage other than Passed. You give someone a Stage on their page. If your board isn&apos;t set up yet, this step opens
              that first.
            </li>
            <li>
              <strong>Their private link:</strong> made on their page, under Data room. See <Open href="/help/send-the-room">Send the room</Open>.
              {sendCheck ? (
                <>
                  Then the card becomes <Open href="/help/raise-kit#before-you-send">{SEND_CHECK_WORDS.title}</Open>. The steps come back if
                  you have no link left, such as when you switch every one off.
                </>
              ) : (
                <>Then the card goes. It comes back if you have no link left, such as when you switch every one off.</>
              )}
            </li>
          </UL>
          <P>
            The card uses no AI and no credits, and YouGrow keeps nothing for it. Members see it without the buttons. When Vizzy can
            read your room in your copy, ask &quot;What comes first for our data room?&quot; for the same steps.
          </P>
          <Messages
            rows={[
              [ROOM_PATH_WORDS.deck.other.investor, "Your deck and your room are for different kinds of raise. Pick the one you mean."],
              [ROOM_PATH_WORDS.deck.other.funding, "The same, the other way round."],
              [ROOM_PATH_WORDS.stepUnread, "Only the steps that say so couldn't be read. The others are right."],
              [ROOM_PATH_WORDS.unread, "Nothing is lost. If it stays, ask whoever runs your YouGrow."],
            ]}
          />
        </>
      ) : null}

      {roomPath && sendCheck ? (
        <>
          <H2 id="before-you-send">{SEND_CHECK_WORDS.title}</H2>
          <P>
            Once you&apos;ve made a private room link, the card at the top of Raise kit says what to look at before your room goes to
            someone new. It gathers what your deck, your data room and your FAQ already say. There is no score, and nothing here stops
            you sending.
          </P>
          <UL>
            <li>
              <strong>{SEND_CHECK_WORDS.deck.label}:</strong> your newest deck for the kind of raise your room&apos;s list is on, never a copy
              made for one fund. Someone you sent another deck to still gets that one. First what its slides still need, then slides it&apos;s missing, then its other checks, three at a time.
            </li>
            <li>
              <strong>{SEND_CHECK_WORDS.room.label}:</strong> the files an investor would see as on their way. A file in your Drive&apos;s trash
              counts as not ready.
            </li>
            <li>
              <strong>{SEND_CHECK_WORDS.questions.label}:</strong> the questions in <strong>{FAQ_WORDS.title}</strong> with no answer, most asked
              first, when your copy of YouGrow keeps one. {SEND_CHECK_WORDS.questions.draft}
            </li>
          </UL>
          <P>
            <Open href="/help/send-the-room">Send the room</Open> says the same of your deck and your FAQ in one line, once that person has a link. The card uses no AI and no
            credits. When Vizzy can read your room in your copy, ask &quot;What should I fix before I send this?&quot;
          </P>
          <Messages
            rows={[
              [SEND_CHECK_WORDS.unread, "Only that part couldn't be read. The others are right. If it stays, ask whoever runs your YouGrow."],
              [SEND_CHECK_WORDS.deck.partly, "Read the slides with numbers, and the ask, yourself before you send."],
              [SEND_CHECK_WORDS.send.deckUnread, "Reload the page to try again. You can still send."],
              [SEND_CHECK_WORDS.send.questionsUnread, "Reload the page to try again. You can still send."],
            ]}
          />
        </>
      ) : null}

      <H2 id="numbers">Where every number comes from</H2>
      <P>
        {SLIDE_RULES[1]} Put numbers in as chips with <strong>{NUMBER_DIALOG.title}</strong>: each chip comes from its own record, with a
        label and a date. Vizzy only ever adds numbers that way. A figure typed into the words has no source, and the{" "}
        <strong>{STUDIO_WORDS.tabs.checks}</strong> tab says so: {CHECK_WORDS.number_no_source("£14,200")}
      </P>
      <Pairs
        head={["Label", "What it means"]}
        rows={[
          [`${LABEL_WORDS.seen}, 26 Nov`, "YouGrow counted it from your own data on that date, such as your sign-ups in the last 12 weeks."],
          ...(raiseNumbers
            ? ([
                [
                  `${LABEL_WORDS.seen}, ${LABEL_WORDS.from("Search Console")}, 26 Nov`,
                  "YouGrow read it from one of your tools on that date. A tool counts only when your team and Vizzy can both read it.",
                ],
              ] as Array<[string, string]>)
            : []),
          [`${LABEL_WORDS.typed}, 26 Nov`, "Someone on your team typed it, with where it came from if they said. YouGrow doesn't check it."],
          [LABEL_WORDS.saidInChat, "You told Vizzy the number in the chat, and Vizzy kept your own words with it. Shown in the editor only: Present and the PDF show the label."],
        ]}
      />
      <UL>
        <li>
          Choose <strong>{NUMBER_DIALOG.title}</strong> under the slide to add sign-ups, sign-up growth, the people on one of your
          waitlists, or a number you type, such as monthly sales from your till.
        </li>
        <li>
          An amount shows in its own currency with that currency&apos;s sign, such as £14,200, and YouGrow never converts it. Pick
          the currency from the list when you type one, and type the number with no sign or that currency&apos;s own: a $ with GBP
          picked isn&apos;t saved. An amount from a tool in a currency the list doesn&apos;t have isn&apos;t shown: type it in one
          the list has.
        </li>
        <li>
          Sign-ups leave out removed ones, so a deck can show fewer than Insights, which still counts them. A deck never shows
          everyone in People, which can include investors and partners.
        </li>
        <li>The people on one of your waitlists are counted on the day, and the slide says so, such as &quot;as of 26 Nov&quot;.</li>
        <li>
          Sign-up growth shows only when the first half of the weeks has at least {SMALL_BASE} sign-ups, so 2 then 10 never reads as
          +400%.
        </li>
        <li>
          Each version keeps the numbers it showed. Choose <strong>{STUDIO_WORDS.more}</strong>, then{" "}
          <strong>{STUDIO_WORDS.refresh}</strong>, to count them again as a new version.
        </li>
      </UL>
      {raiseNumbers ? (
        <>
          <P>
            A first draft picks from every number YouGrow holds for your brand, and leads each slide with what investors or lenders
            look at first. Each number says what it counts, over what and when.
          </P>
          <Pairs head={["Where it comes from", "Numbers"]} rows={numberRows()} />
          <UL>
            <li>
              From your tools counts only connections your team and Vizzy can both read. A new connection starts with only admins: see{" "}
              <Open href="/help/connected-data#who-can-read">who can read it</Open>.
            </li>
            <li>
              Active people need your product to say when each person last used it. See{" "}
              <Open href="/help/connect-your-product#active-people">Counting active people</Open>.
            </li>
            <li>
              A share, such as the people who finished getting started, shows only when it is out of {SMALL_BASE} people or more, and
              says how many it is out of, such as &quot;{PERIOD_WORDS.ofBase(312, "people")}, as of 26 Nov&quot;. Under 10% it keeps
              one decimal, such as 3.1%.
            </li>
            <li>
              Monthly customer churn and net revenue retention come from a tool that counts subscriptions, such as ChartMogul, where
              your copy reads tools by month. Each is one figure for the last finished month, such as 3.1% with &quot;
              {PERIOD_WORDS.ofBase(72, "customers")}, Oct 2026&quot;, and never a chart. Churn needs at least {SMALL_BASE} customers
              when that month started. Net revenue retention needs at least {SMALL_BASE} who were paying a year before, so a business
              under a year old has none yet. Until then the figure stays out, and YouGrow says why when you add it.
            </li>
            <li>
              Annual recurring revenue from ChartMogul is your monthly recurring revenue times 12, not what customers have signed
              for a year. If you count contracts instead, add your own figure with <strong>{NUMBER_DIALOG.typed}</strong>.
            </li>
            <li>
              When two connected tools give the same number, such as Stripe and ChartMogul for monthly recurring revenue, a new deck
              takes it from one that is working, then from the one that gives the most of what decks ask for, so figures side by
              side come from one place. A number already on a slide keeps its tool, and another figure of it on that deck comes from
              the same one. To take it from the other tool, take it off every slide first, then insert it again.
            </li>
            <li>Cloudflare samples busy sites, so its visits say &quot;{PERIOD_WORDS.estimate}&quot;.</li>
            <li>
              When a draft can&apos;t find a number investors or lenders expect, the slide shows a Needs, such as &quot;
              {needCalloutOnly(EVIDENCE_ITEMS.recurring_revenue.ask?.any ?? "")}&quot; on a seed deck, or &quot;
              {needCalloutOnly(EVIDENCE_ITEMS.monthly_revenue.ask?.lender ?? "")}&quot; in a lender pack. Add it with{" "}
              <strong>{NUMBER_DIALOG.typed}</strong> in <strong>{NUMBER_DIALOG.title}</strong>, and say where it&apos;s from.
            </li>
            <li>
              An amount such as monthly recurring revenue, burn or loan repayments is for one month. Typed without one, it is for the
              last full month, and the slide says which, such as &quot;Oct 2026&quot;.
            </li>
            <li>
              <strong>{STUDIO_WORDS.refresh}</strong> reads a tool&apos;s number from the same connection again. When it can&apos;t, the
              slide keeps the figure and the date it had, and the page says why. When that connection is gone, or your team and Vizzy
              can no longer both read it, the number comes from another tool that gives it, if there is one. A figure for one month
              moves on to the last finished month.
            </li>
          </UL>
        </>
      ) : null}

      {raiseNumbers ? (
        <>
          <H2 id="evidence">What investors and lenders look for</H2>
          <P>
            Each kind of deck has a list of what its readers look for, slide by slide. An expected one that the draft can&apos;t show
            becomes the slide&apos;s first Needs. One that helps can go on the slide when YouGrow holds it. The lists come from what
            investors and lenders publish about what they read: a16z, Y Combinator, SaaStr, Maveron, NatWest, the US Small Business
            Administration and Start Up Loans.
          </P>
          {(["investor_pre_seed", "investor_seed", "lender_loan"] as const).map((o) => (
            <Pairs key={o} head={[KIND_LABEL[o], "What its readers look for"]} rows={evidenceRows(o)} />
          ))}
          <P>
            A shop&apos;s investor deck asks for sales by month in place of monthly recurring revenue. When you haven&apos;t said what
            you run in <Open href={NEW_DECK_WORDS.settingsHref}>Settings</Open>, YouGrow goes by whether you have a product connected.
          </P>
          <P>
            Where your copy has a tool that counts who stays, such as ChartMogul, and reads it by month, a seed deck asks for
            &quot;{EVIDENCE_ITEMS.retention.toolWords?.label.any}&quot; in place of &quot;{EVIDENCE_ITEMS.retention.label.any}&quot;, and
            the tool fills it in. A shop isn&apos;t asked to connect one.
          </P>
          <P>Each item says where it stands and what to do:</P>
          <Pairs
            head={["When", "What it says"]}
            rows={[
              ["YouGrow holds it", "The number, what it counts and when, such as \"Clicks from Google Search: 2,140, 28 days to 26 Nov, from Search Console\"."],
              ["You typed it on this deck", EVIDENCE_WORDS.typed],
              ["A tool gives it, but only admins can read it", EVIDENCE_WORDS.shareTo("Google Analytics", "visits to your website")],
              ["The tool that gives it couldn't be read", EVIDENCE_WORDS.checkTo("Search Console", "clicks from Google Search")],
              ["A tool you haven't connected gives it", EVIDENCE_WORDS.connectTo("Stripe", "monthly recurring revenue")],
              ["There is nothing to count yet", EVIDENCE_WORDS.setUp.no_product],
              ["Nothing in YouGrow reads it", `${EVIDENCE_WORDS.nothingReads(offeredUses().has("signals.revenue") ? "it" : "revenue")} ${NEW_DECK_WORDS.typeAfter}`],
            ]}
          />

          <H2 id="connect">Fill in what a slide needs: connect a tool or type it</H2>
          <P>
            A Needs for a number says why it matters, such as &quot;Needs: monthly recurring revenue.{" "}
            {EVIDENCE_WORDS.expectsIt("investor", "seed")}&quot;, with what to do beside it.
          </P>
          <UL>
            <li>
              <strong>{EVIDENCE_WORDS.action.connect("Stripe")}</strong>, <strong>{EVIDENCE_WORDS.action.share("Google Analytics")}</strong> or{" "}
              <strong>{EVIDENCE_WORDS.action.check("Search Console")}</strong> opens in a new tab: the tool&apos;s page to connect it,
              or your connection on Connected to share or check it. When you come back to the deck, it reads what YouGrow holds again,
              and your unsaved changes stay.
            </li>
            <li>
              A new connection starts with only admins. Share it with your team and Vizzy, or the deck can&apos;t use it: see{" "}
              <Open href="/help/connected-data#who-can-read">who can read it</Open>.
            </li>
            <li>
              <strong>{EVIDENCE_WORDS.action.where}</strong> shows the tools that could give it, ones you have connected first, each
              with how it connects and what it would show, then <strong>{WHERE_WORDS.typeTile}</strong> and{" "}
              <strong>{WHERE_WORDS.notYet}</strong>, which leaves it off this deck. Lenders want 12 months, so a tool that reads fewer
              isn&apos;t offered for sales by month. Where your copy reads Stripe by month, Stripe gives all 12, and a month
              with no sales counts as nothing sold, including the months before your account opened. On a layout that shows
              numbers, the sales slide gets the 12 months, read month by month: a Chart draws each month, and Big number shows
              their total. When you or Vizzy ask for that same figure it comes once, and other months that you or Vizzy ask for
              show as asked, beside them. Sales from a tool over fewer months leave the Need for 12 months on the slide; a number
              holding all 12, or sales you type, meet it. If Stripe leaves a month out, the 12 months give no figure, and the
              slide shows &quot;{needCalloutOnly(BLOCK_SHORT.monthlyRevenue)}&quot; instead. Sales you type don&apos;t clear that
              one: add them with <strong>{NUMBER_DIALOG.typed}</strong>, then press <strong>{STUDIO_WORDS.dismiss}</strong> on
              it. A chart slide draws the run that covers the most months, of the number its first run
              shows; another number never takes its place. A figure read in an earlier month stays as it was until you choose{" "}
              <strong>{STUDIO_WORDS.more}</strong>, then <strong>{STUDIO_WORDS.refresh}</strong>. Recurring revenue, monthly or
              annual, and paying customers read by month come as a chart month by month; on a slide with no chart they show the last month&apos;s
              figure, named for that month, never one figure over the months.
            </li>
            <li>
              <strong>{EVIDENCE_WORDS.action.typeIt}</strong> opens <strong>{NUMBER_DIALOG.title}</strong> with{" "}
              <strong>{NUMBER_DIALOG.whatItShows}</strong> set, such as monthly recurring revenue. Choose{" "}
              <strong>{NUMBER_DIALOG.forMonth}</strong> and the currency, and say where it&apos;s from. For sales by month, tick{" "}
              <strong>{NUMBER_DIALOG.severalMonths}</strong>, or choose <strong>{NUMBER_DIALOG.paste}</strong>: {NUMBER_DIALOG.pasteLine}
            </li>
            <li>
              For loan repayments, <strong>{EVIDENCE_WORDS.action.none}</strong> puts None on the slide when you have no loans.
            </li>
            <li>
              Not on the list? Type its name under <strong>{WHERE_WORDS.notListed}</strong>. It is kept on the deck&apos;s Needs (with
              other unsaved changes, it goes with <strong>{STUDIO_WORDS.save}</strong>), and the team that runs your copy of YouGrow
              sees which tools people ask for, never your words. Never paste a key there.
            </li>
            <li>
              <strong>{NUMBER_DIALOG.title}</strong> groups the numbers: {NUMBER_DIALOG.forSlide}, {NUMBER_DIALOG.more},{" "}
              {NUMBER_DIALOG.tools} and {NUMBER_DIALOG.notConnected}, with where to connect or share each.
            </li>
            <li>
              In the chat, ask Vizzy &quot;What can I show investors for a seed round?&quot;. Vizzy says what is ready, links to what
              to connect, and asks for anything nothing reads, such as your MRR, its month, currency and where it&apos;s from.
            </li>
            <li>
              With a cap table tool connected, such as Carta, YouGrow compares the new numbers in each change Vizzy makes with
              today&apos;s cap table and refuses one that matches: your fully diluted shares, the option pool, the 409A in force, the
              latest round&apos;s post money, and money in SAFEs and notes, even said in words or in the chat. Past rounds and each share
              class are fine, and so is money raised, unless it is the same as the money in SAFEs or notes. Money matches only with its
              currency, so $20M can match a $19.85M post money but 20 million can&apos;t. A number showing one digit, such as $2M or 2
              million, matches only with its currency or a word such as million, and only the exact figure, so $2M matches a $2M post
              money but not $1.95M, and 2 offices never matches. A number in a block matches only the figure it equals, with its unit
              and currency.
            </li>
            <li>
              The check reads the tool only when a change holds a new number that could match, and keeps its figures in this
              server&apos;s memory for about a minute, never stored. A deck Vizzy drafts leaves out the part that matched and says
              which. If the tool itself has a problem answering, such as an error, an outage, too many requests or a list that never
              ends (more than 10 pages or 1,000 rows), or the connection is paused for those problems, the change goes through
              unchecked and Vizzy tells you so: check its figures yourself before you share it. If anything else stops the check,
              such as YouGrow being busy, a sign in that needs renewing, a cap table too big for your copy of YouGrow to read, a
              connection an admin paused, or a pause other problems caused, the change waits and says what to do. Type those
              figures on the slide yourself.
            </li>
            <li>
              An admin, or a member the tool&apos;s connection lets read it, is told where a number matched. For anyone else the
              tool is never read: Vizzy leaves out or refuses each new number that could match, says where, and asks them to take
              it out or ask an admin. For them a number showing one digit counts only as money with a word such as million, such as
              $2M, or as a price per share, so 1 million downloads or $9 a month never stops their change.
            </li>
          </UL>
          <Messages
            rows={[
              [
                "That number matches a figure in your cap table from Carta. Cap table figures stay out of decks, updates, FAQ answers and room answers. Take that number out.",
                "Nothing was saved. Take that number out of what you asked for, then ask again.",
              ],
              [
                "Vizzy can't write this number here for you. Numbers like it are checked against your cap table in Carta first, and only someone who can read that connection can have them checked. Take the number out, or ask an admin.",
                "Nothing was saved. Take the number out, or ask an admin to make the change.",
              ],
              [
                "We couldn't check the numbers against your cap table just now. Try again in a minute.",
                "Nothing was saved. Ask again in a minute. If it keeps happening, ask whoever runs your copy of YouGrow.",
              ],
              [
                "We couldn't check the numbers against your cap table in Carta just now, so this went through unchecked. Check any figures before you share it.",
                "It was saved. Look in it for any figure from your cap table, such as post money, share counts, SAFE or note totals or the 409A price, and take it out before you share it. The check runs again on your next change.",
              ],
              [
                "We can't check the numbers against your cap table while Carta is paused. An admin can resume it on Connected, or take the number out.",
                "Nothing was saved. An admin resumes Carta on Connected, then ask again, or take the number out and ask again.",
              ],
              [
                "We can't check the numbers against your cap table, as the sign in for Carta needs renewing. An admin can connect it again on Connected, or take the number out.",
                "Nothing was saved. An admin connects Carta again on Connected, then ask again, or take the number out and ask again.",
              ],
              [
                "We can't check the numbers against your cap table, as Carta couldn't confirm the company picked: it found none, found more than one, or answered for another. An admin can pick the company again on Connected or sign in again, or take the number out.",
                "Nothing was saved. An admin picks the company again on Connected, or signs in to Carta again with the account that holds it, then ask again.",
              ],
              [
                "We can't check the numbers against your cap table, as the Carta cap table is bigger than this copy of YouGrow reads. Ask whoever runs your copy to raise the limit, or take the number out.",
                "Nothing was saved. Take the number out and ask again, or ask whoever runs your copy of YouGrow.",
              ],
              [
                "We can't check the numbers against your cap table, as your organisation's Carta connection needs attention. An owner of your organisation can fix it, or take the number out.",
                "Nothing was saved. Ask an owner of your organisation to fix the Carta connection, or take the number out and ask again.",
              ],
              [
                "We can't check the numbers against your cap table, as this copy of YouGrow can't read Carta just now. Ask whoever runs your copy, or take the number out.",
                "Nothing was saved. Take the number out and ask again, or ask whoever runs your copy of YouGrow.",
              ],
              [
                "We can't check the numbers against your cap table while Carta is paused. An admin can resume it on Connected.",
                "Vizzy drafted no deck, so there is no number to take out. An admin resumes Carta on Connected, then ask Vizzy again. The other refusals above end the same way on a deck Vizzy drafts.",
              ],
              [
                "YouGrow called the deck Acme seed round in place of its title, as a number there matches a figure in your cap table.",
                "The draft was saved without that number. Change the title if you like, with no figure from your cap table in it.",
              ],
              [
                "Slide 3: YouGrow put Traction in place of the headline, as a number there matches a figure in your cap table.",
                "The draft was saved without that number. Change the headline if you like, with no figure from your cap table in it.",
              ],
              [
                "Slide 3: YouGrow left out a point, as a number there matches a figure in your cap table.",
                "The draft was saved without that point. Write it again if you need it, with no figure from your cap table in it.",
              ],
              [
                "Slide 3: YouGrow left out a point, as only someone who can read your cap table can have a number there checked. Ask an admin to add it.",
                "The draft was saved without that point. Ask an admin to add it, or write it again without the number.",
              ],
            ]}
          />
          <P>{NUMBER_DIALOG.typedLine}</P>
        </>
      ) : null}

      <H2 id="edit">Change it slide by slide</H2>
      <UL>
        <li>Pick a slide on the left, then change its headline, points, columns, people or speaker notes under it.</li>
        <li>
          Use <strong>{STUDIO_WORDS.addSlide}</strong>, <strong>{STUDIO_WORDS.moveUp}</strong>, <strong>{STUDIO_WORDS.moveDown}</strong>{" "}
          and <strong>{STUDIO_WORDS.removeSlide}</strong> to change the order.
        </li>
        <li>
          Choose <strong>{STUDIO_WORDS.save}</strong>. Add a line in <strong>{STUDIO_WORDS.whatChanged}</strong>, or YouGrow writes one,
          such as &quot;Changed slide 3 headline.&quot;
        </li>
        <li>
          When Vizzy can work on decks in your copy, you can also type in <strong>{STUDIO_WORDS.ask}</strong> below the slide, such
          as &quot;lead with the weekly growth&quot;. Vizzy saves its change as a new version.
        </li>
      </UL>
      <P>
        Every change is a new version with its note. Choose <strong>{STUDIO_WORDS.more}</strong>, then{" "}
        <strong>{STUDIO_WORDS.versions}</strong>, to view one, or <strong>{STUDIO_WORDS.putBack}</strong>, which saves it again as the
        newest version. {STUDIO_WORDS.versionsFoot}
      </P>
      {agentRecordDecks ? (
        <P>
          Ask Vizzy &quot;what happened to the decks you drafted?&quot; and it says which of the versions it saved from the chat,
          or with a three alike fix, your team kept and which they dismissed. A deck made with New deck isn&apos;t counted until
          Vizzy changes its words. Saving a version over Vizzy&apos;s, marking it sent or copying the deck for a fund keeps it.
          Putting an older version back or deleting the deck dismisses it (
          <Open href="/help/review-and-approvals">Review and approvals</Open>).
        </P>
      ) : null}

      <H2 id="checks">Checks</H2>
      <P>
        The <strong>{STUDIO_WORDS.tabs.checks}</strong> tab lists hints for the slide and the whole deck, and a dot marks each slide
        with one. {SLIDE_RULES[0]} Checks never stop you saving, presenting or saving a PDF.
      </P>
      <Messages
        rows={[
          [CHECK_WORDS.headline_label, "Write the headline as the point you want people to remember."],
          [CHECK_WORDS.missing_why_now, "Add a Why now slide with Add slide."],
          [CHECK_WORDS.missing_ask, "Add an ask slide with how much you're raising."],
          [CHECK_WORDS.missing_repayment, "Add a How it repays slide that shows how repayments fit your sales."],
          [CHECK_WORDS.terms_on_ask, "Take the valuation and terms off the slide and talk them through in the meeting."],
          [CHECK_WORDS.cumulative_chart, "Type each week's or month's own figure, not the running total."],
          [CHECK_WORDS.chart_no_source, "Fill in where it's from when you type the numbers."],
          ...(raiseNumbers
            ? ([[CHECK_WORDS.two_tools(["Stripe", "ChartMogul"]), "Take one tool's numbers off the slides. Where the other tool gives them too, insert them again and they come from that one."]] as Array<[string, string]>)
            : []),
        ]}
      />
      <P>
        Words on a slide say only what its numbers count: what they count, over which list or product, and for which period. The
        check reads the headline, the points and the columns of a compare slide, never the speaker notes, and the{" "}
        <strong>{STUDIO_WORDS.tabs.checks}</strong> tab shows at most {CLAIMS_SHOWN} of these a slide. Over the active people on
        Acme app, &quot;188 people used Acme app in the last 14 days&quot; passes.
      </P>
      <Messages
        rows={[
          [CLAIM.noun("teams", CLAIM_WORDS.counts.activeProductUsers, "people"), "Change the word to the one the check gives."],
          [CLAIM.grain("weekly", CLAIM_WORDS.is.level), `Take the word out, or insert sign-ups ${NUMBER_DIALOG.weekly.toLowerCase()}.`],
          [CLAIM.scope("total sign-ups", CLAIM_WORDS.scope.product), "Say what it counts, such as people on Acme app."],
          [CLAIM.strength("strong"), "Take the word out. The number says how big it is."],
          [CLAIM.growth("growing"), `Take the word out, or insert ${NUMBER_DIALOG.growth.toLowerCase()}.`],
          [CLAIM.scale("thousands"), "Insert the number itself, or take the word out."],
        ]}
      />
      {raiseNumbers ? (
        <P>
          When a first draft has words like these, Vizzy rewrites those slides once before the deck opens, when there is time. Any
          it couldn&apos;t fix stay here as hints. Where Vizzy can work on decks, <strong>{CHECKS_TAB.fixWithVizzy}</strong> beside
          one asks Vizzy to change that slide&apos;s words.
        </P>
      ) : null}

      <H2 id="talk-track">Talk track and rehearsing</H2>
      <P>
        The speaker notes under each slide are your talk track. The <strong>{STUDIO_WORDS.tabs.talk}</strong> tab says how many words a
        slide and the whole deck have, and about how long they take at 150 words a minute. That is our estimate: people speak
        faster or slower.
      </P>
      <P>
        Choose <strong>{STUDIO_WORDS.rehearse}</strong> to open Present with the notes and the timer on. The slide&apos;s time turns
        amber once it runs over.
      </P>

      {pitchScripts ? (
        <>
          <H2 id="pitch-scripts">Pitch scripts</H2>
          <P>
            A pitch script is the whole story said out loud: a 1 minute one for meetings and events, and a 3 minute one for demo
            days and first calls. Each is written only from your deck&apos;s newest version, so every number in it is one of the
            deck&apos;s own, with the same source.
          </P>
          <Steps>
            <li>
              Save your changes first. On the <strong>{STUDIO_WORDS.tabs.talk}</strong> tab, find <strong>{SCRIPT_WORDS.card}</strong>.
            </li>
            <li>
              Beside {SCRIPT_WORDS.length(1)} or {SCRIPT_WORDS.length(3)}, choose <strong>{SCRIPT_WORDS.writeIt}</strong>. It takes about 20
              seconds.
            </li>
            <li>
              Choose <strong>{SCRIPT_WORDS.open}</strong> to read it part by part (Hook, The problem, Proof, The ask and so on), with the
              slide each part comes from.
            </li>
            <li>
              Choose <strong>{SCRIPT_WORDS.rehearse}</strong> to say it full screen, one part at a time, against a timer, or{" "}
              <strong>{SCRIPT_WORDS.copy}</strong> to paste it anywhere with the numbers filled in.
            </li>
          </Steps>
          <P>
            If a sentence named a number your deck doesn&apos;t have, it is taken out before the script is kept, and the script says how
            many. The same checks as on slides look at it: its length, words that say more than a number, valuation or terms, and
            dashes or stock phrases. None of them stops you using it.
          </P>
          <P>
            When you change the deck, the script says so, such as &quot;{SCRIPT_WORDS.stale(4, 6)}&quot; Choose{" "}
            <strong>{SCRIPT_WORDS.writeAgain}</strong> to write it from the newest version. It replaces the script of that length. Writing a
            script never makes a new version of the deck.
          </P>
          <P>
            Admins write scripts. Everyone on the team can open, copy and rehearse them. You can also ask Vizzy for a 1 or 3 minute pitch,
            and say what to lead with.
          </P>
        </>
      ) : null}

      <H2 id="present">Present</H2>
      <P>
        Choose <strong>{STUDIO_WORDS.present}</strong>. The deck fills the screen.
      </P>
      <Pairs
        head={["Key", "What it does"]}
        rows={[
          ["Right arrow, Space or Page Down", "Next slide"],
          ["Left arrow or Page Up", "Back a slide"],
          ["N", `Shows or hides the speaker notes and the timer (${PRESENT_WORDS.notes})`],
          ["T", "Starts the timer again"],
          ["Esc", "Leaves Present"],
        ]}
      />

      <H2 id="pdf">Save as PDF</H2>
      <Steps>
        <li>
          Choose <strong>{STUDIO_WORDS.savePdf}</strong>, read <strong>{PDF_WORDS.title}</strong>, then choose{" "}
          <strong>{PDF_WORDS.save}</strong>.
        </li>
        <li>In the print window, choose Save as PDF. Chrome or Edge give the cleanest PDF.</li>
      </Steps>
      <P>
        You get one slide a page, so a pre-seed deck is 10 pages. The words stay real text, so whoever reads it can search and
        copy them. Needs callouts don&apos;t print. The file is named after your brand, the kind of deck and its version, such as
        Fernhill Plants Lender pack v2 YouGrow.pdf.
      </P>
      <Messages
        rows={[
          [UK_PROMOTION_REMINDER, "Check with your lawyer which exemption applies before you send it. YouGrow shows this before every investor deck is saved as a PDF."],
        ]}
      />
      <P>A lender pack shows no reminder, since a loan isn&apos;t an investment.</P>

      {slidesExport ? (
        <>
          <H2 id="slides">Save to Google Slides</H2>
          <P>
            Admins can save a version of a deck as a new Google Slides file in their own Drive, to change its design or present it
            from Slides.
          </P>
          <Steps>
            <li>
              Once, connect Google Drive and Slides with your own Google account. See{" "}
              <Open href="/help/connected-data#google-drive">Google Drive and Slides</Open>.
            </li>
            <li>Save your changes. A copy is made of a saved version only.</li>
            <li>
              Choose <strong>{SLIDES_WORDS.button}</strong>, read <strong>{SLIDES_WORDS.title}</strong>, then choose{" "}
              <strong>{SLIDES_WORDS.save}</strong>. It takes up to a minute.
            </li>
            <li>
              Choose <strong>{SLIDES_WORDS.open}</strong> to open the new file.
            </li>
          </Steps>
          <UL>
            <li>
              Each save makes a new file named after the deck and its version, such as Acme pre-seed, version 5.
              {deckLanguages ? ` A deck in another language has no English word in the name, such as ${SLIDES_WORDS.fileName("Acme", 5, "fr")}.` : null} YouGrow
              never changes or deletes it afterwards.
            </li>
            <li>
              <strong>{SLIDES_WORDS.title}</strong> names the Google account whose Drive it goes in, such as:{" "}
              {SLIDES_WORDS.goesIn("alex@example.com")} With two of your Google accounts connected, it names the one a save uses.
              Checking a connection, or signing in to it again yourself, doesn&apos;t change it.
            </li>
            <li>The words, tables and speaker notes are text you can change in Slides. Charts are pictures.</li>
            <li>
              Needs don&apos;t go on the slides: each slide&apos;s speaker notes list them under {SLIDES_WORDS.stillToAdd}. A number
              with no figure is left out, as in the PDF.
            </li>
            <li>
              A font Slides doesn&apos;t have is swapped for one it has, and a WebP logo for your brand&apos;s name. The page says so
              after the save.
            </li>
            <li>
              If Google can&apos;t add a chart or your logo, the copy is saved without it, with your brand&apos;s name where the logo
              goes, and the page says which.
            </li>
            <li>An investor deck shows the UK reminder first, as before a PDF.</li>
            <li>
              <strong>{STUDIO_WORDS.versions}</strong> lists the last 20 copies, each with <strong>{SLIDES_WORDS.copyOpen}</strong>.{" "}
              {SLIDES_WORDS.copiesStay}
            </li>
            <li>Vizzy can&apos;t save a copy. It lists the copies and tells you where the button is.</li>
          </UL>
          <Messages
            rows={[
              [SLIDES_WORDS.saved(5), `Choose ${SLIDES_WORDS.open} to open the new file in Google Slides.`],
              [SLIDES_WORDS.notListed, "Nothing is lost. Open the file from here, or find it in your Drive by its name. Saving again makes a second copy."],
              [SLIDES_WORDS.saveFirst, "Choose Save changes, then save to Google Slides again."],
              [SLIDES_WORDS.connectFirst, "Choose Connect Google Drive and Slides, sign in with your Google account and allow it, then come back to the deck."],
              [SLIDES_WORDS.notSigner, "Connect your own Google account from Browse on Connected data, or ask the admin who signed in to save it."],
              [SLIDES_WORDS.accountsChanged, `Nothing was saved. Reload the page, read ${SLIDES_WORDS.title} for the Google account it names, then save again.`],
              [SLIDES_WORDS.noPictures, "Add the charts in Slides, or ask whoever runs your YouGrow to check it runs on a public https address."],
              [SLIDES_WORDS.chartsSome(1), "Add that chart in Slides, or save again in a minute for a new copy with every chart."],
              [SLIDES_WORDS.fontSwap("Gilroy", "Plus Jakarta Sans"), "Change the font in Slides if you have it there, or keep the one Slides chose."],
              [SLIDES_WORDS.logoOff, "Add your logo in Slides, or ask whoever runs your YouGrow to check it runs on a public https address."],
              [SLIDES_WORDS.logoNamed, "Upload a smaller PNG or JPG logo in Brand kit, then save again, or add the logo in Slides."],
              [SLIDES_WORDS.logoMissing, "Add your logo in Slides, or save again in a minute."],
              [SLIDES_WORDS.webpLogo, "Upload a PNG or JPG logo in Brand kit, then save again."],
              [SLIDES_WORDS.notFilled, "Delete the empty file in your Drive, then save again in a minute."],
              [SLIDES_WORDS.signInRefused, "On Connected data, press Reconnect on the Google Drive and Slides card and sign in with the same Google account, then save again."],
              [SLIDES_WORDS.driveFull, "Delete files you no longer need in Google Drive, or empty its bin, then save again."],
              [SLIDES_WORDS.refused, "Check the Google account can make files in its Drive. A work account's admin may have turned Google Slides off. Then save again, or connect another Google account."],
              [SLIDES_WORDS.apiOff, "Ask whoever runs your YouGrow to turn on the Google Slides API."],
              [SLIDES_WORDS.busy, "Wait a minute, then save again."],
              [
                SLIDES_WORDS.maybeMade("Acme pre-seed, version 5"),
                "Look for a file with that name in your Drive. If it is there and empty, delete it, then save again. If it isn't, save again.",
              ],
              [SLIDES_WORDS.failed, "Wait a minute, then save again. If it keeps happening, sign in again on Connected data."],
              [SLIDES_WORDS.rateLimited, "Each brand can save 3 copies a minute and 30 an hour."],
            ]}
          />
        </>
      ) : null}

      <H2 id="shop">A shop or any business: the lender pack</H2>
      <P>
        Fernhill Plants, a made up plant shop, wants a loan for spring stock. It chooses <strong>{LIST_WORDS.lender}</strong> and gets 5
        slides: the cover, sales, what the money is for, how it repays, and who runs the shop.
      </P>
      <UL>
        <li>On the sales slide, the owner types the till&apos;s monthly sales: &quot;£14,200 a month, Typed by you, from the shop&apos;s till&quot;.</li>
        <li>The people on its newsletter list come from YouGrow: &quot;2,300, Seen by YouGrow, 26 Nov&quot;.</li>
        {raiseNumbers ? (
          <>
            <li>
              Lenders want 12 months of sales, so the owner chooses <strong>{EVIDENCE_WORDS.action.typeThem}</strong> and pastes the
              till&apos;s months from a sheet.
            </li>
            <li>On how it repays, they type profit for the last 12 months, choose None for loan repayments, and type a cash flow forecast for the next 12 months.</li>
          </>
        ) : null}
        <li>Both figures are made up for this example.</li>
      </UL>

      <H2 id="data">Search, download and delete</H2>
      <UL>
        <li>Brand search finds each slide by its words, and opens the deck on that slide.</li>
        <li>
          <strong>{STUDIO_WORDS.download}</strong>, under <strong>{STUDIO_WORDS.more}</strong>, saves the deck and its kept versions as a file.
        </li>
        <li>
          <strong>{STUDIO_WORDS.delete}</strong> removes the deck and every version for good.
          {slidesExport ? ` ${SLIDES_WORDS.copiesStay}` : null}
        </li>
        <li>
          Admins make and change decks{slidesExport ? " and save them to Google Slides" : ""}. Everyone on the team can open, present
          and save one as a PDF.
        </li>
      </UL>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>The cover shows your logo and your brand&apos;s colour.</li>
        <li>The traction slide&apos;s numbers read Seen by YouGrow with today&apos;s date.</li>
        <li>Save as PDF gives one page for each slide.</li>
        {slidesExport ? <li>Save to Google Slides makes a file in your Drive with one slide for each slide, and Versions lists it.</li> : null}
      </Checks>

      {deckLanguages ? (
        <>
          <H2 id="language">A deck in another language</H2>
          <P>
            A deck is written in the language picked when it was made, and keeps it for every version. A copy made for a fund keeps
            it too, with the deck&apos;s own title, since the fund is saved on the copy. To have a deck in another language, make a new
            deck. Decks made before keep English.
          </P>
          <UL>
            <li>
              Headlines, points, speaker notes and each number&apos;s name are in the deck&apos;s language, and figures and dates are
              written the way it writes them, such as 1.500.000 € in German. Buttons, tabs and the Checks tab&apos;s hints stay in
              English, like the rest of YouGrow.
            </li>
            <li>
              A number you insert yourself takes the name Vizzy gave that number in this deck. If it has none yet, the slide shows
              the figure and where it came from, never an English name. A number Vizzy adds from the chat comes with its name.
            </li>
            <li>The deck list and the deck&apos;s page show its language beside its title. English decks show none.</li>
            <li>
              Arabic reads right to left in each box. In the studio, Present and the PDF, parts side by side run from the right as
              well. {slidesExport ? "The Google Slides copy keeps the layout as it is, with each box's words right to left." : null}
            </li>
            <li>Investor updates, intros and application answers are in English for now.</li>
          </UL>
          <P>Which checks run in a deck that isn&apos;t in English:</P>
          <UL>
            <li>Missing sections, charts, the cap table and figures typed with no source run in every language.</li>
            <li>
              Words on a slide, the headline check and talk time count words the way each language writes them, so a Japanese or
              Thai sentence counts as its words.
            </li>
            <li>
              Spaced dashes are flagged in every language except {andList(names(DASH_IS_GRAMMAR))}, where they are grammar.
            </li>
            <li>
              Figures in your speaker notes are compared with your slides in every language except{" "}
              {andList(names(NOTES_NUMBERS_UNREAD))}, whose number words Vizzy can&apos;t read yet. The Checks tab says so:{" "}
              {CHECK_WORDS.notesNumbersUnread("Thai")}
            </li>
            <li>
              Words that claim more than their number, and terms on the ask slide, are checked in English only. The Checks tab says
              so: {CHECK_WORDS.englishOnly}
            </li>
          </UL>
          {slidesExport ? (
            <P>
              In Google Slides, a deck in {orList(names(Object.keys(SCRIPT_FONT)))} uses a Noto font that has its letters, and the
              page says so after the save, such as: {SLIDES_WORDS.scriptFont("Japanese", SCRIPT_FONT.ja!)} Chart pictures keep the
              deck&apos;s labels when the font can draw them; otherwise they show figures with 0 to 9 and months such as 2026-08.
            </P>
          ) : null}
          <Messages
            rows={[
              [RAISE_MESSAGES.languageNotOffered, "An admin changed the brand's languages after the page opened. Reload the page and pick one from the list, or add the language in Settings, under Languages, first."],
            ]}
          />
        </>
      ) : null}

      <H2 id="messages">Messages you might see</H2>
      <Messages
        rows={[
          [RAISE_MESSAGES.notIncluded, "Ask whoever runs your YouGrow to add it to your plan. Decks you already made still open, present and save as PDF."],
          [RAISE_MESSAGES.rateLimited, "Wait a few minutes, then choose Make the first draft again."],
          [RAISE_MESSAGES.outlineOnly, "Fill in the slides yourself, or make a new draft later."],
          [RAISE_MESSAGES.stale, "Reload the page, then make your change again on the newest version."],
          [RAISE_MESSAGES.deckLimit, "Delete a deck you no longer need, then make the new one."],
          [RAISE_MESSAGES.deckFull, "On the next investor's page, press Make one for this fund under Intro, or ask Vizzy to copy this deck for their fund, and change the copy. The versions you already sent stay as they were."],
          [RAISE_MESSAGES.memberOnly, "Ask an admin on your team to make the change."],
          [RAISE_MESSAGES.tooLong, "Shorten the headline, a point or the notes on the slide, then choose Save changes again."],
          [EDITOR_WORDS.noRoom, "A number's chip takes room in the field. Shorten the words, or put the number in the speaker notes."],
          [EDITOR_WORDS.full, "Remove a number from the slide first, or put it on another slide."],
          ...(pitchScripts
            ? ([
                [SCRIPT_WORDS.errors.not_written, "Wait a minute, then choose Write it again. Nothing was kept, so nothing is lost."],
                [SCRIPT_WORDS.errors.deck_full, "Ask Vizzy to copy this deck, or make a new one, and write the script on that deck."],
                [SCRIPT_WORDS.errors.rate_limited, "Wait a few minutes, then write it again."],
                [SCRIPT_WORDS.onlyAdmins, "Ask an admin on your team to write or rewrite it."],
                [SCRIPT_WORDS.errors.not_included, "Ask whoever runs your YouGrow to add the Raise kit to your plan. Scripts already written still open, copy and rehearse."],
              ] as Array<[string, string]>)
            : []),
          ...(raiseNumbers
            ? ([
                [CHANGE_WARNINGS.claimsFixed(5), "Read slide 5's new words, and change them on the slide if they don't say what you meant."],
                [
                  CHANGE_WARNINGS.keptFigure("Google Analytics", 11, "26 Nov"),
                  "Check the connection on Connected, and that your team and Vizzy can both read it, then refresh the numbers again.",
                ],
                [
                  CHANGE_WARNINGS.noFigure("ChartMogul", BLOCK_SHORT.customerChurn),
                  "Check the connection on Connected, then refresh the numbers again. Where the slide says what it needs instead, insert the number.",
                ],
                [
                  CHANGE_WARNINGS.keptMonthsOff(2, "26 Nov"),
                  "Your copy of YouGrow no longer reads tools by month. Ask whoever runs it to turn that back on, or type the figure on the slide.",
                ],
                [
                  MONTH_NUMBER_WORDS.leftOut(MONTH_NUMBER_WORDS.tooFew("Monthly customer churn", SMALL_BASE, "Oct 2026", 8)),
                  "With so few customers, one leaving moves the share a lot, so no slide shows it. Show how many paying customers you have instead, and add churn later.",
                ],
                [
                  MONTH_NUMBER_WORDS.leftOut(MONTH_NUMBER_WORDS.noneOrFewYearAgo("ChartMogul", BLOCK_SHORT.netRevenueRetention, "Oct 2026", SMALL_BASE)),
                  "It compares customers with a year before, so a young business has none yet. Show monthly churn or how many paying customers you have instead.",
                ],
                [STUDIO_WORDS.nothingNew, "Every number was read again and none moved, or it kept its figure. The lines under it say which did, and why."],
                [
                  CHANGE_WARNINGS.movedTool(2, BLOCK_SHORT.mrr, "ChartMogul", "Stripe"),
                  "Read the new figure before you send the deck: two tools can count customers and revenue differently. The version before still shows the old one.",
                ],
                [
                  CHANGE_WARNINGS.keptWhy(MONTH_NUMBER_WORDS.none("ChartMogul", BLOCK_SHORT.customerChurn, "Nov 2026"), 2, "26 Nov"),
                  "The tool was read, but has no figure for that month. Refresh the numbers again once it does, or take the number off the slide.",
                ],
                [WHERE_WORDS.key, "Type only the tool's name, such as Paddle. If you pasted a key anywhere, make a new one in that tool."],
                [NEW_DECK_WORDS.unread, "Make the draft anyway, or come back to New deck in a few minutes."],
                [NUMBER_DIALOG.pasteNone, "Paste one month a line, with its number last."],
              ] as Array<[string, string]>)
            : []),
        ]}
      />

      <NextPage slug="raise-kit" ideaWords={ideaWords} />
    </article>
  );
}
