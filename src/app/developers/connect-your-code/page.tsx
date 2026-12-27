import { C, Code, Fields, H1, H2, H3, Lead, Note, OL, P, UL } from "@/components/developers/Doc";
import { docsOrigin, githubAppPublicUrl } from "@/lib/developers/flags";
import { isGitRepoSelectionEnabled } from "@/lib/integrations/repos";
import { isConnectorRevokeEnabled, isGitHubAppLinkEnabled } from "@/lib/integrations/flags";
import { isWorkDeliveryEnabled, isWorkShipPathEnabled } from "@/lib/work/flags";

export default function ConnectYourCodeDocs() {
  const app = githubAppPublicUrl();
  const origin = docsOrigin();
  // GitLab's project chooser (and its read_api scope) exist only with repo selection on.
  const selection = isGitRepoSelectionEnabled();
  // Disconnect also cancels access at GitLab and on an older GitHub connection.
  const revoke = isConnectorRevokeEnabled();
  // Connecting authorises first and lists installs that already exist (GITHUB_APP_LINK_ENABLED).
  const linking = isGitHubAppLinkEnabled();
  // Work's delivery line (WORK_DELIVERY_ENABLED, ADR-0038): the app also reads pull requests, checks
  // and commit statuses, and the rows below say what that reads and keeps. With it off, the page is
  // word for word as it was before the line.
  const delivery = isWorkDeliveryEnabled();
  // How you ship (WORK_SHIP_PATH_ENABLED, Work task 63) reads the repo's other pull requests too.
  const shipPath = delivery && isWorkShipPathEnabled();
  return (
    <article>
      <H1>Connecting your code</H1>
      <Lead>
        YouGrow reads your product&apos;s code to learn how it works: where people sign up, what getting started means and
        which numbers it can report about each user. So setting up lifecycle email takes minutes, not a project.
        Access is <strong>read-only</strong>, limited to the repositories you choose, and you can remove it at any time.
      </Lead>

      <H2 id="what">What YouGrow can and can&apos;t do</H2>
      <Fields
        rows={[
          ["Can", "", "Read the code in the repositories you choose, when you ask it to learn from them."],
          ...(delivery
            ? ([
                [
                  "Can",
                  "",
                  "Read the number, title, state, branch, commit ids and check results of pull requests linked to a Work task: about every 10 minutes while they are open, once a day after they close while their task is open, and after a merge its checks and whether this copy of YouGrow runs it, for up to 90 days and then, while its task is open, with each update of this copy for as long as it runs it.",
                ],
              ] as Array<[string, string, string]>)
            : []),
          ...(shipPath
            ? ([
                [
                  "Can",
                  "",
                  "Learn how a repository's work reaches your users. Once a day, after a Work task linked to one of its pull requests moves, read when its pull requests opened and merged and from which branch into which, the commit ids in up to 30 of them, to tell what each one carried, and the names of the checks on a few of the newest merges.",
                ],
              ] as Array<[string, string, string]>)
            : []),
          ["Can't", "", "Change anything: no pushing code, no pull requests, issues, comments or settings. GitHub enforces this: the app is only granted read access."],
          ["Can't", "", "See any repository you haven't chosen."],
          [
            "Keeps",
            "",
            `A short list of findings, each with a few lines of code as evidence. Secrets and keys are removed before anything is read or stored. The copy of your code is deleted as soon as the analysis finishes.${
              delivery
                ? " For a pull request linked to a Work task: its number, title, state, branch, commit ids and check counts, never its description, comments, author or code. Its title is cleared 30 days after YouGrow can no longer read it."
                : ""
            }${
              shipPath ? " For how a repository's work reaches your users: pull request numbers, branch and check names, counts and times, never a title, a description, a commit message, an author or code." : ""
            }`,
          ],
          [
            "Tokens",
            "",
            `We store no password or long-lived token for GitHub. Each analysis uses a read-only access token that expires within an hour.${
              delivery ? " Reading a pull request uses its own read-only token, narrowed to that one repository, which can read pull requests, checks and commit statuses but not code." : ""
            }`,
          ],
        ]}
      />

      <H2 id="github">Connect GitHub (about a minute)</H2>
      <OL>
        <li>
          In YouGrow, an admin of your brand opens <strong>Products → your product → Learn from repo</strong> and presses{" "}
          <strong>Connect GitHub</strong> (or uses <strong>Account → Connections</strong>). Only brand admins can connect.
        </li>
        {linking ? (
          <li>
            GitHub asks you to <strong>authorise</strong> YouGrow. This only confirms who you are.
          </li>
        ) : null}
        <li>
          GitHub shows the <strong>YouGrow</strong> app{app ? (
            <>
              {" "}
              (<a className="underline" href={app} target="_blank" rel="noreferrer">{app.replace("https://", "")}</a>)
            </>
          ) : null}{" "}
          {delivery ? (
            <>
              asking for <strong>read access to code, metadata, pull requests, checks and commit statuses</strong>, and nothing
              else.
            </>
          ) : (
            <>
              asking for <strong>read access to code and metadata</strong>, and nothing else.
            </>
          )}
        </li>
        <li>Choose where to install it: your personal account, or the organisation that owns your product&apos;s code.</li>
        <li>
          Under <strong>Repository access</strong>, pick <strong>Only select repositories</strong> and choose your
          product&apos;s repos, for example your web app and your backend. (You can change this later.)
        </li>
        <li>Press <strong>Install</strong>. You&apos;re returned to YouGrow, where your repositories are listed. Tick them and press <strong>Learn from repo</strong>.</li>
      </OL>
      {linking ? (
        <>
          <H3>Already installed?</H3>
          <P>
            If the YouGrow app is already on your account or organisation, YouGrow lists it under{" "}
            <strong>Which GitHub account?</strong> right after you authorise. Press <strong>Use this</strong>. Only installs
            where you can see every repository the app reads are listed, so nobody connects code they can&apos;t see, and the
            card says how many it left out. That check is made when you connect, and YouGrow keeps the list of repositories
            the install had then. Repositories added to the install later are held back until an admin who can see every
            repository on it connects again. You always choose: YouGrow never picks one for you.
          </P>
        </>
      ) : null}

      <H3>If your organisation needs approval</H3>
      <P>
        Only an organisation <strong>owner</strong> can install apps on an organisation. If you&apos;re a member, GitHub shows{" "}
        <strong>Request</strong> instead of Install. Press it, and YouGrow tells you the request is on its way. Your
        owners get a notification from GitHub; once one approves it (<strong>Organisation settings → GitHub Apps →
        Pending requests</strong>), press <strong>Connect GitHub</strong> again in YouGrow
        {linking ? (
          <>
            {" "}
            and pick the organisation under <strong>Which GitHub account?</strong> to finish.
          </>
        ) : (
          " to finish."
        )}
      </P>
      <P>Here&apos;s a message you can send them:</P>
      <Code title="For your GitHub organisation owner">{`Hi, we're setting up YouGrow for lifecycle email. It needs READ-ONLY access
to our product's code so it can learn our sign-up and onboarding steps.

Please approve the "YouGrow" GitHub app request${app ? ` (${app})` : ""}.
${
  delivery
    ? `It asks only for read access to code, metadata, pull requests, checks
and commit statuses, and only for the repositories we choose. It can't
push, open pull requests or change settings.`
    : `It asks only for read access to code and metadata, and only for the
repositories we choose. It can't push, open pull requests or change settings.`
}
Details: ${origin}/developers/connect-your-code`}</Code>

      <H3>Change which repositories YouGrow can read</H3>
      {linking ? (
        <P>
          In YouGrow, use <strong>Add or remove repositories on GitHub</strong> (on Learn from repo, or Account →
          Connections). That opens the install&apos;s own settings page on GitHub. Change <strong>Repository access</strong>{" "}
          and save. A repository you remove is gone from YouGrow at once. When GitHub sends you back after adding one, and
          you&apos;re an admin of the brand who can see every repository on the install, YouGrow shows a card that names the
          brand you have open and lists the new repositories: press <strong>Add to</strong> that brand to use them, or{" "}
          <strong>Not now</strong>. Otherwise YouGrow holds them back, and Learn from repo says how many, until such an admin
          presses <strong>Connect again</strong>.
        </P>
      ) : (
        <P>
          In YouGrow, use <strong>Add or remove repositories on GitHub</strong> (on Learn from repo, or Account →
          Connections). That opens GitHub&apos;s page for the app. Choose <strong>Configure</strong>, change{" "}
          <strong>Repository access</strong>, and save. The change applies immediately; YouGrow&apos;s list refreshes when
          you come back.
        </P>
      )}

      <H3>Disconnect</H3>
      <UL>
        <li>
          In YouGrow, <strong>Account → Connections → Disconnect</strong> removes the connection on our side. It never
          uninstalls the app from GitHub, because other brands may use the same installation.
          {revoke ? " For an older GitHub connection made before the app, it also cancels that connection's access on GitHub." : null}
        </li>
        <li>
          To remove the app from GitHub entirely: <strong>Settings → Applications → Installed GitHub Apps → YouGrow →
          Uninstall</strong> (for an organisation, <strong>Organisation settings → GitHub Apps</strong>). YouGrow can no
          longer read anything from that moment. That stops it for every brand that uses the same installation.
        </li>
      </UL>

      <H2 id="gitlab">Connect GitLab</H2>
      <OL>
        <li>
          In YouGrow, an admin of your brand opens <strong>Account → Connections</strong> and presses <strong>Connect</strong>{" "}
          next to GitLab.
        </li>
        {selection ? (
          <>
            <li>
              GitLab asks you to authorise YouGrow with <C>read_repository</C>, <C>read_api</C> and <C>read_user</C>. All
              three are read-only: YouGrow can&apos;t push or change anything.
            </li>
            <li>Back in YouGrow, choose which projects it may use. Only those are ever read.</li>
          </>
        ) : (
          <>
            <li>
              GitLab asks you to authorise YouGrow with <C>read_repository</C> and <C>read_user</C>. Both are read-only:
              YouGrow can&apos;t push or change anything.
            </li>
            <li>
              Back in YouGrow, on <strong>Learn from repo</strong>, add your project by its address. Only the projects you
              add are ever read.
            </li>
          </>
        )}
      </OL>
      <P>GitLab access follows your own project permissions, so there&apos;s no separate group approval.</P>
      <P>
        YouGrow renews GitLab&apos;s access by itself. If <strong>Account → Connections</strong> shows{" "}
        <strong>This connection needs reconnecting.</strong> next to GitLab, an admin presses <strong>Reconnect</strong>.
        The projects you chose stay chosen.
      </P>
      {revoke ? (
        <P>
          <strong>Disconnect</strong> next to GitLab removes the connection and also cancels YouGrow&apos;s access on GitLab.
        </P>
      ) : (
        <P>
          <strong>Disconnect</strong> next to GitLab removes the connection on our side. To cancel YouGrow&apos;s access on
          GitLab too, revoke YouGrow in your GitLab user settings under <strong>Applications</strong>. That stops it for every
          brand connected with the same GitLab account.
        </P>
      )}

      <H2 id="public">Public repositories</H2>
      <P>
        Nothing to connect: on <strong>Learn from repo</strong>, choose <strong>Add a repository by address</strong> and
        paste it (for example <C>github.com/your-org/your-app</C>).
      </P>

      <H2 id="faq">Questions</H2>
      <H3>Why an app, not a token?</H3>
      <P>
        A GitHub App is the only way GitHub lets you grant <em>read-only</em> access to <em>chosen</em> repositories, and
        it shows your organisation exactly what&apos;s granted. Personal access tokens and older OAuth apps can&apos;t be
        limited that way.
      </P>
      <H3>Something isn&apos;t in the list</H3>
      {linking ? (
        <P>
          The list shows the repositories the app was granted when your brand connected it. One added later is held back,
          and the list says how many: an admin who can see every repository on the install presses{" "}
          <strong>Connect again</strong>. Add a missing one with <strong>Add or remove repositories on GitHub</strong>.
        </P>
      ) : (
        <P>The list shows exactly the repositories the app was granted. Add the missing one with <strong>Add or remove repositories on GitHub</strong>.</P>
      )}
      <Note>
        Learning from your code is always a proposal: you review each finding, with the code it came from, and choose
        what YouGrow keeps. Nothing changes until you do.
      </Note>
    </article>
  );
}
