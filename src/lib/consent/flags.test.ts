import { afterEach, describe, expect, it, vi } from "vitest";
import { isConsentRecordEnabled, isConsentWordingEnabled } from "./flags";

/** The record's own switches, which F3's words need too. */
const RECORD = ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "CONSENT_RECORD_ENABLED"];

describe("CONSENT_WORDING_ENABLED (F3)", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is on only when it is exactly \"true\" and the record is on", () => {
    for (const s of RECORD) vi.stubEnv(s, "true");
    vi.stubEnv("CONSENT_WORDING_ENABLED", "true");
    expect(isConsentRecordEnabled()).toBe(true);
    expect(isConsentWordingEnabled()).toBe(true);
    for (const v of ["false", "TRUE", "1", ""]) {
      vi.stubEnv("CONSENT_WORDING_ENABLED", v);
      expect(isConsentWordingEnabled(), v).toBe(false);
    }
  });

  it("behaves as off while the record is off", () => {
    for (const s of RECORD) vi.stubEnv(s, "true");
    vi.stubEnv("CONSENT_RECORD_ENABLED", "false");
    vi.stubEnv("CONSENT_WORDING_ENABLED", "true");
    expect(isConsentWordingEnabled()).toBe(false);
  });
});
