import type { ReactNode } from "react";
import { C, Code, H1, H2, Lead, Note, P } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning } from "@/components/help/blocks";
import { BASE44_BACKFILL_FUNCTION, BASE44_FUNCTION, BASE44_SECRET } from "@/lib/connect/base44Code";
import { BASE44_WORDS as W } from "@/lib/connect/base44Words";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { place } from "@/lib/nav/places";
import { ideaWord } from "@/lib/nav/terms";
import { isSitesPanelEnabled, isSitesTagVerifyEnabled } from "@/lib/sites/flags";
import { PRODUCTS_WORDS } from "@/lib/sites/mcp/words";
import { PAGE_ADDRESS_WORDS } from "@/lib/sites/words";
import { isBase44McpEnabled } from "@/lib/connect/flags";
import { KEY_CALL_MESSAGES, WORK_KEY_MESSAGES } from "@/lib/work/keys/words";

/**
 * Grow your Base44 app (Work task 34, BASE44_CONNECT_ENABLED, src/lib/help/pages.ts): How is your
 * app built? in Connect a product, the prompt for Base44's AI and the secret through its Set secrets
 * request, Base44's plans, the people an app already has, the waitlist and a sending domain on
 * base44.app, and Home's card. With BASE44_MCP_ENABLED, route 2 too: a key for Base44's AI. Every
 * label is quoted from src/lib/connect/base44Words.ts. It renders in the browser too (the How to
 * drawer), so it imports only words and plain data.
 */

/** The waitlist as get_page_kit gives it for a Base44 app (stack base44): grow-your-base44-app.test.ts checks they match. */
export const BASE44_SCRIPT = `<script src="https://your-yougrow-address/sites.js" defer></script>`;
export const BASE44_PART = `<yg-waitlist page-key="ygp_..."></yg-waitlist>`;

export default function GrowYourBase44AppHelp({ ideaWords = isIdeaWordsEnabled() }: HelpBodyProps = {}) {
  const w = ideaWord(ideaWords);
  const sending = place("sending");
  const waitlist = isSitesPanelEnabled();
  // Page addresses proven by a tag (SITES_TAG_VERIFY_ENABLED); read on the server only.
  const tagAddresses = waitlist && isSitesTagVerifyEnabled();
  // Route 2, a key for Base44's AI (BASE44_MCP_ENABLED); read on the server only.
  const ai = isBase44McpEnabled();
  return (
    <article>
      <H1>Grow your Base44 app</H1>
      <Lead>
        Built your app with Base44? YouGrow sends its welcome, getting started and nudge emails. Base44&apos;s own AI writes the
        part that sends your sign ups, from a prompt YouGrow gives you.
      </Lead>
      <Meta items={["About 15 minutes", "Admins", "Once per app"]} />
      <Note>{W.beta}</Note>

      <BeforeAndUnlocks
        before={
          <>
            <li>A Base44 app that asks people to sign in</li>
            <li>Edit rights on the app in Base44, to add a secret and publish</li>
          </>
        }
        unlocks={
          <>
            <li>Every new sign up in YouGrow within a minute, with their email and sign up date</li>
            <li>Welcome and getting started journeys for your app&apos;s users</li>
            <li>Your waitlist on your app&apos;s pages, for people who haven&apos;t signed up yet</li>
          </>
        }
      />
      <P>
        Fernhill Plants built its plant care app on Base44. It connects the app in YouGrow, pastes one prompt into Base44&apos;s AI
        chat, and its first test sign up shows in YouGrow a few minutes later.
      </P>

      <H2 id="connect">Connect your Base44 app</H2>
      <Steps>
        <li>
          On <Open href="/admin/products">Products</Open>, press <strong>Connect a product</strong>.
        </li>
        <li>
          Type a <strong>Name</strong>, such as your app&apos;s name. Under <strong>{W.builtLabel}</strong>, choose{" "}
          <strong>{W.builtBase44}</strong>, then press <strong>Create</strong>.
        </li>
        <li>
          Copy the key id and the secret. The secret is shown only once. {W.keysHint}
        </li>
        <li>
          Tick <strong>I&apos;ve stored the secret somewhere safe</strong> and press <strong>Next</strong>.
        </li>
      </Steps>

      <H2 id="prompt">Hand the prompt to Base44&apos;s AI</H2>
      <P>
        <strong>{W.stepsTitle}</strong> shows three steps:
      </P>
      <Steps>
        {W.rows.map((r) => (
          <li key={r.title}>
            <strong>{r.title}</strong>. {r.body}
          </li>
        ))}
      </Steps>
      <P>
        Press <strong>{W.copyButton}</strong> under <strong>{W.copyTitle}</strong> to copy the prompt. Base44&apos;s AI writes a
        backend function named <C>{BASE44_FUNCTION}</C> and asks for <C>{BASE44_SECRET}</C> with a <strong>Set secrets</strong>{" "}
        request. You can also add it yourself on your app&apos;s <strong>Secrets</strong> page in Base44.
      </P>
      <Warning>
        Never paste the secret into Base44&apos;s chat. Base44 takes some known keys out of a message, but not YouGrow&apos;s, so the
        AI would read it.
      </Warning>
      <P>
        Then press <strong>{W.next}</strong>. {W.listen} The same prompt is on your product&apos;s guide in YouGrow whenever you
        need it again. What the AI reads is in <Open href="/developers/base44">Apps built with Base44</Open>.
      </P>

      {ai ? (
        <>
          <H2 id="base44-ai">Or let Base44&apos;s AI call YouGrow</H2>
          <P>
            In place of the prompt, Base44&apos;s AI can call YouGrow itself, with a key of its own. It gets the function to write and
            the secret&apos;s name, checks your first sign up arrives, and can propose your app&apos;s steps for you to review.
          </P>
          <Steps>
            <li>
              In <strong>{W.stepsTitle}</strong>, choose <strong>{W.ai.tabAi}</strong>. It&apos;s on your product&apos;s{" "}
              <strong>Integration guide</strong> too, as <strong>{W.ai.title}</strong>.
            </li>
            <li>
              Under <strong>{W.ai.keyTitle}</strong>, press <strong>{W.ai.makeKey}</strong>. If YouGrow asks you to sign in again,
              press <strong>{W.ai.signIn}</strong>. {W.ai.signInNote}
            </li>
            <li>Copy the key. {W.ai.shownOnce}</li>
            <li>
              Under <strong>{W.ai.addTitle}</strong>, YouGrow shows the settings. In Base44, add a custom MCP server to your workspace
              with them, and paste the key where they say.
            </li>
            <li>
              Under <strong>{W.ai.askTitle}</strong>, copy the line and send it in Base44&apos;s AI chat: &quot;{W.ai.prompt}&quot;{" "}
              {W.ai.askText}
            </li>
          </Steps>
          <P>
            The key opens Sites and Products for this whole brand, never Work, and acts with your role. Everyone in the Base44
            workspace you add it to, and every app there, can use it, so add it only to a workspace your own team uses. It&apos;s on{" "}
            <Open href="/help/work-keys#make-a-key">Work keys</Open> with your other keys, where you can stop it. If Base44&apos;s AI
            proposes your app&apos;s steps, they wait on your product&apos;s <strong>Learn from repo</strong> tab, marked{" "}
            <strong>{W.learn.from}</strong>. Tick what&apos;s right, then add it to the catalog: nothing changes until you do.
          </P>
        </>
      ) : null}

      <H2 id="when">When your app sends</H2>
      <P>
        Your app calls the function right after someone signs up, and each time they sign in, on every Base44 plan. It only ever
        sends the person who is signed in, so no one can send someone else. Each sign in also catches up a send that failed.
      </P>

      <H2 id="existing">People your app already has</H2>
      <P>
        The prompt asks you before sending them. The AI writes <C>{BASE44_BACKFILL_FUNCTION}</C> for you to run once as an admin. It
        sends each person with their real sign up date, so no one gets a late welcome: sign up journeys only enrol people who signed
        up inside their window.
      </P>

      {waitlist ? (
        <>
          <H2 id="waitlist">Put your waitlist in your app</H2>
          <P>
            On the {w.own} <strong>Page &amp; widget</strong> tab, make a page key. Then ask Base44&apos;s AI to put the script once in
            index.html, next to Base44&apos;s own scripts, with your YouGrow&apos;s address:
          </P>
          <Code title="index.html">{BASE44_SCRIPT}</Code>
          <P>
            and the waitlist part, with your page key, in any page or component. A Base44 app is React, which keeps <C>key</C> for
            itself, so the part takes <C>page-key</C>:
          </P>
          <Code title="A page or component">{BASE44_PART}</Code>
          {tagAddresses ? (
            <>
              <P>
                A page takes real sign ups only on an address you&apos;ve proven. You can&apos;t add DNS records to a{" "}
                <C>base44.app</C> address, so prove it with a tag instead:
              </P>
              <Steps>
                <li>
                  Under <strong>{PAGE_ADDRESS_WORDS.title}</strong> on the same tab, type your app&apos;s address, such as{" "}
                  <C>yourapp.base44.app</C>, and press <strong>{PAGE_ADDRESS_WORDS.add}</strong>.
                </li>
                <li>
                  Press <strong>{PAGE_ADDRESS_WORDS.copyTag}</strong>, then ask Base44&apos;s AI to put that tag in the head of the
                  app&apos;s home page, in index.html, and publish.
                </li>
                <li>
                  Press <strong>{PAGE_ADDRESS_WORDS.check}</strong>. Once it says <strong>{PAGE_ADDRESS_WORDS.states.proven}</strong>,
                  your waitlist takes sign ups on your app&apos;s pages.
                </li>
              </Steps>
              <P>
                Leave the tag in place: it is checked once a week (
                <Open href="/help/waitlist-on-any-page#address">Pages on an address you can&apos;t add DNS records to</Open>). With
                your own domain connected to the app in Base44, you can verify that instead (
                <Open href="/help/waitlist-on-any-page#domain">Verify your domain</Open>).
              </P>
            </>
          ) : (
            <P>
              A page takes real sign ups only on a domain you&apos;ve verified. You can&apos;t add DNS records to a <C>base44.app</C>{" "}
              address, so connect your own domain to the app in Base44 first, then verify it (
              <Open href="/help/waitlist-on-any-page#domain">Verify your domain</Open>).
            </P>
          )}
        </>
      ) : null}

      <H2 id="sending">Send from your own domain</H2>
      <P>
        Your emails go out from a domain you own. A <C>base44.app</C> address can&apos;t send email, so add your own domain in{" "}
        <Open href={sending.href}>{sending.label}</Open>.
      </P>

      <H2 id="home">On Home</H2>
      <P>
        Until your app sends its first sign up, Home shows <strong>{W.card.title}</strong> in place of your next action:{" "}
        <strong>{W.card.waitlist.title}</strong>, <strong>{W.card.signups.title}</strong> and <strong>{W.card.welcome.title}</strong>.
        It shows too when your brand map&apos;s site is a <C>base44.app</C> address and no product is connected yet.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>A test sign in to your app shows on your product&apos;s Events in YouGrow within a minute.</li>
        <li>Users → Look up finds the test account by its Base44 user id, with its email and sign up date.</li>
        <li>Your Secrets page in Base44 lists {BASE44_SECRET}, and the chat never shows its value.</li>
        <li>Home shows your next action again once the first sign up arrives.</li>
      </Checks>

      <H2 id="messages">If you see a message</H2>
      <Messages
        rows={[
          [WORK_KEY_MESSAGES.base44_off, <>Keys for Base44&apos;s AI are off in your copy of YouGrow. Use the prompt instead.</>],
          [KEY_CALL_MESSAGES.base44_off, <>Keys for Base44&apos;s AI were turned off in your copy of YouGrow. Use the prompt instead.</>],
          ...(ai
            ? ([
                [PRODUCTS_WORDS.noProducts, <>Base44&apos;s AI has a key made for something else. Make one in the Base44 step, as above.</>],
                [PRODUCTS_WORDS.noApp, <>Connect the app as above, and choose {W.builtBase44} when asked how it&apos;s built.</>],
                [PRODUCTS_WORDS.codeMapWaiting, <>Review the map on the product&apos;s Learn from repo tab, then ask Base44&apos;s AI again.</>],
                [PRODUCTS_WORDS.learning, "Nothing to do: ask Base44's AI again once Learn from repo has finished."],
                [PRODUCTS_WORDS.dailyCap, "Nothing to do: review the proposal that's waiting, or ask again tomorrow."],
              ] as Array<[string, ReactNode]>)
            : []),
          [
            "This product has no Base44 prompt.",
            <>
              The product wasn&apos;t connected as a Base44 app. Connect it again and choose {W.builtBase44}: the new connection has
              its own key id and secret.
            </>,
          ],
        ]}
      />

      <NextPage slug="grow-your-base44-app" ideaWords={ideaWords} />
    </article>
  );
}
