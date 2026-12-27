"use client";

import { useCallback, useEffect, useState } from "react";
import { ClipboardPaste } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Contact } from "@/lib/types/contact";
import type { Company } from "@/lib/types/company";
import type { EngagedContact } from "@/lib/types/engagedContact";
import { ContactsView } from "./ContactsView";
import { CompaniesView } from "./CompaniesView";
import { EngagedView } from "./EngagedView";
import { ProductUsersView } from "./ProductUsersView";
import { PeopleList } from "../people/PeopleList";
import { AudienceList } from "../audience/AudienceList";
import { InvestorBoard, type BoardOpens } from "../investors/InvestorBoard";
import { ListsIndex } from "../lists/ListsIndex";
import { LIST_WORDS } from "@/lib/lists/words";
import { PASTE_WORDS } from "@/lib/crm/paste/words";
import { PasteListSheet, type ToolNext } from "./PasteListSheet";
import type { BoardChoice } from "@/lib/crm/paste/board";
import { withoutPaste } from "./pasteApi";
import { isCompanyId } from "@/lib/audience/paths";

const TABS = ["contacts", "product", "people", "companies", "engaged", "investors", "lists"] as const;
type Tab = (typeof TABS)[number];

const pill = (active: boolean) =>
  `rounded-md border px-3 py-1 ${
    active
      ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
      : "border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
  }`;

export function CrmClient({
  isAdmin,
  initialContacts,
  contactsCursor,
  initialCompanies,
  companiesCursor,
  initialEngaged = [],
  engagedCursor = null,
  initialQuery,
  initialLaunch = null,
  audience = null,
  initialTab,
  fields = false,
  fieldFilters = false,
  initialGroup = null,
  canAddPerson = false,
  newPerson = false,
  newPersonDraft = null,
  views = null,
  investors = null,
  canPaste = false,
  canFind = false,
  pasteKeepAll = false,
  pasteBatchId = null,
  lists = null,
  personFirm = false,
}: {
  isAdmin: boolean;
  initialContacts: Contact[];
  contactsCursor: string | null;
  initialCompanies: Company[];
  companiesCursor: string | null;
  initialEngaged?: EngagedContact[];
  engagedCursor?: string | null;
  /** The contacts search the page arrived with (?q=). */
  initialQuery?: string;
  /** Nav v2 phase 3: people from one launch (?launch=). */
  initialLaunch?: { id: string; name: string } | null;
  /**
   * Nav v2 phase 3: Audience is the one home for people — signups and product users.
   * `personView` (AUDIENCE_PERSON_VIEW): the fuller Product users list, whose rows open a person.
   */
  audience?: { productUsers: boolean; personView?: boolean; oneView?: boolean } | null;
  /** With the person view: the tab the page arrived on (?tab=). */
  initialTab?: string;
  /** Fields are on (AUDIENCE_FIELDS_ENABLED): company fields on each company. */
  fields?: boolean;
  /** Field filters are on (AUDIENCE_FIELD_FILTERS_ENABLED): a menu per filter and per field on People. */
  fieldFilters?: boolean;
  /** A product group the page arrived with (?group=), with its name. */
  initialGroup?: { tag: string; label: string } | null;
  /** An admin with New person on (AUDIENCE_ADD_PERSON_ENABLED): People has a New person button. */
  canAddPerson?: boolean;
  /** The page arrived from ⌘K's New person (?new=person). */
  newPerson?: boolean;
  /** The page arrived from a form Vizzy filled in (?draft=), by the draft's id. */
  newPersonDraft?: string | null;
  /** Views on People (CRM_VIEWS_ENABLED), and a saved view the page arrived with (?view=). */
  views?: { initialViewId: string | null } | null;
  /**
   * The investor or funding board (RAISE_PIPELINE_ENABLED, with the one People list), for a brand
   * set up for it: its tab's name, Investors or Funding. Null: no tab, and ?tab=investors lands on People.
   * `atFirms`: a person at each firm found is on (isFoundFirmsEnabled), for an admin who can paste.
   */
  investors?: { tab: string; board?: BoardChoice | null; atFirms?: boolean } | null;
  /**
   * An admin with Paste a list on (RAISE_PASTE_ENABLED): Paste a list beside the tabs, and Remove
   * company on a company with no people.
   */
  canPaste?: boolean;
  /** An admin with finding investors on (isFindInvestorsEnabled): the investor board offers it. */
  canFind?: boolean;
  /** Paste keeps every column (PASTE_KEEP_ALL_ENABLED). */
  pasteKeepAll?: boolean;
  /** The page arrived from Review or Vizzy's card on a waiting list (?paste=), by its id. */
  pasteBatchId?: string | null;
  /**
   * Lists and boards (LISTS_ENABLED, with the one People list): the Lists tab after Investors, and
   * whether New list offers Investors (the investor board is on here). Null: no tab, and ?tab=lists
   * lands on People.
   */
  lists?: { raiseOn: boolean; openNew?: boolean; draftId?: string | null } | null;
  /** PERSON_FIRM_PANEL_ENABLED: ?company= opens that company on Companies, and its people link to their pages. */
  personFirm?: boolean;
}) {
  /** AUDIENCE_ONE_VIEW_ENABLED: one People tab in place of Signups and Product users. */
  const oneView = Boolean(audience?.oneView);
  const personView = oneView || Boolean(audience?.personView && audience.productUsers);
  const first: Tab = oneView ? "people" : "contacts";
  const [picked, setPicked] = useState<Tab>(first);
  // With the person view the tab lives in the address bar (?tab=), so Back from a person's page
  // returns to the tab they were opened from. It is read from the router, not from the page's
  // props: Back restores the page as it was first rendered, with the address as it was left.
  const params = useSearchParams();
  const found = personView ? TABS.find((t) => t === (params.get("tab") ?? initialTab)) : undefined;
  // Links to the old tabs land on People; a link to a board this brand doesn't have lands on the first tab.
  const asked =
    (found === "investors" && !investors) || (found === "lists" && !lists) ? undefined : oneView && (found === "contacts" || found === "product") ? "people" : found;
  const tab: Tab = personView ? (asked ?? first) : picked;
  const setTab = (next: Tab) => {
    if (!personView) return setPicked(next);
    const url = new URL(window.location.href);
    if (next === first) url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    // `null`, not the router's own state object: that is how the router learns the new address.
    window.history.replaceState(null, "", url);
  };
  const router = useRouter();
  /**
   * Paste a list is open, on a waiting list (from ?paste=) or on an empty box, with Start from a
   * public list open when it was pressed on an empty board. `notice`: what to say over a list that
   * finding investors just made.
   */
  const [pasting, setPasting] = useState<{ batchId: string | null; openPublicList?: boolean; fromBoard?: boolean; notice?: string | null } | null>(
    canPaste && pasteBatchId ? { batchId: pasteBatchId } : null,
  );
  /**
   * `times` is bumped once a pasted list is added, so People and Companies load again. `firms` are the
   * ones on that list: the board stays as it is, with an open search for investors, and marks them.
   */
  const [{ times: added, firms: addedFirms }, setAdded] = useState<{ times: number; firms: readonly string[] }>({ times: 0, firms: [] });
  // Review's link or Vizzy's card while the page is already open.
  useEffect(() => {
    if (canPaste && pasteBatchId) setPasting({ batchId: pasteBatchId });
  }, [canPaste, pasteBatchId]);
  const closePaste = () => {
    // Drop ?paste=, keeping the tab, so the link can open the list again.
    if (pasting?.batchId && new URLSearchParams(window.location.search).has("paste")) {
      router.replace(withoutPaste(window.location.pathname, window.location.search));
    }
    setPasting(null);
  };
  const atFirms = canPaste && !!investors?.atFirms;
  /** What the board opens next, until it has. */
  const [opens, setOpens] = useState<BoardOpens | null>(null);
  const opened = useCallback(() => setOpens(null), []);
  // From a tool's page (?find=1): the search, once. Dropped from the address, so coming back doesn't open it again.
  const asksToFind = atFirms && canFind && tab === "investors" && params.get("find") === "1";
  useEffect(() => {
    if (!asksToFind) return;
    setOpens("find");
    // A moment later: on a page just loaded the router isn't listening yet, and it has to learn the new address too.
    const drop = setTimeout(() => {
      const url = new URL(window.location.href);
      url.searchParams.delete("find");
      window.history.replaceState(null, "", url);
    });
    return () => clearTimeout(drop);
  }, [asksToFind]);
  /** After adding firms a tool found: Companies, a person at each on the board, or an empty box for the people there, who go on the board. */
  const afterTool = (next: ToolNext) => {
    if (next === "paste") {
      closePaste();
      return setPasting({ batchId: null, fromBoard: true });
    }
    setPasting(null);
    if (next === "people") setOpens("people");
    const to: Tab = next === "people" ? "investors" : "companies";
    if (!personView) return setPicked(to);
    // One change of address for both the tab and ?paste=, so neither puts the other back.
    const { pathname, search } = window.location;
    const address = withoutPaste(pathname, search, to);
    if (address !== `${pathname}${search}`) router.replace(address);
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {oneView ? (
          <button className={pill(tab === "people")} onClick={() => setTab("people")}>
            People
          </button>
        ) : (
          <button className={pill(tab === "contacts")} onClick={() => setTab("contacts")}>
            {audience ? "Signups" : "Contacts"}
          </button>
        )}
        {audience?.productUsers && !oneView ? (
          <button className={pill(tab === "product")} onClick={() => setTab("product")}>
            Product users
          </button>
        ) : null}
        <button className={pill(tab === "companies")} onClick={() => setTab("companies")}>
          Companies
        </button>
        <button className={pill(tab === "engaged")} onClick={() => setTab("engaged")}>
          Engaged
        </button>
        {investors ? (
          <button className={pill(tab === "investors")} onClick={() => setTab("investors")}>
            {investors.tab}
          </button>
        ) : null}
        {lists ? (
          <button className={pill(tab === "lists")} onClick={() => setTab("lists")}>
            {LIST_WORDS.tab}
          </button>
        ) : null}
        {/* The board has its own, beside How the board works. */}
        {canPaste && tab !== "investors" && tab !== "lists" ? (
          <button
            type="button"
            onClick={() => setPasting({ batchId: null })}
            className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-neutral-300 px-3 py-1 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
          >
            <ClipboardPaste size={14} aria-hidden /> {PASTE_WORDS.button}
          </button>
        ) : null}
      </div>
      {pasting ? (
        <PasteListSheet
          key={pasting.batchId ?? "box"}
          open
          batchId={pasting.batchId}
          openPublicList={pasting.openPublicList}
          board={investors?.board ?? null}
          boardStart={pasting.fromBoard ? (investors?.board?.first ?? null) : null}
          keepAll={pasteKeepAll}
          notice={pasting.notice ?? null}
          onNext={afterTool}
          atFirms={atFirms}
          onClose={closePaste}
          onAdded={(firms) => setAdded((a) => ({ times: a.times + 1, firms }))}
          listsOn={!!lists}
        />
      ) : null}
      {tab === "people" ? (
        <AudienceList
          key={`${initialGroup?.tag ?? "list"}:${added}`}
          initialQuery={initialQuery}
          initialLaunch={initialLaunch}
          fieldFilters={fieldFilters}
          initialGroup={initialGroup}
          canAddPerson={canAddPerson}
          fields={fields}
          newPerson={newPerson}
          newPersonDraft={newPersonDraft}
          views={views ? { isAdmin, initialViewId: views.initialViewId } : null}
          listsOn={!!lists && isAdmin}
        />
      ) : tab === "contacts" ? (
        <ContactsView
          isAdmin={isAdmin}
          initialRows={initialContacts}
          initialCursor={contactsCursor}
          initialQuery={initialQuery}
          initialLaunch={initialLaunch}
        />
      ) : tab === "product" ? (
        personView ? <PeopleList /> : <ProductUsersView />
      ) : tab === "lists" && lists ? (
        <ListsIndex key={`lists:${added}`} investors={investors} raiseOn={lists.raiseOn} openNew={lists.openNew} draftId={lists.draftId ?? null} />
      ) : tab === "investors" && investors ? (
        <InvestorBoard
          addedFirms={addedFirms}
          onPaste={canPaste ? (openPublicList) => setPasting({ batchId: null, openPublicList, fromBoard: true }) : undefined}
          onFound={canPaste && canFind ? (batchId, notice) => setPasting({ batchId, notice }) : undefined}
          atFirms={atFirms}
          opens={opens}
          onOpened={opened}
        />
      ) : tab === "companies" ? (
        <CompaniesView
          key={`companies:${added}`}
          isAdmin={isAdmin}
          initialRows={initialCompanies}
          initialCursor={companiesCursor}
          reload={added > 0}
          fields={fields}
          canRemove={canPaste}
          lists={!!lists}
          personLinks={personFirm}
          initialCompany={personFirm && isCompanyId(params.get("company") ?? "") ? params.get("company") : null}
        />
      ) : (
        <EngagedView isAdmin={isAdmin} initialRows={initialEngaged} initialCursor={engagedCursor} />
      )}
    </div>
  );
}
