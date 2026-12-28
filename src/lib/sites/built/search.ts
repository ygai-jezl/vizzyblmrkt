import { builtPageStoreOf, type BuiltPageStores, type TenantContext } from "@/lib/tenant";
import { isSearchIndexEnabled } from "@/lib/search/flags";
import { indexInBackground, removeInBackground } from "@/lib/search/indexer";
import { contentHash } from "@/lib/search/text";
import type { SearchSource, SearchStub } from "@/lib/search/types";
import type { BuiltPage } from "@/lib/types/builtPage";
import { readTags, unescapeHtml } from "./markup";
import { inTurns } from "./turns";
import { unpackPage } from "./unpack";

/**
 * Pages from an editor in brand search (kind `page`, "Idea page", SITES_HOSTING_ENABLED): the words
 * of the live version's HTML, never a draft's, so a search finds what visitors read. A page a script
 * draws has few words of its own, and only those are found. Written after a publish and a restore,
 * and taken out when the page goes offline; the sweep lists each live page, so it puts right what a
 * failed write left. A page made in YouGrow for the same idea has its own entry.
 */

type Ctx = Pick<TenantContext, "tenantId" | "region">;

const refOf = (campaignId: string) => `built_${campaignId}`;
const cardUrl = (campaignId: string) => `/admin/launches/${encodeURIComponent(campaignId)}/widget`;
const versionOf = (campaignId: string, number: number) => contentHash("built_page", campaignId, String(number));

/** The most words kept of one page, in characters. */
const WORDS_MAX = 40_000;
const WITHIN_MS = 2_000;

/** What a visitor reads in the page's HTML files, index.html first, as plain text. */
export async function builtPageWords(files: ReadonlyMap<string, Uint8Array>): Promise<string> {
  let words = "";
  const pages = [...files.keys()].filter((p) => /\.html?$/i.test(p)).sort((a, b) => Number(b === "index.html") - Number(a === "index.html"));
  function* read(): Generator<unknown, void> {
    for (const path of pages) {
      const take = (text: string) => {
        if (words.length < WORDS_MAX && /\S/.test(text)) words += `${unescapeHtml(text.slice(0, WORDS_MAX)).replace(/\s+/g, " ").trim()}\n`;
      };
      for (const tag of readTags(new TextDecoder().decode(files.get(path)), { letters: 0, text: take })) {
        if (words.length >= WORDS_MAX) return;
        yield tag;
      }
    }
  }
  await inTurns(read(), WITHIN_MS);
  return words.slice(0, WORDS_MAX).trim();
}

const sourceOf = (campaignId: string, title: string | null, body: string): SearchSource => ({ kind: "page", ref: refOf(campaignId), title: title ?? "", body, url: cardUrl(campaignId) });

/** A version went live: its words in the brand's search, after the response. Never slows or breaks the publish. */
export function indexBuiltPage(ctx: Ctx, campaignId: string, number: number, title: string | null, files: ReadonlyMap<string, Uint8Array>): void {
  if (!isSearchIndexEnabled()) return;
  void builtPageWords(files)
    .then((body) => indexInBackground(ctx, sourceOf(campaignId, title, body), versionOf(campaignId, number)))
    .catch((err: unknown) => console.warn(JSON.stringify({ severity: "WARNING", message: "[built_pages] a live page wasn't indexed", tenantId: ctx.tenantId, campaignId, error: err instanceof Error ? err.message.slice(0, 200) : "error" })));
}

/** The page went offline: its words leave the brand's search. */
export function forgetBuiltPage(ctx: Ctx, campaignId: string): void {
  removeInBackground(ctx, "page", refOf(campaignId));
}

/** The sweep's view of a live page; its words load only when its live version changed. */
export function builtPageStub(ctx: Ctx, page: Pick<BuiltPage, "id" | "live" | "versions" | "isLive">, stores: BuiltPageStores = {}): SearchStub | null {
  const version = page.isLive ? page.versions?.find((v) => v.number === page.live?.number) : undefined;
  if (!version) return null;
  return {
    kind: "page",
    ref: refOf(page.id),
    version: versionOf(page.id, version.number),
    load: async () => {
      const zip = await builtPageStoreOf(stores).read({ region: ctx.region, tenantId: ctx.tenantId, campaignId: page.id }, version.zip);
      const opened = zip ? await unpackPage(zip) : null;
      return opened?.ok ? sourceOf(page.id, version.title, await builtPageWords(opened.page.files)) : null;
    },
  };
}
