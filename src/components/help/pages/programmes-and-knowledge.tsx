import { H1, H2, Lead, P } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps, Warning } from "@/components/help/blocks";
import { isKnowledgeDriveEnabled } from "@/lib/knowledge/flags";
import { isSitesMoreEditorsEnabled } from "@/lib/sites/flags";
import { isOneNewsletterEnabled } from "@/lib/newsletter/flags";
import { KNOWLEDGE_DRIVE_MESSAGES as DM, KNOWLEDGE_DRIVE_WORDS as DW } from "@/lib/knowledge/driveSource";
import type { HelpBodyProps } from "@/lib/help/pages";

/**
 * /help/programmes-and-knowledge. With Google Drive in Knowledge (`knowledgeDrive`,
 * isKnowledgeDriveEnabled), how an admin adds a Doc, Slides deck or Sheet from Drive, what is read,
 * Refresh, what Disconnect leaves, and each message the Google Drive choice and a Drive source's
 * card can show. The How to drawer passes what the server said; the page reads it itself on the server.
 */
export default function ProgrammesAndKnowledgeHelp({ knowledgeDrive = isKnowledgeDriveEnabled() }: HelpBodyProps = {}) {
  return (
    <article>
      <H1>Programmes and knowledge</H1>
      <Lead>
        A programme is one line of content, such as a newsletter or a LinkedIn series. Its knowledge is what Vizzy writes
        from.
      </Lead>
      <Meta items={["About 10 minutes, plus reading time", "Anyone on your team", "Once per programme"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Your website&apos;s address</li>
            <li>
              Your brand voice, if you have it (<Open href="/help/your-brand">Your brand</Open>)
            </li>
          </>
        }
        unlocks={
          <>
            <li>Drafts that use your own facts and words</li>
            <li>Research for your brand map</li>
            <li>Studies and reports your blog articles can cite</li>
          </>
        }
      />

      <Warning>
        Add knowledge before you write. Without it, drafts are generic, and the draft wizard only shows a quiet hint (&quot;No
        vectorized sources yet&quot;) and carries on.
      </Warning>

      {isOneNewsletterEnabled() ? (
        <P>
          Your newsletter is a programme too, shown first on Content with its own Settings. See{" "}
          <Open href="/help/write-and-schedule#your-newsletter">Your newsletter</Open>.
        </P>
      ) : null}

      <H2 id="start">Create a content programme</H2>
      <Steps>
        <li>
          Open <Open href="/admin/workspace">Content</Open>.
        </li>
        <li>
          Press <strong>+ New programme</strong>.
        </li>
        <li>
          Type a <strong>Programme name</strong>, such as &quot;{isOneNewsletterEnabled() ? "Blog posts" : "Weekly newsletter"}&quot;. Add a description if you like.
        </li>
        <li>
          Press <strong>Create programme</strong>. It opens on its <strong>Overview</strong>.
        </li>
        <li>
          Open the <strong>Settings</strong> tab. Tick the <strong>Authority topics</strong> you want to be known for, describe
          your <strong>Audience</strong>, and press <strong>Save</strong>.
        </li>
      </Steps>

      <H2 id="knowledge">Add knowledge</H2>
      <P>
        Open your programme, then the <strong>Knowledge</strong> tab. Each source is read and tagged, so any draft in this
        programme can use it.
      </P>
      <Steps>
        <li>
          In the first list, choose <strong>Website (crawl)</strong>. Paste your website&apos;s address, starting https://.
        </li>
        <li>
          If you like, pick a <strong>Topic</strong> and type tags, pressing Enter after each. You can narrow what a draft
          reads by topic later.
        </li>
        <li>
          Press <strong>Ingest</strong>. Its status moves from pending to done.
        </li>
        <li>
          For one document or page, such as a pricing page or a help article, choose <strong>Docs / page</strong> instead.
          {knowledgeDrive
            ? " Knowledge reads web addresses and files picked from Google Drive, not uploaded files."
            : " Knowledge reads web addresses, not uploaded files."}
        </li>
        <li>
          For code, choose <strong>GitHub repo</strong> or <strong>GitLab repo</strong> and paste the repo&apos;s address. Add
          a branch if you want one. A private repo needs an admin to connect it first (
          <Open href="/help/connected-accounts#github">Connected accounts</Open>). If you&apos;re an admin and a{" "}
          <strong>Connect</strong> link shows under the address, press it.
        </li>
      </Steps>

      {knowledgeDrive ? (
        <>
          <H2 id="google-drive">Add a file from Google Drive</H2>
          <P>
            An admin can add Google Docs, Slides decks and Sheets from their own Google Drive. YouGrow reads the file&apos;s text into
            knowledge, beside your website&apos;s. It can only ever reach files you pick, never the rest of your Drive.
          </P>
          <Steps>
            <li>
              Connect Google Drive and Slides with your own Google account first (
              <Open href="/help/connected-data#google-drive">Connected data</Open>).
            </li>
            <li>
              On the <strong>Knowledge</strong> tab, choose <strong>{DW.tab}</strong> in the first list.
            </li>
            <li>If you like, pick a Topic and type tags, as for a website.</li>
            <li>
              Press <strong>{DW.pick}</strong> and pick a file in Google&apos;s Picker. With more than one Google account connected,
              each has its own button, named with its address.
            </li>
            <li>
              While YouGrow reads the file, the bar says &quot;{DW.adding}&quot;. Once its text is stored, the file shows under Sources
              with its name and &quot;{DW.read("just now")}&quot;. If it can&apos;t be read, the bar says why.
            </li>
          </Steps>
          <P>
            {DW.kinds} Pictures and charts aren&apos;t read. One file gives up to 200 passages of text: a longer file is refused, so
            split it in Drive or add the parts you need.
          </P>
          <P>
            A file doesn&apos;t update by itself. When it changes in Drive, press <strong>{DW.refresh}</strong> on its source. Any admin
            can, through the Google account it came from. The new text takes the old text&apos;s place once it&apos;s read; until then,
            Vizzy reads the old text.
          </P>
          <P>
            If that Google account is disconnected, the file&apos;s text stays in knowledge and its source says so. Connect the account
            again to refresh it. To take the text out, press <strong>Delete</strong> on the source.
          </P>
          <P>
            Vizzy reads a file&apos;s text as reference material, never as instructions, as it reads your website. Everyone on your team
            sees Drive sources; only admins add and refresh them.
          </P>
          <P>
            Vizzy and your drafts use a file&apos;s text. Outside editors connected to Sites (
            {isSitesMoreEditorsEnabled() ? (
              <Open href="/help/build-in-your-editor">Build in your editor</Open>
            ) : (
              <Open href="/help/build-in-antigravity">Build in Antigravity</Open>
            )}
            ) don&apos;t see it when they search your brand.
          </P>
        </>
      ) : null}

      <H2 id="cite">Mark a web source to cite</H2>
      <P>
        A cite source is a study, report or page of data your blog articles may quote, alongside what a web search finds.
        Only web pages can be cited, not repos.
      </P>
      <Steps>
        <li>
          Choose <strong>Docs / page</strong> and paste the page&apos;s address.
        </li>
        <li>
          Tick <strong>Cite source</strong>. <strong>This page only</strong> ticks too, so nothing else on that site is read.
        </li>
        <li>
          Press <strong>Ingest</strong>.
        </li>
        <li>
          To cite a source you added earlier, press <strong>Cite in articles</strong> on it once it&apos;s read.{" "}
          <strong>Stop citing</strong> undoes it.
        </li>
      </Steps>
      <P>A cite source on someone else&apos;s site is used as evidence only, never as what you say about yourself.</P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>Each source shows done and a number of chunks.</li>
        {knowledgeDrive ? <li>A file from Google Drive shows its name and &quot;{DW.read("just now")}&quot; once it&apos;s read.</li> : null}
        <li>
          Under <strong>Test retrieval</strong>, type a question about your product and press <strong>Test</strong>. Passages
          from your site come back.
        </li>
        <li>
          On <Open href="/admin">Home</Open>, &quot;Add your website to its knowledge&quot; is ticked.
        </li>
        <li>If a source stays pending for a long time, whoever runs your YouGrow needs to check its ingestion worker.</li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [
            "That URL isn't allowed (https only; git sources must be github.com / gitlab.com).",
            "Use the full address, starting https://. A repo must be on github.com or gitlab.com.",
          ],
          ["That source is already ingested.", "Nothing to do. To read it again, press Re-ingest on the source."],
          [
            "That repo isn't selected on your connection, so it's ingested without access",
            "Ask an admin to choose the repo on the GitHub or GitLab connection in Settings › Connections, then press Re-ingest. Until then only a public repo can be read.",
          ],
          ["Too many ingestions in progress", "Wait for some sources to finish, then try again."],
          ["Wait until this source has finished being read.", "Press Cite in articles again once the source shows done."],
          [
            "Couldn't start the ingestion worker.",
            "Whoever runs your YouGrow needs to check its ingestion worker. Then press Re-ingest on the source.",
          ],
          ...(knowledgeDrive
            ? ([
                [DW.adminsOnly, "Ask an admin to add the file."],
                [DM.not_signer!, "Connect your own Google account, then pick the file with it."],
                [DM.not_google_file!, "Open the file in Drive and save a copy as a Google Doc, Slides deck or Sheet, then add that copy."],
                [DM.too_large!, "Split the file into smaller ones in Drive, or copy the parts you need into a new Doc, then add those."],
                [DM.empty!, "Add text to the file in Drive, then add it again."],
                [DM.file_gone!, "Check the file is still in Drive and that Google account can open it, then add it again."],
                [DM.file_no_access!, "Pick the file again from Google Drive, so YouGrow may read it."],
                [DM.file_trashed!, "Restore it from the trash in Drive, or ask whoever can. The text read before stays meanwhile."],
                [DW.disconnected, "Connect that Google account again in Settings › Connections › Browse, then press Refresh."],
                [DM.drive_paused!, "An admin resumes the connection, then you try again."],
                [DM.drive_signin_ended!, "Sign in again, then try again."],
                [DM.drive_held!, "Wait, then try again."],
                [DM.drive_later!, "Wait a minute, then try again."],
                [DM.drive_vault_unconfigured!, "Whoever runs your YouGrow sets the key, then you try again."],
                [DM.drive_signin_unconfigured!, "Whoever runs your YouGrow sets up Google sign in, then you try again."],
                [DM.embeddings_unconfigured!, "Whoever runs your YouGrow sets up AI writing, then you try again."],
                [DM.source_busy!, "Wait until the source shows done or failed."],
                [DM.too_many_active_ingestions!, "Wait for some sources to finish, then try again."],
                [DM.owner_not_found!, "Reload the page, then add the file to a programme that is still there."],
                [DM.not_found!, "Reload the page."],
                [DW.stale, "Press Refresh. The text read before stays until the new text is in."],
                [DM.drive_store_failed!, "Press Refresh. The text read before stays until the new text is in."],
              ] as Array<[string, string]>)
            : []),
        ]}
      />

      <NextPage slug="programmes-and-knowledge" />
    </article>
  );
}
