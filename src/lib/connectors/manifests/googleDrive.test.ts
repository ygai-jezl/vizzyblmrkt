import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectedStream, givesFiles, oauthMethod, parseManifest, savingCalls, withSaving } from "../manifest";
import { getConnector, listConnectors, readyMethods } from "../registry";
import { googleDriveManifest } from "./googleDrive";

/**
 * Google Drive and Slides, a files connector: drive.file alone, Google's own hosts, nothing to
 * read live or collect, and offered only with its switch and this copy's Google client. Nothing
 * reaches Google here.
 */

const manifest = parseManifest(googleDriveManifest);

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

  it("says what it sees, the new Slides files it writes, and what it never does", () => {
    expect(manifest.shares.map((s) => s.direction)).toEqual(["read", "write", "never"]);
    const write = manifest.shares.find((s) => s.direction === "write")!;
    expect(write.what).toBe("New Google Slides files, when you press Save to Google Slides on a deck");
    expect(write.where).toContain("never changes or deletes the file afterwards");
    expect(write.needs).toEqual(["https://www.googleapis.com/auth/drive.file"]);
    expect(manifest.shares.find((s) => s.direction === "never")?.where).toContain("never deletes, moves or shares a file");
  });

  it("says what Google's screen asks in Google's own terms, as an instruction: the files you pick, and the Slides files it makes only while saving is on", () => {
    const asksOf = (m: typeof manifest) => m.connect.map((c) => (c.method === "oauth_pkce" ? (c.asks ?? "") : ""))[0]!;
    const off = withSaving(manifest, false);
    const on = withSaving(manifest, true);
    // Off: dev's 5a manifest exactly (e57d5199f), api included: its words, two hosts, 15 seconds, no save, no write line.
    expect(off).toEqual({
      ...manifest,
      uses: ["files.pick"],
      shares: manifest.shares.filter((s) => s.direction !== "write"),
      whileSaving: undefined,
    });
    expect(Object.keys(off)).not.toContain("whileSaving");
    expect(off.api).toEqual({ hosts: ["www.googleapis.com", "oauth2.googleapis.com"], limits: { connection: { perMinute: 30, perHour: 600 }, brand: { perMinute: 60, perHour: 1200 } }, timeoutMs: 15_000, maxBytes: 512 * 1024 });
    expect(off.shares.map((s) => s.what)).toEqual(["The files you pick in Google's Picker", "The rest of your Drive"]);
    expect(off.summary).toBe("Pick files from your Drive in Google's Picker. YouGrow can only ever reach the files you pick.");
    expect(asksOf(off)).toBe("On Google's screen, allow YouGrow to see, edit, create and delete only the Drive files you use with it. That means only the files you pick in the Picker. YouGrow never sees the rest of your Drive.");
    expect(off.uses).toEqual(["files.pick"]);
    expect(off.shares.map((s) => s.direction)).toEqual(["read", "never"]);
    // On: the Slides files it makes too, with the write line.
    expect(on.summary).toBe("Pick files from your Drive in Google's Picker. YouGrow can only ever reach the files you pick and the Slides files it makes for you.");
    expect(asksOf(on)).toBe("On Google's screen, allow YouGrow to see, edit, create and delete only the Drive files you use with it: the files you pick and the Slides files it makes. YouGrow never sees the rest of your Drive.");
    expect(on.uses).toEqual(["files.pick", "files.save"]);
    expect(on.shares.map((s) => s.direction)).toEqual(["read", "write", "never"]);
    for (const asks of [asksOf(off), asksOf(on)]) {
      // Google's consent line for drive.file: see, edit, create and delete only the files used with the app.
      expect(asks).toMatch(/^On Google's screen, allow YouGrow to see, edit, create and delete only the Drive files you use with it/);
      expect(asks.length).toBeLessThanOrEqual(200);
    }
    // A connector that doesn't save comes back as it is.
    expect(withSaving(off, true)).toBe(off);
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
