import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Deck versions in the agent record (AGENT_RECORD_DECKS_ENABLED) on Review and approvals and the
 * Raise kit page. A server switch, so the How to drawer gets it from the admin shell
 * (agentRecordDecks), as agentRecord does, and the pages read it themselves on the server.
 */
async function load() {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  return import("@/components/help/HowToDrawer");
}

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("the deck record's help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's agentRecordDecks, off when there is no shell", async () => {
    const { drawerBodyProps } = await load();
    expect(drawerBodyProps(null).agentRecordDecks).toBe(false);
    expect(drawerBodyProps({ agentRecordDecks: true } as never).agentRecordDecks).toBe(true);
  });
});
