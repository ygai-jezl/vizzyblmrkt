import { C, Code, H1, H2, Lead, Note, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning } from "@/components/help/blocks";
import { BUILT_WORDS } from "@/lib/connect/builders/words";
import { LOVABLE_EVERYONE_FUNCTION, LOVABLE_SECRET, LOVABLE_STEPS_TITLE } from "@/lib/connect/lovableNames";
import { LOVABLE_WORDS as W } from "@/lib/connect/lovableWords";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { buildersHelp } from "@/lib/help/builders";
import type { HelpBodyProps } from "@/lib/help/pages";
import { place } from "@/lib/nav/places";
import { ideaWord } from "@/lib/nav/terms";
import { PAGE_ADDRESS_WORDS } from "@/lib/sites/words";

/**
 * Grow your Lovable app (Work task 85, LOVABLE_CONNECT_ENABLED, src/lib/help/pages.ts): How is your
 * app built? in Connect a product, then Connect your Lovable app in one step: the prompt, the secret
 * when Lovable asks for it, and the live check. Then the product's Lovable panel on its Integration
 * guide, Built with for a product already connected, the app's own steps, the people it already has, the
 * waitlist and a sending domain on lovable.app, and Home's card. Every label is quoted from
 * src/lib/connect/lovableWords.ts. It renders in the browser too (the How to drawer), so it imports
 * only words and plain data.
 */

/** What Lovable's AI is asked to put in the app: the script, as an older app's index.html has it, and the part. */
export const LOVABLE_SCRIPT = `<script src="https://your-yougrow-address/sites.js" defer></script>`;
export const LOVABLE_PART = `<yg-waitlist page-key="ygp_..."></yg-waitlist>`;

const CW = W.connect;
const PW = W.panel;
/** The builder's name in Connect a product and in Settings, as src/lib/connect/builders/lovable.ts has it. */
const LOVABLE = "Lovable";

export default function GrowYourLovableAppHelp({ ideaWords = isIdeaWordsEnabled(), builders = buildersHelp() }: HelpBodyProps = {}) {
  const w = ideaWord(ideaWords);
  const sending = place("sending");
  const waitlist = builders.anyPage;
  // Page addresses proven by a tag (SITES_TAG_VERIFY_ENABLED).
  const tagAddresses = waitlist && builders.tagAddresses;
  return (
    <article>
      <H1>Grow your Lovable app</H1>
      <Lead>
        Built your app with Lovable? YouGrow sends its welcome, getting started and nudge emails. Lovable&apos;s own AI writes the
        part that sends your sign ups, from a prompt YouGrow gives you.
      </Lead>
      <Meta items={["About 15 minutes", "Admins", "Once per app"]} />
      <Note>{W.beta}</Note>

      <BeforeAndUnlocks
        before={
          <>
            <li>A Lovable app that asks people to sign in</li>
            <li>Edit rights on the app in Lovable, to add a secret and publish</li>
          </>
        }
        unlocks={
          <>
            <li>New sign ups in YouGrow within a minute of signing in, with their email and sign up date</li>
            <li>Welcome and getting started journeys for your app&apos;s users</li>
            <li>Your waitlist on your app&apos;s pages, for people who haven&apos;t signed up yet</li>
          </>
        }
      />
      <P>
        Fernhill Plants built its plant care app with Lovable. It connects the app in YouGrow, pastes one prompt into the app&apos;s
        chat in Lovable, and its first test sign up shows in YouGrow a few minutes later.
      </P>

      <H2 id="connect">Connect your Lovable app</H2>
      <P>
        Moved the app to Lovable from another tool, and YouGrow already knew it there? Don&apos;t connect it again. Start at{" "}
        <Open href="/help/grow-your-lovable-app#moved">Moved your app to Lovable?</Open>
      </P>
      <Steps>
        <li>
          On <Open href="/admin/products">Products</Open>, press <strong>Connect a product</strong>.
        </li>
        <li>
          Type a <strong>Name</strong>, such as your app&apos;s name. Under <strong>{BUILT_WORDS.label}</strong>, choose{" "}
          <strong>{LOVABLE}</strong>, then press <strong>Create</strong>. <strong>{W.stepsTitle}</strong> opens, with three steps.
        </li>
        <li>
          <strong>{CW.prompt.title}</strong>: press <strong>Copy prompt</strong>, and paste the prompt into your app&apos;s chat in
          Lovable. It holds no secret.
        </li>
        <li>
          <strong>{CW.secret.title}</strong>: Lovable opens a form in the chat for <C>{LOVABLE_SECRET}</C>. Press{" "}
          <strong>{CW.secret.copySecret}</strong> in YouGrow, paste it into that form, then press <strong>Submit</strong>. You can also
          add it yourself in Lovable, under <strong>More → Secrets</strong>: <strong>{CW.secret.copyName}</strong> gives you the name
          to use.
        </li>
        <li>
          <strong>{CW.publish.title}</strong>: publish the app in Lovable, then sign in to it with a test account. Give it an email
          address of yours: made up ones at <C>example.com</C> are never sent. Once a sign in arrives, the step says{" "}
          <strong>{CW.publish.connectedTitle}</strong>. It can say so while Lovable&apos;s AI is still working, when it tries the
          function. Publish all the same: your live app sends people only after that. Then press <strong>{CW.done}</strong>.
        </li>
      </Steps>
      <Warning>
        Never paste the secret into a message in Lovable&apos;s chat, where its AI would read it. It goes only in the form, or in
        Secrets.
      </Warning>
      <P>
        Lovable has newer apps and older ones, which keep their code in different places. You don&apos;t need to know which yours is:
        the prompt has the code for both, and Lovable&apos;s AI checks first. If it says it can&apos;t tell on the server who is signed
        in, or when they signed up, stop there and tell whoever runs your copy of YouGrow.
      </P>
      <P>
        If your app uses your own Supabase project, its secrets and its users are in Supabase, not under <strong>More</strong> in
        Lovable. Add <C>{LOVABLE_SECRET}</C> there.
      </P>
      <P>
        The secret stays hidden until you press <strong>{CW.secret.show}</strong>, and stays on the step until your first sign in
        arrives. If the step says <strong>{CW.publish.wrongTitle}</strong>, a call used a different secret, most often because Lovable
        has an old or mistyped one: copy it again, replace <C>{LOVABLE_SECRET}</C> in Lovable&apos;s <strong>Secrets</strong>, publish,
        then sign in again. The key id and YouGrow&apos;s address are already in the prompt, and under <strong>{CW.details}</strong>:
        your app sends the key id with its secret on every call, so YouGrow knows which product the call is for. What the AI reads is
        in <Open href="/developers/lovable">Apps built with Lovable</Open>.
      </P>

      <H2 id="panel">{PW.title}</H2>
      <P>
        Your product&apos;s <strong>Integration guide</strong> opens with <strong>{PW.title}</strong>: the secret your app uses, and
        where it goes in Lovable.
      </P>
      <UL>
        <li>
          <strong>{PW.secret.title}</strong>. {PW.secret.body} It goes in Lovable&apos;s <strong>Secrets</strong>, as{" "}
          <C>{LOVABLE_SECRET}</C>. Beside it, when a call last used it, or that a call used a different secret.
        </li>
        <li>
          <strong>{PW.secret.makeNew}</strong> makes a new one and shows it once. Replace <C>{LOVABLE_SECRET}</C> in Lovable&apos;s{" "}
          <strong>Secrets</strong> with it, then publish. {PW.secret.oldWorks}
        </li>
      </UL>
      <P>
        A Lovable product&apos;s <strong>Settings</strong> tab sends you here, with <strong>{PW.openGuide}</strong>. The same prompt is
        on the guide whenever you need it again.
      </P>
      <Warning>
        <strong>Revoke connection</strong> stays on Settings. Before you press it, ask Lovable&apos;s AI to take out the code that sends
        your users to YouGrow and erases them there, then publish. Your app erases people here before it deletes their account, so without
        the key no one could delete theirs.
      </Warning>

      <H2 id="built-with">Already connected your app?</H2>
      <P>
        On the product&apos;s <strong>Settings</strong> tab, choose <strong>{LOVABLE}</strong> under{" "}
        <strong>{BUILT_WORDS.setting.label}</strong>, then press <strong>Save settings</strong>. Its Integration guide changes to the
        Lovable one, with the prompt. Its key and secret stay the same.
      </P>

      <H2 id="steps">Your app&apos;s getting started steps</H2>
      <P>
        Getting started emails ask people to do what&apos;s next in your app, such as Add your first plant. Add those steps on the
        product&apos;s <strong>Catalog</strong> tab before you build a journey: without them, the 7-day journey can&apos;t be published. If
        your app&apos;s code is on GitHub, <Open href="/help/connect-your-product#learn">Learn from repo</Open> can find them for you.
      </P>
      <P>
        Then your app has to send them. Copy the prompt again from the <strong>Integration guide</strong>, paste it into your app&apos;s
        chat, and say that only its {LOVABLE_STEPS_TITLE} part is new. Publish once it&apos;s done. Until your app sends them, YouGrow
        takes every step as not done, so its emails ask people to do what they&apos;ve already done.
      </P>

      <H2 id="moved">Moved your app to Lovable?</H2>
      <P>
        If YouGrow already knew the app in the tool you moved it from, keep the same product, so its journeys carry on. Connected again as
        a new one, everyone you moved would be in YouGrow twice.
      </P>
      <Steps>
        <li>
          On that product&apos;s <strong>Settings</strong> tab, choose <strong>{LOVABLE}</strong> under{" "}
          <strong>{BUILT_WORDS.setting.label}</strong>, then press <strong>Save settings</strong>.
        </li>
        <li>
          Copy the prompt from its <strong>Integration guide</strong>, and paste it into your app&apos;s chat in Lovable. When
          Lovable&apos;s AI asks, say the app was moved and that YouGrow knew it before. It then sends the people you moved by their old
          user ids, which YouGrow knows them by. If it can&apos;t tell whose old id is whose, stop there and tell whoever runs your copy of
          YouGrow.
        </li>
        <li>
          When Lovable asks for the secret, give it the one your old app uses. If you can&apos;t find it, press{" "}
          <strong>{PW.secret.makeNew}</strong> on the Integration guide and put the new one in both apps: the old one stops working after
          24 hours.
        </li>
        <li>
          If your old app sent events or other details that your journeys use, ask Lovable&apos;s AI to send those too.
        </li>
        <li>
          Once your Lovable app is live, turn the old app off, or take YouGrow out of it. Until then it can bring back someone your new app
          erased.
        </li>
        <li>
          If your app&apos;s address changed, then change your steps&apos; links on the <strong>Catalog</strong> tab, and add the new domain
          to <strong>Allowed link domains</strong> on the <strong>Settings</strong> tab.
        </li>
      </Steps>

      <H2 id="when">When your app sends</H2>
      <P>
        Your app calls the function for whoever is signed in: right after they sign up or sign in, and when they open the app already
        signed in. It only ever sends the person who is signed in, so no one can send someone else. If your app asks people to confirm
        their email, they arrive once they have. A send that failed is caught up the next time they open the app.
      </P>
      <P>
        Someone who hasn&apos;t said yes to marketing email gets the welcome and nothing after it: the other emails in the journey YouGrow
        starts you with need that yes. If your app never asks for it, Lovable&apos;s AI offers to add an unticked box where people sign up.
      </P>
      <P>
        Does your project have a mobile app too? Lovable&apos;s AI adds a call there, or tells you if it can&apos;t: people who only use
        the mobile app then don&apos;t arrive. Publishing isn&apos;t enough for that call: it starts once you&apos;ve put out a new
        version of the mobile app and people have installed it.
      </P>
      <P>
        When someone deletes their account in your app, it erases them in YouGrow too. Someone you delete by hand in Lovable stays in
        YouGrow, and so does a test user from a draft or one Lovable&apos;s AI makes and takes away: press <strong>Erase</strong>{" "}
        beside them on your product&apos;s <strong>Users</strong> tab.
      </P>

      <H2 id="existing">People your app already has</H2>
      <P>
        The prompt asks you before sending them. The AI writes <C>{LOVABLE_EVERYONE_FUNCTION}</C> and gives you a button for it that
        only you see. Press it once, in the main version of your project and not in a draft, whose people are made up. It says how many
        it sent and how many it left out. Together they come to the number of people in <strong>More → Users</strong>. Then tell the AI,
        so it takes both away.
      </P>
      <P>
        It sends each person with their real sign up date, so no one gets a late welcome: sign up journeys only enrol people who signed
        up inside their window. People you moved from another tool go with the date in your old records, or with none. Anyone who
        hasn&apos;t confirmed their email is left out, which after a move can be most people: they arrive when they next sign in. If
        Lovable&apos;s AI says your app can&apos;t list its people, skip this: each person arrives the next time they open your app.
      </P>

      {waitlist ? (
        <>
          <H2 id="waitlist">Put your waitlist in your app</H2>
          <P>
            On the {w.own} <strong>Page &amp; widget</strong> tab, make a page key. Then ask Lovable&apos;s AI to put this script once in
            the head of every page, with your YouGrow&apos;s address:
          </P>
          <Code title="The head">{LOVABLE_SCRIPT}</Code>
          <P>
            and the waitlist part, with your page key, on the page where it should go. A Lovable app is React, which keeps <C>key</C> for
            itself, so the part takes <C>page-key</C>:
          </P>
          <Code title="A page or component">{LOVABLE_PART}</Code>
          {tagAddresses ? (
            <>
              <P>
                A page takes real sign ups only on an address you&apos;ve proven. You can&apos;t add DNS records to a{" "}
                <C>lovable.app</C> address, so prove it with a tag instead:
              </P>
              <Steps>
                <li>
                  Under <strong>{PAGE_ADDRESS_WORDS.title}</strong> on the same tab, type your app&apos;s address, such as{" "}
                  <C>yourapp.lovable.app</C>, and press <strong>{PAGE_ADDRESS_WORDS.add}</strong>.
                </li>
                <li>
                  Press <strong>{PAGE_ADDRESS_WORDS.copyTag}</strong>, then ask Lovable&apos;s AI to put that tag in the head of the
                  app&apos;s home page, and publish.
                </li>
                <li>
                  Press <strong>{PAGE_ADDRESS_WORDS.check}</strong>. Once it says <strong>{PAGE_ADDRESS_WORDS.states.proven}</strong>,
                  your waitlist takes sign ups on your app&apos;s pages.
                </li>
              </Steps>
              <P>
                Leave the tag in place: it is checked once a week (
                <Open href="/help/waitlist-on-any-page#address">Pages on an address you can&apos;t add DNS records to</Open>). With
                your own domain connected to the app in Lovable, you can verify that instead (
                <Open href="/help/waitlist-on-any-page#domain">Verify your domain</Open>).
              </P>
            </>
          ) : (
            <P>
              A page takes real sign ups only on a domain you&apos;ve verified. You can&apos;t add DNS records to a{" "}
              <C>lovable.app</C> address, so connect your own domain to the app in Lovable first, then verify it (
              <Open href="/help/waitlist-on-any-page#domain">Verify your domain</Open>).
            </P>
          )}
        </>
      ) : null}

      <H2 id="sending">Send from your own domain</H2>
      <P>
        Your emails go out from a domain you own. A <C>lovable.app</C> address can&apos;t send email, so add your own domain in{" "}
        <Open href={sending.href}>{sending.label}</Open>.
      </P>

      <H2 id="home">On Home</H2>
      <P>
        Until your app sends its first sign up, Home shows <strong>{W.card.title}</strong> in place of your next action:{" "}
        <strong>{W.card.waitlist.title}</strong>, <strong>{W.card.signups.title}</strong> and <strong>{W.card.welcome.title}</strong>.
        It shows too when your brand map&apos;s site is a <C>lovable.app</C> address and no product is connected yet.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>A new test account that signs in to your app shows on your product&apos;s Events in YouGrow within a minute.</li>
        <li>
          On the Integration guide, <strong>{PW.secret.title}</strong> says when a call last used it.
        </li>
        <li>
          Users → Look up finds the test account by its user id in your app, with its email and sign up date. In Lovable, More → Users
          shows the id.
        </li>
        <li>Your Secrets page in Lovable lists {LOVABLE_SECRET}, and the chat never shows its value.</li>
        <li>Home shows your next action again once the first sign up arrives.</li>
      </Checks>

      <H2 id="messages">If you see a message</H2>
      <Messages
        rows={[
          [
            CW.publish.wrongTitle,
            <>
              A call used this product&apos;s key id with a different secret. If it was your app, copy the secret again, replace{" "}
              {LOVABLE_SECRET} in Lovable&apos;s Secrets, publish, then sign in again. Closed the window? Press {PW.secret.makeNew} on
              the Integration guide.
            </>,
          ],
          [
            W.noPrompt,
            <>
              The product isn&apos;t marked as built with Lovable. Choose {LOVABLE} under {BUILT_WORDS.setting.label} on its Settings
              tab.
            </>,
          ],
        ]}
      />

      <NextPage slug="grow-your-lovable-app" ideaWords={ideaWords} />
    </article>
  );
}
