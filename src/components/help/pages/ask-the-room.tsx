import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import type { HelpBodyProps } from "@/lib/help/pages";
import { BRAND_LINE_WORDS, ROOM_ASK_WORDS, ROOM_CHAT_MESSAGES, ROOM_CHAT_WORDS, ROOM_REPLY_WORDS, sourceLabel } from "@/lib/raise/room/chat/words";

/**
 * /help/ask-the-room, shown only while ROOM_CHAT_ENABLED is on. The panel's, the room page's and the
 * replies' words are quoted from src/lib/raise/room/chat/words.ts, so the page says what the screens
 * say. The examples use a made-up app, Acme, its founder Alex, and a made-up investor, Jo Example at
 * Meadow Seed Fund.
 */
export default function AskTheRoomHelp({ ideaWords }: HelpBodyProps = {}) {
  return (
    <article>
      <H1>Ask the room</H1>
      <Lead>
        An investor or lender with a link to your <Open href="/help/send-the-room">data room</Open> can ask a question on their page. Each
        answer is your own words from what you approved for investors, shown as written, with where it comes from. When nothing there
        answers it, it says so politely and passes the question to you. Every question is kept for you.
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
          Type your name in <strong>{ROOM_CHAT_WORDS.nameLabel}</strong>, so a hand off says &quot;{ROOM_REPLY_WORDS.handOff("Alex")}&quot;. Left
          empty, it says &quot;{ROOM_REPLY_WORDS.handOff("the Acme team")}&quot;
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
          {ROOM_REPLY_WORDS.declined.terms("Alex")}&quot; No AI runs and no credits are used. A lender can still be asked about its own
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
          Under the box: &quot;{ROOM_ASK_WORDS.notice("Acme")}&quot; and a link to your privacy policy.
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
          At a cap the investor reads &quot;{ROOM_REPLY_WORDS.capped("Alex")}&quot; and the question is still kept for you.
        </li>
        <li>A question AI reads uses AI credits, whether it answers or passes it on. One turned down or over a cap uses none.</li>
      </UL>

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
        ]}
      />

      <NextPage slug="ask-the-room" ideaWords={ideaWords} />
    </article>
  );
}
