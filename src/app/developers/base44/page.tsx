import Link from "next/link";
import { notFound } from "next/navigation";
import { C, Code, H1, H2, Lead, Note, OL, P, UL } from "@/components/developers/Doc";
import { docsOrigin } from "@/lib/developers/flags";
import { isBase44ConnectEnabled, isBase44McpEnabled } from "@/lib/connect/flags";
import {
  BASE44_BACKFILL_FUNCTION,
  BASE44_FUNCTION,
  BASE44_SECRET,
  base44BackfillCode,
  base44DeleteCode,
  base44FetchCode,
  base44FunctionCode,
} from "@/lib/connect/base44Code";
import { V2_LIMITS, V2_PATHS } from "@/lib/connect/v2/contract";
import { isSitesPanelEnabled, isSitesTagVerifyEnabled } from "@/lib/sites/flags";
import { kitFiles } from "@/lib/sites/mcp/pageKit";
import { PRODUCTS_WORDS } from "@/lib/sites/mcp/words";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
import { connectLines } from "@/lib/work/keys/screenWords";
import { connectUrlsFor } from "@/lib/work/keys/screen";
import { PAGE_ADDRESS_WORDS } from "@/lib/sites/words";
import { TAG_NAME } from "@/lib/types/pageTag";

/**
 * /developers/base44 (BASE44_CONNECT_ENABLED): how a Base44 app sends its users to YouGrow from a
 * backend function. The code comes from base44Code.ts, the same code the prompt for Base44's AI
 * gives, so the two never drift. Served and listed in llms.txt only while the switch is on.
 */
export default function Base44Docs() {
  if (!isBase44ConnectEnabled()) notFound();
  const origin = docsOrigin();
  const code = { origin, keyId: "ygk_..." };
  const waitlist = isSitesPanelEnabled();
  // Page addresses proven by a tag (SITES_TAG_VERIFY_ENABLED).
  const tagAddresses = waitlist && isSitesTagVerifyEnabled();
  // The same files get_page_kit gives for a Base44 app: React keeps key for itself, so the part takes page-key.
  const kit = kitFiles("base44", { script: `${origin}/sites.js`, pageKey: "ygp_...", lookCss: null });
  // Route 2 (BASE44_MCP_ENABLED): Base44's AI calls YouGrow itself, with the settings Work keys shows.
  const ai = isBase44McpEnabled() ? connectLines("base44", connectUrlsFor(origin, true)) : null;
  return (
    <article>
      <H1>Apps built with Base44</H1>
      <Lead>
        A Base44 app sends each user&apos;s state to YouGrow from one backend function, and YouGrow sends the lifecycle emails: the
        welcome, getting started and nudges. You don&apos;t write the code yourself: YouGrow gives you a prompt for Base44&apos;s AI
        chat, and this page is what that AI reads.
      </Lead>
      <Note>{BASE44_WORDS.beta}</Note>
      <Note>
        In YouGrow, <strong>Products → Connect a product</strong> asks how your app is built. Choose <strong>Base44</strong> and it
        gives you the key id and the prompt to paste. The steps, for the people who use it, are in{" "}
        <Link href="/help/grow-your-base44-app">Grow your Base44 app</Link>. Every field YouGrow takes is in{" "}
        <Link href="/developers/users">Sending users</Link>.
      </Note>

      <H2 id="before">Before you start</H2>
      <UL>
        <li>
          A product in YouGrow, with its <strong>key id</strong> (<C>ygk_…</C>, public) and <strong>secret</strong> (private: it goes only in Base44&apos;s Secrets).
        </li>
        <li>An app that asks people to sign in. With no sign in, there are no users to send.</li>
        <li>Backend functions, which every Base44 plan has.</li>
      </UL>

      <H2 id="secret">The secret</H2>
      <P>
        The secret goes in Base44&apos;s Secrets, named <C>{BASE44_SECRET}</C>. When Base44&apos;s AI asks for it with a{" "}
        <strong>Set secrets</strong> request, enter it in that form, or add it yourself on the app&apos;s <strong>Secrets</strong>{" "}
        page. Never paste it into the chat: Base44 takes known keys out of a message, but not ours.
      </P>
      <P>
        The key id and the YouGrow address aren&apos;t secret, so the function holds them as they are. After you add or change the
        secret, publish the app again so the live app has it.
      </P>

      <H2 id="function">The function</H2>
      <P>
        A backend function named <C>{BASE44_FUNCTION}</C> sends the signed in person with{" "}
        <C>{`PATCH ${origin}${V2_PATHS.user}`}</C>, using the Base44 user&apos;s <C>id</C> as the user id. It never takes a user id
        from the request: anyone can call a backend function&apos;s address, so a function that sent whoever a request named would
        let a stranger make writes, and spend your key&apos;s limit, for any user.
      </P>
      <Code title={`${BASE44_FUNCTION}/entry.ts`}>{base44FunctionCode(code)}</Code>
      <P>
        If the <C>npm:@yougrowai/node</C> import won&apos;t load, send the same body with <C>fetch</C>. It&apos;s HTTP Basic auth:
        the key id is the username and the secret the password.
      </P>
      <Code title="With fetch">{base44FetchCode()}</Code>

      <H2 id="signups">New sign ups</H2>
      <P>
        The app calls <C>{`base44.functions.invoke("${BASE44_FUNCTION}", {})`}</C> right after someone signs up, and each time
        they sign in, on every Base44 plan. Not from a workflow: a workflow has no one signed in.
      </P>
      <P>Sending the same state again is harmless, and each sign in catches up anything a failed call missed.</P>

      <H2 id="consent">Consent and opt outs</H2>
      <P>
        Only if the app asks people whether they want marketing email: keep the answer on the user, in a field with no default, and
        send <C>consent: &quot;consent&quot;</C> when they said yes and <C>consent: &quot;none&quot;</C> when they didn&apos;t. When
        someone turns marketing email off later, keep that in a field of its own and send <C>subscribed: false</C>, and{" "}
        <C>subscribed: true</C> when they turn it back on: call the function as soon as they change it. Never send{" "}
        <C>subscribed: false</C> for a box left unticked at sign up, which would stop the welcome and the getting started emails too.
        Leave <C>consent</C> out for anyone who was never asked, such as people who joined before the app asked: YouGrow keeps the
        answer it has.
      </P>
      <P>
        If the app never asks, leave both out. People still get the welcome and the getting started emails, which need no yes.
        Marketing needs one, such as offers, news and the journeys that follow getting started. To send people marketing, ask with a box
        where they sign up, unticked to start with. Base44&apos;s own login page can&apos;t be changed, so an app that uses it asks once, on the first
        screen after someone signs in.
      </P>
      <P>
        In an older journey, the getting started emails may still be marked as marketing. To change that, see{" "}
        <Link href="/help/troubleshooting#only-welcome">Only the welcome email arrives</Link>.
      </P>

      <H2 id="deletion">Deleting an account</H2>
      <P>
        When the app deletes an account, erase the person in YouGrow first, in the same backend function. If that fails, stop and ask
        them to try again, so no one stays in YouGrow by mistake. With <C>fetch</C>, an answer that isn&apos;t <C>ok</C> is a failure
        too. The person is the one signed in, or one an admin of the app is deleting: check which in the function, never from the
        request alone.
      </P>
      <Code title="TypeScript">{base44DeleteCode()}</Code>
      <P>
        If the app&apos;s own delete then fails, they come back the next time they sign in, without the history YouGrow had. Someone you
        remove by hand in Base44 stays in YouGrow: erase them there too, on the product&apos;s <strong>Users</strong> tab.
      </P>
      <P>
        Before you revoke the product&apos;s key, take this code out of the app and publish. Without the key the erase fails, so no one
        could delete their account.
      </P>

      <H2 id="backfill">People you already have</H2>
      <P>
        Run <C>{BASE44_BACKFILL_FUNCTION}</C> once, as an admin, to send the people who signed up before you connected. It sends
        each with their real sign up date, so no one gets a late welcome: sign up journeys only enrol people inside their window.
        The SDK sends them {V2_LIMITS.maxBatch} a call.
      </P>
      <P>
        Do this last. Its <C>stateOf</C> has to send all that <C>{BASE44_FUNCTION}</C> does by then, with the app&apos;s getting started
        steps and facts: YouGrow takes a step it was never sent as not done, and would ask people to do what they&apos;ve already done.
        The one signed in here is the admin, so read each person&apos;s own records with <C>base44.asServiceRole</C>, filtered by their
        id. Running it again adds no one twice. If a live journey starts when something like a workspace is created, pause it first.
      </P>
      <Code title={`${BASE44_BACKFILL_FUNCTION}/entry.ts`}>{base44BackfillCode(code)}</Code>

      <H2 id="check">Check it works</H2>
      <OL>
        <li>
          Sign in to the app with a test account. It shows in YouGrow under <strong>Products</strong>, your product,{" "}
          <strong>Events</strong>, within a minute.
        </li>
        <li>
          On the same product, <strong>Users → Look up</strong> finds it by its Base44 user id, with <C>signedUpAt</C> and{" "}
          <C>email</C>.
        </li>
        <li>
          To check the key alone, a backend function can call <C>await yg.me()</C>. It answers with the product&apos;s name and
          environment, and holds no secret.
        </li>
        <li>
          Journeys start in test mode, where only people on a journey&apos;s test list get email. Add your test accounts there
          first.
        </li>
      </OL>
      <P>
        A <C>401</C> means a wrong key id or secret, and a <C>400</C> lists the fields to fix. The rest of the answers are in{" "}
        <Link href="/developers/users">Sending users</Link>.
      </P>

      {waitlist ? (
        <>
          <H2 id="waitlist">A waitlist on your pages</H2>
          <P>
            For people who haven&apos;t signed up yet, a launch&apos;s waitlist goes on any page of the app. Ask Base44&apos;s AI to
            put the script once in <C>index.html</C>, next to Base44&apos;s own scripts, and the waitlist part in a page or component.
            A Base44 app is React, which keeps <C>key</C> for itself, so the part takes the page key as <C>page-key</C>. The page key
            (<C>ygp_…</C>) is on the launch&apos;s <strong>Page &amp; widget</strong> tab, and it&apos;s public.
          </P>
          {kit.map((f) => (
            <Code key={f.where} title={f.where}>
              {f.code}
            </Code>
          ))}
          {tagAddresses ? (
            <P>
              A page takes sign ups only on an address the brand has proven. You can&apos;t add DNS records to a <C>base44.app</C>{" "}
              address, so prove it with a tag: add the address under <strong>{PAGE_ADDRESS_WORDS.title}</strong> on the same tab, have
              Base44&apos;s AI put the tag it gives (<C>{`<meta name="${TAG_NAME}" content="…">`}</C>) in the head of the app&apos;s
              home page, in <C>index.html</C>, publish, then press <strong>{PAGE_ADDRESS_WORDS.check}</strong>. The tag only counts in
              the head of the page as sent, and it is checked once a week, so leave it in place. A domain of your own, verified in
              YouGrow, works too. The parts and their settings are in <Link href="/developers/page-components">Page components</Link>.
            </P>
          ) : (
            <P>
              A page takes sign ups only on one of your verified domains. You can&apos;t add DNS records to a <C>base44.app</C>{" "}
              address, so connect your own domain in Base44 first, then verify it in YouGrow. The parts and their settings are in{" "}
              <Link href="/developers/page-components">Page components</Link>.
            </P>
          )}
        </>
      ) : null}

      {ai ? (
        <>
          <H2 id="base44-ai">Let Base44&apos;s AI call YouGrow</H2>
          <P>
            Once the app is connected, Base44&apos;s AI can call YouGrow itself, with a key of its own: not the app secret, which
            only the app holds. In YouGrow, a Base44 product&apos;s <strong>Integration guide</strong> makes one, under{" "}
            <strong>{BASE44_WORDS.panel.ai.title}</strong>: it opens Sites and Products for that brand, and nothing in Work. Then add
            YouGrow to the Base44 workspace as a custom MCP server:
          </P>
          <Code title="In Base44">{ai.lines.join("\n")}</Code>
          <P>{ai.note}</P>
          <UL>
            <li>
              <C>get_connect_kit</C>: the product&apos;s key id, the name of the secret, the function to write and the whole prompt.{" "}
              {PRODUCTS_WORDS.secret}
            </li>
            <li>
              <C>check_connection</C>: whether a sign up has reached YouGrow, and how many people the app has sent, counted to 100.
            </li>
            <li>
              <C>propose_catalog</C>: the app&apos;s getting started steps and facts, for a person to review on the product&apos;s{" "}
              <strong>Learn from repo</strong> tab. Nothing changes until they add what they keep.
            </li>
            <li>
              <C>get_page_kit</C> with <C>stack</C> set to <C>base44</C>: the waitlist files above, with the launch&apos;s page key.
            </li>
          </UL>
          <P>
            Every tool, its arguments and its errors are in <Link href="/developers/editor-tools#products">Tools for your editor</Link>.
          </P>
        </>
      ) : null}
    </article>
  );
}
