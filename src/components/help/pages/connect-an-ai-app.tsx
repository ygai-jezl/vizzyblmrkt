import { C, H1, H2, H3, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { buildersHelp } from "@/lib/help/builders";
import type { HelpBodyProps } from "@/lib/help/pages";
import { SIGN_IN_LIMITS } from "@/lib/oauth/limits";
import { ALLOW_REFUSALS, ALLOW_WORDS, BUILDER_OFF_NEXT, LOVABLE_KEY_NEXT, PAGE_REFUSAL_NEXT, PAGE_REFUSAL_TITLE, PAGE_REFUSALS, SIGN_IN_CAN, STALE_WORDS } from "@/lib/oauth/words";
import { isSitesMcpEnabled, isSitesMoreEditorsEnabled } from "@/lib/sites/flags";
import { isWorkRulesEnabled } from "@/lib/work/flags";
import { ADDRESS_PLACEHOLDER, CONNECTED_APPS_COPY, KEY_CAN_RULES_WORDS, KEYS_PAGE_COPY, workKeyUrls } from "@/lib/work/keys/screenWords";

/**
 * Connect Claude, ChatGPT or another AI app (website builder 9, Work task 27, MCP_SIGN_IN_ENABLED,
 * src/lib/help/pages.ts): an AI app connects to YouGrow by its server's address and a sign in, with
 * no key to copy. It names Sites only while Sites' tools are on (SITES_MCP_ENABLED), as Work keys'
 * Connected apps box does, and suggesting a rule only while brands keep rules for their coding
 * agents (WORK_RULES_ENABLED, `workRules`). It points an app built with Lovable to that builder's own page
 * while a key can be made for its AI, which doesn't sign in (LOVABLE_MCP_ENABLED). The Allow screen's own words are quoted from src/lib/oauth/words.ts, and
 * the full story of a connection is on Work keys' help (#connected-apps). Claude's and ChatGPT's
 * steps follow their own help pages, read 22 Dec 2026. It renders in the browser too (the How to
 * drawer), so it imports only words and plain data.
 */

/** Stand ins for the copy's own addresses: Work keys shows this copy's. */
const URLS = workKeyUrls(ADDRESS_PLACEHOLDER);
const days = (ms: number) => Math.round(ms / 86_400_000);

export default function ConnectAnAiAppHelp({ ideaWords = isIdeaWordsEnabled(), sitesKeys = isSitesMcpEnabled(), moreEditors = isSitesMoreEditorsEnabled(), workRules = isWorkRulesEnabled(), builders = buildersHelp() }: HelpBodyProps = {}) {
  // The server an app adds first: Sites while its tools are on, else Work, the only one there is.
  const first = sitesKeys ? "Sites" : "Work";
  return (
    <article>
      <H1>Connect Claude, ChatGPT or another AI app</H1>
      <Lead>
        Add YouGrow&apos;s address in your AI app and it opens YouGrow in your browser to sign in. There&apos;s no key to copy: you pick a
        brand, press Allow, and the app can work with your brand.
      </Lead>
      <Meta items={["About 5 minutes", "Anyone in the brand", "Once per app"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>An AI app that connects to MCP servers by their address and signs in, such as Claude or ChatGPT</li>
            <li>Your copy of YouGrow reachable on the internet, for apps that run in the cloud</li>
          </>
        }
        unlocks={
          <>
            {sitesKeys ? <li>The app reads your brand, its look, its ideas and their waitlists</li> : null}
            <li>With Work, it reads and writes back your tasks, plans and the Log</li>
            <li>It shows under Connected apps on Work keys, where you can disconnect it</li>
          </>
        }
      />

      <H2 id="addresses">Your addresses</H2>
      <P>
        {sitesKeys ? "YouGrow has two servers, and each app adds one or both, by address." : "An app adds YouGrow's Work server by its address."}{" "}
        Open <Open href="/admin/work/keys">{KEYS_PAGE_COPY.title}</Open>: while you have no apps connected,{" "}
        <strong>{CONNECTED_APPS_COPY.title}</strong> lists {sitesKeys ? "them" : "it"} with your copy&apos;s own address. &quot;
        {CONNECTED_APPS_COPY.noneAdd}&quot; With stand ins:
      </P>
      <UL>
        {sitesKeys ? (
          <li>
            <strong>Sites</strong>, <C>{URLS.sites}</C>: for building pages for your ideas.
          </li>
        ) : null}
        <li>
          <strong>Work</strong>, <C>{URLS.mcp}</C>: for your tasks, plans and the Log.
        </li>
      </UL>
      <P>Add only the address, with no key and no header. A key left in the app&apos;s settings would stop it signing in.</P>

      <H2 id="claude">Claude</H2>
      <P>Claude on the web, on the desktop and on your phone shares its connectors. Its Free plan takes one custom connector.</P>
      <Steps>
        <li>
          In Claude, open <strong>Connectors</strong> in its settings, press <strong>+ Add</strong>, then <strong>Add custom connector</strong>.
        </li>
        <li>
          Paste the {first} address and press <strong>Continue</strong>. Under <strong>Sign-in method</strong>, keep <strong>OAuth</strong>, as
          Claude picks it, and press <strong>Add</strong>.
        </li>
        <li>
          When Claude asks you to sign in, your browser opens YouGrow. Pick the brand and press Allow (
          <Open href="/help/connect-an-ai-app#allow">Allow it</Open>).
        </li>
        {sitesKeys ? <li>For Work too, add the Work address the same way.</li> : null}
        <li>
          In a chat, press <strong>+</strong>, then <strong>Connectors</strong>, and turn YouGrow on for that chat.
        </li>
      </Steps>
      <P>
        On Claude Team and Enterprise, an owner adds the connector in <strong>Organization settings</strong>, under <strong>Connectors</strong>.
        Then each person finds it on their own Connectors page, presses <strong>Connect</strong> and signs in to YouGrow as themselves.
      </P>
      <P>Claude connects from its own servers, so a copy of YouGrow running only on your computer can&apos;t be reached from it.</P>

      <H2 id="chatgpt">ChatGPT</H2>
      <P>
        ChatGPT takes your own servers on its Business, Enterprise and Edu plans, on the web. An admin or owner adds them, or someone an admin
        lets create plugins.
      </P>
      <Steps>
        <li>
          Open <strong>Plugins</strong> in ChatGPT, press the plus button, then <strong>Add custom MCP server</strong>.
        </li>
        <li>
          Name it YouGrow {first}, and paste the {first} address under Connection.
        </li>
        <li>Set its authentication to OAuth.</li>
        <li>
          Tick <strong>I understand and want to continue</strong>, then press <strong>Create as a plugin</strong>. When ChatGPT asks you to sign
          in, your browser opens YouGrow: pick the brand and press Allow.
        </li>
        {sitesKeys ? <li>For Work too, add the Work address the same way, as YouGrow Work.</li> : null}
        <li>
          Install the plugin and start a new chat. Type <C>@</C> and pick it.
        </li>
      </Steps>

      <H2 id="other">Another app</H2>
      <P>
        Any app that adds an MCP server by its address and signs in works the same way: add the address, and the app opens YouGrow to sign in.
        Most apps publish a page about themselves at their own web address, and the Allow screen shows that address. An app that registers
        itself instead shows <strong>{ALLOW_WORDS.unverified}</strong>, with where YouGrow sends you back.
      </P>
      {builders.lovableAi ? (
        <P>
          Built your app with Lovable? Its AI connects with a key instead, which you make on your product&apos;s Integration guide (
          <Open href="/help/grow-your-lovable-app#lovable-ai">Let Lovable&apos;s AI propose your app&apos;s steps</Open>).
        </P>
      ) : null}
      {moreEditors && sitesKeys ? (
        <P>
          For Antigravity, Claude Code, Grok Build (Cursor) and VS Code, the lines to run are on an idea&apos;s Page &amp; widget tab (
          <Open href="/help/build-in-your-editor#sign-in">Sign in from your editor</Open>).
        </P>
      ) : null}

      <H2 id="allow">Allow it</H2>
      <Steps>
        <li>
          YouGrow&apos;s page opens in your browser. Sign in if it asks. If you signed in more than 10 minutes ago, it shows{" "}
          <strong>{STALE_WORDS.title}</strong>: press <strong>{STALE_WORDS.button}</strong>.
        </li>
        <li>
          Check the app&apos;s address under <strong>{ALLOW_WORDS.address}</strong>. Under <strong>{ALLOW_WORDS.whichBrand}</strong>, pick the
          brand. Under <strong>{ALLOW_WORDS.access}</strong>, pick <strong>{ALLOW_WORDS.readWrite}</strong> or{" "}
          <strong>{ALLOW_WORDS.readOnly}</strong>.
        </li>
        <li>
          Press <strong>{ALLOW_WORDS.allow}</strong>. YouGrow sends you back to the app, which can now use the server&apos;s tools.
        </li>
      </Steps>
      <P>
        The app acts as you, in that brand only. A connection ends after {days(SIGN_IN_LIMITS.refreshIdleMs)} days unused, and after{" "}
        {days(SIGN_IN_LIMITS.connectionMs)} days at most; the app then asks you to sign in again. More on what YouGrow checks is in{" "}
        <Open href="/help/work-keys#connected-apps">Apps that sign in</Open>.
      </P>

      <H2 id="can">What the app can do</H2>
      {sitesKeys ? (
        <>
          <H3>Sites</H3>
          <UL>
            {[...SIGN_IN_CAN.sites.read, ...SIGN_IN_CAN.sites.write].map((line) => (
              <li key={line}>{line}</li>
            ))}
          </UL>
          <P>{SIGN_IN_CAN.sites.never}</P>
        </>
      ) : null}
      <H3>Work</H3>
      <UL>
        {[...SIGN_IN_CAN.work.read, ...SIGN_IN_CAN.work.write, ...(workRules ? [KEY_CAN_RULES_WORDS.write] : [])].map((line) => (
          <li key={line}>{line}</li>
        ))}
      </UL>
      <P>{SIGN_IN_CAN.work.never}</P>
      <P>With Read only, the app reads and changes nothing. To record your chats in Work, connect your editor with a key instead.</P>

      <H2 id="disconnect">Disconnect an app</H2>
      <P>
        On <Open href="/admin/work/keys">{KEYS_PAGE_COPY.title}</Open>, under <strong>{CONNECTED_APPS_COPY.title}</strong>, press{" "}
        <strong>{CONNECTED_APPS_COPY.disconnect}</strong> on the app. It stops within a minute. What it already wrote in Work stays, marked with
        its name.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>The app names your brand when you ask what YouGrow brand it can see.</li>
        <li>
          It shows under {CONNECTED_APPS_COPY.title} on {KEYS_PAGE_COPY.title}, with when it was last used.
        </li>
      </Checks>

      <H2 id="messages">If you see a message</H2>
      <Messages
        rows={[
          [PAGE_REFUSAL_TITLE, <>{PAGE_REFUSAL_NEXT}</>],
          [PAGE_REFUSALS.unknown_app, <>Add the server in the app again, then sign in from there.</>],
          builders.lovableAi ? [PAGE_REFUSALS.lovable_key, <>{LOVABLE_KEY_NEXT}</>] : [PAGE_REFUSALS.builder_off, <>{BUILDER_OFF_NEXT}</>],
          [PAGE_REFUSALS.too_many, <>Wait a minute, then connect again from the app.</>],
          [ALLOW_REFUSALS.request_gone, <>Connect again from the app, and press Allow within 10 minutes.</>],
          [ALLOW_REFUSALS.connections_full_person, <>Disconnect an app you no longer use on Work keys, then connect again.</>],
          [ALLOW_REFUSALS.no_organisation, <>An admin sets up Work for the brand first.</>],
        ]}
      />

      <NextPage slug="connect-an-ai-app" ideaWords={ideaWords} />
    </article>
  );
}
