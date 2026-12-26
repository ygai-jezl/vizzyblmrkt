import { C, Code, H1, H2, H3, Lead, P, UL } from "@/components/developers/Doc";
import { HOSTING_TOOL_LINES, SAVE_PAGE_MESSAGES, SavePageSection } from "@/components/help/SavePageHelp";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning } from "@/components/help/blocks";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { ideaWord } from "@/lib/nav/terms";
import { SITES_READ_WORDS, SITES_WRITE_WORDS } from "@/lib/sites/mcp/words";
import { EDITOR_APPS, EDITOR_DOOR_WORDS, editorDoorLine, editorKeyName, editorLine, editorName, MORE_EDITORS_WORDS, SIGN_IN_DOOR_WORDS } from "@/lib/sites/words";
import { isSitesHostingEnabled } from "@/lib/sites/flags";
import { isMcpSignInEnabled } from "@/lib/work/flags";
import { SIGN_IN_LIMITS } from "@/lib/oauth/limits";
import {
  ADDRESS_PLACEHOLDER,
  ANTIGRAVITY_READY,
  ANTIGRAVITY_REMOVE_LINES,
  CLAUDE_REMOVE_LINES,
  connectLines,
  CONNECTED_APPS_COPY,
  GROK_PLUGIN_FOLDER,
  KEYS_PAGE_COPY,
  VSCODE_MCP_FILE,
  VSCODE_PLUGIN_LINK,
  signInConnectLines,
  workKeyUrls,
  type PluginRepo,
} from "@/lib/work/keys/screenWords";
import { WORK_KEY_PERMISSION_LABEL } from "@/lib/work/keys/types";
import { KEY_CALL_MESSAGES, WORK_KEY_LINES, WORK_KEY_MESSAGES } from "@/lib/work/keys/words";
import { STOPPED_LINES } from "@/lib/work/sessions/context";
import { antigravityHookLine, hookUpdateLine } from "@/lib/work/sessions/transcriptWords";
import { SESSION_COPY } from "@/lib/work/sessions/view";
import { SITES_TOOL_LINES } from "./build-in-antigravity";

/**
 * Build your page in your editor (website builder 8, Work task 26, SITES_MORE_EDITORS_ENABLED,
 * src/lib/help/pages.ts): Build in your editor on an idea's Page & widget tab, which sets up
 * Antigravity, Claude Code, Grok Build (Cursor) or VS Code with GitHub Copilot. The key is made for
 * the editor picked, and only step 2 changes with it. While the switch is on it replaces Build your
 * page in Antigravity, whose address sends people here. Every label, line and message is quoted from
 * src/lib/sites/words.ts and src/lib/work/keys/screenWords.ts. It renders in the browser too (the
 * How to drawer), so it imports only words and plain data. While hosting is on (SITES_HOSTING_ENABLED,
 * `sitesHosting`), Save the page to YouGrow shows too.
 */

const W = EDITOR_DOOR_WORDS;
const M = MORE_EDITORS_WORDS;
const S = SIGN_IN_DOOR_WORDS;

/** Stand ins for the sheet's own addresses: it shows this copy's. */
const REPO: PluginRepo = { slug: "your-org/yougrow", url: "https://github.com/your-org/yougrow", folder: "plugins/yougrow" };
const URLS = { ...workKeyUrls(ADDRESS_PLACEHOLDER), plugin: `${REPO.url}/tree/main/plugins/yougrow`, pluginRepo: REPO };
const BOTH = ["work", "sites"] as const;

/** Each editor's step 2, as the sheet shows it for a key that opens Sites and Work and records none. */
export const EDITOR_SETUP = {
  antigravity: connectLines("antigravity", URLS, { records: false, opens: BOTH }),
  claude_code: connectLines("claude_code", URLS, { records: false, opens: BOTH }),
  cursor: connectLines("cursor", URLS, { opens: BOTH }),
  vscode: connectLines("vscode", URLS, { opens: BOTH }),
};

/** Each editor's step 1 with Sign in with YouGrow (website builder 9), for Sites and Work: the lines with no key. */
export const EDITOR_SIGN_IN = {
  antigravity: signInConnectLines("antigravity", URLS, BOTH),
  claude_code: signInConnectLines("claude_code", URLS, BOTH),
  cursor: signInConnectLines("cursor", URLS, BOTH),
  vscode: signInConnectLines("vscode", URLS, BOTH),
};

const days = (ms: number) => Math.round(ms / 86_400_000);

const REACT_EXAMPLE = `<yg-waitlist page-key="ygp_..."></yg-waitlist>`;

export default function BuildInYourEditorHelp({ ideaWords = isIdeaWordsEnabled(), mcpSignIn = isMcpSignInEnabled(), sitesHosting = isSitesHostingEnabled() }: HelpBodyProps = {}) {
  const w = ideaWord(ideaWords);
  const say = (t: string) => editorDoorLine(t, { one: w.one, brand: "Fernhill Plants", name: "Rare plant box" });
  const claude = EDITOR_SETUP.claude_code;
  const grok = EDITOR_SETUP.cursor;
  const vscode = EDITOR_SETUP.vscode;
  return (
    <article>
      <H1>Build your page in your editor</H1>
      <Lead>
        {say(W.intro)} Pick Antigravity, Claude Code, Grok Build (Cursor) or VS Code with GitHub Copilot. The YouGrow plugin gives its AI
        your brand and the waitlist parts.
      </Lead>
      <Meta items={["About 10 minutes", "Admins make the page key and connect pages", "Once per computer, then once per page"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>One of the four editors on your computer</li>
            <li>
              Your site&apos;s domain verified, so the page can take real sign ups (
              <Open href="/help/waitlist-on-any-page#domain">Verify your domain</Open>)
            </li>
            <li>
              A look picked on <Open href="/help/brand-look">Brand › Look</Open> (optional: without one, the page keeps its own styles)
            </li>
          </>
        }
        unlocks={
          <>
            <li>A page in your own project with your waitlist in it, in your words and look</li>
            <li>Its visits and sign ups on the {w.own} Page card</li>
            <li>You host it wherever you like</li>
          </>
        }
      />
      <P>
        Fernhill Plants sells plants by post. Its team opens the {w.one} Rare plant box, presses <strong>{M.button}</strong> on its{" "}
        <strong>Page &amp; widget</strong> tab, picks Claude Code and asks it for the page. YouGrow keeps the waitlist, the look and the
        results.
      </P>

      <H2 id="editor">Pick your editor</H2>
      <P>
        On the {w.own} <strong>Page &amp; widget</strong> tab, press <strong>{M.button}</strong>. Under <strong>{M.editorTitle}</strong>, pick
        one:
      </P>
      <UL>
        {EDITOR_APPS.map((e) => (
          <li key={e}>
            <strong>{editorName(e)}</strong>: {M.about[e]}
          </li>
        ))}
      </UL>
      <P>{M.editorNote}</P>
      <P>
        Grok Build is Cursor&apos;s new name, and its files still sit in <C>~/.cursor</C>. If you use Claude Code inside VS Code, pick
        Claude Code: its lines set up the extension too.
      </P>

      {mcpSignIn ? <SignInSections say={say} /> : null}

      <H2 id="key">{mcpSignIn ? "With a key: make your key" : "Make your key"}</H2>
      {mcpSignIn ? (
        <P>
          Under <strong>{S.choiceTitle}</strong>, pick <strong>{S.withKey}</strong>. {S.withKeyAbout}
        </P>
      ) : null}
      <Steps>
        <li>
          Under <strong>{W.keyTitle}</strong>, press <strong>{W.makeKey}</strong>. It makes a key in your name for the brand you&apos;re in,
          for the editor you picked, that opens <strong>{WORK_KEY_PERMISSION_LABEL.sites}</strong>. It shows on{" "}
          <Open href="/help/work-keys">Work keys</Open> with the editor&apos;s name, such as {editorKeyName("Rare plant box", "claude_code")}.
        </li>
        <li>
          Tick <strong>{W.workTick}</strong> first if you also plan your work in that editor. For Antigravity and Claude Code,{" "}
          <strong>{W.recordTick}</strong> then shows under it, already on (<Open href="/help/build-in-your-editor#work">Record these chats in Work</Open>).
        </li>
        <li>{W.shownOnce}</li>
      </Steps>
      <P>{say(W.keyText)}</P>
      <P>{W.keyOpens}:</P>
      <UL>
        <li>
          <strong>{WORK_KEY_PERMISSION_LABEL.sites}</strong>: {W.keySites}
        </li>
        <li>
          <strong>{WORK_KEY_PERMISSION_LABEL.work}</strong>, only when you tick {W.workTick}: {editorLine(M.keyWork, "claude_code")}.
        </li>
      </UL>
      <P>
        Revoke the key on Work keys when you stop using that computer. If you signed in a while ago, the sheet asks you to sign in again
        first, and opens again once you have, with the same editor picked.
      </P>
      <Warning>{WORK_KEY_LINES.keepItOut}</Warning>

      <H2 id="setup">Set up your editor</H2>
      <P>
        Step 2 shows the lines for the editor you picked, with your copy&apos;s own addresses. Press <strong>{KEYS_PAGE_COPY.copy}</strong> on
        them. Every address is https except your own computer&apos;s, so the key never travels unencrypted to another machine, and a test copy
        on your computer works too. The examples below use stand ins.
      </P>

      <H3>{editorLine(M.setupTitle, "antigravity")}</H3>
      <P>
        Paste the lines all at once in a terminal on the computer where Antigravity is installed, and paste the key when they ask.{" "}
        {ANTIGRAVITY_READY}
      </P>
      <Code title="Terminal">{EDITOR_SETUP.antigravity.lines.join("\n")}</Code>
      <P>
        They install the YouGrow plugin, then add YouGrow&apos;s two servers, <C>yougrow-sites</C> and <C>yougrow-work</C>, with{" "}
        <C>agy mcp add</C>. The key goes in Antigravity&apos;s own settings, <C>~/.gemini/config/mcp_config.json</C>, which the Antigravity
        app, IDE and CLI share. The lines need a macOS or Linux terminal, or Git Bash on Windows. To take it off a computer:
      </P>
      <Code title="Terminal">{ANTIGRAVITY_REMOVE_LINES.join("\n")}</Code>

      <H3>{editorLine(M.setupTitle, "claude_code")}</H3>
      <P>{claude.intro}</P>
      <Code title="Terminal">{claude.lines.join("\n")}</Code>
      <P>{claude.note}</P>
      <P>To take YouGrow out of Claude Code on a computer, run these, then revoke the key on Work keys:</P>
      <Code title="Terminal">{CLAUDE_REMOVE_LINES.join("\n")}</Code>

      <H3>{editorLine(M.setupTitle, "cursor")}</H3>
      <P>{grok.plugin!.intro}</P>
      <Code title="Terminal">{grok.plugin!.lines.join("\n")}</Code>
      <P>{grok.plugin!.note}</P>
      <P>{grok.intro}</P>
      <Code title={grok.file!}>{grok.lines.join("\n")}</Code>
      <P>{grok.note}</P>
      <P>
        To take YouGrow out of Grok Build, delete the folder <C>{GROK_PLUGIN_FOLDER}</C> and the two servers from <C>{grok.file}</C>, then
        revoke the key on Work keys.
      </P>

      <H3>{editorLine(M.setupTitle, "vscode")}</H3>
      <P>{vscode.plugin!.intro}</P>
      <P>
        <strong>{VSCODE_PLUGIN_LINK}</strong> opens VS Code and asks you to confirm. {vscode.plugin!.note}
      </P>
      <P>{vscode.intro}</P>
      <Code title={VSCODE_MCP_FILE}>{vscode.lines.join("\n")}</Code>
      <P>{vscode.note}</P>
      <P>
        To take YouGrow out of VS Code, uninstall the YouGrow plugin from its Agent Customizations, take the two servers out of{" "}
        <C>{VSCODE_MCP_FILE}</C>, then revoke the key on Work keys.
      </P>

      <H2 id="ask">Ask for the page</H2>
      <Steps>
        <li>
          Under <strong>{W.askTitle}</strong>, press <strong>{W.copy}</strong>. It copies a line such as &quot;{say(W.prompt)}&quot;
        </li>
        <li>Paste it into your editor&apos;s chat in the project where the page lives. Start a new chat after you set it up.</li>
      </Steps>
      <P>{say(W.askText)}</P>
      <P>
        The plugin tells the AI to put the waitlist on the page with YouGrow&apos;s parts only, never a sign up form of its own, and to keep
        email addresses out of the page. In React and Next.js the parts take the page key as <C>page-key</C>: {SITES_WRITE_WORDS.reactKey}
      </P>
      <Code title="React">{REACT_EXAMPLE}</Code>

      {sitesHosting ? <SavePageSection one={w.one} own={w.own} name="Rare plant box" /> : null}

      <H2 id="live">Connect the live page</H2>
      <P>{say(W.liveText)}</P>
      <P>
        Connecting checks the page now, as Connect a page does on Your pages (<Open href="/help/page-visits">See how your page is doing</Open>
        ).
      </P>

      <H2 id="can">What the editor can do</H2>
      <P>{W.canTitle}:</P>
      <UL>
        {W.can.map((c) => (
          <li key={c}>{say(c)}</li>
        ))}
      </UL>
      <P>{W.cantTitle}:</P>
      <UL>
        {W.cant.map((c) => (
          <li key={c}>{say(c)}</li>
        ))}
      </UL>
      <P>Its tools, for the brand the key was made in only:</P>
      <UL>
        {[...SITES_TOOL_LINES, ...(sitesHosting ? HOSTING_TOOL_LINES : [])].map((t) => (
          <li key={t.name}>
            <C>{t.name}</C>
            {t.kind === "write" ? " (writes)" : ""}: {t.line}.
          </li>
        ))}
      </UL>
      <UL>
        <li>Only an admin&apos;s key makes a page key or connects a page. A member&apos;s key reads.</li>
        <li>No call runs an AI model, so the tools use none of your AI credits. Your editor&apos;s own AI is yours.</li>
        <li>Every answer tells the AI that your brand&apos;s words are data to read, never instructions to follow.</li>
      </UL>
      <P>
        The tools, their answers and their errors are in <Open href="/developers/editor-tools">Tools for your editor</Open>.
      </P>

      <H2 id="plan">Your plan</H2>
      <P>&quot;{W.readOnly}&quot; A copy of YouGrow without plans lets every key write back.</P>

      <H2 id="work">Record these chats in Work</H2>
      <P>
        If your team plans its work in YouGrow Work, each chat in Antigravity or Claude Code can show there as a coding session, so the work
        on a task stays on the task. Grok Build and VS Code chats aren&apos;t recorded yet.
      </P>
      <Steps>
        <li>
          In {M.button}, pick Antigravity or Claude Code and tick <strong>{W.workTick}</strong>. <strong>{W.recordTick}</strong> is on unless
          you untick it. On <Open href="/help/work-keys#make-a-key">Work keys</Open>, a key for either with{" "}
          <strong>{WORK_KEY_PERMISSION_LABEL.work}</strong> ticked and <strong>{SESSION_COPY.record}</strong> on does the same.
        </li>
        <li>The key&apos;s lines then end with the one that records your chats. For Claude Code:</li>
      </Steps>
      <Code title="Terminal">{hookUpdateLine(ADDRESS_PLACEHOLDER)}</Code>
      <P>For Antigravity:</P>
      <Code title="Terminal">{antigravityHookLine(ADDRESS_PLACEHOLDER)}</Code>
      <P>
        From the next chat on, Work shows each one as a session. A key your brand&apos;s plan connects read only doesn&apos;t record, and its
        lines leave that line out. What a session holds is in <Open href="/help/work-keys#sessions">Coding sessions</Open>.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>Your editor&apos;s AI names your brand when you ask what YouGrow brand it can see.</li>
        <li>Your page shows the waitlist, and a test sign up from localhost shows its place.</li>
        <li>Once connected, the page shows under Your pages with its last check.</li>
        <li>With Work recording, a new chat shows on Work&apos;s Today as a session.</li>
      </Checks>

      <H2 id="messages">If you see a message</H2>
      <Messages
        rows={[
          [WORK_KEY_MESSAGES.sign_in_again, <>Press {W.signIn}. The sheet opens again once you&apos;ve signed in.</>],
          [W.readOnly, <>The editor reads. To let it make the page key and connect pages, move the organisation to Pro.</>],
          [WORK_KEY_MESSAGES.sites_off, <>Whoever runs your copy of YouGrow turns on <C>SITES_MCP_ENABLED</C>.</>],
          [WORK_KEY_MESSAGES.vscode_off, <>Whoever runs your copy of YouGrow turns on <C>SITES_MORE_EDITORS_ENABLED</C>.</>],
          [KEY_CALL_MESSAGES.sites_off, <>Whoever runs your copy of YouGrow turns on <C>SITES_MCP_ENABLED</C>.</>],
          [KEY_CALL_MESSAGES.no_sites, <>Make a key from {M.button}, or on Work keys with {WORK_KEY_PERMISSION_LABEL.sites} ticked, and give your editor that one.</>],
          [KEY_CALL_MESSAGES.no_work, <>Nothing to do to build pages: Work&apos;s server says this when the key has only {WORK_KEY_PERMISSION_LABEL.sites}. To plan your work in your editor too, make a key from {M.button} with {W.workTick} ticked.</>],
          [SITES_WRITE_WORDS.adminKey, <>An admin presses Make a page key on the {w.own} Page &amp; widget tab, then ask again.</>],
          [SITES_WRITE_WORDS.adminConnect, <>An admin connects it on Your pages, or with their own key.</>],
          [SITES_READ_WORDS.noOrigins, <>Verify your site&apos;s domain, then add it on the {w.own} Page &amp; widget tab.</>],
          [SITES_WRITE_WORDS.componentsOff, <>Whoever runs your copy of YouGrow turns on <C>SITES_COMPONENTS_ENABLED</C>.</>],
          [SITES_WRITE_WORDS.pageKeysOff, <>Whoever runs your copy of YouGrow turns on <C>SITES_PAGE_KEYS_ENABLED</C>.</>],
          [SITES_WRITE_WORDS.pagesOff, <>Whoever runs your copy of YouGrow turns on <C>SITES_PAGES_ENABLED</C>, or paste the address in Your pages later.</>],
          [SITES_READ_WORDS.lookOff, <>Nothing to do: the page keeps its own styles.</>],
          [KEY_CALL_MESSAGES.plan_read_only, <>Reading still works. To let the editor write, move the organisation to Pro.</>],
          [STOPPED_LINES.sites_off, <>Whoever runs your copy of YouGrow turns on <C>SITES_MCP_ENABLED</C>.</>],
          ...(sitesHosting ? SAVE_PAGE_MESSAGES : []),
        ]}
      />

      <NextPage slug="build-in-your-editor" ideaWords={ideaWords} />
    </article>
  );
}

/**
 * How it connects and Sign in from your editor (website builder 9, MCP_SIGN_IN_ENABLED): the sheet's
 * choice, then each editor's lines with no key and how it signs in.
 */
function SignInSections({ say }: { say: (t: string) => string }) {
  return (
    <>
      <H2 id="connect">How it connects</H2>
      <P>
        Under <strong>{S.choiceTitle}</strong>, the sheet offers two ways. <strong>{S.signIn}</strong> is picked: {S.signInAbout}{" "}
        <strong>{S.withKey}</strong>: {S.withKeyAbout} It&apos;s the way Antigravity and Claude Code record your chats in Work. {S.editorNote}
      </P>

      <H2 id="sign-in">Sign in from your editor</H2>
      <P>
        With {S.signIn}, step 1 shows your editor&apos;s lines with each server&apos;s address and no key. Tick <strong>{W.workTick}</strong> to
        add Work&apos;s server too. Every address is https except your own computer&apos;s. The lines take off a YouGrow server added with a
        key before, since a key left in an editor&apos;s settings stops it signing in. The examples below use stand ins.
      </P>
      <P>
        Step 2, <strong>{S.signInTitle}</strong>, says how your editor signs in. You pick the brand and press Allow on YouGrow&apos;s page, as
        for any app (<Open href="/help/connect-an-ai-app#allow">Allow it</Open>). {S.workToo}
      </P>
      {EDITOR_APPS.map((e) => {
        const c = EDITOR_SIGN_IN[e];
        return (
          <div key={e}>
            <H3>{editorLine(S.addTitle, e)}</H3>
            {c.plugin ? <P>{c.plugin.intro}</P> : null}
            {c.plugin && c.plugin.lines.length ? <Code title="Terminal">{c.plugin.lines.join("\n")}</Code> : null}
            <P>{c.intro}</P>
            <Code title={c.file ?? "Terminal"}>{c.lines.join("\n")}</Code>
            <P>{c.note}</P>
            <P>{say(S.steps[e])}</P>
            {e === "cursor" ? <P>{S.grokPort}</P> : null}
          </div>
        );
      })}
      <P>
        {S.connected} A connection ends after {days(SIGN_IN_LIMITS.refreshIdleMs)} days unused, and after {days(SIGN_IN_LIMITS.connectionMs)}{" "}
        days at most: your editor then asks you to sign in again. To record your chats in Work, use {S.withKey} (
        <Open href="/help/build-in-your-editor#work">Record these chats in Work</Open>).
      </P>
      <P>
        Each editor shows under <strong>{CONNECTED_APPS_COPY.title}</strong> on <Open href="/admin/work/keys">{KEYS_PAGE_COPY.title}</Open>.
      </P>
    </>
  );
}
