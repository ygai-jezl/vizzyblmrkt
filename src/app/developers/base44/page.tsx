import Link from "next/link";
import { notFound } from "next/navigation";
import { C, Code, H1, H2, Lead, Note, OL, P, UL } from "@/components/developers/Doc";
import { docsOrigin } from "@/lib/developers/flags";
import { isBase44ConnectEnabled } from "@/lib/connect/flags";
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
  const snippet = `<script src="${origin}/sites.js" defer></script>
<yg-waitlist key="ygp_..."></yg-waitlist>`;
  return (
    <article>
      <H1>Apps built with Base44</H1>
      <Lead>
        A Base44 app sends each user&apos;s state to YouGrow from one backend function, and YouGrow sends the lifecycle emails: the
        welcome, getting started and nudges. You don&apos;t write the code yourself: YouGrow gives you a prompt for Base44&apos;s AI
        chat, and this page is what that AI reads.
      </Lead>
      <Note>
        In YouGrow, <strong>Products → Connect a product</strong> asks how your app is built. Choose <strong>Base44</strong> and it
        gives you the key id and the prompt to paste. The steps, for the people who use it, are in{" "}
        <Link href="/help/grow-your-base44-app">Grow your Base44 app</Link>. Every field YouGrow takes is in{" "}
        <Link href="/developers/users">Sending users</Link>.
      </Note>

      <H2 id="before">Before you start</H2>
      <UL>
        <li>
          A product in YouGrow, with its <strong>key id</strong> (<C>ygk_…</C>, public) and <strong>secret</strong> (shown once).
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
        Only if the app asks people whether they want marketing email: keep the answer on the user, and send{" "}
        <C>consent: &quot;consent&quot;</C> when they said yes and <C>consent: &quot;none&quot;</C> when they didn&apos;t. When
        someone turns marketing email off later, send <C>subscribed: false</C>. If the app never asks, leave both out: welcome and
        getting started emails need no consent.
      </P>

      <H2 id="deletion">Deleting an account</H2>
      <P>When the app deletes an account, erase the person in YouGrow too, in the same backend function:</P>
      <Code title="TypeScript">{base44DeleteCode()}</Code>

      <H2 id="backfill">People you already have</H2>
      <P>
        Run <C>{BASE44_BACKFILL_FUNCTION}</C> once, as an admin, to send the people who signed up before you connected. It sends
        each with their real sign up date, so no one gets a late welcome: sign up journeys only enrol people inside their window.
        The SDK sends them {V2_LIMITS.maxBatch} a call.
      </P>
      <Code title={`${BASE44_BACKFILL_FUNCTION}/entry.ts`}>{base44BackfillCode(code)}</Code>

      <H2 id="check">Check it works</H2>
      <OL>
        <li>
          Sign in to the app with a test account. It shows in YouGrow under <strong>Products</strong>, your product,{" "}
          <strong>Events</strong>, within a minute.
        </li>
        <li>
          In YouGrow, <strong>Users → Look up</strong> finds it by its Base44 user id, with <C>signedUpAt</C> and <C>email</C>.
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
            put the script and the element in the page&apos;s body, next to Base44&apos;s own scripts (
            <C>{"<Base44Scripts />"}</C>). The page key (<C>ygp_…</C>) is on the launch&apos;s <strong>Page &amp; widget</strong>{" "}
            tab, and it&apos;s public.
          </P>
          <Code title="HTML">{snippet}</Code>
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
    </article>
  );
}
