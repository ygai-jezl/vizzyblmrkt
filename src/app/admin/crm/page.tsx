import { requireAdminContext } from "@/lib/auth/session";
import { listCompanies, listContacts, listEngagedContacts } from "@/lib/admin/crm";
import type { ListResult } from "@/lib/admin/crm";
import { CrmClient } from "@/components/admin/crm/CrmClient";
import { isNavV2Enabled, isNavV2Phase2Enabled, isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { isLifecycleEnabled } from "@/lib/lifecycle/flags";
import { isOneViewEnabled, isPeopleNameEnabled, isPersonLinksEnabled, isPersonViewEnabled } from "@/lib/audience/flags";
import { canAddPeople, isAddPersonEnabled, isFieldFiltersEnabled, isFieldsEnabled, isPersonFirmPanelEnabled, isVizzyAddPersonEnabled } from "@/lib/audience/peopleFlags";
import { groupLabel, parseGroupTag } from "@/lib/audience/peopleList";
import { ideaWord, peopleArea, peopleSubtitle } from "@/lib/nav/terms";
import { isIdeaWordsEnabled } from "@/lib/ideas/flags";
import { forTenant } from "@/lib/tenant";
import { isViewsEnabled } from "@/lib/views/flags";
import { isViewId } from "@/lib/types/savedView";
import { isAgentActionId } from "@/lib/types/agentAction";
import { canPaste, isPasteKeepAllActive } from "@/lib/crm/paste/flags";
import { boardChoiceOf, type BoardChoice } from "@/lib/crm/paste/board";
import { isRaiseReasonsEnabled } from "@/lib/raise/said/flags";
import { isInvitesEnabled, isInvitesUiEnabled } from "@/lib/invites/flags";
import { withInviteStages } from "@/lib/invites/audience";
import { loadFunnel } from "@/lib/invites/funnel";
import { LaunchFunnel } from "@/components/admin/invites/LaunchFunnel";
import { readFieldList } from "@/lib/audience/fieldList";
import { isRaisePipelineEnabled } from "@/lib/raise/pipeline/flags";
import { boardKind, raiseFieldsOf } from "@/lib/raise/pipeline/fields";
import { isFindInvestorsEnabled, isFoundFirmsEnabled } from "@/lib/raise/find/flags";
import { investorsPage } from "@/lib/raise/brief/page";
import { NOUNS } from "@/lib/raise/pipeline/words";
import type { TenantContext } from "@/lib/tenant";
import { isListsEnabled, isListsVizzyEnabled } from "@/lib/lists/flags";

export const dynamic = "force-dynamic";

/**
 * Load one tab's first page, degrading to empty (never a full-page 500) if its
 * query fails — e.g. a composite index that is missing or still building. One tab's
 * data problem must not take down the whole CRM; the error is logged, not swallowed.
 */
async function tab<T>(label: string, p: Promise<ListResult<T>>): Promise<ListResult<T>> {
  try {
    return await p;
  } catch (err) {
    console.error(`[crm] ${label} failed to load`, err);
    return { items: [], nextCursor: null };
  }
}

/**
 * The investor or funding board's tab (RAISE_PIPELINE_ENABLED): Investors, or Funding when the brand
 * has only the funding kit, while its People fields have a Stage set up for the board. Null with no
 * Stage, and when the field list can't be read (logged: People still loads). With What investors said
 * and keep-all paste on (RAISE_REASONS_ENABLED), also the stages Paste a list can put people at.
 * `atFirms`: a person at each firm found is on (RAISE_FOUND_FIRMS_ENABLED), which an investor board
 * has and a funding one never does. `own`: Find investors' own page, for an admin (RAISE_BRIEF_ENABLED).
 */
async function investorsTab(ctx: TenantContext): Promise<{ tab: string; board?: BoardChoice | null; atFirms: boolean; own?: Awaited<ReturnType<typeof investorsPage>> } | null> {
  try {
    const items = (await readFieldList(ctx, "person")).items;
    const rf = raiseFieldsOf(items);
    const board = isRaiseReasonsEnabled() && isPasteKeepAllActive() ? boardChoiceOf(items) : null;
    const kind = boardKind(rf.kinds);
    if (!rf.setUp) return null;
    const own = await investorsPage(ctx, kind);
    return { tab: NOUNS[kind].tab, ...(board ? { board } : {}), atFirms: kind === "raising" && isFoundFirmsEnabled(), ...(own ? { own } : {}) };
  } catch (err) {
    console.error("[crm] investor board fields failed to load", err);
    return null;
  }
}

/**
 * Unified CRM — tenant-wide view of every contact across all launches, with
 * company intelligence (Agent 1) and per-contact email history. Server-renders
 * the first page of each tab; the client owns search/filter/pagination.
 */
export default async function CrmPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; launch?: string; tab?: string; group?: string; new?: string; draft?: string; view?: string; paste?: string }>;
  // ?tab=lists opens People › Lists (LISTS_ENABLED); ?new=list opens New list there (⌘K).
}) {
  const ctx = await requireAdminContext();
  const sp = await searchParams;
  // Nav v2 phase 2: ⌘K "Search people" arrives with ?q=, pre-filtering Contacts.
  const q = isNavV2Phase2Enabled() ? (sp.q ?? "").trim().slice(0, 200) : "";
  // Nav v2 phase 3: a launch's Signups tab links here with ?launch=<id>.
  const phase3 = isNavV2Phase3Enabled();
  const launchId = phase3 && !q ? (sp.launch ?? "").trim().slice(0, 200) : "";
  const launch = launchId ? await forTenant(ctx).campaigns.getById(launchId).catch(() => null) : null;
  const invites = isInvitesUiEnabled() && isInvitesEnabled();
  // The person view: a fuller Product users list, and the tab kept in the address bar so
  // coming back from a person lands where you left.
  const personView = phase3 && isPersonViewEnabled();
  // One People list across every source, in place of the Signups and Product users tabs.
  const oneView = phase3 && isOneViewEnabled();
  // Field filters: People by a field or a product group. A person's page links here with
  // ?group=<connectionId>:<entity id> ("Everyone in this group"); its name comes from someone in it.
  const fieldFilters = oneView && isFieldFiltersEnabled();
  const groupTag = fieldFilters && !q && sp.group ? `group:${sp.group.slice(0, 300)}` : null;
  const group = groupTag && parseGroupTag(groupTag) ? { tag: groupTag, label: (await groupLabel(ctx, groupTag).catch(() => null)) ?? "this group" } : null;
  // Views on People: the Views menu and Add filter, and a saved view's own link (?view=viw_...).
  const views = oneView && isViewsEnabled() ? { initialViewId: isViewId(sp.view) ? sp.view : null } : null;
  // New person, for admins: the button on People, and the form open when ⌘K sends ?new=person.
  const canAddPerson = oneView && canAddPeople(ctx.role);
  // A New person form Vizzy filled in (?draft=, only its id): the form opens with what it holds.
  // People › Lists has its own drafts (?tab=lists&draft=, LISTS_VIZZY_ENABLED): there the id is a list's.
  const newPersonDraft = canAddPerson && isVizzyAddPersonEnabled() && sp.draft && sp.tab !== "lists" ? sp.draft.slice(0, 64) : null;
  const listDraftId = ctx.role === "admin" && isListsVizzyEnabled() && sp.tab === "lists" && sp.draft ? sp.draft.slice(0, 64) : null;
  // Paste a list, for admins (RAISE_PASTE_ENABLED): the button beside the tabs, and the sheet open on
  // a waiting list when Review or Vizzy's card sends ?paste= (only its id).
  const canPasteList = phase3 && canPaste(ctx.role);
  const pasteBatchId = canPasteList && isAgentActionId(sp.paste) ? sp.paste : null;
  // With person records on, people who only use a product aren't sign-ups: the Signups tab leaves them out.
  const signupsOnly = isPersonLinksEnabled() ? { launchesOnly: true } : {};
  const [companies, contacts, engaged, funnel, investors] = await Promise.all([
    tab("companies", listCompanies(ctx, {})),
    oneView
      ? Promise.resolve({ items: [] as Awaited<ReturnType<typeof listContacts>>["items"], nextCursor: null })
      : tab("contacts", listContacts(ctx, q ? { q } : launch ? { campaignId: launch.id } : signupsOnly)),
    tab("engaged", listEngagedContacts(ctx, {})),
    // Nav v2 phase 4: the growth path in numbers, for this launch or every launch.
    invites ? loadFunnel(ctx, { campaignId: launch?.id ?? null }).catch(() => null) : null,
    // People › Investors (or Funding): on the one People list, once the brand is set up for it.
    oneView && isRaisePipelineEnabled() ? investorsTab(ctx) : null,
  ]);
  const contactRows = invites ? await withInviteStages(ctx, contacts.items).catch(() => contacts.items) : contacts.items;
  // Launches are called ideas (nav phase 3, NEXT_PUBLIC_NAV_IDEAS_ENABLED and LAUNCH_IDEAS_ENABLED).
  const ideas = isIdeaWordsEnabled();

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold">{isNavV2Enabled() ? peopleArea(isPeopleNameEnabled()) : "Unified CRM"}</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          {peopleSubtitle({ phase3, oneView, addedByTeam: oneView && isAddPersonEnabled(), ideas })}
        </p>
      </div>
      {funnel ? (
        <LaunchFunnel
          funnel={funnel}
          caption={launch ? `${launch.waitlistName}: from waitlist to activated user.` : `Every ${ideaWord(ideas).one}: from waitlist to activated user.`}
        />
      ) : null}
      <CrmClient
        isAdmin={ctx.role === "admin"}
        initialContacts={contactRows}
        contactsCursor={contacts.nextCursor}
        initialCompanies={companies.items}
        companiesCursor={companies.nextCursor}
        initialEngaged={engaged.items}
        engagedCursor={engaged.nextCursor}
        initialQuery={q}
        initialLaunch={launch ? { id: launch.id, name: launch.waitlistName } : null}
        audience={phase3 ? { productUsers: isLifecycleEnabled(), personView, oneView } : null}
        initialTab={personView || oneView ? sp.tab : undefined}
        fields={phase3 && isFieldsEnabled()}
        fieldFilters={fieldFilters}
        initialGroup={group}
        canAddPerson={canAddPerson}
        newPerson={canAddPerson && sp.new === "person"}
        newPersonDraft={newPersonDraft}
        views={views}
        investors={investors}
        canPaste={canPasteList}
        canFind={canPasteList && isFindInvestorsEnabled()}
        pasteKeepAll={canPasteList && isPasteKeepAllActive()}
        pasteBatchId={pasteBatchId}
        lists={oneView && isListsEnabled() ? { raiseOn: isRaisePipelineEnabled(), openNew: ctx.role === "admin" && sp.new === "list", draftId: listDraftId } : null}
        personFirm={isPersonFirmPanelEnabled()}
      />
    </div>
  );
}
