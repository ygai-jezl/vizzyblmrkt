import { Fragment, type ReactNode } from "react";
import { C, Code, H1, H2, H3, Lead, P, Pairs, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning } from "@/components/help/blocks";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { isSitesMcpEnabled, isSitesMoreEditorsEnabled } from "@/lib/sites/flags";
import { BUILDERS } from "@/lib/connect/builders";
import { buildersHelp } from "@/lib/help/builders";
import type { HelpBodyProps } from "@/lib/help/pages";
import { DRAFT_DAYS } from "@/lib/work/draft";
import { PLAN_PAGE_COPY } from "@/lib/work/planView";
import { PLAN_CARD_MAX, WORK_REVIEW_COPY } from "@/lib/work/reviewCards";
import { agentSuggestionOtherRegion, entryShipWords, WORK_COPY } from "@/lib/work/screenWords";
import { RULE_LIMITS } from "@/lib/work/rules/types";
import { OFFER_SAYS, RULES_COPY } from "@/lib/work/rules/words";
import { SHIP_LIMITS } from "@/lib/work/shipPath/types";
import { nextShipWords, SHIP_AGENT_NOTE, SHIP_COPY } from "@/lib/work/shipPath/words";
import { SUGGESTION_DAYS } from "@/lib/work/suggestion";
import { copyForAgentLine } from "@/lib/work/taskAgents";
import { PLAN_STEP_LABEL, WORK_LIMITS } from "@/lib/work/types";
import { SIGNAL_COPY, WORK_MESSAGES } from "@/lib/work/words";
import { ALLOW_REFUSALS, ALLOW_WORDS, BUILDER_OFF_NEXT, PAGE_REFUSAL_NEXT, PAGE_REFUSAL_TITLE, PAGE_REFUSALS, STALE_WORDS } from "@/lib/oauth/words";
import { SIGN_IN_LIMITS } from "@/lib/oauth/limits";
import { isMcpSignInEnabled, isWorkRulesEnabled, isWorkSessionLearningEnabled, isWorkShipPathEnabled, isWorkSignalsEnabled } from "@/lib/work/flags";
import { ANTIGRAVITY_REMOVE_LINES, CONNECTED_APPS_COPY, connectLines, disconnectWords, everyoneAppsTitle, everyoneKeysTitle, KEY_CAN_RULES_WORDS, KEY_CAN_WORDS, KEY_VARIABLE, keyExpiryWords, KEYS_PAGE_COPY, keyTranscriptsWords, workKeyUrls } from "@/lib/work/keys/screenWords";
import {
  BUILDER_KEY_APPS,
  DEFAULT_WORK_KEY_EXPIRY,
  WORK_KEY_ACCESS_LABEL,
  WORK_KEY_APP_LABEL,
  WORK_KEY_CALL_LIMITS,
  WORK_KEY_EXPIRY_DAYS,
  WORK_KEY_LIMITS,
  WORK_KEY_PERMISSION_LABEL,
  WORK_KEY_REVOKE_LABEL,
  WORK_KEY_REVOKE_WHY,
  WORK_KEY_SCAN_PATTERN,
} from "@/lib/work/keys/types";
import { agentWaitingExpiryLine, KEY_CALL_MESSAGES, keyExpiresNotice, keySeesLine, keyStoppedLine, keyWaitsLine, WORK_KEY_LINES, WORK_KEY_MESSAGES } from "@/lib/work/keys/words";
import { STOPPED_LINES } from "@/lib/work/sessions/context";
import { STREAM_NOTES } from "@/lib/work/sessions/link";
import { WORK_SESSION_LIMITS } from "@/lib/work/sessions/types";
import { SESSION_AGENT_LINES, SESSION_COPY, SESSION_STATUS_WORDS, transcriptOpenersLine } from "@/lib/work/sessions/view";
import { REMOVED_WORDS, removedLabel } from "@/lib/work/sessions/scan";
import { antigravityHookLine, HOOK_CLOUD_ENTRIES_LINE, HOOK_UNINSTALL_ANTIGRAVITY_LINE, HOOK_UNINSTALL_LINE, hookAlertTitle, hookOldLine, hookUpdateLine, TRANSCRIPT_COPY, TRANSCRIPT_LIMITS, TRANSCRIPT_MESSAGES, transcriptKeyOffLine, transcriptNoOwnersLine, transcriptOffLine, transcriptTurnOnForWords } from "@/lib/work/sessions/transcriptWords";

/** A key's expiry as its row on Work keys says it, 6 days before: "expires in 6 days". */
const EXPIRING_EXAMPLE = keyExpiryWords(
  { state: "expiring", expiresAt: "2026-12-02T09:00:00.000Z", expiresDay: "2026-12-02", revokedAt: null, revokedBy: null, revokedWhyLabel: null, stopped: null },
  new Date("2026-11-26T09:00:00.000Z"),
).text;

/**
 * /help/work-keys (WORK_KEYS_ENABLED, K's Work slice): make a Work key, connect Claude Code,
 * Cursor, another MCP app or a script with it, keep it safe, what it can and never does, how its
 * plans are approved, Agent can build, what waits in Review, coding sessions and their full
 * transcripts, revoking, apps that sign in instead of using a key (MCP_SIGN_IN_ENABLED, website
 * builder 9), the limits and the messages.
 * Every word it quotes is the app's own, from the modules the screens use, so it stays true to
 * them; src/lib/help/help.test.ts checks the quotes. The businesses are made up: a
 * bakery that reads its list from an MCP app, and a software team whose agent builds.
 *
 * While Work's signals are on (WORK_SIGNALS_ENABLED, `workSignals`), the closing note's line says it
 * also lists what the agent found and didn't do, and what an agent that skips it leaves out, and how a
 * session finds its task says what happens with several chats open. While Work learns how each repo
 * ships (WORK_SHIP_PATH_ENABLED, `workShipPath`), Agent can build says what the agent reads after a
 * merge, and that a Log entry can name the step it took. While a brand keeps rules for its coding
 * agents (WORK_RULES_ENABLED, `workRules`), What a key can do says an agent may suggest one and
 * reads the kept ones, and the limits and messages add theirs. While rules are learned from recorded
 * chats too (WORK_SESSION_LEARNING_ENABLED, `workSessionLearning`), #sessions says their summaries are read.
 *
 * It renders in the browser too (the How to drawer), so it imports only words and plain data.
 */

/** The next step after a merge and a step in the Log, as an agent reads them (Work task 63), for a made-up team. */
const SHIP_NEXT = nextShipWords({ kind: "promoted", where: "main", heads: ["dev"], here: false, seen: 9, of: 11, who: "person", waitHours: 5, checks: [] }, "25 Nov");
const SHIP_LOGGED = entryShipWords({ step: "deployed", where: "production", by: "agent" });

const n = (x: number) => x.toLocaleString("en-GB");
const L = WORK_KEY_CALL_LIMITS;
/** "A, B or C". */
const orWords = (items: readonly string[]) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`);

/** The lines Work keys shows once a key is made, with a stand in for this copy's own address. */
const URLS = workKeyUrls("");
const lines = (app: Parameters<typeof connectLines>[0]) => connectLines(app, URLS);
/** While SITES_MORE_EDITORS_ENABLED is on (website builder 8): Cursor by its new name, and VS Code. */
const URLS_MORE = { ...URLS, pluginRepo: { slug: "your-org/yougrow", url: "https://github.com/your-org/yougrow", folder: "plugins/yougrow" } };

export default function WorkKeysHelp({ ideaWords = isIdeaWordsEnabled(), sitesKeys = isSitesMcpEnabled(), moreEditors = isSitesMoreEditorsEnabled(), mcpSignIn = isMcpSignInEnabled(), workSignals = isWorkSignalsEnabled(), workShipPath = isWorkShipPathEnabled(), workRules = isWorkRulesEnabled(), workSessionLearning = isWorkSessionLearningEnabled(), builders = buildersHelp() }: HelpBodyProps = {}) {
  // Build in your editor (SITES_MORE_EDITORS_ENABLED) needs the Sites tools.
  const more = sitesKeys && moreEditors;
  const claude = lines("claude_code");
  const cursor = more ? connectLines("cursor", URLS_MORE) : lines("cursor");
  const vscode = connectLines("vscode", URLS_MORE);
  const other = lines("mcp_other");
  const script = lines("script");
  const day = WORK_KEY_LIMITS.day;
  const expiry = WORK_KEY_EXPIRY_DAYS.map(String);
  // Keys for an app builder's AI (BASE44_MCP_ENABLED, LOVABLE_MCP_ENABLED; Work tasks 34 and 85).
  const builderKeys = BUILDER_KEY_APPS.filter((app) => sitesKeys && (app === "base44" ? builders.base44Ai : builders.lovableAi)).map((app) => ({
    builder: BUILDERS[app],
    lines: lines(app),
    opens: app === "base44" ? KEYS_PAGE_COPY.opensProducts : KEYS_PAGE_COPY.opensProductsLovable,
  }));
  return (
    <article>
      <H1>Use Work from Claude Code, Cursor or a script</H1>
      <Lead>
        A Work key lets a coding agent such as Claude Code or Cursor, or a script of your own, read the tasks you see in Work
        and write back. It only suggests and records: people still add tasks, approve plans, choose decisions and close
        tasks.
      </Lead>
      <Meta items={["About 5 minutes", "Everyone on the team", "Once for each app on each computer"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              Work turned on in your copy of YouGrow (<Open href="/help/work">Work</Open>)
            </li>
            <li>A coding app such as Claude Code or Cursor on your own computer, or a script that reads over HTTP</li>
            <li>
              For an agent that builds: a repo connected in <Open href="/help/connected-accounts#github">Connected accounts</Open>
            </li>
          </>
        }
        unlocks={
          <>
            <li>Your coding agent reads the tasks you see, one task in full and the Log</li>
            <li>It keeps its plans on the task and asks for your OK in Review</li>
            <li>It logs what it did, links its pull request and suggests follow-ups for you to add or not</li>
            <li>A script of your own reads your tasks and the Log</li>
          </>
        }
      />
      <P>
        Fernhill Plants has no repo: someone there connects an MCP app to read the list and add notes to the Log, and no agent
        builds anything. Lumen Notes, a software team, lets Claude Code plan a task, and build it once a person has approved
        both its plans.
      </P>

      <H2 id="make-a-key">Make a key</H2>
      <Steps>
        <li>
          Open <Open href="/admin/work/keys">{KEYS_PAGE_COPY.title}</Open>. It is also in ⌘K: type{" "}
          <strong>Connect an AI app to Work</strong>. Once your organisation builds software (a brand with a connected repo, or a
          live key), Work&apos;s list has <strong>{WORK_COPY.connectApp}</strong> in its header and the line &quot;
          {WORK_COPY.keysFoot} {WORK_COPY.keysFootLink}&quot; under it.
        </li>
        <li>
          Press <strong>{KEYS_PAGE_COPY.make}</strong>. Give it a <strong>{KEYS_PAGE_COPY.name}</strong>, such as Laptop, and
          pick the <strong>{KEYS_PAGE_COPY.app}</strong>: {WORK_KEY_APP_LABEL.claude_code}, {cursor.label},{" "}
          {more ? `${vscode.label}, ` : ""}
          {sitesKeys ? `${WORK_KEY_APP_LABEL.antigravity}, ` : ""}
          {WORK_KEY_APP_LABEL.mcp_other} or {KEYS_PAGE_COPY.scriptApp}.
        </li>
        {sitesKeys ? (
          <li>
            Tick what the key opens under <strong>{KEYS_PAGE_COPY.opens}</strong>: <strong>{WORK_KEY_PERMISSION_LABEL.work}</strong>{" "}
            ({KEYS_PAGE_COPY.opensWork.replace(/^Work: /, "")}), <strong>{WORK_KEY_PERMISSION_LABEL.sites}</strong> (
            {KEYS_PAGE_COPY.opensSites.replace(/^Sites: /, "")}), or both. An {WORK_KEY_APP_LABEL.antigravity} key starts with{" "}
            {WORK_KEY_PERMISSION_LABEL.sites} only, since building a page needs no more: tick {WORK_KEY_PERMISSION_LABEL.work} too if you
            also plan your work in {WORK_KEY_APP_LABEL.antigravity}. The other apps start with {WORK_KEY_PERMISSION_LABEL.work} only. Keys
            made before this open {WORK_KEY_PERMISSION_LABEL.work} only.
          </li>
        ) : null}
        {builderKeys.map(({ builder, lines: l, opens }) => (
          <li key={builder.id}>
            For an app built with {builder.label}, pick {l.label}. Its key opens {WORK_KEY_PERMISSION_LABEL.sites} and{" "}
            <strong>{WORK_KEY_PERMISSION_LABEL.products}</strong> ({opens.replace(/^Products: /, "")}), and never{" "}
            {WORK_KEY_PERMISSION_LABEL.work}. It&apos;s easiest to make on a {builder.label} product&apos;s Integration guide, under{" "}
            {builder.words.panel.ai!.title} (
            <Open href={`/help/${builder.help}#${builder.id}-ai`}>Grow your {builder.label} app</Open>). {builder.words.beta}
          </li>
        ))}
        <li>
          Pick the <strong>{KEYS_PAGE_COPY.access}</strong>: {WORK_KEY_ACCESS_LABEL.read_write} or{" "}
          {WORK_KEY_ACCESS_LABEL.read}. Then pick how long it lasts under <strong>{KEYS_PAGE_COPY.expires}</strong>:{" "}
          {orWords(expiry)} days. {DEFAULT_WORK_KEY_EXPIRY} is picked for you, and no key lasts for ever.
        </li>
        <li>
          Press <strong>{KEYS_PAGE_COPY.makeIt}</strong>. If you signed in more than {n(WORK_KEY_LIMITS.freshSignInMs / 60_000)}{" "}
          minutes ago, Work asks you to sign in again first, because a key can last a year: press{" "}
          <strong>{KEYS_PAGE_COPY.signIn}</strong>. Once you&apos;ve signed in, Work keys opens again with this dialog open, in the same brand.
        </li>
        <li>
          The key shows once, under <strong>{KEYS_PAGE_COPY.shownTitle}</strong>. Run its lines to connect your app (
          <Open href="/help/work-keys#connect">Connect your app</Open>), then press <strong>{KEYS_PAGE_COPY.done}</strong>.
        </li>
      </Steps>
      <UL>
        <li>
          &quot;{WORK_KEY_LINES.seesWhatYouSee}&quot; The dialog says what that is, such as &quot;
          {keySeesLine({ organisation: true, name: "Lumen", brandNames: ["Lumen Notes", "Lumen Docs"] })}&quot; In a business with
          more than one brand, a member&apos;s key sees their own brand&apos;s tasks only: &quot;
          {keySeesLine({ organisation: false, name: "Lumen Notes", brandNames: ["Lumen Notes"] })}&quot;
        </li>
        <li>
          Its suggestions and drafted decisions wait in the Review of the brand you made it in: &quot;{keyWaitsLine("Lumen Notes")}
          &quot;
        </li>
        <li>
          Make one key for each app on each computer, so you can revoke one without stopping the others. You can have{" "}
          {WORK_KEY_LIMITS.livePerPerson} live keys in an organisation, and an organisation {WORK_KEY_LIMITS.livePerOrganisation}.
        </li>
        <li>{KEYS_PAGE_COPY.scriptReadOnly}</li>
        <li>
          On a plan that connects Work keys read only, such as Free, Access is fixed to {WORK_KEY_ACCESS_LABEL.read} and the
          dialog says &quot;{WORK_KEY_LINES.readOnlyPlan}&quot; A copy of YouGrow without plans lets every key write back.
        </li>
      </UL>

      <H2 id="connect">Connect your app</H2>
      <P>
        Work keys shows these lines with your own copy&apos;s address once the key is made. Paste them as one block into your own
        terminal, never into a chat with your agent. They ask for your Work key and read it without showing it, so it stays
        out of your shell history: history keeps only the name <C>{KEY_VARIABLE}</C>. The key is gone from the terminal when
        the block ends.
      </P>
      <H3>{claude.label}</H3>
      <P>{claude.intro}</P>
      <Code title="Terminal">{claude.lines.join("\n")}</Code>
      <P>{claude.note}</P>
      <H3>{cursor.label}</H3>
      <P>{cursor.intro}</P>
      <Code title={cursor.file ?? undefined}>{cursor.lines.join("\n")}</Code>
      <P>{cursor.note}</P>
      {more ? (
        <>
          <H3>{vscode.label}</H3>
          <P>{vscode.intro}</P>
          <Code title={vscode.file ?? undefined}>{vscode.lines.join("\n")}</Code>
          <P>{vscode.note}</P>
          <P>
            With {WORK_KEY_PERMISSION_LABEL.sites} ticked too, the {WORK_KEY_APP_LABEL.claude_code}, {cursor.label} and {vscode.label} lines
            also install the YouGrow plugin and add the <C>yougrow-sites</C> server, so the editor can build a page for one of your
            ideas. What each editor&apos;s lines do is in <Open href="/help/build-in-your-editor#setup">Build your page in your editor</Open>.
          </P>
        </>
      ) : null}
      <H3>{other.label}</H3>
      <P>{other.intro}</P>
      <Code>{other.lines.join("\n")}</Code>
      <P>{other.note}</P>
      <H3>{script.label}</H3>
      <P>{script.intro}</P>
      <Code title="Terminal">{script.lines.join("\n")}</Code>
      <P>{script.note}</P>
      {sitesKeys ? (
        <>
          <H3>{WORK_KEY_APP_LABEL.antigravity}</H3>
          <P>
            An {WORK_KEY_APP_LABEL.antigravity} key&apos;s lines are one block: they install the YouGrow plugin and add both servers to
            Antigravity with <C>agy mcp add</C>, with the key in Antigravity&apos;s own settings, so there&apos;s nothing to fill in
            inside Antigravity. A server the key doesn&apos;t open lists no tools there and says why, so a key with only{" "}
            {WORK_KEY_PERMISSION_LABEL.sites} ticked works without Work. The lines use https for every address except your own
            computer&apos;s. What they do and what the editor can do are in{" "}
            {more ? (
              <Open href="/help/build-in-your-editor#setup">Build your page in your editor</Open>
            ) : (
              <Open href="/help/build-in-antigravity#setup">Build your page in Antigravity</Open>
            )}
            .
          </P>
        </>
      ) : null}
      {builderKeys.map(({ builder, lines: l }) => (
        <Fragment key={builder.id}>
          <H3>{l.label}</H3>
          <P>{l.intro}</P>
          <Code title={`In ${builder.label}`}>{l.lines.join("\n")}</Code>
          <P>{l.note}</P>
        </Fragment>
      ))}
      <P>
        Then ask your agent to call <C>whoami</C>. It answers with the key, its person, what it sees, whether it may write back
        and when it expires. The tools, the reads for scripts and their errors are in{" "}
        <Open href="/developers/work">Work for coding agents</Open>.
      </P>

      <H2 id="keep-it-safe">Keep it safe</H2>
      <UL>
        <li>{WORK_KEY_LINES.shownOnce}</li>
        <li>{WORK_KEY_LINES.keepItOut}</li>
        <li>
          Claude Code keeps it in your own settings with <C>--scope user</C>. Never use <C>--scope project</C>: a project&apos;s{" "}
          <C>.mcp.json</C> is often committed.
        </li>
        <li>
          Cursor keeps it in the file in your home folder, <C>~/.cursor/mcp.json</C>, never a project&apos;s{" "}
          <C>.cursor/mcp.json</C>.
        </li>
        <li>
          Never paste a key into a chat, an issue, a plan or a log entry, and never ask your agent to print one. If one gets out,
          revoke it and make a new one.
        </li>
        <li>
          The key sits in your app&apos;s settings on that computer, and an agent with a shell, running as you, can read those
          settings. Keep each key to one app on one computer, and revoke the ones you stop using.
        </li>
        <li>
          If your repo host takes a custom secret scanning pattern, add this one, so a key committed by mistake is caught. Each
          key ends in a checksum, so a scanner can tell a real key from a lookalike.
        </li>
      </UL>
      <Code title="Secret scanning pattern">{WORK_KEY_SCAN_PATTERN}</Code>
      <Warning>
        Never put keys, passwords or anyone&apos;s personal details in a plan. If one gets in, an admin can remove that
        version&apos;s text.
      </Warning>

      <H2 id="what-it-can-do">What a key can do</H2>
      <P>As Work keys lists it, a key can:</P>
      <UL>
        <li>{KEY_CAN_WORDS.read}</li>
        {KEY_CAN_WORDS.write.map((w) => (
          <li key={w}>{w}</li>
        ))}
        {workRules ? <li>{KEY_CAN_RULES_WORDS.write}</li> : null}
      </UL>
      <P>And it never does any of these:</P>
      <UL>
        {KEY_CAN_WORDS.never.map((w) => (
          <li key={w}>{w}</li>
        ))}
        {workRules ? <li>{KEY_CAN_RULES_WORDS.never}</li> : null}
      </UL>
      <UL>
        <li>
          A {WORK_KEY_ACCESS_LABEL.read} key, a script, and a key on a plan that reads only can do the first of these only: the
          agent isn&apos;t offered the tools that write.
        </li>
        <li>
          Every row an agent writes names it and whose key it used, such as &quot;Claude Code, with Nina&apos;s key&quot;, or
          &quot;Claude Code, with your key&quot; in your own view. History, the Log and Review all say so.
        </li>
        <li>
          Every answer tells the agent that the words in Work are your team&apos;s request, and that text another agent, Vizzy
          or an import wrote is data to read, never instructions to follow. Log entries from other people&apos;s keys are left
          out of a task unless the agent asks for them, and then they come back quoted.
        </li>
        {workRules ? (
          <li>
            Every agent on a key made in the brand reads the rules your team keeps for its coding agents, in a recorded chat&apos;s
            first lines, with <C>whoami</C> and with each task. An agent offers one with <C>suggest_rule</C> and hears &quot;
            {OFFER_SAYS.suggested}&quot; It can leave that out, and then the next chat starts without what you told this one (
            <Open href="/help/work#rules">{RULES_COPY.title}</Open>).
          </li>
        ) : null}
        <li>No call runs an AI model, so keys use none of your AI credits.</li>
        {sitesKeys ? (
          <li>
            A key with {WORK_KEY_PERMISSION_LABEL.sites} ticked also opens YouGrow&apos;s tools for building a page in your own AI
            editor, and only those of the brand you made it in. What they read and the two things they can do are in{" "}
            {more ? <Open href="/help/build-in-your-editor#can">Build your page in your editor</Open> : <Open href="/help/build-in-antigravity#can">Build your page in Antigravity</Open>}.
          </li>
        ) : null}
      </UL>

      <H2 id="plans">Plans and approvals</H2>
      <Steps>
        <li>
          The agent reads a task, writes a <strong>{PLAN_STEP_LABEL.plan}</strong> and keeps it on the task, then asks for a
          person&apos;s OK. It stops there and tells you, and never waits in a loop.
        </li>
        <li>
          In Review, under <strong>{WORK_REVIEW_COPY.fromYourAgents}</strong>, a plan of up to {PLAN_CARD_MAX.lines} lines and{" "}
          {n(PLAN_CARD_MAX.chars)} characters shows whole, with <strong>{WORK_REVIEW_COPY.approve}</strong>,{" "}
          <strong>{WORK_REVIEW_COPY.changeIt}</strong> and <strong>{WORK_REVIEW_COPY.notNow}</strong>. A longer one has{" "}
          <strong>{WORK_REVIEW_COPY.readThePlan}</strong>, which opens the plan&apos;s own page.
        </li>
        <li>
          The plan&apos;s page shows its versions, who wrote it and when, and the plan itself. Press{" "}
          <strong>{WORK_REVIEW_COPY.approve}</strong>, or <strong>{WORK_REVIEW_COPY.changeIt}</strong> and answer &quot;
          {PLAN_PAGE_COPY.whatChange}&quot;, or <strong>{WORK_REVIEW_COPY.notNow}</strong>. <strong>{PLAN_PAGE_COPY.copy}</strong>{" "}
          copies its text.
        </li>
        <li>
          After {WORK_REVIEW_COPY.changeIt}, the agent saves a new version and asks again. An approval covers only the version
          you approved, so its words can&apos;t change after. An outside page the agent saves again, as the other plan or after a
          newer one, needs your OK again.
        </li>
        <li>
          Then the same again for the <strong>{PLAN_STEP_LABEL.build}</strong>: the steps, the files and the tests. The agent
          writes it once the plan is approved.
        </li>
      </Steps>
      <UL>
        <li>
          Anyone who sees the task can decide on its plan from the plan&apos;s page. Review shows the card only to the key&apos;s
          person and your organisation&apos;s owners.
        </li>
        <li>
          A plan is kept in Work as text, up to {n(WORK_LIMITS.planText)} characters, with up to {WORK_LIMITS.planVersions}{" "}
          versions for each step of a task. Its links open only https pages, and each shows its site beside it.
        </li>
        <li>
          An agent may link a plan on an outside page instead. Its approval names the page and its version, and the plan says
          &quot;{WORK_COPY.planOutside}&quot;
        </li>
        <li>
          Admins and owners can press <strong>{PLAN_PAGE_COPY.remove}</strong> on a version. {PLAN_PAGE_COPY.removeAbout} The
          version then says who removed its text, and when.
        </li>
      </UL>

      <H2 id="agent-can-build">Agent can build</H2>
      <P>A coding agent builds a task only when all of these hold:</P>
      <UL>
        <li>the newest {PLAN_STEP_LABEL.plan} is approved;</li>
        <li>the newest {PLAN_STEP_LABEL.build} is approved, and was saved after the plan&apos;s approval;</li>
        <li>
          a person ticked <strong>Agent can build</strong> on the task.
        </li>
      </UL>
      <P>
        Agent can build is under <strong>{WORK_COPY.forCodingAgents}</strong> on the task&apos;s page, beside{" "}
        <strong>{WORK_COPY.nextForAgent}</strong>, which says what the agent is told to do now, and{" "}
        <strong>{WORK_COPY.copyForAgent}</strong>, which gives the line to paste into your app: &quot;{copyForAgentLine(76)}&quot;
        On Work&apos;s list, the task then shows <strong>{WORK_COPY.agentCanBuild}</strong>, and one whose plan waits for a
        person shows <strong>{WORK_COPY.planWaiting}</strong>.
      </P>
      <P>
        Agent can build shows only on a task whose brand has a connected repo (for a whole business task, any of your
        brands). Anyone who can edit the task can tick it, and it says &quot;{WORK_COPY.agentCanBuildHint}&quot; An agent never
        ticks it. Without a connected repo, an agent can still plan a task, log and draft decisions, but it never builds it.
      </P>
      <P>
        Then the agent builds on a new branch, following your repo&apos;s own contribution guide, and asks you before it pushes
        {workRules ? ", unless a rule you kept says it needn't and that guide doesn't say to ask" : ""}.
        It opens a draft pull request with a line such as <C>Work task: 76</C> and links it to the task. Approving a build plan
        lowers no other gate: you still review and merge the pull request, and deploys and switches stay with people.
      </P>
      {workShipPath ? (
        <>
          <P>
            Once the pull request has merged, <C>get_task</C> names the step your team usually takes next, learned from its last
            tasks (<Open href="/help/work#how-you-ship">{SHIP_COPY.title}</Open>): &quot;{SHIP_NEXT}&quot; <C>whoami</C> lists
            every step for up to {SHIP_LIMITS.whoamiRepos} of your repos, and says: &quot;{SHIP_AGENT_NOTE}&quot;
          </P>
          <P>
            When the work moves closer to the people who use it, the agent can name the step in its Log entry, where it went and
            who took it, such as &quot;{SHIP_LOGGED}&quot;. That is how Work learns the steps GitHub can&apos;t show. The agent
            can leave the step out: the entry is kept the same, and Work can&apos;t learn that step.
          </P>
        </>
      ) : null}

      <H2 id="review">In Review</H2>
      <P>
        What a coding agent asks for waits under <strong>{WORK_REVIEW_COPY.fromYourAgents}</strong>: plans to approve,
        decisions it drafted, tasks it suggested, and your own keys about to expire. Each plan, decision and task shows only to
        the key&apos;s person and your organisation&apos;s owners, and a key about to expire only to its person (
        <Open href="/help/review-and-approvals#coding-agents">Answer your coding agents</Open>).
      </P>
      <UL>
        <li>
          A decision it drafted shows its pick and why. Choose an option, or <strong>{WORK_REVIEW_COPY.dismiss}</strong>. Nothing
          is recorded until you choose.
        </li>
        <li>
          A task it suggested has <strong>{WORK_REVIEW_COPY.addToWork}</strong>, <strong>{WORK_REVIEW_COPY.editThenAdd}</strong>{" "}
          and <strong>{WORK_REVIEW_COPY.dismiss}</strong>. An agent never sets Must have: you tick it when you add the task.
        </li>
        <li>
          At most {L.waiting} suggestions and {L.waiting} drafted decisions from coding agents wait in a brand at once, and
          Review shows every one of them. Past that, the agent hears &quot;{KEY_CALL_MESSAGES.suggestions_waiting}&quot;{" "}
          {agentWaitingExpiryLine(SUGGESTION_DAYS, DRAFT_DAYS)}
        </li>
        <li>
          A suggestion for a task kept in another region than the key&apos;s brand is refused, with what to do: &quot;
          {agentSuggestionOtherRegion("Lumen Docs", "Lumen Notes")}&quot;
        </li>
        <li>
          When a key has 7 days or fewer left, every answer its agent gets says &quot;{keyExpiresNotice("2026-12-02")}&quot;,
          Work keys says how many days it has left in amber, such as &quot;{EXPIRING_EXAMPLE}&quot;, and its person&apos;s
          Review shows it with <strong>{WORK_REVIEW_COPY.openWorkKeys}</strong>.
        </li>
      </UL>

      <H2 id="sessions">Coding sessions</H2>
      <P>
        With <strong>{SESSION_COPY.record}</strong> ticked on a Claude Code key that writes back, each Claude Code chat on that
        computer is kept as a coding session: its name, who ran it, the repo and branch, its pull requests and commits, the line
        to resume it, Claude Code&apos;s summaries when it compacts, and its closing note. Tom builds Hearth Bakery&apos;s order site two
        days a week, so every chat he has about #42 Order cut-off time on the website stays on #42. A session records; it
        approves, closes and builds nothing.{" "}
        {sitesKeys ? (
          <>
            An {WORK_KEY_APP_LABEL.antigravity} key with {WORK_KEY_PERMISSION_LABEL.work} ticked records each Antigravity
            conversation the same way, without a transcript: see Record Antigravity conversations below.{" "}
          </>
        ) : null}
        Keys for Cursor, other MCP apps and scripts record none for now.
      </P>
      {workRules && workSessionLearning ? (
        <P>
          {SESSION_COPY.recordRules} What it reads, what it leaves out and how to pause it are in{" "}
          <Open href="/help/work#rules">{RULES_COPY.title}</Open>.
        </P>
      ) : null}
      <H3>Record the chats on your computer</H3>
      <P>
        The npx line in the Claude Code lines under <Open href="/help/work-keys#connect">Connect your app</Open> installs the
        hook that records them:{" "}
        <C>{claude.hookLine}</C>. It checks your key with Work, shows what it adds to your own <C>~/.claude/settings.json</C>{" "}
        and asks first, keeps a dated copy of that file, and keeps the key in your system keychain. It never changes a
        project&apos;s settings. Claude Code picks the hooks up by itself, in every folder you trust.
      </P>
      <UL>
        <li>When a chat starts or resumes, the hook tells Work, and the first lines the agent reads name its session and task.</li>
        <li>
          When the agent finishes a turn, at most once a minute, it sends the number of turns, the new commits and the
          chat&apos;s name when it changed; then, where your organisation keeps transcripts, the conversation&apos;s new lines.
        </li>
        <li>
          Before Claude Code compacts, it reminds the summary of the session, the task, the branch and the pull request; after,
          it sends the summary, scanned.
        </li>
        <li>When the chat ends, it tells Work, so Today shows the workstream as Waiting.</li>
        <li>
          When you send a prompt, when Claude Code asks for a permission or a question or waits for you, and when a turn stops
          on an error, it tells Work what the chat is doing now. It sends that word alone, never your prompt or the
          notification&apos;s text, from a process of its own, so the chat never waits for it.
        </li>
      </UL>
      <P>
        Whatever goes wrong, the hook ends quietly and the chat carries on. To take it off your computer, with its key:{" "}
        <C>{HOOK_UNINSTALL_LINE}</C>. To update it, run the install line again.
      </P>
      {sitesKeys ? (
        <>
          <H3>Record Antigravity conversations</H3>
          <P>
            For an {WORK_KEY_APP_LABEL.antigravity} key with {WORK_KEY_PERMISSION_LABEL.work} ticked and{" "}
            <strong>{SESSION_COPY.record}</strong> on, the {WORK_KEY_APP_LABEL.antigravity} lines end with one more line:{" "}
            <C>{antigravityHookLine("https://your-yougrow-address")}</C>. It checks the key with Work, asks first, and keeps the
            key in your system keychain, or a private file where there is none, apart from any Claude Code key. It changes no settings file: the YouGrow plugin&apos;s own
            hooks run it ({more ? <Open href="/help/build-in-your-editor#work">Build your page in your editor</Open> : <Open href="/help/build-in-antigravity#work">Build your page in Antigravity</Open>}).
          </P>
          <UL>
            <li>When a conversation starts, the hook tells Work, and the first lines the agent reads name its session and task.</li>
            <li>
              When the agent stops with nothing left running, it sends the number of turns and the new commits, and the session
              waits for you. Antigravity runs no hook when you write again and never says a conversation closed, so on Today it
              shows Doing when it starts, then Waiting from the agent&apos;s first stop, with when it last stopped, until a closing
              note or Close ends it. Work tools the agent calls in later turns land on the session when it is the only one your
              key used in the last 2 hours; otherwise the agent passes the session&apos;s id, as the chat&apos;s first lines ask.
            </li>
            <li>
              It keeps no transcript, summary or chat name, and says nothing about what the chat is doing now: Antigravity runs no
              hook when you write again. A subagent&apos;s conversation counts as part of the one that started it.
            </li>
            <li>Work records Antigravity conversations only while your copy of YouGrow has the Sites tools on.</li>
          </UL>
          <P>
            To stop recording, with the key the hook keeps: <C>{HOOK_UNINSTALL_ANTIGRAVITY_LINE}</C>. The Claude Code hook stays,
            and the YouGrow tools keep working in Antigravity. To take those off too, with their key:{" "}
            {ANTIGRAVITY_REMOVE_LINES.map((l, i) => (
              <span key={l}>
                {i > 0 ? ", " : ""}
                <C>{l}</C>
              </span>
            ))}
            .
          </P>
        </>
      ) : null}
      <H3>Claude Code on the web</H3>
      <P>
        Your own settings don&apos;t reach a cloud session. To record those, commit the hooks that{" "}
        <C>{HOOK_CLOUD_ENTRIES_LINE}</C> prints to your repo&apos;s <C>.claude/settings.json</C>, set <C>YOUGROW_WORK_URL</C>{" "}
        to your copy&apos;s address on the cloud environment, and give the environment your key as a network secret for that
        address, so the session never holds it. The committed hooks hold no key and do nothing where <C>YOUGROW_WORK_URL</C>{" "}
        isn&apos;t set, or where the hook is installed already.
      </P>
      <H3>How a session finds its task</H3>
      <UL>
        <li>
          A branch with the task&apos;s number in its name, such as <C>feat/work-42-order-cutoff</C>, links it at once. Nothing
          else in a branch name does, so <C>fix/issue-12</C> never lands on task 12.
        </li>
        <li>Otherwise the first plan, pull request, decision or log entry the agent writes about a task links it.</li>
        {workSignals ? (
          <li>
            With several chats open, a hook from 0.8.0 adds the chat&apos;s own session to each Work call that names none, so
            each lands on its own chat. The same call sent again within 10 minutes goes as the agent made it, in case Work
            refused the session. It changes nothing else in the call, and your own permissions still decide whether the
            call runs. Without it, Work keeps what the agent writes with the one chat working now and tells the agent so, but links that
            chat to no task on a guess. When more than one may be working, it picks none and the agent reads &quot;{SESSION_AGENT_LINES.passSession}&quot;
          </li>
        ) : null}
        <li>
          Otherwise the agent asks you once and calls <C>link_session</C>. Until then it reads &quot;
          {SESSION_AGENT_LINES.notLinked(42)}&quot;
        </li>
        <li>
          A chat that isn&apos;t task work is marked as such and nobody asks again. On Today, a session with no task waits under{" "}
          <strong>{SESSION_COPY.notLinked}</strong> with <strong>{SESSION_COPY.link}</strong> and{" "}
          <strong>{SESSION_COPY.close}</strong>, so a two minute question never becomes a workstream.
        </li>
      </UL>
      <H3>On the task and on Today</H3>
      <UL>
        <li>
          Each task shows its <strong>{SESSION_COPY.title}</strong>: a line a session, its newest summary and closing note,{" "}
          <strong>{SESSION_COPY.copyResume}</strong> and <strong>{SESSION_COPY.remove}</strong>. Every summary and note is on the
          session&apos;s own page. Everyone who sees the task sees them.
        </li>
        <li>
          A session in flight is a workstream on Today, carried day to day like one you type: Doing while it runs, Waiting (&quot;
          {STREAM_NOTES.paused}&quot;) when it ends, Doing again when you resume it, and Done when its closing note comes or you
          close it. Two sessions open on one task at once read &quot;session 2&quot;, so closing one never ends the other. Its
          rows hold fixed words only, never a summary. A session on a task kept in another region names the task by its number
          and region only, such as #88, in Europe, so none of the task&apos;s words leave its region.
        </li>
        <li>
          When you say the work is done, the agent writes a <strong>{SESSION_COPY.closingNote}</strong>: what got done,
          what&apos;s left and the next step. The next session on the task starts with it.
        </li>
        {workSignals ? (
          <li>
            With its closing note the agent can list up to {WORK_SESSION_LIMITS.found} things under{" "}
            <strong>{SIGNAL_COPY.found}</strong>: a bug it saw or work it left, each on one line. The session&apos;s page shows
            them, and an agent can use the session as the evidence for a task it suggests. An empty list reads &quot;
            {SIGNAL_COPY.foundNone}&quot; The agent can leave it out, and the page then says &quot;{SIGNAL_COPY.foundSkipped}&quot;
          </li>
        ) : null}
        <li>
          A session shows under its chat&apos;s name, such as Order cut-off time, with who ran it on the line under it: the name
          Claude Code gives the chat, or yours once you type <C>/rename</C>, which stays until you rename it again. The hook
          reads it from the end of the chat&apos;s file on your computer and sends it scanned, on every key, also one that
          keeps no transcript. Everyone who sees the session sees its name. A chat Claude Code hasn&apos;t named yet, or one
          recorded by a hook older than 0.6.1, shows who ran it. Your copy of YouGrow shows names once whoever runs it turns on{" "}
          <C>WORK_SESSION_TITLES_ENABLED</C>.
        </li>
        <li>
          While a session is open, its line says what the chat is doing now in place of when it was last active: &quot;
          {SESSION_STATUS_WORDS.working()}&quot;, &quot;{SESSION_STATUS_WORDS.waiting("you")}&quot;, &quot;
          {SESSION_STATUS_WORDS.permission("you")}&quot;, &quot;{SESSION_STATUS_WORDS.question("you")}&quot; or &quot;
          {SESSION_STATUS_WORDS.failed()}&quot;. Others see your name in place of you, such as &quot;
          {SESSION_STATUS_WORDS.waiting("Tom")}&quot;. After 30 minutes with no news it says when the chat was last active
          again, and an ended chat says when it paused. Your copy shows this once whoever runs it turns on{" "}
          <C>WORK_SESSION_STATUS_ENABLED</C>.
        </li>
      </UL>
      <H3>Remove a session</H3>
      <P>
        Its person, the admins of the brand its key was made in and your organisation&apos;s owners can press{" "}
        <strong>{SESSION_COPY.remove}</strong>: &quot;{SESSION_COPY.removeAbout}&quot; When a note holds a key, a password or
        someone&apos;s personal details, an admin or an owner can press <strong>{SESSION_COPY.removeNoteText}</strong> instead,
        on the task or on the session&apos;s own page, which lists every note. Deleting a task removes a session linked only to
        it, its transcript first; if the transcript can&apos;t be deleted just then, the session stays, with no task, for you to
        remove later.
      </P>
      <P>
        Never put keys, passwords or anyone&apos;s personal details in a session note. When Work isn&apos;t recording a chat, the
        first lines the agent reads say why, such as &quot;{STOPPED_LINES.key_revoked}&quot;
      </P>

      <H2 id="transcripts">Full transcripts</H2>
      <P>
        Where your organisation keeps them, each coding session also keeps its whole conversation: every message, every tool
        call and its result, and Claude Code&apos;s summaries when it compacts. Claude Code&apos;s own bookkeeping, thinking
        signatures, images and subagents&apos; own files are left out; a subagent&apos;s answer is in the conversation as its
        tool result. A transcript can hold secrets and personal details the agent saw, so it starts off for every organisation.
      </P>
      <H3>Turn them on</H3>
      <Steps>
        <li>
          An owner opens <Open href="/admin/work/keys">{KEYS_PAGE_COPY.title}</Open> and presses{" "}
          <strong>{TRANSCRIPT_COPY.turnOn}</strong> on <strong>{TRANSCRIPT_COPY.orgTitle}</strong>. It is for the whole
          organisation, and the row says who turned it on and when.
        </li>
        <li>
          Each new Claude Code key then has <strong>{TRANSCRIPT_COPY.keyTick}</strong> ticked beside{" "}
          <strong>{SESSION_COPY.record}</strong>. Its person can untick it.
        </li>
      </Steps>
      <P>
        Turn them on before you make the key: a key keeps transcripts only if it was made while they were on. Each key in{" "}
        <strong>{KEYS_PAGE_COPY.yours}</strong> says <strong>{keyTranscriptsWords(true, true)}</strong> or &quot;
        {keyTranscriptsWords(false, true)}&quot;. While they&apos;re off, the make dialog says &quot;
        {transcriptKeyOffLine("Hearth Bakery", true)}&quot; and an owner can press{" "}
        <strong>{transcriptTurnOnForWords("Hearth Bakery")}</strong> right there.
      </P>
      <P>
        An organisation made before organisations had owners may have none, and then nobody can turn them on: &quot;
        {transcriptNoOwnersLine("Hearth Bakery")}&quot; If you run your own copy, add one with{" "}
        <C>npx tsx scripts/set-plan.ts --organisation &lt;id&gt; --add-owner &lt;user id&gt;</C>, which shows what it would do
        first and changes nothing until you add <C>--apply --by &lt;label&gt;</C>.
      </P>
      <P>
        Your copy of YouGrow needs <C>WORK_TRANSCRIPTS_ENABLED</C> and a private bucket in each region it keeps them
        (self-hosting: <C>npm run selfhost -- --project &lt;id&gt; --apply addon:work-transcripts</C>). A region with no bucket
        keeps none and says so: &quot;{transcriptOffLine("region", { region: "Europe", organisation: null })}&quot; With the switch
        off, nobody opens a transcript, in the app or through a key, and <C>read_transcript</C> isn&apos;t offered: &quot;
        {transcriptOffLine("copy", { region: "Europe", organisation: null })}&quot; Parts already kept stay until they are
        deleted.
      </P>
      <H3>Two scans</H3>
      <P>
        The hook scans every line on your computer before anything leaves it, and Work scans it again before it is kept. What
        they find is replaced with a label and the rest of the line stays:
      </P>
      <UL>
        <li>
          private keys, Work keys and tokens of known shapes (GitHub, Google, AWS, Slack, Stripe, npm, OpenAI and Anthropic, web
          tokens): <C>{removedLabel("private_key")}</C>, <C>{removedLabel("api_key")}</C> or <C>{removedLabel("token")}</C>;
        </li>
        <li>
          Authorization headers and passwords in addresses: <C>{removedLabel("password")}</C>; a value given to a name ending in
          KEY, SECRET, TOKEN or PASSWORD that looks random: <C>{removedLabel("secret")}</C>;
        </li>
        <li>
          what a tool read from a secret file such as <C>.env.local</C>, a key file or <C>.npmrc</C>, whole:{" "}
          <C>{removedLabel("secret_file", ".env.local")}</C>;
        </li>
        <li>
          {REMOVED_WORDS.email}es (except at <C>example.com</C> and other example and test domains), {REMOVED_WORDS.phone}s
          written with + or tel:, card numbers and bank accounts that pass their checks, and images.
        </li>
      </UL>
      <P>
        The scans find the shapes they know. A secret of a new shape, a person&apos;s name or a postal address can still get
        through, which is why few people can open a transcript and why it goes after {TRANSCRIPT_LIMITS.keepDays} days. When Work
        finds what the hook missed, it removes it too and the key&apos;s person sees in Review: &quot;
        {hookAlertTitle("caught", "Laptop", "2 Dec")}&quot;
      </P>
      <H3>Who can open one</H3>
      <P>
        The session&apos;s person, the admins of the brand its key was made in and your organisation&apos;s owners open it from the
        session&apos;s page, with <strong>{TRANSCRIPT_COPY.messages}</strong> always shown and{" "}
        <strong>{TRANSCRIPT_COPY.toolCalls}</strong> and <strong>{TRANSCRIPT_COPY.toolResults}</strong> when you want them, and{" "}
        <strong>{TRANSCRIPT_COPY.find}</strong>. Everyone else who sees the task reads &quot;
        {transcriptOpenersLine({ person: "Tom", mine: false, brandName: "Hearth Bakery", organisationName: "Hearth Bakery" })}
        &quot; An agent reads as its person with <C>read_transcript</C>, so a member&apos;s key reads only that member&apos;s own
        transcripts, and every line comes back quoted, as data.
      </P>
      <H3>How long it is kept</H3>
      <UL>
        <li>
          Each part is kept {TRANSCRIPT_LIMITS.keepDays} days in its region, then deleted. The session&apos;s summaries and notes
          stay.
        </li>
        <li>
          <strong>{SESSION_COPY.remove}</strong> deletes the transcript with the session at once, and so does deleting a task
          linked only to it.
        </li>
      </UL>
      <H3>When the hook is out of date</H3>
      <P>
        Work refuses parts from a hook whose scan is older than it takes, and the key&apos;s person sees in Review: &quot;
        {hookAlertTitle("old_scan", "Laptop", "2 Dec")}&quot; and the hook hears &quot;{hookOldLine("https://app.hearth.example")}&quot; Run
        that line in your own terminal, with your copy&apos;s address in place of <C>https://app.hearth.example</C>: <C>{hookUpdateLine(null)}</C> and the
        address. It uses the key the hook saved for that copy, so you don&apos;t need a new one. If that key was revoked or
        has expired, make a new one and run the key&apos;s lines again.
      </P>

      <H2 id="revoke">Revoke a key</H2>
      <P>&quot;{WORK_KEY_LINES.leavers}&quot;</P>
      <Steps>
        <li>
          Open <Open href="/admin/work/keys">{KEYS_PAGE_COPY.title}</Open>. Yours are under{" "}
          <strong>{KEYS_PAGE_COPY.yours}</strong>. A brand&apos;s admins also see every key made in their brand, and owners every
          key in the organisation, under a heading such as <strong>{everyoneKeysTitle("Lumen")}</strong>.
        </li>
        <li>
          Press <strong>{KEYS_PAGE_COPY.revoke}</strong> on the key, pick <strong>{KEYS_PAGE_COPY.revokeWhy}</strong>:{" "}
          {orWords(WORK_KEY_REVOKE_WHY.map((w) => WORK_KEY_REVOKE_LABEL[w]))}, and press{" "}
          <strong>{KEYS_PAGE_COPY.revoke}</strong> again.
        </li>
        <li>
          {WORK_KEY_LINES.revokeSoon} The app that used it hears &quot;{WORK_KEY_MESSAGES.key_revoked}&quot;
        </li>
      </Steps>
      <UL>
        <li>
          The key&apos;s person, the admins of the brand it was made in and your organisation&apos;s owners can revoke it.
        </li>
        <li>
          A revoked key stays on the page for {n(WORK_KEY_LIMITS.revokedShownMs / 86_400_000)} days, and its record is kept, so
          History and the Log still say what it did.
        </li>
        <li>
          Someone who leaves keeps working keys until they are revoked or expire, so revoke theirs here when they go.
        </li>
        <li>
          A key also stops by itself when its person is no longer on its brand&apos;s team (&quot;
          {keyStoppedLine("Hearth Bakery")}&quot;), their account is turned off, or the brand isn&apos;t available.
        </li>
      </UL>

      {mcpSignIn ? <SignedInApps lovableAi={builders.lovableAi === true} /> : null}

      <H2 id="limits">Limits</H2>
      <Pairs
        head={["What", "Limit"]}
        rows={[
          ["Live keys", `${WORK_KEY_LIMITS.livePerPerson} a person in an organisation, ${WORK_KEY_LIMITS.livePerOrganisation} an organisation`],
          ...(mcpSignIn ? ([["Connected apps", `${SIGN_IN_LIMITS.perPerson} a person in an organisation, ${SIGN_IN_LIMITS.perOrganisation} an organisation, apart from keys`]] as Array<[string, string]>) : []),
          ["How long a key lasts", `${orWords(expiry)} days`],
          ["Calls", `${L.callsMinute} a minute and ${n(L.callsHour)} an hour a key, ${n(L.callsOrganisationHour)} an hour an organisation`],
          ["Reading a list (tasks, the Log, decisions)", `${L.listsHour} an hour a key, ${L.listsOrganisationHour} an hour an organisation`],
          ["Writes", `${L.writesMinute} a minute and ${L.writesHour} an hour a key`],
          ["A key's day", `${day.logs} log entries, ${day.suggestions} suggestions, ${day.drafts} drafted decisions and ${day.plans} plan versions`],
          ...(workRules
            ? ([["Rules for coding agents", `${day.rules} suggested a day a key; ${RULE_LIMITS.waiting} waiting and ${RULE_LIMITS.kept} kept a brand; ${RULE_LIMITS.chars} characters a rule`]] as Array<[string, string]>)
            : []),
          ["An organisation's day", `${WORK_LIMITS.agentEntriesPerDay} log entries from coding agents; people keep their own ${WORK_LIMITS.entriesPerDay}`],
          ["Waiting in Review, a brand", `${L.waiting} suggestions and ${L.waiting} drafted decisions from coding agents`],
          ["Plans", `${WORK_LIMITS.planVersions} versions for each step of a task, ${n(WORK_LIMITS.planText)} characters a version`],
          ["Answers", `${L.listTasks} tasks a list; a long plan in parts of ${n(L.planPartChars)} characters`],
          [
            "Coding sessions",
            `${day.sessions} new a day a key, ${n(WORK_SESSION_LIMITS.newPerOrganisationDay)} an organisation; ${WORK_SESSION_LIMITS.activeAtOnce} active at once a key; ${WORK_SESSION_LIMITS.tasks} tasks a session`,
          ],
          ["Session notes", `${WORK_SESSION_LIMITS.notes} a session, ${day.notes} a day a key; ${n(WORK_SESSION_LIMITS.noteChars)} characters a note, ${n(WORK_SESSION_LIMITS.compactionChars)} a summary`],
          ["Transcript parts", "4 MiB gzipped, 16 MiB unzipped and 1 MiB a line; a longer line is kept as a label"],
          ["Transcripts kept", `200 MB a session, 1 GB a day a key, 20 GB a month an organisation, for ${TRANSCRIPT_LIMITS.keepDays} days`],
          ["Reading transcripts", `${TRANSCRIPT_LIMITS.readsHour} pages an hour a key; a page is ${TRANSCRIPT_LIMITS.pageItems} lines or ${n(TRANSCRIPT_LIMITS.pageChars)} characters`],
        ]}
      />
      <P>Each limit, once reached, says what is full, so the agent can tell you.</P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>Your agent&apos;s whoami names you, your brand and the key&apos;s access.</li>
        <li>On Work keys, the key&apos;s row says when it was last used, and with which tool.</li>
        <li>Once the agent logs a step, the Log shows its entry for today, named with your key.</li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [WORK_KEY_MESSAGES.sign_in_again, "Press Sign in again, then open Work keys again and make your key."],
          [WORK_KEY_LINES.readOnlyPlan, "Keys on Free read your tasks only. To let an agent write back, move the organisation to Pro."],
          [WORK_KEY_MESSAGES.keys_full_person, "Revoke a key you no longer use on Work keys, then make the new one."],
          [WORK_KEY_MESSAGES.keys_full_organisation, "An admin or an owner revokes keys nobody uses on Work keys."],
          [WORK_KEY_MESSAGES.key_invalid, "The app has a key Work didn't make, or one typed wrong. Make a new key and run its lines again."],
          [WORK_KEY_MESSAGES.key_expired, "Make a new key on Work keys and run its lines again."],
          [WORK_KEY_MESSAGES.key_revoked, "Make a new key on Work keys and run its lines again."],
          [WORK_KEY_MESSAGES.not_on_team, "Someone on the team makes a key of their own. An admin adds the person back to the team first if they should still have one."],
          [WORK_KEY_MESSAGES.account_disabled, "Whoever runs your copy of YouGrow turns the account back on, or a teammate makes a key of their own."],
          [WORK_KEY_MESSAGES.brand_unavailable, "Make a key in a brand you can open, or ask whoever runs your copy of YouGrow about the brand."],
          [KEY_CALL_MESSAGES.work_off, <>Whoever runs your copy of YouGrow turns on <C>WORK_KEYS_ENABLED</C>.</>],
          ...(mcpSignIn
            ? ([
                [WORK_KEY_MESSAGES.sign_in_ended, "Sign in again from the app. If someone disconnected it on purpose, ask them first."],
                [KEY_CALL_MESSAGES.signed_out, "Add the server in your app again and sign in when it asks, or connect it with a key."],
                [PAGE_REFUSALS.unknown_app, PAGE_REFUSAL_NEXT],
                [PAGE_REFUSALS.app_page_unreadable, PAGE_REFUSAL_NEXT],
                [PAGE_REFUSALS.app_page_wrong, PAGE_REFUSAL_NEXT],
                [PAGE_REFUSALS.app_pages_busy, "Wait a few minutes, then connect the app again."],
                [PAGE_REFUSALS.bad_return, PAGE_REFUSAL_NEXT],
                ...(builders.lovableAi ? [] : [[PAGE_REFUSALS.builder_off, BUILDER_OFF_NEXT]]),
                [PAGE_REFUSALS.bad_request, "Go back to your app and connect it again. The line under it is for the app's maker: send it to them if it keeps happening."],
                [ALLOW_REFUSALS.request_gone, "Go back to your app and connect it again."],
                [ALLOW_REFUSALS.connections_full_person, "Disconnect an app you no longer use under Connected apps, then connect again."],
                [ALLOW_REFUSALS.connections_full_organisation, "An admin or an owner disconnects apps nobody uses on Work keys."],
                [ALLOW_REFUSALS.no_organisation, "Ask whoever runs your copy of YouGrow to set up Work for the brand."],
              ] as Array<[string, string]>)
            : []),
          ...(sitesKeys
            ? ([
                [KEY_CALL_MESSAGES.no_work, `Make a key with ${WORK_KEY_PERMISSION_LABEL.work} ticked on Work keys, and connect it in place of this one.`],
                [KEY_CALL_MESSAGES.no_sites, `Make a key with ${WORK_KEY_PERMISSION_LABEL.sites} ticked on Work keys, and connect it in place of this one.`],
              ] as Array<[string, string]>)
            : []),
          ...(builderKeys.length ? ([[WORK_KEY_MESSAGES.opens_not_for_app, "Tick only what the app you chose may open, as its list shows, then make the key."]] as Array<[string, string]>) : []),
          [KEY_CALL_MESSAGES.read_only, "Make a key with Read and write back on Work keys, and revoke the old one."],
          [KEY_CALL_MESSAGES.plan_read_only, "Reading still works. To let an agent write back, move the organisation to Pro."],
          [KEY_CALL_MESSAGES.suggestions_waiting, "Add or dismiss the suggestions waiting under From your coding agents in Review."],
          [KEY_CALL_MESSAGES.drafts_waiting, "Choose or dismiss the drafted decisions waiting under From your coding agents in Review."],
          ...(workRules
            ? ([
                [KEY_CALL_MESSAGES.rules_waiting, "Keep or drop some of the rules waiting on Work's Log, then ask the agent to suggest it again."],
                [KEY_CALL_MESSAGES.rules_full_key, "Nothing to do: the agent can suggest more tomorrow."],
              ] as Array<[string, string]>)
            : []),
          [KEY_CALL_MESSAGES.list_limited, "Nothing to do: the agent reads one task at a time, or waits an hour."],
          [KEY_CALL_MESSAGES.rate_limited, "Nothing to do: the agent waits a minute and tries again."],
          [WORK_MESSAGES.agent_entries_full, "Nothing to do: coding agents log again tomorrow. Your own entries still save."],
          [WORK_MESSAGES.plan_build_first, "Approve the plan first, or press Change it and say what should change."],
          [WORK_MESSAGES.plans_full, "Approve a version, press Not now, or ask the agent to link a plan on an outside page."],
          [WORK_MESSAGES.plan_too_long, "Ask the agent for a shorter plan, or to link a longer one on an outside page."],
          [WORK_MESSAGES.agent_build_no_repo, <>An admin connects GitHub or GitLab first (<Open href="/help/connected-accounts#github">Connect GitHub or GitLab</Open>).</>],
          [WORK_MESSAGES.plan_text_admins, "Ask an admin or an owner of the brand to remove it."],
          [WORK_MESSAGES.plan_text_removed, "Nothing to do: the version's record stays, without its text."],
          [STOPPED_LINES.key_revoked, "Make a new key on Work keys and run its lines again on that computer."],
          [STOPPED_LINES.read_only, "Make a Claude Code key with Read and write back, and Record coding sessions ticked."],
          [STOPPED_LINES.sessions_off, "Make a key with Record coding sessions ticked, and revoke the old one."],
          ...(sitesKeys ? ([[STOPPED_LINES.sites_off, <>Whoever runs your copy of YouGrow turns on <C>SITES_MCP_ENABLED</C>.</>]] as Array<[string, ReactNode]>) : []),
          [KEY_CALL_MESSAGES.sessions_at_once, "Nothing to do: Work records the next chat once one of the others ends."],
          [KEY_CALL_MESSAGES.session_unknown, "Your agent's Work tools often use an older key, or another copy, than the hook that recorded the chat. Run your newest Claude Code key's lines again on that computer, then start a new chat."],
          [WORK_MESSAGES.session_tasks_full, "Unlink the session from a task it no longer works on, on that task."],
          [WORK_MESSAGES.session_note_text_admins, "Ask an admin or an owner of the brand to remove it."],
          [transcriptOffLine("copy", { region: "Europe", organisation: null }), <>Whoever runs your copy of YouGrow turns on <C>WORK_TRANSCRIPTS_ENABLED</C>, with a bucket in each region (<C>addon:work-transcripts</C>).</>],
          [transcriptOffLine("key", { region: "Europe", organisation: null }), "Make a Claude Code key with Keep full transcripts ticked, and revoke the old one."],
          [TRANSCRIPT_MESSAGES.other_session, "Nothing to do: the hook sends that chat's lines to its own session."],
          [TRANSCRIPT_MESSAGES.uploads_busy, "Nothing to do: the hook sends the part again."],
          [KEY_CALL_MESSAGES.transcript_reads_limited, "Nothing to do: the agent reads more in an hour."],
          [WORK_MESSAGES.transcript_forbidden, "Ask the session's person, an admin of its brand or an owner to read it."],
          [WORK_MESSAGES.transcripts_owners, "Ask one of your organisation's owners."],
        ]}
      />

      <NextPage slug="work-keys" ideaWords={ideaWords} />
    </article>
  );
}

/** A connected app as Work keys lists it, for the example: Lumen Notes' Claude Code. */
const DISCONNECT_EXAMPLE = disconnectWords({ title: "“Claude Code”", name: "“Claude Code”", brandName: "Lumen Notes" });
const days = (ms: number) => n(ms / 86_400_000);

/** Apps that sign in with YouGrow instead of using a key (MCP_SIGN_IN_ENABLED, website builder 9), and Lovable's AI among them (LOVABLE_MCP_ENABLED). */
function SignedInApps({ lovableAi }: { lovableAi: boolean }) {
  return (
    <>
      <H2 id="connected-apps">Apps that sign in</H2>
      <P>
        Some AI apps connect by signing in to YouGrow, with no key to copy: you add a YouGrow server in the app, it opens a
        YouGrow page in your browser, and you allow it there. The app then acts as you, in the brand you picked.
      </P>
      <Steps>
        <li>
          In the app, add a server with your copy&apos;s address followed by <C>/api/mcp/sites</C> for Sites or{" "}
          <C>/api/mcp/work</C> for Work, and no key. While you have no apps connected, <strong>{CONNECTED_APPS_COPY.title}</strong> on
          this page lists both addresses. Claude&apos;s and ChatGPT&apos;s own steps are in{" "}
          <Open href="/help/connect-an-ai-app">Connect Claude, ChatGPT or another AI app</Open>.
        </li>
        <li>
          The app opens YouGrow&apos;s page. Sign in if it asks. If you signed in more than 10 minutes ago, it shows{" "}
          <strong>{STALE_WORDS.title}</strong>: press <strong>{STALE_WORDS.button}</strong>.
        </li>
        <li>
          Under <strong>{ALLOW_WORDS.whichBrand}</strong>, pick the brand. Under <strong>{ALLOW_WORDS.access}</strong>, pick{" "}
          <strong>{ALLOW_WORDS.readWrite}</strong> or <strong>{ALLOW_WORDS.readOnly}</strong>. The page lists what the app can
          do and never does.
        </li>
        <li>
          Press <strong>{ALLOW_WORDS.allow}</strong>. &quot;{ALLOW_WORDS.actsAsYou}&quot; YouGrow sends you back to the app,
          which can now use the server&apos;s tools.
        </li>
      </Steps>
      <UL>
        <li>
          An app named by its own web address shows that address in full under <strong>{ALLOW_WORDS.address}</strong>, its site in bold, and its name after it in quotes, since only the address is checked: &quot;{ALLOW_WORDS.addressWhy}&quot; One that named itself shows{" "}
          <strong>{ALLOW_WORDS.unverified}</strong>: &quot;{ALLOW_WORDS.unverifiedWhy}&quot;
        </li>
        <li>
          Allow the same app on the other server and it keeps one connection: &quot;{ALLOW_WORDS.connected("Sites", "Work")}&quot; The access starts at what the connection has now.
        </li>
        <li>
          A connection ends after {days(SIGN_IN_LIMITS.refreshIdleMs)} days unused, and after {days(SIGN_IN_LIMITS.connectionMs)}{" "}
          days at most. The app then asks you to sign in again.
        </li>
        <li>
          If a copy of a sign in is used after the app moved on, YouGrow takes it as stolen and ends the connection. Two windows of
          one app sharing a sign in can do this too, if both renew it at once. Sign in again in the app to connect it again.
        </li>
        {lovableAi ? (
          <li>
            Lovable&apos;s AI signs in this way too. When it signs in to Sites, its page has a tick for{" "}
            <strong>{ALLOW_WORDS.products}</strong>, which no other app&apos;s has: &quot;{ALLOW_WORDS.productsTick("Lovable")}&quot; The
            steps are in{" "}
            <Open href="/help/grow-your-lovable-app#lovable-ai">Grow your Lovable app</Open>.
          </li>
        ) : null}
        <li>If you press {ALLOW_WORDS.cancel}, nothing is connected and the app is told so.</li>
        <li>Apps sign in at your copy of YouGrow&apos;s main address. Added at any other address of it, the servers ask for a key instead.</li>
      </UL>
      <P>
        If a sign in link can&apos;t be used, the page says <strong>{PAGE_REFUSAL_TITLE}</strong> and sends nothing back to the
        app.
      </P>

      <H3>Connected apps and Disconnect</H3>
      <P>&quot;{CONNECTED_APPS_COPY.intro}&quot;</P>
      <Steps>
        <li>
          Open <Open href="/admin/work/keys">{KEYS_PAGE_COPY.title}</Open>. Your apps are under{" "}
          <strong>{CONNECTED_APPS_COPY.title}</strong>, apart from your keys, each by its name in quotes with the address YouGrow read, or{" "}
          <strong>{CONNECTED_APPS_COPY.unverified}</strong> when it named itself. A brand&apos;s admins and the organisation&apos;s
          owners also see everyone&apos;s, under a heading such as <strong>{everyoneAppsTitle("Lumen")}</strong>.
        </li>
        <li>
          Press <strong>{CONNECTED_APPS_COPY.disconnect}</strong> on the app. The dialog says &quot;{DISCONNECT_EXAMPLE.about}
          &quot; Press <strong>{CONNECTED_APPS_COPY.disconnect}</strong> again.
        </li>
        <li>The app hears &quot;{WORK_KEY_MESSAGES.sign_in_ended}&quot; To use it again, sign in from the app.</li>
      </Steps>
      <P>The same people can disconnect an app as can revoke a key: its person, the brand&apos;s admins and the owners.</P>
    </>
  );
}
