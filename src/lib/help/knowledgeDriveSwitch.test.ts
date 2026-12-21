import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";

/**
 * Google Drive files in Knowledge (isKnowledgeDriveEnabled: KNOWLEDGE_GOOGLE_DRIVE_ENABLED and
 * Google Drive and Slides on) on the Programmes and knowledge and Connected data pages. A server
 * switch, so the How to drawer gets it from the admin shell (knowledgeDrive), as roomDrive does,
 * and each page reads it itself on the server. Each case loads the modules afresh.
 */
async function load(on: boolean) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HELP_PAGES_ENABLED", "true");
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "true");
  vi.stubEnv("KNOWLEDGE_GOOGLE_DRIVE_ENABLED", on ? "true" : "false");
  const [bodies, drawer, words] = await Promise.all([import("@/components/help/bodies"), import("@/components/help/HowToDrawer"), import("@/lib/knowledge/driveSource")]);
  return { ...bodies, ...drawer, ...words };
}

const html = (body: (p: Record<string, unknown>) => unknown, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(body as never, props));
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");

// Each case loads the help bodies afresh, which can take several seconds on a busy machine.
describe("Google Drive in Knowledge's help switch", { timeout: 30_000 }, () => {
  afterEach(() => vi.unstubAllEnvs());

  it("the drawer passes the shell's knowledgeDrive, off when there is no shell", async () => {
    const { drawerBodyProps } = await load(false);
    expect(drawerBodyProps(null).knowledgeDrive).toBe(false);
    expect(drawerBodyProps({ knowledgeDrive: true } as never).knowledgeDrive).toBe(true);
  });

  it("the knowledge page says how an admin adds a file, what is read, Refresh, Disconnect, and each message", async () => {
    const { HELP_BODIES, KNOWLEDGE_DRIVE_WORDS: W, KNOWLEDGE_DRIVE_MESSAGES: M } = await load(false);
    const markup = html(HELP_BODIES["programmes-and-knowledge"] as never, { knowledgeDrive: true });
    const on = text(markup);
    expect(markup).toContain('id="google-drive"');
    expect(markup).toContain('href="/help/connected-data#google-drive"');
    expect(on).toContain(`choose ${W.tab} in the first list`);
    expect(on).toContain(`Press ${W.pick}`);
    expect(on).toContain(W.kinds);
    expect(on).toContain("It can only ever reach files you pick, never the rest of your Drive.");
    expect(on).toContain(`press ${W.refresh} on its source. Any admin can`);
    expect(on).toContain("the file's text stays in knowledge");
    expect(on).toContain("never as instructions");
    expect(on).toContain("only admins add and refresh them");
    expect(on).toContain(W.read("just now"));
    expect(on).toContain("Knowledge reads web addresses and files picked from Google Drive, not uploaded files.");
    for (const line of [W.adminsOnly, W.disconnected, W.stale]) expect(on).toContain(line);
    // Every message the Google Drive choice and a Drive source's card can show has its row.
    for (const [code, m] of Object.entries(M)) expect(on, code).toContain(m);
    const off = text(html(HELP_BODIES["programmes-and-knowledge"] as never, { knowledgeDrive: false }));
    expect(off).not.toContain(W.tab);
    expect(off).not.toContain(M.too_large!);
    expect(off).toContain("Knowledge reads web addresses, not uploaded files.");
    for (const s of [on, off]) {
      expect(dashesIn(s)).toEqual([]);
      expect(aiTellsIn(s)).toEqual([]);
    }
  });

  it("the Connected data page says what Knowledge keeps and that Disconnect leaves it, only with it on", async () => {
    const { HELP_BODIES } = await load(true);
    const markup = html(HELP_BODIES["connected-data"] as never, { knowledgeDrive: true });
    const on = text(markup);
    expect(on).toContain("In Knowledge");
    expect(on).toContain("Disconnecting keeps the text already read");
    expect(markup).toContain('href="/help/programmes-and-knowledge#google-drive"');
    expect(dashesIn(on)).toEqual([]);
    expect(aiTellsIn(on)).toEqual([]);
    expect(text(html(HELP_BODIES["connected-data"] as never, { knowledgeDrive: false }))).not.toContain("In Knowledge");
  });

  it("the Connected data page lists Knowledge's read line and its Disconnect words only with it on, beside Save to Google Slides or not", async () => {
    const { HELP_BODIES } = await load(true);
    const page = (knowledgeDrive: boolean, slidesExport: boolean) => text(html(HELP_BODIES["connected-data"] as never, { knowledgeDrive, slidesExport }));
    const line = "The text of files you add to Knowledge";
    const kept = "Text read into Knowledge stays until you delete its source.";
    const slides = "New Google Slides files, when you press Save to Google Slides on a deck";
    for (const slidesExport of [false, true]) {
      const on = page(true, slidesExport);
      const off = page(false, slidesExport);
      expect(on).toContain(line);
      expect(on).toContain(kept);
      expect(off).not.toContain(line);
      expect(off).not.toContain(kept);
      // Saving's write line follows its own switch only.
      for (const s of [on, off]) expect(s.includes(slides)).toBe(slidesExport);
      for (const s of [on, off]) {
        expect(dashesIn(s)).toEqual([]);
        expect(aiTellsIn(s)).toEqual([]);
      }
    }
  });

  it("on the server, each page reads the switch itself", async () => {
    expect(html((await load(true)).HELP_BODIES["programmes-and-knowledge"] as never)).toContain('id="google-drive"');
    expect(html((await load(false)).HELP_BODIES["programmes-and-knowledge"] as never)).not.toContain('id="google-drive"');
  });
});
