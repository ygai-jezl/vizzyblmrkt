import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { connectionView, listingFor, NOW, textOf } from "./testing";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: unknown }) => createElement("a", { href, ...rest }, children as never),
}));
const { ConnectedView } = await import("./ConnectedView");
const { GOOGLE_FILE_TYPES, pickedFilesOf } = await import("./DrivePicker");
const { DRIVE_COPY, LISTING_COPY, listingGivesFiles, limitsOf, whoCanReadOf, whoCanSeeOf, youNeedOf } = await import("./words");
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

describe("a Google Drive and Slides connection on Connected", () => {
  it("offers Pick a file to check, and no property to pick and no readers to choose", () => {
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
    expect(LISTING_COPY.filesWhoCanSee).toBe("Only the admin who connected a Google account picks its files. Any admin can disconnect it.");
    expect(listingBanner({ status: "connected", reason: null, reconnected: false, files: true })).toEqual({ tone: "ok", text: LISTING_COPY.filesConnectedBanner });
    expect(listingBanner({ status: "connected", reason: null, reconnected: true, files: true })).toEqual({ tone: "ok", text: LISTING_COPY.filesReconnectedBanner });
    expect(listing.produces[0]!.lag).toBe("");
  });

  it("keeps its words in house style", () => {
    const words: string[] = [DRIVE_COPY.lead, DRIVE_COPY.pick, DRIVE_COPY.opening, DRIVE_COPY.didntLoad, DRIVE_COPY.notYours, DRIVE_COPY.picked(["Pitch deck"]), DRIVE_COPY.picked(["A", "B"]), LISTING_COPY.filesYouNeed, LISTING_COPY.filesLimit, LISTING_COPY.filesWhoCanSee, LISTING_COPY.filesConnectedBanner, LISTING_COPY.filesReconnectedBanner];
    for (const w of words) {
      expect(dashesIn(w), w).toEqual([]);
      expect(aiTellsIn(w), w).toEqual([]);
    }
    expect(DRIVE_COPY.picked(["A", "B"])).toBe("Picked A, B. YouGrow can open them now.");
  });
});
