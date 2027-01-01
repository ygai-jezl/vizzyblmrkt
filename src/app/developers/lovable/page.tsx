import Link from "next/link";
import { notFound } from "next/navigation";
import { C, Code, H1, H2, Lead, Note, OL, P, UL } from "@/components/developers/Doc";
import { docsOrigin } from "@/lib/developers/flags";
import { isBuilderAiOn } from "@/lib/connect/builders/on";
import { isLovableConnectEnabled } from "@/lib/connect/flags";
import {
  lovableDeleteCode,
  lovableEveryoneCode,
  lovableHeadCode,
  lovableNewerCode,
  lovableOlderCode,
  lovableSharedCode,
  lovableSignInCode,
} from "@/lib/connect/lovableCode";
import { LOVABLE_FILES, LOVABLE_MOVED_TITLE, LOVABLE_NEWER_PACKAGE, LOVABLE_SECRET } from "@/lib/connect/lovableNames";
import { LOVABLE_WORDS } from "@/lib/connect/lovableWords";
import { V2_LIMITS, V2_PATHS } from "@/lib/connect/v2/contract";
import { isSitesPanelEnabled, isSitesTagVerifyEnabled } from "@/lib/sites/flags";
import { kitFiles } from "@/lib/sites/mcp/pageKit";
import { LOVABLE_PRODUCTS_WORDS } from "@/lib/sites/mcp/words";
import { PAGE_ADDRESS_WORDS } from "@/lib/sites/words";
import { TAG_NAME } from "@/lib/types/pageTag";
import { connectUrlsFor } from "@/lib/work/keys/screen";
import { connectLines } from "@/lib/work/keys/screenWords";

/**
 * /developers/lovable (LOVABLE_CONNECT_ENABLED, Work task 85): how a Lovable app sends its users to
 * YouGrow from its own server code, on either of Lovable's stacks. The code comes from lovableCode.ts,
 * the same code the prompt for Lovable's AI gives, so the two never drift. Served and listed in llms.txt
 * only while the switch is on. With LOVABLE_MCP_ENABLED, the key and the settings Lovable's AI
 * calls YouGrow with too, as Work keys shows them.
 */
export default function LovableDocs() {
  if (!isLovableConnectEnabled()) notFound();
  const origin = docsOrigin();
  const waitlist = isSitesPanelEnabled();
  // Page addresses proven by a tag (SITES_TAG_VERIFY_ENABLED).
  const tagAddresses = waitlist && isSitesTagVerifyEnabled();
  const ai = isBuilderAiOn("lovable") ? connectLines("lovable", connectUrlsFor(origin, true)) : null;
  // The part and its types, as get_page_kit gives them for React: React keeps key for itself, so the part takes page-key.
  const [, part, types] = kitFiles("react", { script: `${origin}/sites.js`, pageKey: "ygp_...", lookCss: null });
  const head = { script: `${origin}/sites.js`, ...(tagAddresses ? { tag: { name: TAG_NAME, content: "…" } } : {}) };
  return (
    <article>
      <H1>Apps built with Lovable</H1>
      <Lead>
        A Lovable app sends each user&apos;s state to YouGrow from its own server code, and YouGrow sends the lifecycle emails: the
        welcome, getting started and nudges. You don&apos;t write the code yourself: YouGrow gives you a prompt for your app&apos;s
        chat in Lovable, and this page is what Lovable&apos;s AI reads.
      </Lead>
      <Note>{LOVABLE_WORDS.beta}</Note>
      <Note>
        In YouGrow, <strong>Products → Connect a product</strong> asks how your app is built. Choose <strong>Lovable</strong> and it
        gives you the key id and the prompt to paste. The steps, for the people who use it, are in{" "}
        <Link href="/help/grow-your-lovable-app">Grow your Lovable app</Link>. Every field YouGrow takes is in{" "}
        <Link href="/developers/users">Sending users</Link>.
      </Note>

      <H2 id="before">Before you start</H2>
      <UL>
        <li>
          A product in YouGrow, with its <strong>key id</strong> (<C>ygk_…</C>, public) and <strong>secret</strong> (private: it goes only in Lovable&apos;s Secrets).
        </li>
        <li>An app that asks people to sign in. With no sign in, there are no users to send.</li>
        <li>
          If the app or its people came to Lovable from another tool, read{" "}
          <Link href="#moved">{LOVABLE_MOVED_TITLE}</Link>, below, before you send anyone.
        </li>
      </UL>

      <H2 id="kinds">Newer and older apps</H2>
      <P>
        Lovable has built apps in two ways, and this page has the code for both. Look in <C>package.json</C>. If it lists{" "}
        <C>{LOVABLE_NEWER_PACKAGE}</C>, this is a <strong>newer app</strong>, and its server code runs inside the app. If it
        doesn&apos;t, this is an <strong>older app</strong>, and its server code runs as edge functions.
      </P>

      <H2 id="secret">The secret</H2>
      <P>
        The secret goes in Lovable&apos;s Secrets, named <C>{LOVABLE_SECRET}</C>. When Lovable&apos;s AI asks for it, a form opens in
        the chat: enter it there, or add it yourself under <strong>More → Secrets</strong>. Never paste it into a message, and never
        give it a name that starts with <C>VITE_</C>, which would put it in the page.
      </P>
      <P>
        The key id and the YouGrow address aren&apos;t secret, so the code holds them as they are. After you add or change the
        secret, publish the app again so the live app has it. An app on your own Supabase project keeps its secrets and its users in
        Supabase, not under <strong>More</strong>.
      </P>

      <H2 id="function">The function</H2>
      <P>
        One file says what is sent, the same in both kinds of app. It sends a person with <C>{`PATCH ${origin}${V2_PATHS.user}`}</C>,
        using the app&apos;s own user id. It&apos;s HTTP Basic auth: the key id is the username and the secret the password.
      </P>
      <Code title={`${LOVABLE_FILES.shared.newer} in a newer app, ${LOVABLE_FILES.shared.older} in an older one`}>
        {lovableSharedCode({ origin, keyId: "ygk_..." })}
      </Code>
      <P>
        Then a short function checks on the server who is signed in, and sends that person. It never takes a user id from the call:
        anyone can call a function&apos;s address, so a function that sent whoever a call named would let a stranger make writes, and
        spend your key&apos;s limit, for any user.
      </P>
      <Code title={`A newer app: ${LOVABLE_FILES.send.newer}`}>{lovableNewerCode()}</Code>
      <Code title={`An older app: ${LOVABLE_FILES.send.older}`}>{lovableOlderCode()}</Code>
      <P>
        If the app checks who is signed in another way, as one with Lovable&apos;s new user accounts may, keep the shared file and use
        the check the app&apos;s other server code uses. If the server can&apos;t tell who is signed in, or when they really signed
        up, stop there and send no one: today&apos;s date in its place would welcome people who joined long ago.
      </P>

      <H2 id="signups">New sign ups</H2>
      <P>
        The app calls the function for whoever is signed in: right after they sign up or sign in, and when they open the app already
        signed in.
      </P>
      <Code title="In the component that wraps the whole app">{lovableSignInCode()}</Code>
      <P>
        Sending the same state again is harmless, and a call that failed is caught up the next time they open the app. If the app asks
        people to confirm their email, they arrive once they have. An app with no such event, as one with Lovable&apos;s new user
        accounts may be, calls <C>send()</C> once from where it first knows someone is signed in.
      </P>
      <P>
        A project with a mobile app too needs a call of its own there. Its screens never run this component, so people who only use the
        mobile app wouldn&apos;t arrive. Give the website an API route that checks who is signed in on the server and calls{" "}
        <C>sendPerson</C>, and call it from the mobile app. It sends people once a new version of the mobile app is out and
        they&apos;ve installed it.
      </P>

      <H2 id="consent">Consent and opt outs</H2>
      <P>
        Only if the app asks people whether they want marketing email: keep the answer with the user in the database, read it in the
        server code, and send <C>consent: &quot;consent&quot;</C> when they said yes and <C>consent: &quot;none&quot;</C> when they
        didn&apos;t. When someone turns marketing email off later, send <C>subscribed: false</C>, and <C>subscribed: true</C> when
        they turn it back on. Leave <C>consent</C> out for anyone who was never asked, such as people who joined before the app asked:
        YouGrow keeps the answer it has.
      </P>
      <P>
        If the app never asks, leave both out. People still get the welcome and the getting started emails, which need no yes.
        Marketing needs one, such as offers, news and the journeys that follow getting started. To send people marketing, ask with a box
        where they sign up, unticked to start with.
      </P>
      <P>
        In an older journey, the getting started emails may still be marked as marketing. To change that, see{" "}
        <Link href="/help/troubleshooting#only-welcome">Only the welcome email arrives</Link>.
      </P>

      <H2 id="deletion">Deleting an account</H2>
      <P>
        When the app deletes an account, erase the person in YouGrow first, in the same server code. If that fails, stop and ask them
        to try again, so no one stays in YouGrow by mistake. If the app&apos;s own delete then fails, they come back the next time they
        open the app, without the history YouGrow had.
      </P>
      <Code title="TypeScript">{lovableDeleteCode()}</Code>
      <P>
        Someone you delete by hand in Lovable stays in YouGrow. Erase them there too, on the product&apos;s <strong>Users</strong> tab.
      </P>
      <P>
        Before you revoke the product&apos;s key, take this code out of the app and publish. Without the key{" "}
        <C>removePerson</C> fails, so no one could delete their account. A remix of the app is the same: it has this code but not the
        secret&apos;s value, so take the code out there, or connect the remix as a product of its own.
      </P>

      <H2 id="everyone">People you already have</H2>
      <P>
        Run this once to send the people who signed up before you connected. It sends each with their real sign up date, so no one
        gets a late welcome: sign up journeys only enrol people inside their window. It leaves out anyone who hasn&apos;t confirmed
        their email, and sends {V2_LIMITS.maxBatch} people a call.
      </P>
      <P>
        Only the app&apos;s owner can run it. Put their own user id in it, from <strong>More → Users</strong> in Lovable, and give them
        a button for it that no one else sees. Run it in the main version of the project, never in a draft, whose people are made up.
        Once it has run, remove the button and the function.
      </P>
      <Code title={`A newer app: ${LOVABLE_FILES.everyone.newer}`}>{lovableEveryoneCode("newer")}</Code>
      <Code title={`An older app: ${LOVABLE_FILES.everyone.older}`}>{lovableEveryoneCode("older")}</Code>
      <P>
        It answers with how many it <C>sent</C>, how many <C>failed</C> and how many it <C>leftOut</C>. With none failed, the other two
        come to the number of people in <strong>More → Users</strong>. After a move from another tool most people can be left out, since
        they haven&apos;t confirmed their email in the new app yet: each arrives when they next sign in. It starts with the newest, so if
        an app with many thousands of people runs out of time, the rest arrive the next time they open the app. If the server can&apos;t
        list the app&apos;s people, leave this out: everyone arrives that way.
      </P>

      <H2 id="moved">{LOVABLE_MOVED_TITLE}</H2>
      <P>
        Only for an app that came to Lovable from another tool, or whose people did. Each of them gets a new account here, so{" "}
        <C>created_at</C> is the day they moved, not the day they joined. Before you send anyone, send the date from their old records as{" "}
        <C>signedUpAt</C>, and leave it out for any of them who has none, so no one gets a late welcome. Someone who signs up after the
        move keeps <C>created_at</C>.
      </P>
      <P>If YouGrow knew the app before the move, make these changes too:</P>
      <UL>
        <li>
          <strong>The same product.</strong> The prompt must come from the product YouGrow already has, with the key id the old app uses.
          If the app was connected again as a new product, stop there: its owner chooses Lovable on the old product&apos;s{" "}
          <strong>Settings</strong> tab and copies that one&apos;s prompt.
        </li>
        <li>
          <strong>The same secret.</strong> A product has one secret. Give this app the one the old app uses, or make a new one and put it
          in both: the old secret stops working after 24 hours.
        </li>
        <li>
          <strong>Their old user ids.</strong> YouGrow knows each person who moved by their old user id. Use it as their <C>id</C> in every
          call on this page, whether it sends one person, sends everyone or removes someone, or each of them would be in YouGrow twice.
          Lovable&apos;s own import links each new account to the old id. Read it on the server, from a place only the server writes: a
          person can change their own <C>user_metadata</C>, and could take someone else&apos;s id. If you can&apos;t tell whose old id is
          whose, stop there and send no one. Someone who signs up after the move has only the new id, so use that.
        </li>
        <li>
          <strong>The old YouGrow code.</strong> Take out any that came with the app: this replaces it. First tell the app&apos;s owner what
          it sent that this doesn&apos;t, such as an event a journey starts from, and add that here if they still use it.
        </li>
        <li>
          <strong>Check with someone who moved.</strong> Once they&apos;ve signed in, <strong>Users → Look up</strong> finds them by their
          old user id, with the day they really signed up, and finds no one by the new id.
        </li>
        <li>
          <strong>Turn the old app off</strong> once this one is live, or take YouGrow out of it. Until then it can bring back someone this
          one erased.
        </li>
      </UL>

      <H2 id="check">Check it works</H2>
      <OL>
        <li>
          Publish, then sign in to the live app with a new test account at a real email address of yours. It shows in YouGrow under{" "}
          <strong>Products</strong>, your product, <strong>Events</strong>, within a minute.
        </li>
        <li>
          In YouGrow, <strong>Users → Look up</strong> finds it by its user id in the app, with <C>signedUpAt</C> and <C>email</C>.
        </li>
        <li>
          To check the key alone, server code can call <C>{`GET ${origin}${V2_PATHS.me}`}</C> with the same auth. It answers with the
          product&apos;s name and environment, and holds no secret.
        </li>
        <li>
          A new product&apos;s journeys start in test mode, where only people on a journey&apos;s test list get email. Add your test accounts there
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
            For people who haven&apos;t signed up yet, a launch&apos;s waitlist goes on any page of the app. The script goes once in
            every page&apos;s head, and the waitlist part in a page or component. A Lovable app is React, which keeps <C>key</C> for
            itself, so the part takes the page key as <C>page-key</C>. The page key (<C>ygp_…</C>) is on the launch&apos;s{" "}
            <strong>Page &amp; widget</strong> tab, and it&apos;s public.
          </P>
          <Code title={`A newer app: in ${LOVABLE_FILES.head.newer}`}>{lovableHeadCode("newer", head)}</Code>
          <Code title={`An older app: in ${LOVABLE_FILES.head.older}'s <head>`}>{lovableHeadCode("older", head)}</Code>
          {[part!, types!].map((f) => (
            <Code key={f.where} title={f.where}>
              {f.code}
            </Code>
          ))}
          {tagAddresses ? (
            <P>
              A page takes sign ups only on an address the brand has proven. You can&apos;t add DNS records to a <C>lovable.app</C>{" "}
              address, so prove it with a tag: add the address under <strong>{PAGE_ADDRESS_WORDS.title}</strong> on the same tab, put
              the tag it gives in the head as above, publish, then press <strong>{PAGE_ADDRESS_WORDS.check}</strong>. The tag only
              counts in the head of the page as sent, and it is checked once a week, so leave it in place. A domain of your own,
              verified in YouGrow, needs no tag. The parts and their settings are in{" "}
              <Link href="/developers/page-components">Page components</Link>.
            </P>
          ) : (
            <P>
              A page takes sign ups only on one of your verified domains. You can&apos;t add DNS records to a <C>lovable.app</C>{" "}
              address, so connect your own domain in Lovable first, then verify it in YouGrow. The parts and their settings are in{" "}
              <Link href="/developers/page-components">Page components</Link>.
            </P>
          )}
        </>
      ) : null}

      {ai ? (
        <>
          <H2 id="lovable-ai">Let Lovable&apos;s AI call YouGrow</H2>
          <P>
            Once the app is connected, Lovable&apos;s AI can call YouGrow itself, with a key of its own: not the app secret, which only
            the app holds. In YouGrow, a Lovable product&apos;s <strong>Integration guide</strong> makes one, under{" "}
            <strong>{LOVABLE_WORDS.panel.ai!.title}</strong>: it opens Sites and Products for that brand, and nothing in Work.
          </P>
          <P>{ai.intro}</P>
          <Code title="In Lovable">{ai.lines.join("\n")}</Code>
          <P>{ai.note}</P>
          <P>The AI then has these, among others:</P>
          <UL>
            <li>
              <C>get_connect_kit</C>: the product&apos;s key id, the name of the secret, the server code to write and the whole prompt.{" "}
              {LOVABLE_PRODUCTS_WORDS.secret}
            </li>
            <li>
              <C>check_connection</C>: whether a sign up has reached YouGrow or the latest call used a different secret, and how many people
              the app has sent, counted to 100.
            </li>
            <li>
              <C>propose_catalog</C>: the app&apos;s getting started steps and facts, for a person to review on the product&apos;s{" "}
              <strong>Learn from repo</strong> tab. Nothing changes until they add what they keep. Then <C>get_connect_kit</C>&apos;s prompt
              has them, for the app to send. It takes an admin&apos;s key that writes back.
            </li>
            {waitlist ? (
              <li>
                <C>get_page_kit</C> with <C>stack</C> set to <C>lovable</C>: the waitlist files above, with the launch&apos;s page key. It
                takes a key that writes back too.
              </li>
            ) : null}
          </UL>
          <P>
            Every tool, its arguments and its errors are in <Link href="/developers/editor-tools#products">Tools for your editor</Link>.
          </P>
        </>
      ) : null}
    </article>
  );
}
