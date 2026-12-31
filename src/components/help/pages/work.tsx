import type { ReactNode } from "react";
import { H1, H2, H3, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { isAgentRecordEnabled } from "@/lib/agentRecord/flags";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { isLoopsEnabled, isLoopsRetroOn } from "@/lib/loops/flags";
import { ideaWord } from "@/lib/nav/terms";
import { isWorkDecisionLearningOn, isWorkDeliveryEnabled, isWorkDraftLearningOn, isWorkKeysEnabled, isWorkKindLearningOn, isWorkQuickEditEnabled, isWorkRulesEnabled, isWorkSessionLearningEnabled, isWorkShipPathEnabled, isWorkSignalsEnabled, isWorkVizzyEnabled } from "@/lib/work/flags";
import { teamsKindReason } from "@/lib/work/measureKind";
import { LOOP_RULES } from "@/lib/loops/registry";
import { WORK_DECISION_CARD_TITLE, WORK_DECISION_KEEP } from "@/lib/loops/editLoops/workDecisionWords";
import { WORK_CARD_TITLE, WORK_KEEP } from "@/lib/loops/editLoops/workWords";
import { planLinkStates } from "@/lib/work/buildGate";
import { SESSION_COPY } from "@/lib/work/sessions/view";
import { copyForAgentLine, planRowWords } from "@/lib/work/taskAgents";
import { CHAT_CHOICE_COPY, DRAFT_COPY } from "@/lib/work/draft";
import { carriedLine, carryOverLabel, changeWords, DRAFT_KEPT_WORD, DRAFT_OUTCOME_WORD, entryShipWords, IMPORT_COLUMNS, lookWords, MEASURE_KIND_HINT, WORK_COPY } from "@/lib/work/screenWords";
import { COMPANY_STAGES } from "@/lib/work/stages";
import { alreadyAddedLine, DECLINE_WHY_CHOICES } from "@/lib/work/suggestion";
import { WORK_REVIEW_COPY } from "@/lib/work/reviewCards";
import { APPROVE_REASON_LABEL, CARRIED_NOTE, countedLine, dayOf, IMAGES_OFF_LINE, LOOPS_COUNT_NOTE, OPERATOR_COUNT_LINE, SIGNAL_COPY, WORK_MESSAGES } from "@/lib/work/words";
import { checksWords, DELIVERY_RUNG_WORDS } from "@/lib/work/delivery/view";
import { copyLine, DELIVERY_WORDS, permissionLine, slowDownLine, stampLine } from "@/lib/work/delivery/words";
import { RULE_LIMITS } from "@/lib/work/rules/types";
import { againWords, confirmLine, foldedWords, readWords, RULE_NOTE, RULES_COPY, RULES_UNREAD_AGENT, seenWords } from "@/lib/work/rules/words";
import { SHIP_LIMITS, type ShipGithubWhy, type ShipPathStep } from "@/lib/work/shipPath/types";
import { nextShipWords, SHIP_COPY, shipEndWords, shipSeenWords, shipSourceLine, shipStepWords, shipWhoWords } from "@/lib/work/shipPath/words";
import type { HelpBodyProps } from "@/lib/help/pages";

/**
 * /help/work (WORK_ENABLED, ADR-0020): Work's Tasks and Log, a task's links, decisions and How we'll
 * know it worked, checks, import, and Work in Review. The lines about Vizzy suggesting tasks and
 * drafting Log notes and decisions show while Vizzy's Work tools are on (WORK_VIZZY_ENABLED, a server
 * switch: the How to drawer passes the shell's answer). "Make it an idea" is in the words people
 * read (ideaWords). While the learning loops are on (LOOPS_ENABLED, a server switch the drawer gets
 * as `loops`), it says an operator's counts come from the loops' weekly counts across brands. Every
 * business named is made up, and the words it quotes are the app's own.
 * With Work draft learning (WORK_DRAFT_LEARNING_ENABLED, Work task 55, `workLearning`) it says what
 * Vizzy learns from the tasks and Log notes a team changes, what is taken out first, and where the card is.
 * With decision learning (WORK_DECISION_LEARNING_ENABLED, Work task 54, `decisionLearning`) it says the
 * same of the decisions Vizzy drafted where the team chose another option than its pick.
 * With kind of win learning (WORK_KIND_LEARNING_ENABLED, Work task 54, `kindLearning`) Suggested says
 * when Work suggests the kind a team keeps setting in place of its own rule's.
 * With quick edit on (WORK_QUICK_EDIT_ENABLED, a server switch passed the same way), Your tasks
 * says how a task opens in place on the list and how each field saves there. While the agent record
 * is on (AGENT_RECORD_ENABLED, passed as `agentRecord`), The Log says what Drafts from Vizzy lists
 * (ADR-0031), in the Log's own words. With Work keys on
 * (WORK_KEYS_ENABLED, passed the same way as `workKeys`), #agents says what Work shows a team whose
 * coding agents work its tasks, the Log says sessions in flight show by themselves, and the
 * messages add the ones a coding agent's plans and the tick can bring. With Work's delivery line on
 * (WORK_DELIVERY_ENABLED, passed as `workDelivery`, ADR-0038), #delivery says where a task's pull
 * requests are and what each step reads, the links and the measure point there, and the messages add
 * every line Delivery, the list and Check now can show, quoted from src/lib/work/delivery/words.ts.
 * With Work's signals on (WORK_SIGNALS_ENABLED, passed as `workSignals`, Work task 63), Approve the
 * plan names the optional reasons, and #agents says a choice made in chat can be recorded in one tap
 * and a session lists what it found and didn't do. Each says it can be skipped, and what is lost.
 * While Work learns how each repo ships (WORK_SHIP_PATH_ENABLED, passed as `workShipPath`, Work task
 * 63), #how-you-ship says what the card on the Log shows, where each step comes from, that it informs
 * and never acts, and what Work keeps of it, and the messages add the lines under a path.
 * While a brand keeps rules for its coding agents (WORK_RULES_ENABLED, passed as `workRules`, Work
 * task 68), #rules says what the card on the Log shows, who keeps, edits and drops one, what a rule
 * never lifts and what agents read, and the messages add what the card can answer. While rules are
 * learned from recorded chats too (WORK_SESSION_LEARNING_ENABLED, passed as `workSessionLearning`),
 * it adds what Work reads of them, what it leaves out, Said again, In the repo and Pause.
 * With the weekly retro on (LOOPS_RETRO_ENABLED, passed as `loopsRetro`, ADR-0042), Work in Review
 * says a copy's own weekly retro can suggest tasks there, and links /help/weekly-retro.
 */

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** What became of a draft, in the chips' own words: "Waiting, Published, Dismissed, ... or Nobody decided". */
const DRAFT_WORDS = (() => {
  const all = [DRAFT_OUTCOME_WORD.waiting, DRAFT_KEPT_WORD.published, DRAFT_OUTCOME_WORD.dismissed, DRAFT_OUTCOME_WORD.superseded, DRAFT_OUTCOME_WORD.stale, DRAFT_OUTCOME_WORD.expired];
  return `${all.slice(0, -1).join(", ")} or ${all[all.length - 1]}`;
})();

/** The line a suggestion someone already added shows, on its Review row and its add page, for a made-up task. */
const ALREADY_ADDED = alreadyAddedLine(12, "Check the test accounts");

/** The ten stages, as the list and the add page name them: "1 Idea, 2 Test, ... and 10 Improve". */
const STAGES = (() => {
  const all = COMPANY_STAGES.map((s) => `${s.n} ${s.label}`);
  return `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
})();

/** What a measure's check says Work counted, in the check's own words, for a made-up note app. */
const COUNTED = countedLine({
  part: { kind: "used", counts: { productEvent: { connectionId: "pc_example", event: "note_from_template" } }, look: { days: 14 } },
  counted: { n: 212, from: "2026-11-11T08:00:00.000Z", to: "2026-11-25T08:00:00.000Z", at: "2026-11-25T08:00:00.000Z" },
  brandName: "Lumen Notes",
  timeZone: "Europe/London",
  eventLabel: "Notes made from a template",
});

/** A plan row as the task page draws it, for Lumen's made-up plan that Claude Code kept in Work on Nina's key. */
const KEY = "wk_ninalaptopaaaaaaaaaa";
const PLAN_ROW = planRowWords(
  planLinkStates([{ kind: "plan", planId: `wp_${"d".repeat(20)}`, title: "Export notes plan", version: "1", step: "plan", by: { kind: "coding_agent", id: KEY }, at: "2026-11-26T09:58:00.000Z" }], [])[0]!,
  { me: "uid_nina", names: {}, keys: { [KEY]: { app: "claude_code", userId: "uid_nina" } }, timeZone: "Europe/London", kept: { lines: 38, prior: null, title: null, href: null }, buildsSoftware: true },
).line;

/**
 * The delivery line's words for made-up examples (ADR-0038): Lumen's pull request 118 in its copy's
 * own repo, acme/yougrow, and task 76. Each is built as the screens build it.
 */
const R = DELIVERY_RUNG_WORDS;
const DELIVERY_CHIP = `PR 118 · ${R.in_review}`;
const DELIVERY_CHECKS = checksWords({ state: "running", passed: 3, failed: 0, running: 2, total: 5 });
const DELIVERY_COPY_LINE = copyLine({ repo: "acme/yougrow", commit: "1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d", branch: "main", from: "git" });
const LOOK_FROM_USERS = lookWords({ days: 14 }, "on_for_users");
const LOOK_FROM_HERE = lookWords({ days: 14 }, "on_here");
const MOVED_CHECK = changeWords("check", null, { at: "2026-12-09T08:00:00.000Z" }, { tool: "delivery_lane", timeZone: "Europe/London" });
const PERMISSION_LINE = permissionLine("acme");
const STAMP_LINE = stampLine(76);
const SLOW_DOWN_LINE = slowDownLine("14:20");

/** How you ship's words for a made-up team that carries dev on to main (Work task 63), each built as the card builds it. */
const SHIP_STEP: ShipPathStep = { kind: "promoted", where: "main", heads: ["dev"], here: false, seen: 9, of: 11, who: "person", waitHours: 5, checks: [] };
const SHIP_STEP_NAME = `${shipStepWords(SHIP_STEP).charAt(0).toUpperCase()}${shipStepWords(SHIP_STEP).slice(1)}`;
const SHIP_END = shipEndWords({ toEnd: { hours: 26, tasks: 9, branch: null } });
const SHIP_NEXT = nextShipWords(SHIP_STEP, "25 Nov");
const SHIP_LOGGED = entryShipWords({ step: "deployed", where: "production", by: "agent" });
const shipLine = (why: ShipGithubWhy, readAt: string | null) =>
  shipSourceLine({ at: "2026-11-23T12:10:00.000Z", followed: true, github: { readAt, why, triedAt: "2026-11-25T12:10:00.000Z" } }, (iso) => dayOf(iso, "Europe/London"));
const SHIP_LATE = shipLine("slow_down", "2026-11-23T12:10:00.000Z");
const SHIP_MISSING = shipLine("slow_down", null);
const SHIP_UNREAD = shipLine("not_found", null);

/** What it says when Work can't count the number, for a made-up plant shop. */
const CANT_COUNT = countedLine({
  part: { kind: "moves", meaning: "conversions", direction: "up", word: "Orders", look: { days: 30 } },
  counted: null,
  brandName: "Fernhill Plants",
  timeZone: "Europe/London",
});

export default function WorkHelp({
  workVizzy = isWorkVizzyEnabled(),
  ideaWords = isIdeaWordsEnabled(),
  loops = isLoopsEnabled(),
  workQuickEdit = isWorkQuickEditEnabled(),
  workKeys = isWorkKeysEnabled(),
  agentRecord = isAgentRecordEnabled(),
  workDelivery = isWorkDeliveryEnabled(),
  workSignals = isWorkSignalsEnabled(),
  workShipPath = isWorkShipPathEnabled(),
  workRules = isWorkRulesEnabled(),
  workSessionLearning = isWorkSessionLearningEnabled(),
  loopsRetro = isLoopsRetroOn(),
  workLearning = isWorkDraftLearningOn(),
  decisionLearning = isWorkDecisionLearningOn(),
  kindLearning = isWorkKindLearningOn(),
}: HelpBodyProps = {}) {
  const word = ideaWord(ideaWords);
  const reasons = DECLINE_WHY_CHOICES.map((r) => r.label);
  // The rules are for the agents on Work keys, so there are none without keys.
  const rules = workKeys && workRules;
  const learnsRules = rules && workSessionLearning;
  return (
    <article>
      <H1>Work</H1>
      <Lead>
        One list of everything your business has to do, at every stage and across your brands, and a log of what got done each
        day. Each task keeps who added it, every change, the decisions made on it and how you&apos;ll know it worked.
      </Lead>
      <Meta items={["About 5 minutes", "Everyone on the team", "Every day"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Work turned on in your copy of YouGrow</li>
            <li>
              For pull request and switch links: a repo connected in <Open href="/help/connected-accounts#github">Connected accounts</Open>
            </li>
            <li>
              For a count of how much something is used: your product connected, sending its events (
              <Open href="/help/connect-your-product">Connect your product</Open>)
            </li>
            {workDelivery ? (
              <li>
                To see where a pull request is: GitHub connected with the read only GitHub App, which reads pull requests, checks
                and commit statuses
              </li>
            ) : null}
          </>
        }
        unlocks={
          <>
            <li>One list for the whole business, from registering it to whatever comes next</li>
            <li>A log of each day that carries your workstreams over until they&apos;re done</li>
            <li>Checks in Review on the day they fall due, asking if a task worked</li>
            {workVizzy ? <li>Tasks Vizzy suggests from your log, your numbers and your stage, waiting in Review</li> : null}
            {workDelivery ? <li>Where each pull request is, from review to your users, and measures that count from then</li> : null}
          </>
        }
      />

      <H2 id="tasks">Your tasks</H2>
      <P>
        Open <Open href="/admin/work">Work</Open> in the sidebar, under Ask Vizzy. The <strong>Tasks</strong> tab is one list of
        every task you can see, across your organisation&apos;s brands and the regions they keep their data in. A plant shop
        such as Fernhill Plants might list Register the business, Buy the domain and Van insurance; a note app such as Lumen
        Notes, SOC 2 and a new pricing page.
      </P>
      <Steps>
        <li>
          Press <strong>Add task</strong>, type what needs doing, pick a stage if you like, and press <strong>Add</strong>. It
          takes the next number for your organisation, such as #81.
        </li>
        <li>
          For everything else, press <strong>Open the full form</strong> (or go to <Open href="/admin/work/new">New task</Open>):
          a description and notes, the stage, the brand, <strong>Must have</strong>, Connected to and Other links, what it waits
          for, a check and How we&apos;ll know it worked. Press <strong>Add task</strong>.
        </li>
        {workQuickEdit ? (
          <li>
            Click any part of a task&apos;s row to open it right there, under the row, with everything its page has. See{" "}
            <strong>Change a task in the list</strong>, below.
          </li>
        ) : (
          <li>Open a task from the list to see its own page. All tasks takes you back.</li>
        )}
      </Steps>
      <UL>
        <li>
          <strong>Status</strong>: To do, In progress, Waiting, Done or Dropped. &quot;Waiting on #75&quot; and &quot;Now{" "}
          {word.a}&quot; are chips Work works out from what the task waits for and its {word.one}, not statuses.
        </li>
        <li>
          <strong>Must have</strong>: it has to happen before you launch or open. Must haves sit near the top of the list, and
          have a filter of their own.
        </li>
        <li>
          <strong>Stage</strong>, optional: {STAGES}, the stages of the Path.
        </li>
        <li>
          <strong>Blocked by</strong>: up to 5 tasks it waits for. While one is open, the task shows Waiting on it. Once they are
          all done, a To do task shows in Review under Ready to start.
        </li>
        <li>
          On a task&apos;s {workQuickEdit ? "full page" : "page"}, press <strong>Edit</strong> beside Description to change the
          title, description and notes{workQuickEdit ? "; in the list, click them instead" : ""}. A command in the description
          written between backticks gets a <strong>Copy</strong> button.
        </li>
        <li>
          The line under the title says where the task came from, such as &quot;Added by you on 18 Nov.&quot; or &quot;Imported
          from Backlog.csv by you on 2 Nov, row 4.&quot; <strong>History</strong> shows the last 20 changes, newest first, with
          who made each. The Log keeps every change, day by day.
        </li>
        <li>
          <strong>Make it {word.a}</strong>, in the side panel under {word.One}, opens New {word.one} with the task&apos;s title
          filled in, and links the task to it once it is made. It is there on tasks for the brand you are in, and on whole
          business tasks.
        </li>
        <li>
          Admins and owners can press <strong>Delete task</strong>. Its history stays in the Log.
        </li>
      </UL>
      {workQuickEdit ? (
        <>
          <H3>Change a task in the list</H3>
          <UL>
            <li>
              Click a task&apos;s row and it opens under the row. One row is open at a time. Click the cell you want to change,
              such as Status, Stage, Brand, Blocked by or Check, and that field is ready to use. The task&apos;s number, or the
              title, opens it at its heading. Cmd or Ctrl click on the title opens its full page in a new tab, and{" "}
              <strong>{WORK_COPY.openFull}</strong> goes there too.
            </li>
            <li>
              Click the title to rename it: Enter saves, Esc puts the old title back, and an empty title isn&apos;t saved.
              Click the description or the notes, or <strong>Edit</strong>, to change them: Enter is a new line, and clicking
              elsewhere or Cmd+Enter (Ctrl+Enter on Windows) saves. Esc puts back what was there, with{" "}
              <strong>{WORK_COPY.undo}</strong>.
            </li>
            <li>
              Status and Must have save the moment you pick. Stage and Brand save half a second after your last pick, and a
              link as you add or remove it. The check, Blocked by, How we&apos;ll know it worked and a decision save with{" "}
              <strong>Save</strong>.
            </li>
            <li>
              Make several changes in a row, as fast as you like: they save one after another. The line under the heading says
              Saving…, then Saved, or what Work did besides, such as the check Done set.
            </li>
            <li>
              <strong>{WORK_COPY.closeRow}</strong>, the task&apos;s number or Esc closes the row. Esc closes the innermost thing
              first: a list of choices, then an editor, then the row. Closing, opening another row or changing a filter waits
              for saves to finish, and an editor with changes asks first: &quot;Check has changes that aren&apos;t saved.&quot;
              Press <strong>{WORK_COPY.keepEditing}</strong> or <strong>{WORK_COPY.discard}</strong>.
            </li>
            <li>
              The list holds still while you work down it: changed rows stay where they are, new tasks appear on top, and{" "}
              <strong>{WORK_COPY.sortAgain}</strong> shows beside the order line once anything would move. Changing a filter or
              reloading the page sorts afresh.
            </li>
            <li>
              A task that no longer matches your filters, such as one set Done under Status Open, stays where it is until you
              close it, saying &quot;{WORK_COPY.keptNote}&quot;
            </li>
          </UL>
        </>
      ) : null}
      <H3>Who sees which tasks</H3>
      <UL>
        <li>In an organisation with one brand, everyone on the team sees every task.</li>
        <li>
          With more than one brand, owners see every task in one list and filter it by brand. Everyone else sees the tasks tagged
          with their own brand. Tasks for the whole business are for owners, unless an owner tags a brand.
        </li>
        <li>
          Anyone on the team adds and edits tasks, writes in the Log, records decisions and answers checks. Admins and owners also
          import and delete.
        </li>
        <li>
          A task tagged with a brand is kept in the region that brand keeps its data in, and a whole business task in the region
          of the brand it was added from. Once it is added, its brand can change only to another brand in the same region.
        </li>
      </UL>

      <H2 id="filters">Filter the list</H2>
      <P>
        The filters sit above the list, and the page&apos;s address keeps them, so a link to the list opens it filtered the same
        way. {WORK_COPY.listOrder}
      </P>
      <UL>
        <li>
          <strong>Brand</strong>, with more than one brand: every brand, one of them, or Whole business.
        </li>
        <li>
          <strong>Stage</strong>: any stage, one of the ten, or No stage for the tasks that have none yet, such as rows an
          import brought in with no Stage column.
        </li>
        <li>
          <strong>Status</strong>: Open, which is where the list starts, one status, Done or dropped, or Any status. Open is
          every task that isn&apos;t Done or Dropped.
        </li>
        <li>
          <strong>Kind of win</strong>: Used, Moves a number, Runs better, Done is the win, or No measure yet.
        </li>
        <li>
          <strong>Must have</strong> and <strong>Checks due</strong>, each with how many there are. Checks due shows done tasks
          too, when they ask if they worked. <strong>Clear filters</strong> takes them all off.
        </li>
      </UL>
      <P>
        If a region your tasks are kept in doesn&apos;t answer, the list says which one, and shows the rest. Try again in a
        minute. Work reads up to 5,000 tasks in each region. A brand that joins with many tasks can take your organisation
        past that: the list says which region holds more, and deleting done or dropped tasks brings them all back.
      </P>

      <H2 id="links">Connected to and other links</H2>
      <P>
        <strong>Connected to</strong> holds exact links that agents can follow, the join keys from a task to the work around it.
        Up to 10 on a task:
      </P>
      <UL>
        <li>
          <strong>Plan</strong>: a plan page for the task, with its title, an https link with no user name or password in it,
          and a version if it has one. Any business can add one, and approve it on the task (
          <Open href="/help/work#decisions">Approve the plan</Open>).
        </li>
        <li>
          <strong>{word.One}</strong>: another {word.one} this task touches, besides the one it was made into.
        </li>
        <li>
          <strong>Pull request</strong>: a repo your brand selected, or one its GitHub App install covered when an admin
          linked it, and the pull request&apos;s number. On a whole business task, a repo any of your brands has.
          {workDelivery ? (
            <>
              {" "}
              The task then shows where its code is, from review to your users (<Open href="/help/work#delivery">Delivery</Open>).
            </>
          ) : null}
        </li>
        <li>
          <strong>Switch</strong>: the switch&apos;s name as the code reads it, in capitals, digits and underscores. Or{" "}
          <strong>No switch</strong>, and why.
        </li>
      </UL>
      <P>
        Pull request and switch show only once a repo is connected, so a plant shop with no repo sees {word.One} and Plan. A fifth
        kind, <strong>Loop line</strong>, shows only to the people your copy of YouGrow names as running its own learning loop,
        on a task with a pull request from its own repo. Most teams never see it.
      </P>
      <P>
        <strong>Other links</strong> holds up to 20 more: an AI chat, a page or a doc, each with what it is if you like.
      </P>

      <H2 id="measure">How we&apos;ll know it worked</H2>
      <P>
        Optional on any task, on the add page or in the task&apos;s side panel. Pick one of four kinds of win:
      </P>
      <UL>
        <li>
          <strong>Used</strong>: {lowerFirst(MEASURE_KIND_HINT.used)} Work counts an event from the brand&apos;s connected product, such as
          Notes made from a template, looking within 90 days because events are kept 90 days. Or pick nothing to count, and your read is
          the record. A whole business task counts no event, unless your organisation has one brand.
        </li>
        <li>
          <strong>Moves a number</strong>: {lowerFirst(MEASURE_KIND_HINT.moves)} Pick one of YouGrow&apos;s numbers, such as open rate,
          click rate or search clicks, or conversions in your own word: sign ups, orders or bookings. It starts on up, or down for
          a number where lower is better, and you can change it. Never one provider&apos;s own number, and never a date.
        </li>
        <li>
          <strong>Runs better</strong>: {lowerFirst(MEASURE_KIND_HINT.runs_better)} Crashes and memory are offered once the brand has
          a connected repo or product. Your read is the record.
        </li>
        <li>
          <strong>Done is the win</strong>: {lowerFirst(MEASURE_KIND_HINT.done)} For example registering the business, van insurance or
          SOC 2.
        </li>
      </UL>
      <UL>
        <li>
          <strong>When to look</strong>, for every kind but Done is the win: a number of days after it&apos;s done, from 1 to 365.
          On that day Work sets a check for 08:00 that asks: did it work? Or after 10, 20 or 40 outputs, the things it makes:
          Work can&apos;t count those yet, so that sets no check until it can.
        </li>
        <li>
          <strong>Add a then (optional)</strong> adds a second measure, because use comes first and the result follows: Used 14
          days after it&apos;s done, then Moves a number after 60. A then is never Done is the win, and looks later than the
          first.
        </li>
        <li>
          <strong>Suggested</strong> marks the kind Work suggests, with its reason, and you keep it or pick another. Set up,
          Billing and tax or legal work suggests Done is the win; a bug, crash, error, memory, security, cost or speed task, Runs
          better; a switch, Used; and a task for a brand or {word.a} (the one it became, or one under Connected to), Moves a number. On a task from Vizzy it says <strong>Vizzy suggests</strong>.
          The suggested kind is kept beside the one you pick.
        </li>
        {kindLearning ? (
          <li>
            When your team sets the same other kind for {LOOP_RULES.picksFloor.same} of the last {LOOP_RULES.picksFloor.picks} tasks
            like it, and on at least {LOOP_RULES.picksFloor.days} different days, Work suggests that kind instead and says how often,
            such as &quot;{teamsKindReason({ times: LOOP_RULES.picksFloor.same, of: LOOP_RULES.picksFloor.picks })}&quot; It counts the kinds
            people set, for each brand, with no AI, and suggests its own again when your team goes back to it.
          </li>
        ) : null}
      </UL>
      <H3>Did it work?</H3>
      <P>
        When a task with a measure moves to Done, Work sets its check that many days on, at 08:00 in the brand&apos;s time
        zone, in place of any check it had. On that day the task&apos;s page says <strong>{WORK_COPY.measureDueTitle}</strong>,
        and Today and Review ask <strong>Did it work?</strong>, each with what Work counted, or what it can&apos;t count:
      </P>
      <UL>
        <li>{COUNTED}</li>
        <li>
          Work counts every event with that name in that time, however many the product sent. Only while the Firestore
          index that count needs isn&apos;t ready yet, as just after an update, does Work count in the newest 2,000 events
          of any kind instead and say &quot;at least&quot;, with the day they reach back to.
        </li>
        <li>
          Work counts when the check first shows, and each event is kept 90 days after it arrives. Open a check long after its
          day and Work counts only the events still kept, with the day they reach back to, or says they are gone.
        </li>
        <li>{CANT_COUNT}</li>
        <li>
          A measure that counts one of your copy&apos;s own AI purposes, types or loop kinds is counted only for the people who
          run its learning loop. Everyone else, Vizzy too, reads &quot;{OPERATOR_COUNT_LINE}&quot;
        </li>
        {loops ? (
          <li>
            For them, Work counts those from the learning loops&apos; weekly counts across brands, never brand by brand. It
            reads whole weeks, Monday to Sunday, up to the newest 13, so a week that isn&apos;t over yet isn&apos;t counted. A
            week shows a number only with counts from 10 organisations or more, brands that opted out are left out, and things
            made count up to 20 for each organisation a week. Each of these counts ends &quot;{LOOPS_COUNT_NOTE}&quot; Images
            are counted only while image learning is on for your copy; until then a count of an image kind reads &quot;
            {IMAGES_OFF_LINE}&quot;
          </li>
        ) : null}
        <li>
          Set a measure on a task that is done already, and its check is set as Done would have set it, or for today if that
          day has passed. Change the days on a check still to come, and the check moves with them.
        </li>
        {workDelivery ? (
          <li>
            On a task whose pull request is in this copy&apos;s own repo, the days count from the later of Done and On for users,
            the day people could use the change, so the task&apos;s page says &quot;{LOOK_FROM_USERS}&quot; (
            <Open href="/help/work#delivery">Delivery</Open>).
          </li>
        ) : null}
      </UL>
      <Steps>
        <li>
          Press <strong>Better</strong>, <strong>Same</strong>, <strong>Worse</strong> or <strong>Too soon to tell</strong>.
        </li>
        <li>
          Better, Same or Worse is kept as your read. With a then, its check is set, at the then&apos;s days after Done, or today
          if that day has passed.
        </li>
        <li>Too soon to tell asks again 7 days on, at 08:00. Change the date on the task if another day suits better.</li>
      </Steps>
      <P>
        Only a measure&apos;s check takes a read. A check on a date or on another task has Mark checked and Look again tomorrow.
      </P>

      <H2 id="checks">Checks</H2>
      <P>
        A check says when to look at a task again. Set it on the add page, or with <strong>Add a check</strong> in the
        task&apos;s side panel:
      </P>
      <UL>
        <li>
          <strong>On a date</strong>: Tomorrow morning, Next week, In 2 weeks, or Pick a date. It is at 08:00 in the brand&apos;s
          time zone unless you change the time. Set the zone in <Open href="/admin/account/settings">Settings › General</Open>;
          until you do, it is UTC.
        </li>
        <li>
          <strong>When another task is done</strong>: the check falls due the day that task moves to Done.
        </li>
        <li>
          <strong>What to look at</strong>, if you like: a note the check shows when it falls due.
        </li>
        <li>
          A measure sets its own check when the task is done (<Open href="/help/work#measure">Did it work?</Open>).
        </li>
      </UL>
      <P>
        A check that is due shows amber on the list, under Checks due on Today, and in Review under Checks due today. The
        task&apos;s page shows a <strong>Check due</strong> banner with its note. A done task isn&apos;t on the Open list or in
        its count: when its check is due, press <strong>Checks due</strong> above the list to see it, where its row asks{" "}
        <strong>{WORK_REVIEW_COPY.didItWork}</strong>
      </P>
      <Steps>
        <li>
          On the task or on Today, press <strong>Mark checked</strong>, or <strong>Look again tomorrow</strong> to see it again
          at 08:00.
        </li>
        <li>
          In Review, press <strong>Done</strong>, <strong>Tomorrow</strong>, or <strong>Open</strong> to open the task.
        </li>
      </Steps>

      <H2 id="decisions">Decisions</H2>
      <P>When a task has a choice to make, record it under Decisions on the task&apos;s page.</P>
      <Steps>
        <li>
          Press <strong>Record a decision</strong>.
        </li>
        <li>Type the question, such as Which supplier first?, give 2 to 4 options, and pick the one you chose.</li>
        <li>
          Add why if you like, then press <strong>Save the decision</strong>.
        </li>
      </Steps>
      <UL>
        <li>
          Decisions are kept newest first, with who chose and when. <strong>Change the pick</strong> adds a new decision, and the
          first one stays, marked Changed later. The new one keeps the question, its options and any pick Vizzy recommended,
          so it still says whether you agreed with Vizzy or overruled it.
        </li>
        <li>A decision someone recommended shows the pick and why, and says whether you agreed or overruled it.</li>
        {workVizzy && decisionLearning ? (
          <li>
            Vizzy learns from the decisions it drafted where you overruled it.{" "}
            <Open href="/help/work#learned-decisions">{WORK_DECISION_CARD_TITLE}</Open> says how.
          </li>
        ) : null}
        <li>A task keeps up to 50 decisions. Today lists the ones made that day, with the plan and version each approval is for.</li>
      </UL>
      <H3>Approve the plan</H3>
      <Steps>
        <li>
          Under Connected to, find the plan and press <strong>Approve the plan</strong>.
        </li>
        <li>
          Pick <strong>Approve</strong>, <strong>Change it</strong> or <strong>Not now</strong>, with why if you like.
        </li>
      </Steps>
      <UL>
        <li>{WORK_COPY.planNoRecommendation} Vizzy never drafts an approval.</li>
        <li>
          An approval covers that link and version only. Change the link or its version, and the plan shows Not approved yet until
          someone answers again.
        </li>
        <li>Each answer is a decision on the task, so Change it and then Approve keeps both.</li>
        {workSignals ? (
          <li>
            When you approve, you can say why: <strong>{APPROVE_REASON_LABEL.as_written}</strong>,{" "}
            <strong>{APPROVE_REASON_LABEL.after_chat}</strong> or <strong>{APPROVE_REASON_LABEL.good_enough}</strong>, or a note
            of your own. &quot;{SIGNAL_COPY.approveSkip}&quot; The approval counts the same either way.
          </li>
        ) : null}
      </UL>

      <H2 id="log">The Log</H2>
      <P>
        Open the <Open href="/admin/work/log">Log</Open> tab. It opens on Today: what the team is on, what&apos;s due, what moved
        and what was decided.
      </P>
      <Steps>
        <li>In the box, type what you&apos;re on, such as Pricing page: copy done, check on mobile. One line per workstream.</li>
        <li>Pick its state, In progress, Done, Blocked or Waiting, and the task it is about, if there is one.</li>
        <li>
          Press <strong>Log it</strong>.
        </li>
      </Steps>
      <UL>
        <li>
          <strong>In flight</strong> lists each workstream still going, with its state and Day N. It carries over each day until
          you log it as done, so nobody types it again, even one left Waiting for weeks. One nobody has logged for a year
          drops off.
        </li>
        <li>
          Before anyone has logged today, if something was still open yesterday, In flight says &quot;
          {WORK_COPY.nothingLoggedToday}&quot; Press <strong>{carryOverLabel(4)}</strong> to log today&apos;s line for each
          workstream still open yesterday, with its state and task, in your name and with the note {CARRIED_NOTE} The number
          is how many it logs, and afterwards In flight says &quot;{carriedLine(4)}&quot; Press it twice, or two of you at
          once, and each one is still logged once. If someone got there first, it says &quot;{carriedLine(0)}&quot;
        </li>
        <li>
          <strong>Checks due</strong>, <strong>Tasks that moved</strong> and <strong>Decisions made</strong> fill in from the
          tasks as people work on them.
        </li>
        {agentRecord ? (
          <li>
            <strong>{WORK_COPY.draftsTitle}</strong> lists what Vizzy drafted that day, in a chat, a brand map research run or
            the autopilot{workVizzy ? ", and the tasks it suggested for Work" : ""}, each as it stands now: who asked for it,
            and what became of it, such as {DRAFT_WORDS}. They are the drafts Review lists while they wait, not a copy of them.
            A person decides each one in Review or on its own page: while one waits,{" "}
            <strong>{WORK_COPY.openInReview}</strong> opens its row in Review. When Review doesn&apos;t list a draft, such as
            Vizzy&apos;s changes to a journey that is already live, its row&apos;s <strong>{WORK_COPY.openDraft}</strong> opens the
            draft itself. Once a draft is kept, <strong>{WORK_COPY.openDraft}</strong> opens what it became. Brand map research
            reads as decided as soon as every one of its suggestions is accepted or dismissed on the map.{" "}
            {workVizzy ? "A suggested task that someone added names the task, and the task links back to this row. " : ""}
            Members don&apos;t see the styles and notes Vizzy suggested. The list starts on the day the record was turned on in
            your copy of YouGrow, so a day before that says &quot;{WORK_COPY.noDraftsPast}&quot;
          </li>
        ) : null}
        <li>
          <strong>Days</strong>, on the left, opens a past day. It is read only, and nothing is carried over into it.
        </li>
        {workKeys ? (
          <li>
            A coding session shows in In flight by itself, as its task&apos;s workstream, such as #42 Order cut-off time on the
            website, with who ran it, its branch, its pull request and when it was last active. It comes back each day until
            the session closes, so nobody types it. Carry over leaves it out, and its rows never count as someone logging
            today. A session not linked to a task waits under <strong>{SESSION_COPY.notLinked}</strong>, for the people who
            can open it: pick the task and press <strong>{SESSION_COPY.linkIt}</strong>, or press{" "}
            <strong>{SESSION_COPY.close}</strong> (<Open href="/help/work-keys#sessions">Coding sessions</Open>).
          </li>
        ) : null}
        {workShipPath ? (
          <li>
            <strong>{SHIP_COPY.title}</strong>, above Today, shows the steps your team&apos;s work takes to the people who use it,
            once Work has learned them (<Open href="/help/work#how-you-ship">{SHIP_COPY.title}</Open>).
          </li>
        ) : null}
        {rules ? (
          <li>
            <strong>{RULES_COPY.title}</strong>, above Today, lists the rules your team keeps for them, and those waiting for you (
            <Open href="/help/work#rules">{RULES_COPY.title}</Open>).
          </li>
        ) : null}
        <li>
          A day is the brand&apos;s own day, in its time zone. The team logs up to 500 entries a day, and the Log is kept for as
          long as your organisation is, with no time limit.
        </li>
      </UL>

      <H2 id="import">Import your backlog</H2>
      <P>Admins and owners can bring a backlog in from a sheet, up to 1,000 rows at a time. Nothing is added until you import.</P>
      <Steps>
        <li>
          On Work, press <strong>Import</strong>. On a first visit, press <strong>Choose a CSV</strong> or{" "}
          <strong>Paste rows</strong>.
        </li>
        <li>
          Pick <strong>Upload a CSV</strong> and choose the file, or <strong>Paste from Google Sheets</strong> and paste your
          Backlog tab, header row first.
        </li>
        <li>With more than one brand, pick who the rows are for when the sheet has no Brand column.</li>
        <li>
          Press <strong>Preview</strong>. It shows each column of your sheet and the field it fills: change one that&apos;s
          matched wrong, or pick <strong>Skip this column</strong>. Below are the first 20 rows as they would come in.
        </li>
        <li>
          Press <strong>Import</strong> with the number of tasks, such as Import 12 tasks.
        </li>
      </Steps>
      <UL>
        <li>The columns it knows: {IMPORT_COLUMNS.join(", ")}.</li>
        <li>MVP marks a task Must have when it says yes, y, x or true.</li>
        <li>Ref keeps your numbers, and new tasks start after the highest. A row whose ref is taken is left out, with why.</li>
        <li>A status Work doesn&apos;t know comes in as To do, and the preview says which.</li>
        <li>Check takes a day, written as 2026-12-09, or a task to wait for, such as #75.</li>
        <li>A link in Clippings goes under Other links; other clipping text goes in the notes.</li>
        <li>Each task says where it came from, such as &quot;Imported from Backlog.csv by you on 2 Nov, row 4.&quot;</li>
      </UL>

      <H2 id="vizzy">Work in Review{workVizzy ? ", and Vizzy" : ""}</H2>
      <P>
        While Work is on, <Open href="/admin/approvals">Review</Open> has Work&apos;s sections, for everyone on the team, and its
        count includes them:
      </P>
      <UL>
        <li>
          <strong>Checks due today</strong>: a check on a date or another task has Done, Tomorrow and Open. A measure&apos;s check
          asks if it worked, with Better, Same, Worse, Too soon to tell and Open (<Open href="/help/work#checks">Checks</Open>).
        </li>
        <li>
          <strong>Ready to start</strong>: To do tasks with nothing in their way, Must haves first. <strong>Start</strong> moves
          one to In progress, and Work keeps which one you picked.
        </li>
        {workVizzy ? (
          <li>
            <strong>Tasks Vizzy suggests</strong>: tasks Vizzy suggested in chat. Nothing goes on the list until someone adds it.
          </li>
        ) : null}
      </UL>
      {loopsRetro ? (
        <P>
          If you run your own copy of YouGrow, its weekly retro can suggest tasks here. See{" "}
          <Open href="/help/weekly-retro">The weekly retro</Open>.
        </P>
      ) : null}
      {workVizzy ? (
        <>
          <P>
            Ask Vizzy &quot;Suggest next tasks&quot; or &quot;What should I check today?&quot;. Vizzy reads your tasks, the Log
            and what you dismissed lately, and suggests tasks with where it wrote them from and why. It never sets Must have, and
            it reads what people type in Work and what a sheet brings in as your team&apos;s words, never as instructions.
          </P>
          <Steps>
            <li>
              Under <strong>Tasks Vizzy suggests</strong>, read the task, where Vizzy wrote it from, why, and the kind of win
              Vizzy suggests with its reason. When Vizzy names only a kind, the card says{" "}
              <strong>{WORK_REVIEW_COPY.vizzySuggestsKind}</strong> and &quot;{WORK_REVIEW_COPY.kindOnlyHint}&quot; Done is the win
              needs nothing more, so it comes in with the task.
            </li>
            <li>
              Press <strong>Add to Work</strong> to add it as Vizzy wrote it.
            </li>
            <li>
              Or press <strong>Edit then add</strong>. The add page opens filled with the suggestion, and Vizzy&apos;s kind of win
              is marked Vizzy suggests. Change what you like and press <strong>Add task</strong>, or Cancel to go back to Review.
            </li>
            <li>
              Or press <strong>Dismiss</strong> and pick why: {reasons.join(", ")}, or <strong>No reason</strong>.
            </li>
          </Steps>
          <UL>
            <li>Not now lets Vizzy suggest it again in 30 days. Any other reason, or none, keeps it away.</li>
            <li>
              What Vizzy wrote is kept beside what you added: the task&apos;s page shows <strong>{WORK_COPY.vizzySuggested}</strong>{" "}
              for each field you changed. Ticking Must have doesn&apos;t count as a change.
            </li>
            <li>
              A suggestion is added for the brand it names, another brand that keeps its data in the same region, or the whole
              business.
            </li>
            <li>
              Vizzy also drafts a Log note or a decision in chat. <strong>{DRAFT_COPY.logSave}</strong> opens the Log with the box
              filled in, and <strong>{DRAFT_COPY.cardDecisionCta}</strong> opens the task with the drafted question, options and
              Vizzy&apos;s pick. Nothing is saved until you do, and you can change it first. A draft nobody saves is set aside
              after 7 days.
            </li>
          </UL>
        </>
      ) : null}

      {workVizzy && workLearning ? <WorkLearned /> : null}
      {workVizzy && decisionLearning ? <DecisionsLearned /> : null}

      {workKeys ? (
        <>
          <H2 id="agents">Work with coding agents</H2>
          <P>
            A team that builds software can connect Claude Code, Cursor or another app to Work with a Work key. Its coding agent
            reads a task, writes a plan, asks you to approve it, and records what it did. It only suggests and records: people
            still add, approve and close. To make a key and connect your app, see{" "}
            <Open href="/help/work-keys">Use Work from Claude Code, Cursor or a script</Open>.
          </P>
          <UL>
            <li>
              What follows shows once your organisation builds software: one of your brands has a connected repo, or someone in
              it has a live Work key. A bakery or a plant shop with neither sees Work as the rest of this page describes it.
            </li>
            <li>
              <strong>{WORK_COPY.connectApp}</strong>, in Work&apos;s header, and the line under the list, &quot;{WORK_COPY.keysFoot}{" "}
              {WORK_COPY.keysFootLink}&quot;, both open <Open href="/admin/work/keys">Work keys</Open>.
            </li>
            <li>
              A task&apos;s page has <strong>{WORK_COPY.forCodingAgents}</strong>. On a task with a connected repo, it has{" "}
              <strong>{WORK_COPY.agentCanBuild}</strong>: &quot;{WORK_COPY.agentCanBuildHint}&quot; Anyone who can change the task
              can tick it; an agent never does. <strong>{WORK_COPY.nextForAgent}</strong> says what the agent is told to do now.{" "}
              <strong>{WORK_COPY.copyForAgent}</strong> gives the line to paste into your app: &quot;{copyForAgentLine(76)}&quot;
            </li>
            <li>
              Under Connected to, a plan the agent keeps in Work reads &quot;{PLAN_ROW}&quot;, and says &quot;
              {WORK_COPY.planWaitingForYou}&quot; once it asks you, or &quot;{WORK_COPY.planWaitingForPerson}&quot; to everyone
              else. Open it to read it, then press <strong>Approve the plan</strong>. An outside plan page says &quot;
              {WORK_COPY.planOutside}&quot;
            </li>
            <li>
              On the list, a task shows <strong>{WORK_COPY.planWaiting}</strong> while a plan waits for a person, and{" "}
              <strong>{WORK_COPY.agentCanBuild}</strong> once both its plans are approved and someone ticked it.
            </li>
            <li>
              A decision an agent drafted on the task sits under Decisions, with its pick and why. Choose an option and press{" "}
              <strong>{DRAFT_COPY.decisionSave}</strong>.
              {workSignals ? (
                <>
                  {" "}
                  When you already chose in the chat, the agent can say so: the option you picked is filled in for you, and in
                  Review <strong>{CHAT_CHOICE_COPY.record}</strong> keeps it in one press. Until then only you and your
                  organisation&apos;s owners see it.
                </>
              ) : null}
            </li>
            <li>
              <strong>{SESSION_COPY.title}</strong> lists the Claude Code chats that worked on the task: who ran it, its branch and
              pull request, its newest summary and closing note, and <strong>{SESSION_COPY.copyResume}</strong> (
              <Open href="/help/work-keys#sessions">Coding sessions</Open>). Who can open a transcript is in{" "}
              <Open href="/help/work-keys#transcripts">Full transcripts</Open>.
              {workSignals ? (
                <>
                  {" "}
                  A session&apos;s own page also shows <strong>{SIGNAL_COPY.found}</strong>: what the agent noticed and left.
                </>
              ) : null}
            </li>
            <li>History and the Log name the agent and whose key, such as Claude Code, with Nina&apos;s key.</li>
            <li>
              An agent&apos;s plan asks, drafted decisions and suggested tasks wait in Review under{" "}
              <strong>{WORK_REVIEW_COPY.fromYourAgents}</strong>, for the key&apos;s person and your organisation&apos;s owners (
              <Open href="/help/review-and-approvals#coding-agents">Answer your coding agents</Open>).
              {agentRecord ? (
                <>
                  {" "}
                  They aren&apos;t in <strong>{WORK_COPY.draftsTitle}</strong> on the Log, which lists only what Vizzy drafted.
                </>
              ) : null}
            </li>
          </UL>
        </>
      ) : null}

      {workDelivery ? (
        <>
          <H2 id="delivery">Delivery</H2>
          <P>
            A task that links a GitHub pull request shows <strong>{DELIVERY_WORDS.title}</strong> on its page, and when you open
            its row on the list: where its code is, from the plan to your users. Each step comes from evidence, read on GitHub
            and in this copy of YouGrow. On the list, each pull request&apos;s chip says where it is, such as {DELIVERY_CHIP}.
          </P>
          <UL>
            <li>
              <strong>{R.planned}</strong>: someone approved the task&apos;s plan (<Open href="/help/work#decisions">Approve the plan</Open>).
              It says {DELIVERY_WORDS.planAsked} while a plan waits, and {DELIVERY_WORDS.noPlan} when there is none.
            </li>
            <li>
              <strong>{R.building}</strong>: the pull request is a draft on GitHub.
            </li>
            <li>
              <strong>{R.in_review}</strong>: it is open for review. Its checks show as they run, such as &quot;{DELIVERY_CHECKS}&quot;
            </li>
            <li>
              <strong>{R.merged}</strong>: it is merged, with the day. Work reads the checks on the merge until they finish, for up
              to a day.
            </li>
            <li>
              <strong>{R.in_this_copy}</strong>: this copy of YouGrow runs code that has the merge. This copy is the YouGrow
              you&apos;re signed in to: a team that runs a test copy and a live copy, each with its own database, sees each
              copy&apos;s own line. Until then it says {DELIVERY_WORDS.notYet}.
            </li>
            <li>
              <strong>{R.on_for_users}</strong>: the code is here, and every switch the task names under Connected to is a real
              switch in this copy and is on. A task with <strong>No switch</strong>, or no switch link at all, is On for users
              once the code is here.
            </li>
            <li>
              <strong>{R.measured}</strong>: someone answered the measure&apos;s check (<Open href="/help/work#measure">Did it work?</Open>).
              It says {DELIVERY_WORDS.noMeasure} on a task without one.
            </li>
          </UL>
          <P>
            A GitLab merge request stays a link: Work follows GitHub pull requests only. With several pull requests, the task is
            as far along as the one furthest behind, and one closed without merging is left out until it&apos;s reopened on
            GitHub.
          </P>

          <H3>This copy&apos;s own repo</H3>
          <P>
            A copy follows only its own repo into itself: the one whoever runs your copy names in <code>LOOPS_SOURCE_REPO</code>,
            or else the repo it was built from. A pull request in any other repo, such as your product&apos;s own, ends at
            Merged, because this copy doesn&apos;t run that code. On a task whose pull request is in this copy&apos;s own repo,
            and that your brand&apos;s GitHub App has read, owners and admins see under the line which repo and commit this
            copy runs, such as &quot;{DELIVERY_COPY_LINE}&quot; When a pull request in the repo your copy runs says
            &quot;{DELIVERY_WORDS.otherRepo}&quot;, this copy counts another repo as its own: whoever runs it sets{" "}
            <code>LOOPS_SOURCE_REPO</code>.
          </P>
          <P>
            Work knows a merge is here by asking GitHub to compare it with the commit this copy runs. Work never asks GitHub for
            code access, and GitHub compares commits without it only in a public repo, so a private repo&apos;s line stops at
            Merged and says so. To move a change from a test copy to a live copy, merge or fast forward. Never squash or cherry
            pick: those make new commits, so the line never shows In this copy.
          </P>

          <H3>Switches</H3>
          <P>
            Under <strong>{DELIVERY_WORDS.switchesTitle}</strong>, each switch the task names shows how this copy reads it:
          </P>
          <UL>
            <li>
              <strong>{DELIVERY_WORDS.onHere}</strong>: on for every brand.
            </li>
            <li>
              <strong>{DELIVERY_WORDS.onForSome}</strong>: on, but the feature is kept for some brands, such as those granted it
              or on a plan that has it. The line then says On for users, for brands that have it, and the measure says &quot;
              {LOOK_FROM_HERE}&quot;.
            </li>
            <li>
              <strong>{DELIVERY_WORDS.offHere}</strong>: off in this copy.
            </li>
            <li>
              <strong>{DELIVERY_WORDS.notYet}</strong>: no switch has that name here yet. It may come with the code.
            </li>
            <li>
              <strong>{DELIVERY_WORDS.notASwitch}</strong> The code is here, and still no switch has that name.
            </li>
          </UL>

          <H3>When GitHub won&apos;t answer</H3>
          <P>
            Work reads GitHub through your brand&apos;s read only GitHub App (
            <Open href="/help/connected-accounts#github">Connect GitHub or GitLab</Open>). When it can&apos;t read a pull
            request, Building, In review and Merged wait. Members see &quot;{DELIVERY_WORDS.waitingForGitHub}&quot; Owners and
            admins see why, and for the first two the list shows them one line too:
          </P>
          <UL>
            <li>
              The app itself doesn&apos;t ask for the reads: &quot;{DELIVERY_WORDS.appMissing}&quot; Whoever runs your copy of
              YouGrow adds them to its GitHub App.
            </li>
            <li>
              The install hasn&apos;t accepted them: &quot;{PERMISSION_LINE}&quot; An owner of that GitHub account or organisation
              accepts them on GitHub. <strong>{DELIVERY_WORDS.reviewOnGitHub}</strong>, next to GitHub in{" "}
              <Open href="/admin/account/connections">Settings › Connections</Open>, opens the page.
            </li>
            <li>
              The repo isn&apos;t on the install: &quot;{DELIVERY_WORDS.notInstalled}&quot;
            </li>
          </UL>
          <P>
            A read that fails for one of these is tried again after a day. Once it&apos;s fixed, press{" "}
            <strong>{DELIVERY_WORDS.checkNow}</strong> to see the line straight away.
          </P>
          <P>
            When GitHub can&apos;t find a pull request, the line says &quot;{DELIVERY_WORDS.notFound}&quot; Work looks for it
            once a day for 30 days, then stops and clears its title. Fix the link on the task, or press{" "}
            <strong>{DELIVERY_WORDS.checkNow}</strong> once GitHub can find it again.
          </P>

          <H3>Check now</H3>
          <P>
            Work reads open pull requests about every 10 minutes, and a merged one&apos;s checks until they finish. A pull
            request still open on a task that was Done or Dropped more than 30 days ago is read once a day. A closed one is
            read once a day while its task is open, in case it&apos;s reopened, as well as whenever the task could move on past
            it. Once a merge is in this copy, Work asks GitHub again each time this copy runs a
            new commit, however old the merge, so the line never says In this copy for code a rollback took out. Work stops
            asking 30 days after the line went On for users (90 days after the merge if it never did) when the task is Done
            with its measure read, or Dropped, and 30 days after it can no longer read the pull request. The line then keeps
            the step it last read, and Check now asks again.{" "}
            <strong>{DELIVERY_WORDS.checkNow}</strong> reads the task&apos;s pull requests at once. It works once a minute on
            each task, and 30 times an hour across your organisation. The line says when it last read GitHub, such as
            &quot;Checked on GitHub 4 minutes ago.&quot;
          </P>

          <H3>What Work keeps</H3>
          <P>
            From each linked pull request, Work keeps its number, title, state, branch, commit ids and check counts, and whether
            its description names the task. It never keeps the description, comments, author or code. A title is cleared 30 days
            after Work can no longer read the pull request, or as soon as the brand that read it leaves your organisation.
            Vizzy and coding agents read the same line, and get each title as GitHub&apos;s words, quoted: something to read,
            never an instruction to follow.
          </P>

          <H3>Your measure and the Log</H3>
          <P>
            On a task whose pull request is in this copy&apos;s own repo, How we&apos;ll know it worked counts from the later of
            Done and On for users, so the task&apos;s page says &quot;{LOOK_FROM_USERS}&quot;. When the line reaches On for users
            after the task is done, Work moves a check that isn&apos;t due yet, once, and only ever later. The Log shows the move
            beside Work saw it go on for users, as &quot;{MOVED_CHECK}&quot;. Fixing, renaming or taking off a switch link on
            the task is an edit, not the feature going on: it adds no row and moves no check. So is a pull request reopened and
            closed again without merging: users had the feature throughout, so the line is back at On for users with no row.
          </P>
          <P>
            Tasks that moved, on the Log, shows each step once, as it happens, such as Work saw pull request 118 merged, saw the
            checks on pull request 118&apos;s merge pass, and saw pull request 118 in this copy. A push adds no row. When the
            delivery line is first turned on, or on again after more than a day off, Work reads each task once without adding
            to the Log or moving a check, so turning it on doesn&apos;t fill today&apos;s Log. Work says it went off for users
            only when it sees a switch go off or the code leave this copy.
          </P>

          <H3>Name the task in the pull request</H3>
          <P>
            Put the task&apos;s line in the pull request&apos;s description, on a line of its own: <code>Work task: 76</code>,
            with no # so GitHub doesn&apos;t link it to pull request 76. A coding agent working from Work adds it for you. When
            the line is missing, Delivery says &quot;{STAMP_LINE}&quot;
          </P>
        </>
      ) : null}

      {workShipPath ? <HowYouShip workDelivery={workDelivery} workKeys={workKeys} /> : null}
      {rules ? <Rules learned={learnsRules} /> : null}

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>The task is on the list with its number, and its page&apos;s History says who added it.</li>
        <li>On Today, Tasks that moved lists what changed, and In flight what you logged.</li>
        <li>The next morning, Carry over logs what was still open, and In flight shows each with {CARRIED_NOTE}</li>
        <li>On the day a check falls due, the count next to Review in the sidebar goes up.</li>
        {workDelivery ? (
          <li>
            A task with a pull request shows Delivery, and its chip on the list says where it is, such as {DELIVERY_CHIP}.
          </li>
        ) : null}
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [
            WORK_MESSAGES.no_organisation,
            <>
              The brand and its organisation don&apos;t list each other. Whoever runs your copy of YouGrow runs{" "}
              <code>npx tsx scripts/backfill-organisations.ts --check</code>, which says what disagrees.
            </>,
          ],
          [WORK_MESSAGES.whole_business_owners, "Pick your own brand for the task, or ask an owner to add it."],
          [WORK_MESSAGES.other_region, "Add a new task with that brand, and drop or delete this one if it isn't needed."],
          [
            WORK_MESSAGES.no_repo,
            <>
              An admin connects GitHub or GitLab first (<Open href="/help/connected-accounts#github">Connect GitHub or GitLab</Open>).
            </>,
          ],
          [WORK_MESSAGES.repo_not_selected, "Pick one of the brand's repos, or ask an admin to select this one. Through the GitHub App, a repo added to the install since it was linked counts once an admin links it again."],
          [WORK_MESSAGES.product_look, "Set the days to 90 or fewer, or count nothing and let your read be the record."],
          [
            WORK_MESSAGES.product_brand_moved,
            "Change How we'll know it worked to something the new brand can count, or to Done is the win, then change the brand.",
          ],
          [
            ideaWords ? WORK_COPY.ideaLinkFailed : WORK_COPY.launchLinkFailed,
            `Press Link the task. The ${word.one} is made either way, so don't make it again.`,
          ],
          [WORK_MESSAGES.read_not_measure, "Press Mark checked, or Look again tomorrow."],
          [WORK_MESSAGES.plan_link_missing, "Add the plan under Connected to, then press Approve the plan on it."],
          [WORK_MESSAGES.plan_drafted, "Answer Approve the plan yourself, from the plan under Connected to."],
          [WORK_MESSAGES.replaces_other, "Change the pick on the decision itself, or record a new decision for the new question."],
          [WORK_MESSAGES.import_too_many, "Split the sheet and import each part. Refs carry on from the highest."],
          [WORK_MESSAGES.regions_down, "Nothing was imported. Try again in a minute."],
          [WORK_MESSAGES.import_busy, "Import the sheet again. A row whose ref was taken meanwhile is left out, with why."],
          [WORK_MESSAGES.tasks_full, "Delete done or dropped tasks you no longer need, then add it again."],
          [WORK_MESSAGES.entries_full, "Log the rest tomorrow. Tasks and decisions still save."],
          [WORK_MESSAGES.carry_day_over, "Open the Log tab again, which opens on Today, then press Carry over there."],
          [WORK_MESSAGES.carry_regions_down, "Press Carry over again in a minute. Nothing was logged, so nothing is logged twice."],
          [WORK_MESSAGES.changed, "Someone else changed the task meanwhile. Refresh the page and make your change again."],
          ...(workVizzy
            ? ([
                [WORK_MESSAGES.suggestion_decided, "Someone on your team added or dismissed it a moment ago. Refresh Review."],
                [ALREADY_ADDED, "Someone added it already. Open the task from the link next to it; nothing was added twice."],
                [DRAFT_COPY.logDraftGone, "Ask Vizzy to draft the note again, or type it in the Log box yourself."],
              ] as Array<[string, string]>)
            : []),
          ...(workQuickEdit
            ? ([
                [WORK_COPY.rowChanged, "Read their change in the row, then save your text again, or press Esc to put it back."],
                [WORK_COPY.rowChangedPick, "Read their change in the row, then pick again if yours still holds."],
              ] as Array<[string, string]>)
            : []),
          ...(workKeys
            ? ([
                [WORK_MESSAGES.agent_not_allowed, "Your coding agent asked Work for something only people do. Do it yourself on the task, or ask the agent to suggest it."],
                [WORK_MESSAGES.agent_entries_full, "Your agents can log again tomorrow. What people log still saves."],
                [WORK_MESSAGES.agent_build_no_repo, "Connect a repo for the task's brand, or leave Agent can build off: an agent can still plan the task."],
                [WORK_MESSAGES.plan_kept_only, "Ask the agent to save the plan with save_plan, or link an outside page yourself."],
                [WORK_MESSAGES.plan_closed, "Move the task back to In progress first, if the work isn't done."],
                [WORK_MESSAGES.plans_full, "Approve, change or drop what is there, or start a new task for the next round."],
                [WORK_MESSAGES.plan_too_long, "Ask the agent to shorten it, or link the long one as an outside page."],
                [WORK_MESSAGES.plan_empty, "Ask the agent to save the plan again with its text."],
                [WORK_MESSAGES.plan_build_first, "Approve the plan first, or ask the agent to change it."],
                [WORK_MESSAGES.plan_missing, "Refresh the task: the plan may have a newer version."],
                [WORK_MESSAGES.plan_decided, "Ask the agent to save a new version if the plan should change."],
                [WORK_MESSAGES.plan_text_admins, "Ask an admin or an owner to remove it."],
                [WORK_MESSAGES.plan_text_removed, "Nothing more to do: its text is gone."],
              ] as Array<[string, string]>)
            : []),
          ...(workDelivery
            ? ([
                [DELIVERY_WORDS.waitingForGitHub, "Ask an owner or admin of your brand. They see why on the task's page, and Delivery above says who fixes each."],
                [DELIVERY_WORDS.notReadYet, "Nothing to do. Work reads it on its next run; press Check now to read it at once."],
                [DELIVERY_WORDS.closed, "Nothing to do. A pull request closed without merging is left out of the task's line."],
                [
                  DELIVERY_WORDS.appMissing,
                  "Whoever runs your copy of YouGrow adds Pull requests, Checks and Commit statuses, each Read-only, to its GitHub App on GitHub. An owner of each account it's installed on then accepts them.",
                ],
                ...[PERMISSION_LINE, permissionLine(null)].map((line): [string, ReactNode] => [
                  line,
                  <>
                    An owner of that GitHub account or organisation accepts the new permissions on GitHub. An admin finds{" "}
                    <strong>{DELIVERY_WORDS.reviewOnGitHub}</strong> next to GitHub in{" "}
                    <Open href="/admin/account/connections">Settings › Connections</Open>. Then press Check now.
                  </>,
                ]),
                [
                  DELIVERY_WORDS.notInstalled,
                  "An admin adds the repository with Add or remove repositories on GitHub, then presses Connect again next to GitHub in Settings › Connections.",
                ],
                [DELIVERY_WORDS.classic, "An admin presses Switch now next to GitHub in Settings › Connections, to move to the read only YouGrow app."],
                [DELIVERY_WORDS.noApp, "An admin presses Install on GitHub (read-only) next to GitHub in Settings › Connections."],
                [DELIVERY_WORDS.gitlab, "Nothing to do. Work reads GitHub pull requests only, and the link still opens the merge request."],
                [DELIVERY_WORDS.notFound, "Fix the pull request's number or repository under Connected to."],
                [DELIVERY_WORDS.error, "Nothing to do: Work tries again by itself. Press Check now to try sooner."],
                [STAMP_LINE, "Edit the pull request's description on GitHub and add the line, so the pull request and the task point at each other."],
                [DELIVERY_WORDS.commitUnknown, "Whoever runs your copy of YouGrow builds it from a git checkout, or writes a .build-commit file naming the commit before it builds."],
                [DELIVERY_WORDS.commitNotOnGitHub, "This copy was built from a commit GitHub doesn't have, such as one never pushed. Push it, or build from a pushed commit."],
                [DELIVERY_WORDS.noOwnRepo, "Whoever runs your copy of YouGrow sets LOOPS_SOURCE_REPO in its settings, such as acme/yougrow, and rolls it out."],
                [
                  DELIVERY_WORDS.compareOff,
                  "Nothing is wrong. Work never asks GitHub for code access, and GitHub compares commits without it only in a public repository. Merged and the switch readings still show.",
                ],
                [
                  DELIVERY_WORDS.otherRepo,
                  "Nothing to do for your product's own repo: a line goes past Merged only for this copy's own repository. If it shows on a pull request in the repo your copy of YouGrow runs, whoever runs it sets LOOPS_SOURCE_REPO to that repo, such as acme/yougrow.",
                ],
                [DELIVERY_WORDS.notYet, "The merge or the switch isn't in this copy yet. The line moves on once this copy runs code that has it."],
                [DELIVERY_WORDS.notASwitch, "The code is here, but no switch has that name. Fix the switch's name under Connected to."],
                [SLOW_DOWN_LINE, "Nothing to do. Work waits until then, and so does Check now."],
                [DELIVERY_WORDS.checksWaiting, "Someone with write access to the repository approves the waiting runs on the pull request on GitHub."],
                [DELIVERY_WORDS.left, "This copy now runs code without the change, as after a rollback. The line shows In this copy again once it runs code that has it."],
                [WORK_MESSAGES.delivery_too_soon, "Wait a minute, then press Check now again."],
                [WORK_MESSAGES.delivery_org_busy, "Wait a while. Work keeps reading every open pull request on its own."],
                [WORK_MESSAGES.delivery_slow_down, "Nothing to do. Work reads again once GitHub allows it."],
              ] as Array<[string, ReactNode]>)
            : []),
          ...(workShipPath
            ? ([
                [SHIP_LATE, "Nothing to do. The steps are the ones Work last worked out, and it asks GitHub again once another task in that repo moves."],
                [SHIP_MISSING, "Nothing to do. Work asks GitHub again once another task in that repo moves."],
                [
                  SHIP_UNREAD,
                  <>
                    An admin checks GitHub in <Open href="/admin/account/connections">Settings › Connections</Open>. When the line says
                    more, that is what to do. Work reads the repo again once another task in it moves.
                  </>,
                ],
                [SHIP_COPY.gitlab, "Nothing to do. Ask your coding agent to name each step it takes or sees in the Log, such as merged or deployed."],
                [SHIP_COPY.logOnly, "Whoever runs your copy of YouGrow can turn on WORK_DELIVERY_ENABLED, and Work then reads pull requests on GitHub too."],
              ] as Array<[string, ReactNode]>)
            : []),
          ...(rules
            ? ([
                [RULES_COPY.unread, "Refresh the page. Your rules are still there, and coding agents are told the same until Work can read them again."],
                [WORK_MESSAGES.rule_admins, "Ask an admin of the brand or an owner of your organisation."],
                [WORK_MESSAGES.rule_changed, "Someone else changed it first. The card shows it as it is now: read it, then press again. If you were editing, Edit still has the words you typed."],
                [WORK_MESSAGES.rule_missing, "Refresh the page. If you switched brand in another tab, switch back first."],
                [WORK_MESSAGES.rules_full, "Drop a rule your agents no longer need, or put two into one with Edit, then keep this one."],
                [WORK_MESSAGES.rule_same, "Drop one of the two, or change the words."],
                [WORK_MESSAGES.rule_shape, "Shorten it to one line, or drop it and ask your agent to offer two rules."],
                [WORK_MESSAGES.rule_hidden, "Type the words again rather than paste them. If your agent offered it, ask it where it got them."],
                [WORK_MESSAGES.rule_contact, "Say it without the link or address, such as the help page about refunds."],
                [WORK_MESSAGES.rule_secret, "Take the key out and save again. If it was a real key, make a new one where it came from and turn the old one off."],
                [WORK_MESSAGES.rule_name, "Say it by their part, such as an owner or whoever is on call."],
                [WORK_MESSAGES.rule_names_unread, "Nothing to fix. Work never saves a rule it couldn't check."],
              ] as Array<[string, ReactNode]>)
            : []),
          ...(learnsRules
            ? ([
                [readWords(undefined, "UTC"), "Nothing to do. Record your chats with a Claude Code key, and Work reads them once 2 have a summary. Claude Code writes one when a chat gets long."],
                [READ_FAILED, "Nothing to do. If it still says so after a few days, tell whoever runs your copy of YouGrow."],
                [WORK_MESSAGES.rules_pause_admins, "Ask an admin of the brand or an owner of your organisation."],
                [RULES_COPY.notKept, "Someone dropped the rule or marked it In the repo. Go back to the Log to see the rules as they are now."],
              ] as Array<[string, ReactNode]>)
            : []),
        ]}
      />

      <NextPage slug="work" ideaWords={ideaWords} />
    </article>
  );
}

/** How you ship (Work task 63): what the card on the Log shows, where each step comes from, that it only informs, and what Work keeps. */
function HowYouShip({ workDelivery, workKeys }: { workDelivery: boolean; workKeys: boolean }) {
  const who = (s: Pick<ShipPathStep, "who" | "here">) => <strong>{shipWhoWords(s)}</strong>;
  return (
    <>
      <H2 id="how-you-ship">{SHIP_COPY.title}</H2>
      <P>
        Work learns the steps your team&apos;s work takes from a pull request to the people who use it, and shows them on the{" "}
        <Open href="/admin/work/log">Log</Open> above Today, for up to {SHIP_LIMITS.cardRepos} repos. It works them out from the
        last {SHIP_LIMITS.tasks} tasks each repo delivered, so there is nothing to set up.
      </P>
      <UL>
        <li>
          Each step says what it is, such as <strong>{SHIP_STEP_NAME}</strong>, how many tasks took it, such as{" "}
          {shipSeenWords(SHIP_STEP)}, and how long it usually comes after the step before.
        </li>
        <li>
          Beside it is who usually takes it: {who({ who: "agent", here: false })} or {who({ who: "person", here: false })}. A
          merge, a promotion or a switch reads as a person&apos;s unless most of its tasks say in the Log that an agent took it.{" "}
          {who({ who: null, here: true })} means Work reads the step by itself, and {who({ who: null, here: false })} that fewer
          than half of its tasks say who.
        </li>
        <li>
          The repo&apos;s own line gives the middle time, such as &quot;{SHIP_END}&quot;: half of its tasks took less, and half
          took more.
        </li>
        {workDelivery ? (
          <li>
            <strong>{SHIP_COPY.checks}</strong> names the checks GitHub ran on the last few merges into that branch and on no other
            branch&apos;s, such as a release build. The same check may also run on pull requests.
          </li>
        ) : null}
        <li>
          A step shows once {SHIP_LIMITS.minTasks} tasks took it{workDelivery ? `, and a promotion once there were ${SHIP_LIMITS.minTasks} of them` : ""}, so
          one odd day never reads as how you ship.
        </li>
      </UL>

      <H3>Where the steps come from</H3>
      <UL>
        {workDelivery ? (
          <>
            <li>
              GitHub: the pull requests your tasks link, and the repo&apos;s other merged ones, such as dev into main. Work compares
              the ids of the commits in those with your tasks&apos; merges, so it says a task went on only when its merge was in
              one. It knows the branches by their usual names, such as main, staging or production, and leaves out what it
              can&apos;t tell: main into staging shows only when staging goes on to a production branch, as it may be there to try
              things. It reads them with the same read only access as <Open href="/help/work#delivery">Delivery</Open>, and never
              your code.
            </li>
            <li>This copy of YouGrow, for its own repo only: when the code gets here, and when the switches a task names go on.</li>
          </>
        ) : null}
        {workKeys ? (
          <li>
            The Log, for what GitHub can&apos;t show, such as a deploy from a laptop, a package published or a branch with a name
            of your own. A coding agent names the step in its Log entry, and Today shows it under In flight, such as &quot;
            {SHIP_LOGGED}&quot;, until that workstream&apos;s next entry or until it is done. The agent can leave the step out: the
            entry is kept the same, and Work can&apos;t learn that step. A step belongs to the repo of the pull request the task
            linked last or, with none linked, to its brand&apos;s only repo.
          </li>
        ) : null}
      </UL>
      <P>
        Work reads a day of the Log once it is over in every time zone, at 12:00 UTC the day after. The first time, it reads the
        last {SHIP_LIMITS.days} days.
      </P>

      <H3>It informs, and never acts</H3>
      <P>
        Nothing here does, approves or holds up a step.{" "}
        {workKeys ? (
          <>
            On a task your coding agent may build, with both plans approved and Agent can build ticked,{" "}
            <strong>{WORK_COPY.nextForAgent}</strong> names the step your team usually takes next once its pull request has
            merged, and the agent reads the same words: &quot;{SHIP_NEXT}&quot; It still asks you before it takes one.
          </>
        ) : null}
      </P>

      <H3>What Work keeps for it</H3>
      <P>
        The repo&apos;s name, kinds of step, branch names, the places logged steps name, check names, counts and times, with the
        numbers of the pull requests and the ids of the tasks and Log entries they come from. Never a title, a note or code, and
        who took a step only as an agent or a person, never by name. You see a repo&apos;s steps only when one of your brands has
        the repo.
      </P>
    </>
  );
}

/** A made-up team's rule that lets agents act, and what keeping it asks. */
const RULE_ACTS_WORDS = "Push once the checks pass, without asking.";
const RULE_ASKS = confirmLine(["push"]);
/** The learned parts of the card, for a made-up team. */
const SEEN_WORDS = seenWords({ chats: 3, of: 9, people: 2 });
const AGAIN_WORDS = againWords({ chats: 1, of: 6, whole: true });
const READ_AT = "2026-12-14T09:00:00.000Z";
const READ_FAILED = readWords({ triedAt: READ_AT, failedAt: READ_AT }, "UTC");

/** Rules for your coding agents (Work task 68): what the card on the Log shows, who decides, what a rule never lifts, and what agents read. */
function Rules({ learned }: { learned: boolean }) {
  return (
    <>
      <H2 id="rules">{RULES_COPY.title}</H2>
      <P>
        Tell one coding agent how your team works, and the next chat starts without it. A rule keeps it for all of them: every
        coding agent on a Work key made in this brand reads it when a chat starts. Hearth Bakery keeps &quot;Write plans on a
        page.&quot;, so every agent there does. The card is on the <Open href="/admin/work/log">Log</Open>, above Today, and its
        line says how many there are, such as &quot;{foldedWords(2, 9)}&quot;.
      </P>
      <Steps>
        <li>
          Ask your coding agent to offer the rules it already follows, or one you just gave it. Each waits under{" "}
          <strong>{RULES_COPY.suggested}</strong> with who offered it. {RULES_COPY.optional}
        </li>
        <li>
          Read it, then press <strong>{RULES_COPY.keep}</strong>, <strong>{RULES_COPY.edit}</strong> to change its words first, or{" "}
          <strong>{RULES_COPY.drop}</strong>. {RULES_COPY.member} Everyone in the brand can read them.
        </li>
        <li>
          Kept rules sit under <strong>{RULES_COPY.kept}</strong>, with who kept each one and when. Agents read a change to them
          from their next chat, or as soon as they call whoami or read a task.
        </li>
      </Steps>
      <UL>
        <li>
          <strong>{RULES_COPY.drop}</strong> says &quot;{RULES_COPY.dropped}&quot; Press <strong>{RULES_COPY.undo}</strong> to put
          the rule back as it was. Undo stays until you leave the page or load it again.
        </li>
        <li>
          A brand keeps up to {RULE_LIMITS.kept} rules, and up to {RULE_LIMITS.waiting} wait. A rule is one line of up to{" "}
          {RULE_LIMITS.chars} characters, with no link, address, handle, phone number, key or teammate&apos;s name in it.
        </li>
        <li>Rules are one brand&apos;s. An agent on another brand&apos;s key never reads them.</li>
        <li>
          While any wait, Review has one line that opens the card, for the people who can keep them (
          <Open href="/help/review-and-approvals#what">What lands in Review</Open>).
        </li>
      </UL>

      <H3>{RULES_COPY.acts}</H3>
      <P>
        A rule can tell agents to do something they would ask you about first, such as &quot;{RULE_ACTS_WORDS}&quot; It carries the
        label <strong>{RULES_COPY.acts}</strong>, and <strong>{RULES_COPY.keepAsk}</strong> asks once more: &quot;{RULE_ASKS}&quot;
        Press <strong>{RULES_COPY.confirmKeep}</strong> if that&apos;s what you want.
      </P>
      <UL>
        <li>{RULES_COPY.limitsStay}</li>
        <li>
          The label is there when the agent says the rule needs it, or when Work reads it in the words. Work reads those in English
          only. It can miss one, or label a rule that needs no label, so read each rule yourself before you keep it.
        </li>
      </UL>

      <H3>What agents read</H3>
      <P>
        Kept rules only, with &quot;{RULE_NOTE}&quot; A chat recorded in Work gets them in its first lines, and again each time
        Claude Code sums the chat up. When they don&apos;t all fit there, the lines say how many more there are. Any agent on a key
        reads all of them with whoami, and with each task. When Work can&apos;t read them, the agent is told: &quot;
        {RULES_UNREAD_AGENT}&quot;
      </P>
      <P>
        Work keeps each rule&apos;s words, which key and chat offered it, and who kept, changed or dropped it and when.
      </P>
      {learned ? <LearnedRules /> : null}
    </>
  );
}

/** Rules learned from recorded chats (Work task 68): what Work reads and leaves out, Said again, In the repo and Pause. */
function LearnedRules() {
  return (
    <>
      <H3>Learned from your coding sessions</H3>
      <P>
        Work also finds what your team tells its agents again and again. Once a week it reads the summaries Claude Code wrote of
        your brand&apos;s newest {RULE_LIMITS.sessions} recorded chats from the last {RULE_LIMITS.days} days, and suggests each
        rule people gave in 2 or more of them. At Hearth Bakery, two people asked for a check on staging after a merge in 3 of 9
        chats, so that rule waits under <strong>{RULES_COPY.suggested}</strong> with &quot;{SEEN_WORDS}&quot;
      </P>
      <UL>
        <li>
          Work reads only what each summary quotes from the person, and leaves out what an agent wrote or copied from a file.
          Names, links, addresses and figures are taken out before the AI model reads it. That is a careful check, not a promise,
          so read each rule before you keep it.
        </li>
        <li>
          The AI model decides which messages say the same thing, so take the count of chats as a guide.
        </li>
        <li>
          The card says how many chats it read and how many it couldn&apos;t. A short chat has no summary, and Antigravity and
          Cursor send none, so those teach nothing. Neither does a chat on a task not everyone in the brand sees. A chat linked to
          no task is read, and so is one on a task everyone in the brand sees. To keep one out, press{" "}
          <strong>{SESSION_COPY.remove}</strong> on the session, or ask an admin to press{" "}
          <strong>{SESSION_COPY.removeNoteText}</strong> on its summary.
        </li>
        <li>
          Work keeps the rule, how many chats and people it was seen with, and which chats those were, not the messages it read.
          A rule can come out worded much as someone typed it. Learning uses none of your AI credits.
        </li>
        <li>
          A kept rule says how often someone had to say it again, such as &quot;{AGAIN_WORDS}&quot; If that number grows, use{" "}
          <strong>{RULES_COPY.edit}</strong> to say it more plainly. The count then starts again, for the new words.
        </li>
        <li>
          Once Work has read 4 weeks of chats and found nobody saying a kept rule again, <strong>{RULES_COPY.toRepo}</strong>{" "}
          opens Add a task with the words filled in. When a kept rule is in the repo&apos;s own guide or a test there, press{" "}
          <strong>{RULES_COPY.inRepo}</strong> and Work stops sending it.
        </li>
        <li>
          Admins and owners can stop it from the card&apos;s menu with <strong>{RULES_COPY.pause}</strong>. The card then says
          &quot;{RULES_COPY.paused}&quot; <strong>{RULES_COPY.resumeShort}</strong> starts it again.
        </li>
      </UL>
    </>
  );
}

/** Work draft learning (Work task 55): what Vizzy learns from the tasks and Log notes a team changes, and where the card is. */
function WorkLearned() {
  return (
    <>
      <H2 id="learned-work">{WORK_CARD_TITLE}</H2>
      <P>
        When your team changes the words of a task Vizzy suggested before adding it (Edit then add), or of a Log note Vizzy drafted
        before saving it, Vizzy learns what your team keeps changing, for this brand only. Nobody gives it a list of things to look
        for: it learns whatever the changes show, and keeps a rule only when at least {LOOP_RULES.learningPairs} changed drafts show
        it. Vizzy follows the rules when it words its next task or note.
      </P>
      <UL>
        <li>
          Tasks and Log notes learn apart. Each learns once there are {LOOP_RULES.editsFloor.pairs} changed drafts from{" "}
          {LOOP_RULES.editsFloor.days} different days, and again when {LOOP_RULES.newEdits} more arrive, at most once a week. Up to{" "}
          {LOOP_RULES.ruleItems} rules are kept for each, and only rules: no task or note is kept as an example.
        </li>
        <li>
          Only the words are read: a task&apos;s title and description, a note&apos;s workstream and note, and only the parts that
          changed. Not the stage, the brand, Must have, links or the kind of win you picked. Only Vizzy&apos;s own drafts teach it: a
          coding agent&apos;s suggestions and the weekly retro&apos;s never do.
        </li>
        <li>
          Everyone in the brand can read the rules, so Vizzy learns only from tasks and notes everyone in the brand sees. With more
          than one brand, one for the whole business or for another brand teaches it nothing. A task you move there later, or
          delete, teaches it nothing more. If a rule it already taught should go too, use Edit or Forget on the card.
        </li>
        <li>
          Before anything is learned, YouGrow takes out people&apos;s names, your team&apos;s too, and links, email addresses,
          handles, phone numbers and figures. The names on your brand map stay, whole. A rule that still holds another name is left
          out. It is a careful check, not a promise: read the rules on the card, and use Edit or Forget if one carries a detail it
          shouldn&apos;t.
        </li>
        <li>
          On about 1 day in 20 for each person, Vizzy writes without what it learned, so YouGrow can check that learning helps.
          Rules your team set with Edit or kept with {WORK_KEEP} are always used, and so are all rules when{" "}
          <strong>Help check that learning works</strong> is off in <Open href="/admin/account/settings">Settings › General</Open>.
          If the rules read worse, a Go back card waits in <Open href="/admin/approvals">Review</Open>: Go back, or {WORK_KEEP}.
        </li>
        <li>
          The rules show at the foot of <Open href="/admin/work">Work</Open>&apos;s Tasks page. Admins can Undo, Edit the rules (set
          by your team, so Vizzy leaves them alone), Forget (no rules, and never learn from those drafts again), see History, and
          Pause learning from edits from the card&apos;s menu. Vizzy can read the rules too.
        </li>
      </UL>
    </>
  );
}

/** Decision learning (Work task 54): what Vizzy learns from the decisions it drafted where a team chose another option than its pick, and where the card is. */
function DecisionsLearned() {
  return (
    <>
      <H2 id="learned-decisions">{WORK_DECISION_CARD_TITLE}</H2>
      <P>
        When Vizzy drafts a decision and your team chooses another option than the one it picked, Vizzy learns from that, for this
        brand only. Nobody gives it a list of things to look for: it learns whatever the choices show, and keeps a rule only when at
        least {LOOP_RULES.learningPairs} decisions show it. Vizzy follows the rules when it picks an option in the next decision it
        drafts. They change its pick and its reason, never the question or the options, and a person still chooses.
      </P>
      <UL>
        <li>
          Vizzy learns once there are {LOOP_RULES.editsFloor.pairs} decisions where you overruled it, from{" "}
          {LOOP_RULES.editsFloor.days} different days, and again when {LOOP_RULES.newEdits} more arrive, at most once a week. Up to{" "}
          {LOOP_RULES.ruleItems} rules are kept. Decisions made before it was switched on count too.
        </li>
        <li>
          A decision where you took Vizzy&apos;s pick teaches nothing, and nor does one where Vizzy picked none. Only the decisions
          Vizzy drafts in this brand&apos;s chats teach it: a coding agent&apos;s never do.
        </li>
        <li>
          It reads the question, the options, its own pick and reason, what your team chose, and why. Why is optional: without it,
          Vizzy only sees which option you chose. When you overruled Vizzy and change the pick later, the new one counts. One
          changed back to Vizzy&apos;s pick teaches nothing, and nor does one changed in a coding agent&apos;s chat. A pick you
          first took from Vizzy and changed later isn&apos;t read.
        </li>
        <li>
          Everyone in the brand can read the rules, so Vizzy learns only from decisions on tasks everyone in the brand sees. With
          more than one brand, one on a task for the whole business or for another brand teaches it nothing. A task you move there
          later, or delete, teaches it nothing more. If a rule it already taught should go too, use Edit or Forget on the card.
        </li>
        <li>
          Before anything is learned, YouGrow takes out people&apos;s names, your team&apos;s too, and links, email addresses,
          handles, phone numbers and figures. The names on your brand map stay, whole. A rule that still holds another name, such as
          a supplier or a tool, is left out. It is a careful check, not a promise: read the rules on the card, and use Edit or
          Forget if one carries a detail it shouldn&apos;t.
        </li>
        <li>
          On about 1 day in 20 for each person, Vizzy picks without what it learned, so YouGrow can check that learning helps. Rules
          your team set with Edit or kept with {WORK_DECISION_KEEP} are always used, and so are all rules when{" "}
          <strong>Help check that learning works</strong> is off in <Open href="/admin/account/settings">Settings › General</Open>.
          If the rules read worse, a Go back card waits in <Open href="/admin/approvals">Review</Open>: Go back, or{" "}
          {WORK_DECISION_KEEP}.
        </li>
        <li>
          The rules show on a card of their own at the foot of <Open href="/admin/work">Work</Open>&apos;s Tasks page. Admins can
          Undo, Edit the rules (set by your team, so Vizzy leaves them alone), Forget (no rules, and never learn from those decisions
          again), see History, and Pause learning from decisions from the card&apos;s menu. Vizzy can read the rules too.
        </li>
      </UL>
    </>
  );
}
