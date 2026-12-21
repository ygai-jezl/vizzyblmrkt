import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

/**
 * Pick from Drive in the data room (isRoomDriveEnabled: the room and Google Drive and Slides on) on
 * the data room and Connected data pages. A server switch, so the How to drawer gets it from the
 * admin shell (roomDrive), as roomVizzy does, and each page reads it itself on the server. Each case
 * loads the modules afresh.
 */
async function load(on: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  for (const k of ["RAISE_KIT_ENABLED", "RAISE_ROOM_ENABLED", "CONNECTORS_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", on ? "true" : "false");
  const [bodies, drawer, words] = await Promise.all([import("@/components/help/bodies"), import("@/components/help/HowToDrawer"), import("@/lib/raise/room/words")]);
  return { ...bodies, ...drawer, ...words };
}

const html = (body: (p: Record<string, unknown>) => unknown, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(body as never, props));
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("the data room's Drive help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's roomDrive, off when there is no shell", async () => {
    const { drawerBodyProps } = await load(false);
    expect(drawerBodyProps(null).roomDrive).toBe(false);
    expect(drawerBodyProps({ roomDrive: true } as never).roomDrive).toBe(true);
  });

  it("the data room page says how to pick, what is kept and checked, and each line and message, as the drawer is told", async () => {
    const { HELP_BODIES, ROOM_DRIVE_WORDS: D, ROOM_MESSAGES: M } = await load(false);
    const on = text(html(HELP_BODIES["data-room"] as never, { roomDrive: true, roomVizzy: true }));
    expect(on).toContain(`press ${D.pick} on the item`);
    expect(on).toContain("never who by name");
    expect(on).toContain("YouGrow never changes who can open a file");
    expect(on).toContain("for up to 10 files not checked for 6 hours");
    for (const line of [D.link, D.public, D.people, D.domain, D.trashed, D.gone, D.noAccess, D.lastTrashed("12 Dec"), D.lastGone("12 Dec"), D.lastNoAccess("12 Dec"), D.lastPublic("12 Dec"), D.lastLink("12 Dec"), D.paused, D.disconnected, D.signinEnded]) expect(on).toContain(line);
    expect(on).toContain("What Drive said at the last check stays, with that check's date");
    expect(on).toContain("It reads the last check Drive answered, even while the connection can't be used");
    expect(on).toContain("Clearing where it lives keeps the file.");
    // A file in the trash: Drive offers only Restore and Delete forever, so the fix says what the tab says.
    expect(on).toContain("Its owner, or a manager of its shared drive, can restore it and change its sharing, or delete it forever. Then press Check again.");
    expect(on).toContain("Ask whoever runs it to add it, then try again.");
    expect(on).toContain("Ask whoever runs it to set them up, then try again.");
    expect(on).not.toContain("change its sharing in Drive or delete it forever");
    for (const m of ["not_signer", "file_gone", "file_no_access", "file_no_link", "drive_paused", "drive_disconnected", "drive_signin_ended", "drive_vault_unconfigured", "drive_signin_unconfigured", "drive_held", "drive_later", "no_file"]) expect(on).toContain(M[m]!);
    // The busy line is true for Google's limit and YouGrow's own; a connection held after failures has its own row.
    expect(on).not.toContain("Google asked YouGrow to slow down. Nothing was changed.");
    expect(on).toContain("within YouGrow's own limits");
    expect(on).toContain("It never sees the file's link and never changes who can open it");
    const off = text(html(HELP_BODIES["data-room"] as never, { roomDrive: false, roomVizzy: true }));
    expect(off).not.toContain(D.pick);
    expect(off).not.toContain(D.link);
    for (const s of [on, off]) {
      expect(dashesIn(s)).toEqual([]);
      expect(aiTellsIn(s)).toEqual([]);
    }
  });

  it("the Connected data page says what the room keeps, only with the room's Drive on", async () => {
    const { HELP_BODIES } = await load(true);
    const on = text(html(HELP_BODIES["connected-data"] as never, { roomDrive: true }));
    expect(on).toContain("In your data room");
    expect(html(HELP_BODIES["connected-data"] as never, { roomDrive: true })).toContain('href="/help/data-room#drive-checks"');
    // What 5a promised stays true: YouGrow only reaches files picked, and never changes sharing.
    expect(on).toContain("It can only ever reach files you pick, never the rest of your Drive.");
    expect(text(html(HELP_BODIES["connected-data"] as never, { roomDrive: false }))).not.toContain("In your data room");
  });

  it("the Send the room page says a trashed or gone file is still on its way, only with the room's Drive on", async () => {
    const { HELP_BODIES } = await load(false);
    const on = text(html(HELP_BODIES["send-the-room"] as never, { roomDrive: true }));
    expect(on).toContain("in the Drive trash, or one Drive can't find");
    expect(on).not.toContain("your Drive trash");
    expect(on).toContain("The note lists it as still on its way");
    expect(on).toContain("even while the connection is paused or disconnected, until Drive answers again");
    expect(dashesIn(on)).toEqual([]);
    expect(aiTellsIn(on)).toEqual([]);
    expect(text(html(HELP_BODIES["send-the-room"] as never, { roomDrive: false }))).not.toContain("Drive trash");
  });

  it("on the server, each page reads the switch itself", async () => {
    expect(html((await load(true)).HELP_BODIES["data-room"] as never)).toContain('id="drive-checks"');
    expect(html((await load(false)).HELP_BODIES["data-room"] as never)).not.toContain('id="drive-checks"');
  });
});
