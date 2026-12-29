import type { RetrievedChunk } from "@/lib/agents/knowledgeRetrieval";
import { catalogLocales, getMessage } from "@/lib/i18n/messages";
import { CLOSING_STATUSES } from "@/lib/ideas/service";
import { firstDraft } from "@/lib/sites/blocks/firstDraft";
import { blockOf, type PageDraft } from "@/lib/sites/blocks/schema";
import { STARTING_WORD_KEYS } from "@/lib/sites/blocks/starting";
import { pageWords } from "@/lib/sites/pages/search";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { sitePageVersionId } from "@/lib/types/sitePage";
import { fold } from "./changes";

/**
 * What a brand with no website says about itself on the pages it made here, for research to read
 * (IDEA_START_ENABLED). Somebody who starts with an idea often has nothing else that says what they
 * make, and their page already does.
 *
 * A live page gives the words its visitors read, and one that isn't live yet its draft's. Never a
 * draft that Vizzy wrote: until a person publishes it, it is nobody's word for what the brand is,
 * and research would be reading its own guess. The words every page starts with, in any language,
 * and the brand's name aren't something a page says, so a page with nothing else on it isn't read.
 * Nor is the page of an idea that was archived, parked or killed.
 */
export interface PageMadeHere {
  /** The heading at the top of the page. */
  title: string;
  /** Its own words, a line each. */
  text: string;
}

/** A passage from a page made here, by its `source`: the others are the brand's knowledge. */
export const MADE_HERE = "page_made_here";

/** The pages read, the ones changed last first, and how many are looked through to find them. */
const READ = 5;
const LOOKED_THROUGH = 20;

/** The words Make a page and Add a block write for everybody, in every language a page can be in. */
let started: Set<string> | null = null;
function startingWords(): Set<string> {
  started ??= new Set(
    catalogLocales().flatMap((locale) => [
      ...pageWords(firstDraft({ waitlistName: "-", hideCounts: false, configurationStyleJson: {} }, null, locale)).split("\n"),
      ...STARTING_WORD_KEYS.map((key) => getMessage(locale, key)),
    ]).map(fold),
  );
  return started;
}

/** What a page says that is its own, or "" when it only has a name. */
export function ownWords(draft: PageDraft, brandName: string): string {
  const names = new Set([fold(brandName), fold(blockOf(draft, "hero").heading)]);
  return pageWords(draft)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !names.has(fold(line)) && !startingWords().has(fold(line)))
    .join("\n");
}

/** The pages made here that say something, the ones changed last first. */
export async function pagesMadeHere(ctx: TenantContext, brandName: string, db?: FirestoreLike): Promise<PageMadeHere[]> {
  const repo = forTenant(ctx, db);
  const pages = (await repo.sitePages.find({ limit: 200 })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, LOOKED_THROUGH);
  const read = await Promise.all(
    pages.map(async (page): Promise<PageMadeHere | null> => {
      const [idea, live] = await Promise.all([
        repo.campaigns.getById(page.campaignId),
        page.liveVersion ? repo.sitePageVersions.getById(sitePageVersionId(page.campaignId, page.liveVersion)) : null,
      ]);
      if (!idea || idea.archivedAt || (idea.idea?.status && CLOSING_STATUSES.includes(idea.idea.status))) return null;
      for (const draft of [live?.draft, page.draftBy === "vizzy" ? undefined : page.draft]) {
        const text = draft ? ownWords(draft, brandName) : "";
        if (draft && text) return { title: blockOf(draft, "hero").heading, text };
      }
      return null;
    }),
  );
  return read.filter((page): page is PageMadeHere => page !== null).slice(0, READ);
}

/** The pages as one text of at most `max` characters, each under its heading, with the same room for each. */
export function textMadeHere(pages: PageMadeHere[], max: number): string {
  const room = Math.floor(max / Math.max(1, pages.length)) - 2;
  return pages.map((page) => `${page.title}\n${page.text}`.slice(0, room)).join("\n\n");
}

/**
 * The pages as passages of about `max` characters at most, cut between lines. The top of every page
 * comes before the rest of any, so a long page leaves room for the others.
 */
export function passagesMadeHere(pages: PageMadeHere[], max: number): RetrievedChunk[] {
  const cut = pages.map((page) => {
    const parts: string[] = [];
    for (const line of page.text.split("\n")) {
      const last = parts[parts.length - 1];
      if (last !== undefined && last.length + line.length + 1 <= max) parts[parts.length - 1] = `${last}\n${line}`;
      else parts.push(line);
    }
    return parts.map((content): RetrievedChunk => ({ title: page.title, content, sourceUri: "", source: MADE_HERE, path: null, heading: null, topic: null, tags: [] }));
  });
  const most = Math.max(0, ...cut.map((parts) => parts.length));
  return Array.from({ length: most }, (_, i) => cut.flatMap((parts) => parts[i] ?? [])).flat();
}
