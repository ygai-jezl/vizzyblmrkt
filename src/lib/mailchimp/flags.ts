/**
 * Server switch: an admin connects the brand's own Mailchimp account on Settings › Connections
 * (Work task 57): paste an API key, pick an audience, change or disconnect it. Off: the row isn't
 * there, its route answers 503, and a brand's Mailchimp settings are saved as before.
 * Pure + client-safe. Listed in the switch list, turned on per deployment.
 */
export function isMailchimpConnectEnabled(): boolean {
  return process.env.MAILCHIMP_CONNECT_ENABLED === "true";
}
