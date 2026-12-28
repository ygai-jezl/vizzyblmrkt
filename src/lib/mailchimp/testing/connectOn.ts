/** Tests only: everything the Mailchimp row needs, so a test can switch it on in one line. Made-up values. */
export const MAILCHIMP_CONNECT_ON: Record<string, string> = {
  MAILCHIMP_CONNECT_ENABLED: "true",
  // The consent check, with the switches it needs (src/lib/consent/flags.ts).
  AUDIENCE_PERSON_LINKS_ENABLED: "true",
  AUDIENCE_ONE_VIEW_ENABLED: "true",
  ONTOLOGY_PERSON_IDS_ENABLED: "true",
  CONSENT_RECORD_ENABLED: "true",
  CONSENT_CHECK_ENABLED: "true",
  // The key it takes is kept sealed.
  MAILCHIMP_KEY_SEALED_ENABLED: "true",
  MAILCHIMP_KEY_ENC_KEY: Buffer.alloc(32, 7).toString("base64"),
};
