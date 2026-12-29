import { registrableDomain } from "@/lib/domains/registrableDomain";
import { knownConnector } from "@/lib/connectors/registry";
import { hasOwnMailchimpKey } from "@/lib/mailchimp/keyBox";
import { campaignTag, weeklyTag } from "@/lib/mailchimp/sync";
import { newsletterTag } from "@/lib/newsletter/audience";
import { forTenant, ideasInAudit, listOrganisationConnections, sendingDomainHeldElsewhere, type TenantContext } from "@/lib/tenant";
import type { DataConnection } from "@/lib/types/dataConnection";
import type { Tenant } from "@/lib/types/tenant";
import type { PeopleLeaving } from "./deleteSteps";

/**
 * What a deleted brand has outside YouGrow, which only a person can remove, in words for whoever runs
 * scripts/delete-brand.ts. Read it before the brand goes: it comes from the brand's own records. It
 * says what to look for and never what this copy uses, since that isn't known on an operator's machine.
 */

const and = new Intl.ListFormat("en-GB");

/** What it connected, and what an organisation that goes with it (`own`) did. A part it was given isn't among them: that is another's. */
export async function connectionsThatGo(ctx: TenantContext, own: readonly string[]): Promise<Array<Pick<DataConnection, "connectorId" | "status" | "serviceAccount">>> {
  const its = (await forTenant(ctx).dataConnections.find()).filter((conn) => !conn.source);
  return [...its, ...(await Promise.all(own.map((id) => listOrganisationConnections(id)))).flat()];
}

const SIGN_INS: Readonly<Record<string, string>> = { x: "X", instagram: "Instagram", linkedin: "LinkedIn", linkedin_org: "LinkedIn Pages", github: "GitHub", gitlab: "GitLab" };

/** `own` are the organisations that go with it. */
export async function byHandWords(ctx: TenantContext, brand: Tenant, own: readonly string[], people: PeopleLeaving): Promise<string[]> {
  const words: string[] = [];

  const sending: string[] = [];
  for (const { domain } of brand.emailSenderConfig?.domains ?? []) if (!(await sendingDomainHeldElsewhere([domain], brand.id))) sending.push(domain);
  if (sending.length) words.push(`In your account at the email provider: ${and.format(sending)}.`);

  const sites = [...new Set(brand.allowedOrigins.map((origin) => registrableDomain(origin)).filter((d) => d !== null))];
  if (sites.length) words.push(`On your reCAPTCHA key, if you have one: ${and.format(sites)}, unless another brand's site is on it.`);

  // With a key of its own, its people are in its own Mailchimp account, which isn't ours to touch.
  const ownMailchimp = hasOwnMailchimpKey(brand.mailchimpConfig);
  if (ownMailchimp) {
    words.push("In its own Mailchimp account, a webhook may still tell YouGrow who unsubscribes. Somebody there can delete it, in its audience's webhook settings.");
  } else if (!brand.mailchimpConfig?.requiresOwnApiKey) {
    // Deleting an idea leaves its people and its tags in the audience, so those it had before count too.
    const ideas = [...new Set([...(await forTenant(ctx).campaigns.findFields([], {})).map((idea) => idea.id), ...(await ideasInAudit(brand.id))])].sort();
    if (ideas.length) words.push(`In the shared Mailchimp audience, if you have one: the people who are there only for this brand, and its tags. Look for ${and.format([...ideas.flatMap((id) => [campaignTag(id), weeklyTag(id)]), newsletterTag(brand.id)])}.`);
  }

  const github = brand.gitConnections?.github;
  if (github?.kind === "app") words.push(`On GitHub, the YouGrow app is still installed${github.accountLogin ? ` for ${github.accountLogin}` : ""}. Somebody there can uninstall it.`);

  const connected = new Set<string>(ownMailchimp ? ["Mailchimp"] : []);
  for (const [provider, conn] of Object.entries(brand.gitConnections ?? {})) if (conn.kind !== "app") connected.add(SIGN_INS[provider] ?? provider);
  for (const platform of Object.keys(brand.socialConnections ?? {})) connected.add(SIGN_INS[platform] ?? platform);
  for (const conn of await connectionsThatGo(ctx, own)) if (conn.status === "connected") connected.add(knownConnector(conn.connectorId)?.name ?? conn.connectorId);
  if (connected.size) words.push(`YouGrow deletes its sign-ins and keys for ${and.format([...connected].sort())}, so it can't use them again. Whoever connected them can also take YouGrow off in their own settings there, or delete the key they made for it.`);

  if (people.deleted) words.push("If anybody whose account goes is on this copy's own admin list (ADMIN_ALLOWED_EMAILS or ADMIN_ALLOWED_DOMAINS), take them off it. Otherwise signing in again puts them in the main brand.");
  return words;
}
