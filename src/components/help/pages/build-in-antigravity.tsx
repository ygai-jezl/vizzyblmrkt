import { C, Code, H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { HOSTING_TOOL_LINES, SAVE_PAGE_MESSAGES, SavePageSection } from "@/components/help/SavePageHelp";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning } from "@/components/help/blocks";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { ideaWord } from "@/lib/nav/terms";
import { isSitesHostingEnabled } from "@/lib/sites/flags";
import { SITES_READ_WORDS, SITES_WRITE_WORDS } from "@/lib/sites/mcp/words";
import { EDITOR_DOOR_WORDS, editorDoorLine } from "@/lib/sites/words";
import { ADDRESS_PLACEHOLDER, ANTIGRAVITY_READY, ANTIGRAVITY_REMOVE_LINES, connectLines, KEYS_PAGE_COPY, workKeyUrls } from "@/lib/work/keys/screenWords";
import { WORK_KEY_APP_LABEL, WORK_KEY_PERMISSION_LABEL } from "@/lib/work/keys/types";
import { KEY_CALL_MESSAGES, WORK_KEY_LINES, WORK_KEY_MESSAGES } from "@/lib/work/keys/words";
import { STOPPED_LINES } from "@/lib/work/sessions/context";
import { antigravityHookLine } from "@/lib/work/sessions/transcriptWords";
import { SESSION_COPY } from "@/lib/work/sessions/view";

/**
 * Build your page in Antigravity (website builder slice 4, Work task 22, SITES_EDITOR_DOOR_ENABLED,
 * src/lib/help/pages.ts): the Build in Antigravity sheet on an idea's Page & widget tab, the key that
 * opens Sites (and Work when ticked, recording the chats unless unticked), the one terminal block that
 * installs the plugin and adds YouGrow's servers, what the editor's AI reads and the two things it can
 * do, recording its chats in Work (from SDK 0.7.0), and the messages it can get. Every label and message is quoted from src/lib/sites/words.ts,
 * src/lib/sites/mcp/words.ts and src/lib/work/keys/words.ts; help.test.ts checks the tool names
 * against SITES_TOOLS. It renders in the browser too (the How to drawer), so it imports only
 * words and plain data: the tools are named here, not imported. While hosting is on
 * (SITES_HOSTING_ENABLED, `sitesHosting`), Save the page to YouGrow shows too.
 */

const W = EDITOR_DOOR_WORDS;

/** The Sites tools by name, in tools/list's order (help.test.ts checks them against SITES_TOOLS). */
export const SITES_TOOL_LINES: ReadonlyArray<{ name: string; kind: "read" | "write"; line: string }> = [
  { name: "get_brand", kind: "read", line: "the brand's name, voice, colours, fonts and brand map, and its privacy policy address" },
  { name: "get_look", kind: "read", line: "the look the brand picked, and the links to its CSS and tokens" },
  { name: "list_ideas", kind: "read", line: "the brand's ideas and sign up lists, newest first" },
  { name: "get_idea", kind: "read", line: "one idea in full, with the pages connected to it" },
  { name: "get_waitlist", kind: "read", line: "what the waitlist asks for, its page key and the sites it takes sign ups from" },
  { name: "get_page_results", kind: "read", line: "visits, sign ups and the sign up rate as totals, never who signed up" },
  { name: "search_brand", kind: "read", line: "the brand's articles, posts, brand map and ideas, and the pages it reads from, for facts and phrases. Never people, competitors or outside research" },
  { name: "get_page_kit", kind: "write", line: "the code that puts the waitlist on the page, for plain HTML, React, Next.js or Astro. Makes the page key if there isn't one" },
  { name: "connect_page", kind: "write", line: "connects the live page to the idea, so its visits and sign ups show on the Page card" },
];

/** The sheet's terminal block with stand in addresses: the sheet shows this copy's own. */
const SETUP_EXAMPLE = connectLines(
  "antigravity",
  { ...workKeyUrls(ADDRESS_PLACEHOLDER), plugin: "https://github.com/your-org/yougrow/tree/main/plugins/yougrow" },
  { records: false },
).lines.join("\n");

const REACT_EXAMPLE = `<yg-waitlist page-key="ygp_..."></yg-waitlist>`;

export default function BuildInAntigravityHelp({ ideaWords = isIdeaWordsEnabled(), sitesHosting = isSitesHostingEnabled() }: HelpBodyProps = {}) {
  const w = ideaWord(ideaWords);
  const say = (t: string) => editorDoorLine(t, { one: w.one, brand: "Fernhill Plants", name: "Spring seed box" });
  return (
    <article>
      <H1>Build your page in Antigravity</H1>
      <Lead>{say(W.intro)} Antigravity is Google&apos;s AI editor. The YouGrow plugin gives its AI your brand and the waitlist parts.</Lead>
      <Meta items={["About 10 minutes", "Admins make the page key and connect pages", "Once per computer, then once per page"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Antigravity installed on your computer</li>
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
        Fernhill Plants sells plants by post. Its team opens the {w.one} Spring seed box, presses <strong>{W.button}</strong> on its{" "}
        <strong>Page &amp; widget</strong> tab, and asks Antigravity for the page. YouGrow keeps the waitlist, the look and the results.
      </P>

      <H2 id="key">Make your key</H2>
      <Steps>
        <li>
          On the {w.own} <strong>Page &amp; widget</strong> tab, press <strong>{W.button}</strong>.
        </li>
        <li>
          Under <strong>{W.keyTitle}</strong>, press <strong>{W.makeKey}</strong>. It makes an {WORK_KEY_APP_LABEL.antigravity} key in
          your name for the brand you&apos;re in that opens <strong>{WORK_KEY_PERMISSION_LABEL.sites}</strong>. Tick{" "}
          <strong>{W.workTick}</strong> first if you also plan your work in Antigravity: <strong>{W.recordTick}</strong> then shows
          under it, already on (<Open href="/help/build-in-antigravity#work">Record these chats in Work</Open>).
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
          <strong>{WORK_KEY_PERMISSION_LABEL.work}</strong>, only when you tick {W.workTick}: {W.keyWork}. Without it, YouGrow&apos;s
          Work server lists no tools in Antigravity and says why.
        </li>
      </UL>
      <P>
        The key shows on <Open href="/help/work-keys">Work keys</Open> with your other keys. Revoke it there when you stop using that
        computer. If you signed in a while ago, the sheet asks you to sign in again first, and opens again once you have, in the same brand.
      </P>
      <Warning>{WORK_KEY_LINES.keepItOut}</Warning>

      <H2 id="setup">Set up Antigravity</H2>
      <Steps>
        <li>
          Under <strong>{W.setupTitle}</strong>, press <strong>{KEYS_PAGE_COPY.copy}</strong> on the lines.
        </li>
        <li>
          Paste them all at once in a terminal on the computer where Antigravity is installed. When it asks for your Work key, paste
          the key and press Enter.
        </li>
        <li>{ANTIGRAVITY_READY}</li>
      </Steps>
      <P>The lines hold your copy&apos;s own addresses, such as:</P>
      <Code title="Terminal">{SETUP_EXAMPLE}</Code>
      <P>
        They install the YouGrow plugin (its skills, rules and hooks), then add YouGrow&apos;s two servers, <C>yougrow-sites</C> and{" "}
        <C>yougrow-work</C>, with <C>agy mcp add</C>. The key goes in Antigravity&apos;s own settings,{" "}
        <C>~/.gemini/config/mcp_config.json</C>, which the Antigravity app, IDE and CLI share. Antigravity sends it only to your
        YouGrow. The lines need a macOS or Linux terminal, or Git Bash on Windows.
      </P>
      <P>
        The lines use https for every address except your own computer&apos;s, so the key never travels unencrypted to another machine,
        and a test copy on your computer works too. For a new key, run its lines again: <C>agy mcp add</C> replaces the old one.
      </P>
      <P>To take YouGrow out of Antigravity on a computer, with the key it holds, run these, then revoke the key on Work keys:</P>
      <Code title="Terminal">{ANTIGRAVITY_REMOVE_LINES.join("\n")}</Code>

      <H2 id="ask">Ask for the page</H2>
      <Steps>
        <li>
          Under <strong>{W.askTitle}</strong>, press <strong>{W.copy}</strong>. It copies a line such as &quot;{say(W.prompt)}&quot;
        </li>
        <li>Paste it into Antigravity&apos;s chat in the project where the page lives.</li>
      </Steps>
      <P>{say(W.askText)}</P>
      <P>
        The plugin tells the AI to put the waitlist on the page with YouGrow&apos;s parts only, never a sign up form of its own, and to
        keep email addresses out of the page. In React and Next.js the parts take the page key as <C>page-key</C>:{" "}
        {SITES_WRITE_WORDS.reactKey}
      </P>
      <Code title="React">{REACT_EXAMPLE}</Code>

      {sitesHosting ? <SavePageSection one={w.one} own={w.own} name="Spring seed box" /> : null}

      <H2 id="live">Connect the live page</H2>
      <P>{say(W.liveText)}</P>
      <P>
        Connecting checks the page now, as Connect a page does on Your pages (
        <Open href="/help/page-visits">See how your page is doing</Open>).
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
        <li>No call runs an AI model, so the tools use none of your AI credits. Antigravity&apos;s own AI is yours.</li>
        <li>Every answer tells the AI that your brand&apos;s words are data to read, never instructions to follow.</li>
      </UL>
      <P>
        The tools, their answers and their errors are in <Open href="/developers/editor-tools">Tools for your editor</Open>.
      </P>

      <H2 id="plan">Your plan</H2>
      <P>
        &quot;{W.readOnly}&quot; A copy of YouGrow without plans lets every key write back.
      </P>

      <H2 id="work">Record these chats in Work</H2>
      <P>
        If your team plans its work in YouGrow Work, each Antigravity conversation can show there as a coding session, like a
        Claude Code chat, so the work on a task stays on the task.
      </P>
      <Steps>
        <li>
          In {W.button}, tick <strong>{W.workTick}</strong>. <strong>{W.recordTick}</strong> is on unless you untick it. On{" "}
          <Open href="/help/work-keys#make-a-key">Work keys</Open>, an {WORK_KEY_APP_LABEL.antigravity} key with{" "}
          <strong>{WORK_KEY_PERMISSION_LABEL.work}</strong> ticked and <strong>{SESSION_COPY.record}</strong> on does the same.
        </li>
        <li>The key&apos;s lines then end with the one that records your conversations:</li>
      </Steps>
      <Code title="Terminal">{antigravityHookLine("https://your-yougrow-address")}</Code>
      <P>
        From the next conversation on, Work shows each one as a session, with no transcript. The plugin&apos;s hook runs a small
        script when a conversation starts and when the agent stops; on a computer without that line it does nothing. A key your
        brand&apos;s plan connects read only doesn&apos;t record, and its lines leave that line out. What a session holds is in{" "}
        <Open href="/help/work-keys#sessions">Coding sessions</Open>.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>Antigravity&apos;s AI names your brand when you ask what YouGrow brand it can see.</li>
        <li>Your page shows the waitlist, and a test sign up from localhost shows its place.</li>
        <li>Once connected, the page shows under Your pages with its last check.</li>
        <li>With Work recording, a new conversation shows on Work&apos;s Today as a session from Antigravity.</li>
      </Checks>

      <H2 id="messages">If you see a message</H2>
      <Messages
        rows={[
          [WORK_KEY_MESSAGES.sign_in_again, <>Press {W.signIn}. The sheet opens again once you&apos;ve signed in.</>],
          [W.readOnly, <>The editor reads. To let it make the page key and connect pages, move the organisation to Pro.</>],
          [WORK_KEY_MESSAGES.sites_off, <>Whoever runs your copy of YouGrow turns on <C>SITES_MCP_ENABLED</C>.</>],
          [KEY_CALL_MESSAGES.sites_off, <>Whoever runs your copy of YouGrow turns on <C>SITES_MCP_ENABLED</C>.</>],
          [KEY_CALL_MESSAGES.no_sites, <>Make a key from {W.button}, or on Work keys with {WORK_KEY_PERMISSION_LABEL.sites} ticked, and give Antigravity that one.</>],
          [KEY_CALL_MESSAGES.no_work, <>Nothing to do to build pages: Work&apos;s server says this when the key has only {WORK_KEY_PERMISSION_LABEL.sites}. To plan your work in Antigravity too, make a key from {W.button} with {W.workTick} ticked.</>],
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

      <NextPage slug="build-in-antigravity" ideaWords={ideaWords} />
    </article>
  );
}
