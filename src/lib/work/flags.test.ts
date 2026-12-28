import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isMcpSignInEnabled,
  isWorkAddToastEnabled,
  isWorkDeliveryEnabled,
  isWorkEnabled,
  isWorkKeysEnabled,
  isWorkQuickEditEnabled,
  isWorkRulesEnabled,
  isWorkSessionLearningEnabled,
  isWorkSessionStatusEnabled,
  isWorkSessionTitlesEnabled,
  isWorkShipPathEnabled,
  isWorkSignalsEnabled,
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

describe("Sign in with YouGrow's switch", () => {
  it("is on only with MCP_SIGN_IN_ENABLED, WORK_KEYS_ENABLED and WORK_ENABLED all exactly true", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
    expect(isMcpSignInEnabled()).toBe(true);
  });

  it("is off when unset, set to anything but true, or while Work keys are off", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "");
    expect(isMcpSignInEnabled()).toBe(false);
    for (const v of ["false", "TRUE", "1", "yes", " true"]) {
      vi.stubEnv("MCP_SIGN_IN_ENABLED", v);
      expect(isMcpSignInEnabled(), v).toBe(false);
    }
    vi.stubEnv("MCP_SIGN_IN_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "false");
    expect(isMcpSignInEnabled()).toBe(false);
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("WORK_ENABLED", "false");
    expect(isMcpSignInEnabled()).toBe(false);
  });
});

describe("Work signals' switch", () => {
  it("is on only with WORK_SIGNALS_ENABLED and WORK_ENABLED both exactly true", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_SIGNALS_ENABLED", "true");
    expect(isWorkSignalsEnabled()).toBe(true);
    for (const v of ["", "false", "TRUE", "1", "yes", " true"]) {
      vi.stubEnv("WORK_SIGNALS_ENABLED", v);
      expect(isWorkSignalsEnabled(), v).toBe(false);
    }
    vi.stubEnv("WORK_ENABLED", "false");
    vi.stubEnv("WORK_SIGNALS_ENABLED", "true");
    expect(isWorkSignalsEnabled()).toBe(false);
  });
});

describe("How you ship's switch", () => {
  it("is on only with WORK_SHIP_PATH_ENABLED and WORK_ENABLED both exactly true", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "true");
    expect(isWorkShipPathEnabled()).toBe(true);
    for (const v of ["", "false", "TRUE", "1", "yes", " true"]) {
      vi.stubEnv("WORK_SHIP_PATH_ENABLED", v);
      expect(isWorkShipPathEnabled(), v).toBe(false);
    }
    vi.stubEnv("WORK_ENABLED", "false");
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "true");
    expect(isWorkShipPathEnabled()).toBe(false);
  });

  it("stands apart from the delivery line, whose reads it uses only while that is on too", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_SHIP_PATH_ENABLED", "true");
    vi.stubEnv("WORK_DELIVERY_ENABLED", "false");
    expect(isWorkShipPathEnabled()).toBe(true);
    expect(isWorkDeliveryEnabled()).toBe(false);
  });
});

describe("the rules for coding agents' switch", () => {
  it("is on only with WORK_RULES_ENABLED and Work keys on, each exactly true", () => {
    vi.stubEnv("WORK_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("WORK_RULES_ENABLED", "true");
    expect(isWorkRulesEnabled()).toBe(true);
    for (const v of ["", "false", "TRUE", "1", "yes", " true"]) {
      vi.stubEnv("WORK_RULES_ENABLED", v);
      expect(isWorkRulesEnabled(), v).toBe(false);
    }
    vi.stubEnv("WORK_RULES_ENABLED", "true");
    vi.stubEnv("WORK_KEYS_ENABLED", "");
    expect(isWorkRulesEnabled()).toBe(false);
    vi.stubEnv("WORK_KEYS_ENABLED", "true");
    vi.stubEnv("WORK_ENABLED", "");
    expect(isWorkRulesEnabled()).toBe(false);
  });
});

describe("the switch for rules learned from coding sessions", () => {
  it("is on only when exactly true, with the list of rules and the learning loops on", () => {
    const on = { WORK_ENABLED: "true", WORK_KEYS_ENABLED: "true", WORK_RULES_ENABLED: "true", LOOPS_ENABLED: "true", WORK_SESSION_LEARNING_ENABLED: "true" };
    const set = (over: Partial<typeof on> = {}) => Object.entries({ ...on, ...over }).forEach(([k, v]) => vi.stubEnv(k, v));
    set();
    expect(isWorkSessionLearningEnabled()).toBe(true);
    for (const v of ["", "false", "TRUE", "1", " true"]) {
      set({ WORK_SESSION_LEARNING_ENABLED: v });
      expect(isWorkSessionLearningEnabled(), v).toBe(false);
    }
    for (const k of ["WORK_ENABLED", "WORK_KEYS_ENABLED", "WORK_RULES_ENABLED", "LOOPS_ENABLED"] as const) {
      set({ [k]: "" });
      expect(isWorkSessionLearningEnabled(), k).toBe(false);
    }
  });
});
