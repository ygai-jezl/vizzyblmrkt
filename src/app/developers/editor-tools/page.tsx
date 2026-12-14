import Link from "next/link";
import { notFound } from "next/navigation";
import { C, Code, Fields, H1, H2, H3, Lead, Note, P, Pairs, UL } from "@/components/developers/Doc";
import { docsOrigin, sourceRepoUrl } from "@/lib/developers/flags";
import { SITES_GATE_ERRORS, SITES_TOOL_ERRORS, type SitesErrorRow } from "@/lib/developers/editorToolsDocs";
import { isSitesMcpEnabled } from "@/lib/sites/flags";
import { SITES_TOOLS } from "@/lib/sites/mcp/catalog";
import { PAGE_STACKS } from "@/lib/sites/mcp/pageKit";
import { SITES_INSTRUCTIONS, SITES_TOOL_NOTE, SITES_WRITE_WORDS } from "@/lib/sites/mcp/words";
import { inputSchemaOf } from "@/lib/work/keyTools";
import { antigravityMcpLines } from "@/lib/work/keys/screenWords";
import { KEY_CALL_MESSAGES } from "@/lib/work/keys/words";
import { WORK_KEY_PERMISSION_LABEL, WORK_KEY_CALL_LIMITS as LIMITS } from "@/lib/work/keys/types";

const n = (x: number) => x.toLocaleString("en-GB");

/** A tool's arguments as tools/list gives them: name, type, and what it takes. */
function argRows(t: (typeof SITES_TOOLS)[number]): Array<[string, string, string]> {
  const schema = inputSchemaOf(t) as { properties?: Record<string, { type?: string; enum?: string[]; description?: string }>; required?: string[] };
  const required = new Set(schema.required ?? []);
  return Object.entries(schema.properties ?? {}).map(([name, p]) => [
    required.has(name) ? name : `${name} (optional)`,
    p.enum ? p.enum.join(" | ") : (p.type ?? "string"),
    p.description ?? "",
  ]);
}

const errorRow = (e: SitesErrorRow): [string, string, string] => [e.code, String(e.status), e.tool ? `${e.message} (${e.tool})` : e.message];

/**
 * /developers/editor-tools (website builder slice 4, SITES_MCP_ENABLED): YouGrow's tools for a
 * person's own AI editor. The Sites MCP server, the YouGrow plugin for Antigravity, the key and what
 * it opens, every tool with its arguments from SITES_TOOLS, the kit, the errors and the limits.
 * Served and listed in llms.txt only while the switch is on.
 */
export default function EditorToolsDocs() {
  if (!isSitesMcpEnabled()) notFound();
  const origin = docsOrigin();
  const sites = `${origin}/api/mcp/sites`;
  const reads = SITES_TOOLS.filter((t) => t.kind === "read");
  const writes = SITES_TOOLS.filter((t) => t.kind === "write");
  const config = JSON.stringify(
    {
      mcpServers: {
        "yougrow-sites": { url: sites, headers: { Authorization: "Bearer ${YOUGROW_KEY}" } },
      },
    },
    null,
    2,
  );
  return (
    <article>
      <H1>Tools for your editor</H1>
      <Lead>
        YouGrow&apos;s Sites server lets the AI in a person&apos;s own editor, such as Antigravity, build a page for one of their
        brand&apos;s ideas: it reads the brand, its look and the idea, gives the code that puts the waitlist on the page, and connects
        the live page so its visits and sign ups come back. It never publishes or hosts anything, and never reads who signed up.
      </Lead>
      <Note>
        People start from <strong>Build in Antigravity</strong> on an idea&apos;s Page &amp; widget tab. The steps, for the people who
        use it, are in <Link href="/help/build-in-antigravity">Build your page in Antigravity</Link>.
      </Note>

      <H2 id="connect">Connect</H2>
      <UL>
        <li>
          The server speaks MCP over streamable HTTP at <C>{sites}</C>, with a person&apos;s key as{" "}
          <C>Authorization: Bearer</C>.
        </li>
        <li>
          In Antigravity, the lines YouGrow shows install the YouGrow plugin, then add this server and Work&apos;s with{" "}
          <C>agy mcp add</C> and the key as a Bearer header, in Antigravity&apos;s own <C>~/.gemini/config/mcp_config.json</C>,
          which its app, IDE and CLI share. They use <C>https://</C> for every address except <C>localhost</C>, so a key never
          travels unencrypted to another machine. The plugin carries no servers of its own, so it installs switched on with nothing
          to fill in. Its source is the <C>plugins/yougrow</C> folder of <a href={sourceRepoUrl()}>the YouGrow repo</a>: three
          skills, three rules and the hook that records chats in Work.
        </li>
        <li>Any other MCP client connects the same way, with the address and the header:</li>
      </UL>
      <Code title="mcp_config.json">{config}</Code>
      <P>In Antigravity the lines add both servers like this, with the key read into the shell variable first:</P>
      <Code title="Terminal">{antigravityMcpLines(origin).join("\n")}</Code>
      <P>
        The server&apos;s instructions, sent on <C>initialize</C>: &quot;{SITES_INSTRUCTIONS}&quot;
      </P>

      <H2 id="key">The key</H2>
      <UL>
        <li>
          A key is a Work key, made on Work keys in the app or from Build in Antigravity, which makes one in the person&apos;s name
          for the brand they are in. It sees that brand only.
        </li>
        <li>
          It opens what was ticked: <C>{WORK_KEY_PERMISSION_LABEL.sites}</C> for this server, <C>{WORK_KEY_PERMISSION_LABEL.work}</C>{" "}
          for Work&apos;s, or both. An Antigravity key starts with Sites only, and Work is a tick away. A key made before Sites opens
          Work only.
        </li>
        <li>
          A sound key that doesn&apos;t open a server gets a quiet answer there, since one plugin connects both: <C>initialize</C>{" "}
          succeeds with the refusal as its instructions, <C>tools/list</C> is empty, and any <C>tools/call</C> answers an isError
          result with the same words. Here that is &quot;{KEY_CALL_MESSAGES.no_sites}&quot;, and on Work&apos;s server &quot;
          {KEY_CALL_MESSAGES.no_work}&quot;. Work&apos;s REST reads and its session hook still answer 403.
        </li>
        <li>
          <C>whoami</C> on Work&apos;s server says what a key opens, in <C>opens</C>.
        </li>
        <li>
          The {writes.length} writes need a key that writes back on a plan that allows it, and an admin: a member&apos;s key reads.
        </li>
      </UL>

      <H2 id="tools">The tools</H2>
      <P>
        {reads.length} tools read and {writes.length} write. Every answer carries <C>note</C>: &quot;{SITES_TOOL_NOTE}&quot;
      </P>
      <Fields head={["Tool", "Kind", "What it does"]} rows={SITES_TOOLS.map((t) => [t.name, t.kind, t.description])} />
      {SITES_TOOLS.map((t) => {
        const rows = argRows(t);
        return (
          <div key={t.name}>
            <H3>{t.name}</H3>
            {rows.length ? <Fields head={["Argument", "Type", "What it takes"]} rows={rows} /> : <P>No arguments.</P>}
          </div>
        );
      })}

      <H2 id="kit">The kit</H2>
      <P>
        <C>get_page_kit</C> gives the files that put the waitlist on a page, for <C>{PAGE_STACKS.join(", ")}</C>: the script, the
        parts with the idea&apos;s page key, types for TypeScript, and the look&apos;s links once the brand picked one. If the idea has
        no page key yet, an admin&apos;s call makes one: {SITES_WRITE_WORDS.madeKey}
      </P>
      <UL>
        {SITES_WRITE_WORDS.rules.map((r) => (
          <li key={r}>{r}</li>
        ))}
        <li>{SITES_WRITE_WORDS.reactKey}</li>
      </UL>

      <H2 id="errors">Errors</H2>
      <P>Before any tool runs, the server checks, in this order:</P>
      <Fields head={["Code", "Status", "Message"]} rows={SITES_GATE_ERRORS.map(errorRow)} />
      <P>Then a tool can refuse, as an isError result:</P>
      <Fields head={["Code", "Status", "Message"]} rows={SITES_TOOL_ERRORS.map(errorRow)} />

      <H2 id="limits">Limits</H2>
      <Pairs
        head={["What", "Limit"]}
        rows={[
          ["Calls, shared with Work's server", `${LIMITS.callsMinute} a minute and ${n(LIMITS.callsHour)} an hour a key; ${n(LIMITS.callsOrganisationHour)} an hour an organisation`],
          ["Request body", `${n(LIMITS.bodyBytes / 1000)} KB`],
          ["connect_page", "the same checks a minute as Connect a page, and 50 pages an idea"],
        ]}
      />
      <P>No call runs an AI model, so the tools use no AI credits.</P>
    </article>
  );
}
