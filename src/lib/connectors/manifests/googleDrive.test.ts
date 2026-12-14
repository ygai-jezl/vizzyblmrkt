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
    expect(manifest.uses).toEqual(["files.pick"]);
  });

  it("signs in with Google for drive.file alone, never a restricted or sensitive scope", () => {
    expect(manifest.connect).toHaveLength(1);
    expect(oauthMethod(manifest)).toMatchObject({ client: "google", scopes: ["https://www.googleapis.com/auth/drive.file"] });
    expect(JSON.stringify(googleDriveManifest)).not.toMatch(/auth\/drive(\.readonly)?"|auth\/presentations/);
  });

  it("calls only Google's hosts, its verify request among them, and is never shared across brands", () => {
    expect(manifest.api.hosts).toEqual(["www.googleapis.com", "oauth2.googleapis.com"]);
    expect(manifest.api.hosts).toContain(new URL(manifest.verify.url).hostname);
    expect(manifest.api.limits.source).toBeUndefined();
  });

  it("says what it sees and what it never does, and promises no saving before anything saves", () => {
    expect(manifest.shares.map((s) => s.direction)).toEqual(["read", "read", "never"]);
    // Who can open a picked file is read by kind only: never who by name or address.
    expect(manifest.shares[1]).toMatchObject({ what: "Each picked file's sharing setting", needs: ["https://www.googleapis.com/auth/drive.file"] });
    expect(manifest.shares[1]?.detail).toContain("never who by name");
    expect(manifest.shares.find((s) => s.direction === "never")?.where).toContain("never browses or searches your Drive");
    const words = [manifest.summary, manifest.disconnect, ...manifest.connect.map((c) => (c.method === "oauth_pkce" ? (c.asks ?? "") : "")), ...manifest.shares.flatMap((s) => [s.what, s.detail ?? "", s.where]), ...manifest.produces.map((p) => p.description)].join(" ");
    expect(words).not.toMatch(/\bsav(e|es|ed|ing)\b|make new files|ones it makes/i);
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
