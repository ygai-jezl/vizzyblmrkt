import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

/**
 * Your story on the data room, Send the room and Ask the room pages (isRoomStoryEnabled: data room
 * links and RAISE_ROOM_STORY_ENABLED on). A server switch, so the How to drawer gets it from the admin
 * shell (roomStory), as roomDrive does, and each page reads it itself on the server. Each case loads
 * the modules afresh.
 */
async function load(on: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  for (const k of ["RAISE_KIT_ENABLED", "RAISE_ROOM_ENABLED", "RAISE_ROOM_LINKS_ENABLED", "ROOM_CHAT_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("RAISE_ROOM_STORY_ENABLED", on ? "true" : "false");
  const [bodies, drawer, words, chat] = await Promise.all([
    import("@/components/help/bodies"),
    import("@/components/help/HowToDrawer"),
    import("@/lib/raise/room/story/words"),
    import("@/lib/raise/room/chat/words"),
  ]);
  return { ...bodies, ...drawer, ...words, ...chat };
}

const html = (body: (p: Record<string, unknown>) => unknown, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(body as never, props));
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("Your story's help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's roomStory, off when there is no shell", async () => {
    const { drawerBodyProps } = await load(false);
    expect(drawerBodyProps(null).roomStory).toBe(false);
    expect(drawerBodyProps({ roomStory: true } as never).roomStory).toBe(true);
  });

  it("the data room page says how to start it, change it and turn it on, with every message, as the drawer is told", async () => {
    const { HELP_BODIES, STORY_WORDS: S, STORY_MESSAGES: M, STORY_UK_REMINDER } = await load(false);
    const on = text(html(HELP_BODIES["data-room"] as never, { roomStory: true, roomVizzy: true, roomChat: true }));
    for (const w of [S.write, S.startFrom, S.fill, S.numbers, S.preview, S.save, S.turnOn, S.confirm, S.turnOff, S.fillAgain]) expect(on).toContain(w);
    expect(on).toContain("An investor round has What you do, The problem, What you do about it and The ask. A loan or a grant has What you do, What the money is for and How it repays.");
    expect(on).toContain("No AI writes it, no credits are used and nothing is saved yet.");
    expect(on).toContain("never from a copy you made for one fund");
    expect(on).toContain("tick up to 3 of that deck's numbers");
    expect(on).toContain(STORY_UK_REMINDER);
    for (const line of [S.stale(4, 6), S.noNumbers, S.terms, S.deckGone, S.otherKit.investor, S.otherKit.funding, S.emptyParts("The problem"), M.deck_gone, M.wrong_kit, M.empty]) expect(on).toContain(line!);
    expect(on).toContain("Ask the room can answer from it.");
    expect(on).toContain("Vizzy reads your story and whether investors see it. It never writes it, changes it or turns it on.");
    expect(on).toContain("Your story: its words, the numbers you ticked as they stood in that version of your deck, and who on your team saved it.");
    expect(on).toContain("With Your story turned on, a room link opened in a private window shows it above the files.");
    // Ask the room is named only where this copy has it.
    expect(text(html(HELP_BODIES["data-room"] as never, { roomStory: true, roomChat: false }))).not.toContain("can answer from it");

    const off = text(html(HELP_BODIES["data-room"] as never, { roomStory: false, roomVizzy: true, roomChat: true }));
    expect(off).not.toContain(S.write);
    expect(off).not.toContain("your story");
    expect(off).not.toContain("Your story");
    for (const s of [on, off]) {
      expect(dashesIn(s)).toEqual([]);
      expect(aiTellsIn(s)).toEqual([]);
    }
  });

  it("Send the room and Ask the room say what an investor sees and what it answers from", async () => {
    const { HELP_BODIES, ROOM_CHAT_WORDS: C, sourceLabel } = await load(true);
    // On the server the page reads the switch itself.
    const send = html(HELP_BODIES["send-the-room"] as never);
    expect(text(send)).toContain("Your story , once you turn it on: a few lines on what you do and what you're raising, with up to 3 numbers from your deck.");
    expect(send).toContain('href="/help/data-room#your-story"');
    const ask = html(HELP_BODIES["ask-the-room"] as never);
    expect(text(ask)).toContain(`${C.storyLine} Each part is shown whole, marked "${sourceLabel("story", "Acme")}".`);
    expect(ask).toContain('href="/help/data-room#your-story"');
    for (const s of [text(send), text(ask)]) {
      expect(dashesIn(s)).toEqual([]);
      expect(aiTellsIn(s)).toEqual([]);
    }
    for (const page of ["send-the-room", "ask-the-room"] as const) expect(html(HELP_BODIES[page] as never, { roomStory: false })).not.toContain("#your-story");
  });
});
