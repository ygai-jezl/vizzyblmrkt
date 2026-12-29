import { H1, H2, Lead, P } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning } from "@/components/help/blocks";
import type { ReactNode } from "react";
import { isConnectorRevokeEnabled, isConnectorRevokeXEnabled, isGitHubAppLinkEnabled } from "@/lib/integrations/flags";
import { isConnectorsScreenEnabled } from "@/lib/connectors/flags";
import type { HelpBodyProps } from "@/lib/help/pages";
import { isWorkDeliveryEnabled, isWorkShipPathEnabled } from "@/lib/work/flags";
import { DELIVERY_WORDS, permissionLine } from "@/lib/work/delivery/words";
import { isMailchimpConnectEnabled } from "@/lib/mailchimp/flags";
import { MAILCHIMP_CHECK_WORDS, MAILCHIMP_FIX_BY_RUNNER, MAILCHIMP_UNSUBSCRIBE_WORDS, MAILCHIMP_WORDS, mailchimpConnectError } from "@/lib/mailchimp/connectWords";

/** The GitHub row's line while an install hasn't accepted the delivery reads, for a made-up account. */
const PERMISSION_EXAMPLE = permissionLine("acme");

/**
 * /help/connected-accounts. With Work's delivery line on (WORK_DELIVERY_ENABLED, ADR-0038, a server
 * switch the How to drawer passes as `workDelivery`), #github says the YouGrow app also reads pull
 * requests, checks and commit statuses for Work, how an owner accepts them on GitHub, and what the
 * GitHub row on Settings › Connections then says, quoting its lines. While Work learns how each repo
 * ships too (WORK_SHIP_PATH_ENABLED, `workShipPath`), it says those reads are also for that.
 * While an admin can connect the brand's own Mailchimp account (MAILCHIMP_CONNECT_ENABLED,
 * `mailchimpConnect`), #mailchimp says how, in the row's words and Mailchimp's own.
 */
export default function ConnectedAccountsHelp({
  workDelivery = isWorkDeliveryEnabled(),
  workShipPath = isWorkShipPathEnabled(),
  mailchimpConnect = isMailchimpConnectEnabled(),
}: HelpBodyProps = {}) {
  // Connecting GitHub authorises first and offers Which GitHub account? (GITHUB_APP_LINK_ENABLED).
  const linking = isGitHubAppLinkEnabled();
  const linkMessages: Array<[string, ReactNode]> = linking
    ? [
        ["That choice expired.", "The list of accounts lasts ten minutes. Press Install on GitHub (read-only) again."],
        ["That GitHub account wasn't one of the choices.", "Start again from Settings › Connections and pick from the list."],
        [
          "You can see only some of the repositories on that install",
          "Ask whoever manages the app on GitHub for access to all its repositories, or install it on another account.",
        ],
        [
          "Your GitHub repositories were updated. To let this brand read the ones you added, confirm below.",
          "You added repositories on GitHub and can see every repository on that install. The card below names the brand you have open and lists what it would add. Press Add to add them to that brand, or Not now to leave them held back.",
        ],
        [
          "Other brands connected to this GitHub account keep their own list.",
          "Adding repositories on that card changes only the brand it names. Another brand on the same install adds them from its own Settings › Connections.",
        ],
        [
          "Your GitHub repositories were updated. Any you added are held back",
          "Someone changed the YouGrow app's repositories on GitHub, and YouGrow couldn't confirm they can see every repository on that install, or they're a member. An admin who can see them all presses Connect again next to GitHub.",
        ],
        [
          "Repositories added after it was connected wait until an admin who can see all of its repositories connects again.",
          "Learn from repo lists only the repositories the install had when it was connected, and says how many it holds back. An admin who can see every repository on the install presses Connect again and picks the account on the Which GitHub account? card.",
        ],
        [
          "Connect GitHub again so YouGrow keeps a list of the repositories this brand may read.",
          "GitHub was connected before YouGrow kept that list. Until an admin presses Connect again, Learn from repo lists none of its repositories.",
        ],
      ]
    : [];
  return (
    <article>
      <H1>Connected accounts</H1>
      <Lead>
        Connect LinkedIn or X so your scheduled posts publish on time. Connect GitHub or GitLab only if your code is in a
        private repo.
      </Lead>
      <Meta items={["About 5 minutes", "Admins", "Once per brand"]} />
      <P>
        Only admins connect or disconnect accounts. Everyone else on your team sees what&apos;s connected, and asks an admin
        when something needs connecting.
      </P>
      {isConnectorsScreenEnabled() ? (
        <P>
          These accounts are under <strong>Accounts</strong> in Settings › Connections. To bring in numbers from Cloudflare,
          Google Search Console or Google Analytics instead, see <Open href="/help/connected-data">Connected data</Open>.
        </P>
      ) : null}

      <BeforeAndUnlocks
        before={
          <>
            <li>The LinkedIn or X account you post from</li>
            <li>For a LinkedIn Company Page: you&apos;re an admin of that Page on LinkedIn</li>
            <li>For GitHub: you can install apps on the account or organisation that owns the code, or know who can</li>
          </>
        }
        unlocks={
          <>
            <li>Scheduled posts that publish themselves</li>
            <li>
              Knowledge and <strong>Learn from repo</strong> from a private repo
            </li>
          </>
        }
      />

      <Warning>
        Connect before you schedule. YouGrow won&apos;t schedule a LinkedIn or X post until its account is connected.
      </Warning>

      <H2 id="social">Connect LinkedIn or X</H2>
      <Steps>
        <li>
          Open <Open href="/admin/account/connections">Settings › Connections</Open>.
        </li>
        <li>
          Find the account you post from: <strong>LinkedIn</strong> for your own profile, <strong>LinkedIn Pages</strong> for a
          Company Page, or <strong>X (Twitter)</strong>.
        </li>
        <li>
          Press <strong>Connect</strong>. A new window opens.
        </li>
        <li>Sign in and allow access. When the window says it&apos;s connected, close it.</li>
      </Steps>
      <P>
        With a Page connected, each LinkedIn post has a <strong>Post as</strong> list. Choose your profile or the Page there
        when you schedule.
      </P>

      <H2 id="github">Connect GitHub or GitLab</H2>
      <P>
        YouGrow reads code for a programme&apos;s <Open href="/help/programmes-and-knowledge#knowledge">knowledge</Open> and
        for <Open href="/help/connect-your-product#learn">Learn from repo</Open>. A public repo needs nothing here. A private
        one needs a connection. Access is read only: YouGrow never changes your code.
      </P>
      <Steps>
        <li>
          Open <Open href="/admin/account/connections">Settings › Connections</Open>.
        </li>
        <li>
          Next to <strong>GitHub</strong>, press <strong>Install on GitHub (read-only)</strong>.
        </li>
        {linking ? (
          <>
            <li>GitHub asks you to authorise YouGrow. This only checks who you are.</li>
            <li>
              Already installed on your account or organisation? Under <strong>Which GitHub account?</strong>, press{" "}
              <strong>Use this</strong> next to it. You&apos;re done. Otherwise press <strong>Install on another account</strong>.
              Installs where you can see only some of the repositories aren&apos;t listed, and the card says how many it left out.
            </li>
          </>
        ) : null}
        <li>On GitHub, choose the account or organisation that owns your code.</li>
        <li>
          Under <strong>Repository access</strong>, choose <strong>Only select repositories</strong> and pick your repos.
        </li>
        <li>
          Press <strong>Install</strong>, then close the window when it says it&apos;s connected.
        </li>
      </Steps>
      <P>
        Using GitLab? Press <strong>Connect</strong> next to <strong>GitLab</strong> and allow access. It&apos;s read only too.
        YouGrow renews GitLab&apos;s access by itself. A GitLab connection made before YouGrow started renewing it needs
        reconnecting once: press <strong>Reconnect</strong> next to it. The repos you chose stay chosen.
      </P>
      {linking ? (
        <P>
          In an organisation you don&apos;t own, GitHub shows <strong>Request</strong> instead of Install, and YouGrow says
          Request sent. Once an owner approves it, press <strong>Install on GitHub (read-only)</strong> again and pick the
          organisation under <strong>Which GitHub account?</strong>. To change which repos YouGrow can read, use{" "}
          <strong>Add or remove repositories on GitHub</strong>, which opens that install&apos;s own settings page. More
          detail is in <Open href="/developers/connect-your-code">Connecting your code</Open>.
        </P>
      ) : (
        <P>
          In an organisation you don&apos;t own, GitHub shows <strong>Request</strong> instead of Install. Once an owner approves
          it, press <strong>Install on GitHub (read-only)</strong> again. To change which repos YouGrow can read, use{" "}
          <strong>Add or remove repositories on GitHub</strong>. More detail is in{" "}
          <Open href="/developers/connect-your-code">Connecting your code</Open>.
        </P>
      )}
      {linking ? (
        <P>
          YouGrow reads only the repos an install had when you connected it. A repo added to it later is held back, in
          every brand connected to that install, until an admin of the brand who can see every repo on it presses{" "}
          <strong>Connect again</strong> next to GitHub. If that admin adds the repo on GitHub themselves, YouGrow asks them
          when GitHub sends them back: a card named <strong>Add repositories to</strong> the brand they have open lists the
          new repos. Check the brand, then press <strong>Add to</strong> it, or <strong>Not now</strong>. A repo removed on
          GitHub is gone from YouGrow at once.
        </P>
      ) : null}
      {workDelivery ? (
        <>
          <P>
            The YouGrow app also asks GitHub for three more reads: pull requests, checks and commit statuses. They are read
            only, and only{" "}
            {workShipPath ? (
              <>
                Work uses them: to show where a task&apos;s pull request is (<Open href="/help/work#delivery">Delivery</Open>), and
                to learn the steps your code takes to your users (<Open href="/help/work#how-you-ship">How you ship</Open>).
              </>
            ) : (
              <>
                Work&apos;s delivery line uses them, to show where a task&apos;s pull request is (
                <Open href="/help/work#delivery">Delivery</Open>).
              </>
            )}{" "}
            Knowledge and Learn from repo keep working without them.
          </P>
          <Steps>
            <li>
              When the app first asks, GitHub asks an owner of each account or organisation it&apos;s installed on to accept.
              Until one does, the GitHub row says &quot;{PERMISSION_EXAMPLE}&quot;
            </li>
            <li>
              An admin presses <strong>{DELIVERY_WORDS.reviewOnGitHub}</strong> on that row. It opens the install&apos;s page on
              GitHub, where an owner reviews the new permissions and accepts them.
            </li>
            <li>
              Once accepted, the row says &quot;{DELIVERY_WORDS.accepted}&quot; Work reads them within a day, or at once when
              someone presses Check now on a task.
            </li>
          </Steps>
          <P>
            If the YouGrow app itself doesn&apos;t ask for them yet, the row says &quot;{DELIVERY_WORDS.appMissing}&quot; Whoever
            runs your copy of YouGrow adds them to its GitHub App.
          </P>
        </>
      ) : null}

      {mailchimpConnect ? <ConnectMailchimp /> : null}

      <H2 id="check">Check it worked</H2>
      <Checks>
        {mailchimpConnect ? (
          <li>
            Mailchimp says <strong>Connected to</strong> and your audience&apos;s name.
          </li>
        ) : null}
        <li>
          Each account you connected says <strong>Connected as</strong> and your account name. GitHub and GitLab also show{" "}
          <strong>Read-only</strong>.
        </li>
        <li>
          On <Open href="/admin">Home</Open>, &quot;Connect LinkedIn or X&quot; is ticked, and &quot;Connect GitHub&quot; too if
          you connected it.
        </li>
      </Checks>

      <H2 id="disconnect">Disconnect an account</H2>
      {isConnectorRevokeEnabled() ? (
        <P>
          Disconnect removes the connection from YouGrow. For{" "}
          {isConnectorRevokeXEnabled() ? "GitLab, X and an older GitHub connection" : "GitLab and an older GitHub connection"}{" "}
          it also cancels YouGrow&apos;s access on that service. It never removes the YouGrow app from GitHub, because other
          brands may use the same installation. You can uninstall it on GitHub, but that stops it for every brand that uses
          it.{" "}
          {isConnectorRevokeXEnabled()
            ? "For LinkedIn, you can remove YouGrow in your LinkedIn settings, but that stops it for every brand connected with the same LinkedIn account."
            : "For LinkedIn or X, you can remove YouGrow in that service's settings, but that stops it for every brand connected with the same account."}
        </P>
      ) : (
        <P>
          Disconnect removes the connection from YouGrow. To cancel YouGrow&apos;s access on the service too, remove YouGrow
          in that service&apos;s settings. That stops it for every brand connected with the same account.
        </P>
      )}

      {mailchimpConnect ? (
        <P>
          Disconnecting Mailchimp makes YouGrow forget the key and the audience. Nobody is removed from your audience, but
          YouGrow no longer hears about unsubscribes from the newsletters you already sent. To cancel the key as well, delete it in Mailchimp under Extras, then API keys.
        </P>
      ) : null}

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [
            "Not set up on this YouGrow yet.",
            "Whoever runs your YouGrow hasn't added this service's app keys yet. Ask them to.",
          ],
          [
            "Only admins can connect or disconnect accounts.",
            "You're a member of this brand, so you see what's connected but can't change it. Ask an admin.",
          ],
          [
            "Only admins can connect accounts. Ask an admin on your team.",
            "You pressed Connect as a member. An admin on your brand connects it from the same page.",
          ],
          [
            "Ask an admin to connect it for private repos.",
            "Reading a private repo needs GitHub or GitLab connected, and only an admin can connect it. A public repo needs nothing.",
          ],
          [
            "Connect LinkedIn to publish this post",
            "A post was due before LinkedIn was connected. Ask an admin to connect it, then pick a new time on the post and press Reschedule.",
          ],
          [
            "Connect your LinkedIn page to publish this post",
            "A YouGrow admin who is also an admin of the Page on LinkedIn connects LinkedIn Pages. Then reschedule the post.",
          ],
          [
            "Connect X to publish this post",
            "Ask an admin to connect X (Twitter), then pick a new time on the post and press Reschedule.",
          ],
          [
            "Request sent",
            linking
              ? "Your GitHub organisation's owners must approve the app. Once one does, press Install on GitHub (read-only) again and pick the organisation."
              : "Your GitHub organisation's owners must approve the app. Once one does, press Install on GitHub (read-only) again.",
          ],
          ...linkMessages,
          [
            "This brand isn't connected to that GitHub account.",
            "Someone changed the YouGrow app's repositories on GitHub, and the brand you have open doesn't use that install. Ask an admin of the brand to connect it, or open the brand that uses it.",
          ],
          [
            "This older connection can also write to your repos.",
            "An admin presses Switch now to move to the read-only YouGrow app.",
          ],
          ...(workDelivery
            ? ([
                ...[PERMISSION_EXAMPLE, permissionLine(null)].map((line): [string, ReactNode] => [
                  line,
                  "An owner of that GitHub account or organisation accepts the new read permissions on GitHub. An admin presses Review on GitHub on the GitHub row to open the page.",
                ]),
                [
                  DELIVERY_WORDS.appMissing,
                  "Whoever runs your copy of YouGrow adds Pull requests, Checks and Commit statuses, each Read-only, to its GitHub App on GitHub.",
                ],
              ] as Array<[string, ReactNode]>)
            : []),
          [
            "This connection needs reconnecting.",
            "The service no longer accepts YouGrow's access, or an older GitLab connection needs renewing. An admin presses Reconnect next to it. Chosen repos stay chosen.",
          ],
          [
            "Ask an admin to reconnect it.",
            "A connection needs reconnecting and you're a member, so you can't do it yourself. An admin presses Reconnect in Settings › Connections.",
          ],
          ...(mailchimpConnect ? MAILCHIMP_MESSAGES : []),
        ]}
      />

      <NextPage slug="connected-accounts" />
    </article>
  );
}

function ConnectMailchimp() {
  return (
    <>
      <H2 id="mailchimp">Connect Mailchimp</H2>
      <P>
        YouGrow writes your newsletters, and Mailchimp sends them. Connect your own Mailchimp account so they go out from it,
        to an audience you pick. You need an account with at least one audience, and to be a Manager, Admin or Owner in it.
      </P>
      <Steps>
        <li>
          Open <Open href="/admin/account/connections">Settings › Connections</Open>. Next to <strong>Mailchimp</strong>, press{" "}
          <strong>{MAILCHIMP_WORDS.connect}</strong>.
        </li>
        {MAILCHIMP_WORDS.keySteps.map((s) => (
          <li key={s}>{s}</li>
        ))}
        <li>
          Press <strong>{MAILCHIMP_WORDS.find}</strong>, pick your audience, then press <strong>{MAILCHIMP_WORDS.save}</strong>.
        </li>
        <li>
          Your newsletters use your brand&apos;s Reply-to address. Set one if you haven&apos;t (
          <Open href="/help/email-sending#sender">Add your sender details</Open>), then verify the same address in Mailchimp.
          Mailchimp won&apos;t send from an address it hasn&apos;t verified, and it can&apos;t authenticate free ones such as Gmail.
        </li>
      </Steps>
      <P>
        Paste the key only into that box, never into a chat, an email or Ask Vizzy. YouGrow stores it encrypted and never shows
        it again. Mailchimp stops a key a year after you make it. When that happens the row says so, and an admin presses{" "}
        <strong>{MAILCHIMP_WORDS.change}</strong> and pastes a new one.
      </P>
      <P>{MAILCHIMP_WORDS.whoJoins}</P>
      <P>
        When you connect, YouGrow asks Mailchimp to tell it about unsubscribes in that audience, so someone who unsubscribes
        from a newsletter stops getting your other marketing emails too. The row says &quot;{MAILCHIMP_WORDS.hears}&quot; when
        that works. It counts whether the person unsubscribes or someone on your team does it for them in Mailchimp. It
        doesn&apos;t count people who unsubscribed before you connected, or whom another tool unsubscribed through
        Mailchimp&apos;s API.
      </P>
      <P>
        If you change the audience, disconnect, or paste a new key after a break, YouGrow brings Mailchimp up to date before
        your next newsletter, so nobody who asked you to stop in the meantime gets it.
      </P>
    </>
  );
}

const MAILCHIMP_MESSAGES: Array<[string, ReactNode]> = [
  [MAILCHIMP_WORDS.notSetUp, "Whoever runs your YouGrow turns on MAILCHIMP_KEY_SEALED_ENABLED and sets MAILCHIMP_KEY_ENC_KEY. Until then it doesn't ask for a key."],
  [MAILCHIMP_WORDS.shared, "Your newsletters already send. Connect your own account if you want them to come from it instead."],
  [MAILCHIMP_CHECK_WORDS.key_refused, "Make a new key in the same Mailchimp account, press Change next to Mailchimp and paste it. Your audience is already picked."],
  [MAILCHIMP_CHECK_WORDS.audience_gone, "Someone deleted the audience in Mailchimp. Press Change, then Find audiences, and pick another."],
  [MAILCHIMP_CHECK_WORDS.key_locked, "Whoever runs your YouGrow changed the key that protects saved keys. Press Change and paste your Mailchimp key again."],
  [MAILCHIMP_FIX_BY_RUNNER, "There is no Change button until MAILCHIMP_KEY_SEALED_ENABLED and MAILCHIMP_KEY_ENC_KEY are set. Don't disconnect: the saved key may open again once they are."],
  [MAILCHIMP_WORDS.notSeen, "Your new key is from another Mailchimp account, or your audience was deleted. Check the key before you pick a different audience."],
  [mailchimpConnectError("no_reply"), "The page lost its connection to YouGrow. The row says what was saved once you reload."],
  [MAILCHIMP_UNSUBSCRIBE_WORDS.off, "An admin presses Try again. If it stays, check that your Mailchimp plan and role let you add webhooks to the audience."],
  [MAILCHIMP_UNSUBSCRIBE_WORDS.not_set_up, "Whoever runs your YouGrow sets MAILCHIMP_WEBHOOK_KEY. Then an admin presses Try again on the Mailchimp row."],
  [mailchimpConnectError("key_refused"), "Copy the key again. Mailchimp shows it only when you make it, so make a new one if you no longer have it."],
  [mailchimpConnectError("audience_in_use"), "Each brand needs its own audience, so an unsubscribe reaches the right one."],
  [MAILCHIMP_WORDS.noAudiences, "Every Mailchimp account can have at least one audience. Make it under Audience in Mailchimp."],
];
