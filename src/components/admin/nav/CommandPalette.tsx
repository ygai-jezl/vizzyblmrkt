"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Command } from "cmdk";
import * as Dialog from "@radix-ui/react-dialog";
import {
  BookOpen,
  Archive,
  Box,
  ChartLine,
  House,
  Inbox,
  KanbanSquare,
  KeyRound,
  ListTodo,
  MailPlus,
  NotebookPen,
  PenLine,
  Plus,
  Rocket,
  Route,
  Search,
  Settings,
  Sparkles,
  SwatchBook,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { openHowTo } from "@/components/help/openHowTo";
import { isSetupGuideEnabled } from "@/lib/help/flags";
import { shownHelpPages } from "@/lib/help/pages";
import { isBrandKitUiEnabled } from "@/lib/content/brandKit";
import { isInvitesUiEnabled } from "@/lib/invites/flags";
import { isLifecycleUiEnabled } from "@/lib/lifecycle/flags";
import { isInsightsHubEnabled, isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { buildNav, type LaunchRef, type NavKey } from "@/lib/nav/model";
import { ideaWord } from "@/lib/nav/terms";
import { isPlansUiEnabled } from "@/lib/plans/flags";
import { isSearchUiEnabled } from "@/lib/search/flags";
import { BrandSearchResults, paletteFilter } from "@/components/admin/search/BrandSearchResults";
import { useThemePortalContainer } from "./AdminThemeRoot";
import { useShell } from "./ShellProvider";
import { LIST_WORDS } from "@/lib/lists/words";

const ICONS: Record<NavKey, LucideIcon> = {
  home: House,
  review: Inbox,
  work: ListTodo,
  launches: Rocket,
  content: PenLine,
  products: Box,
  journeys: Route,
  audience: Users,
  insights: ChartLine,
  brand: SwatchBook,
  settings: Settings,
};

/**
 * Other words people use for each area, so "crm" finds Audience, and "audience" finds People.
 * Settings › Connections was Integrations, so both words find Settings. Products keeps
 * "connections" too, because a connected product is still called a connection there. While
 * launches are called ideas, their old name finds them too (`areaKeywords`).
 */
export const KEYWORDS: Partial<Record<NavKey, string[]>> = {
  review: ["approvals", "inbox", "decisions"],
  work: ["tasks", "backlog", "log", "to do", "checks"],
  launches: ["waitlists", "campaigns"],
  content: ["workspaces", "programmes", "posts", "newsletter"],
  products: ["connections", "app", "sandbox"],
  journeys: ["lifecycle", "emails", "onboarding"],
  audience: ["crm", "people", "audience", "contacts", "signups"],
  insights: isInsightsHubEnabled()
    ? ["analytics", "metrics", "reports", "funnel", "attribution", "sources"]
    : ["analytics", "metrics"],
  brand: ["voice", "logo", "colours", "brand kit"],
  // With NEXT_PUBLIC_PLANS_ENABLED, Settings › Plan and usage.
  settings: isPlansUiEnabled()
    ? ["account", "domains", "connections", "connected data", "integrations", "billing", "plan", "usage"]
    : ["account", "domains", "connections", "connected data", "integrations", "billing"],
};

const lifecycle = isLifecycleUiEnabled();
const PHASE3 = isNavV2Phase3Enabled();
const INVITES = isInvitesUiEnabled();
const GUIDE = isSetupGuideEnabled();
const SEARCH = isSearchUiEnabled();
/**
 * The areas to jump to; `people` (from the server) names the Audience area People, `ideas`
 * (from the server) the Launches area Ideas, and `work` (from the server) adds Work.
 */
const navItems = (people: boolean, ideas: boolean, work: boolean) =>
  buildNav({ lifecycle, brandKit: isBrandKitUiEnabled(), review: true, phase3: PHASE3, people, ideas, work }).flatMap((s) => s.items);

/**
 * An area's other words, in the words in use (`ideas`, from the server): Ideas were Launches, so
 * "launches" still finds them. With the words off nothing says idea, so "idea" finds nothing new.
 */
export function areaKeywords(key: NavKey, ideas: boolean): string[] | undefined {
  const words = KEYWORDS[key];
  return key === "launches" && ideas ? ["launches", "ideas", ...(words ?? [])] : words;
}

/**
 * What every launch row is also found by. While launches are called ideas, "launch", "waitlist"
 * and "campaign" find them, and New idea too; with the words off, rows keep launch and waitlist, as
 * before, and New launch is found by its own name.
 */
export function launchWords(ideas: boolean): string[] {
  return ideas ? ["launch", "idea", "waitlist", "campaign"] : ["launch", "waitlist"];
}

/**
 * Connect an AI app to Work (WORK_KEYS_ENABLED): the way to Work keys for everyone, a business
 * with no repo too, found by the words a person uses for a coding agent and its key.
 */
export const WORK_KEYS_ITEM = {
  label: "Connect an AI app to Work",
  href: "/admin/work/keys",
  keywords: ["work keys", "key", "mcp", "claude code", "cursor", "coding agent", "script", "api"],
} as const;

const ITEM =
  "flex cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-sm text-shell-ink data-[selected=true]:bg-shell-active";

interface LifecycleLists {
  journeys: Array<{ id: string; name: string; connectionName?: string | null }>;
  products: Array<{ id: string; name: string }>;
}

/**
 * ⌘K: jump to any area, launch, workspace, journey or product; create something;
 * search people; or ask Vizzy. Radix Dialog (via cmdk) traps focus and closes on
 * Escape; it renders inside the admin shell so the theme choice applies.
 */
export function CommandPalette({
  launches,
  archivedLaunches,
  workspaces,
  people = false,
  ideas = false,
  canAddPerson = false,
  work = false,
  workKeys = false,
  peopleLists = null,
}: {
  launches: LaunchRef[];
  archivedLaunches: LaunchRef[];
  workspaces: LaunchRef[];
  /** Audience is called People (isPeopleNameEnabled(), worked out by the layout on the server). */
  people?: boolean;
  /** Launches are called Ideas (isIdeaWordsEnabled(), worked out by the layout on the server). */
  ideas?: boolean;
  /** An admin with New person on (AUDIENCE_ADD_PERSON_ENABLED, worked out by the layout): Create offers New person. */
  canAddPerson?: boolean;
  /** Work is on (isWorkEnabled(), worked out by the layout on the server): Go to offers Work, and Create a new task and a note in the Log. */
  work?: boolean;
  /** Work keys are on (isWorkKeysEnabled(), worked out by the layout on the server): Create offers Connect an AI app to Work. */
  workKeys?: boolean;
  /**
   * Lists are on (LISTS_ENABLED, with the one People list, worked out by the layout): Open list for
   * each list, loaded on first open, and New list for admins.
   */
  peopleLists?: { canMake: boolean } | null;
}) {
  const shell = useShell();
  const nav = useMemo(() => navItems(people, ideas, work), [people, ideas, work]);
  const word = ideaWord(ideas);
  const router = useRouter();
  const container = useThemePortalContainer();
  const [query, setQuery] = useState("");
  const [lists, setLists] = useState<LifecycleLists | null>(null);
  const [ourLists, setOurLists] = useState<Array<{ id: string; name: string }> | null>(null);
  const open = !!shell?.paletteOpen;

  // The brand's lists load on first open too (piece E).
  useEffect(() => {
    if (!open || ourLists || !peopleLists) return;
    let alive = true;
    fetch("/api/admin/lists")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { lists?: Array<{ id: string; name: string }> } | null) => {
        if (alive) setOurLists(data?.lists ?? []);
      })
      .catch(() => {
        // Offline or not allowed: the palette still has everything else.
      });
    return () => {
      alive = false;
    };
  }, [open, ourLists, peopleLists]);

  // Journeys and products load on first open (they aren't in the layout's data).
  useEffect(() => {
    if (!open || lists || !lifecycle) return;
    let alive = true;
    fetch("/api/admin/lifecycle/journeys")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { journeys?: LifecycleLists["journeys"]; connections?: LifecycleLists["products"] } | null) => {
        if (alive && data) setLists({ journeys: data.journeys ?? [], products: data.connections ?? [] });
      })
      .catch(() => {
        // Offline or not allowed: the palette still has everything else.
      });
    return () => {
      alive = false;
    };
  }, [open, lists]);

  if (!shell) return null;
  const q = query.trim();

  const close = () => {
    shell.setPaletteOpen(false);
    setQuery("");
  };
  const go = (href: string) => {
    close();
    router.push(href);
  };

  return (
    <Command.Dialog
      open={open}
      onOpenChange={(next) => (next ? shell.setPaletteOpen(true) : close())}
      label="Search or jump to"
      // Search rows keep the server's order; everything else is filtered as before.
      filter={SEARCH ? paletteFilter : undefined}
      container={container ?? undefined}
      overlayClassName="fixed inset-0 z-50 bg-black/40"
      contentClassName="fixed left-1/2 top-[12vh] z-50 w-[min(560px,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-xl border border-shell-line bg-shell-raised text-shell-ink shadow-2xl"
    >
      {/* Radix needs a title for screen readers; the input's placeholder says the rest. */}
      <Dialog.Title className="sr-only">Search or jump to</Dialog.Title>
      <Dialog.Description className="sr-only">
        Type to find a page, {word.one}, {PHASE3 ? "programme" : "workspace"}, journey or product, or to ask Vizzy.
      </Dialog.Description>
      <div className="flex items-center gap-2 border-b border-shell-line px-4">
        <Search size={16} aria-hidden className="shrink-0 text-shell-faint" />
        <Command.Input
          value={query}
          onValueChange={setQuery}
          placeholder={SEARCH ? "Search what you wrote, jump to, or ask Vizzy…" : "Jump to, create, or ask Vizzy…"}
          className="h-12 min-w-0 flex-1 bg-transparent text-sm text-shell-ink outline-none placeholder:text-shell-faint"
        />
        <kbd className="rounded border border-shell-line px-1.5 font-mono text-[10.5px] text-shell-muted">esc</kbd>
      </div>
      <Command.List className="max-h-[60vh] overflow-y-auto p-2 [&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-semibold [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-shell-muted">
        {/* While search shows what you wrote, "No matches." would sit beside its results. */}
        {SEARCH && q ? null : <Command.Empty className="px-3 py-6 text-center text-sm text-shell-muted">No matches.</Command.Empty>}

        {q ? (
          // forceMount: without it the filter hid this group (and Ask Vizzy) when nothing else matched.
          <Command.Group heading="Ask or search" forceMount>
            <Command.Item
              value={`ask ${q}`}
              forceMount
              onSelect={() => {
                close();
                shell.ask(q);
              }}
              className={ITEM}
            >
              <Sparkles size={16} aria-hidden className="shrink-0 text-shell-accent" />
              <span className="truncate">Ask Vizzy: “{q}”</span>
            </Command.Item>
            <Command.Item
              value={`people ${q}`}
              forceMount
              onSelect={() => go(`/admin/crm?q=${encodeURIComponent(q)}`)}
              className={ITEM}
            >
              <Users size={16} aria-hidden className="shrink-0 text-shell-muted" />
              <span className="truncate">Search people for “{q}”</span>
            </Command.Item>
          </Command.Group>
        ) : null}

        {SEARCH && q ? (
          <BrandSearchResults
            query={q}
            onOpen={(url) => {
              if (url.startsWith("/")) return go(url);
              close();
              window.open(url, "_blank", "noopener");
            }}
          />
        ) : null}

        <Command.Group heading="Go to">
          {nav.map((item) => {
            const Icon = ICONS[item.key];
            return (
              <Command.Item
                key={item.key}
                value={`go ${item.label}`}
                keywords={areaKeywords(item.key, ideas)}
                onSelect={() => go(item.href)}
                className={ITEM}
              >
                <Icon size={16} aria-hidden className="shrink-0 text-shell-muted" />
                {item.label}
              </Command.Item>
            );
          })}
        </Command.Group>

        {launches.length || archivedLaunches.length ? (
          <Command.Group heading={word.Many}>
            {[...launches, ...archivedLaunches].map((l) => {
              const archived = archivedLaunches.includes(l);
              const Icon = archived ? Archive : Rocket;
              return (
                <Command.Item
                  key={l.id}
                  value={`${word.one} ${l.name} ${l.id}`}
                  keywords={launchWords(ideas)}
                  onSelect={() => go(`/admin/launches/${l.id}`)}
                  className={ITEM}
                >
                  <Icon size={16} aria-hidden className="shrink-0 text-shell-muted" />
                  <span className="truncate">{l.name}</span>
                  {archived ? <span className="ml-auto text-xs text-shell-faint">Archived</span> : null}
                </Command.Item>
              );
            })}
          </Command.Group>
        ) : null}

        {workspaces.length ? (
          <Command.Group heading="Content">
            {workspaces.map((w) => (
              <Command.Item
                key={w.id}
                value={`content ${w.name} ${w.id}`}
                keywords={["workspace", "content"]}
                onSelect={() => go(`/admin/workspace/${w.id}`)}
                className={ITEM}
              >
                <PenLine size={16} aria-hidden className="shrink-0 text-shell-muted" />
                <span className="truncate">{w.name}</span>
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}

        {ourLists?.length ? (
          <Command.Group heading={LIST_WORDS.tab}>
            {ourLists.map((l) => (
              <Command.Item key={l.id} value={`open list ${l.name} ${l.id}`} keywords={["list", "board"]} onSelect={() => go(`/admin/crm/lists/${l.id}`)} className={ITEM}>
                <KanbanSquare size={16} aria-hidden className="shrink-0 text-shell-muted" />
                <span className="truncate">{LIST_WORDS.openList(l.name)}</span>
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}

        {lists?.journeys.length ? (
          <Command.Group heading="Journeys">
            {lists.journeys.map((j) => (
              <Command.Item
                key={j.id}
                value={`journey ${j.name} ${j.id}`}
                keywords={["journey", "lifecycle"]}
                onSelect={() => go(`/admin/lifecycle/${j.id}`)}
                className={ITEM}
              >
                <Route size={16} aria-hidden className="shrink-0 text-shell-muted" />
                <span className="truncate">{j.name}</span>
                {j.connectionName ? <span className="ml-auto truncate text-xs text-shell-faint">{j.connectionName}</span> : null}
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}

        {lists?.products.length ? (
          <Command.Group heading="Products">
            {lists.products.map((p) => (
              <Command.Item
                key={p.id}
                value={`product ${p.name} ${p.id}`}
                keywords={["product", "connection"]}
                onSelect={() => go(`/admin/products/${p.id}`)}
                className={ITEM}
              >
                <Box size={16} aria-hidden className="shrink-0 text-shell-muted" />
                <span className="truncate">{p.name}</span>
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}

        {GUIDE ? (
          <Command.Group heading="Help">
            {shownHelpPages({ ideaWords: ideas }).map((p) => (
              <Command.Item
                key={p.path}
                value={`help how to ${p.label} ${p.summary}`}
                onSelect={() => {
                  close();
                  if (!openHowTo(p.path)) window.open(p.path, "_blank", "noopener");
                }}
                className={ITEM}
              >
                <BookOpen size={16} aria-hidden className="shrink-0 text-shell-muted" />
                {p.slug ? p.label : "Get set up"}
              </Command.Item>
            ))}
          </Command.Group>
        ) : null}

        <Command.Group heading="Create">
          <Command.Item value={`create new ${word.one}`} keywords={ideas ? launchWords(true) : undefined} onSelect={() => go("/admin/launches/new")} className={ITEM}>
            <Plus size={16} aria-hidden className="shrink-0 text-shell-muted" />
            New {word.one}
          </Command.Item>
          <Command.Item
            value={PHASE3 ? "create new content programme workspace" : "create new content workspace"}
            onSelect={() => go("/admin/workspace")}
            className={ITEM}
          >
            <Plus size={16} aria-hidden className="shrink-0 text-shell-muted" />
            {PHASE3 ? "New programme" : "New content workspace"}
          </Command.Item>
          {work ? (
            <Command.Item value="create new task work backlog to do" onSelect={() => go("/admin/work/new")} className={ITEM}>
              <Plus size={16} aria-hidden className="shrink-0 text-shell-muted" />
              New task
            </Command.Item>
          ) : null}
          {work ? (
            <Command.Item value="log a note work today workstream" onSelect={() => go("/admin/work/log")} className={ITEM}>
              <NotebookPen size={16} aria-hidden className="shrink-0 text-shell-muted" />
              Log a note
            </Command.Item>
          ) : null}
          {work && workKeys ? (
            <Command.Item value={`connect ${WORK_KEYS_ITEM.label}`} keywords={[...WORK_KEYS_ITEM.keywords]} onSelect={() => go(WORK_KEYS_ITEM.href)} className={ITEM}>
              <KeyRound size={16} aria-hidden className="shrink-0 text-shell-muted" />
              {WORK_KEYS_ITEM.label}
            </Command.Item>
          ) : null}
          {peopleLists?.canMake ? (
            <Command.Item value="create new list board" onSelect={() => go("/admin/crm?tab=lists&new=list")} className={ITEM}>
              <KanbanSquare size={16} aria-hidden className="shrink-0 text-shell-muted" />
              {LIST_WORDS.newList}
            </Command.Item>
          ) : null}
          {canAddPerson ? (
            <Command.Item value="create new person add someone by hand contact" onSelect={() => go("/admin/crm?new=person")} className={ITEM}>
              <UserPlus size={16} aria-hidden className="shrink-0 text-shell-muted" />
              New person
            </Command.Item>
          ) : null}
          {lifecycle ? (
            <Command.Item value="create new journey" onSelect={() => go("/admin/lifecycle")} className={ITEM}>
              <Plus size={16} aria-hidden className="shrink-0 text-shell-muted" />
              New journey
            </Command.Item>
          ) : null}
          {INVITES && launches[0] ? (
            <Command.Item
              value={`invite your waitlist to the product ${launches[0].name}`}
              keywords={["invite", "wave", "product", "funnel"]}
              onSelect={() => go(`/admin/launches/${launches[0]!.id}/invites`)}
              className={ITEM}
            >
              <MailPlus size={16} aria-hidden className="shrink-0 text-shell-muted" />
              Invite your waitlist
              <span className="ml-auto truncate text-xs text-shell-faint">{launches[0].name}</span>
            </Command.Item>
          ) : null}
        </Command.Group>
      </Command.List>
    </Command.Dialog>
  );
}
