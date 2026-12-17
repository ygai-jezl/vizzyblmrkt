import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import type { HelpBodyProps } from "@/lib/help/pages";
import { chatDaysWords, vizzyChatExpiryDays } from "@/lib/agents/flags";
import { isVizzyRaiseApplicationsEnabled } from "@/lib/raise/applications/flags";
import { isApplicationsCapTableEnabled } from "@/lib/raise/capTable/flags";
import { RAISE_APPLICATION_LIMITS } from "@/lib/raise/applications/types";
import { APPLICATION_MESSAGES, APPLICATION_WORDS, WARNING_WORDS } from "@/lib/raise/applications/words";

/**
 * /help/application-drafts, shown only while RAISE_APPLICATIONS_ENABLED is on. The tab's words are
 * quoted from src/lib/raise/applications/words.ts, so the page says what the screen says. The examples
 * use a made-up café brand. With Vizzy answering applications (`applicationsVizzy`), a section on it.
 * With the cap table in the Raise kit (`raiseCapTable`, isApplicationsCapTableEnabled), how an
 * application is offered the connected cap table's figures; with chats that expire (`vizzyChatDays`,
 * VIZZY_CHAT_EXPIRY_ENABLED), how long Vizzy's chat keeps the figures it was given.
 */
export default function ApplicationDraftsHelp({
  ideaWords,
  applicationsVizzy = isVizzyRaiseApplicationsEnabled(),
  raiseCapTable = isApplicationsCapTableEnabled(),
  vizzyChatDays = vizzyChatExpiryDays(),
}: HelpBodyProps = {}) {
  return (
    <article>
      <H1>Application drafts</H1>
      <Lead>
        Answer an accelerator&apos;s or a grant&apos;s questions in one place, on Content › Raise kit › {APPLICATION_WORDS.tab}. Paste the
        form&apos;s questions, write or check an answer to each, then copy them into the form. YouGrow never submits anything.
      </Lead>
      <Meta items={["Fifteen minutes", "Admins change it, the team reads and copies", "Before a deadline"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              The <Open href="/help/raise-kit">Raise kit</Open> on your plan
            </li>
            <li>The application form open in another tab, so you can copy its questions</li>
          </>
        }
        unlocks={
          <>
            <li>Every answer in one place, with what to check before you send</li>
            <li>Answers your team can find again next time, in Search</li>
          </>
        }
      />

      <H2 id="start">Start an application</H2>
      <Steps>
        <li>
          Open Content › Raise kit and choose the <strong>{APPLICATION_WORDS.tab}</strong> tab.
        </li>
        <li>
          Press <strong>{APPLICATION_WORDS.newApplication}</strong> and give it a name, for example the programme and the round.
        </li>
        <li>
          Paste the form&apos;s questions, one per line. Numbering at the start of a line, such as 1. or 2), is taken off. Add a limit at the
          end of a line: (500) or (500 characters) for characters, (100 words) or (up to 300 words) for words. A year in brackets, such as
          (2024), stays part of the question.
        </li>
        <li>
          Press <strong>{APPLICATION_WORDS.create}</strong>. With no questions, the page offers questions most applications ask, which you can
          use with <strong>{APPLICATION_WORDS.useStarter}</strong>.
        </li>
      </Steps>
      <P>
        An application holds up to {RAISE_APPLICATION_LIMITS.questions} questions, and a brand up to {RAISE_APPLICATION_LIMITS.applications}{" "}
        applications. Add more questions later with <strong>{APPLICATION_WORDS.addQuestions}</strong>.
      </P>

      <H2 id="answer">Write and check each answer</H2>
      <UL>
        <li>
          Type an answer under each question, then press <strong>{APPLICATION_WORDS.save}</strong>. The count under it shows its length
          against the limit, for example &quot;{APPLICATION_WORDS.length(212, { n: 300, unit: "chars" })}&quot;.
        </li>
        <li>
          After a save, each answer is checked. These are warnings, so you can still copy it:
          <UL>
            <li>a figure that isn&apos;t in your decks or your numbers, for example: {WARNING_WORDS.figures(["£400k"])}</li>
            <li>going over the question&apos;s limit</li>
            <li>a gap left to fill, such as [Add: active users this month]</li>
            <li>a dash used as punctuation, or a phrase that reads as written by AI</li>
          </UL>
        </li>
        <li>
          <strong>{APPLICATION_WORDS.copy}</strong> copies one answer. <strong>{APPLICATION_WORDS.copyAll}</strong> copies every answer, each
          under its question.
        </li>
        <li>Your team sees every application. Only admins change one.</li>
      </UL>

      {applicationsVizzy ? (
        <>
          <H2 id="ask-vizzy">Ask Vizzy to answer them</H2>
          <P>
            Press <strong>{APPLICATION_WORDS.ask}</strong> on an application, or ask &quot;{APPLICATION_WORDS.askPrompt("Spring accelerator")}&quot;
            in Ask Vizzy.
          </P>
          <UL>
            <li>Vizzy reads your deck, what it knows about your business and your numbers, then drafts an answer to each question.</li>
            <li>
              Vizzy uses the figures on your deck and in your numbers. A figure that isn&apos;t on your deck or in your numbers is flagged for
              you to check. Where Vizzy doesn&apos;t know, it leaves a gap for you to fill, such as [Add: monthly revenue].
            </li>
            <li>Each of its answers is marked {APPLICATION_WORDS.byVizzy} until you change it. Vizzy never replaces an answer you wrote unless you ask it to.</li>
            <li>Vizzy says what to check in its answers, and the page shows the same warnings.</li>
          </UL>
        </>
      ) : null}

      {raiseCapTable ? (
        <>
          <H2 id="cap-table">Figures from your cap table</H2>
          <P>
            With your cap table tool connected, such as Carta, an application shows one closed list, &quot;{APPLICATION_WORDS.capTable}&quot;,
            above its questions. Open it to see each figure with where it comes from and the day it is as of, for example &quot;Fully diluted
            shares: 10,000,000 (from Carta, as of 16 Dec)&quot;.
          </P>
          <UL>
            <li>
              A figure in any answer that matches your cap table isn&apos;t flagged as made up: one of these, or another your tool gives,
              such as an earlier round or one share class. It can be written in full or rounded, such as $19.9M for $19,850,000, with at
              least two digits, and money needs its currency shown. Any other figure is flagged for you to check.
            </li>
            {applicationsVizzy ? (
              <li>
                Vizzy is given the list for the whole application, and uses a figure only in an answer to a question about rounds, money
                raised or valuation, saying the day it is as of. What Vizzy reads about an application, these figures among it, stays in
                that chat with Vizzy until the chat is deleted
                {vizzyChatDays ? `, ${chatDaysWords(vizzyChatDays)} after it starts` : null}.
              </li>
            ) : (
              <li>Copy what you need into an answer yourself.</li>
            )}
            <li>
              The application opens at once, and YouGrow asks your cap table tool for the figures just after. When you save, it waits up to
              a few seconds for them. If your tool can&apos;t be read just then, the answers are checked without it, a flagged figure says
              it couldn&apos;t be checked, and the page asks again. Decks, investor updates and Ask the room never show cap table figures.
            </li>
            <li>
              Reading the figures keeps none of them. A figure you or Vizzy put in an answer is saved with the answer, like anything you
              type. An answer saved with one of these figures in it stays out of brand search, so it never turns up in search or in
              Vizzy&apos;s other work; its question still does. So does an answer saved while your cap table couldn&apos;t be read, when
              it holds a figure that could be one, such as $2.5M or 25,000. Change the answer and save it to have it checked again.
            </li>
            <li>
              The connection needs both members and Vizzy ticked on Settings › Connections › Connected.{" "}
              <Open href="/help/data-room#cap-table">Data room</Open> has the messages you might see.
            </li>
          </UL>
        </>
      ) : null}

      <H2 id="what-is-kept">What YouGrow keeps</H2>
      <UL>
        <li>The application&apos;s name, its questions with their limits, and each answer with who wrote it and when.</li>
        {raiseCapTable ? (
          <li>
            Nothing from reading your cap table, apart from a line on the connection saying who read it and when. A cap table figure is
            kept only when someone puts it in an answer, and then that answer stays out of brand search.{" "}
            <Open href="#cap-table">Figures from your cap table</Open> has the rest.
          </li>
        ) : null}
        <li>YouGrow never sends or submits an application. You copy each answer into the form yourself.</li>
        <li>
          <strong>{APPLICATION_WORDS.deleteApplication}</strong> removes it and its answers for good.
        </li>
      </UL>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>The Applications tab shows your application with how many questions are answered, for example &quot;{APPLICATION_WORDS.counts(6, 8)}&quot;.</li>
        <li>Pasting a copied answer into the form gives the same words you see on the page.</li>
        {applicationsVizzy ? <li>After you ask Vizzy, its answers show on the page marked {APPLICATION_WORDS.byVizzy}.</li> : null}
      </Checks>

      <H2 id="messages">Messages you might see</H2>
      <Messages
        rows={[
          [APPLICATION_MESSAGES.stale_version!, "Someone saved after you opened the page. Copy anything you changed, reload, then add it again."],
          [APPLICATION_MESSAGES.application_limit!, "Delete an application you no longer need."],
          [APPLICATION_MESSAGES.not_included!, "Ask whoever runs your YouGrow to add the Raise kit to your plan."],
        ]}
      />

      <NextPage slug="application-drafts" ideaWords={ideaWords} />
    </article>
  );
}
