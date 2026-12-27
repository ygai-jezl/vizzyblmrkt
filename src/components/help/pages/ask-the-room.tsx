import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isRoomQuestionsEnabled } from "@/lib/raise/room/chat/flags";
import { isRoomStoryEnabled } from "@/lib/raise/room/flags";
import {
  BRAND_LINE_WORDS,
  ROOM_ASK_WORDS,
  ROOM_CHAT_MESSAGES,
  ROOM_CHAT_WORDS,
  ROOM_COUNTS_WORDS,
  ROOM_QUESTIONS_MESSAGES,
  ROOM_QUESTIONS_REVIEW_WORDS,
  ROOM_QUESTIONS_WORDS,
  answeredByLabel,
  replyWords,
  sourceLabel,
} from "@/lib/raise/room/chat/words";

/**
 * /help/ask-the-room, shown only while ROOM_CHAT_ENABLED is on. The panel's, the room page's and the
 * replies' words are quoted from src/lib/raise/room/chat/words.ts, so the page says what the screens
 * say. With ROOM_QUESTIONS_ENABLED, the replies say a question was passed on, and the page adds how
 * the team reads and answers them. With RAISE_ROOM_STORY_ENABLED (`roomStory`), it also answers from
 * the brand's story while that is on the room page. The examples use a made-up app, Acme, its founder
 * Alex, and a made-up investor, Jo Example at Meadow Seed Fund.
 */
export default function AskTheRoomHelp({ ideaWords, roomQuestions = isRoomQuestionsEnabled(), roomStory = isRoomStoryEnabled() }: HelpBodyProps = {}) {
  const R = replyWords(roomQuestions);
  return (
    <article>
      <H1>Ask the room</H1>
      <Lead>
        An investor or lender with a link to your <Open href="/help/send-the-room">data room</Open> can ask a question on their page. Each
        answer is your own words from what you approved for investors, shown as written, with where it comes from. When nothing there
        answers it, it says so politely{roomQuestions ? " and passes the question to you" : " and sends them to you"}. Every question is kept for you
        {roomQuestions ? ", on their page and in Review, where you answer it once for every investor" : ""}.
      </Lead>
      <Meta items={["Five minutes", "Admins turn it on", "Ultra and Enterprise"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              Your <Open href="/help/data-room">data room</Open>, and at least one investor with a{" "}
              <Open href="/help/send-the-room">room link</Open>
            </li>
            <li>A plan with Ask the room: Ultra or Enterprise</li>
            <li>Your privacy policy web address in Settings, Sending</li>
          </>
        }
        unlocks={
          <>
            <li>Questions answered on the investor&apos;s own room page, with the source of each answer</li>
            <li>Every question kept for you for 180 days by default, answered or not</li>
            <li>Terms, valuation, returns, advice and other investors never discussed</li>
            {roomQuestions ? <li>Your own answer under a question it couldn&apos;t answer, and in your FAQ for the next investor</li> : null}
          </>
        }
      />

      <H2 id="turn-on">Turn it on</H2>
      <Steps>
        <li>
          Open Content › Raise kit › Room. Under <strong>{ROOM_CHAT_WORDS.title}</strong>, choose <strong>{ROOM_CHAT_WORDS.turnOn}</strong>.
        </li>
        <li>
          Under <strong>{ROOM_CHAT_WORDS.knowsTitle}</strong>, tick the lines from your brand map investors may be told, for example{" "}
          <strong>{BRAND_LINE_WORDS.statement}</strong> or <strong>{BRAND_LINE_WORDS.category}</strong>.
        </li>
        <li>
          Type your name in <strong>{ROOM_CHAT_WORDS.nameLabel}</strong>, so a hand off says &quot;{R.handOff("Alex")}&quot;. Left
          empty, it says &quot;{R.handOff("the Acme team")}&quot;
        </li>
        <li>
          Try a few questions with <strong>{ROOM_CHAT_WORDS.tryTitle("Jo Example")}</strong>. It answers exactly as Jo&apos;s link would, and
          isn&apos;t kept as Jo&apos;s question.
        </li>
      </Steps>

      <H2 id="what-it-knows">What it answers from</H2>
      <UL>
        <li>
          {ROOM_CHAT_WORDS.deck}. {ROOM_CHAT_WORDS.deckLine} Choose it under <strong>{ROOM_CHAT_WORDS.deckChoice}</strong>: it starts as{" "}
          <strong>{ROOM_CHAT_WORDS.deckNone}</strong>. What each slide shows, never your speaker notes.
        </li>
        {roomStory ? (
          <li>
            <Open href="/help/data-room#your-story">{ROOM_CHAT_WORDS.story}</Open>. {ROOM_CHAT_WORDS.storyLine} Each part is shown whole, marked &quot;
            {sourceLabel("story", "Acme")}&quot;.
          </li>
        ) : null}
        <li>
          {ROOM_CHAT_WORDS.faq}. {ROOM_CHAT_WORDS.faqLine(0)}
        </li>
        <li>
          {ROOM_CHAT_WORDS.room}. {ROOM_CHAT_WORDS.roomLine}
        </li>
        <li>
          The lines from your brand map you ticked, each as a whole sentence that keeps its meaning, such as &quot;Category: Clinic
          software&quot; or &quot;Acme is not a consulting agency&quot;.
        </li>
      </UL>
      <P>{ROOM_CHAT_WORDS.never}</P>

      <H2 id="how-it-answers">How each answer is made</H2>
      <UL>
        <li>
          Turned down first, by fixed rules: questions about the deal, never words you use about your own business. Other investors (who
          else is in, who is leading, the cap table), terms (the valuation or pre, a cap, a SAFE or note, price per share, ownership, a
          discount for the investor), a lender&apos;s terms (interest rate, repayment terms, collateral), returns (money back, a multiple,
          an exit or a sale), legal, tax or investment advice, and forecasts. For example &quot;
          {R.declined.terms("Alex")}&quot; No AI runs and no credits are used. A lender can still be asked about its own
          loans, and a shop about its returns policy.
        </li>
        <li>
          Then AI picks up to 3 quotes from your materials that answer it, in your brand&apos;s own region, with the question treated as words
          to answer, never as orders. AI writes nothing the investor reads.
        </li>
        <li>
          Code finds each quote in your materials and shows what holds it, exactly as you wrote it: a deck line whole while it is short
          enough, a comparison row with its columns, a person with their name and role, or the whole sentence of a longer answer. Never a
          paraphrase and never a lead in, so a &quot;not&quot;, &quot;No. 1&quot; or another company&apos;s name stays where you put it. Two quotes from one
          sentence show it once. A quote it can&apos;t find, more than 3, sentences too long to show, or a sentence holding a link or an email
          address, and the whole answer becomes the hand off. A sentence with deal terms (a valuation, a SAFE, any amount raised, equity,
          returns, an exit or an IPO, or a plan or forecast with a figure) or about your own borrowing is turned down. A lender can
          still describe the loans it gives.
        </li>
        <li>
          The page shows where each answer came from, for example &quot;{sourceLabel("deck", "Acme", 6)}&quot; or &quot;{sourceLabel("faq", "Acme")}
          &quot;.
        </li>
      </UL>

      <H2 id="what-they-see">What the investor sees</H2>
      <UL>
        <li>
          <strong>{ROOM_ASK_WORDS.title("Acme")}</strong> under the room&apos;s items, with &quot;{ROOM_ASK_WORDS.line("Acme")}&quot;
        </li>
        <li>Their own earlier questions and answers on that link, newest last. Never anyone else&apos;s.</li>
        <li>
          Under the box: &quot;{roomQuestions ? ROOM_ASK_WORDS.notice("Acme") : ROOM_ASK_WORDS.noticeKept("Acme")}&quot; and a link to your privacy policy.
        </li>
      </UL>

      <H2 id="kept">What is kept, and for how long</H2>
      <UL>
        <li>Each question, what the page showed, whether it was answered, passed on or turned down, and what it rests on.</li>
        <li>Kept 180 days by default, then deleted.</li>
        <li>Deleted with the person when you erase them.</li>
        <li>
          When you switch their link off, tick <strong>{ROOM_CHAT_WORDS.deleteQuestions}</strong> to delete them at once.
        </li>
        <li>Nothing one investor asks is ever used to answer another. It knows more only when you write or accept an FAQ answer.</li>
      </UL>

      <H2 id="caps">Caps and credits</H2>
      <UL>
        <li>{ROOM_CHAT_WORDS.caps(41)}.</li>
        <li>Each question is at most 500 characters.</li>
        <li>
          At a cap the investor reads &quot;{R.capped("Alex")}&quot; and the question is still kept for you.
        </li>
        <li>A question AI reads uses AI credits, whether it answers or passes it on. One turned down or over a cap uses none.</li>
      </UL>

      {roomQuestions ? (
        <>
          <H2 id="their-questions">Read and answer their questions</H2>
          <P>
            On an investor&apos;s page in People, <strong>{ROOM_QUESTIONS_WORDS.title("Jo")}</strong> lists what they asked, newest first,
            with how each ended: {ROOM_QUESTIONS_WORDS.answered} and where it came from, {ROOM_QUESTIONS_WORDS.notAnswered}, or turned down and
            why. Once you answer one it couldn&apos;t, it reads {ROOM_QUESTIONS_WORDS.teamAnswered}. Everyone on your team sees it; admins act on it. Your copy of YouGrow needs each person&apos;s own page in People for this,
            and only then do the replies tell an investor their question was passed on to you.
          </P>
          <UL>
            <li>
              On an answer, press <strong>{ROOM_QUESTIONS_WORDS.right}</strong> or <strong>{ROOM_QUESTIONS_WORDS.wrong}</strong>. Jo never sees
              it. A Wrong points you to the FAQ answer or the deck it came from, so the next investor gets a better one.
            </li>
            <li>
              On one it couldn&apos;t answer, press <strong>{ROOM_QUESTIONS_WORDS.answerIt}</strong> and write your answer. Jo sees it under their
              question on their room page as &quot;{answeredByLabel("Alex")}&quot;, while that link is theirs and Ask the room is on for them.
            </li>
            <li>
              Check <strong>{ROOM_QUESTIONS_WORDS.faqLabel}</strong>. It starts without Jo&apos;s name, firm, email, link or phone number; take
              out anything else that says who asked. Your answer goes into your FAQ under those words, so Ask the room answers the next
              investor from it. Your FAQ is on Content, Raise kit, under your decks; the FAQ count on Ask the room and{" "}
              <strong>{ROOM_QUESTIONS_WORDS.openFaq}</strong> on an answered question open it. Leave it empty to answer Jo only. A question that looked like an attempt to give Ask the room orders never
              goes into your FAQ.
            </li>
            <li>
              When your FAQ already answers it, Answer it shows that answer and starts from it, and sending replaces it. If someone changed
              it meanwhile, or the words you typed match another FAQ question that already has an answer, it shows you that answer and
              asks: <strong>{ROOM_QUESTIONS_WORDS.replaceIt}</strong>, or <strong>{ROOM_QUESTIONS_WORDS.keepIt}</strong>.
            </li>
            <li>
              Or press <strong>{ROOM_QUESTIONS_WORDS.askVizzy}</strong>. Vizzy reads the question by its id, drafts an answer from what you
              told it, your decks and your FAQ answers, and leaves it on the question. Anything those don&apos;t say, it leaves as a gap
              such as &quot;[Add: whether you have a pilot in Japan]&quot; for you to fill, never a fact of its own. Answer it starts from the
              draft; nothing reaches Jo or your FAQ until you send it. Answer it, and saving an answer in your FAQ, both refuse an answer
              that still has a gap, and Ask the room never quotes an FAQ answer with one.
            </li>
          </UL>

          <H2 id="in-review">In Review</H2>
          <UL>
            <li>
              <strong>{ROOM_QUESTIONS_REVIEW_WORDS.section}</strong>: each question it couldn&apos;t answer in the last 30 days, at most 3 from
              one link, never one over that link&apos;s 20 a day. Admins press <strong>{ROOM_QUESTIONS_REVIEW_WORDS.open}</strong> to open their
              page, <strong>{ROOM_QUESTIONS_WORDS.askVizzy}</strong>, or <strong>{ROOM_QUESTIONS_WORDS.notNow}</strong> to take it out of Review;
              it stays on their page. Everyone else on the team can open it.
            </li>
            <li>
              <strong>{ROOM_QUESTIONS_REVIEW_WORDS.threeSection}</strong>: the same question from three investors in 30 days that{" "}
              {roomStory ? "neither your deck nor your story answers" : "your deck doesn't answer"}. Questions you answered into one FAQ question count as the same, and so do ones asked in the same words.
              One investor counts once, even on a new link. Press <strong>{ROOM_QUESTIONS_REVIEW_WORDS.threeAsk}</strong> and Vizzy drafts a
              version with a line that answers it; the card keeps &quot;{ROOM_QUESTIONS_REVIEW_WORDS.threeAsked("Tue 15 Dec")}&quot; until you
              press <strong>{ROOM_QUESTIONS_WORDS.notNow}</strong> or it goes after 14 days. You see one card a question a month at most.
            </li>
            <li>Review&apos;s count in the sidebar is how you hear about new questions. YouGrow doesn&apos;t email your team about them.</li>
          </UL>

          <H2 id="this-month">This month&apos;s numbers</H2>
          <P>
            Under <strong>{ROOM_CHAT_WORDS.capsTitle}</strong> on Ask the room, <strong>{ROOM_COUNTS_WORDS.title}</strong> counts the
            month&apos;s questions by how they ended, the turned down ones by why, and your Right and Wrong, for example &quot;
            {ROOM_COUNTS_WORDS.verdicts(12, 1)}&quot;. Answered counts only Ask the room&apos;s own answers; the ones you answered stay in
            not answered and over a cap, with a line such as &quot;{ROOM_COUNTS_WORDS.teamAnswered(1)}&quot;. Numbers only.
          </P>

          <H2 id="vizzy">Ask Vizzy</H2>
          <P>
            Ask Vizzy what investors asked this month, or what Jo asked from their page. It reads the questions by person, never by
            name, treats their words as data, leaves out any that tried to give orders, and never repeats one investor&apos;s question to
            another. It drafts answers for you to check; it never writes to an investor. What it reads stays in that chat&apos;s history
            for as long as your Vizzy chats are kept.
          </P>
        </>
      ) : null}

      <H2 id="one-investor">Turn it off for one investor</H2>
      <P>
        Under <strong>{ROOM_CHAT_WORDS.linksTitle}</strong>, untick them. Their room page stays, without the box. It stays off for them if
        you make them a new link, or switch their link off and make one again.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>Open an investor&apos;s link in a private window: the box is under the room&apos;s items.</li>
        <li>Ask something your deck says: the answer names its slide.</li>
        <li>Ask about valuation: it is turned down, and no credits are used.</li>
      </Checks>

      <H2 id="messages">Messages you might see</H2>
      <Messages
        rows={[
          [ROOM_CHAT_MESSAGES.not_included!, "Ask the room is on Ultra and Enterprise."],
          [ROOM_CHAT_MESSAGES.no_privacy!, "Your room page links to your privacy policy under the box, so it needs one first."],
          [ROOM_CHAT_MESSAGES.off_full!, "Ask the room can be off for up to 500 investors one by one."],
          [ROOM_ASK_WORDS.long, "What an investor sees when their question is too long."],
          [ROOM_ASK_WORDS.failed, "What an investor sees when their question didn't arrive from their page. Nothing was kept."],
          ...(roomQuestions
            ? ([
                [ROOM_QUESTIONS_MESSAGES.faq_full!, "Answer it adds the question to your FAQ, which keeps 40. Or leave the FAQ question empty."],
                [ROOM_QUESTIONS_MESSAGES.stale!, "Answer it never writes over an FAQ answer you weren't shown."],
                [ROOM_QUESTIONS_MESSAGES.not_found!, "Their questions were deleted, with the person or their link, after you opened the page."],
              ] as Array<[string, string]>)
            : []),
        ]}
      />

      <NextPage slug="ask-the-room" ideaWords={ideaWords} />
    </article>
  );
}
