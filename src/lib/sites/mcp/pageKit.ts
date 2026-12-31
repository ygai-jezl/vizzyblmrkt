import { z } from "zod";
import { brandLookKey } from "@/lib/looks/looks";
import { lookLinks } from "@/lib/looks/view";
import { isBase44McpEnabled, isLovableMcpEnabled } from "@/lib/connect/flags";
import { lovableHeadCode } from "@/lib/connect/lovableCode";
import { LOVABLE_FILES } from "@/lib/connect/lovableNames";
import { platformOrigin } from "@/lib/platform/origin";
import { parsePageTagClaims } from "@/lib/types/pageTag";
import { isSitesComponentsEnabled, isSitesLooksEnabled, isSitesPageKeysEnabled, isSitesPagesEnabled, isSitesTagVerifyEnabled } from "../flags";
import { pageStatus } from "../launchPages";
import { connectPageFor } from "../pageAdmin";
import { pageAddressView } from "../pageAddresses";
import { pageOrigins } from "../origins";
import { currentPageKey, makePageKey } from "../pageKeys";
import { PAGE_STATUS_WORDS, panelWords, YOUR_PAGES_ERRORS } from "../words";
import { ideaOf } from "./reads";
import { sitesDone, sitesRefuse, sitesTool, type SitesCall, type SitesTool } from "./tools";
import { onSitesLine, SITES_CALL_WORDS, SITES_READ_WORDS, SITES_WRITE_WORDS as W } from "./words";
import { brandPageAddresses } from "../tagVerify";

/**
 * The Sites write tools (slice 4): get_page_kit, the code that puts an idea's waitlist on a page in
 * the person's own project, making the idea's page key when it has none; and connect_page, which
 * connects the live page and checks it now, as Connect a page does. Both are writes, so a Read only
 * key can't use them, and both need an admin where the Page & widget tab does: making a page key
 * and connecting a page.
 */

/**
 * base44 is a Base44 app: React, with its own scripts in index.html (BASE44_MCP_ENABLED). lovable is a
 * Lovable app, on either of Lovable's stacks (LOVABLE_MCP_ENABLED).
 */
export const PAGE_STACKS = ["html", "react", "next", "astro", "base44", "lovable"] as const;
export type PageStack = (typeof PAGE_STACKS)[number];

/** The stacks get_page_kit takes here: lovable only while YouGrow works inside Lovable's AI. */
export const pageStacks = (): PageStack[] => PAGE_STACKS.filter((s) => s !== "lovable" || isLovableMcpEnabled());

const IdeaId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/, "an idea's id, from list_ideas");
const dbOf = (call: SitesCall) => call.deps.regionDb?.(call.ctx.region);

/** The waitlist parts every page may use, each with the same page key. */
export const KIT_PARTS = [
  { tag: "yg-waitlist", what: "The sign up form, then You're in with the person's place and share link." },
  { tag: "yg-count", what: "How many people are on the list." },
  { tag: "yg-leaderboard", what: "The top referrers, by first name." },
  { tag: "yg-status", what: "Check my place, for someone already on the list." },
  { tag: "yg-share", what: "The share links, once someone has signed up." },
] as const;

export interface KitFile {
  /** Where the code goes, in words. */
  where: string;
  code: string;
}

/** The JSX types for the parts, so TypeScript takes them and page-key. */
const JSX_TYPES = [
  'import type { DetailedHTMLProps, HTMLAttributes } from "react";',
  'type YgPart = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { "page-key"?: string; lang?: string };',
  'declare module "react" {',
  "  namespace JSX {",
  "    interface IntrinsicElements {",
  ...KIT_PARTS.map((p) => `      "${p.tag}": YgPart;`),
  "    }",
  "  }",
  "}",
].join("\n");

/** The code for one stack. Pure: the script's address, the page key and the look's CSS when one is picked. */
export function kitFiles(stack: PageStack, o: { script: string; pageKey: string; lookCss: string | null }): KitFile[] {
  const link = o.lookCss ? `<link rel="stylesheet" href="${o.lookCss}">` : null;
  switch (stack) {
    case "html":
      return [
        ...(link ? [{ where: "In the page's <head>", code: link }] : []),
        { where: "Where the waitlist goes, in the page's <body>", code: `<script src="${o.script}" defer></script>\n<yg-waitlist key="${o.pageKey}"></yg-waitlist>` },
      ];
    case "react":
      return [
        { where: "In index.html's <head>, once", code: [...(link ? [link] : []), `<script src="${o.script}" defer></script>`].join("\n") },
        { where: "Where the waitlist goes, in a component", code: `<yg-waitlist page-key="${o.pageKey}"></yg-waitlist>` },
        { where: "For TypeScript, in a .d.ts file in src", code: JSX_TYPES },
      ];
    case "next":
      return [
        ...(link ? [{ where: "In app/layout.tsx, inside <head>", code: link.replace(/>$/, " />") }] : []),
        { where: "In app/layout.tsx, inside <body>, once", code: `import Script from "next/script";\n\n<Script src="${o.script}" strategy="afterInteractive" />` },
        { where: "Where the waitlist goes, in a page or component", code: `<yg-waitlist page-key="${o.pageKey}"></yg-waitlist>` },
        { where: "For TypeScript, in a .d.ts file at the project's root", code: JSX_TYPES },
      ];
    case "astro":
      return [
        ...(link ? [{ where: "In the layout's <head>", code: link }] : []),
        { where: "Where the waitlist goes, in a .astro page", code: `<script is:inline src="${o.script}" defer></script>\n<yg-waitlist key="${o.pageKey}"></yg-waitlist>` },
      ];
    case "base44":
      return [
        ...(link ? [{ where: "In index.html's <head>, once", code: link }] : []),
        { where: "In index.html's <body>, once, next to Base44's own scripts", code: `<script src="${o.script}" defer></script>` },
        { where: "Where the waitlist goes, in a page or component", code: `<yg-waitlist page-key="${o.pageKey}"></yg-waitlist>` },
      ];
    case "lovable":
      return [
        { where: `A newer app: in ${LOVABLE_FILES.head.newer}, once`, code: lovableHeadCode("newer", { script: o.script, css: o.lookCss }) },
        { where: `An older app: in ${LOVABLE_FILES.head.older}'s <head>, once`, code: lovableHeadCode("older", { script: o.script, css: o.lookCss }) },
        { where: "Where the waitlist goes, in a page or component", code: `<yg-waitlist page-key="${o.pageKey}"></yg-waitlist>` },
        { where: "For TypeScript, in a .d.ts file in src", code: JSX_TYPES },
      ];
  }
}

/**
 * For an app builder's app: the brand's page addresses and their tags when tags prove addresses, since
 * the builder's own address can't take DNS records, else the line to use a domain of its own. Read from
 * the brand as the key gate read it, so no second read; the tag is no secret, it goes on a public page.
 */
function addressesFor(call: SitesCall, says: { tag: string; domain: string }): Record<string, unknown> {
  if (!isSitesTagVerifyEnabled()) return { addresses: says.domain };
  const claims = parsePageTagClaims(call.brand.pageTagClaims).map(pageAddressView);
  return { pageAddresses: claims.map((v) => ({ origin: v.origin, state: v.state, tag: v.tag })), addresses: says.tag };
}

/** What a builder's app is told past the files: how its pages are made, and how its address takes sign ups. */
function builderKit(call: SitesCall, stack: PageStack): Record<string, unknown> {
  if (stack === "base44") return { base44: W.base44Kit, ...addressesFor(call, { tag: W.base44Tag, domain: W.base44Domain }) };
  if (stack === "lovable") return { lovable: W.lovableKit, ...addressesFor(call, { tag: W.lovableTag, domain: W.lovableDomain }) };
  return {};
}

// get_page_kit ----------------------------------------------------------------------------------

const getPageKit = sitesTool({
  name: "get_page_kit",
  title: "Get the waitlist kit for a page",
  // Read at each call, so Lovable is named only while its switch is on.
  get description() {
    return `The code that puts an idea's waitlist on a page in this project, for plain HTML, React, Next.js, ${isLovableMcpEnabled() ? "Astro, a Base44 app or a Lovable app" : "Astro or a Base44 app"}: the script, the waitlist part with the idea's page key, and the brand's look when one is picked. Makes the idea's page key when it has none (an admin's key only).`;
  },
  kind: "write",
  get input() {
    const stacks = pageStacks();
    return z
      .object({
        idea: IdeaId.describe("The idea's id, from list_ideas."),
        stack: z.enum(stacks).default("html").describe(`${stacks.slice(0, -1).join(", ")} or ${stacks.at(-1)}.`),
      })
      .strict();
  },
  run: async (call, args) => {
    if (!isSitesComponentsEnabled()) return sitesRefuse(409, "components_off", W.componentsOff);
    if (!isSitesPageKeysEnabled()) return sitesRefuse(409, "page_keys_off", W.pageKeysOff);
    if (args.stack === "base44" && !isBase44McpEnabled()) return sitesRefuse(409, "base44_off", W.base44Off);
    const c = await ideaOf(call, args.idea);
    if (!c) return sitesRefuse(404, "not_found", SITES_READ_WORDS.ideaMissing);
    const db = dbOf(call);
    let key = await currentPageKey(call.ctx, c.id, { db });
    let made = false;
    if (!key) {
      if (call.ctx.role !== "admin") return sitesRefuse(403, "admin_only", W.adminKey);
      const r = await makePageKey(call.ctx, c.id, { db, createdBy: call.ctx.userId ?? null });
      if ("key" in r) {
        key = r.key;
        made = true;
      } else key = await currentPageKey(call.ctx, c.id, { db });
      if (!key) return sitesRefuse(503, "unavailable", SITES_CALL_WORDS.keyFailed);
    }
    const look = isSitesLooksEnabled() && brandLookKey(call.brand) ? lookLinks(call.brand.id, call.origin) : null;
    const sites = pageOrigins(brandPageAddresses(call.brand), [platformOrigin(), call.origin]);
    const script = `${call.origin}/sites.js`;
    return sitesDone({
      idea: c.id,
      name: c.waitlistName,
      stack: args.stack,
      pageKey: key.keyId,
      ...(made ? { made: W.madeKey } : {}),
      script,
      files: kitFiles(args.stack, { script, pageKey: key.keyId, lookCss: look?.css ?? null }),
      ...(args.stack === "html" || args.stack === "astro" ? {} : { reactKey: W.reactKey }),
      ...builderKit(call, args.stack),
      parts: KIT_PARTS,
      look: look ? { css: look.css, tokens: look.tokens } : null,
      sites,
      where: sites.length ? onSitesLine(sites) : SITES_READ_WORDS.noOrigins,
      rules: W.rules,
      next: "Once the page is live, connect it with connect_page so YouGrow checks it each day.",
    });
  },
});

// connect_page ----------------------------------------------------------------------------------

const connect = sitesTool({
  name: "connect_page",
  title: "Connect a live page",
  description: "Connect the live page that carries an idea's waitlist, by its https address. YouGrow reads it now to check the waitlist is on it, then again each day. Only pages on the brand's verified sites can be read.",
  kind: "write",
  input: z
    .object({
      idea: IdeaId.describe("The idea's id, from list_ideas."),
      url: z.string().trim().min(1).max(2000).describe("The page's https address."),
    })
    .strict(),
  run: async (call, args) => {
    if (!isSitesPagesEnabled()) return sitesRefuse(409, "pages_off", W.pagesOff);
    if (call.ctx.role !== "admin") return sitesRefuse(403, "admin_only", W.adminConnect);
    const c = await ideaOf(call, args.idea);
    if (!c) return sitesRefuse(404, "not_found", SITES_READ_WORDS.ideaMissing);
    const out = await connectPageFor(call.ctx, c.id, args.url, { db: dbOf(call), allowedOrigins: brandPageAddresses(call.brand), ...(call.deps.readPage ? { read: call.deps.readPage } : {}) });
    if (!out.ok) return sitesRefuse(out.error === "too_many_checks" ? 429 : out.error === "too_many_pages" ? 409 : 400, out.error, panelWords(YOUR_PAGES_ERRORS[out.error], { one: "idea" }));
    const status = pageStatus(out.page);
    return sitesDone({ idea: c.id, url: out.page.url, connected: out.page.connected, status, says: PAGE_STATUS_WORDS[status].text });
  },
});

/** The write tools, in the order tools/list gives them. */
export const SITES_WRITE_TOOLS: readonly SitesTool[] = [getPageKit, connect];
