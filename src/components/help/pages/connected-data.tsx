import { H1, H2, H3, Lead, P, Pairs, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { ConnectorTile } from "@/components/admin/connectors/ConnectorTile";
import { CONNECTED_COPY, DRIVE_COPY, PART_COPY, PICKER_COPY, SCREEN_COPY, activityWords, betaLine, readsTitleOf } from "@/components/admin/connectors/words";
import { isConnectorInvestorsEnabled, isConnectorsChatEnabled, isConnectorsCollectEnabled, isConnectorSignalsEnabled, isConnectorsSearchTextEnabled, isConnectorsSharingEnabled, isGa4ActionsEnabled, isSignalCutoffLearningEnabled } from "@/lib/connectors/flags";
import { CUTOFF_WORDS } from "@/lib/connectors/signals/cutoffWords";
import { isRaiseNumbersEnabled, isRaiseSlidesExportEnabled } from "@/lib/raise/docs/flags";
import { isRoomDriveEnabled, isRoomViewsEnabled } from "@/lib/raise/room/flags";
import { isKnowledgeDriveEnabled } from "@/lib/knowledge/flags";
import { SHEET_WORDS } from "@/lib/crm/paste/sheetWords";
import { isPickSheetEnabled } from "@/lib/raise/brief/flags";
import { FIND_WORDS } from "@/lib/raise/find/words";
import { isBlogFreshnessUiEnabled } from "@/lib/brandMap/flags";
import { isPicksKeptEnabled, isRuleResultsKeptEnabled } from "@/lib/loops/picks/flags";
import { isBrandResultEnabled } from "@/lib/results/flags";
import { LOOP_RULES } from "@/lib/loops/registry";
import { KNOWLEDGE_DRIVE_WORDS } from "@/lib/knowledge/driveSource";
import { ROOM_DRIVE_WORDS, ROOM_VIEWS_WORDS } from "@/lib/raise/room/words";
import { COLLECT_HELP, connectedDataHelp, FILES_UNLOCKS, filesSignInLine, SEARCH_CONSOLE_FRESHNESS_ERASED, SEARCH_TEXT_HELP, SIGNALS_HELP, VIZZY_COLLECTED_HELP, type ConnectorHelp } from "@/lib/connectors/helpText";
import { accountUnconfirmedMessage, CONNECTOR_ERRORS, FILES_ACCOUNT_MESSAGE, FILES_GRANTS_MESSAGE, FIRMS_ERRORS, FIRMS_GRANTS_MESSAGE, keyCheckRefusedMessage, keyKindMessage, MCP_SIGN_IN_BUSY, onePerBrandMessage, otherAccountKeyMessage, PEOPLE_UNAVAILABLE, planRefusedMessage, quotaUsedMessage, roleRefusedMessage, signedInAccountNeededMessage, signerPicksMessage, signInAgainMessage, tokenRefusedMessage } from "@/lib/connectors/messages";
import { DRIVE_OFF_MESSAGE, PICKER_NOT_YOURS, PICKER_UNCONFIGURED } from "@/lib/connectors/picker";
import type { HelpBodyProps } from "@/lib/help/pages";
import { allConnectors } from "@/lib/connectors/catalog";
import { givesFirms, offeredAs } from "@/lib/connectors/manifest";

/** "A and B", or "A, B and C". */
function andList(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** "Google Search Console, Google Analytics 4 and Cloudflare". */
const names = (list: readonly ConnectorHelp[]) => andList(list.map((c) => c.name));

function ConnectorSection({ c, collect, slidesExport, roomDrive, roomViews, knowledgeDrive, pickSheet }: { c: ConnectorHelp; collect: boolean; slidesExport: boolean; roomDrive: boolean; roomViews: boolean; knowledgeDrive: boolean; pickSheet: boolean }) {
  return (
    <>
      <H2 id={c.id}>
        {/* The mark is an image with no words, so the Markdown heading stays the name alone. */}
        {c.icon ? (
          <span className="inline-flex items-center gap-2">
            <ConnectorTile id={c.id} name={c.name} icon={c.icon} size="sm" />
            {c.name}
          </span>
        ) : (
          c.name
        )}
      </H2>
      <P>{c.summary}</P>
      {c.beta ? <P>{betaLine(c.name, c.beta)}</P> : null}
      {c.signIn ? (
        <>
          <H3>Sign in with Google</H3>
          <Steps>
            {c.signIn.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </Steps>
        </>
      ) : null}
      {c.mcpSignIn ? (
        <>
          <H3>Sign in to {c.name}</H3>
          <Steps>
            {c.mcpSignIn.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </Steps>
          <P>To remove YouGrow there later: {c.mcpSignIn.remove}</P>
        </>
      ) : null}
      {c.share ? (
        <>
          <H3>Share access</H3>
          <P>
            The address gets the <strong>{c.share.role}</strong> role, which can only read.
          </P>
          <Steps>
            {c.share.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </Steps>
        </>
      ) : null}
      {c.token ? (
        <>
          <H3>{c.token.kind === "key" ? "With an API key" : "With an API token"}</H3>
          <Steps>
            {c.token.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </Steps>
          {c.token.link ? (
            <P>
              The link on the {c.name} page opens {c.name}&apos;s {c.token.kind === "key" ? "key" : "token"} form with the {c.token.permissions.length === 1 ? "permission" : "permissions"} filled in:{" "}
              <a href={c.token.link} className="font-medium text-sky-700 underline-offset-2 hover:underline dark:text-sky-400">
                make a {c.token.kind === "key" ? "key" : "token"}
              </a>
              .
            </P>
          ) : null}
          <UL>
            {c.token.fields.map((f) => (
              <li key={f.label}>
                <strong>{f.label}</strong>
                {f.help ? `: ${f.help}` : null}
              </li>
            ))}
          </UL>
        </>
      ) : null}
      <H3>{readsTitleOf(c.gives === "files")}</H3>
      <Pairs head={["From " + c.name, "In YouGrow"]} rows={c.shares.map((s) => [s.detail ? `${s.what} (${s.detail})` : s.what, `${s.direction}. ${s.where}`])} />
      {c.numbers.length ? (
        <UL>
          {c.numbers.map((n) => (
            <li key={n.name}>
              <strong>{n.name}</strong>: {n.definition}
              {n.caveat ? ` ${n.caveat}` : null}
            </li>
          ))}
        </UL>
      ) : null}
      {c.days.map((d) => (
        <P key={d}>{d}</P>
      ))}
      {c.gives === "files" ? (
        <>
          <H3>{DRIVE_COPY.pick}</H3>
          <Steps>
            <li>
              On <Open href="/admin/account/connections/connected">Connected</Open>, press the connection.
            </li>
            <li>
              Press <strong>{DRIVE_COPY.pick}</strong>. Google&apos;s Picker opens on your Google account&apos;s files.
            </li>
            <li>Pick a Google Doc, Slides deck or Sheet. The card names the file you picked.</li>
          </Steps>
          <P>
            Only the admin who last signed in to a Google account picks its files, since Google&apos;s Picker shows that
            account&apos;s whole Drive. Another admin who can sign in to that Google account too, such as one your team shares or
            one a teammate who left connected, presses <strong>{DRIVE_COPY.signInAgain}</strong> on its card and signs in with it.
            They pick its files from then on. Signing in from Browse with a Google account your brand has connected already does
            the same: it signs that connection in again, and mends it if its sign in had stopped working. A paused connection stays
            paused until an admin presses <strong>{CONNECTED_COPY.resume}</strong>. To pick from your own
            Google account instead, connect it from Browse. Any admin can disconnect it, which deletes the sign in and the Google
            address YouGrow kept.
          </P>
          <P>
            This shows Google&apos;s Picker opens on that Google account&apos;s files, and names what you picked. YouGrow doesn&apos;t
            open the file here and keeps nothing.{" "}
            {slidesExport
              ? "It can only ever reach files you pick and the Slides files it makes for you, never the rest of your Drive."
              : "It can only ever reach files you pick, never the rest of your Drive."}
          </P>
          {slidesExport ? (
            <P>
              The admin who signed in can also save a Raise kit deck to this Drive: each save makes a new Google Slides file, and
              YouGrow never changes or deletes it afterwards. See <Open href="/help/raise-kit#slides">Save to Google Slides</Open>.
            </P>
          ) : null}
          {roomDrive ? (
            <>
              <H3>In your data room</H3>
              <P>
                On Content › Raise kit › Room, press <strong>{ROOM_DRIVE_WORDS.pick}</strong> on an item to pick its file. YouGrow keeps
                the file&apos;s name, kind, link and edit date, and checks again whether it is in the trash and who can open it: anyone,
                anyone with the link, people at your organisation, or only people you add, never who by name. YouGrow never changes who
                can open a file. See <Open href="/help/data-room#drive-checks">Data room</Open>.
              </P>
            </>
          ) : null}
          {knowledgeDrive ? (
            <>
              <H3>In Knowledge</H3>
              <P>
                On a programme&apos;s Knowledge tab, choose <strong>{KNOWLEDGE_DRIVE_WORDS.tab}</strong> and press{" "}
                <strong>{KNOWLEDGE_DRIVE_WORDS.pick}</strong> to add a Google Doc, Slides deck or Sheet. YouGrow reads the file&apos;s
                text and keeps it in knowledge, with the file&apos;s name, so Vizzy can write from it. Any admin can press{" "}
                <strong>{KNOWLEDGE_DRIVE_WORDS.refresh}</strong> to read it again through this connection. Disconnecting keeps the text
                already read: delete the source in Knowledge to take it out. See{" "}
                <Open href="/help/programmes-and-knowledge#google-drive">Programmes and knowledge</Open>.
              </P>
            </>
          ) : null}
          {pickSheet ? (
            <>
              <H3>On {FIND_WORDS.button}</H3>
              <P>
                Press <strong>{SHEET_WORDS.pick}</strong> to add the investors in a Google Sheet. {SHEET_WORDS.lead} You see its rows on
                a card before anyone is added. See <Open href="/help/paste-a-list#google-sheet">Paste a list</Open>.
              </P>
            </>
          ) : null}
        </>
      ) : null}
      {roomViews && c.id === "papermark" ? (
        <>
          <H3>In your data room</H3>
          <P>
            On Content › Raise kit › Room, an item that lives in Papermark and has one of your Papermark links shows how often the link
            was opened. YouGrow keeps the link&apos;s latest totals on the item and, when your YouGrow names people from connected tools,
            who in your People opened it, with when and for how long, kept by their place in People, never a name or email. The Room tab
            shows their names from People in one line. Anyone else is only counted. It checks when someone opens the Room tab and when an admin presses <strong>{ROOM_VIEWS_WORDS.checkAgain}</strong>.
            See <Open href="/help/data-room#papermark-views">Data room</Open>.
          </P>
        </>
      ) : null}
      <P>{c.lag ? `${c.lag} ${c.disconnect}` : c.disconnect}</P>
      {collect && c.collect ? (
        <P>
          {c.collect.where} {c.collect.lag} {c.collect.keeps}
        </P>
      ) : null}
    </>
  );
}

/**
 * /help/connected-data (NEXT_PUBLIC_CONNECTORS_ENABLED): Settings › Connections › Browse,
 * a connector's Listing, the picker and Connected. Every connector's steps, what it reads, its
 * numbers and what Disconnect does come from its manifest (src/lib/connectors/helpText.ts), so
 * the page can't drift from what each one really asks for. `connectorsChat` is whether Vizzy reads
 * connected data (CONNECTORS_CHAT_ENABLED) and `connectorsCollect` whether its numbers are collected
 * daily (CONNECTORS_COLLECT_ENABLED), and with both on, how Vizzy reads the collected numbers;
 * `connectorsSearchText` whether Search Console's searches go into brand search
 * (CONNECTORS_SEARCH_TEXT_ENABLED, ADR-0013), and `connectorSignals` whether collected numbers
 * suggest what to write (CONNECTOR_SIGNALS_ENABLED). `sharing` is whether organisations share
 * connections (CONNECTORS_SHARING_ENABLED): then a part your organisation gives your brand, as the
 * brand's own Connected view shows it, has its own section. `roomDrive` is whether a data room
 * item's file can be picked from Google Drive (isRoomDriveEnabled): then the Drive section says what
 * the room keeps and checks; `roomViews` whether the room checks who opened its Papermark links
 * (isRoomViewsEnabled): then the Papermark section says what the room keeps; `knowledgeDrive`
 * (isKnowledgeDriveEnabled), what Knowledge keeps and
 * that Disconnect leaves it; `pickSheet` (isPickSheetEnabled), what Find investors reads of a picked
 * Google Sheet. `slidesExport` is whether Save to Google Slides is on
 * (isRaiseSlidesExportEnabled): then Drive's words name the Slides files it makes, with its write
 * line. `findInvestors` is whether admins find investors through a connected tool
 * (isConnectorInvestorsEnabled): the tools that do only that, and their marks, are on the page only
 * then. The How to drawer passes what the server said. `picksKept` is whether what your team did with
 * a suggestion is kept with its numbers (isPicksKeptEnabled), and `resultsKept` whether what each
 * article got from Google is added up before its days go (isRuleResultsKeptEnabled), and
 * `signalCutoffs` whether a brand may move how big a number a suggestion needs
 * (isSignalCutoffLearningEnabled). `brandResult` and `siteActions` are whether a brand picks one number,
 * and whether that can be something done on its site (isBrandResultEnabled, isGa4ActionsEnabled).
 */
export default function ConnectedDataHelp({
  connectorsChat = isConnectorsChatEnabled(),
  connectorsCollect = isConnectorsCollectEnabled(),
  connectorsSearchText = isConnectorsSearchTextEnabled(),
  connectorSignals = isConnectorSignalsEnabled(),
  sharing = isConnectorsSharingEnabled(),
  raiseNumbers = isRaiseNumbersEnabled(),
  slidesExport = isRaiseSlidesExportEnabled(),
  roomDrive = isRoomDriveEnabled(),
  roomViews = isRoomViewsEnabled(),
  knowledgeDrive = isKnowledgeDriveEnabled(),
  pickSheet = isPickSheetEnabled(),
  findInvestors = isConnectorInvestorsEnabled(),
  picksKept = isPicksKeptEnabled(),
  resultsKept = isRuleResultsKeptEnabled(),
  signalCutoffs = isSignalCutoffLearningEnabled(),
  brandResult = isBrandResultEnabled(),
  siteActions = isGa4ActionsEnabled(),
}: HelpBodyProps = {}) {
  // Saving to Google Slides adds Drive's write line and its words, Knowledge its read line and
  // Disconnect words, and a picked Google Sheet its read line, each only while it is offered.
  const help = connectedDataHelp(allConnectors().filter((m) => findInvestors || !givesFirms(m)).map((m) => offeredAs(m, { saving: slidesExport, knowledge: knowledgeDrive, sheets: pickSheet })));
  const google = help.connectors.filter((c) => c.signIn || c.share);
  // Numbers come from most connectors; Google Drive and Slides gives the files you pick instead.
  const numbers = help.connectors.filter((c) => c.gives === "numbers");
  // Vizzy reads the numbers of a connector that says so (vizzy.read); the rest feed features only.
  const forVizzy = numbers.filter((c) => c.vizzy);
  const files = help.connectors.filter((c) => c.gives === "files");
  // A tool that finds investors gives firms by the filters an admin picks.
  const firms = help.connectors.filter((c) => c.gives === "firms");
  const mcpSignIns = help.connectors.filter((c) => c.mcpSignIn);
  // Choosing who can read it isn't for a files connector: only admins use one.
  const notForFiles = files.length ? `Not for ${names(files)}, which only admins use.` : null;
  const onlyVizzyForFirms = firms.length ? `${names(firms)} ${firms.length > 1 ? "are" : "is"} searched by admins only${connectorsChat ? ", so whether Vizzy can search for them is the one choice there" : ""}.` : null;
  const stripe = help.connectors.some((c) => c.id === "stripe");
  const chartmogul = help.connectors.some((c) => c.id === "chartmogul");
  const papermark = help.connectors.some((c) => c.id === "papermark");
  const carta = help.connectors.some((c) => c.id === "carta");
  const health = help.health;
  return (
    <article>
      <H1>Connected data</H1>
      <Lead>
        Bring numbers from {names(numbers)} into YouGrow, read live when you
        {connectorsChat && forVizzy.length === numbers.length ? " or Vizzy ask" : " ask"}.
        {connectorsChat && forVizzy.length && forVizzy.length < numbers.length ? ` Vizzy reads those from ${names(forVizzy)}.` : null} Each connection shows exactly what it reads, and admins choose who can read it.
        {files.length
          ? ` With ${names(files)}, you pick your own files in Google's Picker, and YouGrow can only ever reach those${slidesExport ? " and the Slides files it makes for you" : ""}.`
          : null}
        {firms.length ? ` ${names(firms)} ${firms.length > 1 ? "find" : "finds"} investors by the filters an admin picks.` : null}
      </Lead>
      <Meta items={["About 5 minutes", "Admins", "Once per connection"]} />
      <P>
        Only admins connect, check, pause, change who can read and disconnect. Everyone else on your team sees each
        connection&apos;s name and state. Your copy of YouGrow lists only the connectors it has turned on.
      </P>

      <BeforeAndUnlocks
        before={
          <>
            <li>For Cloudflare: an account that can make API tokens for your site</li>
            <li>For Google: a Google account that can see the site or property, or someone who can add users to it</li>
            <li>For Vizzybl: a plan that comes with API keys (Ultra or Enterprise), and a key with read scopes only</li>
            {stripe ? <li>For Stripe: a Stripe account where you can make restricted keys, and an agent key that reads Data, Metrics and Accounts only</li> : null}
            {chartmogul ? <li>For ChartMogul: a plan that includes its API, and an API key with the access level Read-only</li> : null}
            {papermark ? <li>For Papermark: a Business or Data Rooms plan, and an API token made with the Read Only preset</li> : null}
            {carta ? <li>For Carta: a Carta login that can see your company&apos;s cap table</li> : null}
            {firms.map((c) => (
              <li key={c.id}>For {c.name}: a {c.name} account, and a normal API key made there</li>
            ))}
            {files.length ? <li>For Google Drive and Slides: a Google account with the files you want to use</li> : null}
          </>
        }
        unlocks={
          <>
            <li>Your traffic, search and AI answers numbers, each with what it means</li>
            {stripe ? (
              <li>
                Your recurring revenue, paying subscribers and payments, for the Raise kit&apos;s decks. Where your copy reads Stripe by
                month, a deck reads 3, 6 or 12 whole months from it and Vizzy up to 13, so a lender pack&apos;s 12 months of sales come
                from Stripe.
                Each month gives its payments taken over the whole month, and its recurring revenue and paying subscribers as they
                stood at the month&apos;s end.
              </li>
            ) : null}
            {stripe && brandResult ? (
              <li>
                Your payments taken, week by week, when you pick them as the one number you want more of. YouGrow reads each week&apos;s by
                itself and keeps its total until you disconnect Stripe (<Open href="/help/see-what-moved">See what moved</Open>).
              </li>
            ) : null}
            {siteActions && brandResult ? (
              <li>
                How often one thing is done on your site, such as a booking or an order, week by week, when you pick it as the one number you
                want more of. YouGrow asks Google Analytics about each week by itself and keeps its total until you disconnect it or change
                its property (<Open href="/help/see-what-moved">See what moved</Open>).
              </li>
            ) : null}
            {chartmogul ? (
              <li>
                From ChartMogul, your monthly and annual recurring revenue and paying customers, for the Raise kit&apos;s decks. Where
                your copy reads ChartMogul by month, each month also gives its customer churn, and your net revenue retention over the
                12 months to its end. Its annual recurring revenue is its monthly figure times 12, not what customers have signed for
                a year. Amounts in a currency without two decimal places, such as yen, are left out, because they haven&apos;t been
                checked against a real ChartMogul account yet.
              </li>
            ) : null}
            {connectorsChat ? <li>Vizzy answering questions about them, when an admin allows it</li> : null}
            {firms.length ? <li>Investors that fit, by stage, sector, place and latest close</li> : null}
            {files.length ? <li>{FILES_UNLOCKS}</li> : null}
          </>
        }
      />

      <H2 id="connect">Connect a tool</H2>
      <Steps>
        <li>
          Open <Open href="/admin/account/connections/browse">Settings › Connections › Browse</Open>.
        </li>
        <li>Press the card of the tool you use. Its page says what it reads and how to connect.</li>
        <li>Connect it the way that page offers, as below for each tool.</li>
        <li>
          On <Open href="/admin/account/connections/connected">Connected</Open>, choose who can read it.
          {notForFiles ? ` ${notForFiles}` : null}
          {onlyVizzyForFirms ? ` ${onlyVizzyForFirms}` : null}
        </li>
      </Steps>
      <P>
        Your accounts for code and posts (GitHub, GitLab, LinkedIn and X) stay under <strong>Accounts</strong>, as{" "}
        <Open href="/help/connected-accounts">Connected accounts</Open> explains. Email sending is set up under{" "}
        <Open href="/admin/account">Settings › Sending</Open>.
      </P>
      {sharing ? (
        <P>
          When your brands share an organisation, its owners can connect Search Console, Google Analytics 4 or Cloudflare once
          for all of them and give each brand its own site, property or zone, as{" "}
          <Open href="/help/shared-connections">Shared connections</Open> explains. A part given to your brand shows on Connected
          like any other connection.
        </P>
      ) : null}

      {help.connectors.map((c) => (
        <ConnectorSection key={c.id} c={c} collect={connectorsCollect} slidesExport={slidesExport} roomDrive={roomDrive} roomViews={roomViews} knowledgeDrive={knowledgeDrive} pickSheet={pickSheet} />
      ))}

      {google.length ? (
        <>
          <H2 id="sign-in">Signing in with Google</H2>
          <P>{help.signIn.account}</P>
          <P>{help.signIn.unverified}</P>
          <P>{help.signIn.testing}</P>
          <P>{help.signIn.limit}</P>
          <P>{help.signIn.reconnect}</P>
          <P>{help.signIn.removeAccess}</P>
          <P>{help.signIn.disconnect}</P>
          {files.length ? <P>{filesSignInLine(files.map((c) => c.name))}</P> : null}

          <H2 id="share-access">Sharing access instead</H2>
          <P>{help.share.what}</P>
          <P>{help.share.check}</P>
          <P>
            Then pick the one this connection reads. One that isn&apos;t on your brand&apos;s own website is marked, so you
            notice, but you can still choose it.
          </P>
          <P>{help.share.hidden}</P>
          <P>{help.share.disconnect}</P>
          <P>{help.share.workspace}</P>
        </>
      ) : null}

      {mcpSignIns.length ? (
        <>
          <H2 id="mcp-sign-in">Signing in on a tool&apos;s own screen</H2>
          <P>{help.mcpSignIn.what}</P>
          <P>{help.mcpSignIn.pick}</P>
          <P>{help.mcpSignIn.refresh}</P>
          <P>{help.mcpSignIn.disconnect}</P>
        </>
      ) : null}

      <H2 id="connected">Check it worked</H2>
      <Checks>
        <li>
          On <Open href="/admin/account/connections/connected">Connected</Open>, the connection says <strong>Working</strong>.
        </li>
        <li>
          Press <strong>{CONNECTED_COPY.checkNow}</strong> on it any time. &quot;{CONNECTED_COPY.checkedOk}&quot; means it reads.
          {files.length ? ` For ${names(files)}, it means its sign in still works.` : null}
        </li>
      </Checks>
      <Pairs
        head={["Status", "What it means"]}
        rows={[
          ["Working", health.ok],
          ["Check failed", health.check],
          ["Needs attention", health.broken],
          ["Paused", health.paused],
          ["Choose a property", "It signed in or was shared, but nobody chose which site or property it reads. Nothing is read until an admin does."],
          ["Turned off here", CONNECTED_COPY.turnedOff],
        ]}
      />
      {help.betaNote ? <P>{help.betaNote}</P> : null}
      <P>
        <strong>{CONNECTED_COPY.pause}</strong> stops every read until an admin presses <strong>{CONNECTED_COPY.resume}</strong>.{" "}
        <strong>{CONNECTED_COPY.disconnect}</strong> deletes what YouGrow stored for it; each tool&apos;s section above says
        what it leaves at the tool. {health.disconnected} The activity on Connected shows the latest changes, and the
        activity log is kept for 90 days.
      </P>
      {files.length ? (
        <P>
          For {names(files)}: {CONNECTED_COPY.filesManageHint} When your copy turns it off, no one can pick its files until it is
          turned back on.
        </P>
      ) : null}
      <P>
        When your brand has two connections to one tool, such as two Cloudflare zones, each banner and activity line on
        Connected says which one, as in &quot;{activityWords({ kind: "paused", code: null }, "Cloudflare for acme.example", "token_fields")}&quot;.
      </P>

      {connectorsCollect ? (
        <>
          <H2 id="collected">Collected numbers</H2>
          <P>{COLLECT_HELP.what}</P>
          <UL>
            {COLLECT_HELP.when.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </UL>
          <P>
            {COLLECT_HELP.keeps} {COLLECT_HELP.filling}
          </P>
          <Pairs head={["Collected says", "What it means"]} rows={COLLECT_HELP.states.map(([words, meaning]) => [words, meaning])} />
          <P>{COLLECT_HELP.card}</P>
          {resultsKept && isBlogFreshnessUiEnabled() ? (
            <P>
              Days leave after 90, so YouGrow adds up what each live article got from Search Console before they do, and keeps
              the totals for as long as you keep the article. See{" "}
              <Open href="/help/write-and-schedule#results">What each article got from Google</Open>.
            </P>
          ) : null}
          <P>{COLLECT_HELP.erase}</P>
          <P>
            {COLLECT_HELP.review} See <Open href="/help/review-and-approvals#what">Review and approvals</Open>.
          </P>
        </>
      ) : null}

      {connectorsCollect && connectorsSearchText ? (
        <>
          <H2 id="search-text">Google searches in brand search</H2>
          <P>{SEARCH_TEXT_HELP.what}</P>
          <UL>
            <li>{SEARCH_TEXT_HELP.why}</li>
            <li>
              {SEARCH_TEXT_HELP.who} <Open href="/help/connected-data#who-can-read">Who can read it</Open> explains how to
              choose.
            </li>
            {connectorsChat ? <li>{SEARCH_TEXT_HELP.vizzy}</li> : null}
            <li>{SEARCH_TEXT_HELP.when}</li>
            <li>{SEARCH_TEXT_HELP.erase}</li>
          </UL>
          <P>
            <Open href="/help/search#whats-in">What search covers</Open> lists everything else it finds.
          </P>
        </>
      ) : null}

      {connectorsCollect && connectorSignals ? (
        <>
          <H2 id="suggestions">What your numbers suggest</H2>
          <P>{SIGNALS_HELP.what}</P>
          <UL>
            {SIGNALS_HELP.rules.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </UL>
          <P>
            {SIGNALS_HELP.planning} <Open href="/help/connected-data#who-can-read">Who can read it</Open> explains how to choose. {SIGNALS_HELP.noChat}
          </P>
          <P>{SIGNALS_HELP.strict}</P>
          {signalCutoffs ? (
            <P>
              Those are where YouGrow starts. When what your team uses and dismisses points to another number, Review asks an
              admin (<Open href="/help/review-and-approvals#numbers">Plan or dismiss what your numbers suggest</Open>). A number an admin
              accepted shows under <strong>{CUTOFF_WORDS.heading}</strong> when you press the connection&apos;s row, and{" "}
              <strong>{CUTOFF_WORDS.back}</strong> there goes back to YouGrow&apos;s own. It is your brand&apos;s setting, so it stays if you
              disconnect.
            </P>
          ) : null}
          <UL>
            <li>
              {SIGNALS_HELP.review} See <Open href="/help/review-and-approvals#numbers">Review and approvals</Open>.
            </li>
            <li>
              {SIGNALS_HELP.map} See <Open href="/help/brand-map#from-searches">Brand map</Open>.
            </li>
            <li>{SIGNALS_HELP.nextUp}</li>
            {connectorsChat ? <li>{SIGNALS_HELP.vizzy}</li> : null}
          </UL>
          <P>{SIGNALS_HELP.erase}</P>
          {picksKept ? (
            <P>
              When your team plans an article from a suggestion, adds its question or dismisses it, YouGrow keeps which they did
              with its Search Console numbers, for up to {LOOP_RULES.picksDays} days after the last one, and never the search or
              the page. Disconnect and Change property delete these too
              {resultsKept ? ", and what your team did about articles that were losing clicks" : null}. See{" "}
              <Open href="/help/what-yougrow-learned#picks-kept">What your team picks</Open>.
            </P>
          ) : null}
        </>
      ) : null}

      <H2 id="who-can-read">Who can read it</H2>
      <UL>
        {help.grants.map((g) => (
          <li key={g}>{g}</li>
        ))}
      </UL>
      <P>
        On Connected, press anywhere on the connection&apos;s row, then tick <strong>{CONNECTED_COPY.members}</strong>
        {connectorsChat ? (
          <>
            {" "}
            or <strong>{CONNECTED_COPY.vizzy}</strong>
          </>
        ) : null}
        . A new connection starts with only admins.
        {notForFiles ? ` ${notForFiles}` : null}
        {onlyVizzyForFirms ? ` ${onlyVizzyForFirms}` : null}
      </P>
      {raiseNumbers ? (
        <P>
          A deck in the <Open href="/help/raise-kit#connect">Raise kit</Open> uses a tool&apos;s numbers only when your team and Vizzy
          can both read it.
        </P>
      ) : null}
      {stripe && brandResult ? (
        <P>
          Your one number needs both too, when it is payments taken. If you stop either, no new week is counted, and everyone still sees
          the weeks you have on Insights until you disconnect the tool.
        </P>
      ) : null}

      {connectorsChat ? (
        <>
          <H2 id="vizzy">Letting Vizzy read it</H2>
          <UL>
            {help.vizzy.map((v) => (
              <li key={v}>{v}</li>
            ))}
          </UL>
        </>
      ) : null}

      {connectorsChat && connectorsCollect ? (
        <>
          <H2 id="vizzy-collected">Vizzy and your collected numbers</H2>
          <P>{VIZZY_COLLECTED_HELP.what}</P>
          <P>{VIZZY_COLLECTED_HELP.ask}</P>
          <UL>
            <li>{VIZZY_COLLECTED_HELP.reach}</li>
            <li>{VIZZY_COLLECTED_HELP.live}</li>
            <li>{VIZZY_COLLECTED_HELP.source}</li>
            <li>{VIZZY_COLLECTED_HELP.grants}</li>
          </UL>
          <P>
            To let Vizzy read a connection, tick <strong>{CONNECTED_COPY.vizzy}</strong> on it, as{" "}
            <Open href="/help/connected-data#who-can-read">Who can read it</Open> explains.
          </P>
        </>
      ) : null}

      {sharing ? (
        <>
          <H2 id="from-organisation">A part from your organisation</H2>
          <P>
            When your organisation gives your brand a site, property or zone from one of its{" "}
            <Open href="/help/shared-connections">Shared connections</Open>, it shows on{" "}
            <Open href="/admin/account/connections/connected">Connected</Open> with <strong>From</strong> and your
            organisation&apos;s name under How. It reads, collects and plans like a connection of your own, and its numbers stay
            in your brand&apos;s region.
          </P>
          <UL>
            <li>
              Its card says it is <strong>Managed by</strong> your organisation: its owners choose the part, sign in and fix its
              access. When your brand keeps its numbers in another region than the sign in, the card says both.
            </li>
            <li>
              Admins choose who can read it, and press <strong>{CONNECTED_COPY.checkNow}</strong>,{" "}
              <strong>{CONNECTED_COPY.pause}</strong> or <strong>{PART_COPY.stopUsing}</strong>. It has no property to choose, no
              Google address, no Check access and no Reconnect here.
            </li>
            <li>
              <strong>{PART_COPY.stopUsing}</strong> ends it for your brand at once and deletes what YouGrow collected for it,
              with the suggestions its numbers made and {SEARCH_CONSOLE_FRESHNESS_ERASED}. Your organisation&apos;s owners see
              that it stopped. It never removes access at Google or Cloudflare, since the same sign in can serve your other
              brands.
            </li>
            <li>
              When your brand leaves the organisation, its parts end the same way, and Connected says when it left. A
              connection of your brand&apos;s own fills its 90 days again within a day.
            </li>
          </UL>
          <Pairs
            head={["Status", "What it means"]}
            rows={[
              [
                "Needs, with your organisation's name",
                "Its organisation's sign in needs attention, or YouGrow can't read this part. An owner of your organisation fixes it on Settings › Organisation, and Review lists it under Data sources that need you.",
              ],
              ["Paused", "An admin here paused it, and an admin here resumes it. Or your organisation's owners paused it for every brand, and only they resume it."],
              ["Turned off here", `${CONNECTOR_ERRORS.sharing_off} It comes back as it was when sharing is turned on again.`],
              [
                PART_COPY.ended,
                `Your organisation no longer gives it, so it reads nothing. It leaves Connected within the hour, and what was collected for it is deleted, with ${SEARCH_CONSOLE_FRESHNESS_ERASED}.`,
              ],
              [PART_COPY.pending, "An owner is still giving it. It reads once that finishes."],
              [PART_COPY.unknownCell, "YouGrow couldn't check it with your organisation just now, so it reads nothing this time. Reload the page in a minute."],
            ]}
          />
        </>
      ) : null}

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [SCREEN_COPY.coreOff, "Connected data isn't turned on in your copy. Whoever runs it turns on CONNECTORS_ENABLED."],
          [SCREEN_COPY.noConnectors, "Each connector has a switch of its own. Whoever runs your copy turns on the ones you need."],
          ...help.connectors.flatMap((c): Array<[string, string]> =>
            c.token
              ? [
                  [tokenRefusedMessage(c.name, "connected", connectorsChat), `Make a new token with the same permissions, then press Reconnect on Connected and paste it.${c.id === "chartmogul" ? " A ChartMogul key stops when the person who made it leaves, and is turned down when they can't see the revenue reports, so have someone who sees them and will stay make the new one." : ""}`],
                  [tokenRefusedMessage(c.name, "connecting", connectorsChat), "Copy the token again with nothing cut off, or make a new one with the permissions in the steps above."],
                  ...(c.token.kind === "key"
                    ? ([
                        ...(c.token.namesAccount ? [[otherAccountKeyMessage(c.name), "The key you pasted on Reconnect is for another account in that tool, so the connection kept its old key. Paste the key for this connection's account, or connect the other account on its own."]] : []),
                        [keyCheckRefusedMessage(c.name), "The key is missing a permission the steps above list. Add it to the key in the tool, or make a new key with every permission listed, then connect again."],
                      ] as Array<[string, string]>)
                    : []),
                ]
              : [],
          ),
          [
            help.messages.account_refused,
            `Check the Zone ID, and that the token includes that site, then connect again. For Vizzybl, the key now belongs to another brand: connect that brand's key again.${stripe ? " For Stripe, the key is for another Stripe account: paste a key from the account you connected." : ""}${chartmogul ? " For ChartMogul, the key is for another ChartMogul account: paste a key from the one you connected." : ""}`,
          ],
          ...(stripe ? ([[help.messages.query_refused, "For Stripe, the key may be missing a permission: give it Data, Metrics Read and Accounts Read in Stripe, then press Check now."]] as Array<[string, string]>) : []),
          ...help.connectors.flatMap((c): Array<[string, string]> =>
            c.planNeeded ? [[planRefusedMessage(c.name, c.planNeeded), `Move to a ${c.name} plan that includes the API, then connect again, or press Check now on Connected.`]] : [],
          ),
          ...help.connectors.flatMap((c): Array<[string, string]> =>
            c.roleRefused ? [[roleRefusedMessage(c.name), `The ${c.name} login this connection signed in with can't see that part. Ask an admin in ${c.name} to give that login more access, then ask again. Nothing was read.`]] : [],
          ),
          ...help.connectors.flatMap((c): Array<[string, string]> =>
            c.token?.keyKind
              ? [
                  [keyKindMessage(c.name, "key_kind_refused", c.token.keyKind), `Nothing was saved or spent. Make the kind of key the steps above say in your ${c.name} account, then paste it.`],
                  [keyKindMessage(c.name, "key_kind_unknown"), `Nothing was saved or spent. If a normal key from your ${c.name} account says this too, ask whoever runs your copy to update YouGrow.`],
                ]
              : [],
          ),
          ...help.connectors.flatMap((c): Array<[string, string]> =>
            c.readsRunOut ? [[quotaUsedMessage(c.name), `Your ${c.name} plan's reads for the month are gone. Wait for the new month, or move to a bigger plan there. The message says the day they start again when ${c.name} gives it.`]] : [],
          ),
          ...(firms.length
            ? ([
                [FIRMS_GRANTS_MESSAGE, `Members never search with ${names(firms)}. An admin searches for them.`],
                [FIRMS_ERRORS.query_refused, `${names(firms)} turned the call down. Change or clear a filter, then search again. If it keeps showing, press Check now on Connected.`],
                [FIRMS_ERRORS.body_too_large, "Pick a stage, a sector or a country as well, so fewer firms match."],
              ] as Array<[string, string]>)
            : []),
          [help.messages.item_not_found, `Check the item is still there in the tool, then ask again.${papermark ? " A Papermark data room's links have no totals to read." : ""}`],
          ...(papermark ? ([[PEOPLE_UNAVAILABLE, "Try again in a minute. Nothing about anyone was shown or kept."]] as Array<[string, string]>) : []),
          [help.messages.tool_missing, "The tool's server changed what it offers. Whoever runs your copy updates YouGrow, then press Check now on Connected."],
          ...help.connectors.flatMap((c): Array<[string, string]> =>
            c.token?.pick ? [[c.token.pick.cantList, `Type the ${c.token.pick.typed}, or make the token again with ${andList(c.token.permissions)} to pick from a list.`]] : [],
          ),
          [help.signIn.message, "Press Reconnect on Connected and sign in with the same Google account. Its property, who can read it and its history stay."],
          [help.messages.share_not_visible, "Add the address in your property exactly as shown, with the role shown, then press Check access again."],
          [help.messages.share_access_lost, "Someone took the connection's Google address off the property. Add it again with the role shown, then press Check access on Connected. The message says the day it stopped."],
          [help.messages.share_pending, "Wait a minute, then press Check access again."],
          [help.messages.share_quota, "Sign in with Google instead, or try again later."],
          [help.messages.share_limit, "Disconnect one you no longer use, or sign in with Google."],
          [help.messages.share_unconfigured, "Ask whoever runs your copy to set up its identities project, or sign in with Google."],
          [help.messages.signin_unconfigured, "Ask whoever runs your copy to add its Google client, or share access instead."],
          [help.messages.vault_unconfigured, "Ask whoever runs your copy to set CONNECTORS_VAULT_KEY. Nothing can be connected until then."],
          [help.messages.rate_limited, "Nothing to do. Calls start again by themselves."],
          [help.messages.paused, "An admin presses Resume on Connected."],
          [PICKER_COPY.noneSignedIn, "The Google account you signed in with can't see the site or property. Sign in again with one that can."],
          [help.signInReasons.denied, "Start again and allow access on Google's screen."],
          ...(mcpSignIns.length
            ? ([
                [help.messages.signin_again, "Press Reconnect on Connected and sign in to the tool again."],
                ...mcpSignIns.map((c): [string, string] => [signInAgainMessage(c.name), `Whoever connected it presses Reconnect on Connected and signs in to ${c.name} again with the same login.`]),
                ...mcpSignIns.map((c): [string, string] => [
                  signerPicksMessage(c.name, c.mcpSignIn!.noun),
                  `The list is everything that person's ${c.name} login can see, so only they choose. Ask them, or press Reconnect on Connected and sign in to ${c.name} with your own login: then you choose. If your login can't read the ${c.mcpSignIn!.noun} this connection reads, that sign in stops and nothing changes.`,
                ]),
                ...mcpSignIns.flatMap((c): Array<[string, string]> =>
                  c.mcpSignIn!.echo
                    ? [[accountUnconfirmedMessage(c.name, c.mcpSignIn!.noun), `${c.name}'s answer didn't name the ${c.mcpSignIn!.noun} it was for, so nothing from it was shown. Try again in a minute; if it keeps showing, ask whoever runs your copy to check the connector.`]]
                    : [],
                ),
                [help.signInReasons.provider_denied, "Start again and allow access on the tool's screen."],
                [help.signInReasons.registration_refused, "Whoever runs your copy registers YouGrow with the tool, then you start again."],
                [help.signInReasons.discovery_failed, "The tool's sign in didn't answer. Try again later."],
                [help.signInReasons.wrong_issuer, "Start again from the tool's page on Browse."],
                [help.signInReasons.account_taken, "Use the connection already there, or disconnect it first. The message names the account in the tool's own word, such as company."],
                ...mcpSignIns.filter((c) => c.onePerBrand).map((c): [string, string] => [onePerBrandMessage(c.name), `A brand keeps one ${c.name} connection. To read with another ${c.name} login, press Reconnect on that connection and sign in with it.`]),
                [help.messages.oauth_unconfigured, "Whoever runs your copy checks the tool's app settings, then you sign in again."],
                [help.signInReasons.account_gone, "Sign in again with the login that can see the account, or choose another on Connected."],
                [MCP_SIGN_IN_BUSY, "A brand can start 5 sign ins a minute and 30 an hour. Try again in a minute, and if it shows again, wait up to an hour."],
                [signedInAccountNeededMessage("account"), "On Connected, choose the one this brand uses. The message names it in the tool's own word, such as company."],
              ] as Array<[string, string]>)
            : []),
          [help.signInReasons.scope_not_granted, "Start again and tick the permission to read on Google's screen."],
          [help.signInReasons.wrong_browser, "Start again in the browser you'll finish in."],
          [help.signInReasons.wrong_admin, "Each admin finishes the sign in they started. Start your own."],
          [help.signInReasons.state_expired, "Start again and finish within 10 minutes."],
          [help.signInReasons.no_refresh_token, "Remove YouGrow in your Google account, then sign in again."],
          [help.signInReasons.site_not_visible, "Sign in with the Google account that can see the site this connection reads."],
          ...(files.length
            ? ([
                [help.signInReasons.files_scope_not_granted, "Start again and tick the permission on Google's screen. It covers only the files you use with YouGrow."],
                [help.signInReasons.other_google_account, `Press ${CONNECTED_COPY.reconnect} or ${DRIVE_COPY.signInAgain}, whichever the connection's card shows, and sign in with the Google account it shows. To use another account, connect it on its own.`],
                [FILES_ACCOUNT_MESSAGE, `The connection's Google account now signs in as another account. Press ${CONNECTED_COPY.reconnect} and sign in with the Google address it shows.`],
                [help.signInReasons.save_failed, "Nothing was saved. Sign in again in a minute: YouGrow keeps one connection per Google account, so it can't make two."],
                [DRIVE_OFF_MESSAGE, "Whoever runs your copy turns on CONNECTOR_GOOGLE_DRIVE_ENABLED."],
                [PICKER_UNCONFIGURED, "Whoever runs your copy adds CONNECTOR_GOOGLE_PICKER_KEY and CONNECTOR_GOOGLE_PROJECT_NUMBER, as its self host guide explains."],
                [DRIVE_COPY.notYours, `Google's Picker shows the whole Drive of the account it opens on, so only the admin who last signed in opens it. Press ${DRIVE_COPY.signInAgain} and sign in with that Google account, or connect your own from Browse.`],
                [PICKER_NOT_YOURS, `The same: press ${DRIVE_COPY.signInAgain} on the connection's card, or connect your own Google account from Browse and pick your files on that connection.`],
                [FILES_GRANTS_MESSAGE, "Only admins use Google Drive and Slides, and Vizzy never reads it, so there is no one to share it with."],
                [DRIVE_COPY.didntLoad, "Something stopped Google's script from loading, such as a blocker in your browser. Allow apis.google.com, then press the button again."],
              ] satisfies Array<[string, string]>)
            : []),
          [CONNECTED_COPY.askAdmin, "You're a member, so you see the connection but can't reconnect it. An admin presses Reconnect on Connected."],
          ...(sharing
            ? ([
                [CONNECTOR_ERRORS.source_broken, "An owner of your organisation signs in again, or fixes its Google address or token, on Settings › Organisation."],
                [CONNECTOR_ERRORS.source_paused, "An owner of your organisation resumes it on Settings › Organisation."],
                [CONNECTOR_ERRORS.managed_by_organisation, "Ask an owner of your organisation to change it on Settings › Organisation."],
                [CONNECTOR_ERRORS.part_ended, "Your organisation took it back, or your brand left it. Ask an owner if you still need it, or connect it for this brand."],
                [CONNECTOR_ERRORS.sharing_off, "Whoever runs your copy turns on CONNECTORS_SHARING_ENABLED. Every part comes back as it was."],
                [PART_COPY.pendingLine, "Reload the page in a minute. If it stays, an owner gives it again."],
                [PART_COPY.unknownLine, "Reload the page in a minute."],
              ] satisfies Array<[string, string]>)
            : []),
        ]}
      />

      <NextPage slug="connected-data" />
    </article>
  );
}
