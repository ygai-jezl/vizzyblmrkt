import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { chatDaysWords, vizzyChatExpiryDays } from "@/lib/agents/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isRaiseBriefEnabled } from "@/lib/raise/brief/flags";
import { isFoundFirmsEnabled } from "@/lib/raise/find/flags";
import { LOOK_WORDS, STUDIO_WORDS } from "@/lib/raise/docs/words";
import { isFollowUpDraftsEnabled, isIntroLearningOn, isRaiseDeckLooksEnabled, isRaiseIntroKeepEnabled, isRaiseLookResultsEnabled, isRaiseMessageHistoryEnabled, isStaleIntrosEnabled } from "@/lib/raise/said/flags";
import { INTRO_CARD_TITLE, INTRO_FORGOTTEN_REFUSED, INTRO_KEEP, INTRO_MEMBER_LINE, INTRO_PAGE_OLD, INTRO_RULES_REFUSED, INTRO_RULES_SHAPE, INTRO_WORDS_REMOVED, introPanelLine } from "@/lib/loops/introWords";
import { LOOP_RULES } from "@/lib/loops/registry";
import { INTRO_FACTS } from "@/lib/loops/editLoops/facts";
import { seenLine } from "@/lib/loops/editLoops/words";
import { isSitesLooksEnabled } from "@/lib/sites/flags";
import { LOOK_RESULTS_WORDS } from "@/lib/raise/said/words";
import { FAQ_WORDS, INTRO_WORDS, SAID_MESSAGES, saidMessage, THREE_ALIKE_WORDS } from "@/lib/raise/said/words";
import { boardJoinsLine, PASTE_BOARD_WORDS, PASTE_MESSAGES, PASTE_WORDS } from "@/lib/crm/paste/words";

/**
 * /help/investor-intros, shown only while RAISE_REASONS_ENABLED is on. Every label and message is
 * quoted from src/lib/raise/said/words.ts and the deck studio's words, so the page says what the
 * screens say. The examples use a made-up app, Acme, a made-up fund and made-up people.
 */
export default function InvestorIntrosHelp({
  ideaWords,
  vizzyChatDays = vizzyChatExpiryDays(),
  deckLooks = isRaiseDeckLooksEnabled(),
  lookResults = isRaiseLookResultsEnabled(),
  introKeep = isRaiseIntroKeepEnabled(),
  messageHistory = isRaiseMessageHistoryEnabled(),
  introLearning = isIntroLearningOn(),
  foundFirms = isFoundFirmsEnabled(),
  raiseBrief = isRaiseBriefEnabled(),
  staleIntros = isStaleIntrosEnabled(),
  followUpDrafts = isFollowUpDraftsEnabled(),
}: HelpBodyProps & { introKeep?: boolean; messageHistory?: boolean; introLearning?: boolean } = {}) {
  // The brand's one look for pages and decks (SITES_LOOKS_ENABLED); read on the server only.
  const brandLook = isSitesLooksEnabled();
  return (
    <article>
      <H1>Investor intros and what they said</H1>
      <Lead>
        Make a version of your deck for each fund, draft a short intro you send yourself by email or LinkedIn, and record what
        each investor said. When three funds pass for the same reason on one version of your deck, Review offers the fix.
      </Lead>
      <Meta items={["A few minutes per investor", "Admins draft and record, the team reads", "While you raise"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              The <Open href="/help/raise-kit">Raise kit</Open>, with an investor deck when you want one to go with the intro
            </li>
            <li>
              The Investors board, set up with <Open href="/help/investors-and-funding">Set up for raising</Open>. Pressing it
              again adds Deck sent.
            </li>
            <li>An email address or a LinkedIn profile on each investor</li>
          </>
        }
        unlocks={
          <>
            <li>A deck for each fund, linked to the deck it came from</li>
            <li>Intros you send from your own mailbox, so replies come to you</li>
            <li>Stage, Last touch and Deck sent kept up to date, and a list of the questions investors ask</li>
          </>
        }
      />

      <H2 id="pasted">Investors from a list</H2>
      <P>
        On the Investors board, press <strong>{PASTE_WORDS.button}</strong> and paste the list with its header row. Under{" "}
        <strong>{PASTE_BOARD_WORDS.label}</strong> pick a stage, such as Research. {PASTE_BOARD_WORDS.hint} Each of them shows on
        the board and gets an {INTRO_WORDS.title} panel. The card in Review says, for example, &quot;{boardJoinsLine("Research")}&quot;
      </P>
      <P>
        Pasted a list before without a stage? Paste the same list again from the board with a stage picked: the people already here
        join the board and get their Firm, and nothing else on their record changes.
      </P>

      <H2 id="intro">Draft an intro</H2>
      <Steps>
        <li>Open an investor from the Investors board. The {INTRO_WORDS.title} panel is under their name.</li>
        <li>
          Pick a <strong>{INTRO_WORDS.deck}</strong>. Decks made for their fund are listed first. With none yet, choose{" "}
          <strong>{INTRO_WORDS.makeForFund}</strong>, then ask Vizzy to tune it to what the fund invests in.
        </li>
        <li>
          Under <strong>{INTRO_WORDS.sendBy}</strong>, pick {INTRO_WORDS.email} or {INTRO_WORDS.linkedin}. Someone with only a
          LinkedIn profile is never emailed.
        </li>
        <li>
          Choose <strong>{INTRO_WORDS.draft}</strong>. Change any words you like.
        </li>
        <li>
          By email, choose <strong>{INTRO_WORDS.gmail}</strong>, <strong>{INTRO_WORDS.mailApp}</strong> or{" "}
          <strong>{INTRO_WORDS.copy}</strong>. On LinkedIn, choose <strong>{INTRO_WORDS.copyMessage}</strong>, then{" "}
          <strong>{INTRO_WORDS.openProfile}</strong> and paste it into a connection note.
        </li>
        <li>
          After you send it, choose <strong>{INTRO_WORDS.sentIt}</strong>. Their fields on the page show the change at once.
        </li>
      </Steps>
      <P>{INTRO_WORDS.never}</P>
      <UL>
        <li>Vizzy writes only from your deck&apos;s own numbers and the fund&apos;s own records. A draft that adds a figure of its own is replaced by a short plain one.</li>
        <li>
          Someone moved to another firm? Change <strong>Firm</strong> on their page. The panel then says, for example, &quot;
          {INTRO_WORDS.otherCompany("Northlight Partners", "Teal Ventures")}&quot; A draft that still names the old firm says so.
          If it&apos;s one firm under two names, give it the same name in both places.
        </li>
        <li>
          When Route in names someone, the draft asks them for the intro instead, by email or LinkedIn, even when the investor has
          only one of those. Put in the introducer&apos;s own address or find their profile yourself; no privacy line is added.
          Change Route in after that, and the panel says who the draft was written to.
        </li>
        <li>
          <strong>{INTRO_WORDS.privacy}</strong> starts ticked for people from a pasted list
          {foundFirms || raiseBrief
            ? `, and for anyone you added at a firm ${raiseBrief ? "in Find investors" : "a tool found"}. It says you found them in a list of investors, or while looking for investors`
            : ""}
          .
          Ask your lawyer about its wording.
        </li>
        <li>LinkedIn allows 300 characters in a note with a connection request; the count shows how many you have used.</li>
      </UL>

      <H2 id="sent">I sent it</H2>
      <P>
        One press moves their Stage to Contacted when they were at Research or had none (a later stage never moves back), sets Last
        touch to today, and fills Deck sent with the deck, its version and its look. That version of the deck is kept for good, so
        Deck sent always opens what they saw.
      </P>
      <P>
        No deck yet? A first LinkedIn note often goes before one. {INTRO_WORDS.sentIt} still moves their Stage and sets Last touch,
        and Deck sent stays empty until a deck goes with an intro.
      </P>
      {introKeep ? (
        <>
          <H2 id="kept">Your drafts and what you sent</H2>
          <UL>
            <li>
              Your draft is saved on their record a moment after you stop typing, and <strong>{INTRO_WORDS.saved}</strong> shows
              when it is. Leave the page and come back: it is still there.
            </li>
            {messageHistory ? (
              <li>
                Every <strong>{INTRO_WORDS.sentIt}</strong> is kept under <strong>{INTRO_WORDS.sentList}</strong> on their{" "}
                {INTRO_WORDS.title} panel, so you build up a history of what went to each person. The oldest is their{" "}
                <strong>{INTRO_WORDS.firstMessage}</strong> and each one after it a <strong>{INTRO_WORDS.followUp}</strong>, with the day,
                email or LinkedIn, and whether you changed Vizzy&apos;s draft. With no draft on the panel only that it went is kept, sent
                the way Send by says. If their record already showed contact before the first one kept, such as a Last touch or a stage
                past Research, none is marked as the first. When a paste joins two records for one person, their messages join too.
                Their timeline shows each one, and admins see its words there too.
              </li>
            ) : (
              <li>
                After <strong>{INTRO_WORDS.sentIt}</strong>, the message you sent is listed under <strong>{INTRO_WORDS.sentList}</strong>{" "}
                on their {INTRO_WORDS.title} panel, with whether you changed Vizzy&apos;s draft. Their timeline shows it went, and admins
                see its words there too. The newest 10 are kept.
              </li>
            )}
            <li>
              <strong>{INTRO_WORDS.askVizzy}</strong> lets Vizzy read the draft and the intros you sent, without their name or
              address, and write new words in the chat for you to paste in. Vizzy can&apos;t change the draft itself.
            </li>
            <li>Your drafts and sent intros are part of their record: exporting their data includes them, and erasing them deletes them.</li>
            {introLearning ? (
              <li>
                Vizzy keeps its own draft beside the words you sent, counts whether you changed it, and learns from your changes: see{" "}
                <a href="#learned-intros">{INTRO_CARD_TITLE}</a>.
              </li>
            ) : (
              <li>
                Vizzy keeps its own draft beside the words you sent{messageHistory ? ", and counts whether you changed it" : ""}, but it
                doesn&apos;t learn from your changes yet.
              </li>
            )}
          </UL>
        </>
      ) : null}

      {followUpDrafts ? (
        <>
          <H2 id="follow-ups">Draft a follow-up</H2>
          <P>
            Once an <strong>{INTRO_WORDS.sentIt}</strong> is kept on someone, their {INTRO_WORDS.title} panel offers{" "}
            <strong>{INTRO_WORDS.draftFollowUp}</strong>. When <Open href="/admin/approvals">Review</Open> says someone has gone quiet, its
            Open button takes an admin straight there.
          </P>
          <Steps>
            <li>
              Under <strong>{INTRO_WORDS.news}</strong>, type what has happened since, such as &quot;Two shops started a trial
              last week.&quot; Leave it empty and Vizzy uses a number that has got better on your deck since your last message, if one
              has.
            </li>
            <li>
              Choose <strong>{INTRO_WORDS.draftFollowUp}</strong>, and change any words you like. It uses the same AI credits as an intro.
            </li>
            <li>
              By email, choose <strong>{INTRO_WORDS.copy}</strong>, then <strong>{INTRO_WORDS.findEmail}</strong>, and paste it as a
              reply to your last email. On LinkedIn, send it as a message once they&apos;ve accepted your request.
            </li>
            <li>
              Choose <strong>{INTRO_WORDS.sentIt}</strong>. Last touch becomes today, and the reminder in Review goes.
            </li>
          </Steps>
          <UL>
            <li>Vizzy reads your first and last message to them and how many you&apos;ve sent. From the second follow-up on, it makes it easy for them to say no.</li>
            <li>Once their Stage is past Contacted, or past Applied, it stops writing as if they haven&apos;t answered and offers a next step instead.</li>
            <li>
              It never says they answered or read anything, and never makes up news. A number counts only when you sent them this same
              deck before, YouGrow knows what it counts, and it got better over the same length of time. Tell them about one that got worse yourself. With nothing
              new, it says plainly that it&apos;s a follow-up.
            </li>
            <li>
              {INTRO_WORDS.findEmail} opens a search in your own Gmail. YouGrow doesn&apos;t read your mailbox, so it can&apos;t tell when
              they reply.
            </li>
            <li>
              A message that asked someone else for the intro never counts as one to the investor. In the list it says &quot;
              {INTRO_WORDS.toIntroducer}&quot;. A message kept before YouGrow noted this counts as one to the investor, unless it
              asks someone to introduce you.
            </li>
            <li>
              While Route in names someone, the panel drafts the intro only, as it may not know who an older message went to. It drafts no
              follow-ups to anyone in Passed, Money in or Funds in.
            </li>
            <li>
              Want a fresh start? Choose <strong>{INTRO_WORDS.newIntro}</strong>.
            </li>
            {introLearning ? <li>Changes your team makes to a follow-up don&apos;t change what Vizzy learned about your intros.</li> : null}
          </UL>
        </>
      ) : null}

      {staleIntros ? (
        <>
          <H2 id="old-numbers">When your deck&apos;s numbers change</H2>
          <P>
            Drafted an intro, then updated the deck? The {INTRO_WORDS.title} panel names each number the draft still says that the deck
            now shows differently, for example &quot;{INTRO_WORDS.oldNumber("People on the waitlist", "1,100", "1,240")}&quot; Check it
            before you send: an investor may have both open.
          </P>
          <UL>
            <li>
              Change the number in the message and the line goes. Or choose <strong>{INTRO_WORDS.redraft}</strong>, which writes a new
              message in place of yours and uses AI credits, as any draft does.
            </li>
            <li>
              On the Investors board, admins see everyone it applies to: &quot;{INTRO_WORDS.oldNumbersBoard(2)}&quot; and their names. Each
              name opens the {INTRO_WORDS.title} panel on their page. People in Passed, Money in or Funds in are left out.
              Anyone whose draft was written from a deck you&apos;ve since deleted is named on a line of their own, as nothing can
              check those numbers.
            </li>
            <li>
              A draft is checked against the deck it was written from, so update your deck first. If you&apos;ve made a deck
              for their fund since, it&apos;s checked against that one. A draft written with no deck has nothing to check, and nor
              does one from before this was turned on.
            </li>
            <li>
              It reads numbers in digits, such as 1,100 or £14.2k, not in words, such as &quot;a thousand&quot;. A length of time,
              such as 20 minutes, isn&apos;t taken for one of your numbers. A number under 100 counts only beside its own name, as in
              &quot;8 paying customers&quot;, because &quot;a team of 8&quot; means something else.
            </li>
            <li>YouGrow never changes your words by itself, and messages you already sent stay as they were.</li>
            <li>Ask Vizzy about someone on their page, and it says which numbers in their draft are old.</li>
          </UL>
        </>
      ) : null}

      {introKeep && introLearning ? (
        <>
          <H2 id="learned-intros">{INTRO_CARD_TITLE}</H2>
          <P>
            When your team changes Vizzy&apos;s draft and then presses {INTRO_WORDS.sentIt}, Vizzy learns what your team keeps
            changing, for your brand only and separately for email and LinkedIn. Nobody gives it a list of things to look for: it
            learns whatever the changes show, and keeps a rule only when at least {LOOP_RULES.learningPairs} changed intros show it.
            The next intro on that channel follows the rules, and its Intro panel says so, for example &quot;
            {introPanelLine({ arm: "learned", rules: 4, scope: "intro.linkedin" })}&quot;
          </P>
          <UL>
            <li>
              A channel learns once it has {LOOP_RULES.editsFloor.pairs} changed intros from {LOOP_RULES.editsFloor.days} different
              days, and again when {LOOP_RULES.newEdits} more arrive, at most once a week. It keeps up to {LOOP_RULES.ruleItems} rules,
              and only rules: it never keeps a message your team sent, or a part of one. When nothing shows in at least{" "}
              {LOOP_RULES.learningPairs} of them, it learns nothing that time, and the rules in use stay. A channel with no rules yet
              then says so on the card, and Vizzy tries again once your team changes another intro.
            </li>
            <li>
              Before anything is learned, YouGrow takes out each investor&apos;s name and email address, their firm, the person named
              in Route in, links, handles, phone numbers, figures, and words written as names. A rule that still holds one is left
              out. It is a careful check, not a promise: read the rules on the card, and use Edit or Forget if one
              carries a detail it shouldn&apos;t. In German, where every noun has a capital, the nouns are taken out too, so
              few rules are learned from intros written in German. A change of a word or two still counts as changed, but
              teaches nothing.
            </li>
            <li>
              About 1 intro in 20 is written without what Vizzy learned, so YouGrow can check that learning helps. It compares how
              often your team changes drafts written with the rules against the drafts before them, and watches drafts nobody
              sends. If the rules read worse, a Go back card waits in <Open href="/admin/approvals">Review</Open>: Go back, or{" "}
              {INTRO_KEEP}.
            </li>
            <li>
              The rules show on the <Open href="/admin/raise#learned-intros">Raise kit</Open> page, under Which looks land. Admins
              can Undo (the rules before come back, and the intros that taught the undone ones are left out), Edit the rules (set
              by your team, so Vizzy leaves them alone), Forget (no rules, and never learn from those intros again), see History,
              and Pause intro learning from the card&apos;s menu. Members read the card: {INTRO_MEMBER_LINE}
            </li>
            <li>
              Under each learned rule the card says how many of the changed intros showed it, for example &quot;
              {seenLine(INTRO_FACTS, { n: 4, of: 6 })}&quot;. Rules your team wrote with Edit have no such line, and nor do
              rules learned before YouGrow kept the count.
            </li>
            <li>Vizzy can read the rules too, as data about how your team writes, when you ask what it learned.</li>
          </UL>
        </>
      ) : null}

      <H2 id="replies">What they said</H2>
      <P>
        Paste their reply or your notes into Ask Vizzy, for example &quot;Jo from Meadow replied: we like the team but the space
        feels crowded&quot;. Vizzy proposes their Stage, a Pass reason and Last touch on their page, and you confirm. Only what you
        confirm is saved to their record. What you paste stays in your chat history, like anything you type there
        {vizzyChatDays ? `, until the chat is deleted ${chatDaysWords(vizzyChatDays)} after it starts` : null}. Vizzy then lists
        the questions they asked and asks whether to add them to your FAQ, without who asked.
      </P>

      <H2 id="faq">{FAQ_WORDS.title}</H2>
      <P>
        On Content, Raise kit, under your decks. {FAQ_WORDS.line} A question asked again counts up. Write an answer, or ask Vizzy to
        draft one; Vizzy&apos;s show <strong>{FAQ_WORDS.byVizzy}</strong> until you change them.
      </P>

      <H2 id="three-alike">Three alike</H2>
      <P>
        When three funds pass for the same reason on the same version of your main deck, or on fund copies made from that version,
        Review shows a card under <strong>{THREE_ALIKE_WORDS.section}</strong> with <strong>{THREE_ALIKE_WORDS.fixLabel}</strong>.
        Choose <strong>{THREE_ALIKE_WORDS.make(3)}</strong> and Vizzy saves the next version of the main deck as a draft, or{" "}
        <strong>{THREE_ALIKE_WORDS.notNow}</strong>. Fund copies you already sent stay as they were; for the next funds, make a fresh copy with{" "}
        <strong>{INTRO_WORDS.makeForFund}</strong> on their Intro. &quot;No reason given&quot; never counts, and only reasons a deck can answer raise one. A deck gets at most one card a
        week, and a card goes after 14 days. If your cap table tool, such as Carta, couldn&apos;t be read just then, the version is
        saved and the card says its numbers went unchecked, with <strong>{THREE_ALIKE_WORDS.open}</strong>: check its figures before
        you send it.
      </P>
      <Messages
        rows={[
          [saidMessage("cap_table", "card"), "Nothing was saved. Try again, or choose Not now and change the deck yourself, with no figure from your cap table on it."],
          [saidMessage("cap_unchecked", "card"), "Nothing was saved. Try again later, once your cap table tool answers, or choose Not now and change the deck yourself."],
          [saidMessage("cap_readers_only", "card"), "Nothing was saved. Ask an admin to make the fix from Review, or choose Not now and change the deck yourself."],
        ]}
      />

      <H2 id="looks">Looks</H2>
      <P>
        Every deck has a look, drawn from your brand&apos;s colours, fonts and logo. Choose <strong>{STUDIO_WORDS.lookNamed("Clean")}</strong> on a
        deck to see its look, pick another when there is one, and tick <strong>{STUDIO_WORDS.lookMakeDefault}</strong>. A new look
        saves a new version, so a version someone was sent keeps the look they saw.
      </P>
      {deckLooks ? (
        <>
          <P>There are four looks, each with a small cover in your colours beside its name:</P>
          <UL>
            {Object.values(LOOK_WORDS).map((w) => (
              <li key={w.label}>
                <strong>{w.label}</strong>: {w.line}
              </li>
            ))}
          </UL>
          <P>
            A look never changes your fonts, your logo or how a slide is laid out: only colours, how heavy headings are, capitals
            and rules. On dark or filled slides your logo sits on a white plate so it still reads. Ask Vizzy to put a deck in another
            look and it saves a new version for you to check.
          </P>
          {brandLook ? (
            <P>
              These four are your brand&apos;s look on <Open href="/help/brand-look">Brand › Look</Open> too. Picking one there makes new decks
              start in it, and ticking <strong>{STUDIO_WORDS.lookMakeDefault}</strong> here makes it your brand&apos;s look.
            </P>
          ) : null}
        </>
      ) : null}
      {deckLooks && lookResults ? (
        <>
          <H2 id="which-looks-land">{LOOK_RESULTS_WORDS.title}</H2>
          <P>
            On the Raise kit page, <strong>{LOOK_RESULTS_WORDS.title}</strong> counts, for each look, the people you sent it to with
            I sent it and where they are now: replied, a first meeting or further, or passed and why. It reads Deck sent and your
            board each time the page opens, for your brand only, and keeps nothing new about anyone. Each look on a deck&apos;s Look
            panel shows the same line.
          </P>
          <P>{LOOK_RESULTS_WORDS.rule}</P>
          <P>
            Each person counts under the deck they were sent first, the one that opened the door, in the look that version was
            drawn in, even when you send them a newer version later. A fund&apos;s own copy counts under its own look. Someone sent a
            deck before YouGrow kept first sends counts under the deck they were sent last, and the card says how many. A Deck sent
            typed by hand, or naming a deck you deleted, isn&apos;t counted, and the card says that too. Vizzy reads the same numbers
            and only says a look does better when this page does.
          </P>
        </>
      ) : null}

      <H2 id="vizzy">Ask Vizzy</H2>
      <UL>
        <li>&quot;Make a version of our seed deck for Meadow Seed Fund and tune it to what they invest in.&quot;</li>
        <li>&quot;Jo replied: not one for us right now, the market feels crowded.&quot;</li>
        <li>&quot;Draft an answer to the most asked question in our FAQ.&quot;</li>
        {deckLooks && lookResults ? <li>&quot;Which of our deck looks is getting more first meetings?&quot;</li> : null}
        {introKeep && introLearning ? <li>&quot;What have you learned from how we change your intros?&quot;</li> : null}
        {followUpDrafts ? <li>&quot;Make the follow-up on this page shorter and warmer.&quot;</li> : null}
      </UL>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>A list pasted from the board with a stage picked puts each investor on the board, with their firm in Firm.</li>
        <li>An investor&apos;s page shows the Intro panel, and Open in Gmail fills in the subject and the message.</li>
        <li>After I sent it, the board shows them under Contacted with today as Last touch.</li>
        {introKeep && messageHistory ? <li>After I sent it, Sent on their Intro panel lists it, and the first one says First message.</li> : null}
        {introKeep && introLearning ? (
          <li>
            After {LOOP_RULES.editsFloor.pairs} changed LinkedIn intros on {LOOP_RULES.editsFloor.days} days, {INTRO_CARD_TITLE} on the
            Raise kit page shows LinkedIn rules within a day, and the next LinkedIn draft says it follows them.
          </li>
        ) : null}
        <li>The deck&apos;s versions list keeps the version you sent.</li>
        {deckLooks ? <li>A deck put in Bold, Dark or Paper saves a new version, and an earlier version still shows in the look it had.</li> : null}
        {deckLooks && lookResults ? <li>After I sent it on an investor, {LOOK_RESULTS_WORDS.title} on the Raise kit page counts one more for that deck&apos;s look.</li> : null}
      </Checks>

      <H2 id="messages">Messages you might see</H2>
      <Messages
        rows={[
          [SAID_MESSAGES.setup_needed!, "An admin opens Settings › Data model and presses Set up for raising, then try again."],
          [SAID_MESSAGES.no_email!, "Pick LinkedIn under Send by."],
          [SAID_MESSAGES.no_linkedin!, "Pick Email under Send by."],
          [SAID_MESSAGES.not_included!, "Ask whoever runs your YouGrow to add the Raise kit to your plan."],
          [SAID_MESSAGES.deck_limit!, "Delete a deck you no longer need, then make the fund's deck."],
          [SAID_MESSAGES.sent_full!, `Every version you send is kept, so a deck has room for so many. On the next investor's page, press ${INTRO_WORDS.makeForFund} under Intro, or ask Vizzy to copy this deck for their fund, and send the copy.`],
          [SAID_MESSAGES.deck_full!, `Make a copy for the next funds the same way, with ${INTRO_WORDS.makeForFund} on an investor's Intro or by asking Vizzy, and change the copy. The versions you already sent stay as they were.`],
          [INTRO_WORDS.outline, "Change the words before you send it, or draft it again later."],
          ...(followUpDrafts
            ? ([
                [SAID_MESSAGES.follow_up_route!, "Someone filled in Route in after you opened the page. Empty it if your last message went to the investor, then draft again."],
                [SAID_MESSAGES.follow_up_closed!, "Someone moved them on the board after you opened the page. Move them back if they're still talking to you."],
                [SAID_MESSAGES.nothing_sent!, `Press ${INTRO_WORDS.sentIt} after each message you send, so the next one can follow up on it.`],
              ] as [string, string][])
            : []),
          ...(staleIntros
            ? ([
                [INTRO_WORDS.numbersUnchecked, `Reload the page. If it still says so, the deck was probably deleted: compare the numbers with the deck you plan to send, or choose ${INTRO_WORDS.redraft} with that deck picked.`],
                [INTRO_WORDS.boardUnchecked, "Reload the board. Each person's own page checks their draft too."],
                [INTRO_WORDS.goneBoard(2), `Open each one, then compare the numbers with the deck you plan to send, or choose ${INTRO_WORDS.redraft} with that deck picked.`],
              ] as [string, string][])
            : []),
          [PASTE_MESSAGES.board_stage_gone, "Pick a stage your board still uses, or choose Not on the board, and read the list again."],
          ...(introKeep && introLearning
            ? ([
                [INTRO_RULES_REFUSED, "Take out the link, email address, handle or phone number, then save again."],
                [INTRO_RULES_SHAPE, "Shorten or remove rules until they fit, then save again."],
                [INTRO_PAGE_OLD, "Copy the rules you typed, reload the page, then edit the rules and save them again."],
                [INTRO_FORGOTTEN_REFUSED, "Nothing to do: Vizzy writes that channel's intros without learned rules until it learns new ones."],
                [INTRO_WORDS_REMOVED, "Edit the rules instead, or wait for Vizzy to learn new ones."],
              ] as [string, string][])
            : []),
        ]}
      />

      <NextPage slug="investor-intros" ideaWords={ideaWords} />
    </article>
  );
}
