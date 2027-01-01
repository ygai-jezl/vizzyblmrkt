import type { ReactNode } from "react";
import { C, Code, H1, H2, Lead, Note, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, ThenShowProduct, Warning } from "@/components/help/blocks";
import { BASE44_BACKFILL_FUNCTION, BASE44_FUNCTION, BASE44_SECRET } from "@/lib/connect/base44Code";
import { BASE44_WORDS as W } from "@/lib/connect/base44Words";
import { newBuildersOn } from "@/lib/connect/builders";
import { BUILT_WORDS } from "@/lib/connect/builders/words";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { buildersHelp } from "@/lib/help/builders";
import type { HelpBodyProps } from "@/lib/help/pages";
import { place } from "@/lib/nav/places";
import { ideaWord } from "@/lib/nav/terms";
import { PRODUCTS_WORDS, SHARED_DAILY_CAP } from "@/lib/sites/mcp/words";
import { PAGE_ADDRESS_WORDS } from "@/lib/sites/words";
import { KEY_CALL_MESSAGES, WORK_KEY_MESSAGES } from "@/lib/work/keys/words";

/**
 * Grow your Base44 app (Work task 34, BASE44_CONNECT_ENABLED, src/lib/help/pages.ts): How is your
 * app built? in Connect a product, then Connect your Base44 app in one step (build plan v3): the
 * prompt, the secret when Base44's AI asks for it, and the live check. Then the product's Base44 panel
 * on its Integration guide, the people an app already has, the waitlist and a sending domain on
 * base44.app, and Home's card. With BASE44_MCP_ENABLED, a key for Base44's AI too, once the app is
 * connected. Every label is quoted from src/lib/connect/base44Words.ts. It renders in the browser too
 * (the How to drawer), so it imports only words and plain data.
 */

/** The waitlist as get_page_kit gives it for a Base44 app (stack base44): grow-your-base44-app.test.ts checks they match. */
export const BASE44_SCRIPT = `<script src="https://your-yougrow-address/sites.js" defer></script>`;
export const BASE44_PART = `<yg-waitlist page-key="ygp_..."></yg-waitlist>`;

const CW = W.connect;
const PW = W.panel;

export default function GrowYourBase44AppHelp({ ideaWords = isIdeaWordsEnabled(), builders = buildersHelp(), showProduct }: HelpBodyProps = {}) {
  const w = ideaWord(ideaWords);
  const sending = place("sending");
  const waitlist = builders.anyPage;
  // Page addresses proven by a tag (SITES_TAG_VERIFY_ENABLED).
  const tagAddresses = waitlist && builders.tagAddresses;
  // Built with on a product's Settings tab (Work task 44), there once a second builder is on.
  const setting = newBuildersOn(builders.on ?? {});
  // Route 2, a key for Base44's AI (BASE44_MCP_ENABLED).
  const ai = builders.base44Ai;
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
          <strong>{W.builtBase44}</strong>, then press <strong>Create</strong>. <strong>{W.stepsTitle}</strong> opens, with three
          steps.
        </li>
        <li>
          <strong>{CW.prompt.title}</strong>: press <strong>{W.copyButton}</strong>, and paste the prompt into your app&apos;s AI chat
          in Base44. It holds no secret.
        </li>
        <li>
          <strong>{CW.secret.title}</strong>: Base44&apos;s AI writes a backend function named <C>{BASE44_FUNCTION}</C> and asks for{" "}
          <C>{BASE44_SECRET}</C> with a <strong>Set secrets</strong> request. Press <strong>{CW.secret.copyName}</strong> and{" "}
          <strong>{CW.secret.copySecret}</strong>, and paste each into that form. You can also add it yourself on your app&apos;s{" "}
          <strong>Secrets</strong> page in Base44.
        </li>
        <li>
          <strong>{CW.publish.title}</strong>: publish the app in Base44, then sign in to it with a test account. Once the sign in
          arrives, the step says <strong>{CW.publish.connectedTitle}</strong>. It can say so before you publish, when the function is
          tried in Base44&apos;s editor. Publish all the same: your live app sends people only after that. Then press{" "}
          <strong>{CW.done}</strong>.
        </li>
      </Steps>
      <ThenShowProduct on={showProduct} />
      <Warning>
        Never paste the secret into Base44&apos;s chat. Base44 takes some known keys out of a message, but not YouGrow&apos;s, so the
        AI would read it.
      </Warning>
      <P>
        The secret stays hidden until you press <strong>{CW.secret.show}</strong>, and stays on the step until your first sign in
        arrives. If the step says <strong>{CW.publish.wrongTitle}</strong>, a call used a different secret, most often because Base44
        has an old or mistyped one: copy it again, replace{" "}
        <C>{BASE44_SECRET}</C> in Base44&apos;s <strong>Secrets</strong>, publish, then sign in again. The key id and YouGrow&apos;s
        address are already in the prompt, and under <strong>{CW.details}</strong>: your app sends the key id with its secret on
        every call, so YouGrow knows which product the call is for. What the AI reads is in{" "}
        <Open href="/developers/base44">Apps built with Base44</Open>.
      </P>

      <H2 id="panel">{PW.title}</H2>
      <P>
        Your product&apos;s <strong>Integration guide</strong> opens with <strong>{PW.title}</strong>: the credentials a Base44 app
        uses, each with where it goes in Base44.
      </P>
      <UL>
        <li>
          <strong>{PW.secret.title}</strong>. {PW.secret.body} It goes in Base44&apos;s <strong>Secrets</strong>, as{" "}
          <C>{BASE44_SECRET}</C>. Beside it, when a call last used it, or that a call used a different secret.
        </li>
        <li>
          <strong>{PW.secret.makeNew}</strong> makes a new one and shows it once. Replace <C>{BASE44_SECRET}</C> in Base44&apos;s{" "}
          <strong>Secrets</strong> with it, then publish. {PW.secret.oldWorks}
        </li>
      </UL>
      <P>
        A Base44 product&apos;s <strong>Settings</strong> tab sends you here, with <strong>{PW.openGuide}</strong>. The same prompt is
        on the guide whenever you need it again.
      </P>
      <Warning>
        <strong>Revoke connection</strong> stays on Settings. Before you press it, ask Base44&apos;s AI to take out the code that sends
        your users to YouGrow and erases them there, then publish. Your app erases people here before it deletes their account, so without
        the key no one could delete theirs.
      </Warning>
      {setting ? (
        <P>
          Connected your app before YouGrow asked how it&apos;s built? On the product&apos;s <strong>Settings</strong> tab, choose{" "}
          <strong>{W.builtBase44}</strong> under <strong>{BUILT_WORDS.setting.label}</strong>, then press{" "}
          <strong>Save settings</strong>. Its key and secret stay the same.
        </P>
      ) : null}

      {ai ? (
        <>
          <H2 id="base44-ai">{CW.next.ai}</H2>
          <P>
            Optional, once your app is connected. {PW.ai.body} It can check your connection too.
          </P>
          <Steps>
            <li>
              On the connected step, under <strong>{CW.next.title}</strong>, press <strong>{CW.next.setUp}</strong>. Or on your
              product&apos;s <strong>Integration guide</strong>, under <strong>{PW.ai.title}</strong>, press{" "}
              <strong>{PW.ai.setUp}</strong>.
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
            The key is not the app secret: your app never holds it. It opens Sites and Products for this whole brand, never Work,
            and acts with your role. Everyone in the Base44 workspace you add it to, and every app there, can use it, so add it only
            to a workspace your own team uses. It&apos;s on <Open href="/help/work-keys#make-a-key">Work keys</Open> with your other
            keys, where you can stop it. If Base44&apos;s AI proposes your app&apos;s steps, they wait on your product&apos;s{" "}
            <strong>Learn from repo</strong> tab, marked <strong>{W.learn.from}</strong>. New ones come ticked: untick what isn&apos;t
            right, then add the rest to the catalog. Nothing changes until you do.
          </P>
        </>
      ) : null}

      <H2 id="update">Update an app you&apos;ve already connected</H2>
      <P>
        Your app keeps the code Base44&apos;s AI wrote when you connected it, and the first prompts left a gap: if people can delete their
        account in your app, a call that failed could leave them in YouGrow. Update it if they can:
      </P>
      <Steps>
        <li>
          On your product&apos;s <strong>Integration guide</strong>, press <strong>{W.copyButton}</strong>, and paste the prompt into your
          app&apos;s AI chat in Base44. It tells the AI to change the code that&apos;s there, and not to build it twice. Your key and
          secret stay the same.
        </li>
        <li>
          When the AI asks whether to add a box for marketing email, say yes if you plan to send people marketing, such as offers or
          news.
        </li>
        <li>
          When it asks about the people you already have, say yes if your app sends getting started steps, then run it once more. It adds
          no one twice, and tells YouGrow what they&apos;ve done. If a live journey starts when something like a workspace is created, pause
          it first.
        </li>
        <li>Publish the app in Base44, then sign in to it with a test account.</li>
      </Steps>
      <P>
        Do people get the welcome and nothing after it? That&apos;s in your journey, not your app:{" "}
        <Open href="/help/troubleshooting#only-welcome">Only the welcome email arrives</Open>.
      </P>

      <H2 id="when">When your app sends</H2>
      <P>
        Your app calls the function right after someone signs up, and each time they sign in, on every Base44 plan. It only ever
        sends the person who is signed in, so no one can send someone else. Each sign in also catches up a send that failed.
      </P>
      <P>
        Everyone gets the welcome and the getting started emails, whether or not they said yes to marketing email, until they
        unsubscribe. Marketing goes only to people who said yes, such as offers, news and the journeys that follow getting started. If
        your app never asks, Base44&apos;s AI offers to add an unticked box where people sign up,
        or on the first screen after they sign in if your app uses Base44&apos;s own login page.
      </P>
      <P>
        When someone deletes their account in your app, it erases them in YouGrow first. If that doesn&apos;t work, their account stays and
        your app asks them to try again. Someone you remove by hand in Base44 stays in YouGrow: press <strong>Erase</strong> beside them on
        your product&apos;s <strong>Users</strong> tab.
      </P>

      <H2 id="existing">People your app already has</H2>
      <P>
        The prompt asks you before sending them. The AI writes <C>{BASE44_BACKFILL_FUNCTION}</C> for you to run once as an admin. It
        sends each person with their real sign up date, so no one gets a late welcome: sign up journeys only enrol people who signed
        up inside their window. The steps they&apos;ve already done go with them, so no one is asked to do those again.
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
        <li>
          On the Integration guide, <strong>{PW.secret.title}</strong> says when a call last used it.
        </li>
        <li>Users → Look up finds the test account by its Base44 user id, with its email and sign up date.</li>
        <li>Your Secrets page in Base44 lists {BASE44_SECRET}, and the chat never shows its value.</li>
        <li>Home shows your next action again once the first sign up arrives.</li>
      </Checks>

      <H2 id="messages">If you see a message</H2>
      <Messages
        rows={[
          [
            CW.publish.wrongTitle,
            <>
              A call used this product&apos;s key id with a different secret. If it was your app, copy the secret again, replace{" "}
              {BASE44_SECRET} in Base44&apos;s Secrets, publish, then sign in again. Closed the window? Press {PW.secret.makeNew} on
              the Integration guide.
            </>,
          ],
          [WORK_KEY_MESSAGES.base44_off, <>Keys for Base44&apos;s AI are off in your copy of YouGrow. Your app still connects with the prompt.</>],
          [KEY_CALL_MESSAGES.base44_off, <>Keys for Base44&apos;s AI were turned off in your copy of YouGrow. Your app still connects with the prompt.</>],
          ...(ai
            ? ([
                [PRODUCTS_WORDS.noProducts, <>Base44&apos;s AI has a key made for something else. Make one under {PW.ai.title}, as above.</>],
                [
                  PRODUCTS_WORDS.noApp,
                  <>
                    Connect the app as above, and choose {W.builtBase44} when asked how it&apos;s built.
                    {setting ? (
                      <>
                        {" "}
                        Already connected? Choose {W.builtBase44} under {BUILT_WORDS.setting.label} on its Settings tab.
                      </>
                    ) : null}
                  </>,
                ],
                [PRODUCTS_WORDS.codeMapWaiting, <>Review the map on the product&apos;s Learn from repo tab, then ask Base44&apos;s AI again.</>],
                [PRODUCTS_WORDS.learning, "Nothing to do: ask Base44's AI again once Learn from repo has finished."],
                // With Lovable's AI on too, the two share the day's limit, so its message names neither.
                [builders.lovableAi ? SHARED_DAILY_CAP : PRODUCTS_WORDS.dailyCap, "Nothing to do: review the proposal that's waiting, or ask again tomorrow."],
              ] as Array<[string, ReactNode]>)
            : []),
          [
            "This product has no Base44 prompt.",
            setting ? (
              <>
                The product isn&apos;t marked as built with Base44. Choose {W.builtBase44} under {BUILT_WORDS.setting.label} on its
                Settings tab.
              </>
            ) : (
              <>
                The product wasn&apos;t connected as a Base44 app. Connect it again and choose {W.builtBase44}: the new connection has
                its own key id and secret.
              </>
            ),
          ],
        ]}
      />

      <NextPage slug="grow-your-base44-app" ideaWords={ideaWords} />
    </article>
  );
}
