import { H1, H2, Lead, P, Pairs, UL } from "@/components/developers/Doc";
import { isConsentRecordEnabled } from "@/lib/consent/flags";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { isPeopleNameEnabled } from "@/lib/audience/flags";
import { isListsVizzyEnabled } from "@/lib/lists/flags";
import { STALE_DAYS, STAGE_ROLE_LABEL, STAGE_ROLES } from "@/lib/lists/stages";
import { LIST_TEMPLATES } from "@/lib/lists/templates";
import { addedText, FREE_NOTICE, LIST_ERRORS, LIST_MESSAGES, LIST_PLAN, LIST_REVIEW, LIST_TIMELINE, LIST_WORDS, TEMPLATE_HINT } from "@/lib/lists/words";
import type { HelpBodyProps } from "@/lib/help/pages";
import { LIST_LIMITS } from "@/lib/types/list";
import { peopleArea } from "@/lib/nav/terms";

/**
 * /help/lists-and-boards, shown only while LISTS_ENABLED is on (piece E). Vizzy's drafts and
 * proposals show while LISTS_VIZZY_ENABLED is on too (`listsVizzy`); the How to drawer passes the
 * shell's answers. Every word the screens and messages show is quoted from src/lib/lists/words.ts,
 * so the page says what the screen says.
 */

const ROLE_MEANS: Record<(typeof STAGE_ROLES)[number], string> = {
  open: "Not begun yet, such as Invited or Lead",
  active: "Being worked on, such as Accepted or Trial order",
  won: "Done, such as Regular or Meeting booked",
  passed: "Stopped, such as Not now or Paused",
};

export default function ListsAndBoardsHelp({
  people = isPeopleNameEnabled(),
  listsVizzy = isListsVizzyEnabled(),
  consentRecord = isConsentRecordEnabled(),
}: HelpBodyProps = {}) {
  const area = peopleArea(people);
  const templates = LIST_TEMPLATES.filter((t) => t.key !== "blank");
  return (
    <article>
      <H1>Lists and boards</H1>
      <Lead>
        A list keeps a short set of people or companies in a process, each list with its own stages and its own fields: beta
        testers from Invited to Done, people you met at a show, or the cafés a bakery supplies, from Lead to Regular. Work it
        as a table or as a board by stage. Lists never send anything and never add marketing consent.
      </Lead>
      <Meta items={["About 5 minutes", "Admins make and change lists, everyone on the team sees them", "When people or companies move through stages"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Admin access to your brand, to make or change a list</li>
            <li>People or companies in {area}, or a sheet to paste</li>
          </>
        }
        unlocks={
          <>
            <li>A table and a board for each list, with how long each one has been in its stage</li>
            <li>On each person and company, the lists they are in and every move, on their history</li>
          </>
        }
      />

      <H2 id="make">Make a list</H2>
      <Steps>
        <li>
          Open <Open href="/admin/crm?tab=lists">{area}</Open> and choose the <strong>{LIST_WORDS.tab}</strong> tab.
        </li>
        <li>
          Press <strong>{LIST_WORDS.newList}</strong>. Under <strong>{LIST_WORDS.startFrom}</strong>, pick Blank or a starting
          point: {templates.map((t) => `${t.label} (${TEMPLATE_HINT[t.key]})`).join(", ")}.
        </li>
        <li>
          Give it a name and say what it is for. Choose whether it holds people or companies: that is{" "}
          {LIST_WORDS.fixedOnceMade}.
        </li>
        <li>
          Press <strong>{LIST_WORDS.makeList}</strong>.
        </li>
      </Steps>
      <P>
        For example, a bakery picks Wholesale accounts. Its list holds companies, with the stages Lead, Tasting booked, Trial
        order, Regular and Paused, and the fields Weekly order, Delivery day and Breads.
      </P>
      <P>
        <strong>{LIST_WORDS.investors}</strong> opens Set up for raising instead. {LIST_WORDS.investorsCard} See{" "}
        <Open href="/help/investors-and-funding">Investors and funding</Open>.
      </P>

      <H2 id="table">The table</H2>
      <P>
        Open a list and choose <strong>{LIST_WORDS.table}</strong>. Each row is one person or company, with its stage, the
        list&apos;s own fields and <strong>{LIST_WORDS.inStage}</strong>: how long it has been in its stage.
      </P>
      <UL>
        <li>
          The buttons above the table show <strong>{LIST_WORDS.all}</strong> and each stage, with how many are in it. Press one to
          see only that stage, newest in it first.
        </li>
        <li>
          <strong>{LIST_WORDS.findInList}</strong> finds someone in the list as you type, by a whole word of their name or
          email, and the rest of an address once one whole word is in, such as founder-test or jo@northfield.
        </li>
        <li>
          Press the {LIST_WORDS.stage}, {LIST_WORDS.inStage} or a field&apos;s heading to sort by it. A sorted table says &quot;
          {LIST_MESSAGES.sorted}&quot;
        </li>
        <li>
          Rows come {LIST_LIMITS.page} at a time. Press <strong>{LIST_WORDS.loadMore}</strong> for more.
        </li>
      </UL>

      <H2 id="board">The board</H2>
      <P>
        Choose <strong>{LIST_WORDS.board}</strong> to see one column per stage. {LIST_WORDS.boardGuide("person")}
      </P>
      <UL>
        <li>
          Each card says how long it has been in its stage. In a Not started or In play stage, a column says how many have sat
          there {STALE_DAYS} days or more, such as &quot;{LIST_WORDS.staleAny(3)}&quot;, and the list&apos;s card on the Lists tab
          names the stage: &quot;{LIST_WORDS.staleLine(3, "Follow up")}&quot;.
        </li>
        <li>
          If someone else moved a card while you had the board open, your move isn&apos;t saved and the board says &quot;
          {LIST_MESSAGES.stale}&quot; Move it again if you still want to.
        </li>
        <li>
          People in a stage you archived stay in the list, under <strong>{LIST_WORDS.noLongerInUse}</strong>, until you move them.
        </li>
      </UL>

      <H2 id="add">Add people or companies</H2>
      <P>
        On a list, press <strong>{LIST_WORDS.addPeople("person")}</strong> (or {LIST_WORDS.addPeople("company")}), pick the stage
        they start at, then choose how:
      </P>
      <Pairs
        head={["Tab", "What it adds"]}
        rows={[
          [LIST_WORDS.findTab, "Anyone you find by name or email as you type, matched as in this list's Find."],
          [
            LIST_WORDS.sourceTab,
            `Everyone in a ${LIST_WORDS.teamView.toLowerCase()} on ${area}, ${LIST_WORDS.group.toLowerCase()}, or everyone at ${LIST_WORDS.otherListStage.toLowerCase()}. ${LIST_MESSAGES.addCap}`,
          ],
          [LIST_WORDS.pasteTab, `${LIST_WORDS.pasteHint}`],
        ]}
      />
      <P>
        Once they are in, it says what it added, such as &quot;{addedText("person", 3, 1)}&quot;, and{" "}
        <strong>{LIST_WORDS.done}</strong> closes it.
      </P>
      <P>You can also add from where you are:</P>
      <UL>
        <li>
          On {area}, tick people, or filter the list, and press the button that adds them, such as{" "}
          <strong>{LIST_WORDS.addAll(12)}</strong>. A team view adds everyone it finds as it is saved, so with changes not saved
          it says &quot;{LIST_WORDS.saveViewFirst}&quot;
        </li>
        <li>
          On a person&apos;s or a company&apos;s page, under In lists, pick the list in <strong>{LIST_WORDS.addToList}</strong> and its
          stage, then press <strong>{LIST_WORDS.addToListShort}</strong>.
        </li>
        <li>
          New person has a <strong>{LIST_WORDS.listLabel}</strong> to pick, so someone you add by hand joins a list at once.
        </li>
        <li>
          <Open href="/help/paste-a-list">Paste a list</Open> can add the rows to a list too, once an admin adds the card.
        </li>
      </UL>
      <P>
        {LIST_MESSAGES.consent} Someone already in the list is never added twice. Each add is on the person&apos;s history: &quot;
        {LIST_TIMELINE.added("Beta testers", "Invited")}&quot;.
      </P>

      {consentRecord ? (
        <P>
          What each person agreed to is on their page, under <Open href="/help/your-audience#consent">Consent</Open>. Adding them to a
          list, moving them or taking them out never changes it.
        </P>
      ) : null}

      <H2 id="settings">List settings</H2>
      <P>
        On a list, choose <strong>{LIST_WORDS.settings}</strong> to change its name, what it is for, its stages and its fields.{" "}
        {LIST_MESSAGES.adminsOnly}
      </P>
      <UL>
        <li>
          <strong>{LIST_WORDS.stagesTitle}</strong> are the board&apos;s columns, in order. Each has a meaning, which the counts
          and Vizzy read:
        </li>
      </UL>
      <Pairs head={["Meaning", "For a stage that is"]} rows={STAGE_ROLES.map((r) => [STAGE_ROLE_LABEL[r], ROLE_MEANS[r]])} />
      <UL>
        <li>
          <strong>{LIST_WORDS.fieldsTitle}</strong>: {LIST_WORDS.fieldsHint}
        </li>
        <li>
          A stage or a field is archived, never deleted. {LIST_WORDS.settingsFoot}
        </li>
        <li>
          <strong>{LIST_WORDS.whoSees}</strong>: {LIST_WORDS.everyoneOnTeam}. Choosing {LIST_WORDS.onlySome.toLowerCase()} comes with
          list access, on Ultra.
        </li>
        <li>
          <strong>{LIST_WORDS.archive}</strong> takes it out of Lists with everyone still in it. Bring it back from{" "}
          <strong>Archived lists</strong> on the Lists tab.
        </li>
      </UL>

      <H2 id="person">On a person or a company</H2>
      <P>
        Their page shows <strong>{LIST_WORDS.inLists}</strong>: each list they are in, their stage and how long they have been
        in it. Admins can move them to another stage or press <strong>{LIST_WORDS.removeFromList}</strong>, then{" "}
        <strong>{LIST_WORDS.undo}</strong> if it was a mistake. A list that was archived still shows, marked{" "}
        <strong>{LIST_WORDS.archivedTag}</strong>, to read only: bring the list back to change it. {LIST_MESSAGES.neverSends}
      </P>
      <P>
        Their <Open href="/help/your-audience#timeline">timeline</Open> keeps each join, move and removal, such as &quot;
        {LIST_TIMELINE.moved("Accepted", "Beta testers")}&quot;. Their export lists the lists they are in, and erasing them takes
        them out of every list.
      </P>

      <H2 id="vizzy">Ask Vizzy</H2>
      <P>
        Vizzy reads your lists: how many are in each stage, how many have sat in a stage {STALE_DAYS} days or more, and the lists the
        person you are looking at is in, with only the fields Vizzy may read. It never sees a name or an address from a list.
      </P>
      {listsVizzy ? (
        <UL>
          <li>
            Ask it to set up a list, such as &quot;Make a list for the design partners we&apos;re talking to&quot;. It fills in
            New list or List settings for you, saying &quot;{LIST_WORDS.draftBanner}&quot;
          </li>
          <li>
            Ask it to add people, such as everyone who signed up to an idea. It makes one card, such as &quot;
            {LIST_REVIEW.addTitle(12, "person", "Beta testers", "Invited")}&quot;. Its <strong>{LIST_REVIEW.addAction}</strong> button
            opens the list with a box to check them: press <strong>{LIST_REVIEW.addButton(12, "person")}</strong> or{" "}
            <strong>{LIST_WORDS.dismiss}</strong>. Nobody is added until an admin presses Add. Closed the box? The top of the list
            says &quot;{LIST_REVIEW.waiting(12, "person", "Invited")}&quot; with <strong>{LIST_REVIEW.waitingAction}</strong>. The card
            also waits in <Open href="/help/review-and-approvals#what">Review</Open>, under {LIST_REVIEW.sectionAdd}.
          </li>
          <li>
            On a person&apos;s page, it can suggest a move: <strong>{LIST_WORDS.vizzySuggests}</strong> &quot;
            {LIST_WORDS.suggestionLine("Gave feedback", "Beta testers", "Active")}&quot; Press <strong>{LIST_WORDS.confirm}</strong>{" "}
            or <strong>{LIST_WORDS.dismiss}</strong>. A confirmed move can be undone for a day. It waits in Review too, under{" "}
            {LIST_REVIEW.sectionAdd}, as &quot;{LIST_REVIEW.moveTitle("Beta testers", "Gave feedback")}&quot;, where an admin can press{" "}
            <strong>{LIST_WORDS.dismiss}</strong>, or <strong>{LIST_REVIEW.moveAction}</strong> to confirm it. Their timeline shows the
            suggestion once, with what came of it, such as who dismissed it.
          </li>
          <li>Its drafts and cards wait 7 days. Only admins can act on them.</li>
        </UL>
      ) : null}

      <H2 id="limits">Limits</H2>
      <UL>
        <li>{LIST_PLAN.freeLine}</li>
        <li>
          At Free&apos;s limit, New list says: &quot;{FREE_NOTICE}&quot; See <Open href="/help/plan-and-usage">Plan and usage</Open>.
        </li>
        <li>{LIST_MESSAGES.ceiling}</li>
        <li>
          All of a brand&apos;s lists, archived ones too, are kept together in up to 200 KB: about 130 lists of a few stages and
          fields each, fewer when lists have many fields and options. Past that, New list and List settings say &quot;
          {LIST_MESSAGES.tooLargeTogether}&quot; Archiving a list, or bringing one back, is never refused for size.
        </li>
        <li>
          Up to {LIST_LIMITS.liveStages} stages and {LIST_LIMITS.liveFields} fields in use on a list.
        </li>
        <li>{LIST_MESSAGES.addCap}</li>
      </UL>

      <H2 id="history">History</H2>
      <P>
        Every save of a list&apos;s settings is kept in <Open href="/help/history-and-restore">Settings › History</Open>, under
        Lists. Restore an older version to put a list&apos;s name, stages and fields back as a new version, or bring back an
        archived list. A restore never changes who is in a list, their stages or their values.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>Your list is on the Lists tab, with how many it holds.</li>
        <li>The people you added show on the board, in the stage you picked.</li>
        <li>A person&apos;s page shows the list under In lists.</li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [LIST_MESSAGES.stale, "Someone moved a card meanwhile. Check the board and move it again if you still want to."],
          [LIST_MESSAGES.adminsOnly, "Ask an admin of your brand to make the change."],
          [FREE_NOTICE, "Archive a list you no longer use, or see Plan and usage. Your other lists keep working."],
          [LIST_MESSAGES.ceiling, "Archive a list you no longer use to make room."],
          [LIST_MESSAGES.tooLargeTogether, "Use fewer fields or options on the new list, or shorten long names and purposes on the lists you keep."],
          [LIST_MESSAGES.addCap, "Narrow the view, or add the rest from another view."],
          [LIST_ERRORS.list_changed!, "Check what changed, then make your change again."],
          [LIST_ERRORS.type_fixed!, "Archive the field and add a new one with the type you want."],
          [LIST_ERRORS.no_live_stage!, "Bring back a stage, or add one, before you save."],
          [LIST_ERRORS.archived_list!, "Bring the list back from Archived lists on the Lists tab."],
          [LIST_REVIEW.gone, "Nothing to do. Ask Vizzy again if you still want it."],
          [LIST_ERRORS.stage_gone!, "Dismiss the card, then ask Vizzy again, naming a stage in use."],
          [LIST_ERRORS.views_busy!, "Wait a minute, then add again."],
        ]}
      />

      <NextPage slug="lists-and-boards" />
    </article>
  );
}
