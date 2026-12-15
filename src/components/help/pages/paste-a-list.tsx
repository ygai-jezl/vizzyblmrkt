import { H1, H2, Lead, P, Pairs, UL } from "@/components/developers/Doc";
import { isConsentRecordEnabled } from "@/lib/consent/flags";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { isPeopleNameEnabled } from "@/lib/audience/flags";
import { isFieldsEnabled, isVizzyCompanyFieldsEnabled } from "@/lib/audience/peopleFlags";
import { PERSON_ONLY_HEADERS, STANDARD_COLUMNS, STANDARD_HEADERS, STANDARD_WORDS } from "@/lib/crm/paste/columns";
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
  KEEP_NO_CONTACT,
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
import type { HelpBodyProps } from "@/lib/help/pages";
import { peopleArea } from "@/lib/nav/terms";
import { isListsEnabled } from "@/lib/lists/flags";
import { LIST_WORDS, pasteJoinsLine } from "@/lib/lists/words";

/**
 * /help/paste-a-list, shown only while RAISE_PASTE_ENABLED is on (with New person). Pasting into
 * Ask Vizzy shows while AUDIENCE_VIZZY_ADD_PERSON_ENABLED is on too (`vizzyPaste`), and the brand's
 * own fields while AUDIENCE_FIELDS_ENABLED is (`fields`); the How to drawer passes the shell's
 * answers. With People on (`people`) the area is People, as the sidebar says. With chat expiry on
 * (`vizzyChatDays`, VIZZY_CHAT_EXPIRY_ENABLED) it says when the chat holding a paste is deleted.
 * With lists on (`lists`, LISTS_ENABLED, piece E) the rows can join a list too.
 * With Paste keeps everything (`pasteKeepAll`, PASTE_KEEP_ALL_ENABLED) every column is kept, a
 * LinkedIn profile is enough for a person, and the look-alike check guards each new field.
 *
 * Every word the sheet, the card and the messages show is quoted from src/lib/crm/paste/, so the
 * page says what the screen says. This page and the card are the only product copy that names the
 * kit (decision 9).
 */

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

      {consentRecord ? (
        <P>
          Everyone pasted comes in at Not yet. To record that one of them agreed, open their page and press{" "}
          <strong>Record that they agreed</strong> under <Open href="/help/your-audience#consent">Consent</Open>.
        </P>
      ) : null}

      <H2 id="columns">Which columns are read</H2>
      <P>
        Each column is read by its header, ignoring capitals, spaces and punctuation, and a plural s. A column that isn&apos;t
        read shows under <strong>{PASTE_WORDS.columnsLeft}</strong> and nothing in it is kept.
      </P>
      <Pairs head={["Read as", "Headers"]} rows={STANDARD_COLUMNS.map((c) => [STANDARD_WORDS[c], STANDARD_HEADERS[c].join(", ")])} />
      <UL>
        <li>
          <strong>Name</strong> is split at its first space, and used only when there is no First Name or Last Name.
        </li>
        {pasteKeepAll ? (
          <li>A person&apos;s LinkedIn profile is kept as a way to reach them, and other profile links as link fields: see Every column kept.</li>
        ) : (
          <li>Profile links are never kept: any column with LinkedIn, Twitter, Facebook, Instagram, Crunchbase or AngelList in its header, and Profile, Profile Url, Profile Link, Social or Socials.</li>
        )}
        <li>
          A firm&apos;s web address must be its own site. A short link, or a page on a site many firms share, such as Google
          Sites, a site builder or a newsletter host, is left out, so firms there never become one company.
        </li>
        {fields ? (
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
              A column with the same name as one of your fields, or the same meaning (Fund HQ and Headquarters, Industries and
              Sectors, or most of its values already options of a field), goes into that field, marked {PASTE_KEEP_WORDS.yourField}, with
              the reason.
            </li>
            <li>
              A column that only looks close to one of your fields is asked: <strong>{existingFieldWords("HQ city")}</strong> or{" "}
              <strong>{createNewWords("Headquarters")}</strong>. The field you have is picked unless it can&apos;t hold most of the values,
              such as a number field for names, when a new field is. A new field always has a name of its own: &quot;
              {PASTE_MESSAGES.name_taken}&quot; Each of your fields is asked about once.
            </li>
            <li>
              Any other column becomes a new field, ticked, with its type worked out from the values: a number, a date, a link, a
              select or a multi select with the options found, or text. Click its name to rename it, or untick it. A column filled in
              fewer than 1 row in 10 starts unticked.
            </li>
            <li>City, State and Country, with Investor before them or not, become one People field, Location.</li>
            <li>A person&apos;s LinkedIn column is how to reach them. A firm&apos;s LinkedIn page, and other profile links, become link fields.</li>
          </Steps>
          <P>
            When the rules find nothing, Vizzy makes one small check of a list&apos;s new columns against your fields. It sees the
            column names, their types and a few values with no addresses, phone numbers or links, and never anyone&apos;s details. A
            match it finds is only ever asked, never applied. Your board&apos;s own fields, such as Stage, are only ever filled by a
            column of exactly their name.
          </P>
          <P>
            The sheet counts the fields against their limit, such as &quot;{budgetWords("company", 12, 100, 4)}&quot;, and each field&apos;s
            options against 50, such as &quot;{optionBudgetWords("Sectors", 48, 50, 2)}&quot;. It says &quot;{manyNewWords(7)}&quot; when one paste
            would add more than 5 new fields across People and Companies. Every new field and option on a list is made as one change,
            which you can see in Settings › History. Pasting a list again fills what is empty and never changes what is there:
            &quot;{fillsWords({ people: 0, companies: 47, values: 312 })}&quot;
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
                  people on it. With the People field, each person gets the value on their own row, and a firm with no one on the list
                  keeps nothing from that column: after Add, &quot;{noOneAtFirmWords(1)}&quot;
                </li>
                <li>
                  City, State and Country never fill a People field named for a firm, such as Fund HQ, without asking: a new
                  Location is picked unless you choose your field.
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
          [ROW_REASONS.repeated, "Nothing to do: the earlier row is the one added."],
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
          [COMPANY_REMOVE.has_people, "Erase its people from their pages first, or keep the company."],
        ]}
      />

      <NextPage slug="paste-a-list" />
    </article>
  );
}
