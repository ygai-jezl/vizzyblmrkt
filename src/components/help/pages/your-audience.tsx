import { H1, H2, Lead, P, UL } from "@/components/developers/Doc";
import { BeforeAndUnlocks, Checks, Messages, Meta, NextPage, Open, Steps } from "@/components/help/blocks";
import { isPeopleNameEnabled } from "@/lib/audience/flags";
import { isAddPersonEnabled, isFieldFiltersEnabled, isFieldsEnabled, isPersonFirmPanelEnabled, isTimelineEnabled, isVizzyAddPersonEnabled, isVizzyCompanyFieldsEnabled, isVizzyFieldsEnabled, isVizzyTextFieldsEnabled } from "@/lib/audience/peopleFlags";
import { SUGGESTION_MESSAGES, SUGGESTION_NOTES } from "@/lib/audience/suggestionWords";
import { TIMELINE_EMPTY } from "@/lib/audience/timelineWords";
import { FIELD_MESSAGES, VIZZY_READS_HINT } from "@/components/admin/audience/fieldsApi";
import { CONSENT_WAYS, NEW_PERSON_AS_IDEAS, NEW_PERSON_MESSAGES, NEW_PERSON_NOTES } from "@/lib/audience/newPerson";
import type { HelpBodyProps } from "@/lib/help/pages";
import { HISTORY_LINE } from "@/components/admin/settings/historyWords";
import { isSettingsHistoryEnabled } from "@/lib/settings/flags";
import { ideaWord, peopleArea } from "@/lib/nav/terms";
import { isIdeasEnabled, isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { isViewsEnabled } from "@/lib/views/flags";
import { VIEW_MESSAGES } from "@/lib/views/words";
import { isListsEnabled } from "@/lib/lists/flags";
import { isKeepAllEnabled, isPasteEnabled } from "@/lib/crm/paste/flags";
import { addFieldWarning, MATCH_WORDS } from "@/lib/audience/fieldMatch";
import { isVoiceInsightsEnabled } from "@/lib/voiceInsights/flags";
import { fromVoiceChat, SUM_UP_LABEL, SUM_UP_MESSAGES, SUMMED_UP_NOTE } from "@/lib/voiceInsights/words";
import { isConsentCheckEnabled, isConsentRecordEnabled, isConsentWordingEnabled } from "@/lib/consent/flags";
import { FIRM_WORDS } from "@/lib/audience/firmWords";
import { CONSENT_WORDS, WORDING_WORDS } from "@/lib/consent/words";

/**
 * Shown only while AUDIENCE_ONE_VIEW_ENABLED is on (src/lib/help/pages.ts). With People on
 * (NEXT_PUBLIC_NAV_PEOPLE_ENABLED) the area is People, as the sidebar says; the slug stays. The
 * fields sections show while AUDIENCE_FIELDS_ENABLED is on, and the filters section while
 * AUDIENCE_FIELD_FILTERS_ENABLED is too. Adding someone by hand shows while
 * AUDIENCE_ADD_PERSON_ENABLED is on, and the timeline while AUDIENCE_TIMELINE_ENABLED is. Vizzy
 * and their fields shows while AUDIENCE_VIZZY_FIELDS_ENABLED is on, with "Vizzy can read this field"
 * for text fields while AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED is too, Vizzy reading Companies fields
 * while VIZZY_COMPANY_FIELDS_ENABLED is (`vizzyCompanies`), and Vizzy filling in New person
 * while AUDIENCE_VIZZY_ADD_PERSON_ENABLED is. In more than one launch shows while
 * LAUNCH_IDEAS_ENABLED is on. With ideas in the words (`ideaWords`, isIdeaWordsEnabled()) a launch
 * is called an idea, and the messages quoted are the ones the screens show then. Views on People
 * (filters, columns, sort and saved views) show while CRM_VIEWS_ENABLED is on (`views`). Adding
 * many at once points to Paste a list while RAISE_PASTE_ENABLED is on (`paste`). The Lists tab and a
 * person's place in lists show while LISTS_ENABLED is on (`lists`, piece E). Consent in one place,
 * the card that reads the record, its Proof and Withdraw for anyone, shows while
 * CONSENT_RECORD_ENABLED is on (`consentRecord`, piece F). With every send asking the record too
 * (`consentCheck`, CONSENT_CHECK_ENABLED, F2), Can email, Withdraw and agreeing again say what the
 * record now does. A person's firm on their page, and each
 * company's people linking to their pages, show while PERSON_FIRM_PANEL_ENABLED is on (`personFirm`).
 */
export default function YourAudienceHelp({
  people = isPeopleNameEnabled(),
  fields = isFieldsEnabled(),
  fieldFilters = isFieldFiltersEnabled(),
  addPerson = isAddPersonEnabled(),
  timeline = isTimelineEnabled(),
  vizzyFields = isVizzyFieldsEnabled(),
  vizzyTextFields = isVizzyTextFieldsEnabled(),
  vizzyCompanies = isVizzyCompanyFieldsEnabled(),
  vizzyAddPerson = isVizzyAddPersonEnabled(),
  ideas = isIdeasEnabled(),
  ideaWords = isIdeaWordsEnabled(),
  views = isViewsEnabled(),
  settingsHistory = isSettingsHistoryEnabled(),
  paste = isPasteEnabled(),
  lists = isListsEnabled(),
  pasteKeepAll = isKeepAllEnabled(),
  consentRecord = isConsentRecordEnabled(),
  personFirm = isPersonFirmPanelEnabled(),
  consentCheck = isConsentCheckEnabled(),
  consentWording = isConsentWordingEnabled(),
}: HelpBodyProps = {}) {
  const area = peopleArea(people);
  const live = consentRecord && consentCheck;
  const w = ideaWord(ideaWords);
  // Text fields Vizzy may read need Vizzy's fields, which need fields.
  const vizzyText = fields && vizzyFields && vizzyTextFields;
  // Companies fields Vizzy may read need Vizzy's fields too.
  const vizzyFirms = fields && vizzyFields && vizzyCompanies;
  // Vizzy's New person drafts need New person.
  const vizzyAdds = addPerson && vizzyAddPerson;
  // Views need fields (CRM_VIEWS_ENABLED needs AUDIENCE_FIELDS_ENABLED).
  const viewsOn = fields && views;
  return (
    <article>
      <H1>{people ? "People" : "Your audience"}</H1>
      <Lead>
        Everyone you know, in one list: people who joined {w.a}, people from your own site&apos;s sign-up box, and the
        users of your connected products. One row and one page per person, whatever brought them.
      </Lead>
      <Meta
        items={[
          "2 minutes",
          fields || addPerson
            ? `Anyone on your team; erasing, exporting${addPerson ? ", adding people" : ""}${fields ? " and changing fields" : ""} are for admins`
            : "Anyone on your team; erasing and exporting are for admins",
          "Whenever you need it",
        ]}
      />

      <BeforeAndUnlocks
        before={
          <>
            <li>
              {ideaWords ? "An" : "A"} <Open href="/help/launch-and-waitlist">{w.one}</Open> with sign-ups, or a{" "}
              <Open href="/help/connect-your-product">connected product</Open> that has sent its users
            </li>
          </>
        }
        unlocks={
          <>
            <li>Seeing how many people you have, and how many you can email</li>
            <li>One page for each person, with their {w.many} and their product together</li>
            <li>Erasing or exporting a person everywhere at once</li>
            {fields ? <li>Your own fields on people and companies, with every change kept</li> : null}
            {addPerson ? <li>Adding someone you met by hand, with how they agreed to hear from you</li> : null}
            {vizzyFields ? <li>Vizzy suggesting changes to someone&apos;s fields, which an admin confirms</li> : null}
            {viewsOn ? <li>Views of the people you need, with your own filters, columns and sort, kept for your team or for you</li> : null}
          </>
        }
      />

      <H2 id="list">The People list</H2>
      <Steps>
        <li>
          Open <Open href="/admin/crm">{area}</Open>. {people ? "Its" : "The"} <strong>People</strong> tab lists everyone,
          most recently active first, with the total at the bottom.
        </li>
        {fieldFilters ? (
          <li>
            Pick who to show at the top: <strong>Everyone</strong>, or one {w.one}, product or stage from the{" "}
            <strong>{w.One}</strong>, <strong>Product</strong> and <strong>Stage</strong> menus. Stages are{" "}
            <strong>New</strong>, <strong>Onboarding</strong>, <strong>Stuck</strong>, <strong>Activated</strong> and{" "}
            <strong>Quiet</strong>.
          </li>
        ) : (
          <li>
            Pick a group at the top: <strong>Everyone</strong>, one of your {w.many}, <strong>From your site</strong>, or one
            of your products. A product also shows its stages: <strong>New</strong>, <strong>Onboarding</strong>,{" "}
            <strong>Stuck</strong>, <strong>Activated</strong> and <strong>Quiet</strong>.
          </li>
        )}
        {ideas ? (
          <li>
            Press <strong>In more than one {w.one}</strong> to see everyone on two or more of your {w.many}, and how many
            there are. {w.Many} marked <Open href="/help/launch-and-waitlist#idea">Just a list</Open> don&apos;t count.
          </li>
        ) : null}
        <li>
          {fieldFilters ? "Press" : "Tick"} <strong>Only people we can email</strong> to leave out anyone who unsubscribed,
          bounced or never gave consent.
          {consentRecord && consentCheck
            ? " This filter and its count still go by where they came from, so they can differ from Can email, which asks the consent record as every send does."
            : null}
        </li>
        <li>Or search everyone by name, email or domain.</li>
      </Steps>
      <P>
        The same email address is the same person, so someone who joined your waitlist and then signed up to your product
        is one row. Someone who only gave a phone number is a person of their own. A sign-up from your own site joins the
        list once they confirm their email.
      </P>
      {lists ? (
        <P>
          Beside People, the <strong>Lists</strong> tab keeps people or companies in a process, each list with its own stages and
          fields, as a table or a board. Tick people here to add them to a list. See{" "}
          <Open href="/help/lists-and-boards">Lists and boards</Open>.
        </P>
      ) : null}

      {fieldFilters ? (
        <>
          <H2 id="filters">Filter by a field or a group</H2>
          <Steps>
            <li>
              On the People list, open the menu named after one of <Open href="/help/your-audience#fields">your fields</Open>.
              Select, multi select, status and checkbox fields each have one, and its counts load when it opens.
            </li>
            <li>
              Pick a value. The list shows everyone with it, and the line above says how many. A multi select finds everyone who
              has that option among theirs; a checkbox finds everyone ticked.
            </li>
            <li>Press the filter to clear it. One filter applies at a time, with or without Only people we can email.</li>
          </Steps>
          <P>
            To see everyone in one of your product&apos;s groups, such as a workspace, open someone in it and press{" "}
            <strong>Everyone in this group</strong> under <strong>Product groups</strong>.
          </P>
          <P>
            An archived field or option leaves the menus, and the people who had it keep it: bring it back and its filter returns.
          </P>
        </>
      ) : null}

      {viewsOn ? (
        <>
          <H2 id="views">Views: filters, columns and sort</H2>
          <Steps>
            <li>
              On the People list press <strong>Add filter</strong>. The list becomes a view, starting from what it showed: Everyone, or the{" "}
              {w.one}, product or stage you picked.
            </li>
            <li>
              Pick one of <Open href="/help/your-audience#fields">your fields</Open>, or <strong>{w.One}</strong>,{" "}
              <strong>How they joined</strong>,{ideas ? <> <strong>In more than one {w.one}</strong>,</> : null} <strong>Product</strong>,{" "}
              <strong>Stage</strong>, <strong>Quiet</strong>, <strong>Can email</strong>, <strong>Last active</strong>, <strong>First seen</strong>{" "}
              or <strong>Email domain</strong>. Then pick how to compare, such as <strong>is any of</strong> or <strong>in the last</strong>, and a
              value. The count updates as each filter is complete.
            </li>
            <li>
              At the top of the filters, pick <strong>All of these</strong> or <strong>Any of these</strong>.
            </li>
            <li>
              <strong>Columns</strong> picks up to 10 columns, Person always first. Drag a column, or use its arrows, to move it.{" "}
              <strong>Sort</strong> sorts by any column with an order, such as an amount or a date. Click a column&apos;s name to sort by it too.
            </li>
            <li>
              Search inside the view by name, email or domain with its own search box. The search box is never saved. Press{" "}
              <strong>Views</strong>, then <strong>Everyone</strong>, to go back to the list.
            </li>
          </Steps>
          <P>
            Email, phone and link fields can only be filtered by whether they are empty. Days are counted in your brand&apos;s time zone, or UTC
            when none is set. A filter starts working once it has a value: a new one changes nothing until you pick it.
          </P>
          <P>
            A view with All of these starts from the smallest of its groups, such as {w.a}, a product, a stage or an option of a field. A group
            of 5,000 people or fewer is checked in full. A bigger group is checked for its 5,000 most recently active people, and with no such
            group (only a date filter, say, or Any of these) the view checks your 5,000 most recently active people. Words in its search box
            check the 5,000 most recently active people the search finds. Each time, the view says so and how many people there are in all.
            Load more shows the next 50 people who match.
          </P>

          <H2 id="saved-views">Saved views</H2>
          <Steps>
            <li>
              Press <strong>Save view</strong>, type a name, and pick who can use it: <strong>Everyone on the team</strong> or{" "}
              <strong>Only me</strong>.
            </li>
            <li>
              It joins the <strong>Views</strong> menu, under <strong>Team views</strong> or <strong>Only me</strong>, and has its own link to
              share with your team.
            </li>
            <li>
              To change one, open it from Views, change it and press <strong>Save changes</strong>. The menu beside its name renames it, saves it
              as a new view, archives a team view or deletes one of your own.
            </li>
          </Steps>
          <P>
            Only admins save, change and archive team views; anyone can save their own, and can press <strong>Save as my view</strong> on a
            team view to keep a copy to change.{" "}
            {settingsHistory ? (
              <>
                Each change to a team view is kept in <Open href="/help/history-and-restore#team-views">History</Open>, where an admin puts one
                view back as it was. Your own views are never in it.
              </>
            ) : (
              "Each change to a team view is kept in the settings history."
            )}{" "}
            An archived team view is kept too: an admin brings it back from <strong>Archived team views</strong> in Views. Your own views are
            seen by nobody else, and deleting one removes it for good. A brand keeps up to 50 team views in use and 200 in
            all, and each person up to 50 of their own.
          </P>
          <P>
            A saved view keeps its filters, columns and sort, never words you typed: a filter on a text field&apos;s words or on the email domain
            works while you look and is marked <strong>Typed words</strong> until you remove it to save. A team member in a filter is kept by
            who they are; someone who has left the team shows as Former team member. If a field a view uses is archived, its filter is
            marked <strong>Archived</strong> and ignored until the field is brought back. Its column is marked Archived in Columns: untick it
            to make room for another.
          </P>
          <P>
            Ask Vizzy how many people are in a saved view, for example &quot;how many people are in Wholesale, ordered lately?&quot;. Vizzy
            reads your team&apos;s views and your own, counts up to 3 at a time, and never makes or changes one. A view that uses a field Vizzy
            can&apos;t read (email, phone, link, team member, or a text field nobody let it read) gets no count.
          </P>
        </>
      ) : null}

      {addPerson ? (
        <>
          <H2 id="add">Add someone by hand</H2>
          <Steps>
            <li>
              On the People list press <strong>New person</strong>, or pick <strong>New person</strong> under Create in the search box
              (⌘K). Only admins can.
            </li>
            <li>
              Type their email, or leave it empty and type a phone number, then their name. A work address shows the company it
              matches.{fields ? " Fill in any of your own fields; More of your fields shows the rest." : ""}
            </li>
            <li>
              Under <strong>Marketing emails</strong>, leave <strong>Not yet</strong>, or pick <strong>They agreed</strong> and say how:{" "}
              {CONSENT_WAYS.map((w, i) => (
                <span key={w.how}>
                  {i ? (i === CONSENT_WAYS.length - 1 ? " or " : ", ") : null}
                  <strong>{w.label}</strong>
                </span>
              ))}
              . Other needs a short note. Your name and the time are saved with it. Joining a list never counts as agreeing.
            </li>
            <li>
              Press <strong>Add person</strong>. Their page opens. If their email or phone is already in People, you go to that person
              instead and nothing is added.
            </li>
          </Steps>
          {paste ? (
            <P>
              To add many at once, use <Open href="/help/paste-a-list">Paste a list</Open>.
            </P>
          ) : null}
          {live ? (
            <P>
              How they agreed is on their page, under <Open href="/help/your-audience#consent">Consent</Open>. An admin can press{" "}
              <strong>Record that they agreed</strong> there later, or <strong>Withdraw</strong> from a marketing row&apos;s proof,
              which stops all of your marketing email to them.
            </P>
          ) : consentRecord ? (
            <P>
              How they agreed is on their page, under <Open href="/help/your-audience#consent">Consent</Open>. An admin can press{" "}
              <strong>Record that they agreed</strong> there later, or <strong>Withdraw</strong> from a marketing row&apos;s proof. A
              Withdraw works as it always has: what your team recorded no longer lets them be emailed, and whatever they agreed to on{" "}
              {w.a} or in your product still stands.
            </P>
          ) : (
            <>
              <P>
                On the page of someone added by hand, <strong>Consent, in one place</strong> says who added them and whether they agreed. An
                admin can press <strong>Record that they agreed</strong> later. Consent for people from {w.a} or your product comes from
                there, not from here.
              </P>
              <P>
                If they change their mind, an admin presses <strong>Withdraw</strong> there, adds a note if they like, and presses{" "}
                <strong>Withdraw</strong> again. It is saved with their name and the time, the person can no longer be emailed from what your
                team recorded, and Marketing emails says Withdrawn. If they also joined {w.a} or use your product, whatever they agreed
                to there still stands, so they may still get emails from there. To record that they agreed again later, press{" "}
                <strong>Record that they agreed</strong>, as the first time. Everyone else on your team sees where it stands but can&apos;t
                change it.
              </P>
            </>
          )}
          <P>
            For someone added by hand, can email means your team recorded that they agreed. Nothing is sent to them yet: journeys and
            broadcasts reach people added by hand once lists come. They stay in People whatever happens to their {w.many} or products,
            keep the name you typed, and are exported and erased like anyone else.
          </P>
          <P>
            Someone added with only a phone is their own person, and can&apos;t be emailed even if they agreed. If they later sign up
            with an email, that sign-up becomes a separate person. People added by hand count towards your plan&apos;s people; near or over the limit the form says so and still adds
            them.
          </P>
          {vizzyAdds ? (
            <P>
              Or ask Vizzy, for example &quot;Add Sam Okoro, sam@example.com, on the Pro plan&quot;. It fills in the form for you: open
              it from the card in the chat or from <Open href="/help/review-and-approvals#what">Review</Open>, check it, say how they
              agreed yourself, and press <strong>Add person</strong>. Vizzy never records that someone agreed, and nobody is added until
              you confirm. What was typed is removed once you add them or press <strong>Dismiss Vizzy&apos;s draft</strong>, or after 7
              days. Only admins can ask Vizzy to add someone.
            </P>
          ) : null}
        </>
      ) : null}

      <H2 id="person">One person&apos;s page</H2>
      <P>Click a row to open everything about them:</P>
      <UL>
        <li>
          <strong>{w.Many}</strong>: each {w.one} they joined, whether they confirmed, their referrals, their invite and their
          waitlist journey.
        </li>
        <li>
          Each <strong>product</strong> they use: their steps, journeys, emails and story, as on{" "}
          <Open href="/help/people">one person&apos;s view</Open>.
        </li>
        {consentRecord ? (
          <li>
            <strong>Emails from your {w.many}</strong>, and <strong>Consent</strong>: a row for each place they agreed to or were asked
            about, each with <Open href="/help/your-audience#consent">its proof</Open>.
          </li>
        ) : (
          <li>
            <strong>Emails from your {w.many}</strong>, and <strong>Consent, in one place</strong>: whether you can email
            them and why not.
          </li>
        )}
        {timeline ? (
          <li>
            Their <Open href="/help/your-audience#timeline">timeline</Open>, beside the rest.
          </li>
        ) : null}
        {vizzyFields ? (
          <li>
            <strong>Vizzy suggests</strong>: changes to <Open href="/help/your-audience#vizzy">their fields</Open> that Vizzy suggested,
            while one is waiting.
          </li>
        ) : null}
        {fields && personFirm ? (
          <li>
            <strong>Firm</strong> and its name, for someone linked to a company: its{" "}
            <Open href="/help/your-audience#company-fields">company fields</Open>, which an admin edits right there, the names of
            others at the firm, each linking to their page, and <strong>{FIRM_WORDS.open}</strong> to see it in Companies.
          </li>
        ) : null}
      </UL>

      {consentRecord ? (
        <>
          <H2 id="consent">Consent</H2>
          <P>
            The <strong>Consent</strong> card on a person&apos;s page keeps what they agreed to and every change since, as proof. It has
            one row for each purpose and place: marketing email for each {w.one} they joined, marketing email for all of your brand,
            product email for each product they use, and transactional email (sign-in links, receipts, confirmations), which always
            goes. Each row says the last change recorded for that place and when: Agreed, Not yet, Not confirmed, Withdrawn or Your
            app says no. Unsubscribes and spam reports are listed under the rows, as they happened.
          </P>
          <UL>
            <li>
              Press <strong>Proof</strong> on a row to see who, when, how and where they agreed, the words they saw when YouGrow kept
              them, and every change since. Nothing is deleted when they change their mind: each change is added.
            </li>
            {consentWording ? (
              <li>
                Under <strong>What they were shown</strong>, the Proof gives the exact words of the version they saw and when that
                version came in, from <Open href="/help/email-sending#what-people-agree-to">What people agree to</Open>. Someone who
                signed up on your own form has <strong>{WORDING_WORDS.ownForm}</strong> too: the words your form named by version, or
                &quot;{WORDING_WORDS.ownFormNotSent}&quot; A ticked offers box is its own row, All of your brand.
              </li>
            ) : null}
            {live ? (
              <>
                <li>
                  An admin can press <strong>Record that they agreed</strong> for anyone, pick how and add a note. It is saved on their
                  record with their name and the time, and from then on your marketing email can reach them.
                </li>
                <li>
                  If they unsubscribed from everything themselves, the card says when and asks you to tick{" "}
                  <strong>{CONSENT_WORDS.overrideStopBox}</strong> first. Record it only when they did.
                </li>
                <li>
                  To stop their marketing email, an admin opens a marketing row&apos;s <strong>Proof</strong>, presses{" "}
                  <strong>Withdraw</strong>, adds a note if they like, and presses <strong>Withdraw</strong> again. Product emails keep
                  going: they carry useful information about using the product.
                </li>
                <li>
                  One unsubscribe from everything, or a spam report, stops all of your marketing and product email to them. If they
                  confirm one {w.one} again later, only that {w.one} is on again.
                </li>
              </>
            ) : (
              <>
                <li>
                  An admin can press <strong>Record that they agreed</strong> for anyone, pick how and add a note. It is saved on their
                  record with their name and the time, and it doesn&apos;t change who gets emails yet. If they unsubscribed from
                  everything themselves, the card says when and asks you to tick <strong>{CONSENT_WORDS.overrideStopBox}</strong> first.
                </li>
                <li>
                  For someone added by hand, an admin can still withdraw what your team recorded: open a marketing row&apos;s{" "}
                  <strong>Proof</strong> and press <strong>Withdraw</strong>, as before. Whatever they agreed to on {w.a} or in your product
                  still stands, so they may still get emails from there.
                </li>
              </>
            )}
            <li>Everyone on your team sees the card and its proof. Vizzy can read where it stands, but can&apos;t record or withdraw.</li>
          </UL>
          {live ? (
            <P>
              Every email asks this record before it goes, and the page&apos;s Can email says what it answers: yes, some emails only, or
              why not. An email it stops is skipped, and the skip keeps its reason. Their export has the record and every change, and
              erasing them removes both; their unsubscribe keeps holding, without their address.
            </P>
          ) : (
            <P>
              Who gets each email doesn&apos;t change yet: sends still check what they always have, and the page&apos;s Can email says
              what they do. Their export has the record and every change, and erasing them removes both; their unsubscribe keeps
              holding, without their address.
            </P>
          )}
          <Messages rows={[[CONSENT_WORDS.loadFailed, "Close it and press Proof again. If it keeps happening, reload the page."]]} />
        </>
      ) : null}

      {timeline ? (
        <>
          <H2 id="timeline">The timeline</H2>
          <P>A person&apos;s page shows what happened to them, newest first. Press <strong>Show older</strong> for more.</P>
          <UL>
            <li>joining {w.a}&apos;s waitlist, and leaving it;</li>
            <li>starting to use one of your products, moving from one stage to another in it, going quiet and coming back;</li>
            <li>the emails your {w.many} sent them, and what they did with them;</li>
            <li>a voice chat on a sign-up page, which an admin can read;</li>
            {consentRecord ? (
              <li>every change to their consent: agreeing, confirming again, unsubscribing, a spam report and an admin&apos;s Withdraw;</li>
            ) : null}
            {addPerson ? <li>{consentRecord ? "being added by hand;" : "being added by hand, agreeing to marketing emails, and withdrawing;"}</li> : null}
            {fields ? <li>each change to your own fields, with who made it and the values before and after;</li> : null}
            {vizzyFields || vizzyAdds ? <li>what Vizzy suggested, and what came of it.</li> : null}
          </UL>
          <P>
            Moves are recorded from the day the timeline was turned on in your copy of YouGrow; nothing from before then is added.
            What they did inside a product stays in that product&apos;s part of their page. Anyone on your team can read the
            timeline. It is in their export, and erasing them removes it; erasing them from one product removes that
            product&apos;s moves.
          </P>
        </>
      ) : null}

      {fields ? (
        <>
          <H2 id="fields">Your own fields</H2>
          <Steps>
            <li>
              Open <Open href="/admin/account/data-model">Settings, then Data model</Open>. <strong>People</strong> is picked; pick{" "}
              <strong>Companies</strong> for <Open href="/help/your-audience#company-fields">company fields</Open>.
            </li>
            <li>
              In <strong>Add field</strong>, type a name and pick a type: text, number, currency, date, checkbox, select, multi select,
              status, email, phone, link or team member. A type is fixed once the field is made. Select, multi select and status need
              their options, one per line, and currency needs its code, such as GBP.
            </li>
            <li>
              Press <strong>Add field</strong>. It shows on every person&apos;s page under <strong>Fields</strong>, where an admin presses{" "}
              <strong>Edit</strong> beside it to set a value. A team member field lists the people on your team.
            </li>
          </Steps>
          {pasteKeepAll ? (
            <P>
              Before a field is made, Add field checks it against the fields you have. A name like one of them shows &quot;
              {addFieldWarning({ label: "HQ city", object: "company" })}&quot; with why, and{" "}
              <strong>{MATCH_WORDS.keepExisting("HQ city")}</strong> opens that field instead, or{" "}
              <strong>{MATCH_WORDS.createAnyway("Headquarters")}</strong> makes the new one. A name already in use offers only Use: &quot;
              {MATCH_WORDS.sameNameHint}&quot; Under <strong>{MATCH_WORDS.lookalikesTitle}</strong>,
              Data model lists pairs you already have that look like the same thing: &quot;{MATCH_WORDS.lookalikesLead}&quot;
            </P>
          ) : null}
          <P>
            To rename a field, add or archive an option, or change its type, press <strong>Edit</strong> beside it in Data model.
            Changing the type makes a new field with the same name and archives the old one with its values.{" "}
            <strong>Archive field</strong> hides a field and keeps every value on each person; <strong>Bring back</strong> under{" "}
            <strong>Archived</strong> returns it, values and all. Nothing is ever deleted.
          </P>
          {vizzyText ? (
            <P>
              For a text field on People, such as a job title{vizzyFirms ? ", or on Companies, such as a firm's thesis" : ""}, an admin can tick{" "}
              <strong>Vizzy can read this field</strong> in{" "}
              <strong>Add field</strong> or under <strong>Edit</strong>, so <Open href="/help/your-audience#vizzy">Vizzy</Open> reads
              it and can suggest values. It starts unticked when added here{pasteKeepAll ? " (a pasted list's new text field may start ticked, and its sheet has a box to change that before Add)" : ""}, and
              beside it Data model says: &quot;{VIZZY_READS_HINT}&quot; The{" "}
              <strong>Vizzy reads</strong> column shows every field Vizzy can read. Bring back and restoring an older
              list never tick it again; an admin ticks it again if it should be.
            </P>
          ) : null}
          {settingsHistory ? (
            <P>
              <strong>Changes</strong> lists the latest changes to the list, with who made it and when. Someone who has left your team
              shows as Former team member. Under it, &quot;{HISTORY_LINE.link}&quot; opens{" "}
              <Open href="/help/history-and-restore">History</Open>, where an admin previews and restores an older list.
            </P>
          ) : (
            <P>
              <strong>Changes</strong> lists every change to the list, with who made it and when. Someone who has left your team shows as
              Former team member. Restoring an older list comes with settings history.
            </P>
          )}
          <P>Beside your own fields, a person&apos;s page shows fields from elsewhere, read only, each with where it comes from:</P>
          <UL>
            <li>their answers to {w.a}&apos;s sign-up questions, labelled with the {w.one};</li>
            <li>each product&apos;s stage for them, and the traits and facts your product sends;</li>
            <li>their company&apos;s size, from company enrichment;</li>
            <li>
              a voice chat on a sign-up page: when it happened and on which {w.one}. An admin can press{" "}
              <strong>Read the conversation</strong> to read what was said.
            </li>
          </UL>
          {isVoiceInsightsEnabled() ? (
            <>
              <P>
                Where {w.a} reads its voice chats with AI (see{" "}
                <Open href="/help/launch-and-waitlist#voice-insights">Read voice chats with AI</Open>), admins also see AI&apos;s
                summary of each chat in the person&apos;s own words, and the {w.own} topics that came up, under &quot;
                {SUMMED_UP_NOTE}&quot;{timeline ? " The timeline's voice chat entry shows the same summary to admins." : ""} Members see
                that a chat happened and on which {w.one}, as with the conversation. The summary is exported and erased with
                the sign-up.
              </P>
              <P>
                A chat AI hasn&apos;t summed up, because it waited past the brand&apos;s daily limit or AI couldn&apos;t read it
                after 3 tries, has <strong>{SUM_UP_LABEL}</strong> for admins. A chat saved before the {w.one} read chats with AI
                is never read.
              </P>
              <Messages
                rows={[
                  [SUM_UP_MESSAGES.not_reading, `Tick it in the ${w.own} settings, or leave the chat as it is.`],
                  [SUM_UP_MESSAGES.not_included, "Your plan decides it. See Plan and usage."],
                  [SUM_UP_MESSAGES.nothing_found, "Read the conversation instead: the person said too little for a summary."],
                  [SUM_UP_MESSAGES.failed, "Press it again in a minute."],
                ]}
              />
            </>
          ) : null}
          <P>
            Admins change fields and values; everyone else on your team can read them. A person&apos;s export lists their values with
            each field&apos;s name, archived ones marked, and erasing them removes their values and every change. A list holds up to 100
            fields in use, 300 in all, and 50 options a field.
          </P>
          <P>
            Values stay when someone leaves every {w.one} and product: they drop out of Everyone and your filters, search still finds
            them, and their filters come back if they return. Erasing them, or erasing them from the only product they came from,
            removes the values too.
          </P>
          <P>
            When someone changes their email in your product, or someone who used your product with no email adds one, their values
            go with them to the person with that email. Where that person already has a value for a field, it is kept, and the
            earlier one stays on the record they left. If their old email is still someone in People (a sign-up, someone added by
            hand, or another product user), the values stay with that person.
            {timeline ? " Their timeline says which values came with them." : ""}
          </P>

          <H2 id="company-fields">Company fields</H2>
          <P>
            Pick <strong>Companies</strong> in Data model to add fields to companies, the same way. Open a company from the{" "}
            <strong>Companies</strong> tab in <Open href="/admin/crm">{area}</Open> to see and edit them under{" "}
            <strong>Company fields</strong>. A company&apos;s values go when its last person is erased.
            {personFirm ? (
              <> Each person&apos;s page shows their company&apos;s fields too, and in Companies each of its people links to their page.</>
            ) : null}
          </P>
        </>
      ) : null}

      {vizzyFields ? (
        <>
          <H2 id="vizzy">Vizzy and their fields</H2>
          <P>
            On a person&apos;s page, press <strong>Ask Vizzy</strong> (or ⌘J) and ask about their fields: what they say, what looks
            out of date, or what a field should be.
          </P>
          <UL>
            {vizzyText ? (
              <li>
                Vizzy reads your select, multi select, status, checkbox, number, currency and date fields, and text fields an admin
                ticked <strong>Vizzy can read this field</strong> in <Open href="/help/your-audience#fields">Data model</Open>. It
                never sees other text fields, or email, phone, link or team member fields, whatever is ticked, or the person&apos;s
                name or address: they are taken out of any text it reads, and it reads at most 500 characters of each value.
              </li>
            ) : (
              <li>
                Vizzy reads only your select, multi select, status, checkbox, number, currency and date fields. It never sees text,
                email, phone, link or team member fields, or the person&apos;s name or address.
              </li>
            )}
            <li>It works for anyone in People, including people who only joined {w.a} or were added by hand.</li>
            {vizzyFirms ? (
              <li>
                Vizzy reads your Companies fields by the same rules. Ask about one company by its name or web address, or which
                companies match, for example &quot;Which investors back Seed in Fintech?&quot; It says how many match and names up to 50,
                among the first 1,000 companies, and says when you have more. It only reads them and never changes a company. It is
                told how many people are linked to a company, never who they are: a firm&apos;s text it reads has email addresses,
                phone numbers and the names of the people linked to that firm taken out, so tick only text about the firm itself.
              </li>
            ) : null}
          </UL>
          <Steps>
            <li>Ask Vizzy, for example &quot;Suggest a status for them&quot;. It reads their fields and saves a suggestion.</li>
            <li>
              The suggestion shows under <strong>Vizzy suggests</strong> on their page and in{" "}
              <Open href="/help/review-and-approvals#what">Review</Open>: each change from what to what, and why.
            </li>
            <li>
              An admin presses <strong>Confirm</strong> to make the change, or <strong>Dismiss</strong>. Nothing changes until then.
            </li>
            <li>
              Changed your mind? Press <strong>Undo</strong> within 7 days to put the earlier values back.
            </li>
          </Steps>
          <P>
            If someone changed one of its fields since Vizzy made it
            {vizzyText ? ", or an admin unticked Vizzy can read this field for one of them," : ","} confirming sets the suggestion aside
            and changes nothing. A newer
            suggestion for a field replaces the one waiting, and one nobody decides is set aside after 30 days. Only admins can ask
            Vizzy for a suggestion, or confirm, dismiss or undo one; everyone else on your team can read them. Suggestions are in the
            person&apos;s export and go when they are erased.{timeline ? " Each one shows on their timeline once, with what came of it." : ""}
          </P>
          {vizzyAdds ? (
            <P>
              Vizzy can also fill in New person for someone you tell it about; you confirm it and record how they agreed yourself (
              <Open href="/help/your-audience#add">Add someone by hand</Open>).
            </P>
          ) : null}
          {isVoiceInsightsEnabled() ? (
            <P>
              Where {w.a} reads its voice chats with AI (
              <Open href="/help/launch-and-waitlist#voice-insights">Read voice chats with AI</Open>), a value someone states for one of
              the fields Vizzy reads, such as &quot;I grow herbs on my balcony&quot;, becomes a suggestion the same way. It is marked
              &quot;{fromVoiceChat("Spring sale")}&quot;, with your {w.own} name, and never quotes what they said, since everyone on
              your team can read suggestions. Only their own words count: nothing the voice agent said becomes a value, a number they
              said with a comma is left out, and so are currency fields. Nothing from the chat goes into Vizzy&apos;s chat.
            </P>
          ) : null}
        </>
      ) : null}

      <H2 id="stages">How stages are read</H2>
      <P>
        Each product puts its users in a stage with three clocks: New for the first 2 days, Stuck after 7 days on one step,
        Quiet after 14 days without using the product. Change them for one product on its <strong>Settings</strong> tab,
        under <strong>How we read stages</strong>, in{" "}
        <Open href="/admin/products">Products</Open>. Stages move on the next check, within a few minutes.
      </P>

      <H2 id="erase">Export or erase someone</H2>
      <P>
        On their page, an admin can press <strong>Export their data</strong> for a file of everything held about them, or{" "}
        <strong>Erase everywhere</strong>. Erasing deletes their sign-ups on every {w.one}, their user record in every
        product, their journeys{lists ? ", their place in every list" : ""} and their email history. Their unsubscribe keeps working, without their address. It
        can&apos;t be undone.
      </P>
      <P>
        To remove them from one product only, press <strong>Erase from this product</strong> in that product&apos;s part
        of their page. Their {w.many} stay.
      </P>

      <H2 id="check">Check it worked</H2>
      <Checks>
        <li>
          Someone who signed up to {w.a} appears in People, under that {w.one}.
        </li>
        <li>The same email sent by your product shows on the same row, with the product beside the {w.one}.</li>
        {addPerson ? <li>Someone you add by hand shows in People marked Added by hand, and adding them again opens their page.</li> : null}
        {timeline ? <li>After a stage moves in your product, the person&apos;s timeline shows the move.</li> : null}
      </Checks>

      <H2 id="messages">If you see this</H2>
      <Messages
        rows={[
          ["Nobody in this group yet.", "Pick another group, or wait for people to sign up or for your product to send them."],
          [
            "New has to end before Stuck starts: make New fewer days than Stuck.",
            "On How we read stages, make New a smaller number of days than Stuck, then save.",
          ],
          [
            "Erasing them everywhere. It finishes within a few minutes; then this page finds nobody.",
            "Nothing to fix. The erase runs in the background; reload the page in a few minutes.",
          ],
          ...(fields
            ? ([
                [FIELD_MESSAGES.fields_changed, "Reload the page, then make your change again on top of theirs."],
                [FIELD_MESSAGES.field_list_full, "Archive fields you no longer use, or a field with fewer options. Archived fields and options still count towards the total."],
                [FIELD_MESSAGES.not_on_team, "They left your team, so pick someone who is, or Nobody."],
                [FIELD_MESSAGES.archived_field, "Someone archived the field while you were editing. Reload the page; Bring back returns it."],
              ] as Array<[string, string]>)
            : []),
          ...(addPerson
            ? ([
                [NEW_PERSON_MESSAGES.email_or_phone, "Type an email address, or a phone number for someone with no email."],
                [NEW_PERSON_MESSAGES.note_needed, "With Other picked, say in a few words how they agreed."],
                // With the consent record on, an admin records and withdraws for anyone, so neither refusal shows.
                ...(consentRecord
                  ? []
                  : ([
                      [
                        ideaWords ? NEW_PERSON_AS_IDEAS.consent_elsewhere : NEW_PERSON_MESSAGES.consent_elsewhere,
                        `Nothing to fix. Their consent shows under Consent, in one place, from their ${w.one} or product.`,
                      ],
                    ] as Array<[string, string]>)),
                [NEW_PERSON_MESSAGES.fields_not_saved, "Open their page and set the values in Fields."],
                ...(consentRecord ? [] : ([[NEW_PERSON_MESSAGES.nothing_to_withdraw, "Nothing to fix. Someone may have withdrawn it already; reload the page."]] as Array<[string, string]>)),
                [ideaWords ? NEW_PERSON_AS_IDEAS.withdrawElsewhere : NEW_PERSON_NOTES.withdrawElsewhere, "To stop those too, they unsubscribe from any email: that stops all of your marketing email to their address."],
                [NEW_PERSON_NOTES.nothingSent, "Nothing to fix. People added by hand get emails once lists reach them."],
                ...(vizzyAdds
                  ? ([
                      [NEW_PERSON_NOTES.fromVizzy, "Check each box, pick how they agreed, then press Add person, or dismiss the draft."],
                      [NEW_PERSON_MESSAGES.draft_gone, "Nothing to fix. Add them yourself with New person, or ask Vizzy again."],
                    ] as Array<[string, string]>)
                  : []),
                ["You can still add people.", "Nothing to fix now. See Plan and usage for your plan's people."],
              ] as Array<[string, string]>)
            : []),
          ...(viewsOn
            ? ([
                [VIEW_MESSAGES.capped, "Nothing to fix. To check everyone, start the view from a smaller group with All of these, such as an option of one of your fields."],
                [VIEW_MESSAGES.capped_group, "Nothing to fix. To check everyone in it, add a filter on a smaller group, such as an option of one of your fields, so the view starts there."],
                [VIEW_MESSAGES.capped_search, "Type more of the name, email or domain, so the search finds fewer people."],
                [VIEW_MESSAGES.typed_words, "Remove the filters marked Typed words, then save. You can still use them while you look."],
                [VIEW_MESSAGES.team_views_full, "Change a team view you no longer use, or archive one to make room. Archived views still count towards the 200."],
                [VIEW_MESSAGES.my_views_full, "Delete one of your own views you no longer use, then save."],
                [VIEW_MESSAGES.views_busy, "Wait a moment, then change the view again or reload the page."],
                [VIEW_MESSAGES.archived_field, "Bring the field back in Data model to use the filter again, or remove the filter."],
                [VIEW_MESSAGES.archived_option, "Bring the option back in Data model, or take it out of the filter."],
                [VIEW_MESSAGES.admins_only, "Save it with Only me as your own view, or ask an admin to save it for the team."],
                [VIEW_MESSAGES.view_changed, "Open the view again from Views, then make your change on top of theirs."],
                [VIEW_MESSAGES.view_too_large, "Remove a filter, or some of the values in one, then save."],
                [VIEW_MESSAGES.views_changed, "Someone else saved a view at the same moment. Save again."],
                [VIEW_MESSAGES.archived_view, "An admin presses Bring back on the view, or opens Archived team views in Views. Until then it isn't in the Views menu."],
                [VIEW_MESSAGES.view_not_found, "The view was archived or deleted, or it is someone's own view. Open Views to pick one you can use."],
                [VIEW_MESSAGES.rate_limited, "Wait a minute, then change the view again. Each change runs it, so finish a filter before the next."],
                [VIEW_MESSAGES.sort_ignored, "Pick another sort under Sort, or bring the field back in Data model."],
                [VIEW_MESSAGES.invalid_name, "Type a shorter name, then save."],
                [VIEW_MESSAGES.invalid_view, "Remove the filters marked Archived or without a value, then save."],
              ] as Array<[string, string]>)
            : []),
          ...(timeline ? ([[TIMELINE_EMPTY, "Nothing to fix. Their timeline fills as things happen to them."]] as Array<[string, string]>) : []),
          ...(vizzyFields
            ? ([
                [
                  SUGGESTION_MESSAGES.stale,
                  "Nothing changed. Ask Vizzy again if a change still fits what their fields say now. If Vizzy can no longer read the field, set the value yourself under Fields.",
                ],
                [SUGGESTION_MESSAGES.edited_since, "Someone changed the field after the confirm. Set the value you want under Fields."],
                [SUGGESTION_MESSAGES.too_old, "Undo lasts 7 days after the confirm. Set the value you want under Fields."],
                [SUGGESTION_MESSAGES.changed, "Reload the page. Another admin confirmed or dismissed it first."],
                [SUGGESTION_NOTES.waiting, "Nothing to fix. An admin confirms or dismisses it, here or from Review."],
              ] as Array<[string, string]>)
            : []),
        ]}
      />

      <NextPage slug="your-audience" />
    </article>
  );
}
