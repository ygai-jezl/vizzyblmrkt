import { isSiteSignupsEnabled } from "@/lib/waitlist/siteFlags";
import { isWorkKeysEnabled } from "@/lib/work/flags";
import { isListsApiEnabled } from "@/lib/lists/flags";
import { isSitesMcpEnabled, isSitesPanelEnabled } from "@/lib/sites/flags";
import { isBase44ConnectEnabled, isLovableConnectEnabled, isN8nConnectEnabled } from "@/lib/connect/flags";

/**
 * The /developers pages, in reading order — one list for the docs navigation,
 * the Markdown twins (`<path>.md`), llms.txt and llms-full.txt.
 */
export interface DocPage {
  /** "" for the overview. */
  slug: string;
  path: string;
  label: string;
  /** One line for llms.txt. */
  summary: string;
  /**
   * False for a page with no Markdown twin. The API reference renders the
   * OpenAPI spec in the browser, so agents read /developers/openapi.json instead.
   */
  markdown?: false;
  /** A page about a switched-off feature: listed and served only while its switch is on. */
  onlyWhen?: "site_signups" | "sites" | "sites_mcp" | "work_keys" | "lists_api" | "base44" | "lovable" | "n8n";
}

export const DOC_PAGES: DocPage[] = [
  {
    slug: "",
    path: "/developers",
    label: "Overview",
    summary: "How a connection works (your users' state, the context endpoint and webhooks), getting started, and the Node SDK.",
  },
  {
    slug: "connect-your-code",
    path: "/developers/connect-your-code",
    label: "Connecting your code",
    summary: "Read-only GitHub or GitLab access, so YouGrow can learn your product from its code.",
  },
  {
    slug: "users",
    path: "/developers/users",
    label: "Sending users",
    summary:
      "API v2: send each user's current state — sign-ups, onboarding steps, facts, opt-outs, exclusions and deletion — with the fields, responses, errors and limits.",
  },
  {
    slug: "base44",
    path: "/developers/base44",
    label: "Apps built with Base44",
    summary:
      "Send a Base44 app's users to YouGrow from a backend function: the secret, the function's code, the Signup workflow or calls from the app, consent, deletion and the people the app already has.",
    onlyWhen: "base44",
  },
  {
    slug: "lovable",
    path: "/developers/lovable",
    label: "Apps built with Lovable",
    summary:
      "Send a Lovable app's users to YouGrow from its own server code: the secret, the code for newer and older apps, the call at each sign in, consent, deletion and the people the app already has.",
    onlyWhen: "lovable",
  },
  {
    slug: "n8n",
    path: "/developers/n8n",
    label: "Products built with n8n",
    summary:
      "Send a product's users to YouGrow from an n8n workflow: the nodes to paste for a sign up, for what someone does later, for the people the product already has and for a deleted account, with the credential and consent.",
    onlyWhen: "n8n",
  },
  {
    slug: "site-signups",
    path: "/developers/site-signups",
    label: "Sign-ups from your site",
    summary:
      "Your own sign-up box: your server adds each email to a launch with its site key, and YouGrow confirms it. The call, fields, responses and limits.",
    onlyWhen: "site_signups",
  },
  {
    slug: "page-components",
    path: "/developers/page-components",
    label: "Page components",
    summary:
      "The waitlist on a page you host: the /sites.js script, its five parts, their attributes, events and CSS variables, the calls they make with a page key, and their refusals.",
    onlyWhen: "sites",
  },
  {
    slug: "context-endpoint",
    path: "/developers/context-endpoint",
    label: "Context endpoint",
    summary: "Optional: answer YouGrow's signed request for one user's live steps, facts and insights just before an email, or hold or stop their email.",
  },
  {
    slug: "webhooks",
    path: "/developers/webhooks",
    label: "Webhooks",
    summary: "Receive YouGrow's signed notifications, such as an unsubscribe, and mirror them in your product.",
  },
  {
    slug: "security",
    path: "/developers/security",
    label: "Authentication",
    summary: "Authenticating your requests (HTTP Basic, secret rotation), verifying YouGrow's ES256 tokens, reading the raw body, and test vectors.",
  },
  {
    slug: "work",
    path: "/developers/work",
    label: "Work for coding agents",
    summary:
      "Connect Claude Code, Cursor or a script to a team's Work list with a person's Work key: the MCP server's tools, its REST reads, what next says, the errors and the limits.",
    onlyWhen: "work_keys",
  },
  {
    slug: "editor-tools",
    path: "/developers/editor-tools",
    label: "Tools for your editor",
    summary:
      "Let the AI in Antigravity or another editor build a page for a brand's idea: the Sites MCP server, the YouGrow plugin, the key, each tool's arguments, the waitlist kit, the errors and the limits.",
    onlyWhen: "sites_mcp",
  },
  {
    slug: "lists",
    path: "/developers/lists",
    label: "Lists over API v2",
    summary: "Read a brand's lists with a person's Work key: each list's stages and counts, its entries a page at a time and an entry's stage moves, by REST or MCP. Reads only, never a name.",
    onlyWhen: "lists_api",
  },
  {
    slug: "open-source",
    path: "/developers/open-source",
    label: "Open source",
    summary:
      "YouGrow is open source: run it on your laptop with no accounts, host your own copy on Google Cloud, build on it with Claude Code or Cursor, and see what is open and what is Enterprise.",
  },
  {
    slug: "api",
    path: "/developers/api",
    label: "API reference",
    summary: "Every endpoint, field and response of API v2, rendered from the OpenAPI 3.1 spec.",
    markdown: false,
  },
];

/** Whether a page is listed and served now (its switch, if it has one, is on). */
export function isDocPageShown(page: Pick<DocPage, "onlyWhen">): boolean {
  if (page.onlyWhen === "site_signups") return isSiteSignupsEnabled();
  if (page.onlyWhen === "sites") return isSitesPanelEnabled();
  if (page.onlyWhen === "sites_mcp") return isSitesMcpEnabled();
  if (page.onlyWhen === "work_keys") return isWorkKeysEnabled();
  if (page.onlyWhen === "lists_api") return isListsApiEnabled();
  if (page.onlyWhen === "base44") return isBase44ConnectEnabled();
  if (page.onlyWhen === "lovable") return isLovableConnectEnabled();
  if (page.onlyWhen === "n8n") return isN8nConnectEnabled();
  return true;
}

/** The pages to list now: every page, less those whose switch is off. */
export function shownDocPages(): DocPage[] {
  return DOC_PAGES.filter(isDocPageShown);
}

/** Whether a page has a Markdown twin (and so a place in llms-full.txt). */
export function hasMarkdown(page: Pick<DocPage, "markdown">): boolean {
  return page.markdown !== false;
}

/** The Markdown twin of a docs page: `/developers` → `/developers.md`. */
export function markdownPath(page: Pick<DocPage, "path">): string {
  return `${page.path}.md`;
}
