import { platformHost } from "@/lib/platform/origin";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import type { ScheduledPost } from "@/lib/types/scheduledPost";
import type { Tenant } from "@/lib/types/tenant";
import { linkTagsOn } from "./flags";
import { makeLinkTagger, ownPages, type LinkTagger, type TaggedSend } from "./tag";

/**
 * What the tagger needs to know about a brand, read once for a send or a run of them
 * (LINK_TAGS_ENABLED). Null, with nothing read, unless the switch is on and an admin ticked Tag the
 * links in what I send: the caller then sends exactly what it sends today.
 *
 * Nothing here holds a send up. When a read fails, the links it was for go out as they were
 * written; when anything else goes wrong, all of them do. The log says why.
 */

/** The ideas a post or an email can name before the rest are left alone. */
const IDEAS_MAX = 20;
const IDEA_PATH_RE = /\/waitlist\/([\w-]{1,128})/gi;

export interface LinkTagging {
  /**
   * The tagger for one thing being sent, or null when there is no link in it to tag. `written` is
   * everything it can hold a link in: its words, its layout, and the addresses filled in as it is sent.
   */
  tagger(send: TaggedSend, written: readonly (string | null | undefined)[]): Promise<LinkTagger | null>;
}

const warn = (what: string, err: unknown) => console.warn(`[link-tags] ${what}:`, err instanceof Error ? err.message.slice(0, 200) : "error");

export function linkTagging(ctx: TenantContext, tenant: Tenant | null | undefined, db?: FirestoreLike): LinkTagging | null {
  if (!tenant || !linkTagsOn(tenant)) return null;
  const repos = forTenant(ctx, db);

  const soft = <T>(what: string, read: Promise<T>, none: T): Promise<T> =>
    read.catch((err: unknown) => {
      warn(`${what} not read, so links to them go out untagged`, err);
      return none;
    });

  // Its connected apps. The sandbox's app is made up, and a revoked one is no longer the brand's.
  let apps: Promise<string[]> | null = null;
  const linkDomains = () =>
    (apps ??= soft(
      "connected apps",
      repos.productConnections.find({ limit: 100 }).then((all) => all.filter((c) => c.status !== "revoked" && c.kind !== "sandbox").flatMap((c) => c.linkDomains ?? [])),
      [],
    ));

  // Its ideas, by the ids the links name: another brand's reads as nothing here.
  const ideas = new Map<string, Promise<"page" | "private" | null>>();
  const ideaPage = (id: string) => {
    const known = ideas.get(id);
    if (known) return known;
    const read = soft("ideas", repos.campaigns.getById(id).then((c) => (c ? (c.linkOnly ? ("private" as const) : ("page" as const)) : null)), null);
    ideas.set(id, read);
    return read;
  };

  return {
    async tagger(send, written) {
      const all = written.filter((w): w is string => typeof w === "string" && /https:/i.test(w)).join("\n");
      if (!all) return null;
      try {
        const named = [...new Set([...all.matchAll(IDEA_PATH_RE)].map((m) => m[1]!))].slice(0, IDEAS_MAX);
        const [domains, pages] = await Promise.all([linkDomains(), Promise.all(named.map(async (id) => [id, await ideaPage(id)] as const))]);
        const own = ownPages({
          tenantId: ctx.tenantId,
          tenant,
          linkDomains: domains,
          ideas: new Map(pages.filter((p): p is readonly [string, "page" | "private"] => p[1] !== null)),
          platform: platformHost(),
        });
        return orAsWritten(makeLinkTagger(send, own));
      } catch (err) {
        warn("links go out untagged", err);
        return null;
      }
    },
  };
}

/** The same tagger, handing back the words as they were written if it can't tag them. */
function orAsWritten(tagger: LinkTagger): LinkTagger {
  const safely = (put: (words: string) => string) => (words: string) => {
    try {
      return put(words);
    } catch (err) {
      warn("links go out untagged", err);
      return words;
    }
  };
  return { code: tagger.code, text: safely(tagger.text), html: safely(tagger.html), body: safely(tagger.body) };
}

/** What a post is called: its content plan's name, the only title it has, else its own first line. */
export async function postTitle(ctx: TenantContext, post: Pick<ScheduledPost, "workspaceId" | "contentPlanId" | "body">, db?: FirestoreLike): Promise<string> {
  const plan = await getContentPlan(ctx, post.workspaceId, post.contentPlanId, db).catch(() => null);
  return plan?.name.trim() || (post.body.trim().split("\n", 1)[0] ?? "");
}
