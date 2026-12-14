import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectedStream, givesFiles, oauthMethod, parseManifest } from "../manifest";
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
    expect(manifest.api.hosts).toEqual(["www.googleapis.com", "slides.googleapis.com", "oauth2.googleapis.com"]);
    expect(manifest.api.timeoutMs).toBe(30_000);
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

  it("says what Google's screen asks in Google's own terms, as an instruction, covering the files you pick and the Slides files it makes", () => {
    const asks = manifest.connect.map((c) => (c.method === "oauth_pkce" ? (c.asks ?? "") : ""))[0]!;
    // Google's consent line for drive.file: see, edit, create and delete only the files used with the app.
    expect(asks).toMatch(/^On Google's screen, allow YouGrow to see, edit, create and delete only the Drive files you use with it/);
    expect(asks).toContain("the files you pick and the Slides files it makes. YouGrow never sees the rest of your Drive.");
    expect(asks.length).toBeLessThanOrEqual(200);
    expect(manifest.summary).toContain("can only ever reach the files you pick and the Slides files it makes for you");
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
