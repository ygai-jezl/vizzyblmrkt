import Link from "next/link";
import { notFound } from "next/navigation";
import { C, Code, Fields, H1, H2, Lead, Note, OL, P, Pairs, UL } from "@/components/developers/Doc";
import { isN8nConnectEnabled } from "@/lib/connect/flags";
import { N8N_LINES as L, N8N_NAMES as N } from "@/lib/connect/n8nNames";
import { n8nChangeNodes, n8nEveryoneNodes, n8nPasteText, n8nRemoveNodes, n8nSignUpNodes } from "@/lib/connect/n8nNodes";
import { N8N_WORDS } from "@/lib/connect/n8nWords";
import { V2_LIMITS, V2_PATHS } from "@/lib/connect/v2/contract";
import { docsOrigin } from "@/lib/developers/flags";

/**
 * /developers/n8n (N8N_CONNECT_ENABLED, Work task 85): how a product built with n8n sends its users to
 * YouGrow. The nodes come from n8nNodes.ts, the same ones the Copy buttons give, so the two never drift.
 * Served and listed in llms.txt only while the switch is on.
 */

export default function N8nDocs() {
  if (!isN8nConnectEnabled()) notFound();
  const origin = docsOrigin();
  return (
    <article>
      <H1>Products built with n8n</H1>
      <Lead>
        If an n8n workflow runs when someone signs up for your product, it can send them to YouGrow too, and YouGrow sends the
        lifecycle emails: the welcome, getting started and nudges. You paste nodes onto your canvas. They&apos;re n8n&apos;s own, so
        there&apos;s nothing to install.
      </Lead>
      <Note>{N8N_WORDS.beta}</Note>
      <Note>
        In YouGrow, <strong>Products → Connect a product</strong> asks how your app is built. Choose <strong>n8n</strong> and it gives
        you the nodes and the key. The steps, one by one, are in{" "}
        <Link href="/help/connect-your-n8n-product">Connect your n8n product</Link>. Every field YouGrow takes is in{" "}
        <Link href="/developers/users">Sending users</Link>.
      </Note>

      <H2 id="before">Before you start</H2>
      <UL>
        <li>
          A product in YouGrow, with its <strong>key id</strong> (<C>ygk_…</C>, public) and <strong>secret</strong> (private: it goes
          only in a credential in n8n).
        </li>
        <li>An n8n workflow that runs when someone signs up, and the right to edit it. On your own server, n8n 1.47 or later.</li>
      </UL>

      <H2 id="signups">New sign ups</H2>
      <P>
        Paste these two onto your canvas, and join the step where someone signs up to <strong>{N.person}</strong>.
      </P>
      <Code title={`${N.person}, then ${N.send}`}>{n8nPasteText(n8nSignUpNodes(origin))}</Code>
      <P>
        Then drag your own fields onto <strong>{N.person}</strong>:
      </P>
      <Fields
        head={["Line", "Needed", "What goes there"]}
        rows={[
          [
            "id",
            "yes",
            <>
              Your product&apos;s own id for this person, which never changes. No id of your own? Put <C>{L.emailAsId}</C> here, with your
              own field&apos;s name, and in every node on this page that asks for an id. Someone who types their email two ways then
              stays one person. Already sending people to YouGrow another way? Keep the ids you send there.
            </>,
          ],
          ["email", "yes", "Where their emails go. Someone with no email isn't sent."],
          ["name", "no", "YouGrow keeps the first word, as their first name."],
          ["signedUpAt", "no", "When they signed up. Left empty, it's now, which is right for a workflow that runs as they sign up."],
          ["marketing", "no", "Their answer, if you ask people whether they want marketing email. Leave it empty if you don't."],
          ["sentAt", "filled in", "When this ran. Leave it as it is: a call that arrives late then never replaces a newer answer."],
        ]}
      />
      <P>
        Does the same workflow run later too, as when someone changes their details? Then drag your own sign up date onto{" "}
        <C>signedUpAt</C>. Each call replaces the date YouGrow holds, so left empty, someone who joined long ago would get a late
        welcome. And if you drag their answer onto <C>marketing</C>, every run has to bring it: a run without one counts as a no. Where
        a run can&apos;t, use the nodes for <Link href="#changes">what someone does later</Link>.
      </P>
      <P>
        Dates are text, such as <C>2026-01-05</C> or <C>2026-01-05T10:00:00Z</C>. A time with no zone is read as UTC. YouGrow refuses a
        date it can&apos;t read, such as <C>05/01/2026</C>, and never guesses the month. If yours is a number, use{" "}
        <C>{L.dateNumber}</C>, with <C>{"toDateTime('s')"}</C> when it counts seconds. That&apos;s for numbers only: from text, n8n
        guesses the month.
      </P>

      <H2 id="place">Where they go</H2>
      <P>
        <strong>{N.send}</strong> calls <C>{`PATCH ${origin}${V2_PATHS.user}`}</C>. It never stops your workflow: it tries twice, waits
        up to 5 seconds each time, and if YouGrow can&apos;t be reached or refuses, it keeps the reason in its output and your workflow
        carries on. When one run brings several people, the second try comes only if the first of them fails. That output is
        YouGrow&apos;s answer, not your person, so join our nodes as a branch of their own, with nothing after them.
      </P>
      <P>Does your app wait for the workflow&apos;s answer?</P>
      <UL>
        <li>
          With a <strong>Respond to Webhook</strong> node, join <strong>{N.person}</strong> after it. Your app then never waits for
          YouGrow.
        </li>
        <li>
          With <strong>When Last Node Finishes</strong>, keep our nodes above your own steps on the canvas. n8n runs the top branch
          first, and your app gets the answer of the branch that runs last. It waits for both, so while YouGrow can&apos;t be reached
          that takes up to 11 seconds more.
        </li>
      </UL>

      <H2 id="key">The key</H2>
      <P>
        Open <strong>{N.send}</strong> and make a new Basic Auth credential: the key id is its <strong>User</strong>, and the secret its{" "}
        <strong>Password</strong>. Make a new one even if you have some already. n8n may have picked one of those by itself, and it holds
        another service&apos;s password. Pick the same YouGrow credential in the other nodes on this page.
      </P>
      <P>
        The nodes hold no secret, so you can keep them in a file or share them. Never put the secret in a node&apos;s own fields: anyone
        who can see the workflow could read it there.
      </P>

      <H2 id="consent">Consent for marketing email</H2>
      <P>
        If your product asks people whether they want marketing email, drag their answer onto <C>marketing</C>. <C>true</C>,{" "}
        <C>yes</C>, <C>on</C> and <C>1</C> are a yes, and any other answer is a no. So is a missing one, as many forms and tables leave
        out a box nobody ticked. With nothing dragged on, nothing is said about it.
      </P>
      <P>
        Without a yes, people still get the welcome and the getting started emails. Marketing needs one, such as offers, news and the
        journeys that follow getting started. If you don&apos;t ask yet, add a box where people sign up, unticked to start with, and
        drag its answer on.
      </P>
      <P>
        In an older journey, the getting started emails may still be marked as marketing. To change that, see{" "}
        <Link href="/help/troubleshooting#only-welcome">Only the welcome email arrives</Link>.
      </P>
      <P>
        n8n&apos;s own form gives the words someone picked. Use <C>{L.formAnswer}</C>, with your own field&apos;s name and the words
        that mean yes.
      </P>

      <H2 id="changes">What someone does later</H2>
      <P>
        Getting started emails follow what each person has done, and until your workflow sends a step, YouGrow takes it as not done.
        Paste these two where your workflow learns that someone finished a step, or changed their answer about marketing email:
      </P>
      <Code title={`${N.changed}, then ${N.update}`}>{n8nPasteText(n8nChangeNodes(origin))}</Code>
      <UL>
        <li>
          <C>id</C>: the same id you send for a sign up.
        </li>
        <li>
          <C>step</C>: the step they finished. Type its name from the product&apos;s <strong>Catalog</strong> in YouGrow, such as{" "}
          <C>first_plant</C>.
        </li>
        <li>
          <C>marketing</C>: their new answer. It replaces the old one, so a no stops marketing email, and a yes starts it. Drag it on
          only if every run brings a step or an answer: with neither, it counts as a no.
        </li>
      </UL>
      <P>
        Leave the line you don&apos;t need empty, and <C>sentAt</C> as it is. These two hold no sign up date, so no one gets a late
        welcome. Use them here rather than a copy of <strong>{N.person}</strong>, which would date the person as now.
      </P>

      <H2 id="everyone">People you already have</H2>
      <P>
        Run these once, by hand, after a step that reads all your people, such as one that gets every row of your table. Drag your own
        fields onto <strong>{N.everyone}</strong>, with each person&apos;s real sign up date, so no one gets a late welcome: sign up
        journeys only enrol people inside their window. If you don&apos;t keep that date, delete the <C>signedUpAt</C> line. Everyone is
        then added without one, and no sign up journey enrols them. If you have their answers about marketing email, drag those on too:
        someone with no answer counts as a no.
      </P>
      <Code title={`${N.everyone}, ${N.groups}, then ${N.sendEveryone}`}>{n8nPasteText(n8nEveryoneNodes(origin))}</Code>
      <P>
        It sends {V2_LIMITS.maxBatch} people a call, and one call a second. Anyone with no id or no email is left out, and a date it
        can&apos;t read stops it before anyone is sent, with that person&apos;s id. Each answer counts who was <C>applied</C>,{" "}
        <C>ignored</C> because YouGrow already holds something newer, or <C>failed</C>, with the reason for each.
      </P>
      <P>
        You can run it again, which also catches up anyone missed while YouGrow couldn&apos;t be reached. What it sends replaces what
        YouGrow has, so your table has to hold each person&apos;s latest answer about marketing email. If it might not, leave{" "}
        <C>marketing</C> empty that time. And run it at a quiet moment: someone who changes their answer while your table is being read
        can go with their old one.
      </P>

      <H2 id="deletion">Deleting an account</H2>
      <P>
        When your product deletes an account, erase the person in YouGrow too. Paste these after that step, and drag on the same id you
        send for a sign up.
      </P>
      <Code title={`${N.deleted}, then ${N.remove}`}>{n8nPasteText(n8nRemoveNodes(origin))}</Code>
      <P>
        Unlike a sign up, this one stops the workflow with an error when YouGrow can&apos;t be reached after five tries. n8n then lists
        the run as failed and you can run it again, so no one stays in YouGrow by mistake. Keep it last, so nothing else of yours waits
        for it.
      </P>
      <P>
        YouGrow answers the same for an id it doesn&apos;t have, so check the first one: <strong>Look up</strong> on the product&apos;s{" "}
        <strong>Users</strong> tab says when they were erased.
      </P>
      <P>
        Someone you delete by hand stays in YouGrow. Erase them there too, on the same tab. And before you revoke the product&apos;s
        key, take these nodes out of your workflows: without the key, each run that deletes someone fails.
      </P>

      <H2 id="check">Check it works</H2>
      <OL>
        <li>
          Run the workflow with a test person who has an email address of yours, then open <strong>{N.send}</strong>. Its output says{" "}
          <C>applied</C>: <C>true</C>.
        </li>
        <li>
          They show in YouGrow under <strong>Products</strong>, your product, <strong>Events</strong>, within a minute.{" "}
          <strong>Users → Look up</strong> finds them by their id, with <C>signedUpAt</C> and <C>email</C>.
        </li>
        <li>Publish the workflow. Until then it runs only when you run it by hand.</li>
        <li>
          A new product&apos;s journeys start in test mode, where only people on a journey&apos;s test list get email. Add your test
          person there first.
        </li>
      </OL>
      <P>
        n8n says a run went well even when YouGrow refused it, because <strong>{N.send}</strong> never stops your workflow. Its output
        has the reason:
      </P>
      <Pairs
        head={["Its output says", "What to do"]}
        rows={[
          ["Credentials not found", "It has no credential yet. Open it and make one."],
          [
            "401",
            "The User or the Password is wrong, or another service's credential is picked. Copy both again from YouGrow. You see a secret only once, so if you no longer have it, make a new one on the product's Integration guide.",
          ],
          [
            `Drag your own id and email onto ${N.person}`,
            "This person came with no id or no email, so nothing was sent. Drag your own fields on, unless they really have no email.",
          ],
          ["Invalid URL, with any other words", `n8n couldn't work out something you put on ${N.person}, and says why. Put it right there.`],
          ["400", "YouGrow can't take a field, and names it. Most often it's a date."],
          ["ignoredFields", "YouGrow left out the fields it names and took the rest. Most often it's an email it can't read."],
          ["applied: false", "YouGrow already has something newer for this person, and kept it. There's nothing to do."],
          [
            "A timeout, or a number from 500 up",
            "YouGrow couldn't be reached. Nothing more is sent by itself: to catch someone up, run the nodes for people you already have.",
          ],
        ]}
      />
    </article>
  );
}
