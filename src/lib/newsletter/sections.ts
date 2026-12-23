import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { listRecentContentPlans } from "@/lib/tenant/workspaceContent";
import { approvedSectionFor } from "@/lib/whatsNew/newsletter";
import { outlineArticle } from "@/lib/content/blog/outline";
import type { NewsletterSettingsView } from "./settings";
import { SECTION_WORDS } from "./words";

/**
 * The sections of the brand's newsletter's issue (Work task 57), from its Settings: the opening the
 * writer made, What's new from each ticked product (its newest approved section, word for word),
 * and the newest article live on the brand's blog, in the order Settings give. The writer never
 * sees the What's new or blog sections, so their words can't change on the way.
 */

export interface IssueWhatsNew {
  productId: string;
  name: string;
  draftId: string;
  markdown: string;
}

export interface IssueArticle {
  title: string;
  url: string;
}

export interface IssueParts {
  whatsNew: IssueWhatsNew[];
  blog: IssueArticle | null;
}

export interface SectionsDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

/** How far the blog section looks: the brand's first programmes, and each one's newest plans. */
const BLOG_LOOK = { programmes: 20, plans: 50 } as const;

/** The newest blog article marked live, with its address and title, or null. Never throws. */
export async function newestLiveArticle(ctx: TenantContext, db?: FirestoreLike): Promise<IssueArticle | null> {
  try {
    const programmes = (await forTenant(ctx, db).workspaces.find({ limit: 200 })).filter((w) => !w.archivedAt).slice(0, BLOG_LOOK.programmes);
    let best: (IssueArticle & { at: string }) | null = null;
    for (const ws of programmes) {
      const plans = await listRecentContentPlans(ctx, ws.id, BLOG_LOOK.plans, db).catch(() => []);
      for (const plan of plans) {
        if (plan.status === "archived" || plan.topology.hubChannel !== "blog") continue;
        const hub = plan.graph.nodes.find((n) => n.type === "hub" && n.channel === "blog");
        const live = hub?.blog?.live;
        if (!hub || !live?.url || !/^https?:\/\//i.test(live.url)) continue;
        const published = hub.blog?.dates?.published;
        const at = (typeof published === "string" ? published : published?.at) || live.at;
        if (best && best.at >= at) continue;
        const title = outlineArticle(hub.body).title || hub.blog?.metaTitle?.trim() || plan.name;
        best = { title, url: live.url, at };
      }
    }
    return best ? { title: best.title, url: best.url } : null;
  } catch (err) {
    console.error("[newsletter] reading the newest live article failed", err);
    return null;
  }
}

/** What goes into this week's issue from Settings: each ticked product's approved section, and the blog's newest article. */
export async function issueParts(ctx: TenantContext, settings: NewsletterSettingsView, deps: SectionsDeps = {}): Promise<IssueParts> {
  const on = (kind: string) => settings.sections.some((s) => s.kind === kind && s.on);
  const whatsNew: IssueWhatsNew[] = [];
  if (on("whats_new")) {
    for (const productId of settings.whatsNew.productIds) {
      const section = await approvedSectionFor(ctx, productId, deps);
      if (!section) continue;
      const conn = await forTenant(ctx, deps.db).productConnections.getById(productId).catch(() => null);
      whatsNew.push({ productId, name: conn?.name ?? "", draftId: section.draftId, markdown: section.markdown });
    }
  }
  const blog = on("from_blog") ? await newestLiveArticle(ctx, deps.db) : null;
  return { whatsNew, blog };
}

const HEADING_RE = /^#{1,6}\s+/;

/** A product's section without its own heading: the newsletter gives the heading. Pure. */
export function sectionItems(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length && (!lines[i]!.trim() || HEADING_RE.test(lines[i]!))) i++;
  return lines.slice(i).join("\n").trim();
}

const plain = (s: string) => s.replace(/[\r\n]+/g, " ").replace(/[[\]<>`*_#]/g, "").trim();

/** The What's new section: one heading, then each product's lines, under its name when there are several. Pure. */
export function whatsNewBlock(heading: string, parts: readonly IssueWhatsNew[]): string {
  const withItems = parts.map((p) => ({ name: plain(p.name), items: sectionItems(p.markdown) })).filter((p) => p.items);
  if (!withItems.length) return "";
  const title = `## ${plain(heading) || SECTION_WORDS.whats_new.label}`;
  if (withItems.length === 1) return `${title}\n\n${withItems[0]!.items}`;
  return [title, ...withItems.map((p) => (p.name ? `### ${p.name}\n\n${p.items}` : p.items))].join("\n\n");
}

/** The From the blog section: the article's title as its link. Pure. */
export function blogBlock(article: IssueArticle | null): string {
  if (!article || !/^https?:\/\//i.test(article.url)) return "";
  const url = article.url.replace(/[()\s<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
  return `## ${SECTION_WORDS.from_blog.label}\n\n[${plain(article.title) || url}](${url})`;
}

/** The writer's title (its headings at the top) and the rest of what it wrote. Pure. */
function splitTitle(body: string): { title: string; opening: string } {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length && (!lines[i]!.trim() || HEADING_RE.test(lines[i]!))) i++;
  return { title: lines.slice(0, i).join("\n").trim(), opening: lines.slice(i).join("\n").trim() };
}

/**
 * The issue's body: the writer's title first, then each section that is on, in Settings' order.
 * When it won't fit `maxChars`, sections drop from the end until it does; the writer's own words
 * always stay. Pure.
 */
export function composeIssue(
  writerBody: string,
  settings: Pick<NewsletterSettingsView, "sections" | "whatsNew">,
  parts: IssueParts,
  maxChars: number,
): string {
  const { title, opening } = splitTitle(writerBody);
  const blocks: Array<{ kind: string; text: string }> = [];
  for (const s of settings.sections) {
    if (!s.on && s.kind !== "opening") continue;
    const text =
      s.kind === "opening" ? opening : s.kind === "whats_new" ? whatsNewBlock(settings.whatsNew.heading, parts.whatsNew) : blogBlock(parts.blog);
    if (text) blocks.push({ kind: s.kind, text });
  }
  const join = (bs: typeof blocks) => [title, ...bs.map((b) => b.text)].filter(Boolean).join("\n\n");
  let out = join(blocks);
  while (out.length > maxChars) {
    const last = blocks.map((b) => b.kind !== "opening").lastIndexOf(true);
    if (last < 0) return writerBody;
    blocks.splice(last, 1);
    out = join(blocks);
  }
  return out;
}
