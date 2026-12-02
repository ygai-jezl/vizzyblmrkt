import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isWorkAddToastEnabled,
  isWorkEnabled,
  isWorkKeysEnabled,
  isWorkQuickEditEnabled,
  isWorkSessionStatusEnabled,
  isWorkSessionTitlesEnabled,
  isWorkTranscriptsEnabled,
  isWorkVizzyEnabled,
} from "./flags";

// Work's switches, read as the exact string "true". Quick edit on the list needs Work itself.
afterEach(() => vi.unstubAllEnvs());

describe("Work quick edit's switch", () => {
  it("is on only with WORK_QUICK_EDIT_ENABLED and WORK_ENABLED both exactly true", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_QUICK_EDIT_ENABLED", "true");
    expect(isWorkQuickEditEnabled()).toBe(true);
  });

  it("is off when unset, or set to anything but true", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_QUICK_EDIT_ENABLED", "");
    expect(isWorkQuickEditEnabled()).toBe(false);
    for (const v of ["false", "TRUE", "1", "yes", " true"]) {
      vi.stubEnv("WORK_QUICK_EDIT_ENABLED", v);
      expect(isWorkQuickEditEnabled(), v).toBe(false);
    }
  });

  it("is off while Work itself is off, and leaves Work's other switches alone", () => {
    vi.stubEnv("WORK_ENABLED", "false");
    vi.stubEnv("WORK_QUICK_EDIT_ENABLED", "true");
    vi.stubEnv("WORK_VIZZY_ENABLED", "true");
    expect(isWorkQuickEditEnabled()).toBe(false);
    expect(isWorkEnabled()).toBe(false);
    expect(isWorkVizzyEnabled()).toBe(false);
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_QUICK_EDIT_ENABLED", "false");
    expect(isWorkVizzyEnabled()).toBe(true);
    expect(isWorkQuickEditEnabled()).toBe(false);
  });
});

describe("Work add toast's switch", () => {
  it("is on only with WORK_ADD_TOAST_ENABLED and WORK_ENABLED both exactly true", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_ADD_TOAST_ENABLED", "true");
    expect(isWorkAddToastEnabled()).toBe(true);
  });

  it("is off when unset, set to anything but true, or while Work itself is off", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_ADD_TOAST_ENABLED", "");
    expect(isWorkAddToastEnabled()).toBe(false);
    for (const v of ["false", "TRUE", "1", "yes", " true"]) {
      vi.stubEnv("WORK_ADD_TOAST_ENABLED", v);
      expect(isWorkAddToastEnabled(), v).toBe(false);
    }
    vi.stubEnv("WORK_ENABLED", "false");
    vi.stubEnv("WORK_ADD_TOAST_ENABLED", "true");
    expect(isWorkAddToastEnabled()).toBe(false);
  });

  it("leaves quick edit alone", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_ADD_TOAST_ENABLED", "true");
    vi.stubEnv("WORK_QUICK_EDIT_ENABLED", "false");
    expect(isWorkQuickEditEnabled()).toBe(false);
  });
});

describe("Work session titles' switch", () => {
  it("is on only with WORK_SESSION_TITLES_ENABLED, WORK_KEYS_ENABLED and WORK_ENABLED all exactly true", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("WORK_SESSION_TITLES_ENABLED", "true");
    expect(isWorkSessionTitlesEnabled()).toBe(true);
  });

  it("is off when unset, set to anything but true, or while keys or Work are off", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("WORK_SESSION_TITLES_ENABLED", "");
    expect(isWorkSessionTitlesEnabled()).toBe(false);
    for (const v of ["false", "TRUE", "1", "yes", " true"]) {
      vi.stubEnv("WORK_SESSION_TITLES_ENABLED", v);
      expect(isWorkSessionTitlesEnabled(), v).toBe(false);
    }
    vi.stubEnv("WORK_SESSION_TITLES_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "false");
    expect(isWorkSessionTitlesEnabled()).toBe(false);
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("WORK_ENABLED", "false");
    expect(isWorkSessionTitlesEnabled()).toBe(false);
  });

  it("needs no transcripts, and leaves keys and transcripts alone", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("WORK_TRANSCRIPTS_ENABLED", "false");
    vi.stubEnv("WORK_SESSION_TITLES_ENABLED", "true");
    expect(isWorkSessionTitlesEnabled()).toBe(true);
    expect(isWorkTranscriptsEnabled()).toBe(false);
    vi.stubEnv("WORK_SESSION_TITLES_ENABLED", "false");
    expect(isWorkKeysEnabled()).toBe(true);
  });
});

describe("Work session status's switch", () => {
  it("is on only with WORK_SESSION_STATUS_ENABLED, WORK_KEYS_ENABLED and WORK_ENABLED all exactly true", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("WORK_SESSION_STATUS_ENABLED", "true");
    expect(isWorkSessionStatusEnabled()).toBe(true);
  });

  it("is off when unset, set to anything but true, or while keys or Work are off", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("WORK_SESSION_STATUS_ENABLED", "");
    expect(isWorkSessionStatusEnabled()).toBe(false);
    for (const v of ["false", "TRUE", "1", "yes", " true"]) {
      vi.stubEnv("WORK_SESSION_STATUS_ENABLED", v);
      expect(isWorkSessionStatusEnabled(), v).toBe(false);
    }
    vi.stubEnv("WORK_SESSION_STATUS_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "false");
    expect(isWorkSessionStatusEnabled()).toBe(false);
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("WORK_ENABLED", "false");
    expect(isWorkSessionStatusEnabled()).toBe(false);
  });

  it("stands apart from session titles", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("WORK_SESSION_STATUS_ENABLED", "true");
    vi.stubEnv("WORK_SESSION_TITLES_ENABLED", "false");
    expect(isWorkSessionStatusEnabled()).toBe(true);
    expect(isWorkSessionTitlesEnabled()).toBe(false);
  });
});
