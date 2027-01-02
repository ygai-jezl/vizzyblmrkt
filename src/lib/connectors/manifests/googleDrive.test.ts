import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectedStream, givesFiles, NOTHING_OFFERED, oauthMethod, offeredAs, parseManifest, savingCalls, type Offered } from "../manifest";
import { getConnector, listConnectors, readyMethods } from "../registry";
import { findSwitches } from "@/lib/raise/find/testing/world";
import { googleDriveManifest } from "./googleDrive";

/**
 * Google Drive and Slides, a files connector: drive.file alone, Google's own hosts, nothing to
 * read live or collect, and offered only with its switch and this copy's Google client. Nothing
 * reaches Google here.
 */

const manifest = parseManifest(googleDriveManifest);
/** The manifest as offered with saving, Knowledge and picked sheets each on or off. */
const as = (on: Partial<Offered>) => offeredAs(manifest, { ...NOTHING_OFFERED, ...on });
const withSaving = (m: typeof manifest, saving: boolean) => offeredAs(m, { ...NOTHING_OFFERED, saving });

beforeEach(() => {
  vi.stubEnv("CONNECTORS_ENABLED", "true");
  vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "true");
  vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_ID", "made-up-client.example.test");
  vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_SECRET", "made-up-client-secret");
});
afterEach(() => vi.unstubAllEnvs());

describe("the Google Drive and Slides manifest", () => {
  it("parses, gives files and no numbers, and has nothing to read live or collect", () => {
    expect(givesFiles(manifest)).toBe(true);
    expect(manifest.produces.flatMap((p) => p.measures)).toEqual([]);
    expect(collectedStream(manifest)).toBeNull();
    expect(manifest.hooks).toEqual({});
    expect(manifest.uses).toEqual(["files.pick", "files.save"]);
  });

  it("signs in with Google for drive.file alone, never a restricted or sensitive scope", () => {
    expect(manifest.connect).toHaveLength(1);
    expect(oauthMethod(manifest)).toMatchObject({ client: "google", scopes: ["https://www.googleapis.com/auth/drive.file"] });
    expect(JSON.stringify(googleDriveManifest)).not.toMatch(/auth\/drive(\.readonly)?"|auth\/presentations/);
  });

  it("calls only Google's hosts, its verify request among them, and is never shared across brands", () => {
    // The verify request and the Picker: Drive's API and the token endpoint, 15 seconds a call.
    expect(manifest.api.hosts).toEqual(["www.googleapis.com", "oauth2.googleapis.com"]);
    expect(manifest.api.timeoutMs).toBe(15_000);
    // While saving is on, the Slides API too, and only a save's calls wait 30 seconds.
    const on = withSaving(manifest, true);
    expect(on.api.hosts).toEqual(["www.googleapis.com", "oauth2.googleapis.com", "slides.googleapis.com"]);
    expect(on.api.timeoutMs).toBe(15_000);
    expect(savingCalls(on).api).toEqual({ ...on.api, timeoutMs: 30_000 });
    expect(savingCalls(withSaving(manifest, false))).toEqual(withSaving(manifest, false));
    expect(manifest.api.hosts).toContain(new URL(manifest.verify.url).hostname);
    expect(manifest.api.limits.source).toBeUndefined();
  });

  it("says what it sees, each picked file's sharing setting by kind, the new Slides files it writes, and what it never does", () => {
    expect(manifest.shares.map((s) => s.direction)).toEqual(["read", "read", "write", "never"]);
    // Who can open a picked file is read by kind only: never who by name or address.
    expect(manifest.shares[1]).toMatchObject({ what: "Each picked file's sharing setting", needs: ["https://www.googleapis.com/auth/drive.file"] });
    expect(manifest.shares[1]?.detail).toContain("never who by name");
    const write = manifest.shares.find((s) => s.direction === "write")!;
    expect(write.what).toBe("New Google Slides files, when you press Save to Google Slides on a deck");
    expect(write.where).toContain("never changes or deletes the file afterwards");
    expect(write.needs).toEqual(["https://www.googleapis.com/auth/drive.file"]);
    const never = manifest.shares.find((s) => s.direction === "never")?.where;
    expect(never).toContain("never browses or searches your Drive");
    expect(never).toContain("never deletes, moves or shares a file");
  });

  it("promises no saving while Save to Google Slides is off", () => {
    const off = withSaving(manifest, false);
    expect(off.shares.map((s) => s.direction)).toEqual(["read", "read", "never"]);
    const words = [off.summary, off.disconnect, ...off.connect.map((c) => (c.method === "oauth_pkce" ? (c.asks ?? "") : "")), ...off.shares.flatMap((s) => [s.what, s.detail ?? "", s.where]), ...off.produces.map((p) => p.description)].join(" ");
    expect(words).not.toMatch(/\bsav(e|es|ed|ing)\b|make new files|ones it makes/i);
  });

  it("says what Google's screen asks in Google's own terms, as an instruction: the files you pick, and the Slides files it makes only while saving is on", () => {
    const asksOf = (m: typeof manifest) => m.connect.map((c) => (c.method === "oauth_pkce" ? (c.asks ?? "") : ""))[0]!;
    const off = withSaving(manifest, false);
    const on = withSaving(manifest, true);
    // Off: dev's manifest exactly (582852e0c, with the data room's sharing line), api included: its
    // words, two hosts, 15 seconds, no save, no write line. What neither side changed is spread.
    expect(off).toEqual({
      ...manifest,
      uses: ["files.pick"],
      shares: manifest.shares.filter((s) => s.direction !== "write"),
      whileOn: undefined,
    });
    expect(Object.keys(off)).not.toContain("whileOn");
    expect(off.api).toEqual({ hosts: ["www.googleapis.com", "oauth2.googleapis.com"], limits: { connection: { perMinute: 30, perHour: 600 }, brand: { perMinute: 60, perHour: 1200 } }, timeoutMs: 15_000, maxBytes: 512 * 1024 });
    expect(off.shares).toEqual([
      {
        what: "The files you pick in Google's Picker",
        detail: "their name, type, link and when they were last edited",
        direction: "read",
        where: "Each file is one you chose in the Picker; YouGrow never lists the rest of your Drive.",
        needs: ["https://www.googleapis.com/auth/drive.file"],
      },
      {
        what: "Each picked file's sharing setting",
        detail: "whether anyone with the link, anyone at your organisation or anyone on the internet can open it, never who by name",
        direction: "read",
        where: "Shown under a file you pick for the data room, so you know who can open it. YouGrow never changes who can open a file.",
        needs: ["https://www.googleapis.com/auth/drive.file"],
      },
      {
        what: "The rest of your Drive",
        direction: "never",
        where: "YouGrow never browses or searches your Drive, and never deletes, moves or shares a file. Your Google password never reaches YouGrow.",
        // The parser's default for a line that needs no scope.
        needs: [],
      },
    ]);
    expect(off.summary).toBe("Pick files from your Drive in Google's Picker. YouGrow can only ever reach the files you pick.");
    expect(asksOf(off)).toBe("On Google's screen, allow YouGrow to see, edit, create and delete only the Drive files you use with it. That means only the files you pick in the Picker. YouGrow never sees the rest of your Drive.");
    expect(off.disconnect).toBe(
      "Disconnecting deletes the sign in YouGrow keeps. Your files stay in your Drive as they are, and files picked for the data room stay listed there, without checks. To end access at Google too, remove YouGrow from your Google account's third party connections.",
    );
    expect(off.uses).toEqual(["files.pick"]);
    // On: the Slides files it makes too, with the write line after both reads.
    expect(on.summary).toBe("Pick files from your Drive in Google's Picker. YouGrow can only ever reach the files you pick and the Slides files it makes for you.");
    expect(asksOf(on)).toBe("On Google's screen, allow YouGrow to see, edit, create and delete only the Drive files you use with it: the files you pick and the Slides files it makes. YouGrow never sees the rest of your Drive.");
    expect(on.uses).toEqual(["files.pick", "files.save"]);
    expect(on.shares.map((s) => s.direction)).toEqual(["read", "read", "write", "never"]);
    expect(on.disconnect).toBe(off.disconnect);
    for (const asks of [asksOf(off), asksOf(on)]) {
      // Google's consent line for drive.file: see, edit, create and delete only the files used with the app.
      expect(asks).toMatch(/^On Google's screen, allow YouGrow to see, edit, create and delete only the Drive files you use with it/);
      expect(asks.length).toBeLessThanOrEqual(200);
    }
    // A connector that doesn't save comes back as it is.
    expect(withSaving(off, true)).toBe(off);
  });

  it("reads right in all four mixes of Save to Google Slides and Knowledge", () => {
    const asksOf = (m: typeof manifest) => m.connect.map((c) => (c.method === "oauth_pkce" ? (c.asks ?? "") : ""))[0]!;
    const none = as({});
    const saving = as({ saving: true });
    const knowledge = as({ knowledge: true });
    const both = as({ saving: true, knowledge: true });
    const line = "The text of files you add to Knowledge";
    const kept = "Text read into Knowledge stays until you delete its source.";
    // Both off: what the test above pins (no whileOn at all), Knowledge's words nowhere.
    expect(Object.keys(none)).not.toContain("whileOn");
    expect(JSON.stringify(none)).not.toMatch(/Knowledge/);
    // Saving alone: the words the test above pins, and Knowledge's nowhere; only saving's block stays.
    expect(Object.keys(saving.whileOn!)).toEqual(["saving"]);
    expect(saving.disconnect).toBe(none.disconnect);
    expect(saving.shares.map((s) => s.direction)).toEqual(["read", "read", "write", "never"]);
    expect(JSON.stringify(saving)).not.toMatch(/Knowledge/);
    // Knowledge alone: its read line after the others, before what is never read, and its Disconnect
    // words; no save, no write line, and the summary and asks of a copy that doesn't save.
    expect(knowledge.shares.map((s) => [s.direction, s.what])).toEqual([
      ["read", "The files you pick in Google's Picker"],
      ["read", "Each picked file's sharing setting"],
      ["read", line],
      ["never", "The rest of your Drive"],
    ]);
    expect(knowledge.shares[2]).toEqual({
      what: line,
      detail: "the words of each Doc, Slides deck or Sheet you add, and its name",
      direction: "read",
      where: "Kept in that programme's Knowledge, so Vizzy and drafts can write from it. Read again only when an admin presses Refresh.",
      needs: ["https://www.googleapis.com/auth/drive.file"],
    });
    expect(knowledge.uses).toEqual(["files.pick"]);
    expect(knowledge.summary).toBe(none.summary);
    expect(asksOf(knowledge)).toBe(asksOf(none));
    expect(knowledge.api).toEqual(none.api);
    expect(knowledge.disconnect).toBe(
      "Disconnecting deletes the sign in YouGrow keeps. Your files stay in your Drive as they are, and data room files stay listed without checks. Text read into Knowledge stays until you delete its source. To end access at Google too, remove YouGrow from your Google account's third party connections.",
    );
    // Both: saving's summary, asks, hosts and write line, and Knowledge's line and Disconnect words.
    expect(both.shares.map((s) => s.direction)).toEqual(["read", "read", "read", "write", "never"]);
    expect(both.shares[2]?.what).toBe(line);
    expect(both.uses).toEqual(["files.pick", "files.save"]);
    expect(both.summary).toBe(saving.summary);
    expect(asksOf(both)).toBe(asksOf(saving));
    expect(both.api).toEqual(saving.api);
    expect(savingCalls(both).api.timeoutMs).toBe(30_000);
    expect(savingCalls(knowledge).api.timeoutMs).toBe(15_000);
    expect(both.disconnect).toBe(knowledge.disconnect);
    // Knowledge's words only where Knowledge is on.
    for (const m of [knowledge, both]) expect(m.disconnect).toContain(kept);
    for (const m of [none, saving]) expect(m.disconnect).not.toContain("Knowledge");
    // Every mix keeps Google's consent line, and the words Browse and Disconnect show fit their screens.
    for (const m of [none, saving, knowledge, both]) {
      expect(asksOf(m)).toMatch(/^On Google's screen, allow YouGrow to see, edit, create and delete only the Drive files you use with it/);
      expect(m.disconnect.length).toBeLessThanOrEqual(300);
      expect(m.summary.length).toBeLessThanOrEqual(160);
    }
  });

  it("adds one read line while Find investors reads a picked Google Sheet, in every mix, and nothing else", () => {
    for (const on of [{}, { saving: true }, { knowledge: true }, { saving: true, knowledge: true }]) {
      const [without, sheets] = [as(on), as({ ...on, sheets: true })];
      const added = sheets.shares.filter((s) => !without.shares.includes(s));
      expect(added).toEqual([
        {
          what: "The rows of a Google Sheet you pick on Find investors",
          detail: "its first tab, 50 rows at a time, and its name",
          direction: "read",
          where: "Shown on a card, for you to add or dismiss. What you add goes in People and Companies. YouGrow doesn't keep the sheet.",
          needs: ["https://www.googleapis.com/auth/drive.file"],
        },
      ]);
      // After the other reads, before what it writes and never does.
      const kinds = sheets.shares.map((s) => s.direction);
      expect(kinds).toEqual([...kinds].sort((a, b) => ["read", "write", "never"].indexOf(a) - ["read", "write", "never"].indexOf(b)));
      // The sheet isn't kept, so Disconnect and the rest read as they did.
      const { shares: _a, whileOn: _b, ...rest } = sheets;
      const { shares: _c, whileOn: _d, ...before } = without;
      expect(rest).toEqual(before);
    }
  });

  it("offers that line only while Find investors' own page is on", () => {
    const hasLine = () => getConnector("google-drive")!.shares.some((s) => s.what === "The rows of a Google Sheet you pick on Find investors");
    expect(hasLine()).toBe(false);
    findSwitches((k, v) => vi.stubEnv(k, v));
    expect(hasLine()).toBe(false);
    vi.stubEnv("RAISE_BRIEF_ENABLED", "true");
    expect(hasLine()).toBe(true);
    // Exactly "true" only.
    vi.stubEnv("RAISE_BRIEF_ENABLED", "TRUE");
    expect(hasLine()).toBe(false);
  });

  it("offers Knowledge's read line and Disconnect words only while Google Drive files in Knowledge is on", () => {
    const offered = () => getConnector("google-drive")!;
    const hasLine = () => offered().shares.some((s) => s.what === "The text of files you add to Knowledge");
    expect(hasLine()).toBe(false);
    expect(offered().disconnect).not.toContain("Knowledge");
    vi.stubEnv("KNOWLEDGE_GOOGLE_DRIVE_ENABLED", "true");
    expect(hasLine()).toBe(true);
    expect(offered().disconnect).toContain("Text read into Knowledge stays until you delete its source.");
    expect(offered().uses).toEqual(["files.pick"]);
    // Exactly "true" only.
    vi.stubEnv("KNOWLEDGE_GOOGLE_DRIVE_ENABLED", "TRUE");
    expect(hasLine()).toBe(false);
  });

  it("offers files.save, its write line and its words only while Save to Google Slides is on", () => {
    const offered = () => getConnector("google-drive")!;
    expect(offered().uses).toEqual(["files.pick"]);
    expect(offered().shares.some((s) => s.direction === "write")).toBe(false);
    expect(offered().summary).not.toContain("Slides files it makes");
    vi.stubEnv("RAISE_KIT_ENABLED", "true");
    vi.stubEnv("RAISE_SLIDES_EXPORT_ENABLED", "true");
    expect(offered().uses).toEqual(["files.pick", "files.save"]);
    expect(offered().shares.find((s) => s.direction === "write")?.what).toBe("New Google Slides files, when you press Save to Google Slides on a deck");
    expect(offered().summary).toContain("and the Slides files it makes for you");
    // The Raise kit off turns saving off too.
    vi.stubEnv("RAISE_KIT_ENABLED", "false");
    expect(offered().uses).toEqual(["files.pick"]);
  });

  it("is offered only with its switch and this copy's Google client", () => {
    expect(getConnector("google-drive")?.id).toBe("google-drive");
    expect(readyMethods(manifest)).toEqual(["oauth_pkce"]);
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
    expect(listConnectors().map((m) => m.id)).not.toContain("google-drive");
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "");
    expect(getConnector("google-drive")).toBeNull();
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "true");
    vi.stubEnv("CONNECTOR_GOOGLE_CLIENT_ID", "");
    expect(getConnector("google-drive")).toBeNull();
  });
});
