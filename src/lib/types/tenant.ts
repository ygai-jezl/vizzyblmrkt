import { MAKING_MAX } from "@/lib/signupLinks/types";
import { MAX_TAG_CLAIMS_KEPT, TAG_ORIGIN_RE } from "./pageTag";
import { SiteAddressSchema } from "./siteAddress";
import { SearchMarketSchema } from "./brandSignal";
import { AutopilotSettingsSchema } from "./autopilot";
import { ResultPickSchema } from "./brandResult";
import { z } from "zod";
import { ImageStyleSuggestionSchema, StoredImageStyleSchema } from "./imageStyle";
import { NotesRestSchema } from "./brandNote";
import { PlanIdSchema } from "./organisation";
import { RuleNumbersSchema } from "./ruleNumbers";
import { BusinessProfileSchema, OnboardingVoiceDaySchema, SidebarRevealSchema } from "./businessProfile";
import { RaiseBriefSchema } from "./raiseBrief";

/**
 * Core tenant (brand / workspace). Lives in the root-level `tenants` collection.
 * This is the GLOBAL registry — it is the one set of documents that is NOT
 * tenant-scoped, because resolving "which tenant is this request for?" must
 * happen before a tenant context exists. See src/lib/tenant/registry.ts.
 */
export const TenantStatus = z.enum(["active", "suspended", "trial"]);
export type TenantStatus = z.infer<typeof TenantStatus>;

/**
 * Data-residency region. Logical code (decoupled from the physical Firestore
 * location) so the location stays swappable. Each region maps to its own
 * Firestore named database — see src/lib/tenant/region.ts.
 *
 * IMMUTABLE: a tenant's region is set at creation and never changes, because a
 * Firestore database's location cannot be moved. Per-tenant residency — all of
 * a brand's data lives in its one region.
 */
export const Region = z.enum(["us", "eu", "asia"]);
export type Region = z.infer<typeof Region>;

/**
 * Per-tenant MailChimp / email-provider config. Optional so tenant documents
 * predating this field still parse. By default a tenant uses the SHARED
 * MailChimp account (env-configured). When `requiresOwnApiKey` is true the
 * tenant is gated OFF the shared account and MUST bring its own credentials
 * (`apiKey` + `audienceId`). See src/lib/mailchimp/config.ts.
 *
 * The key is stored SEALED in `apiKeyEnc` (src/lib/mailchimp/keyBox.ts). A plain
 * `apiKey` is only left on brands saved before sealing was switched on, until
 * they save again or scripts/seal-mailchimp-keys.ts seals it.
 */
export const MailchimpTenantConfigSchema = z.object({
  requiresOwnApiKey: z.boolean().default(false),
  /** Legacy plain text key. Never written while MAILCHIMP_KEY_SEALED_ENABLED is on. */
  apiKey: z.string().optional(),
  /** The key, sealed (ciphertext / iv / GCM tag, all base64), bound to the tenant id. */
  apiKeyEnc: z.object({ ct: z.string(), iv: z.string(), tag: z.string() }).optional(),
  serverPrefix: z.string().optional(),
  audienceId: z.string().optional(),
  /**
   * The account newsletters go out from changed (a key, an audience, a disconnect), so people who
   * stopped meanwhile may lack the stop tag there: when it changed. The next broadcast brings
   * Mailchimp in line with the consent record first, then clears it (src/lib/consent/mailchimpCatchUp.ts).
   */
  stopsDue: z.string().optional(),
});
export type MailchimpTenantConfig = z.infer<typeof MailchimpTenantConfigSchema>;

/**
 * Per-tenant Unified CRM gates. Optional so existing tenant docs parse; all
 * gates default OFF. These enforce the residency/privacy/abuse controls:
 * enrichment + engagement polling ship data to US/global vendors, so they are
 * OPT-IN and — for EU tenants — additionally require BYO vendor keys + a manual
 * DPA acknowledgement before any cross-region transfer. See the CRM plan §H.
 */
export const CrmTenantConfigSchema = z.object({
  /** Allow Agent-1 company enrichment (Gemini/Vertex). Default false. */
  enrichmentEnabled: z.boolean().default(false),
  /** Allow engagement polling (Mandrill/MailChimp). Default false. */
  engagementSyncEnabled: z.boolean().default(false),
  /** EU only: signed off that a DPA/SCC basis exists for vendor transfers. */
  gdprDpaVerified: z.boolean().default(false),
  /** Optional override of the per-tenant daily unique-company enrich cap. */
  dailyEnrichCap: z.number().int().positive().optional(),
});
export type CrmTenantConfig = z.infer<typeof CrmTenantConfigSchema>;

/**
 * One DNS record a tenant must publish to authenticate a custom sending domain
 * (SPF / DKIM / DMARC). `valid` reflects what the email provider (Mandrill) last
 * observed, or, with EMAIL_DOMAIN_RECORD_CHECKS_ENABLED, what our own DNS lookup
 * found for SPF and DMARC. See src/lib/email/senderDomains.ts.
 */
export const SenderDnsRecordSchema = z.object({
  type: z.enum(["TXT", "CNAME", "MX"]),
  host: z.string(),
  value: z.string(),
  valid: z.boolean().default(false),
  /**
   * DMARC row only: the parent domain whose DMARC record covers this subdomain
   * (mail servers fall back to it when the subdomain has none of its own).
   */
  inheritedFrom: z.string().optional(),
});
export type SenderDnsRecord = z.infer<typeof SenderDnsRecordSchema>;

/**
 * How a tenant proved control of a domain, gating the WEB-ROUTING capability
 * (its origin in allowedOrigins + on the reCAPTCHA key). `email_match`: the
 * creating admin's verified-email registrable domain equals the claimed domain.
 * `dns_txt`: the admin published our challenge TXT. `mandrill_dns`: the domain
 * is already email-verified via Mandrill (publishing those records proves DNS
 * control). See src/lib/domains/ownership.ts.
 */
export const DomainOwnershipSchema = z.object({
  method: z.enum(["email_match", "dns_txt", "mandrill_dns"]),
  verifiedAt: z.string(),
  /** Firebase UID of the admin who proved ownership. */
  verifiedBy: z.string(),
  /** Matched email domain or the challenge TXT host, for the audit trail. */
  evidence: z.string().optional(),
});
export type DomainOwnership = z.infer<typeof DomainOwnershipSchema>;

/**
 * What a domain is enabled for. `email`: send From it (Mandrill DKIM/SPF).
 * `webRouting`: serve the widget from it (origin in allowedOrigins + on the
 * reCAPTCHA key). Defaulted so domain docs predating this field parse as
 * no-capabilities (email status is still driven by the existing fields).
 */
export const DomainCapabilitiesSchema = z.object({
  email: z.boolean().default(false),
  webRouting: z.boolean().default(false),
});
export type DomainCapabilities = z.infer<typeof DomainCapabilitiesSchema>;

/**
 * A custom domain the tenant is verifying / has verified. Originally email-only
 * (Mandrill DKIM+SPF + ownership — `status`/`dkimValid`/`spfValid`/`records`/
 * `verifyTxtKey`); now also a first-class verified domain that can carry the
 * web-routing capability once OWNERSHIP is proven. `records` is what the admin
 * publishes at their DNS host. Until "verified" it must not be a From address.
 */
export const SenderDomainSchema = z.object({
  domain: z.string(),
  status: z.enum(["pending", "verified", "failed"]).default("pending"),
  dkimValid: z.boolean().default(false),
  spfValid: z.boolean().default(false),
  records: z.array(SenderDnsRecordSchema).default([]),
  addedAt: z.string(),
  lastCheckedAt: z.string().optional(),
  /** Mandrill's per-domain ownership token; published as `mandrill_verify.<key>`. */
  verifyTxtKey: z.string().optional(),
  /** Last provider status/error detail surfaced to the admin. */
  detail: z.string().optional(),
  /** Proof of DNS control — gates the web-routing capability. */
  ownership: DomainOwnershipSchema.optional(),
  /**
   * What this domain is enabled for (email sending / web routing). Optional so
   * existing domain docs (and email-only callers) parse untouched; absent ⇒ no
   * web-routing capability.
   */
  capabilities: DomainCapabilitiesSchema.optional(),
  /**
   * The token in this brand's own DNS-TXT record. Issued when web routing or sending asks for that
   * record, and cleared once routing is proven, unless sending asked for it too (`ownRecord`).
   */
  dnsTxtToken: z.string().optional(),
  /**
   * Set when the email provider's word on this domain isn't enough for this brand, because someone
   * else here may have earned it: every brand shares one account there. The brand then shows a DNS
   * record of its own (`dnsTxtToken`). `needed` until it is found, `unread` when the last look
   * couldn't be made, `found` for good. Decided in sendingProof in src/lib/domains/ownership.ts.
   */
  ownRecord: z.enum(["needed", "unread", "found"]).optional(),
  /** When the domain first counted as verified for this brand. From then on the provider's word is enough. */
  verifiedAt: z.string().optional(),
  /**
   * When the provider first stopped calling this verified domain verified. One lookup of its records
   * can go wrong, so it stays verified until a second answer, a few minutes later, says the same
   * (src/lib/domains/look.ts).
   */
  doubtedAt: z.string().optional(),
  /** When web routing was last revoked (origins pulled from allowedOrigins). */
  revokedAt: z.string().optional(),
});
export type SenderDomain = z.infer<typeof SenderDomainSchema>;

/**
 * Tenant-level (global) email sender identity + verified sending domains. Reused
 * across every launch; a launch may override the name/address/reply-to per
 * campaign (see Campaign.email* fields). Optional so tenant documents predating
 * this field still parse.
 */
export const EmailSenderConfigSchema = z.object({
  /** Display name on outbound mail, e.g. "Acme Team". */
  senderName: z.string().optional(),
  /** Local-part of the From address, e.g. "hello". */
  fromLocalPart: z.string().optional(),
  /** Verified domain the From address sends from, e.g. "mail.acme.com". */
  fromDomain: z.string().optional(),
  /** Reply-To address shown to recipients. */
  replyTo: z.string().optional(),
  /**
   * Physical postal address printed in the footer of lifecycle (connected-product)
   * emails — required for marketing mail in several jurisdictions (CAN-SPAM).
   */
  postalAddress: z.string().max(300).optional(),
  /**
   * Public Privacy Policy URL, rendered as the "Privacy Policy" link in every
   * marketing email footer. Required going forward (enforced in the Domains
   * settings form + PUT route); optional here so tenant docs predating the
   * field still parse; the footer falls back to EMAIL_DEFAULT_PRIVACY_URL.
   */
  privacyPolicyUrl: z.string().url().optional(),
  domains: z.array(SenderDomainSchema).default([]),
});
export type EmailSenderConfig = z.infer<typeof EmailSenderConfigSchema>;

/** One repo an admin selected on a git connection (lowercased `fullPath` is the key). */
export const GitSelectedRepoSchema = z.object({
  fullPath: z.string().min(3).max(512),
  owner: z.string().max(255),
  private: z.boolean(),
  defaultBranch: z.string().max(255).nullable(),
  webUrl: z.string().url(),
});
export type GitSelectedRepo = z.infer<typeof GitSelectedRepoSchema>;

/** Why a git connection was marked as needing reconnecting. */
export const GIT_RECONNECT_REASONS = ["refresh_failed", "provider_rejected"] as const;
export type GitReconnectReason = (typeof GIT_RECONNECT_REASONS)[number];

/** Written only by markTenantGitReconnect; cleared by a token swap, a clear or a reconnect. */
export const GitReconnectMarkSchema = z.object({
  at: z.string(),
  reason: z.enum(GIT_RECONNECT_REASONS),
});
export type GitReconnectMark = z.infer<typeof GitReconnectMarkSchema>;

/** At most this many repositories are kept on a GitHub App connection's list: the most the installation
 *  listing reads (5 pages of 100), and GitHub's limit on `repository_ids` for one installation token. */
export const MAX_SEEN_REPOS = 500;

/** One repository a GitHub App install covered when its list was taken: GitHub's id, which survives a
 *  rename, and its path then, lowercased as repoPathFromUrl gives it. */
export const GitSeenRepoSchema = z.object({
  id: z.number().int().positive(),
  fullPath: z.string().min(3).max(512),
});
export type GitSeenRepo = z.infer<typeof GitSeenRepoSchema>;

/**
 * GitHub App only, written only with GITHUB_APP_LINK_ENABLED on (ADR-0030, addendum of 2026-11-30): the
 * repositories the install had when an admin who sees all of it linked it, or came back from changing it
 * on GitHub. Every read through the install is limited to these; one added since is held back until such
 * an admin links it again. Replaced whole, never merged.
 */
export const GitSeenReposSchema = z.object({
  repos: z.array(GitSeenRepoSchema).max(MAX_SEEN_REPOS),
  /** The install had more repositories than the list holds: the first 500 GitHub listed were kept. */
  capped: z.boolean().optional(),
  takenAt: z.string(),
  /** Firebase UID of the admin whose whole-install check the list follows. */
  takenBy: z.string().optional(),
});
export type GitSeenRepos = z.infer<typeof GitSeenReposSchema>;

/**
 * A per-tenant OAuth connection to a git host (GitHub/GitLab), used to clone
 * PRIVATE repos during knowledge ingestion. The access token is stored ENCRYPTED
 * (AES-256-GCM; see src/lib/integrations/crypto.ts) — never plaintext. The worker
 * decrypts it at clone time.
 *
 * Not strict on purpose: older code drops keys it doesn't know (refreshEnc,
 * expiresAt, reconnect), so a revert still reads documents written by newer code.
 */
export const GitConnectionSchema = z.object({
  provider: z.enum(["github", "gitlab"]),
  /**
   * oauth (legacy): an encrypted user token. app: a GitHub App installation —
   * read-only by construction; no token is stored, one is minted per clone.
   */
  kind: z.enum(["oauth", "app"]).optional(),
  /** GitHub App installation id (kind "app"). Not a secret. */
  installationId: z.number().int().positive().optional(),
  /** Encrypted access token (ciphertext / iv / GCM tag), all base64. Absent for kind "app". */
  enc: z.object({ ct: z.string(), iv: z.string(), tag: z.string() }).optional(),
  /**
   * GitLab only: the encrypted refresh token, sealed with AAD
   * gitRefreshAad(tenantId, "gitlab") so it opens only on its own brand. Only the
   * app reads it (src/lib/integrations/tokenRefresh.ts); the worker reads `enc`.
   */
  refreshEnc: z
    .object({ ct: z.string(), iv: z.string(), tag: z.string() })
    .nullable()
    .optional(),
  /** GitLab only: ISO expiry of the access token in `enc` (about 2 hours after it was issued). */
  expiresAt: z.string().nullable().optional(),
  /** Set when the provider refused a refresh or rejected the token: an admin must reconnect.
   *  Lenient on read, so a value this code doesn't know never breaks the tenant read. */
  reconnect: GitReconnectMarkSchema.optional().catch(undefined),
  /** The connected account handle (for display). */
  accountLogin: z.string().optional(),
  /**
   * GitHub App only: the kind of account the install is on, so the manage link can open the
   * install's own settings page. Written only by a save with GITHUB_APP_LINK_ENABLED on; lenient on
   * read, so a value this code doesn't know never breaks the tenant read.
   */
  accountType: z.enum(["User", "Organization"]).optional().catch(undefined),
  /**
   * GitHub App only: the repositories this brand may read through the install (GitSeenReposSchema).
   * Lenient on read: a value this code can't read is dropped, and with GITHUB_APP_LINK_ENABLED on a
   * connection without one lists nothing until an admin connects again, so a bad value fails closed.
   * The knowledge scraper reads the raw value and refuses on one it can't read.
   */
  seenRepos: GitSeenReposSchema.optional().catch(undefined),
  /**
   * GitHub App only, written by Work's delivery lane (ADR-0038): whether the installation has
   * accepted the delivery reads (pull requests, checks and commit statuses), and when the lane saw
   * that change. Written only when acceptance changes and while the connection is still that
   * installation; never when the App itself doesn't ask for the reads. Goes with the connection.
   * Lenient on read.
   */
  delivery: z.object({ accepted: z.boolean(), at: z.string() }).optional().catch(undefined),
  scope: z.string().optional(),
  /** Firebase UID of the admin who connected. */
  connectedBy: z.string().optional(),
  connectedAt: z.string(),
  /**
   * The repos (across the account's orgs/groups) this connection may be used for.
   * undefined = legacy connection (any repo); [] = none chosen yet (token unused).
   * See src/lib/integrations/repos.ts.
   */
  repos: z.array(GitSelectedRepoSchema).max(200).optional(),
  reposUpdatedAt: z.string().optional(),
});
export type GitConnection = z.infer<typeof GitConnectionSchema>;

/**
 * A per-tenant OAuth 2.0 connection to a social platform (X now; Instagram/LinkedIn
 * later), used to publish on the account owner's behalf. Access + refresh tokens are
 * stored ENCRYPTED (AES-256-GCM; src/lib/social/crypto.ts) — never plaintext.
 */
/** A LinkedIn Company Page the connected member administers (organization posting). */
export const LinkedInOrgSchema = z.object({
  /** `urn:li:organization:{id}` — the author URN for a page post. */
  urn: z.string(),
  name: z.string().nullable().optional(),
});
export type LinkedInOrg = z.infer<typeof LinkedInOrgSchema>;

export const SocialConnectionSchema = z.object({
  // "linkedin" = personal member posting (App 1); "linkedin_org" = Company Page posting
  // via the Community Management API (App 2, separate credentials).
  platform: z.enum(["x", "instagram", "linkedin", "linkedin_org"]),
  /** Encrypted access token (ciphertext / iv / GCM tag, all base64). */
  enc: z.object({ ct: z.string(), iv: z.string(), tag: z.string() }),
  /** Encrypted refresh token (offline.access), when the platform issues one. */
  refreshEnc: z
    .object({ ct: z.string(), iv: z.string(), tag: z.string() })
    .nullable()
    .optional(),
  /** Connected account handle/username (for display). */
  handle: z.string().optional(),
  /** The account's stable platform user id (X numeric id). Attribution key for
   *  inbound engagement webhooks — see social_subscriptions in tenant/control.ts. */
  userId: z.string().optional(),
  /** For a linkedin_org connection: the Company Pages the member administers (the
   *  selectable authors for a page post). Discovered from organizationAcls at connect. */
  orgs: z.array(LinkedInOrgSchema).optional(),
  scope: z.string().optional(),
  /** ISO expiry of the access token (refresh before this). */
  expiresAt: z.string().nullable().optional(),
  /** Firebase UID of the admin who connected. */
  connectedBy: z.string().optional(),
  connectedAt: z.string(),
});
export type SocialConnection = z.infer<typeof SocialConnectionSchema>;

/**
 * One colour in a brand palette. `role` (primary/secondary/accent/background/text) and
 * `estimated` (hex guessed from an uncoded swatch or image pixels rather than a printed
 * code) are optional metadata surfaced in the editor. Both are additive, so pre-existing
 * `{hex,name}` palette entries still parse unchanged.
 */
export const PaletteColorSchema = z.object({
  hex: z.string().max(9),
  name: z.string().max(60).nullable().optional(),
  role: z.string().max(40).nullable().optional(),
  estimated: z.boolean().optional(),
});
export type PaletteColor = z.infer<typeof PaletteColorSchema>;

/** Where a palette group came from (drives the review-tray / group label + badge). */
export const PaletteSourceSchema = z.enum(["manual", "pdf", "website", "ai", "logo"]);
export type PaletteSource = z.infer<typeof PaletteSourceSchema>;

/**
 * A named, source-labelled palette GROUP (the "Palettes" list in the Colours card). Kept
 * after the operator reviews an extraction (PDF / website / AI theme / logo); the primary
 * working palette stays the flat `brandKit.palette` below.
 */
export const PaletteGroupSchema = z.object({
  id: z.string().max(64),
  name: z.string().max(80),
  source: PaletteSourceSchema.nullable().optional(),
  colors: z.array(PaletteColorSchema).max(48),
});
export type PaletteGroup = z.infer<typeof PaletteGroupSchema>;

/**
 * Brand Kit — a structured brand identity AI-extracted from an uploaded brand-
 * guidelines PDF (Account → Brand). EVERY field is nullable so a sparse guideline
 * still stores partially; it feeds on-brand AI generation (email layouts + images).
 */
export const BrandKitSchema = z.object({
  /** Private-bucket ref of the source PDF (filename) + its display name. */
  pdfPath: z.string().max(300).nullable().optional(),
  pdfName: z.string().max(300).nullable().optional(),
  /** Freeform brand overview the model wrote. */
  summary: z.string().max(4000).nullable().optional(),
  /** The primary working palette ("Colour palette"). */
  palette: z.array(PaletteColorSchema).max(24).nullable().optional(),
  /**
   * Named, source-labelled palette GROUPS ("Palettes"), kept from PDF / website / AI-theme /
   * logo extraction after review. Additive: existing tenant docs simply have none. Their
   * hexes also flow into on-brand generation alongside the flat `palette` (assembleBrandContext).
   */
  palettes: z.array(PaletteGroupSchema).max(20).nullable().optional(),
  fonts: z.array(z.string().max(80)).max(12).nullable().optional(),
  tone: z.string().max(1000).nullable().optional(),
  voice: z.string().max(1000).nullable().optional(),
  /** Imagery/photography direction, e.g. "warm photographic, lots of whitespace". */
  imageryStyle: z.string().max(1000).nullable().optional(),
  logoUsage: z.string().max(1000).nullable().optional(),
  dos: z.array(z.string().max(300)).max(30).nullable().optional(),
  donts: z.array(z.string().max(300)).max(30).nullable().optional(),
  /** ISO of the last successful AI extraction. */
  extractedAt: z.string().max(40).nullable().optional(),

  /**
   * LEARNED image style — an art-director directive synthesized from the images the
   * operator marked on-brand in the Brand Kit gallery (👍 + 1–10 rating; see
   * src/lib/content/create/styleProfile.ts). Distinct from `imageryStyle` (which comes
   * from the guidelines PDF): this is a rolling signal learned from what they actually
   * approved, injected into every image prompt via assembleBrandContext. Nullable so
   * tenants without any exemplars yet simply have none.
   */
  learnedImageStyle: z.string().max(2000).nullable().optional(),
  learnedImageStyleUpdatedAt: z.string().max(40).nullable().optional(),
  learnedImageStyleSampleCount: z.number().int().nonnegative().nullable().optional(),
});
export type BrandKit = z.infer<typeof BrandKitSchema>;

/**
 * Authored, tenant-GLOBAL brand voice (Canva-style). Deliberately a TOP-LEVEL tenant field,
 * NOT part of `brandKit`: the brandKit map is replaced wholesale on every PDF re-extract and
 * manual Brand save, so keeping the voice out of it means those writes can never clobber it
 * (and it needs no preservation helper). This is operator/AI-AUTHORED, distinct from the
 * PDF-EXTRACTED `brandKit.voice`/`tone`. One voice per brand; every workspace uses it. Grounds
 * all AI text generation via `resolveBrandVoiceText` → `brandVoiceSection`/`assembleBrandContext`.
 */
export const BrandVoiceSchema = z.object({
  /** What the voice achieves + WHEN to use it (the reference's "Summary"). */
  summary: z.string().max(500).nullable().optional(),
  /** Guidance for tone / vocabulary / key messages. */
  dos: z.array(z.string().max(300)).max(12).nullable().optional(),
  /** Common mistakes to avoid. */
  donts: z.array(z.string().max(300)).max(12).nullable().optional(),
  /** Free-text "how to write in your brand voice" guidelines. */
  guidelines: z.string().max(2000).nullable().optional(),
  /** Provenance: the domain the AI generator was grounded in (if AI-authored). */
  sourceDomain: z.string().max(253).nullable().optional(),
  generatedAt: z.string().max(40).nullable().optional(),
  updatedAt: z.string().max(40).nullable().optional(),
});
export type BrandVoice = z.infer<typeof BrandVoiceSchema>;

/**
 * A named TEXT STYLE in the Brand Kit → Fonts section (the Canva-style typography rows:
 * Title / Subtitle / Heading / … / Caption). `role` is the semantic slot (the "Type"
 * dropdown); `fontFamily` is a family name from the curated list or an uploaded custom
 * font (see src/lib/content/fonts.ts). All presentation fields are nullable so a partially
 * configured style still stores. `id` is a stable client-generated uuid used as the React key.
 */
export const TextStyleRoleSchema = z.enum([
  "title",
  "subtitle",
  "heading",
  "subheading",
  "sectionHeader",
  "body",
  "quote",
  "caption",
]);
export type TextStyleRole = z.infer<typeof TextStyleRoleSchema>;

export const TextStyleSchema = z.object({
  id: z.string().max(64),
  name: z.string().max(60),
  role: TextStyleRoleSchema,
  fontFamily: z.string().max(80).nullable().optional(),
  size: z.number().int().min(8).max(200).nullable().optional(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
});
export type TextStyle = z.infer<typeof TextStyleSchema>;

/**
 * Authored, tenant-GLOBAL typography (Brand Kit → Fonts). A TOP-LEVEL tenant field (NOT part of
 * `brandKit`), mirroring `brandVoice`: `brandKit` is replaced wholesale on every PDF re-extract /
 * Brand save, so keeping typography out of it means those writes can never clobber it. The
 * uploaded font FILES live in the separate `brand_fonts` collection; this holds the STYLE config
 * only. Grounds on-brand generation via assembleBrandContext (typography lines). Every field is
 * optional so tenants without any typography simply have none.
 */
export const BrandTypographySchema = z.object({
  styles: z.array(TextStyleSchema).max(24).nullable().optional(),
  /** Free-text "how to use the brand's type" guidance (the Fonts → Guidelines entry). */
  guidelines: z.string().max(2000).nullable().optional(),
  updatedAt: z.string().max(40).nullable().optional(),
});
export type BrandTypography = z.infer<typeof BrandTypographySchema>;

/**
 * Learned POST-PERFORMANCE patterns — the abstract "what performs on this channel" directive the
 * Distribute feedback loop synthesizes from PROMOTED clusters (repeatable, above-baseline posts).
 * Top-level (NOT nested in brandKit) for clobber-safety, mirroring brandVoice. Per-channel because
 * a LinkedIn pattern ≠ an X pattern. Each channel fragment is independently versioned + revertable
 * (the "Content Steering" transparency surface); `frozen` blocks auto-promotion after an operator
 * reverts to a past version, until they resume learning.
 */
export const LearnedPatternRuleSchema = z.object({
  text: z.string().max(200),
  /** How many distinct posts support this move. */
  support: z.number().int().nonnegative().default(0),
  /** How much more engagement per view the supporting posts typically got than the brand's other
   *  posts: 0.38 is 38% more. Left out when its usual post gets none, so there is no share to give. */
  meanLift: z.number().optional(),
});
export const LearnedChannelPatternsSchema = z.object({
  /** The abstract directive injected into generation (null = nothing learned yet). */
  directive: z.string().max(1500).nullable().optional(),
  perform: z.array(LearnedPatternRuleSchema).max(8).default([]),
  avoid: z.array(LearnedPatternRuleSchema).max(6).default([]),
  sampleCount: z.number().int().nonnegative().default(0),
  championScore: z.number().nullable().optional(),
  /** The version currently LIVE for this channel (what injection reads). */
  activeVersion: z.number().int().nonnegative().default(0),
  /** Highest version ever synthesized for this channel. */
  latestVersion: z.number().int().nonnegative().default(0),
  /** Set by a revert — the version the operator pinned. */
  pinnedVersion: z.number().int().nonnegative().nullable().optional(),
  /** When true, auto-promotion is paused (an operator reverted); resume clears it. */
  frozen: z.boolean().default(false),
  updatedAt: z.string().max(40).nullable().optional(),
});
export const LearnedPostPatternsSchema = z.object({
  channelFragments: z.record(z.string(), LearnedChannelPatternsSchema).default({}),
  updatedAt: z.string().max(40).nullable().optional(),
});
export type LearnedPatternRule = z.infer<typeof LearnedPatternRuleSchema>;
export type LearnedChannelPatterns = z.infer<typeof LearnedChannelPatternsSchema>;
export type LearnedPostPatterns = z.infer<typeof LearnedPostPatternsSchema>;

/**
 * Email style — the header band on branded emails (logo, optional company name, header
 * colour) plus the button colour. TOP-LEVEL like brandVoice: `brandKit` is replaced wholesale
 * on a PDF re-extract / Brand save, and the colours are COPIED here, so a re-extract never
 * silently restyles live email. Strict on write (EmailStyleInputSchema, used by the admin PUT
 * and the setter); lenient on read (TenantSchema catches a damaged value as "none", because
 * every tenant read — incl. the delivery crons — parses the whole doc).
 *
 * Header options: a gradient's second colour, a forced header
 * text colour, and a header image (a banner in place of the logo and name). Stored only when
 * set: absent = a solid header / Auto text / the colour header. Absent in a Save = keep what's
 * stored. A damaged stored option drops alone; the band still draws (a damaged image = Colour).
 * The theme works the same way: stored only when it isn't Classic with
 * the system font, kept when a Save leaves it out, and dropped alone when damaged.
 */
export const EMAIL_STYLE_LIMITS = { logoWidth: 200, logoHeight: 48, companyName: 80 } as const;

/**
 * Email header images (a banner in place of the logo and name): the most pixels a stored one
 * may have (the page downsizes to 1200 wide first), its byte cap, and how many a tenant keeps.
 */
export const EMAIL_HEADER_IMAGE_LIMITS = { width: 1200, height: 2400, bytes: 1024 * 1024, count: 20 } as const;

/** A logo file the email header may use: `<uuid>.png|jpg|jpeg`. WebP is left out — Outlook can't show it. */
export const EMAIL_LOGO_FILENAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpe?g)$/;

/** Control, invisible-format (e.g. U+2063, U+202E) and line/paragraph separator characters. */
export const HIDDEN_NAME_CHARS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** Markup a company name may not carry: HTML, {{tokens}} and Mailchimp *|TAGS|*. */
const NAME_MARKUP = /[<>]|\{\{|\}\}|\*\||\|\*/;

export const HexColorSchema = z
  .string()
  .toLowerCase()
  .regex(/^#[0-9a-f]{6}$/, "Use a #rrggbb colour");

/** Clean it first with cleanCompanyName (src/lib/email/emailStyle.ts); this only validates. */
export const CompanyNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(EMAIL_STYLE_LIMITS.companyName)
  .refine((s) => !HIDDEN_NAME_CHARS.test(s), "The name has hidden characters")
  .refine((s) => !NAME_MARKUP.test(s), "The name can't contain <, >, {{ }} or *| |*");

/** A logo by reference (never a URL — that's derived at render time) with its display size. */
export const EmailStyleLogoSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  filename: z.string().regex(EMAIL_LOGO_FILENAME),
  width: z.number().int().min(1).max(EMAIL_STYLE_LIMITS.logoWidth),
  height: z.number().int().min(1).max(EMAIL_STYLE_LIMITS.logoHeight),
});
export type EmailStyleLogo = z.infer<typeof EmailStyleLogoSchema>;

/**
 * A header image by reference (never a URL — that's derived at render time): a `header` brand
 * asset, with the pixel size read from the file at upload. PNG/JPEG only, as for logos.
 */
export const EmailStyleHeaderImageSchema = z.object({
  /** The brand_assets row id. */
  id: EmailStyleLogoSchema.shape.id,
  filename: z.string().regex(EMAIL_LOGO_FILENAME),
  width: z.number().int().min(1).max(EMAIL_HEADER_IMAGE_LIMITS.width),
  height: z.number().int().min(1).max(EMAIL_HEADER_IMAGE_LIMITS.height),
});
export type EmailStyleHeaderImage = z.infer<typeof EmailStyleHeaderImageSchema>;

/** The band's text colour: "auto" is black or white, whichever reads better across the band. */
export const HEADER_TEXT_CHOICES = ["auto", "white", "black"] as const;
export const HeaderTextSchema = z.enum(HEADER_TEXT_CHOICES);
export type HeaderTextChoice = z.infer<typeof HeaderTextSchema>;

/**
 * Email theme: one of four looks (page colour, card corners, button
 * shape, spacing: src/lib/email/emailThemes.ts) and a heading and a body font. Fonts are by id,
 * never CSS: the stacks are in src/lib/email/emailFonts.ts. The first five are installed almost
 * everywhere; the rest are web fonts, which only some inboxes load (others see a safe stack).
 * No theme = Classic with the system font, today's look.
 */
export const EMAIL_THEME_PRESETS = ["classic", "modern", "editorial", "friendly"] as const;
export const EmailThemePresetSchema = z.enum(EMAIL_THEME_PRESETS);
export type EmailThemePreset = z.infer<typeof EmailThemePresetSchema>;

export const EMAIL_FONT_IDS = [
  "system",
  "arial",
  "georgia",
  "verdana",
  "trebuchet",
  "inter",
  "poppins",
  "nunito",
  "montserrat",
  "lora",
  "playfair-display",
] as const;
export const EmailFontIdSchema = z.enum(EMAIL_FONT_IDS);
export type EmailFontId = z.infer<typeof EmailFontIdSchema>;

/** A theme, strictly (the Save). A font left out is the preset's. */
export const EmailThemeSchema = z
  .object({
    preset: EmailThemePresetSchema,
    headingFont: EmailFontIdSchema.optional(),
    bodyFont: EmailFontIdSchema.optional(),
  })
  .strict();
export type EmailTheme = z.infer<typeof EmailThemeSchema>;

/** A stored theme, read per field: an unknown font reads as the preset's; an unknown preset fails (the theme drops). */
export const StoredEmailThemeSchema = z.object({
  preset: EmailThemePresetSchema,
  headingFont: EmailFontIdSchema.optional().catch(undefined),
  bodyFont: EmailFontIdSchema.optional().catch(undefined),
});

export const EmailStyleInputSchema = z.object({
  logo: EmailStyleLogoSchema.nullable(),
  /** null = the logo alone (or the workspace's sender name when there's no logo). */
  companyName: CompanyNameSchema.nullable(),
  headerColor: HexColorSchema,
  accentColor: HexColorSchema,
  /** The band fades from headerColor to this; null = solid. Absent = keep what's stored. */
  headerGradientColor: HexColorSchema.nullable().optional(),
  /** Absent = keep what's stored. */
  headerText: HeaderTextSchema.optional(),
  /** A banner in place of the logo and name; null = the colour header. Absent = keep what's stored. */
  headerImage: EmailStyleHeaderImageSchema.nullable().optional(),
  /** A look and two fonts; null = Classic with the system font (no theme). Absent = keep what's stored. */
  theme: EmailThemeSchema.nullable().optional(),
});
export type EmailStyleInput = z.infer<typeof EmailStyleInputSchema>;

export const StoredEmailStyleSchema = EmailStyleInputSchema.extend({
  updatedAt: z.string().max(40).optional(),
  /** Firebase UID of the admin who saved it. */
  updatedBy: z.string().max(128).optional(),
  // Never stored as a default (null, "auto"), and read per field: a damaged one drops alone.
  headerGradientColor: HexColorSchema.optional().catch(undefined),
  headerText: z.enum(["white", "black"]).optional().catch(undefined),
  /** Present = Image mode; absent = the colour header. A damaged one (say a .webp) reads as Colour. */
  headerImage: EmailStyleHeaderImageSchema.optional().catch(undefined),
  /** Present = a theme other than Classic with the system font. A damaged one reads as no theme. */
  theme: StoredEmailThemeSchema.optional().catch(undefined),
});
export type StoredEmailStyle = z.infer<typeof StoredEmailStyleSchema>;

/**
 * A journey's own look, for lifecycle journeys: product journeys,
 * and launch welcome journeys on the new engine. Its header and button colours, and a gradient
 * and header text, in place of the
 * brand's; the brand's logo, name and theme stay, and there's never a banner. No style = the
 * brand's Email style. The gradient and text are stored only when set (absent = solid / Auto).
 * Strict on write (JourneyEmailStyleSchema: the human draft route and Vizzy's kind); lenient on
 * read (StoredJourneyStyleSchema), because the style is echoed in every draft, journey and export
 * parse, and a damaged one must read as the brand's rather than fail the journey around it.
 */
export const JourneyEmailStyleSchema = z
  .object({
    headerColor: HexColorSchema,
    accentColor: HexColorSchema,
    /** The header fades from headerColor to this; absent = solid. */
    headerGradientColor: HexColorSchema.optional(),
    /** Absent = Auto. */
    headerText: z.enum(["white", "black"]).optional(),
  })
  .strict();
export type JourneyEmailStyle = z.infer<typeof JourneyEmailStyleSchema>;

/** A stored journey style: a damaged gradient or text drops alone; anything else damaged reads as none. */
export const StoredJourneyStyleSchema = z
  .object({
    headerColor: HexColorSchema,
    accentColor: HexColorSchema,
    headerGradientColor: HexColorSchema.optional().catch(undefined),
    headerText: z.enum(["white", "black"]).optional().catch(undefined),
  })
  .optional()
  .catch(undefined);
export type StoredJourneyStyle = NonNullable<z.infer<typeof StoredJourneyStyleSchema>>;

export const EMAIL_STYLE_SUGGESTION_LIMITS = { brief: 500, notes: 5, note: 200 } as const;

/**
 * An Email style Vizzy suggested (from chat or the brand kit), waiting for an admin to Review
 * and Save it. Sends never read it. It has no logo size: the page measures the logo on Review.
 * `suggestedAt` is the compare-and-clear key, so a Save or Dismiss never clears a newer one.
 * The header options are stored only when set (absent = solid / Auto / the colour header), and
 * strictly: a damaged one reads the whole suggestion as none, as for any other field. A header
 * image is by id only: its file and size come from the row on Review. The theme
 * likewise: stored only when it isn't Classic with the system font,
 * without the look's own fonts, and strictly.
 */
export const EmailStyleSuggestionSchema = z.object({
  logoId: EmailStyleLogoSchema.shape.id.nullable(),
  companyName: CompanyNameSchema.nullable(),
  headerColor: HexColorSchema,
  accentColor: HexColorSchema,
  /** The header fades from headerColor to this; absent = solid. */
  headerGradientColor: HexColorSchema.optional(),
  /** Absent = Auto. */
  headerText: z.enum(["white", "black"]).optional(),
  /** A header image (a `header` brand asset's id) in place of the logo and name; absent = the colour header. */
  headerImageId: EmailStyleLogoSchema.shape.id.optional(),
  /** A look and two fonts, as the Email style stores one; absent = Classic with the system font. */
  theme: EmailThemeSchema.optional(),
  source: z.enum(["brand_kit", "chat"]),
  /** What was asked for, in the asker's words. */
  brief: z.string().max(EMAIL_STYLE_SUGGESTION_LIMITS.brief),
  notes: z
    .array(z.string().max(EMAIL_STYLE_SUGGESTION_LIMITS.note))
    .max(EMAIL_STYLE_SUGGESTION_LIMITS.notes),
  /** Firebase UID of who asked Vizzy, or "agent". Never shown on the page or sent to Vizzy. */
  suggestedBy: z.string().min(1).max(128),
  suggestedAt: z.string().min(1).max(40),
});
export type EmailStyleSuggestion = z.infer<typeof EmailStyleSuggestionSchema>;

/**
 * The organisations a brand left whose Work for it still has to be looked through (src/lib/tenant/workMoves.ts):
 * each with when it left, and when the scheduled run looks next. Written in the move's own transaction.
 */
export const WorkLeftSchema = z.object({
  from: z.array(z.object({ organisationId: z.string().min(1).max(160), at: z.string().max(40) })).min(1),
  nextAt: z.string().max(40),
});
export type WorkLeft = z.infer<typeof WorkLeftSchema>;

/** A time a brand was stopped, from when to when it was started again (ISO). */
export const BrandStopSchema = z.object({ from: z.string().max(40), to: z.string().max(40) });
export type BrandStop = z.infer<typeof BrandStopSchema>;

/**
 * How a brand made with a sign-up link came to be (Work task 81, src/lib/tenant/signupBrand.ts): the
 * link's id, and when its owner agreed to the copy's Terms and Privacy Policy. Which text each was is
 * the SHA-256 of it (legalVersion, src/lib/legal/pages.ts). A copy that shows neither has no `agreed`.
 * `making` is the sentence they typed about what they are making, only until the page of their first
 * idea has it (src/lib/signupLinks/firstIdea.ts).
 */
export const BrandSignupLinkSchema = z.object({
  id: z.string().max(40),
  agreed: z.object({ at: z.string().max(40), terms: z.string().max(64).optional(), privacy: z.string().max(64).optional() }).optional(),
  making: z.string().max(MAKING_MAX).optional().catch(undefined),
});
export type BrandSignupLink = z.infer<typeof BrandSignupLinkSchema>;

export const TenantSchema = z.object({
  id: z.string(),
  tenantName: z.string(),
  rootDomain: z.string(),
  /**
   * Brand favicon URL, shown at the top of the admin shell. Pulled in
   * automatically at tenant creation (derived from `rootDomain` — see
   * src/lib/tenant/favicon.ts and createTenant). Defaults to "" so tenant
   * documents predating this field still parse; the admin shell then derives a
   * fallback at render time (or shows a monogram).
   */
  faviconUrl: z.string().default(""),
  /** "suspended" is a brand someone stopped: isStoppedBrand (src/lib/tenant/registry.ts). */
  status: TenantStatus,
  /**
   * When someone stopped the brand (ISO), only while it is stopped. Written with `status`, by
   * setBrandStopped (src/lib/tenant/control.ts) alone; deleting a brand waits a day from it.
   */
  stoppedAt: z.string().max(40).optional().catch(undefined),
  /**
   * When it was stopped and started again lately, the newest last. What its app sent then was refused,
   * so no figure is offered of a month with one in it (src/lib/metrics/productTotals.ts). Written by
   * setBrandStopped alone.
   */
  stops: z.array(BrandStopSchema).optional().catch(undefined),
  /**
   * When its deletion began (ISO), if one did. From then on it can only be deleted, never started
   * again: part of it may be gone. Written by beginBrandDeletion (src/lib/tenant/brandDeletion.ts).
   */
  deletingAt: z.string().max(40).optional().catch(undefined),
  /** Data-residency region. IMMUTABLE once set (see Region). */
  region: Region,
  /** Allow-listed full origins (scheme + host) for CORS / embed / signup gating. */
  allowedOrigins: z.array(z.string()),
  /**
   * @deprecated Unread: the plan is on the organisation (see `organisationId` and `orgPlan`). New
   * brands still get "mvp_free", because builds from before plans require it and their
   * listAllTenants would throw on a brand without it after a rollback. Remove the writes and the
   * field together once prod has run on plans.
   */
  billingTier: z.string().optional(),
  /** The organisation this brand belongs to (organisations/{id}, src/lib/tenant/organisations.ts). */
  organisationId: z.string().min(1).max(160).optional().catch(undefined),
  /**
   * A copy of the organisation's plan, written only by src/lib/tenant/organisations.ts in the
   * organisation's transaction, so the synchronous checks in crons read it with no extra read.
   * Unset or damaged means no plan, which means open (src/lib/plans/catalog.ts activePlanOf).
   */
  orgPlan: PlanIdSchema.optional().catch(undefined),
  /** What a move may have left behind. Gone once the scheduled run has looked. Damaged reads as none. */
  workLeft: WorkLeftSchema.optional().catch(undefined),
  /** Firebase Auth UID of the primary creator. */
  ownerId: z.string(),
  /** Only on a brand a founder made with a sign-up link. Written once, as it is made. */
  signupLink: BrandSignupLinkSchema.optional().catch(undefined),
  /** Per-tenant MailChimp / email-provider config + BYO feature gate. */
  mailchimpConfig: MailchimpTenantConfigSchema.optional(),
  /** Global custom-domain email sender identity + verified domains. */
  emailSenderConfig: EmailSenderConfigSchema.optional(),
  /** Unified CRM feature gates (enrichment / engagement / EU DPA). */
  crmConfig: CrmTenantConfigSchema.optional(),
  /** Per-provider OAuth git connections (encrypted tokens) for private-repo ingest.
   *  String-keyed (not an enum record) so a tenant with only ONE provider connected
   *  still parses — an enum-keyed z.record is exhaustive and would require both. */
  gitConnections: z.record(z.string(), GitConnectionSchema).optional(),
  /** Per-platform OAuth social connections (encrypted tokens) for Distribute publishing.
   *  String-keyed (not an enum record) so a tenant with only ONE platform still parses. */
  socialConnections: z.record(z.string(), SocialConnectionSchema).optional(),
  /**
   * Tenant-level multilingual defaults — the brand's fallback content language
   * (`defaultLocale`) and allow-list (`supportedLocales`) used when a launch does
   * not pin its own. Optional so existing tenant docs parse. CONTENT LANGUAGE
   * ONLY: strictly DISTINCT from `region` (data residency) — a locale must never
   * derive, mutate, or substitute `region`.
   */
  defaultLocale: z.string().optional(),
  supportedLocales: z.array(z.string()).optional(),
  /**
   * The brand's language rules (LANGUAGE_READERS_ENABLED): a language gets its own version of
   * something once it has at least `minReaders` readers (10 when unset).
   */
  languageSettings: z
    .object({
      minReaders: z.number().int().min(1).max(1000).optional(),
      /**
       * Where each language other than the default lives on the brand's site (PAGE_LANGUAGES_ENABLED):
       * an https folder such as https://brand.example/fr/blog/. An article's version is that folder
       * and the article's slug, unless changed on the article.
       */
      siteAddresses: z.record(z.string(), z.string().max(300)).optional(),
      /** Add "Translated from English and checked by our team." to translated articles. */
      translatedNote: z.boolean().optional(),
    })
    .optional(),
  /**
   * Readers per language, counted from the person records by src/lib/i18n/languageReaders.ts and
   * kept for a day: `everyone` is the brand's whole audience, `counts` the people known to read
   * each of `list`'s other languages. Everyone else counts as the default language.
   */
  languageReaders: z
    .object({
      at: z.string(),
      list: z.array(z.string()),
      everyone: z.number().int().nonnegative(),
      counts: z.record(z.string(), z.number().int().nonnegative()),
    })
    .optional(),
  /**
   * Set when one of the brand's journeys has translations to check or make
   * (ASSET_TRANSLATIONS_ENABLED), so the translations lane reads only brands with work. Cleared
   * by the lane, in a transaction, when nothing is left and it hasn't moved since.
   */
  translationsQueuedAt: z.string().nullable().optional(),
  /** Translation calls made on `day` (UTC date), for the daily cap (src/lib/i18n/translationsTick.ts). */
  translationCalls: z.object({ day: z.string(), count: z.number().int().nonnegative() }).optional(),
  /** Skills Vizzy was asked to adapt on `day` (UTC date), for the brand's daily limit (src/lib/brandSkills/adapt.ts). */
  skillAdapts: z.object({ day: z.string(), count: z.number().int().nonnegative() }).optional(),
  /** Times Vizzy read what an idea is on `day` (UTC date), for the brand's daily limit (src/lib/ideas/draftOffer.ts). */
  ideaDrafts: z.object({ day: z.string(), count: z.number().int().nonnegative() }).optional(),
  /** Voice chats AI read for the brand on `day` (UTC date), for the tick's daily cap (src/lib/voiceInsights/tick.ts, ADR-0032). */
  voiceInsightCalls: z.object({ day: z.string(), count: z.number().int().nonnegative() }).optional(),
  /** AI-extracted brand kit (from an uploaded guidelines PDF); powers on-brand generation. */
  brandKit: BrandKitSchema.optional(),
  /** Authored, tenant-global brand voice (Summary/Do/Don't/guidelines); grounds all AI copy. */
  brandVoice: BrandVoiceSchema.optional(),
  /** Authored, tenant-global typography (Brand Kit → Fonts text styles + guidelines); grounds
   *  on-brand generation. Top-level (like brandVoice) so a PDF re-extract can't clobber it. */
  brandTypography: BrandTypographySchema.optional(),
  /** Learned post-performance patterns (per-channel, versioned) from the Distribute feedback loop. */
  learnedPostPatterns: LearnedPostPatternsSchema.optional(),
  /** Email style (header band + button colour). A damaged value reads as none, never a throw. */
  emailStyle: StoredEmailStyleSchema.optional().catch(undefined),
  /** A pending Email style suggestion from Vizzy, for an admin to apply. Damaged reads as none. */
  emailStyleSuggestion: EmailStyleSuggestionSchema.optional().catch(undefined),
  /** Image style (Brand › Image style): the look every new image starts from. Damaged reads as none. */
  imageStyle: StoredImageStyleSchema.optional().catch(undefined),
  /** A pending Image style suggestion from Vizzy, for an admin to save. Damaged reads as none. */
  imageStyleSuggestion: ImageStyleSuggestionSchema.optional().catch(undefined),
  /** How often its notes go into articles by themselves (BRAND_NOTES_REST_ENABLED). Damaged reads as none: the defaults. */
  brandNotesRest: NotesRestSchema.optional().catch(undefined),
  /** The deck look new decks and fund copies start in (RAISE_REASONS_ENABLED, src/lib/raise/docs/looks.ts). A key this build doesn't know reads as Clean. */
  raiseDeckLook: z.string().regex(/^[a-z][a-z0-9_]{0,23}$/).optional().catch(undefined),
  /**
   * An admin pressed Not for us on the investor board's suggestion to connect a tool that finds
   * investors (src/lib/raise/find): it is hidden for the whole brand. Who (a user id) and when.
   * Damaged reads as not hidden.
   */
  raiseFindHidden: z.object({ by: z.string().min(1).max(128).refine((v) => !v.includes("@")), at: z.string() }).optional().catch(undefined),
  /** What the brand is raising (RAISE_BRIEF_ENABLED, src/lib/types/raiseBrief.ts): what Find investors filters its lists by. Damaged reads as none. */
  raiseBrief: RaiseBriefSchema.optional().catch(undefined),
  /**
   * The brand's look (Brand › Look, SITES_LOOKS_ENABLED, src/lib/looks): the key of one of the six
   * looks, and who picked it and when. Pages and the public look links draw with it. A key this
   * build doesn't know reads as no look. Damaged reads as none.
   */
  look: z
    .object({
      key: z.string().regex(/^[a-z][a-z0-9_]{0,23}$/),
      by: z.string().max(128).optional(),
      at: z.string().max(40).optional(),
    })
    .optional()
    .catch(undefined),
  /**
   * Page addresses proven by a tag (SITES_TAG_VERIFY_ENABLED, src/lib/types/pageTag.ts): the
   * proven origins, kept in step with `pageTagClaims` by src/lib/tenant/pageTags.ts, read by the
   * page origin check and by the one-brand-per-address query. Never on `allowedOrigins`, so they
   * never route the brand's hosted pages. Damaged reads as none, so nothing is let in.
   */
  pageTagOrigins: z.array(z.string().max(270).regex(TAG_ORIGIN_RE)).max(MAX_TAG_CLAIMS_KEPT).optional().catch(undefined),
  /** Each address added on Page & widget, its token and its last check. Read through parsePageTagClaims. */
  pageTagClaims: z.array(z.unknown()).max(MAX_TAG_CLAIMS_KEPT * 2).optional().catch(undefined),
  /**
   * The name of the brand's own address for the pages it built (SITES_HOSTING_ENABLED,
   * src/lib/types/siteAddress.ts), and the names it had before. Written only by
   * src/lib/tenant/siteAddresses.ts, with the record that keeps a name to one brand for good.
   */
  siteAddress: SiteAddressSchema.optional().catch(undefined),
  /**
   * When a person last opened this brand's admin (ISO), written at most once a day by the admin
   * layout while AI_CREDITS_ENABLED is on (decision 37). It holds no member id. Scheduled trending
   * topics run only for brands opened in the last 14 days. Damaged reads as never.
   */
  lastAdminVisitAt: z.string().max(40).optional().catch(undefined),
  /** Features only some brands may use (GRANTED_ONLY_FEATURES) that this brand has; see
   *  src/lib/plans/brandAccess.ts. Set by scripts/grant-feature.ts until billing exists. */
  grantedFeatures: z.array(z.string().max(64)).max(50).optional().catch(undefined),
  /** This brand's own monthly caps, by feature (src/lib/plans/limits.ts). A feature left out uses
   *  the copy's cap. Set by `scripts/grant-feature.ts --limit` until billing exists. */
  featureLimits: z.record(z.string().max(64), z.number().int().min(0).max(100_000)).optional().catch(undefined),
  /** Where this brand's questions are looked up on Google (BRAND_SIGNALS_ENABLED, src/lib/signals).
   *  Unset: United States, English. A search market, NOT data residency (that is `region`). */
  searchMarket: SearchMarketSchema.optional().catch(undefined),
  /** The brand's time zone (IANA, e.g. "Europe/London"), for its articles' dates (BLOG_DATES_ENABLED,
   *  src/lib/content/blog/dates.ts). Unset or damaged: UTC. */
  timeZone: z.string().max(64).optional().catch(undefined),
  /** Live articles' refresh clock (BLOG_FRESHNESS_ENABLED): "test" (unset) spreads 20, 30 and 45 days
   *  across them to learn which works; a number fixes one clock. Damaged: the test. */
  refreshClock: z.union([z.literal("test"), z.literal(20), z.literal(30), z.literal(45)]).optional().catch(undefined),
  /** The most refresh picks Next up may make of its three (0 to 3). Unset: 1. */
  refreshShare: z.number().int().min(0).max(3).optional().catch(undefined),
  /** With a fixed clock accepted from the clock readout, a tenth of new live articles keep testing (BLOG_REFRESH_ENABLED). */
  refreshKeepTesting: z.boolean().optional().catch(undefined),
  /** The numbers an admin accepted in place of YouGrow's own, from what the team did with its suggestions
   *  (Work task 53, src/lib/types/ruleNumbers.ts). Unset or damaged: YouGrow's own. */
  ruleNumbers: RuleNumbersSchema.optional().catch(undefined),
  /**
   * Tag the links in what I send (LINK_TAGS_ENABLED, src/lib/linkTags): while `on`, links to the
   * brand's own pages in its posts, newsletters and journey emails go out with utm tags. Who set it
   * last (a user id) and when. Unset or damaged reads as off, so nothing is tagged.
   */
  linkTags: z
    .object({
      on: z.boolean(),
      by: z.string().max(128).optional(),
      at: z.string().max(40).optional(),
    })
    .optional()
    .catch(undefined),
  /** The one number the brand wants more of (BRAND_RESULT_ENABLED, src/lib/results). Unset or damaged reads as not picked. */
  resultPick: ResultPickSchema.optional().catch(undefined),
  /** The next article autopilot's settings (CREATE_ARTICLE_AUTOPILOT_ENABLED, src/lib/autopilot).
   *  Unset: off. A damaged value reads as off. */
  autopilot: AutopilotSettingsSchema.optional().catch(undefined),
  /** What an admin told Vizzy about the business: the four answers and how far the welcome got
   *  (ONBOARDING_ENABLED, src/lib/types/businessProfile.ts). Unset: never started. Damaged reads as none. */
  businessProfile: BusinessProfileSchema.optional().catch(undefined),
  /** Today's Talk with Vizzy calls (ONBOARDING_VOICE_ENABLED): one finished call and 3 starts per UTC
   *  day (src/lib/types/businessProfile.ts). Unset or damaged: none today. */
  onboardingVoice: OnboardingVoiceDaySchema.optional().catch(undefined),
  /** The sidebar's sections once the welcome first finished with answers (ONBOARDING_ENABLED,
   *  src/lib/onboarding/sidebarFit.ts): only ever added to. Unset or damaged: today's sidebar. */
  sidebarReveal: SidebarRevealSchema.optional().catch(undefined),
  /** The brand's one newsletter: the id of the programme that is it (NEWSLETTER_ONE_PER_BRAND_ENABLED,
   *  src/lib/tenant/newsletter.ts). Set only while unset or pointing at a programme that is gone,
   *  in a transaction, so a brand never has two. Unset or damaged: none yet. */
  newsletterId: z.string().min(1).max(128).optional().catch(undefined),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Tenant = z.infer<typeof TenantSchema>;
