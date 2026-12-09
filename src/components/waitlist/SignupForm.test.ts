import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { getWidgetMessages } from "@/lib/i18n/messages";
import { SignupForm, type SignupConsent, type SignupVariant } from "./SignupForm";

// The sign-up form with what people agree to (CONSENT_WORDING_ENABLED, piece F3): the words under
// the button with the privacy policy, and the offers box, never ticked for them. Without `consent`
// it is the form it always was.
const base = {
  campaignId: "camp1",
  requiredContactDetail: "EMAIL" as const,
  usesFirstnameLastname: false,
  questions: [],
  buttonColor: "#111827",
  successMessage: "You're on the list!",
  joinButtonLabel: "Join the waitlist",
  messages: getWidgetMessages("en"),
  locale: "en",
};
const consent: SignupConsent = {
  words: "Get early access and updates about Fernlight from Acme by email. Unsubscribe any time.",
  version: "d1.signup",
  privacyUrl: "https://acme.example/privacy",
  privacyLabel: "Privacy Policy",
  offers: { words: "Also email me news and offers from Acme", version: "d1.offers" },
};
const html = (props: Record<string, unknown>) => renderToStaticMarkup(createElement(SignupForm, { ...base, ...props }));

describe("SignupForm's words", () => {
  it("is the form it was without them", () => {
    for (const variant of ["full", "mini", "docked"] as SignupVariant[]) {
      const out = html({ variant });
      expect(out).not.toContain("Unsubscribe any time");
      expect(out).not.toContain('type="checkbox"');
    }
  });

  it("puts the words under the button with the privacy link, and an unticked box before it, in every shape", () => {
    for (const variant of ["full", "mini", "docked"] as SignupVariant[]) {
      const out = html({ variant, consent });
      expect(out, variant).toContain(consent.words);
      expect(out, variant).toContain('href="https://acme.example/privacy"');
      expect(out, variant).toContain("Also email me news and offers from Acme");
      expect(out, variant).toMatch(/<input type="checkbox"(?![^>]*checked="")[^>]*>/);
      expect(out.indexOf(consent.words), variant).toBeGreaterThan(out.indexOf('type="submit"'));
    }
  });

  it("has no box while the brand has it off, and no link without a privacy policy", () => {
    const out = html({ consent: { ...consent, offers: null, privacyUrl: null } });
    expect(out).toContain(consent.words);
    expect(out).not.toContain('type="checkbox"');
    expect(out).not.toContain("Privacy Policy");
  });
});
