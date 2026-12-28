import { afterEach, describe, expect, it, vi } from "vitest";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { broadcastErrorText } from "@/lib/email/broadcastErrors";
import { mailchimpConfigCode } from "./connectable";
import { MAILCHIMP_CHECK_WORDS, MAILCHIMP_FIX_BY_RUNNER, MAILCHIMP_FIX_WORDS, MAILCHIMP_UNSUBSCRIBE_WORDS, MAILCHIMP_WORDS, mailchimpConnectError } from "./connectWords";
import { MAILCHIMP_CONNECT_ON } from "./testing/connectOn";

afterEach(() => vi.unstubAllEnvs());

const CODES = [
  "not_a_key",
  "invalid_server_prefix",
  "key_refused",
  "own_key_required",
  "audience_not_yours",
  "audience_in_use",
  "audience_reserved",
  "mailchimp_unreachable",
  "settings_changed",
  "no_reply",
  "mailchimp_key_sealing_unconfigured",
  "mailchimp_connect_disabled",
  "forbidden",
  "unauthorized",
];

describe("the Mailchimp row's words", () => {
  it("are in house style", () => {
    const w = MAILCHIMP_WORDS;
    const lines = [
      ...Object.values(w).flatMap((v) => (typeof v === "string" ? [v] : typeof v === "function" ? [] : [...v])),
      w.connected({ name: "Bike shop news", people: 2 }),
      w.option({ name: "Bike shop news", people: 1 }),
      w.confirmDisconnect(true),
      w.confirmDisconnect(false),
      ...Object.values(MAILCHIMP_CHECK_WORDS),
      ...Object.values(MAILCHIMP_FIX_WORDS),
      MAILCHIMP_FIX_BY_RUNNER,
      ...Object.values(MAILCHIMP_UNSUBSCRIBE_WORDS),
      ...CODES.map(mailchimpConnectError),
      mailchimpConnectError(null),
    ];
    for (const line of lines) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
      expect(line, line).not.toMatch(/undefined|_/);
    }
  });

  it("has words of its own for every refusal, and plain ones for anything else", () => {
    const plain = mailchimpConnectError(undefined);
    for (const code of CODES) expect(mailchimpConnectError(code), code).not.toBe(plain);
    for (const code of ["constructor", "tenant_not_found", ""]) expect(mailchimpConnectError(code)).toBe(plain);
  });
});

describe("why a newsletter can't send for want of Mailchimp", () => {
  it("says to connect it only where the brand can", () => {
    for (const [name, value] of Object.entries(MAILCHIMP_CONNECT_ON)) vi.stubEnv(name, value);
    expect(mailchimpConfigCode("shared_not_configured")).toBe("mailchimp_config:not_connected");
    expect(broadcastErrorText("mailchimp_config:not_connected")).toBe("Mailchimp isn't connected, so newsletters can't send. An admin connects it in Settings › Connections.");
    expect(mailchimpConfigCode("own_key_unreadable")).toBe("mailchimp_config:own_key_unreadable");
    // Without any one of them (the consent check too, or a stop could be missed), nobody is asked for a key.
    for (const [name, value] of Object.entries(MAILCHIMP_CONNECT_ON)) {
      vi.stubEnv(name, "");
      expect(mailchimpConfigCode("shared_not_configured"), name).toBe("mailchimp_config:shared_not_configured");
      vi.stubEnv(name, value);
    }
  });
});
