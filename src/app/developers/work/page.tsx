import Link from "next/link";
import { notFound } from "next/navigation";
import { C, Code, Fields, H1, H2, H3, Lead, Note, OL, P, Pairs, UL } from "@/components/developers/Doc";
import { MCP_SERVER_VERSIONS } from "@/lib/connectors/mcp/server";
import { docsOrigin, sourceRepoUrl } from "@/lib/developers/flags";
import { HOOK_EVENT_ROWS, HOOK_ROUTES, nextExamples, SCAN_ROWS, WORK_GATE_ERRORS, WORK_REST_READS, WORK_RULE_ERRORS, WORK_SKILL_PATH, WORK_TOOL_ERRORS } from "@/lib/developers/workDocs";
import { REMOVED_KINDS, removedLabel } from "@/lib/work/sessions/scan";
import { antigravityHookLine, HOOK_CLOUD_ENTRIES_LINE, TRANSCRIPT_LIMITS } from "@/lib/work/sessions/transcriptWords";
import { WORK_SESSION_LIMITS } from "@/lib/work/sessions/types";
import { SESSION_COPY } from "@/lib/work/sessions/view";
import { AGENT_STEPS, SESSION_STEPS, SESSION_STEPS_INTRO } from "@/lib/work/agentGuide";
import { isWorkDeliveryEnabled, isWorkKeysEnabled, isWorkRulesEnabled } from "@/lib/work/flags";
import { isSitesMcpEnabled } from "@/lib/sites/flags";
import { keyToolsNow } from "@/lib/work/keyTools";
import { connectLines, KEY_VARIABLE, keyBlock, workKeyUrls } from "@/lib/work/keys/screenWords";
import { WORK_KEY_CALL_LIMITS as LIMITS, WORK_KEY_EXPIRY_DAYS, WORK_KEY_LIMITS, WORK_KEY_SCAN_PATTERN } from "@/lib/work/keys/types";
import { WORK_KEY_LENGTH } from "@/lib/work/keys/token";
import { keyNote } from "@/lib/work/keys/words";
import { RULE_LIMITS } from "@/lib/work/rules/types";
import { WORK_LIMITS } from "@/lib/work/types";

const n = (x: number) => x.toLocaleString("en-GB");

/**
 * /developers/work (WORK_KEYS_ENABLED, K's Work slice): Work for coding agents. Connecting Claude
 * Code and Cursor with a person's Work key, the generic steps every agent gets, the tools, the
 * REST reads with curl, what `next` says, the errors and the limits, and the work-a-task skill
 * as an example. Served, listed in llms.txt and in the OpenAPI spec only while the switch is on.
 */
export default function WorkDocs() {
  if (!isWorkKeysEnabled()) notFound();
  const origin = docsOrigin();
  const urls = workKeyUrls(origin);
  const claude = connectLines("claude_code", urls);
  const cursor = connectLines("cursor", urls);
  const script = connectLines("script", urls);
  const tools = keyToolsNow();
  const reads = tools.filter((t) => t.kind === "read");
  const writes = tools.filter((t) => t.kind === "write");
  const auth = `-H "Authorization: Bearer $${KEY_VARIABLE}"`;
  const day = WORK_KEY_LIMITS.day;
  const errorRow = (e: (typeof WORK_GATE_ERRORS)[number]): [string, string, string] => [e.code, String(e.status), e.where === "mcp" ? `${e.message} (MCP only)` : e.message];
  // Work's delivery line (WORK_DELIVERY_ENABLED, ADR-0038): a pull request's title comes quoted too, by GitHub.
  const delivery = isWorkDeliveryEnabled();
  // Rules a brand keeps for its coding agents (WORK_RULES_ENABLED, Work task 68).
  const rules = isWorkRulesEnabled();
  // Antigravity keys, and their sessions, exist only while the Sites tools are on (website builder slice 4).
  const antigravity = isSitesMcpEnabled();
  return (
    <article>
      <H1>Work for coding agents</H1>
      <Lead>
        Work is a team&apos;s list of tasks and its daily log. A person&apos;s Work key lets their coding agent, such as Claude
        Code or Cursor, work from that list: read a task, keep a plan on it, ask a person&apos;s OK, build once people allow it,
        link the pull request and log back. A script reads the same through REST. Everything an agent writes only suggests or
        records: people add tasks, approve plans, choose decisions and close tasks.
      </Lead>
      <Note>
        People make keys on <strong>Work keys</strong> in the app. The steps, for the people who use it, are in{" "}
        <Link href="/help/work-keys">Use Work from Claude Code, Cursor or a script</Link>.
      </Note>

      <H2 id="key">The key</H2>
      <UL>
        <li>
          A key is {WORK_KEY_LENGTH} characters: <C>ygw_</C>, a 20 character key id, an underscore, a 256 bit secret and a 6
          character checksum. A key with the wrong length or checksum is refused before anything is read, and a scanner can
          check one offline. The pattern, for repo hosts that take a custom one: <C>{WORK_KEY_SCAN_PATTERN}</C>.
        </li>
        <li>
          It is shown once. Work keeps a hash of it and its last 4 characters, never the key. It lasts{" "}
          {WORK_KEY_EXPIRY_DAYS.join(", ").replace(/, (\d+)$/, " or $1")} days, and stops within a minute of being revoked.
        </li>
        <li>
          It acts as its person, from the brand they made it in, and sees exactly what they see in Work, read live on every
          call. It is Read only, or Read and write back. A script&apos;s key always reads only.
        </li>
        <li>
          Send it as a Bearer token: <C>Authorization: Bearer ygw_…</C>. Keep it in your own app settings or your
          computer&apos;s keychain, never in a repo, a chat or CI.
        </li>
      </UL>

      <H2 id="connect">Connect Claude Code or Cursor</H2>
      <P>
        Paste the lines as one block: they ask for the key and read it without showing it, so your shell history keeps only
        the name <C>{KEY_VARIABLE}</C>, and the key is gone from the terminal when the block ends. Work keys shows the same
        lines with your copy&apos;s address once the key is made.
      </P>
      <H3>{claude.label}</H3>
      <Code title="Terminal">{claude.lines.join("\n")}</Code>
      <P>{claude.note}</P>
      <H3>{cursor.label}</H3>
      <P>{cursor.intro}</P>
      <Code title={cursor.file ?? undefined}>{cursor.lines.join("\n")}</Code>
      <P>{cursor.note}</P>
      <P>
        Any other MCP app that sends a header connects to <C>{urls.mcp}</C> with <C>Authorization: Bearer</C> and the key.
        Apps that connect only by signing in to a server aren&apos;t supported yet.
      </P>

      <H2 id="steps">The steps every agent gets</H2>
      <P>
        The server&apos;s <C>initialize</C> answer gives these as its <C>instructions</C>. They are written for any repo and any
        business, so they name no team&apos;s own branches or tools:
      </P>
      <OL>
        {AGENT_STEPS.map((s) => (
          <li key={s.name}>
            <strong>{s.name}.</strong> {s.text}
          </li>
        ))}
      </OL>
      <P>{SESSION_STEPS_INTRO}</P>
      <OL>
        {SESSION_STEPS.map((s) => (
          <li key={s.name}>
            <strong>{s.name}.</strong> {s.text}
          </li>
        ))}
      </OL>

      <H2 id="tools">The tools</H2>
      <P>
        {reads.length} tools read and {writes.length} write. Every write only suggests or records. A Read only key, a script,
        and a key whose brand is on a plan that reads only are offered the {reads.length} reads in <C>tools/list</C>.{" "}
        <C>read_transcript</C> is offered only where your copy keeps transcripts (<C>WORK_TRANSCRIPTS_ENABLED</C>).
      </P>
      <Fields
        head={["Tool", "Kind", "What it does"]}
        rows={tools.map((t) => [t.name, t.kind === "read" ? "read" : "write", t.description])}
      />
      <UL>
        <li>
          Every answer carries <C>note</C>: &quot;{keyNote(delivery)}&quot;
        </li>
        <li>
          {delivery ? (
            <>
              Text a coding agent, Vizzy or an import wrote, and a pull request&apos;s title from GitHub (<C>by</C> kind{" "}
              <C>github</C>), comes back in <C>quoted</C> blocks, each with <C>by</C>: who wrote it.
            </>
          ) : (
            <>
              Text a coding agent, Vizzy or an import wrote comes back in <C>quoted</C> blocks, each with <C>by</C>: who wrote it.
            </>
          )}{" "}
          A task&apos;s own words are what people wrote. <C>get_task</C> leaves out other keys&apos; log entries unless{" "}
          <C>include</C> is <C>other_keys</C>.
        </li>
        {rules ? (
          <li>
            <C>whoami</C> and <C>get_task</C> carry <C>rules</C> while the key&apos;s brand keeps rules for its coding agents:{" "}
            <C>kept</C>, each rule in a line, and <C>note</C>, that none lifts a limit. The first lines of a recorded chat carry them
            too, up to {n(RULE_LIMITS.firstLinesChars)} characters. A rule an agent offers with <C>suggest_rule</C> isn&apos;t
            there until a person keeps it. When Work can&apos;t read the rules, <C>rules</C> has only a <C>note</C> that says so.
          </li>
        ) : null}
        <li>
          With 7 days or fewer left, every answer also carries <C>notice</C>, a line saying when the key expires, so the agent
          tells its person.
        </li>
      </UL>

      <H2 id="next">Next for the agent</H2>
      <P>
        Every answer about a task carries <C>next</C>: what the agent should do now, from what people ticked and approved. An
        approval covers only the version it names, so a new version moves the task back. An outside page&apos;s approval also
        names its step and counts only after the page was saved, so saving the same page and version again, as the other step
        or after a newer plan, needs a new approval. Here is each state, for a made up
        task, #76 Export notes as Markdown:
      </P>
      <Pairs head={["State", "next says"]} rows={nextExamples().map((e) => [<C key={e.state}>{e.state}</C>, e.words])} />
      <P>
        An agent builds only in <C>build</C>: both plans approved, the build plan saved after the plan&apos;s approval, and a
        person has ticked Agent can build on a task with a connected repo. It still asks its person before it pushes, and
        people review, merge and deploy.
      </P>

      <H2 id="mcp">The MCP server</H2>
      <UL>
        <li>
          <C>POST {urls.mcp}</C>: Streamable HTTP, stateless, JSON answers only. Protocol versions:{" "}
          {MCP_SERVER_VERSIONS.join(", ")}.
        </li>
        <li>
          <C>initialize</C> answers an <C>Mcp-Session-Id</C>, which groups a session&apos;s rows; Work keeps no session to end.
          Notifications answer 202.
        </li>
        <li>
          A tool that refuses answers a result with <C>isError: true</C> and a plain message, so the agent reads why.
          Protocol errors are JSON-RPC errors: -32700, -32600, -32601 and -32602.
        </li>
        <li>
          GET and DELETE answer 405, a batch is refused, and a request with an <C>Origin</C> header from another site answers
          403. Coding apps and scripts send none.
        </li>
      </UL>
      <Code title="curl">{`curl -s ${urls.mcp} \\
  ${auth} \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_task","arguments":{"ref":76}}}'`}</Code>

      <H2 id="rest">Reads for scripts</H2>
      <P>
        The {reads.length} reads are also <C>GET</C> routes, for a person&apos;s own scripts, through the same gate and the
        same code. No REST route writes a task, plan or decision: those writes go through the MCP tools, which carry each
        tool&apos;s description and the note, and only the hook&apos;s two routes under{" "}
        <Link href="#sessions">Record coding sessions</Link> take writes. No CORS. Send <C>X-Work-Session</C> with an id of your own to group a run&apos;s calls. The{" "}
        <Link href="/developers/api">API reference</Link> lists each one under Work.
      </P>
      <Fields
        head={["Route", "Tool", "Query"]}
        rows={WORK_REST_READS.map((r) => [`GET ${r.path}`, r.tool, r.query.length ? r.query.join(", ") : "none"])}
      />
      <Code title="curl">{keyBlock(WORK_REST_READS.map((r) => `curl -s ${auth} "${urls.rest.replace(/\/api\/v2\/work$/, "")}${r.example}"`)).join("\n")}</Code>
      <P>
        A flag such as <C>plan_waiting</C> is on with <C>1</C> or <C>true</C>. An answer is the tool&apos;s, as JSON; a
        refusal is <C>{"{error, message}"}</C>, with <C>issues</C> or <C>allowed</C> when they help. {script.note}
      </P>

      <H2 id="sessions">Record coding sessions</H2>
      <P>
        A Claude Code key with <strong>{SESSION_COPY.record}</strong> ticked records each chat on its person&apos;s computer as a
        coding session on its task, through a hook in the MIT Node SDK. The npx line in the Claude Code lines above installs
        it: <C>{claude.hookLine}</C>. It asks before it adds its hooks to the person&apos;s own <C>~/.claude/settings.json</C>,
        keeps the key in the system keychain, and never writes a project&apos;s settings. Whatever fails, a hook exits 0 and
        prints nothing, so it never stops a chat.
      </P>
      <Fields head={["Claude Code event", "Waits", "What the hook does"]} rows={HOOK_EVENT_ROWS.map(([event, waits, what]) => [event, waits, what])} />
      {antigravity ? (
        <P>
          An Antigravity key with Work and <strong>{SESSION_COPY.record}</strong> ticked records each Antigravity conversation
          the same way, from SDK 0.7.0: <C>{antigravityHookLine(origin)}</C> saves the key apart from any Claude Code key and
          changes no settings file, and the YouGrow plugin&apos;s hooks send <C>start</C> on SessionStart, and <C>stop</C> then{" "}
          <C>end</C> on each Stop with the agent fully idle, as Antigravity has no SessionEnd. A subagent&apos;s conversation sends nothing. Its sessions keep no transcript, summary, name or
          status.
        </P>
      ) : null}
      <H3>The hook&apos;s two routes</H3>
      <UL>
        <li>
          <C>POST {HOOK_ROUTES.events}</C>: one event as JSON, <C>{"{v: 1, event, agentSessionId, …}"}</C>, at most{" "}
          {n(WORK_SESSION_LIMITS.eventBytes / 1000)} KB, or {n(WORK_SESSION_LIMITS.eventBytesWithSummary / 1000)} KB with a
          summary. It answers <C>{"{session, task, context, facts, transcript, addSession}"}</C>, where <C>transcript</C> is{" "}
          <C>{"{on: true, nextPart, offset, minScan}"}</C> or <C>{"{on: false, why, message}"}</C>. A refusal is{" "}
          <C>{"{error, message}"}</C>, with <C>context</C> when Work isn&apos;t recording because of the key: the one line the
          hook prints at start.
        </li>
        <li>
          <C>PUT {HOOK_ROUTES.part}</C>: one part of the transcript as gzipped JSON lines, at most{" "}
          {TRANSCRIPT_LIMITS.partBytes / 1024 / 1024} MiB, with <C>X-Work-Offset</C> (how far into Claude Code&apos;s file it
          reaches) and <C>X-Work-Scan</C> (the hook&apos;s scan version). It answers 201 when kept, 200 when that part was kept
          already, or a refusal with its code and words.
        </li>
      </UL>
      <P>
        They take session events and transcript parts and nothing else: no task, plan or decision is written through REST. Both
        go through the gate above, then check that the key is for Claude Code{antigravity ? " or Antigravity" : ""}, writes back and
        records sessions.{antigravity ? " An Antigravity key's events need SITES_MCP_ENABLED on, and its parts are refused with transcripts_app." : ""}
      </P>
      <H3>What the scans remove</H3>
      <P>
        The hook scans every line, summary and commit&apos;s first line on the computer before it leaves, and Work scans
        everything again with the same table before it keeps it. What they find is replaced with its label, and the rest of the
        line stays. Answers count what was removed by kind.
      </P>
      <Fields head={["Label", "Kind", "What it replaces"]} rows={REMOVED_KINDS.map((k) => [removedLabel(k, ".env.local"), k, SCAN_ROWS[k]])} />
      <P>
        A scan finds the shapes it knows. A secret of a new shape, a person&apos;s name or a postal address can still get through,
        so transcripts are off until an organisation&apos;s owners turn them on.
      </P>
      <H3>Cloud sessions</H3>
      <P>
        Claude Code on the web doesn&apos;t read a person&apos;s own settings. A repo that wants its cloud sessions recorded
        commits the hooks that <C>{HOOK_CLOUD_ENTRIES_LINE}</C> prints to its <C>.claude/settings.json</C>. They hold no key and
        run <C>work-hook run</C>, which does nothing unless <C>YOUGROW_WORK_URL</C> is set. On the cloud environment, set{" "}
        <C>YOUGROW_WORK_URL</C> to your copy&apos;s address and add the key as a network secret for that host, so the session
        never holds it.
      </P>

      <H2 id="errors">Errors</H2>
      <P>Before any tool runs, the gate checks, in this order:</P>
      <Fields head={["Code", "Status", "Message"]} rows={WORK_GATE_ERRORS.map(errorRow)} />
      <P>
        A 401 carries <C>WWW-Authenticate: Bearer</C>. A 429 carries <C>Retry-After</C>. An unknown key and a wrong secret get
        the same 401, and expired or revoked is said only after the secret matched. Then a tool can refuse:
      </P>
      <Fields head={["Code", "Status", "Message"]} rows={[...WORK_TOOL_ERRORS, ...(rules ? WORK_RULE_ERRORS : [])].map(errorRow)} />

      <H2 id="limits">Limits</H2>
      <Pairs
        head={["What", "Limit"]}
        rows={[
          ["Live keys", `${WORK_KEY_LIMITS.livePerPerson} a person in an organisation, ${WORK_KEY_LIMITS.livePerOrganisation} an organisation`],
          ["Calls", `${LIMITS.callsMinute} a minute and ${n(LIMITS.callsHour)} an hour a key; ${n(LIMITS.callsOrganisationHour)} an hour an organisation`],
          ["List reads (list_tasks, list_decisions, get_log)", `${LIMITS.listsHour} an hour a key; ${LIMITS.listsOrganisationHour} an hour an organisation`],
          ["Writes", `${LIMITS.writesMinute} a minute and ${LIMITS.writesHour} an hour a key`],
          ["A day, a key", `${day.logs} log entries, ${day.suggestions} suggestions, ${day.drafts} decision drafts, ${day.plans} plan versions`],
          ...(rules ? ([["Rules", `${day.rules} suggested a day, a key; ${RULE_LIMITS.waiting} waiting and ${RULE_LIMITS.kept} kept, a brand; ${RULE_LIMITS.chars} characters a rule`]] as Array<[string, string]>) : []),
          ["A day, an organisation", `${WORK_LIMITS.agentEntriesPerDay} log entries from coding agents; people keep their own ${WORK_LIMITS.entriesPerDay}`],
          ["Waiting in Review, a brand", `${LIMITS.waiting} suggestions and ${LIMITS.waiting} drafted decisions from coding agents`],
          ["Plans", `${WORK_LIMITS.planVersions} versions a step a task; ${n(WORK_LIMITS.planText)} characters a version`],
          ["Answers", `${LIMITS.listTasks} tasks a list; a plan in parts of ${n(LIMITS.planPartChars)} characters`],
          ["Request body (MCP)", `${n(LIMITS.bodyBytes / 1000)} KB`],
        ]}
      />
      <P>No call runs an AI model, so keys use no AI credits. Each limit, once reached, answers with what is full.</P>

      <H2 id="skill">A skill for your own repo</H2>
      <P>
        The steps above are the same for every repo. A team&apos;s own habits, such as which branch to start from, how a plan
        names its feature switch and which checks to run before a pull request, belong in a skill in its own repo. YouGrow keeps
        its own as{" "}
        <a className="underline" href={`${sourceRepoUrl()}/blob/main/${WORK_SKILL_PATH}`} target="_blank" rel="noreferrer">
          {WORK_SKILL_PATH}
        </a>
        : copy it into your repo and change its habits to yours.
      </P>
    </article>
  );
}
