import { notFound, redirect } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { isOneViewEnabled, isPersonBriefEnabled, isPersonViewEnabled } from "@/lib/audience/flags";
import { isPersonId, personHref } from "@/lib/audience/paths";
import { isAddPersonEnabled, isFieldFiltersEnabled, isFieldsEnabled, isTimelineEnabled, isVizzyFieldsEnabled } from "@/lib/audience/peopleFlags";
import { personIdOf, personKeyOf } from "@/lib/audience/personSync";
import { forTenant } from "@/lib/tenant";
import { isListsEnabled } from "@/lib/lists/flags";
import { PersonView } from "@/components/admin/people/PersonView";
import { IntroPanel } from "@/components/admin/investors/IntroPanel";
import { isRaiseReasonsEnabled } from "@/lib/raise/said/flags";
import { introContext } from "@/lib/raise/said/introContext";
import { RoomSendPanel } from "@/components/admin/raise-room/RoomSendPanel";
import { linkOriginFromHeaders, roomSendContext } from "@/lib/raise/room/sendApi";
import { isRaiseRoomLinksEnabled } from "@/lib/raise/room/flags";
import { RoomQuestionsPanel } from "@/components/admin/raise-room/RoomQuestionsPanel";
import { isRoomQuestionsEnabled } from "@/lib/raise/room/chat/flags";
import { personQuestionsRead } from "@/lib/raise/room/chat/questionsApi";
import { headers } from "next/headers";
import { WholePersonView } from "@/components/admin/audience/WholePersonView";

export const dynamic = "force-dynamic";

/**
 * One person. With the one view on (AUDIENCE_ONE_VIEW_ENABLED) that's the whole person,
 * by their person record's id, and a product user's link forwards to it. Otherwise one
 * product user (AUDIENCE_PERSON_VIEW). The views load their own data in the browser, so
 * every date reads in the viewer's time zone.
 */
export default async function PersonPage({ params }: { params: Promise<{ personId: string }> }) {
  const ctx = await requireAdminContext();
  const { personId } = await params;
  const oneView = isOneViewEnabled();
  if (personId.startsWith("ct_")) {
    if (!oneView || !isPersonId(personId)) notFound();
    // RAISE_REASONS_ENABLED: an admin's Intro panel, for someone on the investor board (it has a Stage).
    const intro = isRaiseReasonsEnabled() && ctx.role === "admin" ? await introContext(ctx, personId).catch(() => null) : null;
    // RAISE_ROOM_LINKS_ENABLED: an admin's Send the room, for someone on the board.
    const room = isRaiseRoomLinksEnabled() && ctx.role === "admin" ? await roomSendContext(ctx, personId, { origin: linkOriginFromHeaders(await headers()) }).catch(() => null) : null;
    // ROOM_QUESTIONS_ENABLED: what they asked Ask the room, for everyone on the team (admins act on it).
    const questions = isRoomQuestionsEnabled() ? await personQuestionsRead(ctx, personId).catch(() => null) : null;
    const introNode = intro?.onBoard && (intro.email || intro.profile) ? <IntroPanel initial={intro} /> : null;
    const roomNode = room ? <RoomSendPanel initial={room} /> : null;
    const questionsNode = questions ? <RoomQuestionsPanel initial={questions} isAdmin={ctx.role === "admin"} /> : null;
    return (
      <WholePersonView
        personId={personId}
        canEdit={ctx.role === "admin"}
        vizzy={isPersonBriefEnabled()}
        productView={isPersonViewEnabled()}
        fields={isFieldsEnabled()}
        fieldFilters={isFieldFiltersEnabled()}
        addPerson={isAddPersonEnabled()}
        timeline={isTimelineEnabled()}
        vizzyFields={isVizzyFieldsEnabled()}
        lists={isListsEnabled()}
        intro={
          introNode || roomNode || questionsNode ? (
            <>
              {introNode}
              {roomNode}
              {questionsNode}
            </>
          ) : null
        }
      />
    );
  }
  if (oneView && isPersonId(personId)) {
    // A product user's old link: their whole person, once their record holds them (a sandbox test user has none).
    const repo = forTenant(ctx);
    const user = await repo.productUsers.getById(personId).catch(() => null);
    if (user?.status === "active") {
      const wholeId = personIdOf(ctx.tenantId, personKeyOf(user));
      const whole = await repo.contacts.getById(wholeId).catch(() => null);
      if (whole?.products?.some((x) => x.productUserId === user.id)) redirect(personHref(wholeId));
    }
  }
  if (!isPersonViewEnabled()) notFound();
  return <PersonView personId={personId} canEdit={ctx.role === "admin"} vizzy={isPersonBriefEnabled()} />;
}
