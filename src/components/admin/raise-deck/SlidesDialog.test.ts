import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { acmeView, fernhillView } from "@/lib/raise/docs/testing/view";
import { SLIDES_WORDS, UK_PROMOTION_REMINDER } from "@/lib/raise/docs/words";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", async () => {
  const { createElement: h } = await import("react");
  return { default: ({ href, children, ...rest }: { href: string; children: unknown }) => h("a", { href, ...rest }, children as never) };
});
vi.mock("@/components/admin/nav/ShellProvider", () => ({ useShell: () => null }));
const { DRIVE_CONNECT_HREF, SlidesDialog, slidesDialogLines } = await import("./SlidesDialog");
const { VersionsDrawer } = await import("./VersionsDrawer");
const { DeckStudio } = await import("./DeckStudio");

const clean = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
const CONN = "dcn_aaaaaaaaaaaaaaaaaaaa";
const base = { state: "ready" as const, dirty: false, audience: "investor" as const, title: "Acme pre-seed", version: 5, needs: 0, connectionId: CONN };

describe("Save to Google Slides: what the dialog says", () => {
  it("puts the UK reminder first on an investor deck, then what each save makes", () => {
    const r = slidesDialogLines(base);
    expect(r.canSave).toBe(true);
    expect(r.lines[0]).toBe(UK_PROMOTION_REMINDER);
    expect(r.lines[1]).toBe('Each save makes a new file in your Drive named "Acme pre-seed, version 5". YouGrow never changes it afterwards.');
    expect(r.lines).toHaveLength(2);
  });

  it("names a deck in another language's file with no English word, joined with its language's own comma", () => {
    expect(slidesDialogLines({ ...base, language: "fr" }).lines[1]).toBe('Each save makes a new file in your Drive named "Acme pre-seed, v5". YouGrow never changes it afterwards.');
    expect(SLIDES_WORDS.fileName("Acme", 5, "ar")).toBe("Acme، v5");
    expect(SLIDES_WORDS.fileName("Acme", 5, "ja")).toBe("Acme、v5");
    for (const en of [undefined, "en"]) expect(SLIDES_WORDS.fileName("Acme pre-seed", 5, en)).toBe("Acme pre-seed, version 5");
  });

  it("names the Google account a save goes to, under the line on each save, only when its address is known", () => {
    const r = slidesDialogLines({ ...base, account: "alex@example.com", needs: 1 });
    expect(r.lines[1]).toBe('Each save makes a new file in your Drive named "Acme pre-seed, version 5". YouGrow never changes it afterwards.');
    expect(r.lines[2]).toBe("It goes in the Drive of alex@example.com.");
    expect(r.lines[3]).toBe(SLIDES_WORDS.needs(1));
    expect(slidesDialogLines({ ...base, account: null }).lines).toHaveLength(2);
    expect(slidesDialogLines({ ...base, account: "" }).lines).toHaveLength(2);
    // The account is for a ready save only: no connection, someone else's or changes not saved say only that.
    expect(slidesDialogLines({ ...base, account: "alex@example.com", state: "not_signer" }).lines).toEqual([SLIDES_WORDS.notSigner]);
    expect(slidesDialogLines({ ...base, account: "alex@example.com", dirty: true }).lines).toEqual([SLIDES_WORDS.saveFirst]);
  });

  it("shows no UK reminder for a lender pack, and says where Needs go", () => {
    const r = slidesDialogLines({ ...base, audience: "lender", needs: 2 });
    expect(r.lines).not.toContain(UK_PROMOTION_REMINDER);
    expect(r.lines.at(-1)).toBe("2 slides still have Needs. They go in each slide's speaker notes, not on the slide.");
    expect(SLIDES_WORDS.needs(1)).toBe("1 slide still has Needs. They go in each slide's speaker notes, not on the slide.");
  });

  it("offers no Save with no connection, someone else's connection, or changes not saved", () => {
    expect(slidesDialogLines({ ...base, state: "connect" })).toEqual({ lines: [SLIDES_WORDS.connectFirst], canSave: false, connect: true });
    expect(slidesDialogLines({ ...base, state: "not_signer" })).toEqual({ lines: [SLIDES_WORDS.notSigner], canSave: false, connect: false });
    expect(slidesDialogLines({ ...base, dirty: true })).toEqual({ lines: [SLIDES_WORDS.saveFirst], canSave: false, connect: false });
  });

  it("renders the reminder, Cancel and Save, or a link to connect", () => {
    const props = { open: true, busy: false, onSave: () => {}, onCancel: () => {} };
    const ready = clean(renderToStaticMarkup(createElement(SlidesDialog, { ...base, ...props })));
    expect(ready).toContain(SLIDES_WORDS.title);
    expect(ready.indexOf(UK_PROMOTION_REMINDER)).toBeLessThan(ready.indexOf("Each save makes"));
    expect(ready).toContain(SLIDES_WORDS.cancel);
    expect(ready).toContain(`>${SLIDES_WORDS.save}</button>`);
    const connect = clean(renderToStaticMarkup(createElement(SlidesDialog, { ...base, ...props, state: "connect" })));
    expect(connect).toContain(`href="${DRIVE_CONNECT_HREF}"`);
    expect(connect).not.toContain("</button><button");
    const busy = clean(renderToStaticMarkup(createElement(SlidesDialog, { ...base, ...props, busy: true })));
    expect(busy).toContain(SLIDES_WORDS.saving);
  });
});

describe("Save to Google Slides on the deck page", () => {
  const studio = (over: Parameters<typeof acmeView>[0] = {}) =>
    clean(renderToStaticMarkup(createElement(DeckStudio, { initial: acmeView(over), vizzy: false, brandHref: "/admin/brand-kit" })));

  it("shows the button only when the view offers it (admins, switch on)", () => {
    expect(studio()).not.toContain(SLIDES_WORDS.button);
    expect(studio({ slidesSave: { state: "ready", connectionId: CONN, account: "alex@example.com" } })).toContain(SLIDES_WORDS.button);
    expect(studio({ slidesSave: { state: "connect" } })).toContain(SLIDES_WORDS.button);
  });

  it("hands Save the connection it names, and offers no Save without one", () => {
    // Walk the dialog's elements (no browser here) to the Save button and press it.
    type El = { type: unknown; props: { children?: unknown; onClick?: () => void } };
    const find = (node: unknown, text: string): El | null => {
      if (Array.isArray(node)) return node.map((n) => find(n, text)).find(Boolean) ?? null;
      if (!node || typeof node !== "object" || !("props" in node)) return null;
      const el = node as El;
      if (el.type === "button" && el.props.children === text) return el;
      return find(el.props.children, text);
    };
    const onSave = vi.fn();
    const props = { open: true, busy: false, onSave, onCancel: () => {} };
    find(SlidesDialog({ ...base, ...props }), SLIDES_WORDS.save)!.props.onClick!();
    expect(onSave).toHaveBeenCalledWith(CONN);
    expect(find(SlidesDialog({ ...base, ...props, connectionId: null }), SLIDES_WORDS.save)).toBeNull();
    expect(slidesDialogLines({ ...base, connectionId: null })).toEqual({ lines: [SLIDES_WORDS.accountsChanged], canSave: false, connect: false });
  });

  it("renders the Google account's line under the line on each save", () => {
    const props = { open: true, busy: false, onSave: () => {}, onCancel: () => {} };
    const out = clean(renderToStaticMarkup(createElement(SlidesDialog, { ...base, ...props, account: "alex@example.com" })));
    expect(out).toContain(SLIDES_WORDS.goesIn("alex@example.com"));
    expect(out.indexOf("Each save makes")).toBeLessThan(out.indexOf(SLIDES_WORDS.goesIn("alex@example.com")));
  });

  it("lists the copies in the Versions drawer, each with Open, and says they stay in Drive", () => {
    const view = fernhillView();
    const copies = [
      { version: 5, at: "2026-12-14T10:00:00.000Z", by: "You" as const, url: "https://docs.google.com/presentation/d/abcdefghij12/edit" },
      { version: 4, at: "2026-12-10T10:00:00.000Z", by: "A teammate" as const, url: "https://docs.google.com/presentation/d/zyxwvutsrq98/edit" },
    ];
    const out = clean(
      renderToStaticMarkup(
        createElement(VersionsDrawer, {
          open: true,
          onClose: () => {},
          deckId: view.id,
          versions: view.versions,
          version: view.version,
          canEdit: true,
          theme: view.theme,
          audience: view.audience,
          stage: view.stage,
          now: new Date("2026-12-14T12:00:00.000Z"),
          dirty: false,
          copies,
          onRestored: () => {},
        }),
      ),
    );
    expect(out).toContain("Google Slides copy of version 5");
    expect(out).toContain("by you");
    expect(out).toContain("Google Slides copy of version 4");
    expect(out).toContain("by a teammate");
    expect(out).toContain('href="https://docs.google.com/presentation/d/abcdefghij12/edit" target="_blank" rel="noopener noreferrer"');
    expect(out).toContain(SLIDES_WORDS.copiesStay);
    const none = clean(renderToStaticMarkup(createElement(VersionsDrawer, { open: true, onClose: () => {}, deckId: view.id, versions: view.versions, version: view.version, canEdit: true, theme: view.theme, audience: view.audience, stage: view.stage, now: new Date(), dirty: false, onRestored: () => {} })));
    expect(none).not.toContain(SLIDES_WORDS.copiesStay);
  });
});

describe("Save to Google Slides in the help", () => {
  it("has its Raise kit section and its Connected data line only while the switch is on", async () => {
    const { default: RaiseKitHelp } = await import("@/components/help/pages/raise-kit");
    const on = clean(renderToStaticMarkup(RaiseKitHelp({ slidesExport: true, raiseNumbers: false })));
    expect(on).toContain('id="slides"');
    expect(on).toContain(SLIDES_WORDS.notSigner);
    expect(on).toContain(SLIDES_WORDS.copiesStay);
    expect(on).toContain(SLIDES_WORDS.goesIn("alex@example.com"));
    expect(on).toContain("With two of your Google accounts connected, it names the one a save uses.");
    expect(on).not.toContain("most recently");
    // An ended sign in names the button the connection's card shows, and the help row says the same.
    const { CARD_BUTTONS } = await import("@/lib/connectors/messages");
    expect(SLIDES_WORDS.signInRefused).toContain(`Press ${CARD_BUTTONS.reconnect} on it in Connected data`);
    expect(on).toContain(`press ${CARD_BUTTONS.reconnect} on the Google Drive and Slides card`);
    // Every line a save can show has its row in Messages, so help.test checks each one.
    const shown = [
      SLIDES_WORDS.saved(5),
      SLIDES_WORDS.saveFirst,
      SLIDES_WORDS.connectFirst,
      SLIDES_WORDS.notSigner,
      SLIDES_WORDS.accountsChanged,
      SLIDES_WORDS.noPictures,
      SLIDES_WORDS.chartsSome(1),
      SLIDES_WORDS.fontSwap("Gilroy", "Plus Jakarta Sans"),
      SLIDES_WORDS.logoOff,
      SLIDES_WORDS.logoNamed,
      SLIDES_WORDS.logoMissing,
      SLIDES_WORDS.webpLogo,
      SLIDES_WORDS.notFilled,
      SLIDES_WORDS.notListed,
      SLIDES_WORDS.signInRefused,
      SLIDES_WORDS.driveFull,
      SLIDES_WORDS.refused,
      SLIDES_WORDS.apiOff,
      SLIDES_WORDS.busy,
      SLIDES_WORDS.failed,
      SLIDES_WORDS.maybeMade("Acme pre-seed, version 5"),
      SLIDES_WORDS.rateLimited,
    ];
    const rows = on.slice(on.indexOf('id="slides"'), on.indexOf('id="shop"'));
    for (const m of shown) expect(rows, m).toContain(m);
    const off = clean(renderToStaticMarkup(RaiseKitHelp({ slidesExport: false, raiseNumbers: false })));
    expect(off).not.toContain('id="slides"');
    expect(off).not.toContain(SLIDES_WORDS.button);
  });
});
