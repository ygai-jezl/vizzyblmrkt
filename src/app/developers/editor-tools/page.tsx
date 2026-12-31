import Link from "next/link";
import { notFound } from "next/navigation";
import { C, Code, Fields, H1, H2, H3, Lead, Note, P, Pairs, UL } from "@/components/developers/Doc";
import { docsOrigin, sourceRepoUrl } from "@/lib/developers/flags";
import {
  BOTH_PRODUCTS_TOOL_ERRORS,
  HOSTING_TOOL_ERRORS,
  LOVABLE_OWN_TOOL_ERRORS,
  LOVABLE_PRODUCTS_TOOL_ERRORS,
  PRODUCTS_TOOL_ERRORS,
  SITES_GATE_ERRORS,
  SITES_TOOL_ERRORS,
  UPLOAD_ERRORS,
  type SitesErrorRow,
} from "@/lib/developers/editorToolsDocs";
import { BUILDERS } from "@/lib/connect/builders";
import { isBuilderAiOn } from "@/lib/connect/builders/on";
import { isBase44McpEnabled } from "@/lib/connect/flags";
import { PROPOSALS_PER_DAY, USERS_COUNTED } from "@/lib/sites/mcp/connect";
import { HOSTING_INSTRUCTIONS, HOSTING_TOOL_WORDS, LIMITS_LINE, SAVED_WORDS } from "@/lib/sites/built/words";
import { UPLOAD_LIMIT } from "@/lib/sites/built/upload";
import { isSitesHostingEnabled, isSitesMcpEnabled, isSitesMoreEditorsEnabled } from "@/lib/sites/flags";
import { HOSTING_TOOLS, LOVABLE_PRODUCTS_TOOLS, PRODUCTS_TOOLS, SITES_TOOLS } from "@/lib/sites/mcp/catalog";
import { DRAFT_PATH, sendCommand } from "@/lib/sites/mcp/hosting";
import { pageStacks } from "@/lib/sites/mcp/pageKit";
import { MORE_EDITORS_WORDS } from "@/lib/sites/words";
import {
  LOVABLE_PRODUCTS_INSTRUCTIONS,
  LOVABLE_PRODUCTS_WORDS,
  PRODUCTS_INSTRUCTIONS,
  PRODUCTS_WORDS,
  SITES_INSTRUCTIONS,
  SITES_TOOL_NOTE,
  SITES_WRITE_WORDS,
} from "@/lib/sites/mcp/words";
import { inputSchemaOf } from "@/lib/work/keyTools";
import { antigravityMcpLines } from "@/lib/work/keys/screenWords";
import { KEY_CALL_MESSAGES } from "@/lib/work/keys/words";
import { isSignInServerOn } from "@/lib/oauth/resources";
import { SIGN_IN_LIMITS } from "@/lib/oauth/limits";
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
 * With SITES_MORE_EDITORS_ENABLED on (website builder 8), the plugin for Claude Code, Grok Build
 * and VS Code too, and the people's steps on Build your page in your editor.
 * Served and listed in llms.txt only while the switch is on. With BASE44_MCP_ENABLED on, the
 * Products tools for a Base44 key too (Work task 34), and with LOVABLE_MCP_ENABLED on, for Lovable's
 * sign in (Work task 85). With SITES_HOSTING_ENABLED on, saving a page to YouGrow (Work task 28).
 */
export default function EditorToolsDocs() {
  if (!isSitesMcpEnabled()) notFound();
  const origin = docsOrigin();
  const sites = `${origin}/api/mcp/sites`;
  const reads = SITES_TOOLS.filter((t) => t.kind === "read");
  const writes = SITES_TOOLS.filter((t) => t.kind === "write");
  const base44 = isBase44McpEnabled();
  const lovable = isBuilderAiOn("lovable");
  const stacks = pageStacks().filter((s) => s !== "base44" || base44);
  const more = isSitesMoreEditorsEnabled();
  const hosting = isSitesHostingEnabled();
  // Sign in with YouGrow (MCP_SIGN_IN_ENABLED, website builder 9): apps connect with no key.
  const signIn = isSignInServerOn("sites");
  const door = more ? MORE_EDITORS_WORDS.button : "Build in Antigravity";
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
        the live page so its visits and sign ups come back.{" "}
        {hosting
          ? "For a brand that may host, it takes the built page as a draft too. It never publishes anything, and never reads who signed up."
          : "It never publishes or hosts anything, and never reads who signed up."}
      </Lead>
      <Note>
        People start from <strong>{door}</strong> on an idea&apos;s Page &amp; widget tab. The steps, for the people who use it, are in{" "}
        {more ? (
          <Link href="/help/build-in-your-editor">Build your page in your editor</Link>
        ) : (
          <Link href="/help/build-in-antigravity">Build your page in Antigravity</Link>
        )}
        .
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
        {more ? (
          <li>
            In Claude Code, Grok Build and VS Code, the lines install the same plugin from the repo&apos;s <C>.claude-plugin</C> and{" "}
            <C>.cursor-plugin</C> marketplaces, and add both servers to the editor&apos;s own settings with the key as a Bearer header.
            The plugin there carries the three skills, with the rules&apos; points written into each, and no servers or hooks.
          </li>
        ) : null}
        <li>Any other MCP client connects the same way, with the address and the header:</li>
      </UL>
      <Code title="mcp_config.json">{config}</Code>
      <P>In Antigravity the lines add both servers like this, with the key read into the shell variable first:</P>
      <Code title="Terminal">{antigravityMcpLines(origin).join("\n")}</Code>
      <P>
        The server&apos;s instructions, sent on <C>initialize</C>: &quot;{SITES_INSTRUCTIONS}&quot;
      </P>

      {signIn ? <SignInSection origin={origin} sites={sites} lovable={lovable} /> : null}

      <H2 id="key">The key</H2>
      <UL>
        <li>
          A key is a Work key, made on Work keys in the app or from {door}, which makes one in the person&apos;s name
          for the brand they are in. It sees that brand only.
        </li>
        <li>
          It opens what was ticked: <C>{WORK_KEY_PERMISSION_LABEL.sites}</C> for this server, <C>{WORK_KEY_PERMISSION_LABEL.work}</C>{" "}
          for Work&apos;s, or both. An Antigravity key starts with Sites only, and Work is a tick away. A key made before Sites opens
          Work only.
        </li>
        {base44 ? (
          <li>
            A key made for Base44 opens <C>{WORK_KEY_PERMISSION_LABEL.sites}</C> and <C>{WORK_KEY_PERMISSION_LABEL.products}</C>, and
            never Work. Products adds the tools for the brand&apos;s app built with Base44: see <a href="#products">Products</a>.
          </li>
        ) : null}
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
        <C>get_page_kit</C> gives the files that put the waitlist on a page, for <C>{stacks.join(", ")}</C>: the script, the
        parts with the idea&apos;s page key, types for TypeScript, and the look&apos;s links once the brand picked one. If the idea has
        no page key yet, an admin&apos;s call makes one: {SITES_WRITE_WORDS.madeKey}
      </P>
      <UL>
        {SITES_WRITE_WORDS.rules.map((r) => (
          <li key={r}>{r}</li>
        ))}
        <li>{SITES_WRITE_WORDS.reactKey}</li>
        {base44 ? <li>{SITES_WRITE_WORDS.base44Kit}</li> : null}
        {lovable ? <li>{SITES_WRITE_WORDS.lovableKit}</li> : null}
      </UL>

      {hosting ? <HostingSection origin={origin} /> : null}

      {base44 || lovable ? <ProductsSection base44={base44} lovable={lovable} /> : null}

      <H2 id="errors">Errors</H2>
      <P>Before any tool runs, the server checks, in this order:</P>
      <Fields head={["Code", "Status", "Message"]} rows={SITES_GATE_ERRORS.map(errorRow)} />
      <P>Then a tool can refuse, as an isError result:</P>
      <Fields head={["Code", "Status", "Message"]} rows={SITES_TOOL_ERRORS.filter((e) => base44 || e.code !== "base44_off").map(errorRow)} />
      {hosting ? (
        <>
          <P>And a hosting tool:</P>
          <Fields head={["Code", "Status", "Message"]} rows={HOSTING_TOOL_ERRORS.map(errorRow)} />
        </>
      ) : null}
      {base44 || lovable ? (
        <>
          <P>And a Products tool:</P>
          <Fields head={["Code", "Status", "Message"]} rows={(base44 && lovable ? BOTH_PRODUCTS_TOOL_ERRORS : base44 ? PRODUCTS_TOOL_ERRORS : LOVABLE_PRODUCTS_TOOL_ERRORS).map(errorRow)} />
        </>
      ) : null}
      {base44 && lovable ? (
        <>
          <P>Lovable&apos;s AI reads these in other words:</P>
          <Fields head={["Code", "Status", "Message"]} rows={LOVABLE_OWN_TOOL_ERRORS.map(errorRow)} />
        </>
      ) : null}

      <H2 id="limits">Limits</H2>
      <Pairs
        head={["What", "Limit"]}
        rows={[
          ["Calls, shared with Work's server", `${LIMITS.callsMinute} a minute and ${n(LIMITS.callsHour)} an hour a key; ${n(LIMITS.callsOrganisationHour)} an hour an organisation`],
          ["Request body", `${n(LIMITS.bodyBytes / 1000)} KB`],
          ["connect_page", "the same checks a minute as Connect a page, and 50 pages an idea"],
          ...(hosting
            ? ([
                ["A page saved with save_page_draft", LIMITS_LINE],
                ["Uploads", `${UPLOAD_LIMIT.burstLimit} a minute and ${UPLOAD_LIMIT.hourlyLimit} an hour a brand`],
              ] as Array<[string, string]>)
            : []),
          ...(base44 || lovable ? [["propose_catalog", `${PROPOSALS_PER_DAY} proposals a day a brand, apart from Learn from repo's runs`] as [string, string]] : []),
        ]}
      />
      <P>No call runs an AI model, so the tools use no AI credits.</P>
    </article>
  );
}

/**
 * The Products tools: for Base44's AI, which calls with a key (Work task 34, BASE44_MCP_ENABLED), and for
 * Lovable's, which signs in (Work task 85, LOVABLE_MCP_ENABLED). Each has the same three, in its own words,
 * so with both on the page lists them once.
 */
function ProductsSection({ base44, lovable }: { base44: boolean; lovable: boolean }) {
  const both = base44 && lovable;
  const tools = base44 ? PRODUCTS_TOOLS : LOVABLE_PRODUCTS_TOOLS;
  return (
    <>
      <H2 id="products">Products</H2>
      {base44 ? (
        <>
          <P>
            A key made for Base44 opens Products: tools for the brand&apos;s app built with Base44, so Base44&apos;s AI can send the
            app&apos;s sign ups to YouGrow, check they arrive, and propose the app&apos;s steps. In Base44 it is a custom MCP server with
            this server&apos;s address and the key. People make the key in the Base44 step of Connect a product; the steps are in{" "}
            <Link href="/help/grow-your-base44-app">Grow your Base44 app</Link>.
          </P>
          <P>
            For a key with Products, the instructions go on: &quot;{PRODUCTS_INSTRUCTIONS}&quot;
          </P>
        </>
      ) : null}
      {lovable ? (
        <>
          <P>
            Lovable&apos;s AI opens Products by <a href="#sign-in">signing in</a>, with no key: tools for the brand&apos;s app built with
            Lovable, so it can send the app&apos;s sign ups to YouGrow, check they arrive, and propose the app&apos;s steps. In Lovable it is a
            custom MCP server with this server&apos;s address alone. The Allow page then has a tick for Products, whatever name the app
            gives itself: YouGrow shows it only for a sign in that names this server as its <C>resource</C> and goes back to{" "}
            <C>{BUILDERS.lovable.signInReturn}</C>. The steps are in{" "}
            <Link href="/help/grow-your-lovable-app">Grow your Lovable app</Link>.
          </P>
          <P>
            With Products ticked, the instructions go on: &quot;{LOVABLE_PRODUCTS_INSTRUCTIONS}&quot;
          </P>
        </>
      ) : null}
      {both ? <P>Both have the same three tools, and each builder&apos;s AI sees only the apps built with that builder. As Base44&apos;s AI reads them:</P> : null}
      <Fields head={["Tool", "Kind", "What it does"]} rows={tools.map((t) => [t.name, t.kind, t.description])} />
      {tools.map((t) => {
        const rows = argRows(t);
        return (
          <div key={t.name}>
            <H3>{t.name}</H3>
            {rows.length ? <Fields head={["Argument", "Type", "What it takes"]} rows={rows} /> : <P>No arguments.</P>}
          </div>
        );
      })}
      <UL>
        <li>
          The tools see the brand&apos;s apps built with {both ? "that builder" : base44 ? "Base44" : "Lovable"} that aren&apos;t revoked. With
          more than one, they ask which, by name.
        </li>
        {base44 ? <li>{PRODUCTS_WORDS.secret}</li> : null}
        {lovable ? (
          <li>
            {both ? "To Lovable's AI: " : null}
            {LOVABLE_PRODUCTS_WORDS.secret}
          </li>
        ) : null}
        <li>
          <C>check_connection</C> counts the people an app sent to {USERS_COUNTED}, and never lists anyone.
        </li>
        {lovable ? (
          <li>
            {both ? "To Lovable's AI, when" : "When"} the latest call used a different secret, it has <C>wrongSecretAt</C> and says:{" "}
            {LOVABLE_PRODUCTS_WORDS.wrongSecret}
          </li>
        ) : null}
        <li>
          <C>propose_catalog</C> keeps the proposal for a person to review on the product&apos;s Learn from repo tab: nothing changes until
          they add what they keep. A newer proposal replaces one no one has reviewed. It waits while YouGrow is learning the app from its
          code, or that map waits for review.
        </li>
        {base44 ? (
          <li>
            An <C>X-Base44-App-Id</C> header, 24 hex characters, only helps choose among the brand&apos;s apps that already carry that app
            id, and rules out an app that carries another. YouGrow never records it from a call: one key serves every app in a Base44
            workspace. It never decides what a key may do.
          </li>
        ) : null}
      </UL>
    </>
  );
}

/**
 * Saving a page to YouGrow (Work task 28, SITES_HOSTING_ENABLED): the two hosting tools, how the
 * built folder is sent, and what the upload answers.
 */
function HostingSection({ origin }: { origin: string }) {
  return (
    <>
      <H2 id="hosting">Save a page to YouGrow</H2>
      <P>
        For a brand this copy lets host pages, the editor can save the page it built as the idea&apos;s draft. The instructions then go
        on: &quot;{HOSTING_INSTRUCTIONS}&quot;
      </P>
      <Fields head={["Tool", "Kind", "What it does"]} rows={HOSTING_TOOLS.map((t) => [t.name, t.kind, t.description])} />
      {HOSTING_TOOLS.map((t) => (
        <div key={t.name}>
          <H3>{t.name}</H3>
          <Fields head={["Argument", "Type", "What it takes"]} rows={argRows(t)} />
        </div>
      ))}
      <P>{HOSTING_TOOL_WORDS.build}</P>
      <P>
        <C>save_page_draft</C> answers with a pass, and the editor sends the zip itself to <C>PUT {DRAFT_PATH}</C>. {SAVED_WORDS.send}
      </P>
      <Code title="Terminal">{sendCommand(origin, "<the pass>")}</Code>
      <P>{SAVED_WORDS.folder}</P>
      <UL>
        <li>{LIMITS_LINE}</li>
        <li>
          The answer says what the checks found: <C>stops</C>, <C>advice</C>, <C>cantCheck</C> and <C>passed</C>. {SAVED_WORDS.leftOut}
        </li>
        <li>A key that writes back can save a draft, a member&apos;s too. A new draft replaces the one before it.</li>
        <li>A zip that is refused leaves the pass working until its time is up. The pass stops when the key it came from does.</li>
      </UL>
      <P>What the upload answers when it takes no page:</P>
      <Fields head={["Code", "Status", "Message"]} rows={UPLOAD_ERRORS.map(errorRow)} />
    </>
  );
}

/**
 * Sign in with YouGrow for apps (website builder 9, MCP_SIGN_IN_ENABLED): OAuth 2.1 as the MCP
 * authorization spec asks, so an app connects with the server's address alone.
 */
function SignInSection({ origin, sites, lovable }: { origin: string; sites: string; lovable: boolean }) {
  const hour = Math.round(SIGN_IN_LIMITS.accessMs / 60_000);
  const idle = Math.round(SIGN_IN_LIMITS.refreshIdleMs / 86_400_000);
  const most = Math.round(SIGN_IN_LIMITS.connectionMs / 86_400_000);
  const config = JSON.stringify({ mcpServers: { "yougrow-sites": { url: sites } } }, null, 2);
  return (
    <>
      <H2 id="sign-in">Sign in with YouGrow</H2>
      <P>
        An app can also connect with the address alone, and no key: the person signs in to YouGrow in their browser, picks a brand and
        presses Allow. YouGrow keeps the connection as one of the person&apos;s Work keys, so it sees what a key for that brand would, and
        Disconnect on Work keys ends it within a minute.
      </P>
      <Code title="An MCP client's settings">{config}</Code>
      <P>
        Antigravity&apos;s own <C>mcp_config.json</C> names the address as <C>serverUrl</C>, which is what <C>agy mcp add</C> writes.
      </P>
      <UL>
        <li>
          A call with no key answers 401 with <C>WWW-Authenticate: Bearer</C>, naming <C>resource_metadata</C> and the one scope,{" "}
          <C>sites</C> here and <C>work</C> on Work&apos;s server (RFC 9728).
        </li>
        <li>
          Each server&apos;s document is at <C>{`${origin}/.well-known/oauth-protected-resource/api/mcp/sites`}</C> and{" "}
          <C>/api/mcp/work</C> after the same prefix; the bare <C>/.well-known/oauth-protected-resource</C> names Sites. The
          authorization server&apos;s is at <C>{`${origin}/.well-known/oauth-authorization-server`}</C>, with this copy&apos;s address
          as the issuer.
        </li>
        <li>
          An app names itself by its own client ID metadata document, an https address YouGrow reads, or registers at{" "}
          <C>/oauth/register</C> and shows as Unverified. Apps have no secret: PKCE with <C>S256</C> is required, and the{" "}
          <C>resource</C> must be one of the two servers&apos; exact addresses.
        </li>
        <li>
          Codes from <C>/oauth/authorize</C> work once, for {Math.round(SIGN_IN_LIMITS.codeMs / 60_000)} minutes. <C>/oauth/token</C>{" "}
          gives an access token for {hour} minutes and a refresh token that changes on each use; a refresh token used again once its
          replacement is in use ends the connection. A connection ends after {idle} days unused and after {most} days at most. <C>/oauth/revoke</C> takes a token back.
        </li>
        <li>
          Return addresses are https, or this computer at any port. A key left in an app&apos;s settings is used instead of signing in.
        </li>
        {lovable ? (
          <li>
            A sign in opens the one server it asked for. Lovable&apos;s AI can open <a href="#products">Products</a> on this one too.
          </li>
        ) : null}
      </UL>
    </>
  );
}
