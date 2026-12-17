/**
 * Email flags. Pure + client-safe. Each is off unless "true" (listed in the switch list, turned
 * on per deployment). Renderers never read these: they get what to draw as data.
 *
 * The Email style (logo, name, colours, header options, themes, web fonts, layout buttons, the
 * sign-up confirmation and offboarding emails, and a journey's own look) is always on: its
 * switches were retired on 2026-12-16.
 */

/**
 * Server flag — newsletter hubs go out as formatted email: the Weekly screen hands the
 * broadcast HTML drawn from the hub's Markdown (headings, bold, lists, links) instead of the
 * raw Markdown, which the send path escapes so `##` and `**` reached the inbox as symbols.
 * Off: the hub's text exactly as before.
 */
export function isNewsletterMarkdownEmailEnabled(): boolean {
  return process.env.NEWSLETTER_MARKDOWN_EMAIL_ENABLED === "true";
}

/** Client mirror — the canvas preview of a newsletter hub draws the same formatted email. */
export function isNewsletterMarkdownEmailUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_NEWSLETTER_MARKDOWN_EMAIL_ENABLED === "true";
}

/**
 * Server flag: a record per email sent (`email_sends`), and the email carries only its brand and
 * that record's id as Mandrill metadata ({t, s}, under 90 bytes at the longest ids). Mandrill
 * throws away metadata over 250 bytes, and with it every open, click, bounce and complaint of
 * that email; the long form could go over. Off: the metadata is built as before. The webhook
 * reads every form whatever this is.
 */
export function isEmailSendRecordsEnabled(): boolean {
  return process.env.EMAIL_SEND_RECORDS_ENABLED === "true";
}

/**
 * Server flag: verification, offboarding and site confirmation emails carry their brand ({t}),
 * so a hard bounce or a complaint on them suppresses the address like any other. Off: they carry
 * no metadata, as before, and their bounces are skipped.
 */
export function isTransactionalTenantTagEnabled(): boolean {
  return process.env.EMAIL_TRANSACTIONAL_TENANT_TAG_ENABLED === "true";
}

/**
 * Server flag: every open, click and bounce detail is kept on the email's send record (counts,
 * first and last times, the links clicked, the device, bounce and deferral detail), beside the
 * first open and first click rows kept today. Off: only those first rows, as before.
 */
export function isEmailEngagementDetailEnabled(): boolean {
  return process.env.EMAIL_ENGAGEMENT_DETAIL_ENABLED === "true";
}

/**
 * Server flag: a sending domain's SPF and DMARC records are looked up in DNS on every check (a
 * subdomain's DMARC can come from its parent domain), so each row gets a real tick, and a
 * verified domain keeps its records on screen until every one is ticked. Off: DMARC is never
 * checked and a verified domain hides its records, as before. Domain status stays Mandrill's.
 */
export function isDomainRecordChecksEnabled(): boolean {
  return process.env.EMAIL_DOMAIN_RECORD_CHECKS_ENABLED === "true";
}
