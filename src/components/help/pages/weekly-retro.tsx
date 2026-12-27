import { H1, H2, Lead, Note, P, UL } from "@/components/developers/Doc";
import { isVizzyTraceEnabled } from "@/lib/agents/flags";
import { BeforeAndUnlocks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { LOOP_RULES } from "@/lib/loops/registry";
import { RETRO_CARD_COPY, RETRO_COPY, RETRO_PANEL_COPY, RETRO_RUNG_WORDS } from "@/lib/loops/retro/words";
import type { HelpBodyProps } from "@/lib/help/pages";
import { WORK_REVIEW_COPY } from "@/lib/work/reviewCards";
import { DECLINE_WHY_LABEL } from "@/lib/work/screenWords";
import { isWorkShipPathEnabled, isWorkSignalsEnabled } from "@/lib/work/flags";
import { DRAFT_WAIT_DAYS, FIX_AFTER_DAYS } from "@/lib/loops/retro/types";
import { NOT_NOW_DAYS } from "@/lib/work/suggestion";

/**
 * /help/weekly-retro (LOOPS_RETRO_ENABLED, learning loops step 6, plan section 13): the weekly
 * retro for the people who run a copy of YouGrow. What it reads and when; who sees what (only the
 * addresses in the operator setting, so with none set nobody does; added tasks are ordinary tasks;
 * counts across brands stay with the people who run the copy, under 10 organisations only in the
 * Loops section; no coding agent reads it); what it suggests, at most 3 a week, and that it never
 * adds a task; Add to Work, Edit then add and Dismiss with each reason; resting and waking early;
 * how a task it led to is followed up, from when it is on for users; the repo, read through Work's
 * delivery line and never as code; Vizzy, which reads it in the brand it writes into with no count
 * across brands, and "Vizzy across brands: not read yet"; what it keeps; and its messages, which
 * help.test.ts checks are the app's. Made up businesses only: a software team's copy (Acme) and a
 * bakery's own (Hearth Bakery). Served and listed only while the switch is on. The line on Vizzy's
 * own week in your brand shows only while Vizzy's weekly counts are on (VIZZY_TRACE_ENABLED,
 * `vizzyTrace`), since the retro reads that week only then, and the line on fixes and waiting
 * decisions only with Work's signals on (WORK_SIGNALS_ENABLED, `workSignals`). The line on how long
 * the copy's own code takes to reach its users shows only while Work learns it
 * (WORK_SHIP_PATH_ENABLED, `workShipPath`).
 */
export default function WeeklyRetroHelp({ vizzyTrace = isVizzyTraceEnabled(), workSignals = isWorkSignalsEnabled(), workShipPath = isWorkShipPathEnabled() }: HelpBodyProps = {}) {
  const reasons = Object.values(DECLINE_WHY_LABEL);
  const rule = LOOP_RULES;
  return (
    <article>
      <H1>The weekly retro</H1>
      <Lead>
        For the people who run a copy of YouGrow. Once a week the retro reads how the copy did, writes what it found in one
        organisation&apos;s Work › Log, and suggests up to {rule.retroSuggestions} tasks in Review. It never adds a task itself.
      </Lead>
      <Meta items={["About 6 minutes to read", "The people who run this copy", "An owner picks where it writes"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Your copy of YouGrow, with Work on and your address in the operator setting</li>
            <li>An organisation whose Work the retro writes into, which you own</li>
          </>
        }
        unlocks={
          <>
            <li>One entry a week in Work › Log: what was read, what it suggests and what earlier suggestions led to</li>
            <li>Up to {rule.retroSuggestions} tasks a week to add, edit or dismiss in Review</li>
          </>
        }
      />

      <H2 id="what">What it reads, and when</H2>
      <P>
        Every Tuesday from 08:00 in the time zone of the brand it writes into, and never before Tuesday 00:00 UTC, the retro reads
        the week that closed on Sunday:
      </P>
      <UL>
        <li>the counts across brands the Loops section shows, when the learning loops are on;</li>
        <li>your organisation&apos;s Work: reads on checks, decisions, plans, Log entries and Work&apos;s delivery line;</li>
        {workSignals ? (
          <li>
            the tasks whose fix merged within {FIX_AFTER_DAYS} days of the change it fixes, and the decisions coding agents drafted
            that have waited in Review for more than {DRAFT_WAIT_DAYS} days. A fix is a pull request whose title starts &quot;fix:&quot; or
            &quot;fix(&quot;. It lists these, and suggests no task from them;
          </li>
        ) : null}
        {workShipPath ? (
          <li>
            how your copy&apos;s own code ships, as Work learned it (<Open href="/help/work#how-you-ship">How you ship</Open>): the
            middle time from a merge to your users, and how many of the steps people take. It lists this, and suggests no task
            from it;
          </li>
        ) : null}
        <li>the learning registry in the code your copy runs, and its gaps past their date;</li>
        <li>the pull requests merged into your copy&apos;s repo, and the checks that failed on them;</li>
        <li>how your team took the retro&apos;s earlier suggestions.</li>
      </UL>
      <P>
        A source that is off, not set up or slow is left out or read in part, and the entry says which and why. Nothing calls an
        AI model: rules pick the suggestions and templates word them, from numbers YouGrow already keeps.
      </P>
      <P>
        <strong>Set it up.</strong> Open <Open href="/admin/account/loops">Settings › Loops</Open> and press{" "}
        <strong>Write it into Acme&apos;s Work</strong>, which names your organisation. Only an owner of that organisation who runs
        the copy can pick it. To read the week sooner once it is ready, press <strong>{RETRO_PANEL_COPY.runNow}</strong>: it
        runs within about 10 minutes. Before Tuesday the panel says when the week is ready, and once the week is written it says
        so.
      </P>

      <H2 id="who-sees">Who sees what</H2>
      <UL>
        <li>
          Only the people whose addresses are in this copy&apos;s operator setting see the entry, the {WORK_REVIEW_COPY.fromTheWeeklyRetro}{" "}
          section in Review and the evidence on each card. With no address set, nobody does.
        </li>
        <li>
          A task you add from a card is an ordinary task: everyone who sees your organisation&apos;s whole Work sees its title and
          description. The evidence from counts across brands stays with you.
        </li>
        <li>
          Counts of fewer than 10 organisations show only in the Loops section. A card about one names neither the kind nor the plan,
          as in &quot;Check a learning stall in the Loops section&quot;.
        </li>
        <li>No coding agent reads the retro, through a Work key or otherwise, yours included.</li>
      </UL>

      <H2 id="suggestions">What it suggests</H2>
      <P>
        Up to {rule.retroSuggestions} tasks a week, at most one from each of Work, learning and your repo, and none while{" "}
        {rule.openCards} earlier ones still wait. Each card says whether it is a Fix or an Enhance, what the retro saw, and How
        we&apos;ll know it worked. Cards wait {rule.cardDays} days, then expire.
      </P>
      <UL>
        <li>
          <strong>Work:</strong> a check someone read Worse this week, or a task held off: in your copy with its switch off, or merged
          and not yet in your copy, for more than {rule.heldOffDays} days.
        </li>
        <li>
          <strong>Learning:</strong> a plan whose organisations are stuck at a step, learning that keeps failing, saves that lose their
          stamp, or learning runs that fall behind.
        </li>
        <li>
          <strong>Your repo:</strong> one check that failed on the merge commits of {rule.checksFailingMerges} or more merges in{" "}
          {rule.repoWeeks} weeks. The first time it suggests &quot;{RETRO_RUNG_WORDS[1]}&quot; The second time &quot;
          {RETRO_RUNG_WORDS[2]}&quot; After that &quot;{RETRO_RUNG_WORDS[3]}&quot;
        </li>
      </UL>
      <P>
        Everything else it saw is a line in the entry, and so is a Worse read on a task that came from the retro&apos;s own follow up
        of a Worse read.
      </P>
      <Steps>
        <li>
          In <Open href="/admin/approvals">Review</Open>, under <strong>{WORK_REVIEW_COPY.fromTheWeeklyRetro}</strong>, read the card.
        </li>
        <li>
          Press <strong>Add to Work</strong> to add it as the retro wrote it.
        </li>
        <li>
          Or press <strong>Edit then add</strong>: the add page opens filled in, with <strong>{RETRO_CARD_COPY.whySuggests}</strong>.
          What the retro wrote is kept beside what you add.
        </li>
        <li>
          Or press <strong>Dismiss</strong> and pick why: {reasons.join(", ")}, or <strong>No reason</strong>.
        </li>
      </Steps>
      <UL>
        <li>Not now lets the retro suggest it again after {NOT_NOW_DAYS} days if it still holds. Any other reason keeps it away while it holds, and the entry still lists it.</li>
        <li>
          A kind your team dismissed or let expire more than half the time over {rule.noticeOnly.weeks} weeks rests for{" "}
          {rule.noticeOnly.weeks} weeks and is only listed. It wakes sooner if its number doubles.
        </li>
      </UL>

      <H2 id="follow-up">How a task it led to is followed up</H2>
      <P>
        Each week the entry&apos;s Did it work reads every task the retro led to, for {rule.followWeeks} weeks. It counts from when the
        task went on for users, as Work&apos;s own check does: until then it says the task isn&apos;t on for users yet. A task about a
        failing check counts merges from when its own pull request merged.
      </P>
      <P>
        On the task&apos;s page, the people who run the copy see the retro&apos;s reading beside Work&apos;s check. Anyone else reads
        &quot;{RETRO_COPY.checkLineOthers}&quot; A task that follows up a Worse read, or a task held off, has Work&apos;s own check
        alone, for everyone: the retro keeps no count of its own for it.
      </P>

      <H2 id="repo">Your repo</H2>
      <P>
        The retro reads the pull requests merged into one branch of your copy&apos;s repo through Work&apos;s delivery line, never your
        code. It counts fix merges (a <strong>fix/</strong> or <strong>hotfix/</strong> branch, or a title starting &quot;fix:&quot;
        or &quot;fix(&quot;), reverts (a title starting &quot;Revert&quot; or a <strong>revert-</strong> branch), promotions and pull
        requests from forks, and the checks that failed on each merge commit, by name. Commits pushed straight to the branch, without a
        pull request, aren&apos;t read.
      </P>
      <UL>
        <li>It needs Work&apos;s delivery line on, and your GitHub App&apos;s pull request, checks and commit status reads.</li>
        <li>The repo has to be on a GitHub connection of one of your organisation&apos;s brands, in Settings › Connections.</li>
        <li>
          It reads the branch most pull requests merge into. To read another, press <strong>{RETRO_PANEL_COPY.changeBranch}</strong> in
          Settings › Loops.
        </li>
      </UL>

      <H2 id="examples">Two examples</H2>
      <P>
        Acme runs a copy for 48 organisations. One Tuesday the retro suggests following up a task read Worse, a learning stall on one
        plan with fewer than 10 organisations, and a unit tests check that failed on 3 merges into main. Nina, who runs the copy, adds
        the first, edits the second&apos;s title before adding it, and dismisses the third with Already on it.
      </P>
      <P>
        Hearth Bakery runs its own copy, for itself. With one organisation, every count across brands reads &quot;fewer than 10&quot;,
        so its retro is mostly its own Work: a check read Worse, a task done but never turned on, and what the team did with last
        week&apos;s suggestions.
      </P>

      <H2 id="vizzy">Ask Vizzy</H2>
      <P>
        In the brand the retro writes into, as someone who sees your organisation&apos;s whole Work, ask &quot;What did this
        week&apos;s retro find?&quot; Vizzy reads the newest entry and the
        one before it, with your own Work, delivery, repo and Vizzy numbers, and says where a count across brands is without giving
        it: those counts stay in the Loops section. Vizzy only reads: you add, edit or dismiss each suggestion in Review.
      </P>
      <UL>
        {vizzyTrace ? <li>In your own brand the retro reads how Vizzy did that week: its chat turns, its versions and the tools that replied with an error.</li> : null}
        <li>{RETRO_COPY.vizzyFleet}</li>
      </UL>

      <H2 id="kept">What it keeps</H2>
      <UL>
        <li>One entry a week in your organisation&apos;s Work › Log, in the region of the brand it writes into, kept like every Log row.</li>
        <li>Counts of 10 or more organisations in words, and &quot;fewer than 10&quot; for the rest.</li>
        <li>
          From your repo: pull request numbers, the branch, merge times and the names of checks that failed. Never titles, descriptions,
          authors, file paths, commit ids or code.
        </li>
        <li>People by their ids, named when read, so someone who leaves shows as Former team member.</li>
      </UL>
      <Note>Turning the retro off hides every entry and card, from the people who run the copy too. Nothing is deleted.</Note>

      <H2 id="messages">Messages</H2>
      <Messages
        rows={[
          [RETRO_COPY.operatorsOnlyRead, "Vizzy says this to anyone whose address isn't in this copy's operator setting. Whoever runs the copy adds it."],
          [RETRO_COPY.nothingToSuggest, "Nothing. The entry still lists what it read and saw."],
          [RETRO_COPY.fleetOff, "The learning loops are off on this copy, so the retro reads your Work and your repo only."],
          [RETRO_COPY.workOff, "The retro writes into Work. Turn Work on in your settings file."],
          [RETRO_COPY.pickHomeAgain, "The person who picked it is no longer an owner or no longer runs the copy, or the brand moved. Pick again in Settings › Loops."],
          [RETRO_COPY.deliveryOff, "Turn on Work's delivery line to read your repo's pull requests."],
          [RETRO_COPY.vizzyFleet, "Nothing. A later version reads it."],
        ]}
      />

      <NextPage slug="weekly-retro" />
    </article>
  );
}
