import { C, H1, H2, Lead, Note, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, ThenShowProduct, Warning } from "@/components/help/blocks";
import { BUILT_WORDS } from "@/lib/connect/builders/words";
import { N8N_LINES as L, N8N_NAMES as N } from "@/lib/connect/n8nNames";
import { N8N_WORDS as W } from "@/lib/connect/n8nWords";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import type { HelpBodyProps } from "@/lib/help/pages";

/**
 * Connect your n8n product (Work task 85, N8N_CONNECT_ENABLED, src/lib/help/pages.ts): the two nodes, the key
 * and the live check, then the product's n8n panel on its Integration guide, Built with for a product already
 * connected, the people it already has, what someone does later, someone who deletes their account, and what
 * to do when a person doesn't arrive. Every label is quoted from src/lib/connect/n8nWords.ts, and the nodes
 * are the ones the Copy buttons give, so this page names them and never repeats them. It renders in the
 * browser too (the How to drawer), so it imports only words and plain data.
 */

const CW = W.connect;
const PW = W.panel;
/** The builder's name in Connect a product and in Settings, as src/lib/connect/builders/n8n.ts has it. */
const N8N = "n8n";

export default function ConnectYourN8nProductHelp({ ideaWords = isIdeaWordsEnabled(), showProduct }: HelpBodyProps = {}) {
  return (
    <article>
      <H1>Connect your n8n product</H1>
      <Lead>
        Does an n8n workflow run when someone signs up for your product? Paste two nodes after that step, and YouGrow sends the welcome,
        getting started and nudge emails.
      </Lead>
      <Meta items={["About 10 minutes", "Admins", "Once per product"]} />
      <Note>{W.beta}</Note>

      <BeforeAndUnlocks
        before={
          <>
            <li>An n8n workflow that runs when someone signs up</li>
            <li>Edit rights on it in n8n, to add nodes, make a credential and publish</li>
          </>
        }
        unlocks={
          <>
            <li>New sign ups in YouGrow within a minute, with their email and sign up date</li>
            <li>Welcome and getting started journeys for your product&apos;s users</li>
          </>
        }
      />
      <P>
        Fernhill Plants runs its plant care reminders on n8n. It pastes the two nodes after the step that saves a new customer, and its
        first test person shows in YouGrow a few minutes later.
      </P>

      <H2 id="connect">Connect it, step by step</H2>
      <Steps>
        <li>
          On <Open href="/admin/products">Products</Open>, press <strong>Connect a product</strong>.
        </li>
        <li>
          Type a <strong>Name</strong>, such as your product&apos;s name. Under <strong>{BUILT_WORDS.label}</strong>, choose{" "}
          <strong>{N8N}</strong>, then press <strong>Create</strong>. <strong>{W.stepsTitle}</strong> opens, with three steps.
        </li>
        <li>
          <strong>{CW.prompt.title}</strong>: press <strong>{W.copyButton}</strong>. In n8n, open the workflow that runs when someone
          signs up, click an empty part of its canvas and paste. If n8n asks whether this comes from an AI tool, press{" "}
          <strong>Skip</strong>.
        </li>
        <li>
          Draw a line from the step where someone signs up to <strong>{N.person}</strong>. Run that step once, so n8n has a person to
          show you. Then open <strong>{N.person}</strong> and drag your own fields onto its lines.
        </li>
        <li>
          <strong>{CW.secret.title}</strong>: open <strong>{N.send}</strong> and make a new Basic Auth credential. In YouGrow, press{" "}
          <strong>{CW.secret.copyName}</strong> and <strong>{CW.secret.copySecret}</strong>, paste them as its <strong>User</strong> and{" "}
          <strong>Password</strong>, then save it.
        </li>
        <li>
          <strong>{CW.publish.title}</strong>: run the workflow with a test person who has an email address of yours, so you can see
          the emails later. Once they arrive, the step says{" "}
          <strong>{CW.publish.connectedTitle}</strong>. Press <strong>{CW.done}</strong>, then publish the workflow in n8n. It runs by
          itself only after that.
        </li>
      </Steps>
      <ThenShowProduct on={showProduct} />
      <Warning>
        Make a new credential, even if n8n has already picked one you have. That one holds another service&apos;s password, and would send
        it to YouGrow.
      </Warning>
      <P>
        Does your app wait for the workflow&apos;s answer? With a <strong>Respond to Webhook</strong> node, join{" "}
        <strong>{N.person}</strong> after it. With <strong>When Last Node Finishes</strong>, keep our nodes above your own steps on the
        canvas: your app gets the answer of the branch that runs last, and that has to be yours.
      </P>
      <P>
        The nodes hold no secret, so you can share them. The secret stays hidden until you press <strong>{CW.secret.show}</strong>, and
        stays on the step until your first person arrives. If the step says <strong>{CW.publish.wrongTitle}</strong>, copy the secret
        again, paste it as the credential&apos;s <strong>Password</strong>, save, then run the workflow again.
      </P>

      <H2 id="fields">What to drag where</H2>
      <UL>
        <li>
          <C>id</C>: your product&apos;s own id for the person. No id of your own? Put <C>{L.emailAsId}</C> there, with your own
          field&apos;s name, and in the other nodes that ask for an id. Someone who types their email two ways then stays one person.
        </li>
        <li>
          <C>email</C>: where their emails go. Someone with no email isn&apos;t sent.
        </li>
        <li>
          <C>name</C>: leave it empty if you don&apos;t ask for one. YouGrow keeps the first word.
        </li>
        <li>
          <C>signedUpAt</C>: leave it empty when the workflow runs as they sign up. It&apos;s then now. If it runs later too, such as when
          someone changes their details, drag your own date there. Otherwise people who joined long ago get a late welcome.
        </li>
        <li>
          <C>marketing</C>: their answer, if you ask people whether they want marketing email. True, yes, on and 1 are a yes, and any
          other answer is a no. So is a missing one, as many forms leave out a box nobody ticked. If the workflow runs later too,
          every run has to bring their answer.
        </li>
        <li>
          <C>sentAt</C>: already filled in. Leave it as it is.
        </li>
      </UL>
      <P>
        n8n&apos;s own form gives the words someone picked. For <C>marketing</C>, use <C>{L.formAnswer}</C>, with your own
        field&apos;s name and the words that mean yes.
      </P>
      <P>
        Without a yes, people still get the welcome and the getting started emails. Marketing needs one, such as offers, news and the
        journeys that follow getting started. If you don&apos;t ask yet, add a box where people sign up, unticked to start with.
      </P>
      <P>
        In an older journey, the getting started emails may still be marked as marketing. To change that, see{" "}
        <Open href="/help/troubleshooting#only-welcome">Only the welcome email arrives</Open>.
      </P>
      <P>
        Dates look like <C>2026-01-05</C>, and a time with no zone is read as UTC. YouGrow refuses one like <C>05/01/2026</C>, and
        never guesses the month.
      </P>

      <H2 id="panel">{PW.title}</H2>
      <P>
        Your product&apos;s <strong>Integration guide</strong> opens with <strong>{PW.title}</strong>: the secret your workflow uses, and
        where it goes in n8n.
      </P>
      <UL>
        <li>
          <strong>{PW.secret.title}</strong>. {PW.secret.body} Beside it, when a call last used it, or that a call used a different
          secret.
        </li>
        <li>
          <strong>{PW.secret.makeNew}</strong> makes a new one and shows it once. Open the credential in n8n, paste it as the{" "}
          <strong>Password</strong>, then save. {PW.secret.oldWorks}
        </li>
      </UL>
      <P>
        An n8n product&apos;s <strong>Settings</strong> tab sends you here, with <strong>{PW.openGuide}</strong>. The nodes are on the
        guide whenever you need them again.
      </P>
      <Warning>
        <strong>Revoke connection</strong> stays on Settings. Before you press it, take the YouGrow nodes out of your workflows. Without
        the key, each call they make fails.
      </Warning>

      <H2 id="built-with">Already connected your product?</H2>
      <P>
        On the product&apos;s <strong>Settings</strong> tab, choose <strong>{N8N}</strong> under{" "}
        <strong>{BUILT_WORDS.setting.label}</strong>, then press <strong>Save settings</strong>. Its Integration guide changes to the n8n
        one, with the nodes. Its key and secret stay the same. Drag on the same id you&apos;ve sent until now: with a new one, each
        person would be in YouGrow twice.
      </P>

      <H2 id="existing">People your product already has</H2>
      <P>
        On the Integration guide, <strong>{W.more.everyone.title}</strong> has three nodes to copy. Paste them after a step that reads all
        your people, such as one that gets every row of your table. Drag your own fields onto <strong>{N.everyone}</strong>, pick your
        YouGrow credential in <strong>{N.sendEveryone}</strong>, then run it once by hand. Then look at its output: anyone counted under{" "}
        <C>failed</C> didn&apos;t arrive, and <C>results</C> says why.
      </P>
      <P>
        Drag on each person&apos;s real sign up date, so no one gets a late welcome: sign up journeys only enrol people who signed up
        inside their window. If you don&apos;t keep that date, delete its line.
      </P>
      <P>
        You can run it again, and no one is added twice. What it sends replaces what YouGrow has, so your table has to hold each
        person&apos;s latest answer about marketing email. If it might not, leave <C>marketing</C> empty that time.
      </P>

      <H2 id="more">What someone does later</H2>
      <P>
        Getting started emails ask people to do what&apos;s next in your product, such as Add your first plant. Add those steps on the
        product&apos;s <strong>Catalog</strong> tab before you build a journey: without them, the 7-day journey can&apos;t be published.
        Then your workflow has to send them. Until it does, YouGrow takes every step as not done, so its emails ask people to do what
        they&apos;ve already done.
      </P>
      <P>
        <strong>{W.more.changes.title}</strong> has two nodes to copy. Paste them where your workflow learns that someone finished a
        getting started step, or changed their answer about marketing email. Pick your YouGrow credential in <strong>{N.update}</strong>,
        then fill in the lines of <strong>{N.changed}</strong>:
      </P>
      <UL>
        <li>
          <C>id</C>: the same id you send for a sign up.
        </li>
        <li>
          <C>step</C>: the step they finished. Type its name from the product&apos;s <strong>Catalog</strong> tab, such as{" "}
          <C>first_plant</C>.
        </li>
        <li>
          <C>marketing</C>: their new answer. A no stops marketing email, and a yes starts it. Drag it on only if every run brings a
          step or an answer: with neither, it counts as a no.
        </li>
      </UL>
      <P>
        Leave the line you don&apos;t need empty, and <C>sentAt</C> as it is.
      </P>

      <H2 id="deleting">When someone deletes their account</H2>
      <P>
        <strong>{W.more.remove.title}</strong> has two nodes to copy, for after the step that deletes an account. Drag on the same id you
        send for a sign up, and pick your YouGrow credential. If YouGrow can&apos;t be reached, n8n lists the run as failed, so you can
        run it again. YouGrow answers the same for an id it doesn&apos;t have, so check the first one: <strong>Look up</strong> on the{" "}
        <strong>Users</strong> tab says when they were erased.
      </P>
      <P>
        Someone you delete by hand stays in YouGrow: press <strong>Erase</strong> beside them on your product&apos;s{" "}
        <strong>Users</strong> tab.
      </P>

      <H2 id="missing">If someone doesn&apos;t arrive</H2>
      <P>
        <strong>{N.send}</strong> never stops your workflow, so n8n says the run went well even when YouGrow refused it. Open the node in
        n8n. Its output says why:
      </P>
      <UL>
        <li>
          <strong>Credentials not found</strong>: it has no credential yet. Make one, as above.
        </li>
        <li>
          <strong>401</strong>: the User or the Password is wrong. Copy both again from YouGrow, or press{" "}
          <strong>{PW.secret.makeNew}</strong> on the Integration guide.
        </li>
        <li>
          <strong>Drag your own id and email onto {N.person}</strong>: this person came with no id or no email.
        </li>
        <li>
          <strong>400</strong>: YouGrow can&apos;t take a field, and names it. Most often it&apos;s a date.
        </li>
      </UL>
      <P>
        It tries twice, and nothing more is sent by itself. To catch someone up, run the nodes for the{" "}
        <Open href="#existing">people your product already has</Open>.
      </P>

      <H2 id="home">On Home</H2>
      <P>
        Until your product sends its first sign up, Home shows <strong>{W.card.title}</strong> in place of your next action:{" "}
        <strong>{W.card.signups.title}</strong>, then <strong>{W.card.welcome.title}</strong>.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>Your test person shows on your product&apos;s Events in YouGrow within a minute.</li>
        <li>
          On the Integration guide, <strong>{PW.secret.title}</strong> says when a call last used it.
        </li>
        <li>Users → Look up finds them by their id, with their email and sign up date.</li>
        <li>With the workflow published, someone new who signs up arrives without you running anything.</li>
        <li>Home shows your next action again once the first sign up arrives.</li>
      </Checks>

      <H2 id="messages">If you see a message</H2>
      <Messages
        rows={[
          [
            CW.publish.wrongTitle,
            <>
              A call used this product&apos;s key id with a different secret. If it was your workflow, copy the secret again, paste it as
              the Password of its credential in n8n, save, then run it again. Closed the window? Press {PW.secret.makeNew} on the
              Integration guide.
            </>,
          ],
          [
            W.noPrompt,
            <>
              The product isn&apos;t marked as built with n8n. Choose {N8N} under {BUILT_WORDS.setting.label} on its Settings tab.
            </>,
          ],
        ]}
      />

      <NextPage slug="connect-your-n8n-product" ideaWords={ideaWords} />
    </article>
  );
}
