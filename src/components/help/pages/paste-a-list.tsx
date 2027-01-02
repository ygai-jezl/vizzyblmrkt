import { H1, H2, Lead, P, Pairs, UL } from "@/components/developers/Doc";
import { isConsentRecordEnabled } from "@/lib/consent/flags";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { DRIVE_ACCOUNT_FIXES } from "@/components/help/driveFixes";
import { isPeopleNameEnabled } from "@/lib/audience/flags";
import { isFieldsEnabled, isVizzyCompanyFieldsEnabled } from "@/lib/audience/peopleFlags";
import { FIRM_NAME_HEADERS, PERSON_ONLY_HEADERS, STANDARD_COLUMNS, STANDARD_HEADERS, STANDARD_WORDS } from "@/lib/crm/paste/columns";
import { isPasteColumnCheckEnabled, isPasteKeepAllActive, isVizzyPasteEnabled } from "@/lib/crm/paste/flags";
import { LINKEDIN_WORDS } from "@/lib/audience/linkedin";
import { chatDaysWords, vizzyChatExpiryDays } from "@/lib/agents/flags";
import { PUBLIC_LIST, type PublicLink } from "@/lib/crm/paste/publicLists";
import {
  budgetWords,
  COMPANY_REMOVE,
  COMPANY_VIZZY_NOTE,
  createNewWords,
  existingFieldWords,
  fillsWords,
  firmFieldWords,
  INVESTOR_LIST_HEADERS,
  investorsHereWords,
  KEEP_NO_CONTACT,
  KEEP_REPEATED,
  keepRowNoteLine,
  manyNewWords,
  optionBudgetWords,
  PASTE_KEEP_WORDS,
  PASTE_MESSAGES,
  PASTE_NOTES,
  PASTE_TIMELINE,
  PASTE_WORDS,
  peopleFieldWords,
  ROW_REASONS,
  noOneAtFirmWords,
  unnamedColumnWords,
  widerWords,
} from "@/lib/crm/paste/words";
import { PASTE_LIMITS } from "@/lib/crm/paste/parse";
import { SHEET_MESSAGES } from "@/lib/crm/paste/sheetErrors";
import { nextWords, partLine, SHEET_WORDS } from "@/lib/crm/paste/sheetWords";
import type { HelpBodyProps } from "@/lib/help/pages";
import { peopleArea } from "@/lib/nav/terms";
import { isPickSheetEnabled, isRaiseBriefEnabled } from "@/lib/raise/brief/flags";
import { BRIEF_WORDS } from "@/lib/raise/brief/words";
import { FIND_WORDS } from "@/lib/raise/find/words";
import { isListsEnabled } from "@/lib/lists/flags";
import { LIST_WORDS, pasteJoinsLine } from "@/lib/lists/words";

/**
 * /help/paste-a-list, shown only while RAISE_PASTE_ENABLED is on (with New person). Pasting into
 * Ask Vizzy shows while AUDIENCE_VIZZY_ADD_PERSON_ENABLED is on too (`vizzyPaste`), and the brand's
 * own fields while AUDIENCE_FIELDS_ENABLED is (`fields`); the How to drawer passes the shell's
 * answers. With People on (`people`) the area is People, as the sidebar says. With chat expiry on
 * (`vizzyChatDays`, VIZZY_CHAT_EXPIRY_ENABLED) it says when the chat holding a paste is deleted.
 * With lists on (`lists`, LISTS_ENABLED, piece E) the rows can join a list too.
 * With Find investors' own page (`raiseBrief`, RAISE_BRIEF_ENABLED) a list pasted there or from the board is one of investors,
 * and with Google Drive on too (`pickSheet`) an admin can pick a Google Sheet there in place of pasting.
 * With Paste keeps everything (`pasteKeepAll`, PASTE_KEEP_ALL_ENABLED) every column is kept, a
 * LinkedIn profile is enough for a person, and the look-alike check guards each new field.
 *
 * Every word the sheet, the card and the messages show is quoted from src/lib/crm/paste/, so the
 * page says what the screen says. This page and the card are the only product copy that names the
 * kit (decision 9).
 */

/** Why a picked Google Sheet can't be read, and what to do. */
const SHEET_FIXES: Readonly<Record<keyof typeof SHEET_MESSAGES, string>> = {
  ...DRIVE_ACCOUNT_FIXES,
  sheet_empty: "In Google Sheets, drag the tab with your list to the front, then pick the sheet again.",
  sheet_end: "Nothing to do: every row has been read.",
  sheet_gone: "Check the sheet is still in Drive and that Google account can open it, then pick it again.",
  sheet_no_access: "Pick it in Google's Picker, so YouGrow may read it.",
  sheet_too_large: "Or split it into smaller sheets, and pick each one.",
  too_many_columns: "Or make a copy of the sheet without the columns you don't need, and pick that.",
  too_large: "It is often a column of notes. A copy of the sheet without it works too.",
  no_header: "In the sheet, add a row above your list with the name of each column, then try again.",
};

const out = (l: PublicLink) => (
  <a href={l.url} target="_blank" rel="noopener noreferrer">
    {l.label}
  </a>
);

export default function PasteAListHelp({
  people = isPeopleNameEnabled(),
  fields = isFieldsEnabled(),
  vizzyPaste = isVizzyPasteEnabled(),
  vizzyChatDays = vizzyChatExpiryDays(),
  lists = isListsEnabled(),
  pasteKeepAll = isPasteKeepAllActive(),
  pasteColumnCheck = isPasteColumnCheckEnabled(),
  vizzyCompanies = isVizzyCompanyFieldsEnabled(),
  consentRecord = isConsentRecordEnabled(),
  raiseBrief = isRaiseBriefEnabled(),
  pickSheet = isPickSheetEnabled(),
}: HelpBodyProps = {}) {
  const area = peopleArea(people);
  return (
    <article>
      <H1>Paste a list</H1>
      <Lead>
        Paste rows from a sheet to add the people and firms on it in one go: investors, lenders, grant bodies, stockists or
        any other list. Pasted on People, no AI reads your rows: the app&apos;s own code does, and it shows you how it read
        each one before anyone is added.
      </Lead>
      <Meta items={["About 5 minutes", "Admins", "When you have a list of people or firms to reach"]} />

      <BeforeAndUnlocks
        before={
          <>
            <li>Admin access to your brand</li>
            <li>A sheet or a CSV file with a header row, such as Email, First Name or Website</li>
          </>
        }
        unlocks={
          <>
            <li>Up to 50 people and companies added with one approval</li>
            <li>Where you found them, kept on each one, so you can tell them</li>
          </>
        }
      />

      <H2 id="paste">Paste rows from a sheet</H2>
      <Steps>
        <li>
          Open <Open href="/admin/crm">{area}</Open> and press <strong>{PASTE_WORDS.button}</strong>, at the right of the tabs.
          Only admins see it.
        </li>
        <li>In your sheet, select the header row and the rows you want, copy them, and paste them into the box.</li>
        <li>
          Under <strong>{PASTE_WORDS.sourceLabel}</strong>, say where you found the list, such as a directory, a friend&apos;s
          sheet or an event.
        </li>
        <li>
          Press <strong>{PASTE_WORDS.read}</strong>.
        </li>
      </Steps>
      <P>
        Up to 50 rows at a time. Rows copied from Google Sheets, Excel or Numbers, a CSV file and a Markdown table all work, as
        long as the first row names the columns.
      </P>
      <P>
        Keep your pipeline in an investor tool such as Metal? Export it as a spreadsheet, open the file, then copy its rows and
        paste them here, 50 at a time. The export holds your own investors, their stages and the columns you added. Metal keeps
        its own investor profiles out of it, and its terms keep them in Metal.
      </P>

      {pickSheet ? (
        <>
          <H2 id="google-sheet">{SHEET_WORDS.pick}</H2>
          <P>
            Is your list of investors in Google Sheets? An admin can pick the sheet and skip the copying. It needs your own Google
            account connected first, once, under Google Drive and Slides:{" "}
            <Open href="/help/connected-data#google-drive">Connected data</Open> says how.
          </P>
          <Steps>
            <li>
              On the investor board press <strong>{FIND_WORDS.button}</strong>, then <strong>{SHEET_WORDS.pick}</strong>. Once you
              have investors there, it is under <strong>{BRIEF_WORDS.moreWays}</strong>.
            </li>
            <li>Pick your sheet in Google&apos;s Picker.</li>
            <li>
              <strong>{PASTE_WORDS.sourceLabel}</strong> starts as the sheet&apos;s name. Change it if you like, and press{" "}
              <strong>{PASTE_WORDS.read}</strong>.
            </li>
            <li>
              Check the card and press <strong>Add</strong>, as for a pasted list. Then <strong>{nextWords(62)}</strong> reads the ones
              after them. <strong>Dismiss</strong> passes over the rows on that card only.
            </li>
          </Steps>
          <UL>
            <li>
              {SHEET_WORDS.lead} Over each card it says which they are: &quot;{partLine({ first: 2, last: 51, left: 62 })}&quot; Rows
              with a lot in them come fewer at a time.
            </li>
            <li>It reads the sheet again for each card, so keep its rows in the same order until you are done.</li>
            <li>A title or a note above the column names is fine.</li>
            <li>
              Only the admin who signed in to a Google account sees the button for it. With two of your accounts connected, each
              button names its account.
            </li>
            <li>
              Google&apos;s Picker shows Google Sheets only. Open an Excel file in Google Sheets and save it as a Google Sheet, then
              pick that.
            </li>
          </UL>
        </>
      ) : null}

      <H2 id="rows">What each row becomes</H2>
      {pasteKeepAll ? (
        <>
          <Pairs
            head={["The row has", "It becomes"]}
            rows={[
              ["An email, a phone or a LinkedIn profile", "A person, with their name if the row has one"],
              ["A firm's own web address", "A company, with its name if the row has one, and the person on the same row is linked to it"],
              ["None of these", `Left out: "${KEEP_NO_CONTACT}"`],
            ]}
          />
          <P>
            Email comes first: a row with an email is that person, and their LinkedIn profile is kept on them. A person with only a
            LinkedIn profile shows <strong>{LINKEDIN_WORDS.only}</strong> on their page and is never emailed, by any journey, update
            or broadcast: &quot;{LINKEDIN_WORDS.onlyNote}&quot; Several partners at one firm make one company, each person linked to it.
          </P>
          <P>
            One LinkedIn profile is one person. A row with only a profile that someone in People already has fills that person. A
            row with only a profile and a row with its email, in one paste, are one person. A LinkedIn only person whose email
            comes later is joined into the person with that email when you add the list, unless consent was recorded on them. A
            profile already on someone with another email is left off the new row. The sheet says which rows, for example &quot;
            {keepRowNoteLine(3, "same_linkedin")}&quot;.
          </P>
        </>
      ) : (
        <>
          <Pairs
            head={["The row has", "It becomes"]}
            rows={[
              ["An email or a phone", "A person, with their name if the row has one"],
              ["Only a firm's own web address", "A company, with its name if the row has one"],
              ["Neither", `Left out: "${ROW_REASONS.no_contact}"`],
            ]}
          />
          <P>
            A firm row keeps only the company name, its web address
            {fields ? " and your company fields" : ""}. The list says: &quot;{PASTE_NOTES.firms_left_out}&quot; Profile links are
            never kept, on any row. A row that repeats an earlier one is left out, so several partners at one firm make one
            company. Someone already in People, or a company already in Companies, is left as it is.
          </P>
        </>
      )}
      <P>
        For example, Fernhill Plants, a plant shop raising a loan, pastes six local lenders. Four rows have an email, so they
        become four people. Two have only the lender&apos;s web address, so they become two companies.
      </P>

      {raiseBrief ? (
        <P>
          Pasted from the investor board, or from <Open href="/help/investors-and-funding#find-investors">Find investors</Open>, the firms
          are kept as investors, so Find investors shows them. Ones you have already count too: &quot;{investorsHereWords(3)}&quot; Pasted
          anywhere else, they aren&apos;t.
        </P>
      ) : null}

      {consentRecord ? (
        <P>
          Everyone pasted comes in at Not yet. To record that one of them agreed, open their page and press{" "}
          <strong>Record that they agreed</strong> under <Open href="/help/your-audience#consent">Consent</Open>.
        </P>
      ) : null}

      <H2 id="columns">Which columns are read</H2>
      <P>
        Each column is read by its header, ignoring capitals, spaces and punctuation, and a plural s.{" "}
        {pasteKeepAll ? (
          "Every other column goes to a field: see Every column kept."
        ) : (
          <>
            A column that isn&apos;t read shows under <strong>{PASTE_WORDS.columnsLeft}</strong> and nothing in it is kept.
          </>
        )}
      </P>
      <Pairs
        head={["Read as", "Headers"]}
        rows={[
          ...STANDARD_COLUMNS.map((c): [string, string] => [STANDARD_WORDS[c], STANDARD_HEADERS[c].join(", ")]),
          // Name has a rule of its own, below.
          ...(pasteKeepAll ? ([[`${STANDARD_WORDS.company_name}, when it fits the web addresses`, FIRM_NAME_HEADERS.slice(1).join(", ")]] as Array<[string, string]>) : []),
        ]}
      />
      <UL>
        <li>
          <strong>Name</strong> is split at its first space, and used only when there is no First Name or Last Name.
        </li>
        {pasteKeepAll ? (
          <li>
            A dash, N/A, None, Unknown or TBC is nobody&apos;s name and no firm&apos;s, and no email, phone or web address either: the
            row is read as if that cell were empty. Only a word such as None under Last Name, beside a real First Name, stays, as
            it can be someone&apos;s last name.
          </li>
        ) : null}
        {pasteKeepAll ? (
          <>
            <li>
              A header in the last row of the table, with name after it or not, names the firm on a row where no other column does
              and the name fits the web address, as Fernhill Plants fits fernhillplants.example and fernhill.example. When more than
              half of the names under it fit, or nearly do, the rest name their firms too, except any that could be a person&apos;s. If
              you have a field with the column&apos;s name, it is filled as well. <strong>Name</strong> is read the same way, but never
              fills a field.
            </li>
            <li>
              When two columns could name the firm, each row takes a name that is its whole web address. Otherwise it takes the one
              whose header says whose it is, before Name, so a list of campaigns with a Name and a Client takes the
              Client. Once any Name has another name beside it under Client or Company, a Name names a firm only when it is at least
              a little like its web address. A Name that is no firm&apos;s and nobody&apos;s, such as the campaign&apos;s, isn&apos;t kept. When that goes for every row,
              the column shows under <strong>{PASTE_WORDS.columnsLeft}</strong>.
            </li>
            <li>
              A name could be a person&apos;s when another column, their email or their LinkedIn has a word of it, when it is beside
              a job title, or under Name on a row with someone to reach whom no other column names. When one of those has their
              whole name, it is their firm&apos;s only when the web address is that name, such as joexample.example for Jo Example.
              When a Name isn&apos;t kept and its firm has no other, the sheet says so.
            </li>
          </>
        ) : null}
        {pasteKeepAll ? (
          <li>A person&apos;s LinkedIn profile is kept as a way to reach them, and other profile links as link fields: see Every column kept.</li>
        ) : (
          <li>Profile links are never kept: any column with LinkedIn, Twitter, Facebook, Instagram, Crunchbase or AngelList in its header, and Profile, Profile Url, Profile Link, Social or Socials.</li>
        )}
        <li>
          A firm&apos;s web address must be its own site. A short link, or a page on a site many firms share, such as Google
          Sites, a site builder or a newsletter host, is left out, so firms there never become one company.
        </li>
        {fields && pasteKeepAll ? (
          <li>
            Any other column whose header is the name of one of your own fields fills that field. First Name, Last Name, Contact
            Name, Title, Job Title, Role and Position are about a person, so nothing under them is kept on a firm. Business, Shop
            and Store name the firm. If you have a field named Shop or Store, that column fills your field instead, and
            doesn&apos;t name the firm.
          </li>
        ) : fields ? (
          <li>
            Any other column whose header is the name of one of your own fields fills that field: a People field on a person, a
            company field on a company. A firm row never fills a field from a column headed{" "}
            {PERSON_ONLY_HEADERS.slice(0, -1).join(", ")} or {PERSON_ONLY_HEADERS.at(-1)}, with Investor before it or not, or their
            plurals. Any other column fills a company field of its name. Business, Shop and Store fill your own field of that name if you have one, and name the firm otherwise.
            A column fills the field of its exact name, or else one a plural s away. When two columns name one field, each
            row keeps the first cell that fits it, trying the column of its exact name first, so your own Stage column and the
            kit&apos;s Stages column both work, in either order.
          </li>
        ) : null}
      </UL>
      <P>
        {pasteKeepAll
          ? "From The AI Fundraising Kit, with every column kept: each row becomes the partner, by their LinkedIn profile, and their firm, linked. Title and the city, state and country go on the partner; Fund HQ, the investment counts, recent investments, sectors and stages go on the firm, into your fields or new ones."
          : "From The AI Fundraising Kit: Company Name and Website are kept. First Name and Last Name are kept only on a row where you added an email or a phone yourself, and the LinkedIn columns are never kept."}
        {!pasteKeepAll && fields
          ? " Title and the investor's city, state and country fill People fields of those names on a person. Stages, Sectors, Fund HQ and the investment counts fill company fields of those names on a company. On a person, Stages also fills a People field named Stage when you have no People field called Stages, after your own Stage column if the list has one, and a field with options, such as a board's Stage, keeps only a cell that is one of them."
          : ""}
      </P>

      {pasteKeepAll ? (
        <>
          <H2 id="keep">Every column kept</H2>
          <P>
            With every column kept, the sheet shows <strong>{PASTE_KEEP_WORDS.whereTitle}</strong> before anyone is added: each
            column, the field it goes to, its type, an example and whether Vizzy reads it.{" "}
            {vizzyCompanies
              ? "Vizzy reads a firm's fields by the same rules as a person's. A new text field shows a box for whether Vizzy reads it, which you can change before Add: a firm's starts ticked only when its name says something about the firm itself, such as where it is based, its sector or the rounds it invests in, and no row carries a person. Notes, Comments and other text start unticked."
              : `Beside a firm's fields it says "${COMPANY_VIZZY_NOTE}": Vizzy reads People fields only.`}{" "}
            Every column gets a place. A value a
            field can&apos;t hold, a value past a field&apos;s 50 options, or a second column&apos;s value on a row where two columns of one
            field disagree is listed on the sheet and counted, never dropped without a word.
          </P>
          <Steps>
            <li>
              A column with the name of one of your fields goes into that field, marked {PASTE_KEEP_WORDS.yourField}. So does one that
              means the same (Fund HQ and Headquarters, Industries and Sectors, or most of its values already options of a field),
              unless another column on the list has that field&apos;s name. Rounds, such as a Stage of investment column, go to your
              Round or Invests at. A field called Stage is asked about, as it can be where a firm is with you. The sheet says why, and the table below has more names.
            </li>
            <li>
              A column that only looks close to one of your fields, means the same but for its unit (AUM and Fund Size ($M)), or has a
              value its field can&apos;t hold, is asked:{" "}
              <strong>{existingFieldWords("Warm intro")}</strong> or <strong>{createNewWords("Intro")}</strong>. When several only
              share a word with it, not counting general ones such as size, date or last, it is asked about the first on your list.
              Your field is picked, unless:
              <UL>
                <li>it, or an earlier field that shares a word too, can&apos;t hold most of the values, such as a number field for names</li>
                <li>the names say two things about a firm, such as Country (where it is), Countries (where it works) and Billing Country</li>
                <li>one is where a firm is with you, such as Deal stage, and the other the rounds it backs, such as Investment stage, or yours is for rounds and most of the column isn&apos;t, such as Investment thesis or Minimum investment</li>
                <li>one is the first of something and the other the last, or one is how many investments and the other how much, such as Deals and Deal value</li>
                <li>the column says how many and yours is one of them, such as Number of partners and Partner, or a place, such as Locations in numbers and Office location</li>
                <li>another column on the list has a nearer field. One with that column&apos;s very name counts only when it means the same as this column, and yours only looks close</li>
                <li>the people or firms on the list have something else in it.</li>
              </UL>
              Paste the list again and the column starts at the field that has its values, unless it is a new one that you renamed.
              Each of your fields is asked about once.
            </li>
            <li>
              Any other column becomes a new field with the column&apos;s name, ticked, with its type worked out from the values: a
              number, a date, a link, a select or a multi select with the options found, or text. When that name is in use, the type
              goes after it, such as Stage (text), or (new) when the question is about a field of the same type. An investor board
              has a Stage and a Cheque of its own, so a person&apos;s takes those names only when the board can use it. Stage is
              then a select, however few rows there are, with up to 12 choices of up to 40 letters. With more or longer ones, or
              with rounds in it, such as Seed or Growth, its type goes after its name. So does a Cheque&apos;s, unless it holds only plain
              numbers. Click the name to change it, or untick the column. It starts unticked when fewer than 1 row in 10 has a value for it,
              counting only the people for a column about a person, such as Title or Role. When nobody can keep one of those,
              the sheet says so: &quot;{PASTE_KEEP_WORDS.nobodyToKeep}&quot;
            </li>
            <li>
              Two columns with one name share a field, unless a row says two things in them and you have a field for each, or they
              have few values in common and one has at least 3, such as a firm&apos;s Status and its contact&apos;s: then each has a
              field of its own, the second with its type after its name. A person&apos;s Stage and Stages, or Cheque and Cheques, do as soon
              as they have no value in common. When they share one and differ on a row, the first is kept and the sheet counts the rest. So does a
              second Title or Role, or a person&apos;s column beside a second Email, as it is about someone else. Two with different names that mean the
              same, such as Stage and Round, share one when one only repeats the other. When they differ on any row, or your field
              can&apos;t hold something one of them says, each has its own, so nothing in either is lost.
            </li>
            <li>
              City, State, Country and Location say where the person is, and two or more of them become one field, Location. On a row
              with a firm and nobody to reach, they say where the firm is, and each has a field of its own on Companies. When a list
              has both kinds of row, the sheet shows both, marked{" "}
              <strong>{PASTE_KEEP_WORDS.rowsPeople}</strong> and <strong>{PASTE_KEEP_WORDS.rowsFirms}</strong>. When people are on the
              list and the firm has its own column for what one of them says, such as Company City beside City, or HQ beside
              Location, all of them only say where the person is. So does any with Contact before it, on a list with two or more of
              these.
            </li>
            <li>A person&apos;s LinkedIn column is how to reach them. A firm&apos;s LinkedIn page, and other profile links, become link fields.</li>
          </Steps>
          <P>Lists of investors say the same thing in many ways. These headers, and others like them, are read by what they mean:</P>
          <Pairs head={["What it says", "Headers, for example"]} rows={INVESTOR_LIST_HEADERS.map((h): [string, string] => [h.says, h.headers.join(", ")])} />
          <P>
            When the rules find nothing, Vizzy makes one small check of a list&apos;s new columns against your fields. It sees the
            column names, their types and a few values with no addresses, phone numbers or links, and never anyone&apos;s details. A
            match it finds is only ever asked, never applied. Your board&apos;s own fields are only ever filled by a column of
            exactly their name: Stage by Stage, and Tier by Tier or Investor Tier. When Set up for
            raising took a number field of yours as its Cheque, that one still takes other names for a cheque, such as Cheque size or
            Ticket size. Investor Stage is read as the rounds an investor backs.
          </P>
          <P>
            The sheet counts the fields against their limit, such as &quot;{budgetWords("company", 12, 100, 4)}&quot;, and each field&apos;s
            options against 50, such as &quot;{optionBudgetWords("Sectors", 48, 50, 2)}&quot;. It says &quot;{manyNewWords(7)}&quot; when one paste
            would add more than 5 new fields across People and Companies. Every new field and option on a list is made as one change,
            which you can see in Settings › History. A list that waited while another was added uses a field that one made, when it
            would fill it without asking. Someone on several rows is one person, and a firm one company. Each row fills what the ones above it left
            empty. One that says something else fills nothing: a colleague at the same email address, say, or another fund, branch or
            campaign at the same web address. Ltd or LLP after a name makes no difference. When a firm&apos;s rows call it different names, the first counts.
            Under a heading such as Investor, Supplier or Name, that is the first one like its web address. Where the first row leaves
            the name open, a later one counts only when it is more like the address. What a firm&apos;s first row
            says stays the firm&apos;s. Pasting a list again fills the names and fields that are still empty,
            and never changes what is there: &quot;{fillsWords({ people: 0, companies: 47, values: 312 })}&quot;
          </P>
          {pasteColumnCheck ? (
            <>
              <H2 id="check-columns">Check what goes where</H2>
              <P>
                Before anyone is added, the sheet shows an example of what each column holds, beside the field it goes to. The
                firm&apos;s name and web address show one too. A person&apos;s email, phone, name and LinkedIn never do. Read down the
                examples: a name over the wrong values means your sheet is missing a name, and the rest have slid one column across.
              </P>
              <Steps>
                <li>
                  When rows have more cells than the header has names, or a name in the middle is blank, the sheet says so: &quot;
                  {widerWords(16, 15, [16])}&quot; A column with values but no name shows as <strong>{unnamedColumnWords(16)}</strong>, with
                  an example, and nothing from it is added until your sheet names it. Columns past {PASTE_LIMITS.columns} aren&apos;t read.
                </li>
                <li>
                  A column that goes on a firm, when you already have a People field that means the same, is asked:{" "}
                  <strong>{firmFieldWords("Investments made")}</strong> or{" "}
                  <strong>{peopleFieldWords("Total Number of Investments")}</strong>. The firm is picked unless you choose the People
                  field, so no second field of the same meaning is made without you seeing the first. It is asked only when the list has
                  people on it, and each time you paste the list until the firm has a field of its own for it. With the People field, each person gets the value on their own row, and a firm with no one on the list
                  keeps nothing from that column: after Add, &quot;{noOneAtFirmWords(1)}&quot;
                </li>
                <li>
                  City, State, Country and Location never fill a People field named for a firm, such as Fund HQ, without asking. Nor
                  does a column named for a firm fill one for where a person is, such as Location or City: HQ, Company City, or Supplier
                  City on a list with a Supplier and a Contact Name. A new field is picked unless you choose yours.
                </li>
                <li>A field you took out of use never blocks a new one with the same name.</li>
              </Steps>
            </>
          ) : null}
        </>
      ) : null}

      <H2 id="source">Where the list is from</H2>
      <P>
        Your answer to <strong>{PASTE_WORDS.sourceLabel}</strong> is kept on each person and company it adds, on their
        timeline, and in a person&apos;s export. It is how you can tell someone where you found their details when you first
        write to them. {PUBLIC_LIST.guidance[2]}
      </P>

      <H2 id="add">Add them in one go</H2>
      <Steps>
        <li>
          Check what the list shows: how each column was read, each row it adds and as what, and each row left out with its row
          number and why.
        </li>
        <li>
          Press <strong>Add</strong>, which says how many, such as <strong>Add 10 people and 3 companies</strong>. Or press{" "}
          <strong>{PASTE_WORDS.dismiss}</strong> to add nobody.
        </li>
      </Steps>
      <P>
        A long list can take a minute or so to read and to add. While it works, the box shows a moving bar, what it is reading
        or adding and the seconds so far, and after 20 seconds that it is still going. Keep it open until it says what it added.
      </P>
      <P>
        Until you press Add, the list waits as one card in <Open href="/help/review-and-approvals#what">Review</Open>, under
        Pasted lists, for any admin to open. {PASTE_WORDS.waits} The card keeps only the rows it will add; the rows left out
        are kept nowhere.
      </P>
      <P>
        {PASTE_NOTES.not_yet} Each person&apos;s <Open href="/help/your-audience#timeline">timeline</Open> says &quot;
        {PASTE_TIMELINE.text}&quot; with the day, who added it and where it is from.
      </P>

      {lists ? (
        <>
          <H2 id="list">Into a list</H2>
          <P>
            Under the box, <strong>{LIST_WORDS.pasteIntoList}</strong> picks one of your{" "}
            <Open href="/help/lists-and-boards">lists</Open> and the stage they start at, or{" "}
            <strong>{LIST_WORDS.pasteNoList}</strong>. Pasted from a list&apos;s own <strong>{LIST_WORDS.pasteTab}</strong>, that list
            is picked for you. The card then says, for example, &quot;{pasteJoinsLine("Wholesale accounts", "Lead", 2)}&quot;
          </P>
          <P>
            When an admin presses Add, the new people and companies are added, then everyone on the card joins the list, rows already in
            People or Companies too. Joining a list never adds marketing consent.
          </P>
          {pasteKeepAll ? (
            <P>
              People kept by LinkedIn only join the list like anyone else, and a list never emails them. When a row joins a LinkedIn only
              person to their email, they keep every list they were in, at the same stage.
            </P>
          ) : null}
        </>
      ) : null}

      <H2 id="public-list">{PUBLIC_LIST.title}</H2>
      <P>
        Raising money and not sure who to ask? Under the box, <strong>{PUBLIC_LIST.summary}</strong> opens a short guide.{" "}
        {PUBLIC_LIST.body}
      </P>
      <P>
        {PUBLIC_LIST.credit} {out(PUBLIC_LIST.kit)}.
      </P>
      <Steps>
        {PUBLIC_LIST.steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </Steps>
      <P>
        {PUBLIC_LIST.othersTitle}:{" "}
        {PUBLIC_LIST.others.map((o, i) => (
          <span key={o.url}>
            {i ? (i === PUBLIC_LIST.others.length - 1 ? " and " : ", ") : null}
            {out(o)}
          </span>
        ))}
        . {PUBLIC_LIST.othersHint}
      </P>
      <UL>
        {PUBLIC_LIST.guidance.map((g) => (
          <li key={g}>{g}</li>
        ))}
      </UL>
      <P>{PUBLIC_LIST.footnote}</P>

      {vizzyPaste ? (
        <>
          <H2 id="vizzy">Paste into Ask Vizzy</H2>
          <P>
            You can also paste the table into Ask Vizzy, for example &quot;Here are my 20 target funds&quot; followed by the rows.
            Vizzy sees the rows you paste in the chat and passes them, as pasted, to the same code that reads the box. It asks
            where the list is from if you haven&apos;t said, and the code reads it into the same card. Open it from the chat or
            from Review to check it and press Add. Vizzy never records that anyone agreed to emails, and never adds or changes
            a row. What you paste stays in your chat history, like anything you type there
            {vizzyChatDays ? `, until the chat is deleted ${chatDaysWords(vizzyChatDays)} after it starts` : null}. Only admins can.
          </P>
        </>
      ) : null}

      <H2 id="remove">Remove a company</H2>
      <P>
        A company with no people, such as a firm you added from a list and no longer want, can be removed: open it on the
        Companies tab and press <strong>{COMPANY_REMOVE.button}</strong>. Its own fields and history go with it. Only admins
        can.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>The people you added are in People, each at Not yet for marketing emails.</li>
        <li>The firms you added are on the Companies tab.</li>
        <li>A person&apos;s page says {PASTE_TIMELINE.text}, with where it is from.</li>
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          [ROW_REASONS.no_contact, "Add an email or a phone for a person, or the firm's own web address for a company, then paste the row again."],
          ...(pasteKeepAll
            ? ([
                [KEEP_NO_CONTACT, "Add an email, a phone or a LinkedIn profile for a person, or the firm's own web address for a company, then paste the row again."],
                [PASTE_MESSAGES.fields_full, "Untick some new fields, or archive fields you don't use in Settings › Data model, then press Add again."],
                [PASTE_MESSAGES.name_taken, "Rename the new field on the sheet, or choose the field you have, then press Add again."],
                [PASTE_MESSAGES.options_full, "Untick that column, or archive options you don't use in Settings › Data model, then press Add again."],
              ] as Array<[string, string]>)
            : []),
          ...(pasteKeepAll && pasteColumnCheck
            ? ([[widerWords(16, 15, [16]), "Add the missing name to your sheet's header row, over the column it belongs to, then paste again."]] as Array<[string, string]>)
            : []),
          [ROW_REASONS.bad_email, "Fix the address in your sheet and paste the row again."],
          [ROW_REASONS.bad_phone, "Use digits, with + and spaces if you like, then paste the row again."],
          [ROW_REASONS.not_a_firm_site, "Put the firm's own website in the row, not its LinkedIn, Notion or directory page, a short link or a page on a shared site."],
          [
            pasteKeepAll ? KEEP_REPEATED : ROW_REASONS.repeated,
            pasteKeepAll
              ? "The other row is the one added, and nothing was taken from this one, or not all it says. If they are one, put it all on one row and paste the list again. Two funds or branches at one web address are one company here."
              : "Nothing to do: the earlier row is the one added.",
          ],
          [ROW_REASONS.in_people, "Nothing to do: they are left as they are. Open their page to change anything."],
          [ROW_REASONS.in_companies, "Nothing to do: the company is left as it is."],
          [PASTE_MESSAGES.source_needed, `Fill in ${PASTE_WORDS.sourceLabel} and press ${PASTE_WORDS.read} again.`],
          [PASTE_MESSAGES.no_header, "Copy the header row too, as the first line, and paste again."],
          [PASTE_MESSAGES.too_many_rows, "Paste the first 50 rows, add them, then paste the rest."],
          [PASTE_MESSAGES.too_many_columns, "Hide or delete the columns you don't need before you copy."],
          [PASTE_MESSAGES.too_long, "Paste fewer rows or columns at a time."],
          [PASTE_MESSAGES.too_large, "Leave out long text columns such as notes, or paste fewer rows."],
          [PASTE_MESSAGES.nothing_to_add, "Check the rows left out and why, fix them in your sheet, and paste them again."],
          [PASTE_MESSAGES.paste_gone, "Paste the list again if you still want to add it."],
          [PASTE_MESSAGES.changed, "Reload the page to see whether the list was added."],
          ...(lists ? ([[PASTE_MESSAGES.list_not_found, "Pick a list and stage in use, or choose No list, and add again."]] as Array<[string, string]>) : []),
          ...(pickSheet ? Object.entries(SHEET_FIXES).map(([code, fix]): [string, string] => [SHEET_MESSAGES[code as keyof typeof SHEET_MESSAGES], fix]) : []),
          [COMPANY_REMOVE.has_people, "Erase its people from their pages first, or keep the company."],
        ]}
      />

      <NextPage slug="paste-a-list" />
    </article>
  );
}
