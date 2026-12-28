import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { helpPageMarkdown } from "./agentFiles";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { MAILCHIMP_CHECK_WORDS, MAILCHIMP_FIX_BY_RUNNER, MAILCHIMP_UNSUBSCRIBE_WORDS, MAILCHIMP_WORDS, mailchimpConnectError } from "@/lib/mailchimp/connectWords";
import { MAILCHIMP_CONNECT_ON } from "@/lib/mailchimp/testing/connectOn";

/** Connected accounts says how to connect Mailchimp only while MAILCHIMP_CONNECT_ENABLED is on. */
const page = () => helpPageMarkdown("connected-accounts", "https://app.example.com")!;

beforeEach(() => {
  for (const [name, value] of Object.entries(MAILCHIMP_CONNECT_ON)) vi.stubEnv(name, value);
});
afterEach(() => vi.unstubAllEnvs());

describe("Connected accounts: Connect Mailchimp", () => {
  it("on: the steps in the row's words, who gets added, and what each message means", () => {
    const md = page();
    expect(md).toContain("## Connect Mailchimp");
    for (const step of MAILCHIMP_WORDS.keySteps) expect(md).toContain(step);
    expect(md).toContain(`Press **${MAILCHIMP_WORDS.find}**, pick your audience, then press **${MAILCHIMP_WORDS.save}**`);
    expect(md).toContain(MAILCHIMP_WORDS.whoJoins);
    expect(md).toContain("never into a chat");
    expect(md).toContain("Mailchimp stops a key a year after you make it");
    for (const said of [
      MAILCHIMP_WORDS.notSetUp,
      MAILCHIMP_WORDS.shared,
      ...[MAILCHIMP_CHECK_WORDS.key_refused, MAILCHIMP_CHECK_WORDS.audience_gone, MAILCHIMP_CHECK_WORDS.key_locked],
      ...[MAILCHIMP_UNSUBSCRIBE_WORDS.off, MAILCHIMP_UNSUBSCRIBE_WORDS.not_set_up],
      mailchimpConnectError("key_refused"),
      mailchimpConnectError("audience_in_use"),
      MAILCHIMP_FIX_BY_RUNNER,
      MAILCHIMP_WORDS.notSeen,
    ])
      expect(md).toContain(said);
    for (const line of md.split("\n")) {
      expect(dashesIn(line), line).toEqual([]);
      expect(aiTellsIn(line), line).toEqual([]);
    }
  });

  it("off: says nothing about it", () => {
    vi.stubEnv("MAILCHIMP_CONNECT_ENABLED", "");
    expect(page()).not.toContain("Mailchimp");
  });
});
