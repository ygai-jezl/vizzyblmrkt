import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

/**
 * Get your room ready on the Raise kit page (isRoomPathEnabled: data room links, the board and
 * RAISE_ROOM_PATH_ENABLED on). A server switch, so the How to drawer gets it from the admin shell
 * (roomPath), and the page reads it itself on the server. Each case loads the modules afresh.
 */
async function load() {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  vi.stubEnv("RAISE_KIT_ENABLED", "true");
  const [bodies, drawer, words] = await Promise.all([import("@/components/help/bodies"), import("@/components/help/HowToDrawer"), import("@/lib/raise/ready/words")]);
  const { SEND_CHECK_WORDS } = await import("@/lib/raise/ready/checkWords");
  return { ...bodies, ...drawer, ...words, SEND_CHECK_WORDS };
}
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("Get your room ready's help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's roomPath, off when there is no shell", async () => {
    const { drawerBodyProps } = await load();
    expect(drawerBodyProps(null).roomPath).toBe(false);
    expect(drawerBodyProps({ roomPath: true } as never).roomPath).toBe(true);
  });

  it("Raise kit says when each step is done, with every message, and nothing of it while off", async () => {
    const { HELP_BODIES, ROOM_PATH_WORDS: W } = await load();
    const html = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(HELP_BODIES["raise-kit"] as never, props));
    const on = html({ roomPath: true, roomStory: true });
    for (const m of [W.title, W.deck.other.investor, W.deck.other.funding, W.stepUnread, W.unread]) expect(text(on)).toContain(m);
    expect(on).toContain('href="/help/data-room#your-story"');
    expect(on).toContain('href="/help/send-the-room"');
    expect(html({ roomPath: true, roomStory: false })).not.toContain("#your-story");
    const off = html({ roomPath: false, roomStory: true });
    expect(off).not.toContain('id="room-ready"');
    expect(off).not.toContain("#your-story");
    for (const s of [text(on), text(off)]) {
      expect(dashesIn(s)).toEqual([]);
      expect(aiTellsIn(s)).toEqual([]);
    }
  });

  it("says what Before you send looks at only while that is on, and what the card does once a link exists", async () => {
    const { HELP_BODIES, drawerBodyProps, SEND_CHECK_WORDS: C } = await load();
    const html = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(HELP_BODIES["raise-kit"] as never, props));
    const on = html({ roomPath: true, sendCheck: true });
    for (const m of [C.title, C.unread, C.deck.partly, C.questions.draft, C.send.deckUnread, C.send.questionsUnread]) expect(text(on)).toContain(m);
    expect(on).toContain('id="before-you-send"');
    expect(text(on)).toContain("Then the card becomes Before you send");
    const off = html({ roomPath: true, sendCheck: false });
    expect(off).not.toContain("before-you-send");
    expect(text(off)).toContain("Then the card goes. It comes back if you have no link left");
    expect(html({ roomPath: false, sendCheck: true })).not.toContain("before-you-send");
    expect([...dashesIn(text(on)), ...aiTellsIn(text(on))]).toEqual([]);
    // Send the room says it too, on its own page.
    const send = (sendCheck: boolean) => renderToStaticMarkup(createElement(HELP_BODIES["send-the-room"] as never, { sendCheck } as never));
    expect(text(send(true))).toContain(C.send.deck("Acme seed deck", 6, 3));
    expect(send(true)).toContain('href="/help/raise-kit#before-you-send"');
    expect(send(false)).not.toContain("before-you-send");
    expect([...dashesIn(text(send(true))), ...aiTellsIn(text(send(true)))]).toEqual([]);
    expect(drawerBodyProps(null).sendCheck).toBe(false);
    expect(drawerBodyProps({ sendCheck: true } as never).sendCheck).toBe(true);
  });
});
