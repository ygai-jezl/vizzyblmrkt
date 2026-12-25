import { forTenant } from "@/lib/tenant";
import type { FirestoreLike, TenantContext } from "@/lib/tenant/types";
import { listRecentContentPlans } from "@/lib/tenant/workspaceContent";
import { approvedSectionFor } from "@/lib/whatsNew/newsletter";
import { outlineArticle } from "@/lib/content/blog/outline";
import type { NewsletterSectionKind } from "@/lib/types/workspace";
import type { NewsletterSettingsView } from "./settings";
import { hasSection, type IssueGap } from "./gaps";
import { issueHead, plainLine as plain } from "./head";
import { DEFAULT_WHATS_NEW_HEADING } from "./settings";
import { SECTION_WORDS } from "./words";

/**
 * The sections of the brand's newsletter's issue (Work task 57), from its Settings: the opening the
 * writer made, What's new from each ticked product (its newest approved section, word for word),
 * and the newest article live on the brand's blog, in the order Settings give. The writer never
 * sees the What's new or blog sections, so their words can't change on the way. A section with
 * nothing to put in is left out with why (gaps.ts), so no screen says it is there.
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
  /** Why a section that is on has nothing to put in. */
  missing: IssueGap[];
}

export interface SectionsDeps {
  db?: FirestoreLike;
  now?: () => Date;
}

/** How far the blog section looks: the brand's first programmes, and each one's newest plans. */
const BLOG_LOOK = { programmes: 20, plans: 50 } as const;

/** The newest blog article marked live, with its address and title, or null; "unreadable" when that couldn't be checked. Never throws. */
export async function newestLiveArticle(ctx: TenantContext, db?: FirestoreLike): Promise<IssueArticle | "unreadable" | null> {
  try {
    const programmes = (await forTenant(ctx, db).workspaces.find({ limit: 200 })).filter((w) => !w.archivedAt).slice(0, BLOG_LOOK.programmes);
    let best: (IssueArticle & { at: string }) | null = null;
    let missed = false;
    for (const ws of programmes) {
      const plans = await listRecentContentPlans(ctx, ws.id, BLOG_LOOK.plans, db).catch(() => {
        missed = true;
        return [];
      });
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
    // A programme that couldn't be read may hold the only live article, so "none" would be a guess.
    return best ? { title: best.title, url: best.url } : missed ? "unreadable" : null;
  } catch (err) {
    console.error("[newsletter] reading the newest live article failed", err);
    return "unreadable";
  }
}

/** What goes into this week's issue from Settings: each ticked product's approved section, and the blog's newest article, with why any is missing. */
export async function issueParts(ctx: TenantContext, settings: NewsletterSettingsView, deps: SectionsDeps = {}): Promise<IssueParts> {
  const on = (kind: string) => settings.sections.some((s) => s.kind === kind && s.on);
  const whatsNew: IssueWhatsNew[] = [];
  const missing: IssueGap[] = [];
  if (on("whats_new")) {
    let unreadable = false;
    for (const productId of settings.whatsNew.productIds) {
      const section = await approvedSectionFor(ctx, productId, { ...deps, onUnreadable: () => (unreadable = true) });
      if (!section) continue;
      const conn = await forTenant(ctx, deps.db).productConnections.getById(productId).catch(() => null);
      whatsNew.push({ productId, name: conn?.name ?? "", draftId: section.draftId, markdown: section.markdown });
    }
    // One product's section missing because it couldn't be read is said too, not only when all are.
    if (unreadable) missing.push("whats_new_unreadable");
    else if (!whatsNew.length) missing.push(settings.whatsNew.productIds.length ? "whats_new_none_approved" : "whats_new_no_product");
  }
  const newest = on("from_blog") ? await newestLiveArticle(ctx, deps.db) : null;
  const blog = newest === "unreadable" ? null : newest;
  if (on("from_blog") && !blog) missing.push(newest === "unreadable" ? "from_blog_unreadable" : "from_blog_none_live");
  return { whatsNew, blog, missing };
}

const HEADING_RE = /^#{1,6}\s+/;

/** A product's section without its own heading: the newsletter gives the heading. Pure. */
export function sectionItems(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length && (!lines[i]!.trim() || HEADING_RE.test(lines[i]!))) i++;
  return lines.slice(i).join("\n").trim();
}

/** The What's new section: one heading, then each product's lines, under its name when there are several. Pure. */
export function whatsNewBlock(heading: string, parts: readonly IssueWhatsNew[]): string {
  const withItems = parts.map((p) => ({ name: plain(p.name), items: sectionItems(p.markdown) })).filter((p) => p.items);
  if (!withItems.length) return "";
  const title = `## ${plain(heading) || SECTION_WORDS.whats_new.label}`;
  if (withItems.length === 1) return `${title}\n\n${withItems[0]!.items}`;
  return [title, ...withItems.map((p) => (p.name ? `### ${p.name}\n\n${p.items}` : p.items))].join("\n\n");
}

/** An address as a Markdown link takes it: nothing in it can end the link early. */
const linkUrl = (url: string) => url.replace(/[()\s<>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);

/** The From the blog section: the article's title as its link. Pure. */
export function blogBlock(article: IssueArticle | null): string {
  if (!article || !/^https?:\/\//i.test(article.url)) return "";
  const url = linkUrl(article.url);
  return `## ${SECTION_WORDS.from_blog.label}\n\n[${plain(article.title) || url}](${url})`;
}

type Settings = Pick<NewsletterSettingsView, "sections" | "whatsNew">;
type Block = { kind: NewsletterSectionKind; text: string };

/** An issue's words, and what was left out of them. */
export interface ComposedIssue {
  body: string;
  leftOut: IssueGap[];
}

/** The sections that are on and have something in them, the opening aside, in Settings' order. */
function blocksOf(settings: Settings, parts: IssueParts): Block[] {
  return settings.sections
    .filter((s) => s.on && s.kind !== "opening")
    .map((s) => ({ kind: s.kind, text: s.kind === "whats_new" ? whatsNewBlock(settings.whatsNew.heading, parts.whatsNew) : blogBlock(parts.blog) }))
    .filter((b) => b.text);
}

/** Join what fits: sections drop from the end until it does, never the opening. */
function fit(blocks: Block[], join: (bs: Block[]) => string, maxChars: number, missing: readonly IssueGap[]): ComposedIssue {
  const kept = [...blocks];
  const tooLong: IssueGap[] = [];
  while (join(kept).length > maxChars) {
    const last = kept.map((b) => b.kind !== "opening").lastIndexOf(true);
    if (last < 0) break;
    tooLong.push(kept[last]!.kind === "whats_new" ? "whats_new_too_long" : "from_blog_too_long");
    kept.splice(last, 1);
  }
  return { body: join(kept), leftOut: [...missing, ...tooLong] };
}

const joined = (head: string, blocks: Block[]) => [head, ...blocks.map((b) => b.text)].filter(Boolean).join("\n\n");

/**
 * The issue's body: the writer's headline first, then each section that is on, in Settings' order.
 * When it won't fit `maxChars`, sections drop from the end until it does; the writer's own words
 * always stay. Pure.
 */
export function composeIssue(writerBody: string, settings: Settings, parts: IssueParts, maxChars: number): ComposedIssue {
  const { head, rest } = issueHead(writerBody);
  const others = blocksOf(settings, parts);
  const blocks: Block[] = settings.sections.flatMap((s) => (s.kind === "opening" ? (rest ? [{ kind: s.kind, text: rest }] : []) : others.filter((b) => b.kind === s.kind)));
  const out = fit(blocks, (bs) => joined(head, bs), maxChars, parts.missing);
  // Too long even alone: the writer's words as they came (the plan's own limit then says so).
  return out.body.length > maxChars ? { ...out, body: writerBody } : out;
}

/**
 * Whether the words already hold a section: under its heading, or under one a person or Settings has
 * changed since, when what it would add is there word for word. Pure.
 */
function alreadyIn(words: string, kind: NewsletterSectionKind, settings: Settings, parts: IssueParts): boolean {
  if (kind === "from_blog") return hasSection(words, SECTION_WORDS.from_blog.label) || (!!parts.blog && words.includes(`](${linkUrl(parts.blog.url)})`));
  if (kind !== "whats_new") return false;
  return (
    hasSection(words, settings.whatsNew.heading) ||
    hasSection(words, DEFAULT_WHATS_NEW_HEADING) ||
    parts.whatsNew.map((p) => sectionItems(p.markdown)).some((items) => !!items && words.includes(items))
  );
}

/**
 * The issue when there is nothing to write an opening from: a headline and the sections, with the
 * opening left for a person. Words already on the hub stay as they are, and only a section that
 * isn't there yet is added after them, so generating again never takes away what someone wrote, puts
 * a section in twice or says one that is there was left out. "" when there is nothing to put in it at
 * all. Pure.
 */
export function composeWithoutOpening(existing: string, headline: string, settings: Settings, parts: IssueParts, maxChars: number): ComposedIssue {
  const words = existing.trim().replace(/\r\n/g, "\n");
  const there = (["whats_new", "from_blog"] as const).filter((kind) => alreadyIn(words, kind, settings, parts));
  const blocks = blocksOf(settings, parts).filter((b) => !there.some((kind) => kind === b.kind));
  // Every gap's code starts with its section's kind (words.ts).
  const missing = parts.missing.filter((gap) => !there.some((kind) => gap.startsWith(kind)));
  if (!words && !blocks.length) return { body: "", leftOut: missing };
  return fit(blocks, (bs) => joined(words || `# ${plain(headline)}`, bs), maxChars, missing);
}
