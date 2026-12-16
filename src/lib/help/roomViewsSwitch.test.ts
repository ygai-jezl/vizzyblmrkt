import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

/**
 * Who opened the room's Papermark links (isRoomViewsEnabled: the room, Papermark and MCP connectors
 * on) on the data room and Connected data pages. A server switch, so the How to drawer gets it from
 * the admin shell (roomViews), as roomDrive does, with roomViewsPerson for the line about a person's
 * page (data room links and names from connected tools on too). Each case loads the modules afresh.
 */
async function load(on: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  for (const k of ["RAISE_KIT_ENABLED", "RAISE_ROOM_ENABLED", "CONNECTORS_ENABLED", "CONNECTOR_MCP_ENABLED", "CONNECTOR_PAPERMARK_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("RAISE_ROOM_VIEWS_ENABLED", on ? "true" : "false");
  const [bodies, drawer, words, manifest] = await Promise.all([import("@/components/help/bodies"), import("@/components/help/HowToDrawer"), import("@/lib/raise/room/words"), import("@/lib/connectors/manifests/papermark")]);
  return { ...bodies, ...drawer, ...words, ...manifest };
}

const html = (body: (p: Record<string, unknown>) => unknown, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(body as never, props));
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("the data room's Papermark help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's roomViews and roomViewsPerson, off when there is no shell", async () => {
    const { drawerBodyProps } = await load(false);
    expect(drawerBodyProps(null).roomViews).toBe(false);
    expect(drawerBodyProps(null).roomViewsPerson).toBe(false);
    expect(drawerBodyProps({ roomViews: true, roomViewsPerson: true } as never)).toMatchObject({ roomViews: true, roomViewsPerson: true });
  });

  it("the data room page says how an item is found, where names come from, and its lines and messages", async () => {
    const { HELP_BODIES, ROOM_VIEWS_WORDS: VW, ROOM_MESSAGES: M } = await load(false);
    const on = text(html(HELP_BODIES["data-room"] as never, { roomViews: true }));
    expect(on).toContain("Who opened a Papermark link");
    expect(on).toContain("capitals in the site's name, a leading www.");
    expect(on).toContain("link with /view/ and its id is found by that id too");
    expect(on).toContain("choosing another place for where it lives or clearing it");
    expect(on).toContain("When your YouGrow starts naming people, items checked before are checked again.");
    expect(on).toContain("the next time the Room tab opens drops them from every item");
    expect(on).toContain(`An admin can press ${VW.checkAgain} to see why.`);
    expect(on).not.toContain("as a link to their page");
    expect(on).toContain(`An item with no check yet shows "${VW.notChecked}"`);
    expect(on).toContain("Papermark checks that the email is theirs only when Verify email is on for the link");
    expect(on).toContain("counted with everyone else");
    expect(on).toContain("One check reads a link's newest 500 views");
    for (const line of [VW.needsEmail, VW.peopleMore, VW.untimed, VW.cutShort, VW.failed, VW.noTotals, VW.noLinkTotals, VW.inRoom, VW.inRoomNoNames, VW.notListed, VW.noConnection]) expect(on).toContain(line);
    // A data room's own link names people only when this copy names them, and gives no totals.
    expect(on).toContain("When your YouGrow names people, add that link as an item to see who opened the room.");
    expect(on).toContain("Papermark gives totals only for a document link.");
    expect(VW.inRoomNoNames).not.toContain("who opened");
    expect(on).toContain("When YouGrow can't check who is in your People, the item waits 10 minutes instead of an hour.");
    expect(on).toContain("Nothing new was kept, and the item stays as it was, with this try under it. YouGrow tries again in 10 minutes.");
    expect(on).toContain(VW.peopleTried);
    // A document inside a data room shows no one; a round is 1 item while it names people; our own limit doesn't make an item wait.
    expect(on).toContain("A link to one document inside a data room (it has /d/ after the link's id) shows no totals and no one");
    expect(on).toContain("(1 when it names people, so an admin's Check again still fits in Papermark's limit)");
    expect(on).toContain("When YouGrow's own limit on Papermark calls stops a check, the item doesn't wait: it goes first next time.");
    expect(on).toContain("when it was YouGrow's own limit, nothing is noted and the item goes first next time");
    expect(on).toContain("The last check that finished still shows, with this try under it.");
    expect(VW.failed).toBe("The last try couldn't read Papermark.");
    expect(VW.noConnection).not.toContain("Not checked");
    for (const m of ["no_papermark_link", "views_later", "views_slow", "views_paused", "views_people", "views_cut_short", "views_failed"]) expect(on).toContain(M[m]!);
    expect(VW.needsEmail).toContain("Verify email");
    // A person's page: only with data room links and names from connected tools on, and for an admin on a person on the board.
    expect(on).not.toContain("an admin sees the items they opened");
    const person = text(html(HELP_BODIES["data-room"] as never, { roomViews: true, roomViewsPerson: true }));
    expect(person).toContain("On the page of a person on your Investors board, an admin sees the items they opened");
    const off = text(html(HELP_BODIES["data-room"] as never, { roomViews: false, roomViewsPerson: true }));
    expect(off).not.toContain("Who opened a Papermark link");
    expect(off).not.toContain(VW.notChecked);
    for (const s of [on, person, off]) {
      expect(dashesIn(s)).toEqual([]);
      expect(aiTellsIn(s)).toEqual([]);
    }
  });

  it("the Connected data page says what the room keeps under Papermark, only with room views on", async () => {
    const { HELP_BODIES } = await load(true);
    const page = html(HELP_BODIES["connected-data"] as never, { roomViews: true, roomDrive: false });
    const on = text(page);
    expect(on).toContain("In your data room");
    expect(on).toContain("YouGrow keeps the link's latest totals on the item");
    expect(on).toContain("who in your People opened it, with when and for how long, kept by their place in People, never a name or email");
    expect(on).not.toContain("as a link to their page");
    expect(page).toContain('href="/help/data-room#papermark-views"');
    expect(text(html(HELP_BODIES["connected-data"] as never, { roomViews: false, roomDrive: false }))).not.toContain("In your data room");
    expect(dashesIn(on)).toEqual([]);
    expect(aiTellsIn(on)).toEqual([]);
  });

  it("Papermark's connect text says what a data room item keeps, whether or not the room's switch is on", async () => {
    const { papermarkManifest } = await load(false);
    const totals = papermarkManifest.shares.find((s) => s.detail === "Papermark's totals for each document link")!;
    expect(totals.where).toBe("Read live when you ask. A data room item with a Papermark link keeps its latest totals.");
    const personal = papermarkManifest.shares.find((s) => s.personal)!;
    expect(personal.where).toContain("keeps who in this brand opened it, when and for how long");
    expect(personal.where).toContain("Emails are dropped");
  });
});
