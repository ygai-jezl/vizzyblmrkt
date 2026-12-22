import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import type { HelpBodyProps } from "@/lib/help/pages";
import { chatDaysWords, vizzyChatExpiryDays } from "@/lib/agents/flags";
import { isVizzyRaiseApplicationsEnabled } from "@/lib/raise/applications/flags";
import { isApplicationsCapTableEnabled } from "@/lib/raise/capTable/flags";
import { RAISE_APPLICATION_LIMITS } from "@/lib/raise/applications/types";
import { APPLICATION_MESSAGES, APPLICATION_WORDS, WARNING_WORDS } from "@/lib/raise/applications/words";
import { CAP_TABLE_COPY } from "@/lib/raise/capTable/words";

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
            shares: 10,000,000 (from Carta, as of 16 Dec)&quot;. When your tool lists two or more rounds with cash, each in one entry and
            every one naming its cash in the same currency, it also gives raised to date, the sum of those rounds.
          </P>
          <UL>
            <li>
              A figure copied from the list is never flagged as made up, whatever its size or currency, such as &quot;4&quot; share classes
              or &quot;CHF 1,500,000&quot;, when it is copied whole: $2M, 2 Cr, 2 francs, 2% or 2 times is still flagged when the list shows 2 SAFEs. Nor is one that matches your cap table another way: another figure your tool gives, such as an
              earlier round, a count of any size copied whole, such as one share class&apos;s 7,450 shares, or one written rounded, such as $19.9M for $19,850,000, with at least two digits and money
              with its currency shown. Any other figure is flagged for you to check.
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
              a few seconds for them. If your tool can&apos;t be read whole, the answers are checked with what was read, and a flagged
              figure says it couldn&apos;t be checked. The list says why. When it lasts until something changes, it says what and who
              can change it: your tool&apos;s login not seeing part of it, or your tool giving some amounts with no currency or a
              round&apos;s cash in more than one entry, is changed in the tool; some figures in a form YouGrow can&apos;t read, or more
              rows than YouGrow reads at once, by whoever runs your copy of YouGrow. Every save is checked this way until it changes,
              and says so in its own words. When it is just now, such as too many reads, it says so, and when the read failed or
              took too long, the page asks once more. When neither ask gets an answer, the page says the numbers couldn&apos;t be
              checked and offers {APPLICATION_WORDS.capTryAgain}, and a flagged figure says it couldn&apos;t be checked. Decks,
              investor updates and Ask the room never show cap table figures.
            </li>
            <li>
              Reading the figures keeps none of them. A figure you or Vizzy put in an answer is saved with the answer, like anything you
              type. An answer saved with one of these figures in it stays out of brand search, so it never turns up in search or in
              Vizzy&apos;s other work; its question still does. A number in an answer holds it when your cap table gives that number,
              with any currency written or none, in any script&apos;s digits. One with a decimal point and three or more digits holds by
              its first digits, rounded or cut short, whatever follows, such as 19.85, 19.9, 19.8 or 19,85 Millionen for a post money of
              19,850,000. Any other holds to the
              digits shown, with its scale word, such as 19,850,000, $20M, 124 lacs or 1,985万, and a count of any size, in figures or
              words, such as 950 shares. It needs at least two significant digits, or one with a currency or a scale word, such as $8M,
              which holds only a number of exactly that value, 8,000,000. A single digit on its own or a zero, such as 4 share classes,
              never holds an answer, nor does 4,000 against 4 rounds, a percentage or a multiple. A number in kanji, one split across
              lines, and one in two parts with a comma between, such as $19 million, 850 thousand, are read in parts or not at all.
              While your tool&apos;s count of SAFEs can&apos;t be read, such as when it gives it in a form YouGrow doesn&apos;t read, a
              number of two or more digits next to the word SAFE stays out of brand search too, a count or money, such as 14 SAFEs, 14
              outstanding SAFEs, 14 existing SAFEs, fourteen (14) SAFEs, SAFEs: 14, SAFE count: 14, SAFEs (14), SAFEs and 14 in a table
              row, or a $500,000 SAFE. The word SAFE counts in capitals, and in lower case after post-money, pre-money, uncapped, capped,
              MFN or YC or before notes, agreements or instruments, such as 14 post-money safes or 14 safe notes. The word safe on its own in lower case, as in 12 safe houses, never counts, and nor does a year or a batch label
              before SAFE, as in our 2023 SAFE, our W24 YC SAFE or our FY24 post-money SAFE.
            </li>
            <li>
              While your cap table connection can&apos;t be read whole for any reason, such as part of it refused, too many reads, no
              company chosen or members and Vizzy not both ticked, an answer saved with a figure that could be one of its figures, such as
              $2.5M, 950 or 25,000, stays out of brand search too: any number with at least two digits, however it is grouped, in figures
              or words, or one digit with a currency or a scale word, such as $8M, other than a year in a date, such as in 2023, Spring 2026, YC W24 or FY26 (2023 users is a number), a percentage, a multiple or an ordinal. Only a brand with no cap table connected is never held. Every save like that says so beside
              Saved, and Vizzy says so in the chat, so you know to check the figures; a new application whose name has such a number says so
              before it opens. Vizzy says so too when it reads an application it couldn&apos;t check against your cap table, and when a
              member asks it about one while a cap table is connected, since a member&apos;s chat doesn&apos;t check the numbers.
            </li>
            <li>
              A held answer stays held until its words change: saving it again unchanged, even once your cap table can be read whole,
              never lets it back into brand search. When you or Vizzy change its words, it is checked again. A save that reads your cap
              table whole decides by the new words alone, so it lets the answer go when they have none of your cap table&apos;s figures.
              Any other save keeps it held while its new words still have a figure that could be one of your cap table&apos;s, even once
              your cap table is disconnected. The hold goes with the words: a held answer moved to another question stays held the
              same way, and so do its words put in the name, or a held name&apos;s words put in an answer. The application&apos;s name is
              held by the same rule, and brand search then calls it Application. Any save,
              yours or Vizzy&apos;s, that reads one of your cap table&apos;s figures in an answer that wasn&apos;t held holds it too, even
              an answer the save left as it was.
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
          ...(raiseCapTable
            ? ([
                [
                  CAP_TABLE_COPY.saveNotice(""),
                  "Your answers are saved. Check each figure in them before you share them. Saving again changes nothing: change an answer's words while your cap table tool can be read to have it checked again.",
                ],
                [CAP_TABLE_COPY.nameNotice(""), "Open the application from the link. Change its name while your cap table tool can be read to have it checked again."],
                [
                  CAP_TABLE_COPY.saveLastingNotice(""),
                  `Your answers are saved. Read the reason under ${APPLICATION_WORDS.capTable}: it says what to change and who can. Until it changes, your cap table is never read whole, so an answer with a number stays out of brand search. That covers amounts with no currency and a round's cash in more than one entry, changed in your tool, and figures in a form YouGrow can't read or more rows than it reads at once, which whoever runs your copy of YouGrow can look into. Check each figure before you share it.`,
                ],
                [CAP_TABLE_COPY.nameLastingNotice(""), `Open the application from the link and read the reason under ${APPLICATION_WORDS.capTable}. Once that changes, change the name to have it checked again.`],
                [APPLICATION_WORDS.capLost, `The page couldn't reach your cap table just now. Your answers are as they were. Press ${APPLICATION_WORDS.capTryAgain}, and check each figure before you share it.`],
              ] as Array<[string, string]>)
            : []),
        ]}
      />

      <NextPage slug="application-drafts" ideaWords={ideaWords} />
    </article>
  );
}
