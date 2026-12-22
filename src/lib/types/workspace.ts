import { z } from "zod";

/** The parts of a newsletter issue, in the order Settings shows them first. */
export const NEWSLETTER_SECTION_KINDS = ["opening", "whats_new", "from_blog"] as const;
export type NewsletterSectionKind = (typeof NEWSLETTER_SECTION_KINDS)[number];

/** Most launches whose weekly lists one newsletter may name. */
export const NEWSLETTER_MAX_LISTS = 50;
/** Most products whose What's new one newsletter may carry. */
export const NEWSLETTER_MAX_PRODUCTS = 20;

/**
 * A newsletter's Settings (Work task 57): who gets it and what goes in each issue. Every part is
 * optional, so a newsletter saved before a part existed still reads; `normalizeNewsletterSettings`
 * (src/lib/newsletter/settings.ts) fills the defaults. Holds ids only, never people.
 */
export const NewsletterSettingsSchema = z.object({
  /** Launch ids whose weekly lists get the newsletter. Unset: none ticked. */
  lists: z.array(z.string().min(1).max(128)).max(NEWSLETTER_MAX_LISTS).optional(),
  /** The sections in the order each issue has them, each on or off. The opening is always on. */
  sections: z
    .array(z.object({ kind: z.enum(NEWSLETTER_SECTION_KINDS), on: z.boolean() }))
    .max(NEWSLETTER_SECTION_KINDS.length * 2)
    .optional(),
  /** What's new: the products whose newest approved section goes in, and the section's heading. */
  whatsNew: z
    .object({
      productIds: z.array(z.string().min(1).max(64)).max(NEWSLETTER_MAX_PRODUCTS).optional(),
      heading: z.string().max(80).optional(),
    })
    .optional(),
  /** Who last saved the Settings, and when (ISO). */
  updatedBy: z.string().max(128).optional(),
  updatedAt: z.string().max(40).optional(),
});
export type NewsletterSettings = z.infer<typeof NewsletterSettingsSchema>;

/**
 * A Workspace — the top-level container for the "Content OS". Each workspace has
 * its OWN knowledge base (grounding data, ingested in the Curate pillar) and,
 * over time, its own templates / drafts / distribution. Tenant-scoped, stored in
 * the regional `workspaces` collection (like `campaigns`).
 *
 * Distinct from a campaign/launch: a campaign is a waitlist; a workspace is a
 * content-production space. Knowledge ownership is polymorphic
 * (ownerKind: "campaign" | "workspace") so both can ground AI generation — see
 * src/lib/tenant/knowledge.ts.
 */
export const WorkspaceSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  name: z.string().min(1).max(120),
  description: z.string().max(2000).nullable().optional(),
  /** Authority Content Matrix topics this workspace wants to own (Settings tab). */
  topics: z.array(z.string()).default([]),
  /** Default free-form tags suggested for new grounding sources. */
  defaultTags: z.array(z.string()).default([]),
  /** Custom structural group names accumulated from templatizing (combobox options). */
  templateGroups: z.array(z.string()).default([]),
  /** Brand voice description (Identity section of generation prompts). */
  brandVoice: z.string().max(2000).nullable().optional(),
  /** Target audience / reader persona (UserProfile section of generation prompts). */
  audience: z.string().max(2000).nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Set when the workspace is archived (hidden from the active list). */
  archivedAt: z.string().nullable().optional(),
  /**
   * What kind of programme this is (NEWSLETTER_ONE_PER_BRAND_ENABLED). Unset: a programme. The
   * brand's one newsletter is the programme its tenant's `newsletterId` names; this field says so
   * on the row too, so a read of the programmes alone can tell. Read through `workspaceKind`.
   */
  kind: z.enum(["programme", "newsletter"]).optional().catch(undefined),
  /** The newsletter's Settings (only on the newsletter kind). Damaged reads as none: the defaults. */
  newsletter: NewsletterSettingsSchema.optional().catch(undefined),
});
export type Workspace = z.infer<typeof WorkspaceSchema>;

/** A programme's kind: unset or damaged reads as a programme. */
export function workspaceKind(ws: Pick<Workspace, "kind"> | null | undefined): "programme" | "newsletter" {
  return ws?.kind === "newsletter" ? "newsletter" : "programme";
}
