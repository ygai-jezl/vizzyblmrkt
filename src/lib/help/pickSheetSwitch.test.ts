import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import type { HelpBodyProps } from "./pages";

/**
 * Pick a Google Sheet (isPickSheetEnabled: Find investors' own page with Google Drive and Slides on)
 * on Paste a list, Investors and funding and Connected data. A server switch, so the How to drawer
 * gets it from the admin shell (pickSheet), and each page reads it itself on the server. Each case
 * loads the modules afresh.
 */
async function load(drive = true) {
  vi.resetModules();
  const { foundFirmsSwitches } = await import("@/lib/raise/find/testing/world");
  foundFirmsSwitches((k, v) => vi.stubEnv(k, v));
  for (const k of ["RAISE_BRIEF_ENABLED", "NEXT_PUBLIC_HELP_PAGES_ENABLED"]) vi.stubEnv(k, "true");
  vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", String(drive));
  const [bodies, drawer, markdown, words, errors, brief, find, paste] = await Promise.all([
    import("@/components/help/bodies"),
    import("@/components/help/HowToDrawer"),
    import("@/lib/developers/markdown"),
    import("@/lib/crm/paste/sheetWords"),
    import("@/lib/crm/paste/sheetErrors"),
    import("@/lib/raise/brief/words"),
    import("@/lib/raise/find/words"),
    import("@/lib/crm/paste/words"),
  ]);
  const page = (slug: string, props: HelpBodyProps = {}) => markdown.docToMarkdown(bodies.HELP_BODIES[slug]!(props), "https://app.example.com");
  return { ...bodies, ...drawer, ...words, ...errors, ...brief, ...find, ...paste, page };
}

const PASTE = "paste-a-list";
const BOARD = "investors-and-funding";
const DATA = "connected-data";

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("Pick a Google Sheet's help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's pickSheet, off when there is no shell", async () => {
    const { drawerBodyProps } = await load();
    expect(drawerBodyProps(null).pickSheet).toBe(false);
    expect(drawerBodyProps({ pickSheet: true } as never).pickSheet).toBe(true);
  });

  it("Paste a list says how, in the screens' own words, with every message and what to do", async () => {
    const { page, SHEET_WORDS: S, SHEET_MESSAGES, BRIEF_WORDS, FIND_WORDS, PASTE_WORDS, nextWords, partLine } = await load();
    const on = page(PASTE, { pickSheet: true });
    expect(on).toMatch(new RegExp(`^## ${S.pick}$`, "m"));
    for (const w of [FIND_WORDS.button, S.pick, BRIEF_WORDS.moreWays, PASTE_WORDS.sourceLabel, PASTE_WORDS.read, nextWords(62)]) expect(on).toContain(`**${w}**`);
    expect(on).toContain(S.lead);
    expect(on).toContain(`"${partLine({ first: 2, last: 51, left: 62 })}"`);
    expect(on).toContain("https://app.example.com/help/connected-data");
    for (const [code, m] of Object.entries(SHEET_MESSAGES)) expect(on, code).toContain(m);
    const off = page(PASTE, { pickSheet: false });
    expect(off).not.toContain(S.pick);
    expect(off).not.toContain(SHEET_MESSAGES.sheet_empty);
    for (const line of [...on.split("\n"), ...off.split("\n")]) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
  });

  it("Investors and funding names it as a way to add the first ones", async () => {
    const { page, SHEET_WORDS: S } = await load();
    const [on, off] = [page(BOARD, { pickSheet: true }), page(BOARD, { pickSheet: false })];
    expect(on).toMatch(new RegExp(`\\[${S.pick}\\]\\([^)]*/help/paste-a-list[^)]*\\) reads one from the Google Drive you connected`));
    expect(off).not.toContain(S.pick);
    expect(off).toContain("takes a sheet of your own, and");
    for (const line of [...on.split("\n"), ...off.split("\n")]) expect([...dashesIn(line), ...aiTellsIn(line)], line).toEqual([]);
  });

  it("Connected data says what is read of the sheet, in Drive's own list and beside it", async () => {
    const { page, SHEET_WORDS: S, FIND_WORDS } = await load();
    const line = "The rows of a Google Sheet you pick on Find investors";
    const on = page(DATA, { pickSheet: true });
    expect(on).toContain(line);
    expect(on).toMatch(new RegExp(`^### On ${FIND_WORDS.button}$`, "m"));
    expect(on).toContain(S.lead);
    const off = page(DATA, { pickSheet: false });
    for (const w of [line, S.pick, S.lead]) expect(off).not.toContain(w);
    for (const l of [...on.split("\n"), ...off.split("\n")]) expect([...dashesIn(l), ...aiTellsIn(l)], l).toEqual([]);
  });

  it("on the server, each page reads the switch itself", async () => {
    for (const drive of [true, false]) {
      const { page, SHEET_WORDS: S } = await load(drive);
      for (const slug of [PASTE, BOARD, DATA]) expect([slug, page(slug).includes(S.pick)]).toEqual([slug, drive]);
    }
  });
});
