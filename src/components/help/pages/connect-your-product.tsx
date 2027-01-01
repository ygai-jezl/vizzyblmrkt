import { C, H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning, WhoGetsWhichEmails } from "@/components/help/blocks";
import { isSiteSignupsEnabled } from "@/lib/waitlist/siteFlags";
import { isPeopleNameEnabled } from "@/lib/audience/flags";
import { isCatalogHistoryEnabled } from "@/lib/connect/v2/flags";
import { buildersHelp } from "@/lib/help/builders";
import type { HelpBodyProps } from "@/lib/help/pages";
import { peopleArea } from "@/lib/nav/terms";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { ACTIVITY_FACT, QUIET_AFTER_DAYS } from "@/lib/audience/personStage";
import { isRaiseNumbersEnabled } from "@/lib/raise/docs/flags";
import { BLOCK_NAME, PERIOD_WORDS } from "@/lib/raise/docs/words";
import { isConsentWordingEnabled } from "@/lib/consent/flags";
import { BASE44_WORDS } from "@/lib/connect/base44Words";
import { newBuildersOn } from "@/lib/connect/builders";
import { BUILT_WORDS } from "@/lib/connect/builders/words";
import { isWhatsNewEnabled } from "@/lib/whatsNew/flags";
import { WHATS_NEW_WORDS } from "@/lib/whatsNew/words";
import { isOneNewsletterEnabled } from "@/lib/newsletter/flags";
import { isBrandFiguresEnabled } from "@/lib/brandFigures/flags";
import { isShowProductOn } from "@/lib/productScreens/flags";
import { SHOW_WORDS } from "@/lib/productScreens/words";

/**
 * With ideas in the words (`ideaWords`, isIdeaWordsEnabled()) a newsletter list is a waitlist; stage 4 stays Launch product.
 * With real numbers in Raise kit decks (`raiseNumbers`, isRaiseNumbersEnabled()) it says how a deck counts active people.
 * With what people agree to on (`consentWording`, CONSENT_WORDING_ENABLED, F3) it says how a sign-up from
 * your own form names the words it showed (`consentVersion`), with the Node SDK too.
 * It names each app builder that is on (`builders`, buildersHelp()), which has steps of its own.
 * With Your figures (`brandFigures`, BRAND_FIGURES_ENABLED) it says how a product's totals are counted,
 * approved and withdrawn on its What we can say tab.
 * While a brand can show Vizzy its product (`showProduct`, isShowProductOn()) it says where that step is.
 */
export default function ConnectYourProductHelp({
  people = isPeopleNameEnabled(),
  catalogHistory = isCatalogHistoryEnabled(),
  ideaWords = isIdeaWordsEnabled(),
  raiseNumbers = isRaiseNumbersEnabled(),
  consentWording = isConsentWordingEnabled(),
  builders = buildersHelp(),
  brandFigures = isBrandFiguresEnabled(),
  showProduct = isShowProductOn(),
}: HelpBodyProps = {}) {
  return (
    <article>
      <H1>Connect your product</H1>
      <Lead>Tell YouGrow about your app and the steps of getting started in it, then hand the coding to your developer.</Lead>
      <Meta items={["About 15 minutes, plus your developer's time", "Admins", "Once per product"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Your app&apos;s code on GitHub or GitLab</li>
            <li>A developer who can change your app&apos;s server</li>
          </>
        }
        unlocks={
          <>
            <li>Onboarding journeys for your product&apos;s users</li>
            <li>A page for each user in {peopleArea(people)}</li>
            <li>Inviting your waitlist into your product</li>
          </>
        }
      />

      <Warning>
        Learn your steps, with your app&apos;s web address, before you build a journey. Without steps, the 7-day journey
        can&apos;t be published. Without the address, the buttons in its emails have no link.
      </Warning>

      <H2 id="sandbox">Try a sandbox first</H2>
      <P>
        A sandbox is a pretend product with a demo catalog and one test user: you. Try a journey on it before anyone writes
        code. It doesn&apos;t count as your product, on Home or for invites.
      </P>
      <Steps>
        <li>
          Open <Open href="/admin/products">Products</Open> and press <strong>Create sandbox</strong>.
        </li>
        <li>
          Press <strong>Create</strong>, then <strong>Open the sandbox</strong>.
        </li>
        <li>
          On the <strong>Sandbox</strong> tab, your test user has your sign-in email. To change it, edit it and press{" "}
          <strong>Save test users</strong>. It must be yours or on your verified domain.
        </li>
        <li>
          <Open href="/help/onboarding-journeys#build">Build a journey</Open> on the sandbox and publish it.
        </li>
        <li>
          Back on the <strong>Sandbox</strong> tab, press <strong>Signed up</strong>, then a step, to act as your product.
        </li>
      </Steps>

      <H2 id="connect">Connect a product</H2>
      <Steps>
        <li>
          On <Open href="/admin/products">Products</Open>, press <strong>Connect a product</strong>.
        </li>
        <li>
          Type a <strong>Name</strong>, such as your app&apos;s name.
        </li>
        <li>
          Under <strong>Which copy of your product is this?</strong>, choose <strong>Staging</strong>,{" "}
          <strong>Production</strong> or <strong>Not sure yet</strong>. Have both? Connect staging first, to test safely.
        </li>
        <li>
          Press <strong>Create</strong>.
        </li>
        <li>
          Copy the key id and the secret into your password manager, to share with your developer. The secret is shown only
          once.
        </li>
        <li>
          Tick <strong>I&apos;ve stored the secret somewhere safe</strong>, press <strong>Next</strong>, then{" "}
          <strong>Learn from my repo</strong>.
        </li>
      </Steps>
      {builders.on?.base44 ? (
        <P>
          Built your app with Base44? Choose <strong>{BASE44_WORDS.builtBase44}</strong> under{" "}
          <strong>{BASE44_WORDS.builtLabel}</strong>, and Base44&apos;s AI does the coding: the steps are in{" "}
          <Open href="/help/grow-your-base44-app">Grow your Base44 app</Open>.
        </P>
      ) : null}
      {builders.on?.lovable ? (
        <P>
          Built your app with Lovable? Choose <strong>Lovable</strong> under <strong>{BUILT_WORDS.label}</strong>, and Lovable&apos;s
          AI does the coding: the steps are in <Open href="/help/grow-your-lovable-app">Grow your Lovable app</Open>.
        </P>
      ) : null}
      {builders.on?.n8n ? (
        <P>
          Does an n8n workflow run when someone signs up? Choose <strong>n8n</strong> under <strong>{BUILT_WORDS.label}</strong>, and
          paste two nodes in place of writing code: the steps are in{" "}
          <Open href="/help/connect-your-n8n-product">Connect your n8n product</Open>.
        </P>
      ) : null}
      {newBuildersOn(builders.on ?? {}) ? (
        <P>
          Already connected the product? Say what it&apos;s built with on its <strong>Settings</strong> tab, under{" "}
          <strong>{BUILT_WORDS.setting.label}</strong>. Its guide changes to match, and its key and secret stay the same.
        </P>
      ) : null}

      <H2 id="learn">Learn your steps from your repo</H2>
      <P>
        YouGrow reads your code and suggests your onboarding steps, events and facts. It never changes your code.
      </P>
      <Steps>
        <li>
          On the product&apos;s <strong>Learn from repo</strong> tab, an admin presses <strong>Connect GitHub</strong> and
          chooses the repositories it may read. On GitLab, or a public repo? Press{" "}
          <strong>Add a repository by address (GitLab or public)</strong> instead.
        </li>
        <li>
          Tick up to 3, such as your web app and your backend, and press <strong>Learn from repo</strong>. It takes a few
          minutes, and you can leave the page.
        </li>
        <li>
          Read what it found. The trusted items are already ticked. Untick anything that&apos;s wrong.
        </li>
        <li>
          Under <strong>Add to the catalog</strong>, type <strong>Your app&apos;s web address</strong>, such as
          https://app.yourproduct.com. This turns each step into a link in your emails.
        </li>
        <li>
          Press <strong>Add selected to the catalog</strong>. The <strong>Catalog</strong> tab opens with what you kept.
        </li>
      </Steps>
      <P>
        No steps found? Run it again on the repository that holds your sign-up and setup, or add the steps yourself on the{" "}
        <strong>Catalog</strong> tab. In a company&apos;s GitHub organisation, an owner may need to approve the app first. See{" "}
        <Open href="/developers/connect-your-code">how connecting works</Open>.
      </P>
      {catalogHistory ? (
        <P>
          Every save of the catalog is kept under <strong>History</strong> on the <strong>Catalog</strong> tab, with what
          changed, who saved it and when. Someone no longer on your team shows as <strong>Former team member</strong>.{" "}
          <strong>Restore</strong> brings an earlier version back as a new one, so nothing is lost.
        </P>
      ) : null}

      {showProduct ? (
        <>
          <H2 id="show">Show Vizzy your product</H2>
          <P>
            Connecting a product also offers <strong>{SHOW_WORDS.title}</strong>: a few pictures of your app, so your posts can show the real
            thing. Take them from Chrome, paste a link, or upload some, and keep only the ones you want. The steps are in{" "}
            <Open href="/help/show-vizzy-your-product">Show Vizzy your product</Open>.
          </P>
          <P>
            It&apos;s recommended, not needed. Press <strong>{SHOW_WORDS.skip}</strong>, and find it later on the product&apos;s{" "}
            <strong>Setup</strong> tab or in <Open href="/admin/brand-kit/screenshots">Brand › Screenshots</Open>.
          </P>
        </>
      ) : null}

      {isWhatsNewEnabled() ? (
        <>
          <H2 id="whats-new">What&apos;s new from pull requests</H2>
          <P>
            On the product&apos;s <strong>Settings</strong> tab, <strong>{WHATS_NEW_WORDS.toggle}</strong> drafts the What&apos;s new part of
            your newsletter from the pull requests you merge, through the YouGrow GitHub App. It reads titles, labels, descriptions
            and file names, never code.{isOneNewsletterEnabled() ? " Your newsletter's Settings choose which products go in, and the section's heading." : ""}{" "}
            See <Open href="/help/whats-new-from-pull-requests">What&apos;s new from pull requests</Open>.
          </P>
        </>
      ) : null}

      <H2 id="developer">What to send your developer</H2>
      <Steps>
        <li>The key id and secret, through your password manager.</li>
        <li>
          The prompt from <strong>Copy prompt</strong> on the <strong>Integration guide</strong> tab. A coding agent such as
          Claude Code or Cursor can work from it. It has no secrets in it.
        </li>
        <li>
          The <Open href="/developers">developer docs</Open>.
        </li>
      </Steps>
      <P>
        Sign-ups come first: without them, no journey sends anything. Each sign-up should include consent, or your
        marketing emails won&apos;t go out. Service emails don&apos;t need it, such as the welcome and the getting started
        emails. Steps come next. The guide lists every task in that order, and says what happens if it&apos;s skipped. Details: <Open href="/developers/users">sending users</Open>. The <strong>Setup</strong> tab ticks each part
        off as it arrives.
      </P>

      {raiseNumbers ? (
        <>
          <H2 id="active-people">Counting active people</H2>
          <P>
            A <Open href="/help/raise-kit#numbers">Raise kit</Open> deck can show <strong>{BLOCK_NAME.activeProductUsers("Acme app")}</strong>,{" "}
            {PERIOD_WORDS.lastDays(QUIET_AFTER_DAYS)}: the people who used it within its Quiet after clock. It needs the date each
            person last used your product.
          </P>
          <Steps>
            <li>
              Ask your developer to send <C>{ACTIVITY_FACT}</C> as a fact for everyone you already hold, then whenever it changes. See{" "}
              <Open href="/developers/users">sending users</Open>.
            </li>
            <li>
              On the product&apos;s <strong>Catalog</strong> tab, under Facts, set its type to <strong>date</strong>. Until then it is
              only text.
            </li>
            <li>
              On its <strong>Settings</strong> tab, under <strong>How we read stages</strong>, <strong>Quiet after</strong> sets the
              period: {QUIET_AFTER_DAYS} days unless you change it, up to 90.
            </li>
          </Steps>
          <UL>
            <li>
              Someone counts as active while their date is inside that clock. Once it is older they are quiet instead, from the next
              daily check.
            </li>
            <li>A staging copy of your product, or a sandbox, never counts.</li>
            <li>
              Without the date nobody counts as active, so a deck shows <strong>{BLOCK_NAME.productUsers("Acme app")}</strong>,{" "}
              {PERIOD_WORDS.allTime}, instead.
            </li>
          </UL>
        </>
      ) : null}

      {brandFigures ? (
        <>
          <H2 id="figures">What we can say</H2>
          <P>
            Your product&apos;s own numbers make an article nobody else can write. The product&apos;s{" "}
            <strong>What we can say</strong> tab counts what your app sends and offers totals, such as &quot;140 clinics took a
            booking in November 2026&quot;, each with how it was counted. They are totals only, never a person, and no article
            uses one until an admin approves it.
          </P>
          <Steps>
            <li>
              Open your product on <Open href="/admin/products">Products</Open>, then its <strong>What we can say</strong> tab.
            </li>
            <li>
              Press <strong>Approve</strong> beside a figure. Write the words after the number the way your articles would, such
              as &quot;clinics took a booking&quot;. The number and its month come from YouGrow, so nobody types them.
            </li>
            <li>
              Read the line after <strong>In an article</strong>, then press <strong>Approve for articles</strong>. New blog
              articles can state it from then on: see{" "}
              <Open href="/help/write-and-schedule#your-figures">Your own figures in an article</Open>.
            </li>
          </Steps>
          <UL>
            <li>
              Every figure has at least 10 different people behind it, and no count in it is under 10. Two accounts with one
              email address are one person. A share has 10 or more on each side, those who did it and those who didn&apos;t. A
              smaller one shows <strong>Too few</strong>, with how many there are so far. <strong>Not yet</strong> marks one
              YouGrow can&apos;t offer yet, with why. Fewer than 10 clinics, shops or gyms? It counts the people who did it
              instead.
            </li>
            <li>
              It counts the events and steps your <strong>Catalog</strong> tab names, by whole calendar months in UTC: the 12
              events that happen most, and any you have approved a figure of. In Los Angeles or
              Auckland, say, what happens in a month&apos;s first or last hours can count in the month beside it. A month is ready 2 days after it ends, and what people do
              in their first week 9 days after. What reaches YouGrow late still counts for 14 days, so a new month&apos;s number
              can grow a little. YouGrow reads up to 15,000 of one event for a month, and offers no figure past that.
            </li>
            <li>
              A month is offered only when the event was arriving before it began and still arrives after it ended. One that
              started or stopped part way through would give a number that is too low. So would a month in which your brand was
              stopped for a time, since what your app sent then isn&apos;t kept, and that isn&apos;t offered either.
            </li>
            <li>
              Two figures can each be fine and still give away a small group side by side: 100 people signed up, and 97 did
              something, says 3 didn&apos;t. A figure that would leave fewer than 10 people beside one you have already said waits as{" "}
              <strong>Not yet</strong>, and the tab names the one you said. So a newer count of the people signed up waits until it
              has moved by 10 or more, once an article states the old one.
            </li>
            <li>
              What people did leaves out anyone your app marks as excluded, such as staff and test accounts. How many people
              signed up, and how many are active, are read on the day and count staff and test accounts too. No figure counts accounts
              deleted since.
            </li>
            <li>
              A share of people&apos;s first week needs YouGrow to hear of them as they sign up. Connected your app later, or
              deleted many of those accounts since? Those months aren&apos;t offered, and the tab says so. The first ones offered
              begin after you connected it. A step or event your app began to send later waits the same way: the first months offered
              begin once it has come from 10 different people.
            </li>
            <li>
              A yes covers that number for that month. When a newer month is ready the tab offers it, and articles keep using the
              one you approved until you approve the new one. When it can&apos;t offer one, the tab says why. After 12 months a figure is{" "}
              <strong>Too old for new articles</strong>.
            </li>
            <li>A brand can have up to 20 approved figures.</li>
            <li>
              Changed your mind? Press <strong>Withdraw</strong>, then <strong>Withdraw it</strong>. New articles stop using it.
              The ones that state it stay as written, and the tab lists it as <strong>Withdrawn</strong> with their names until
              the number is gone from each. Open one and edit it, or press <strong>Check facts</strong>, which should take the number
              out or list it under <strong>Figures to check</strong>. Two things to know: it never changes an approved article,
              so edit that one first, and it keeps a number your knowledge or Proof gives too, so take that one out yourself.
            </li>
            <li>
              Once you disconnect a product its tab stays while it has approved figures, or an article still states one, so you
              can still withdraw them and find those articles.
            </li>
            <li>A staging copy of your product, or a sandbox, has no such tab.</li>
          </UL>
          <P>
            You can also ask Vizzy &quot;what can we say from our data?&quot; Vizzy reads the same lists. Only an admin approves or
            withdraws, on the tab.
          </P>
        </>
      ) : null}

      {isSiteSignupsEnabled() ? (
        <>
          <H2 id="newsletter">Your app&apos;s users and your newsletter</H2>
          <P>
            People your app sends get onboarding journeys only, never broadcasts or the weekly newsletter. Want a newsletter
            list? Use {ideaWords ? "a waitlist" : "a launch"}&apos;s site key, not <C>users.update</C>. See{" "}
            <Open href="/help/newsletter-from-your-site">Newsletter from your own site</Open>.
          </P>
          {consentWording ? (
            <P>
              Your own sign-up form can name the words it showed: send their version from Settings › Sending › What people agree to
              as <C>consentVersion</C> with each sign-up, or pass it to <C>signups.add</C> in the Node SDK, made with the site key. It
              never stops a sign-up, and without it the person&apos;s Proof says your own form didn&apos;t send its words. See{" "}
              <Open href="/help/newsletter-from-your-site#agree">Say what they agree to</Open>.
            </P>
          ) : null}
          <WhoGetsWhichEmails ideaWords={ideaWords} />
        </>
      ) : null}

      <H2 id="test">Test the context endpoint (optional)</H2>
      <P>
        Only for emails that tell people what their own results mean. Your developer builds the{" "}
        <Open href="/developers/context-endpoint">context endpoint</Open> and adds its address on the{" "}
        <strong>Settings</strong> tab, with <strong>Enabled</strong> ticked.
      </P>
      <Steps>
        <li>
          On the <strong>Test connection</strong> tab, type one user&apos;s id, as your app knows them.
        </li>
        <li>
          Press <strong>Test connection</strong>. A good answer starts &quot;Valid context in&quot; and lists their steps,
          facts and insight sentences.
        </li>
      </Steps>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>
          The <strong>Setup</strong> tab ticks <strong>Learn your product from its repo</strong> and{" "}
          <strong>Receive your users&apos; sign-ups and steps</strong>.
        </li>
        <li>
          The <strong>Events</strong> tab lists what your app sends. Refused writes show under{" "}
          <strong>Recent rejections</strong>, with the reason.
        </li>
        <li>
          On <Open href="/admin">Home</Open>, Launch product says &quot;Receiving events&quot;.
        </li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [
            "That isn't a GitHub or GitLab repository address (e.g. github.com/your-org/your-app).",
            "Paste the repository's address, such as github.com/your-org/your-app.",
          ],
          ["Your app's address must start with https://.", "Type the full address, starting https://."],
          [
            "Repo analysis isn't set up in this environment yet.",
            "Whoever runs your YouGrow needs to set it up. Until then, add your steps on the Catalog tab.",
          ],
          [
            "No context endpoint is set up (or it's disabled)",
            "Add its address on the Settings tab, tick Enabled and press Save settings.",
          ],
          ...(brandFigures
            ? ([
                [
                  "The number changed since you opened this. Look at the new one before you approve it.",
                  "People were removed, the Catalog changed, or the count is read as of today. Read the new number on What we can say, then approve it.",
                ],
                [
                  "You have 20 approved figures, the most a brand can have. Withdraw one first.",
                  "On What we can say, withdraw one your articles no longer need.",
                ],
              ] satisfies Array<[string, string]>)
            : []),
        ]}
      />

      <NextPage slug="connect-your-product" />
    </article>
  );
}
