import { ownWords } from "@/lib/brandMap/madeHere";
import { ideaIsOver } from "@/lib/ideas/service";
import type { Campaign } from "@/lib/types/campaign";
import type { SitePage } from "@/lib/types/sitePage";
import { PageDraftSchema } from "../blocks/schema";

/** Where an idea's page stands, for Home's steps and Your next action (IDEA_START_ENABLED). */
export interface PageStanding {
  /** `none`: no page from blocks, or its idea is over. `draft`: never published. */
  page: "none" | "draft" | "live";
  /** Whether a page that was never published says something of its own, and not only its name. */
  written: boolean;
}

export function pageStanding(page: SitePage | null, idea: Pick<Campaign, "archivedAt" | "idea"> | null, brandName: string): PageStanding {
  if (page?.liveVersion) return { page: "live", written: false };
  if (!page || !idea || ideaIsOver(idea)) return { page: "none", written: false };
  const draft = PageDraftSchema.safeParse(page.draft);
  return { page: "draft", written: draft.success && !!ownWords(draft.data, brandName) };
}
