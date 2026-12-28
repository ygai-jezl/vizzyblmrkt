import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { isPlansUiEnabled } from "@/lib/plans/flags";
import { canUseRaiseKit, newDeckEvidence } from "@/lib/raise/docs/adminApi";
import { isRaiseDeckLanguagesEnabled, isRaiseKitEnabled } from "@/lib/raise/docs/flags";
import { deckLanguageChoices } from "@/lib/raise/docs/deckLanguages";
import { listRaiseDocs } from "@/lib/raise/docs/store";
import { RAISE_DOC_LIMITS } from "@/lib/raise/docs/types";
import { loadOverview } from "@/lib/raise/updates/adminApi";
import { isRaiseUpdatesEnabled } from "@/lib/raise/updates/flags";
import { RaiseKitList } from "@/components/admin/raise-deck/RaiseKitList";
import { RoomReadyCard } from "@/components/admin/raise-deck/RoomReadyCard";
import { SendCheckCard } from "@/components/admin/raise-deck/SendCheckCard";
import { readRoomPath } from "@/lib/raise/ready/read";
import { RaiseTabs } from "@/components/admin/raise-updates/RaiseTabs";
import { UpdatesView } from "@/components/admin/raise-updates/UpdatesView";
import { FaqCard, type FaqRow } from "@/components/admin/raise-deck/FaqCard";
import { isRaiseReasonsEnabled } from "@/lib/raise/said/flags";
import { faqRead } from "@/lib/raise/said/faqApi";
import { isRaiseRoomEnabled, isRaiseRoomVizzyEnabled, isRoomDriveEnabled, isRoomStoryEnabled, isRoomViewsEnabled, isRoomViewsPeopleEnabled } from "@/lib/raise/room/flags";
import { ownFilesConnections } from "@/lib/connectors/files";
import { roomRead, type RoomRead } from "@/lib/raise/room/api";
import { roomView } from "@/lib/raise/room/types";
import { RoomView } from "@/components/admin/raise-room/RoomView";
import { roomStoryRead, type RoomStoryRead } from "@/lib/raise/room/story/api";
import { isRoomCapTableEnabled } from "@/lib/raise/capTable/flags";
import { lookResultsFor } from "@/lib/raise/said/lookResults";
import { LookResultsCard } from "@/components/admin/raise-deck/LookResultsCard";
import { IntroLearnedCard } from "@/components/admin/raise-deck/IntroLearnedCard";
import { introLearnedView } from "@/lib/loops/introView";
import { isIntroLearningOn } from "@/lib/raise/said/flags";
import { RoomChatPanel } from "@/components/admin/raise-room/RoomChatPanel";
import { isRoomChatEnabled, isRoomQuestionsEnabled } from "@/lib/raise/room/chat/flags";
import { roomChatRead, type RoomChatRead } from "@/lib/raise/room/chat/adminApi";
import { getTenantById } from "@/lib/tenant";
import { isRaiseApplicationsEnabled, isVizzyRaiseApplicationsEnabled } from "@/lib/raise/applications/flags";
import { applicationsRead, type ApplicationsRead } from "@/lib/raise/applications/api";
import { ApplicationsList } from "@/components/admin/raise-applications/ApplicationsList";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/**
 * Content › Raise kit (RAISE_KIT_ENABLED): the brand's decks and New deck. Not found while the switch
 * is off. With RAISE_NUMBERS_ENABLED, New deck shows what each kind of deck's readers look for, read
 * once for all three (kept docs only, so no tool is called). With RAISE_UPDATES_ENABLED, a second
 * tab (?tab=updates) holds investor updates; with RAISE_ROOM_ENABLED, a Room tab (?tab=room) holds
 * the data room, and with ROOM_CHAT_ENABLED its Ask the room panel under it; with
 * RAISE_ROOM_VIZZY_ENABLED, Vizzy's suggestions wait under their items; with
 * RAISE_ROOM_STORY_ENABLED, Your story sits above them. With
 * RAISE_APPLICATIONS_ENABLED, an Applications tab (?tab=applications) holds application drafts.
 * With RAISE_ROOM_PATH_ENABLED, the Decks tab starts with Get your room ready until the first private
 * room link exists.
 * With RAISE_INTRO_LEARNING_ENABLED, the Decks tab shows what Vizzy learned from the team's intro
 * edits (#learned-intros), between Which looks land and Your FAQ.
 */
export default async function RaiseKitPage({ searchParams }: Props) {
  if (!isRaiseKitEnabled()) notFound();
  const ctx = await requireAdminContext();
  const updates = isRaiseUpdatesEnabled();
  const room = isRaiseRoomEnabled();
  const applications = isRaiseApplicationsEnabled();
  const tab = (await searchParams).tab;
  if (applications && tab === "applications") {
    const read = await applicationsRead(ctx)
      .then((r) => r.body as ApplicationsRead)
      .catch(() => ({ applications: [], granted: false, limit: 20 }) satisfies ApplicationsRead);
    return (
      <div className="max-w-4xl space-y-6">
        <RaiseTabs on="applications" updates={updates} room={room} applications />
        <ApplicationsList initial={read.applications} granted={read.granted} isAdmin={ctx.role === "admin"} limit={read.limit} vizzy={isVizzyRaiseApplicationsEnabled()} />
      </div>
    );
  }
  if (updates && tab === "updates") {
    const [overview, granted] = await Promise.all([loadOverview(ctx), canUseRaiseKit(ctx).catch(() => false)]);
    return (
      <div className="max-w-4xl space-y-6">
        <RaiseTabs on="updates" room={room} applications={applications} />
        <UpdatesView initial={overview} granted={granted} />
      </div>
    );
  }
  if (room && tab === "room") {
    const chatOn = isRoomChatEnabled();
    // Pick from Drive: the admin's own Google Drive and Slides connections, the ones they may pick with.
    const driveOn = isRoomDriveEnabled();
    const [read, chat, tenant, mine, story] = await Promise.all([
      roomRead(ctx, { checkFiles: true })
        .catch(() => null)
        .then((r) => (r?.body as RoomRead | undefined) ?? { room: roomView(null), granted: false }),
      chatOn ? roomChatRead(ctx).then((r) => (r.status === 200 ? (r.body as RoomChatRead) : null)).catch(() => null) : Promise.resolve(null),
      chatOn ? getTenantById(ctx.tenantId).catch(() => null) : Promise.resolve(null),
      driveOn && ctx.role === "admin" ? ownFilesConnections(ctx, ctx.userId ?? "").catch(() => []) : Promise.resolve([]),
      isRoomStoryEnabled() ? roomStoryRead(ctx).then((r) => (r.status === 200 ? (r.body as RoomStoryRead) : undefined)).catch(() => undefined) : Promise.resolve(undefined),
    ]);
    return (
      <div className="max-w-4xl space-y-6">
        <RaiseTabs on="room" updates={updates} room applications={applications} />
        <RoomView
          initial={read.room}
          granted={read.granted}
          isAdmin={ctx.role === "admin"}
          suggestions={read.suggestions}
          vizzy={isRaiseRoomVizzyEnabled()}
          drive={driveOn ? { mine, now: new Date().toISOString() } : undefined}
          now={new Date().toISOString()}
          views={isRoomViewsEnabled()}
          viewsPeople={isRoomViewsPeopleEnabled()}
          capTable={isRoomCapTableEnabled()}
          story={story}
        />
        {chat ? <RoomChatPanel initial={chat} isAdmin={ctx.role === "admin"} brand={tenant?.tenantName ?? ""} /> : null}
      </div>
    );
  }
  const [read, granted] = await Promise.all([listRaiseDocs(ctx).catch(() => null), canUseRaiseKit(ctx).catch(() => false)]);
  const docs = read ?? [];
  const canMake = ctx.role === "admin" && granted && docs.length < RAISE_DOC_LIMITS.decks;
  // RAISE_ROOM_PATH_ENABLED: what comes next, up to the brand's first private room link. Once it has one,
  // what to look at before the room goes to someone new (RAISE_SEND_CHECK_ENABLED; null without it).
  const [evidence, path] = await Promise.all([canMake ? newDeckEvidence(ctx) : null, granted ? readRoomPath(ctx, { decks: read }).catch(() => null) : null]);
  // RAISE_DECK_LANGUAGES_ENABLED: New deck's Language row, from the brand's languages.
  const languages = canMake && isRaiseDeckLanguagesEnabled() ? deckLanguageChoices(await getTenantById(ctx.tenantId).catch(() => null)) : null;
  const ready = path?.state === "check" ? <SendCheckCard check={path.check} /> : path ? <RoomReadyCard read={path} isAdmin={ctx.role === "admin"} /> : null;
  const kit = <RaiseKitList docs={docs} granted={granted} isAdmin={ctx.role === "admin"} limit={RAISE_DOC_LIMITS.decks} plansUi={isPlansUiEnabled()} evidence={evidence} languages={languages} ready={ready} />;
  // RAISE_REASONS_ENABLED: the questions investors asked, under the decks.
  const faq = isRaiseReasonsEnabled() ? ((await faqRead(ctx).catch(() => ({ body: { questions: [] } }))).body as { questions: FaqRow[] }).questions : null;
  // RAISE_LOOK_RESULTS_ENABLED: which looks land, between the decks and the FAQ (null when off, not granted or no board;
  // with a board but no Deck sent yet, the card says to press Set up for raising).
  const looks = faq && granted ? await lookResultsFor(ctx).catch(() => null) : null;
  // RAISE_INTRO_LEARNING_ENABLED: what Vizzy learned from the team's intro edits, between the looks and the FAQ.
  const intros = faq && isIntroLearningOn() ? await introLearnedView(ctx).catch(() => null) : null;
  const list = faq ? (
    <div className="space-y-6">
      {kit}
      {looks ? (
        <div className="max-w-4xl">
          <LookResultsCard results={looks} />
        </div>
      ) : null}
      {intros ? (
        <div className="max-w-4xl">
          <IntroLearnedCard initial={intros} />
        </div>
      ) : null}
      <div className="max-w-4xl">
        <FaqCard initial={faq} isAdmin={ctx.role === "admin"} fromRoom={isRoomQuestionsEnabled()} />
      </div>
    </div>
  ) : (
    kit
  );
  if (!updates && !room && !applications) return list;
  return (
    <div className="max-w-4xl space-y-6">
      <RaiseTabs on="decks" updates={updates} room={room} applications={applications} />
      {list}
    </div>
  );
}
