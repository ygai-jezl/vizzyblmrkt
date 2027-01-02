import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { connectionView, listingFor, NOW, textOf } from "./testing";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { ConnectedView, DriveFiles } = await import("./ConnectedView");
const { ListingView } = await import("./ListingView");
const { connectedActions } = await import("./connectedActions");
const { CARD_BUTTONS, CONNECTOR_ERRORS, FILES_ACCOUNT_MESSAGE, FILES_ERRORS, FILES_GRANTS_MESSAGE, FILES_SIGN_IN_PICK, KEPT_AT_GOOGLE_MESSAGE, SIGNIN_REASONS, connectorMessage } = await import(
  "@/lib/connectors/messages"
);
const { FILES_UNLOCKS, filesGrantsLine, filesSignInLine } = await import("@/lib/connectors/helpText");
const { googleDriveManifest } = await import("@/lib/connectors/manifests/googleDrive");
const { default: ConnectedDataHelp } = await import("@/components/help/pages/connected-data");
const { DRIVE_OFF_MESSAGE, PICKER_NOT_FILES, PICKER_NOT_YOURS, PICKER_UNCONFIGURED } = await import("@/lib/connectors/picker");
const { GOOGLE_FILE_TYPES, pickedFilesOf } = await import("./DrivePicker");
const { CONNECTED_COPY, DRIVE_COPY, LISTING_COPY, activityWords, activityOf, bannerWords, confirmDisconnectWords, manageHintOf, connectionWords, healthLine, listingGivesFiles, limitsOf, nameAmong, readsTitleOf, readsWords, whoCanReadOf, whoCanSeeOf, youNeedOf } = await import("./words");
const { listingBanner } = await import("./listingBanner");

// google.picker's constants as Google's script defines them, for the callback's answer.
const PICKER = {
  Action: { PICKED: "picked", CANCEL: "cancel" },
  Response: { ACTION: "action", DOCUMENTS: "docs" },
  Document: { ID: "id", NAME: "name", MIME_TYPE: "mimeType", URL: "url" },
};
const DOC = { id: "1AbCdEfGhIjKlMnOpQrStUvWxYz", name: "Pitch deck", mimeType: "application/vnd.google-apps.presentation", url: "https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit" };

// A Google Drive and Slides connection for the made-up brand Acme, signed in as a made-up account.
const DRIVE = connectionView({
  id: "dcn_drdrdrdrdrdrdrdrdrdr",
  connectorId: "google-drive",
  connectorName: "Google Drive and Slides",
  label: "alex@example.com",
  gives: "files",
  canReadLive: false,
  details: { method: "oauth_pkce", account: "01234567890123456789", grants: [{ to: "members", can: "read" }] },
});
const draw = (c = DRIVE, uid = "usr_alex") => textOf(renderToStaticMarkup(createElement(ConnectedView, { connections: [c], isAdmin: true, uid, chat: true, selected: c.id, now: NOW.toISOString() })));

describe("Google's Picker answer", () => {
  it("gives each picked file's id, name, type and link, and nothing for a cancel", () => {
    expect(pickedFilesOf({ action: "picked", docs: [DOC] }, PICKER)).toEqual([{ fileId: DOC.id, name: "Pitch deck", mimeType: DOC.mimeType, url: DOC.url }]);
    expect(pickedFilesOf({ action: "cancel" }, PICKER)).toEqual([]);
    expect(pickedFilesOf({ action: "picked" }, PICKER)).toEqual([]);
  });

  it("drops a file with no id or name, and a link that isn't https", () => {
    const odd = [{ ...DOC, id: "" }, { ...DOC, name: "" }, { ...DOC, id: "../../etc" }, "nope", null, { ...DOC, url: "javascript:alert(1)" }];
    expect(pickedFilesOf({ action: "picked", docs: odd }, PICKER)).toEqual([{ fileId: DOC.id, name: "Pitch deck", mimeType: DOC.mimeType, url: "" }]);
  });

  it("shows Google's own files: Docs, Slides and Sheets", () => {
    expect(GOOGLE_FILE_TYPES).toEqual(["application/vnd.google-apps.document", "application/vnd.google-apps.presentation", "application/vnd.google-apps.spreadsheet"]);
  });
});

type ElProps = { children?: ReactNode; onClick?: () => void; disabled?: boolean; [k: string]: unknown };
/** The first element below that matches, without drawing it (its own hooks never run). */
function find(node: ReactNode, match: (el: ReactElement<ElProps>) => boolean): ReactElement<ElProps> | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const found = find(n, match);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<ElProps>(node)) return null;
  return match(node) ? node : find(node.props.children, match);
}

describe("a Google Drive and Slides connection on Connected", () => {
  it("offers Try Google's Picker, and no property to pick and no readers to choose", () => {
    const text = draw();
    expect(text).toContain(DRIVE_COPY.pick);
    expect(text).toContain(DRIVE_COPY.lead);
    expect(text).toContain("alex@example.com");
    // Its account is a Google id: never shown, its label already names the address.
    expect(text).not.toContain("01234567890123456789");
    expect(text).not.toContain("Choose a property");
    expect(text).not.toContain("Change property");
    expect(text).not.toContain("Choose who can read it");
    // Its picks are its admins' only, whatever its grants say.
    expect(whoCanReadOf(DRIVE, true)).toBe("Admins");
  });

  it("opens the Picker only for the admin who signed in, never on a teammate's Google account", () => {
    expect(DRIVE.details?.ownerUid).toBe("usr_alex");
    const other = draw(DRIVE, "usr_sam");
    expect(other).not.toContain(DRIVE_COPY.pick);
    expect(other).toContain(DRIVE_COPY.notYours);
    expect(draw()).not.toContain(DRIVE_COPY.signInAgain);
  });

  it("offers another admin Sign in again on a working connection, the sign in again path that makes them the signer", async () => {
    expect(draw(DRIVE, "usr_sam")).toContain(`${DRIVE_COPY.notYours} ${DRIVE_COPY.signInAgain}`);
    const pressed: string[] = [];
    const tree = DriveFiles({ c: DRIVE, uid: "usr_sam", busy: null, paused: false, onSignInAgain: (c) => void pressed.push(c.id) });
    const button = find(tree, (el) => el.type === "button")!;
    expect(button.props.children).toBe(DRIVE_COPY.signInAgain);
    button.props.onClick!();
    expect(pressed).toEqual([DRIVE.id]);
    // Pressed on Connected, it asks to sign in again on this connection, then goes to Google.
    const asked: unknown[][] = [];
    const left: string[] = [];
    const act = connectedActions({
      signIn: (async (...args: unknown[]) => (asked.push(args), { ok: true, status: 200, data: { url: "https://accounts.google.com/made-up" } })) as never,
      replace: () => {},
      select: () => {},
      note: () => {},
      confirm: () => true,
      leave: (url) => void left.push(url),
      push: () => {},
      refresh: () => {},
    });
    await act.reconnect(DRIVE);
    expect(asked).toEqual([["google-drive", DRIVE.id]]);
    expect(left).toEqual(["https://accounts.google.com/made-up"]);
    // While it is opening Google, and while another action runs, the button waits.
    const opening = find(DriveFiles({ c: DRIVE, uid: "usr_sam", busy: `reconnect:${DRIVE.id}`, paused: false, onSignInAgain: () => {} }), (el) => el.type === "button")!;
    expect(opening.props.children).toBe(DRIVE_COPY.openingGoogle);
    expect(opening.props.disabled).toBe(true);
  });

  it("leaves a broken connection to its banner's Reconnect, the same path, so the card has one way to sign in", () => {
    const broken = { ...DRIVE, health: { state: "broken" as const, lastOkAt: null, lastCheckedAt: "2026-11-21T09:12:00.000Z", message: "Google turned the sign in down.", pausedUntil: null } };
    const text = draw(broken, "usr_sam");
    expect(text).toContain("Reconnect");
    expect(text).not.toContain(DRIVE_COPY.signInAgain);
  });

  it("names the buttons the reader may have, exactly as the card shows them", () => {
    // The signer has Try Google's Picker, another admin Sign in again to pick files, and a connection that needs attention Reconnect.
    expect([DRIVE_COPY.pick, DRIVE_COPY.signInAgain, CONNECTED_COPY.reconnect]).toEqual([CARD_BUTTONS.pick, CARD_BUTTONS.signInAgain, CARD_BUTTONS.reconnect]);
    expect(PICKER_NOT_YOURS).toContain(`press ${CARD_BUTTONS.signInAgain} on the connection`);
    expect(FILES_ACCOUNT_MESSAGE).toContain(`Press ${CARD_BUTTONS.reconnect} and sign in`);
    // The help page's fixes name them the same way.
    const help = textOf(renderToStaticMarkup(createElement(ConnectedDataHelp)));
    expect(help).toContain(`Press ${CARD_BUTTONS.reconnect} or ${CARD_BUTTONS.signInAgain}, whichever the connection's card shows`);
  });

  it("says a save that didn't go through saved nothing", () => {
    expect(SIGNIN_REASONS.save_failed).toBe("You signed in, but saving it didn't go through, so nothing changed. Try again in a minute.");
    expect(SIGNIN_REASONS).not.toHaveProperty("already_connected");
    expect(SIGNIN_REASONS).not.toHaveProperty("save_unfinished");
  });

  it("says a sign in onto a paused connection leaves it paused, with Resume to press before picking", () => {
    expect(listingBanner({ status: "connected", reason: null, reconnected: true, files: true, paused: true })).toEqual({ tone: "ok", text: LISTING_COPY.filesReconnectedPausedBanner });
    expect(LISTING_COPY.filesReconnectedPausedBanner).toContain(`press ${CONNECTED_COPY.resume} on Connected to pick its files`);
    expect(LISTING_COPY.filesReconnectedPausedBanner).not.toContain("you pick its files now");
    // A new connection is never paused, and a numbers connector's banner is as before.
    expect(listingBanner({ status: "connected", reason: null, reconnected: false, files: true, paused: true })).toEqual({ tone: "ok", text: LISTING_COPY.filesConnectedBanner });
    expect(listingBanner({ status: "connected", reason: null, reconnected: true, paused: true })).toEqual({ tone: "ok", text: LISTING_COPY.reconnectedBanner });
  });

  it("says in Disconnect's confirm that text read into Knowledge stays, only while the connection feeds Knowledge", () => {
    const kept = "Text read into Knowledge stays until you delete its source.";
    expect(confirmDisconnectWords(DRIVE)).toBe("Disconnect Google Drive and Slides for alex@example.com? YouGrow deletes the sign in it keeps for it. Your files stay in your Drive as they are.");
    expect(confirmDisconnectWords({ ...DRIVE, feedsKnowledge: true })).toBe(
      `Disconnect Google Drive and Slides for alex@example.com? YouGrow deletes the sign in it keeps for it. Your files stay in your Drive as they are. ${kept}`,
    );
    // The same words as the note after it, from the manifest.
    expect(googleDriveManifest.whileOn.knowledge.disconnect).toContain(kept);
    // A numbers connection's confirm never mentions it.
    const zone = connectionView({ connectorId: "cloudflare", connectorName: "Cloudflare", label: "acme.example" });
    expect(confirmDisconnectWords({ ...zone, feedsKnowledge: true })).not.toContain("Knowledge");
  });

  it("never shows the signer's Google id when Google gave no address, on the card, in its words or in a banner", () => {
    // Drive's about.get may answer with no address: the label is then the connector's name.
    const bare = { ...DRIVE, label: "Google Drive and Slides" };
    const twin = { ...bare, id: "dcn_twtwtwtwtwtwtwtwtwtw" };
    const broken = { ...bare, health: { ...bare.health, state: "broken" as const, message: "Google turned the sign in down." } };
    const card = draw(bare);
    expect(card).not.toContain("01234567890123456789");
    expect(card).not.toContain("No property chosen yet");
    expect(card).toContain("Google Drive and Slides");
    expect(readsWords(bare)).toBe("");
    expect(connectionWords(bare)).toBe("Google Drive and Slides");
    expect(confirmDisconnectWords(bare)).not.toContain("01234567890123456789");
    expect(nameAmong(bare, [bare, twin])).toBe("Google Drive and Slides");
    expect(bannerWords(broken, [broken, twin])).not.toContain("01234567890123456789");
    // With an address, the address names it; a numbers connection still falls back to its account.
    expect(connectionWords(DRIVE)).toBe("Google Drive and Slides for alex@example.com");
    const zone = connectionView({ connectorId: "cloudflare", connectorName: "Cloudflare", label: "Cloudflare", details: { account: "0123456789abcdef0123456789abcdef" } });
    expect(connectionWords(zone)).toBe("Cloudflare for Zone 012345…cdef");
  });

  it("heads what it uses the same way on its Listing and its help page", () => {
    const listingText = (id: "google-drive" | "cloudflare", ready: Parameters<typeof listingFor>[1], saving = false) =>
      textOf(renderToStaticMarkup(createElement(ListingView, { listing: listingFor(id, ready, saving), connections: [], isAdmin: true, chat: false, banner: null, replace: null } as never)));
    expect(readsTitleOf(true)).toBe("What it uses");
    expect(readsTitleOf(false)).toBe(LISTING_COPY.readsTitle);
    const drive = listingText("google-drive", ["oauth_pkce"]);
    expect(drive).toContain(readsTitleOf(true));
    expect(drive).not.toContain(LISTING_COPY.readsTitle);
    expect(listingText("cloudflare", ["token_fields"])).toContain(LISTING_COPY.readsTitle);
    const help = textOf(renderToStaticMarkup(createElement(ConnectedDataHelp)));
    expect(help).toContain(readsTitleOf(true));
    expect(help).toContain(readsTitleOf(false));
    // With Save to Google Slides off, nothing saves a file, so neither page says it does.
    for (const text of [drive, help]) expect(text).not.toMatch(/save a deck|saves for you|files (it|YouGrow) makes|Save button|Save to Google Slides/i);
    // On, the Listing says so in its write line, and both pages name the Slides files it makes.
    const saving = listingText("google-drive", ["oauth_pkce"], true);
    const helpOn = textOf(renderToStaticMarkup(ConnectedDataHelp({ slidesExport: true })));
    expect(saving).toContain("New Google Slides files, when you press Save to Google Slides on a deck");
    expect(saving).toContain(LISTING_COPY.filesLimitSaving);
    for (const text of [saving, helpOn]) expect(text).toContain("the Slides files it makes for you");
    expect(helpOn).toContain("New Google Slides files, when you press Save to Google Slides on a deck");
  });

  it("words its Sign in with Google card as the help page's steps do, with no property and no read of your Drive", () => {
    const card = (id: "google-drive" | "google-analytics", ready: Parameters<typeof listingFor>[1], saving = false) => {
      const out = renderToStaticMarkup(createElement(ListingView, { listing: listingFor(id, ready, saving), connections: [], isAdmin: true, chat: false, banner: null, replace: null } as never));
      const start = out.indexOf('<section aria-labelledby="connect-sign-in"');
      expect(start, id).toBeGreaterThan(-1);
      return textOf(out.slice(start, out.indexOf("</section>", start)));
    };
    const drive = card("google-drive", ["oauth_pkce"]);
    expect(drive).toContain(FILES_SIGN_IN_PICK);
    expect(drive).toContain("On Google's screen, allow YouGrow to see, edit, create and delete only the Drive files you use with it. That means only the files you pick in the Picker. YouGrow never sees the rest of your Drive.");
    expect(card("google-drive", ["oauth_pkce"], true)).toContain("On Google's screen, allow YouGrow to see, edit, create and delete only the Drive files you use with it: the files you pick and the Slides files it makes. YouGrow never sees the rest of your Drive.");
    expect(drive).not.toMatch(/property/i);
    expect(drive).not.toMatch(/read your Google Drive/i);
    // The help page's steps for it say the same two things.
    const help = textOf(renderToStaticMarkup(createElement(ConnectedDataHelp)));
    expect(help).toContain(FILES_SIGN_IN_PICK);
    expect(help).toContain("On Google's screen, allow YouGrow to see, edit, create and delete only the Drive files you use with it. That means only the files you pick in the Picker.");
    expect(textOf(renderToStaticMarkup(ConnectedDataHelp({ slidesExport: true })))).toContain("On Google's screen, allow YouGrow to see, edit, create and delete only the Drive files you use with it: the files you pick and the Slides files it makes. YouGrow never sees the rest of your Drive.");
    // A numbers connector's card is unchanged.
    expect(card("google-analytics", ["oauth_pkce", "share_access"])).toContain("Pick the Google account that can see your property. YouGrow asks only to read your Google Analytics 4 data.");
  });

  it("offers no Picker while it is turned off here", () => {
    expect(draw({ ...DRIVE, connectorOn: false })).not.toContain(DRIVE_COPY.pick);
  });

  it("says on its Listing what you need, its limits and who can do what, in files words", () => {
    const listing = listingFor("google-drive", ["oauth_pkce"]);
    expect(listingGivesFiles(listing)).toBe(true);
    expect(listingGivesFiles(listingFor("cloudflare", ["token_fields"]))).toBe(false);
    expect(youNeedOf(listing)).toBe(LISTING_COPY.filesYouNeed);
    expect(limitsOf(listing, true)).toEqual([LISTING_COPY.filesLimit, LISTING_COPY.googleLimit]);
    expect(whoCanSeeOf(true, true)).toBe(LISTING_COPY.filesWhoCanSee);
    expect(LISTING_COPY.filesWhoCanSee).toBe("Only the admin who last signed in to a Google account picks its files. Another admin who can sign in to it signs in again to pick them. Any admin can disconnect it.");
    expect(listingBanner({ status: "connected", reason: null, reconnected: false, files: true })).toEqual({ tone: "ok", text: LISTING_COPY.filesConnectedBanner });
    expect(listingBanner({ status: "connected", reason: null, reconnected: true, files: true })).toEqual({ tone: "ok", text: LISTING_COPY.filesReconnectedBanner });
    expect(listing.produces[0]!.lag).toBe("");
  });

  it("keeps its words in house style", () => {
    const words: string[] = [DRIVE_COPY.lead, DRIVE_COPY.pick, DRIVE_COPY.opening, DRIVE_COPY.didntLoad, DRIVE_COPY.notYours, DRIVE_COPY.signInAgain, DRIVE_COPY.openingGoogle, PICKER_NOT_YOURS, SIGNIN_REASONS.save_failed, LISTING_COPY.filesReconnectedPausedBanner, DRIVE_COPY.picked(["Pitch deck"]), DRIVE_COPY.picked(["A", "B"]), LISTING_COPY.filesYouNeed, LISTING_COPY.filesLimit, LISTING_COPY.filesWhoCanSee, LISTING_COPY.filesConnectedBanner, LISTING_COPY.filesReconnectedBanner, LISTING_COPY.filesReadsTitle, CONNECTED_COPY.filesPausedByAdmin, DRIVE_COPY.notYours];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
    expect(DRIVE_COPY.picked(["A", "B"])).toBe("You picked A, B in Google's Picker. Nothing was kept.");
  });

  it("claims no check: trying the Picker names what was picked, and YouGrow opens nothing", () => {
    // Nothing asks Drive for the file after a pick, so no line says YouGrow checked it or can open it.
    const lines = [CARD_BUTTONS.pick, DRIVE_COPY.lead, DRIVE_COPY.picked(["Pitch deck"]), LISTING_COPY.filesConnectedBanner, LISTING_COPY.filesLimit, FILES_UNLOCKS];
    for (const l of lines) expect(l).not.toMatch(/\bcheck|can open|YouGrow opens|for YouGrow to/i);
    expect(LISTING_COPY.filesLimit).toBe("YouGrow can only ever reach files you pick in Google's Picker, never the rest of your Drive.");
    expect(LISTING_COPY.filesLimitSaving).toBe("YouGrow can only ever reach files you pick in Google's Picker and the Slides files it makes for you, never the rest of your Drive.");
    expect(limitsOf(listingFor("google-drive", ["oauth_pkce"]), false)[0]).toBe(LISTING_COPY.filesLimit);
    expect(limitsOf(listingFor("google-drive", ["oauth_pkce"], true), false)[0]).toBe(LISTING_COPY.filesLimitSaving);
    expect(FILES_UNLOCKS).toBe("Picking your own Google Docs, Slides and Sheets in Google's Picker");
    expect(CARD_BUTTONS.pick).toBe("Try Google's Picker");
    expect(DRIVE_COPY.lead).toContain("YouGrow doesn't open it and keeps nothing");
    expect(DRIVE_COPY.picked(["Pitch deck"])).toBe("You picked Pitch deck in Google's Picker. Nothing was kept.");
    expect(LISTING_COPY.filesConnectedBanner).toContain(`Press ${CARD_BUTTONS.pick} on Connected`);
    const help = textOf(renderToStaticMarkup(createElement(ConnectedDataHelp)));
    expect(help).toContain(`Press ${CARD_BUTTONS.pick}`);
    expect(help).toContain("Google's Picker opens on your Google account's files. Pick a Google Doc, Slides deck or Sheet. The card names the file you picked.");
    expect(help).toContain("This shows Google's Picker opens on that Google account's files, and names what you picked. YouGrow doesn't open the file here and keeps nothing.");
    expect(help).not.toMatch(/how YouGrow gets to open it|The check keeps nothing|for YouGrow to open|YouGrow uses only|want YouGrow to|Used for what/);
    expect(help).toContain("you pick your own files in Google's Picker, and YouGrow can only ever reach those.");
    expect(textOf(renderToStaticMarkup(ConnectedDataHelp({ slidesExport: true })))).toContain("you pick your own files in Google's Picker, and YouGrow can only ever reach those and the Slides files it makes for you.");
    expect(help).toContain(FILES_UNLOCKS);
  });

  it("says Resume lets a paused Drive card pick files again, while a numbers card keeps its words", () => {
    const paused = { ...DRIVE, details: { ...DRIVE.details!, pausedAt: NOW.toISOString(), pausedBy: "usr_alex" } };
    expect(healthLine(paused, NOW)).toBe("Paused by an admin. Press Resume to pick its files again.");
    expect(draw(paused)).toContain(CONNECTED_COPY.filesPausedByAdmin);
    const zone = connectionView({ connectorId: "cloudflare", connectorName: "Cloudflare", label: "Cloudflare", details: { account: "0123456789abcdef0123456789abcdef", pausedAt: NOW.toISOString(), pausedBy: "usr_alex" } });
    expect(healthLine(zone, NOW)).toBe("Paused by an admin. Press Resume to read it again.");
  });

  it("tells the help page reader that choosing who can read isn't for Drive, and that its last signer alone opens the Picker", () => {
    const help = textOf(renderToStaticMarkup(createElement(ConnectedDataHelp)));
    expect(help).toContain("choose who can read it. Not for Google Drive and Slides, which only admins use.");
    expect(help).toContain("A new connection starts with only admins. Not for Google Drive and Slides, which only admins use.");
    expect(help).toContain("The admin who connected gets nothing extra, and the connection stays when they leave the team.");
    expect(help).toContain("Google Drive and Slides is the exception: only the admin who last signed in to its Google account opens its Picker, since the Picker shows that account's whole Drive. Members and Vizzy never use it.");
    // What Check now, Pause, Disconnect and signing in again mean for it.
    expect(help).toContain("For Google Drive and Slides, it means its sign in still works.");
    expect(help).toContain(`For Google Drive and Slides: ${CONNECTED_COPY.filesManageHint} When your copy turns it off, no one can pick its files until it is turned back on.`);
    expect(help).toContain(filesSignInLine(["Google Drive and Slides"]));
  });

  it("talks about picking files, never numbers, reading or YouGrow opening a file, on every path a Drive connection can show", () => {
    const about = { name: "Google Drive and Slides", chat: true, files: true };
    // Every code its sign in, Check now and Google's Picker can reach (usable, the token keeper,
    // safeFetch and googleDrive.aboutCheck). Never token_refused (Google's 401 and 403 become
    // signin_refused and provider_error), account_needed (no live read), tool_missing (no MCP), or a
    // share or part code (a files connection is never shared).
    const reachable = [
      "disconnected",
      "paused",
      "busy",
      "secret_unopenable",
      "signin_refused",
      "signin_unconfigured",
      "vault_unconfigured",
      "rate_limited",
      "provider_error",
      "timeout",
      "network",
      "host_not_allowed",
      "redirect_refused",
      "body_too_large",
      "bad_response",
      "query_refused",
      "account_refused",
    ] as const;
    const reasons = [
      "forbidden",
      "bad_state",
      "wrong_admin",
      "wrong_browser",
      "state_expired",
      "state_used",
      "denied",
      "google_error",
      "missing_code",
      "connector_off",
      "signin_unconfigured",
      "vault_unconfigured",
      "exchange_failed",
      "scope_too_wide",
      "no_refresh_token",
      "check_failed",
      "files_scope_not_granted",
      "other_google_account",
      "save_failed",
    ] as const;
    const off = { ...DRIVE, connectorOn: false };
    const paused = { ...DRIVE, details: { ...DRIVE.details!, pausedAt: NOW.toISOString(), pausedBy: "usr_alex" } };
    const kinds = ["connected", "verified", "paused", "resumed", "disconnected", "purged"];
    const activity = [
      ...kinds.map((kind) => activityWords({ kind, code: null }, DRIVE.connectorName, "oauth_pkce", null, true)),
      activityWords({ kind: "connected", code: "signed_in_again" }, DRIVE.connectorName, "oauth_pkce", null, true),
      ...reachable.map((code) => activityWords({ kind: "failed", code }, DRIVE.connectorName, "oauth_pkce", null, true)),
      ...reachable.map((code) => activityWords({ kind: "paused", code }, DRIVE.connectorName, "oauth_pkce", null, true)),
    ];
    const listing = listingFor("google-drive", ["oauth_pkce"]);
    const listingText = textOf(renderToStaticMarkup(createElement(ListingView, { listing, connections: [], isAdmin: true, chat: true, banner: null, replace: null } as never)));
    const lines: string[] = [
      ...reachable.map((code) => connectorMessage(code, about)),
      ...reasons.map((r) => SIGNIN_REASONS[r]),
      PICKER_NOT_YOURS,
      PICKER_NOT_FILES,
      PICKER_UNCONFIGURED,
      DRIVE_OFF_MESSAGE,
      FILES_GRANTS_MESSAGE,
      KEPT_AT_GOOGLE_MESSAGE,
      googleDriveManifest.disconnect,
      googleDriveManifest.summary,
      healthLine(off, NOW)!,
      healthLine(paused, NOW)!,
      manageHintOf(DRIVE, { collect: true, planning: true }),
      confirmDisconnectWords(DRIVE),
      confirmDisconnectWords({ ...DRIVE, feedsKnowledge: true }),
      googleDriveManifest.whileOn.knowledge.disconnect,
      ...googleDriveManifest.whileOn.knowledge.shares.flatMap((l) => [l.what, l.detail, l.where]),
      ...googleDriveManifest.whileOn.sheets.shares.flatMap((l) => [l.what, l.detail, l.where]),
      ...activity,
      ...activityOf([{ ...DRIVE, details: { ...DRIVE.details!, recent: [{ kind: "failed", code: "account_refused", by: "usr_alex", at: NOW.toISOString() }] } }]).map((r) => r.text),
      ...Object.values(DRIVE_COPY).flatMap((v) => (typeof v === "string" ? [v] : [])),
      DRIVE_COPY.picked(["Pitch deck"]),
      LISTING_COPY.filesConnectedBanner,
      LISTING_COPY.filesReconnectedBanner,
      LISTING_COPY.filesReconnectedPausedBanner,
      youNeedOf(listing),
      ...limitsOf(listing, true),
      whoCanSeeOf(true, true),
      FILES_UNLOCKS,
      filesSignInLine(["Google Drive and Slides"]),
      filesGrantsLine(["Google Drive and Slides"]),
      draw(),
      draw(off),
      draw(paused),
      listingText,
    ];
    for (const l of lines) {
      expect(l, l).not.toMatch(/numbers|read its|reads nothing|nothing (more )?(was|is) read|YouGrow opens|for YouGrow to (open|use)|YouGrow (to )?uses?\b|want YouGrow to|used for what|permission to use the files|It never sees|\bopen (its|the|your) files|to open them|every read|fewer days|the question|can't read that account/i);
      expect(dashesIn(l), l).toEqual([]);
      expect(aiTellsIn(l), l).toEqual([]);
    }
    // Its own words where the general ones talk about numbers, and a numbers connection keeps those exactly.
    expect(draw()).toContain(CONNECTED_COPY.filesManageHint);
    expect(draw(off)).toContain(CONNECTED_COPY.filesTurnedOff);
    expect(connectorMessage("disconnected", about)).toBe("This connection was disconnected. Connect again to pick its files.");
    for (const code of Object.keys(FILES_ERRORS) as Array<keyof typeof FILES_ERRORS>) {
      expect(connectorMessage(code, { ...about, name: "Cloudflare", files: false })).toBe(CONNECTOR_ERRORS[code]);
    }
    expect(CONNECTOR_ERRORS.disconnected).toBe("This connection was disconnected. Connect again to read its numbers.");
    const zone = connectionView({ connectorId: "cloudflare", connectorName: "Cloudflare", label: "acme.example", details: { account: "0123456789abcdef0123456789abcdef" } });
    expect(healthLine({ ...zone, connectorOn: false }, NOW)).toBe(CONNECTED_COPY.turnedOff);
    expect(CONNECTED_COPY.turnedOff).toBe("This connector is turned off in this copy of YouGrow, so it reads nothing. It works again when it is turned back on.");
    expect(confirmDisconnectWords(zone)).toBe("Disconnect Cloudflare for acme.example? YouGrow deletes what it stored for it, and it reads nothing more.");
    expect(manageHintOf(zone, { collect: false })).toBe("Disconnect deletes what YouGrow stored for it. Pause stops every read until you resume.");
    expect(activityWords({ kind: "failed", code: "account_refused" }, "Cloudflare", "token_fields")).toBe("Cloudflare check failed: it can't read that account");
    expect(activityWords({ kind: "failed", code: "account_refused" }, DRIVE.connectorName, "oauth_pkce", null, true)).toBe("Google Drive and Slides check failed: another Google account signed in");
  });
});
