import { isAllowedLink } from "@/lib/connect/links";
import { emailLinkOrigin } from "@/lib/email/footer";
import { platformHost } from "@/lib/platform/origin";
import { pagesHost } from "@/lib/sites/built/hosts";
import { brandPageAddresses } from "@/lib/sites/tagVerify";
import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { getContentPlan } from "@/lib/tenant/workspaceContent";
import type { ProductConnection } from "@/lib/types/productConnection";
import type { ScheduledPost } from "@/lib/types/scheduledPost";
import type { Tenant } from "@/lib/types/tenant";
import { linkTagsOn } from "./flags";
import { makeLinkTagger, opensElsewhere, ownPages, type LinkTagger, type TaggedSend } from "./tag";

/**
 * What the tagger needs to know about a brand, read once for a send or a run of them
 * (LINK_TAGS_ENABLED). Null, with nothing read, unless the switch is on and an admin ticked Tag the
 * links in what I send: the caller then sends exactly what it sends today.
 *
 * Nothing here holds a send up. When a read fails, or takes too long, the links it was for go out as
 * they were written; when anything else goes wrong, all of them do. The log says why.
 */

/** The ideas a post or an email can name before the rest are left alone. */
const IDEAS_MAX = 20;
const IDEA_PATH_RE = /\/waitlist\/([\w-]{1,128})/gi;
type IdeaPage = "page" | "private";
/** A read that takes longer than this has stalled. */
const READ_LIMIT_MS = 5_000;

export interface LinkTagging {
  /**
   * The tagger for one thing being sent, or null when there is no link in it to tag. `written` is
   * everything it can hold a link in: its words, its layout, and the addresses filled in as it is sent.
   */
  tagger(send: TaggedSend, written: readonly (string | null | undefined)[]): Promise<LinkTagger | null>;
}

const warn = (what: string, err: unknown) => console.warn(`[link-tags] ${what}:`, err instanceof Error ? err.message.slice(0, 200) : "error");

/** What a read gives, or `none` when it fails or takes too long. */
async function soft<T>(what: string, read: Promise<T>, none: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stalled = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${READ_LIMIT_MS} ms`)), READ_LIMIT_MS);
  });
  try {
    return await Promise.race([read, stalled]);
  } catch (err) {
    warn(what, err);
    return none;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Where a connected app is: the addresses it was given, on the domains it may link to. Those domains
 * don't say it on their own: one can be a service the app uses (stripe.com), or the builder it is on
 * (base44.app), where the next app is somebody else's.
 */
function addressesOf(app: ProductConnection): string[] {
  const given = [app.signupUrl, app.contextEndpoint?.url, app.webhookEndpoint?.url];
  return given.filter((url): url is string => typeof url === "string" && isAllowedLink(url, app.linkDomains ?? []));
}

export function linkTagging(ctx: TenantContext, tenant: Tenant | null | undefined, db?: FirestoreLike): LinkTagging | null {
  if (!tenant || !linkTagsOn(tenant)) return null;
  const repos = forTenant(ctx, db);

  // Its connected apps. The sandbox's app is made up, and a revoked one is no longer the brand's.
  let apps: Promise<string[]> | null = null;
  const appAddresses = () =>
    (apps ??= soft(
      "connected apps not read, so links to them go out untagged",
      repos.productConnections.find({ limit: 100 }).then((all) => all.filter((c) => c.status !== "revoked" && c.kind !== "sandbox").flatMap(addressesOf)),
      [],
    ));

  // Its ideas, by the ids the links name: another brand's reads as nothing here. One we can't read
  // could be a private list's, so its page counts as private, on the brand's own domain too.
  const ideas = new Map<string, Promise<IdeaPage | null>>();
  const ideaPage = (id: string) => {
    const known = ideas.get(id);
    if (known) return known;
    const read = soft<IdeaPage | null>("ideas not read, so links to them go out untagged", repos.campaigns.getById(id).then((c) => (c ? (c.linkOnly ? "private" : "page") : null)), "private");
    ideas.set(id, read);
    return read;
  };

  return {
    async tagger(send, written) {
      const all = written.filter((w): w is string => typeof w === "string" && /https:/i.test(w)).join("\n");
      if (!all) return null;
      try {
        const named = [...new Set([...all.matchAll(IDEA_PATH_RE)].map((m) => m[1]!))];
        const [addresses, ideaPages] = await Promise.all([appAddresses(), Promise.all(named.map(async (id, i) => [id, i < IDEAS_MAX ? await ideaPage(id) : "private"] as const))]);
        const own = ownPages({
          tenantId: ctx.tenantId,
          tenant,
          pages: brandPageAddresses(tenant),
          apps: addresses,
          ideas: new Map(ideaPages.filter((p): p is readonly [string, IdeaPage] => p[1] !== null)),
          platforms: copyHosts(),
        });
        return orAsWritten(makeLinkTagger(send, own));
      } catch (err) {
        warn("links go out untagged", err);
        return null;
      }
    },
  };
}

/** The copy's own hosts: where every brand's pages are, and where links in emails point when that is somewhere else (a test copy). */
function copyHosts(): string[] {
  const links = emailLinkOrigin();
  return [...new Set([platformHost(), URL.canParse(links) ? new URL(links).host.toLowerCase() : null])].filter((host): host is string => Boolean(host));
}

/**
 * Whether any link in what was sent opens a page that YouGrow doesn't serve, such as one on the brand's own
 * site. A page it does serve, an idea's or one built elsewhere and published here, has none of the brand's own
 * analytics on it, so a tool there never sees who came by a link to one. `written`: everything a link can be in.
 */
export const linksOffYouGrow = (written: readonly (string | null | undefined)[]): boolean =>
  opensElsewhere(written.filter(Boolean).join("\n"), [...copyHosts(), pagesHost()].filter(Boolean));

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
  return { code: tagger.code, address: safely(tagger.address), text: safely(tagger.text), html: safely(tagger.html), body: safely(tagger.body) };
}

/** What a post is called: its content plan's name, the only title it has, else its own first line. */
export async function postTitle(ctx: TenantContext, post: Pick<ScheduledPost, "workspaceId" | "contentPlanId" | "body">, db?: FirestoreLike): Promise<string> {
  const plan = await soft("a post's name not read, so its first line is used", getContentPlan(ctx, post.workspaceId, post.contentPlanId, db), null);
  return plan?.name.trim() || (post.body.trim().split("\n", 1)[0] ?? "");
}
