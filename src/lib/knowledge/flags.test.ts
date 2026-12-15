import { afterEach, describe, expect, it, vi } from "vitest";
import { isKnowledgeDriveEnabled } from "./flags";

describe("isKnowledgeDriveEnabled", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is on only with its own switch and Google Drive and Slides, each exactly true", () => {
    vi.stubEnv("CONNECTORS_ENABLED", "true");
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "true");
    vi.stubEnv("KNOWLEDGE_GOOGLE_DRIVE_ENABLED", "true");
    expect(isKnowledgeDriveEnabled()).toBe(true);
    vi.stubEnv("KNOWLEDGE_GOOGLE_DRIVE_ENABLED", "TRUE");
    expect(isKnowledgeDriveEnabled()).toBe(false);
    vi.stubEnv("KNOWLEDGE_GOOGLE_DRIVE_ENABLED", "true");
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "false");
    expect(isKnowledgeDriveEnabled()).toBe(false);
    vi.stubEnv("CONNECTOR_GOOGLE_DRIVE_ENABLED", "true");
    vi.stubEnv("CONNECTORS_ENABLED", "");
    expect(isKnowledgeDriveEnabled()).toBe(false);
  });

  it("is off when nothing is set", () => {
    vi.stubEnv("KNOWLEDGE_GOOGLE_DRIVE_ENABLED", "");
    expect(isKnowledgeDriveEnabled()).toBe(false);
  });
});
