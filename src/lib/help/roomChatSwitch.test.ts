import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Ask the room (ROOM_CHAT_ENABLED) on the data room and Send the room pages. A server switch, so the
 * How to drawer gets it from the admin shell (roomChat), as deckLooks does, and the pages read it
 * themselves on the server. Each case loads the modules afresh.
 */
async function load(on: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  for (const k of ["RAISE_KIT_ENABLED", "RAISE_ROOM_ENABLED", "RAISE_ROOM_LINKS_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("ROOM_CHAT_ENABLED", on ? "true" : "false");
  const [bodies, drawer] = await Promise.all([import("@/components/help/bodies"), import("@/components/help/HowToDrawer")]);
  return { ...bodies, ...drawer };
}

const html = (body: (p: Record<string, unknown>) => unknown, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(body as never, props));

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("the Ask the room help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's roomChat, off when there is no shell", async () => {
    const { drawerBodyProps } = await load(false);
    expect(drawerBodyProps(null).roomChat).toBe(false);
    expect(drawerBodyProps({ roomChat: true } as never).roomChat).toBe(true);
  });

  it("the room pages name Ask the room as the drawer is told, whatever the browser's own environment says", async () => {
    const { HELP_BODIES } = await load(false);
    for (const slug of ["data-room", "send-the-room"]) {
      expect(html(HELP_BODIES[slug] as never, { roomChat: true }), slug).toContain('href="/help/ask-the-room"');
      expect(html(HELP_BODIES[slug] as never, { roomChat: false }), slug).not.toContain("/help/ask-the-room");
    }
  });

  it("on the server, the pages read the switch themselves", async () => {
    expect(html((await load(true)).HELP_BODIES["data-room"] as never)).toContain("/help/ask-the-room");
    expect(html((await load(false)).HELP_BODIES["data-room"] as never)).not.toContain("/help/ask-the-room");
  });
});
