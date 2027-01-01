import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { H2 } from "@/components/developers/Doc";
import DevelopersHome from "@/app/developers/page";
import ConnectYourCodeDocs from "@/app/developers/connect-your-code/page";
import ContextEndpointDocs from "@/app/developers/context-endpoint/page";
import OpenSourceDocs from "@/app/developers/open-source/page";
import EventsMoved from "@/app/developers/events/page";
import { GET as eventsMarkdown } from "@/app/developers/events.md/route";
import SecurityDocs from "@/app/developers/security/page";
import UsersDocs from "@/app/developers/users/page";
import SiteSignupsDocs from "@/app/developers/site-signups/page";
import PageComponentsDocs from "@/app/developers/page-components/page";
import WebhooksDocs from "@/app/developers/webhooks/page";
import WorkDocs from "@/app/developers/work/page";
import EditorToolsDocs from "@/app/developers/editor-tools/page";
import ListsDocs from "@/app/developers/lists/page";
import Base44Docs from "@/app/developers/base44/page";
import LovableDocs from "@/app/developers/lovable/page";
import N8nDocs from "@/app/developers/n8n/page";
import { RESERVED_EVENTS } from "@/lib/connect/protocol";
import { EventRequestSchema, UserPatchSchema } from "@/lib/connect/v2/contract";
import { aiTellsIn, dashesIn } from "@/lib/content/writingRules";
import { ENTERPRISE_FEATURES, HOSTED_ONLY } from "@/lib/enterprise/features";
import vectors from "../../../sdk/node/test/vectors.json";
import { agentFile, agentRedirect, llmsFullTxt, llmsTxt, MARKDOWN, pageMarkdown } from "./agentDocs";
import { DOC_PAGES, hasMarkdown } from "./docs";
import { docsOrigin } from "./flags";
import { SCALAR_SCRIPT, SCALAR_VERSION } from "./scalar";
import { jsonSchema, SCHEMAS } from "./schemas";
import { STATE_NOTES, USER_FIELDS } from "./userFields";

// Every switched page is shown, so its links, sections and Markdown are checked too.
vi.hoisted(() => {
  process.env.LAUNCH_SITE_SIGNUPS_ENABLED = "true";
  process.env.SITES_COMPONENTS_ENABLED = "true";
  process.env.SITES_PAGE_KEYS_ENABLED = "true";
  // Work for coding agents (K's Work slice) needs Work on too.
  process.env.WORK_ENABLED = "true";
  process.env.WORK_KEYS_ENABLED = "true";
  // Tools for your editor (website builder slice 4) needs Work keys too.
  process.env.SITES_MCP_ENABLED = "true";
  // Lists over API v2 (piece E) needs lists, and so fields and the one People list, on too.
  // Apps built with Base44 needs API v2 on too.
  process.env.API_V2_ENABLED = "true";
  process.env.BASE44_CONNECT_ENABLED = "true";
  // So do Apps built with Lovable and Products built with n8n (Work task 85).
  process.env.LOVABLE_CONNECT_ENABLED = "true";
  process.env.N8N_CONNECT_ENABLED = "true";
  // YouGrow inside Base44's AI (Work task 34): route 2 on Grow your Base44 app and the guide, the Products tools, the Base44 key.
  process.env.BASE44_MCP_ENABLED = "true";
  // YouGrow inside Lovable's AI, which calls with a key (Work task 85).
  process.env.LOVABLE_MCP_ENABLED = "true";
  process.env.MCP_SIGN_IN_ENABLED = "true";
  // Page addresses proven by a tag, in the Base44 guide and Page components.
  process.env.SITES_TAG_VERIFY_ENABLED = "true";
  for (const k of ["AUDIENCE_PERSON_LINKS_ENABLED", "AUDIENCE_ONE_VIEW_ENABLED", "ONTOLOGY_PERSON_IDS_ENABLED", "AUDIENCE_FIELDS_ENABLED", "LISTS_ENABLED", "LISTS_API_ENABLED"]) process.env[k] = "true";
});

const ORIGIN = "https://yougrow.test";
const PAGES: Record<string, () => ReactNode> = {
  "": DevelopersHome,
  "connect-your-code": ConnectYourCodeDocs,
  users: UsersDocs,
  base44: Base44Docs,
  lovable: LovableDocs,
  n8n: N8nDocs,
  "site-signups": SiteSignupsDocs,
  "page-components": PageComponentsDocs,
  "context-endpoint": ContextEndpointDocs,
  webhooks: WebhooksDocs,
  security: SecurityDocs,
  work: WorkDocs,
  "editor-tools": EditorToolsDocs,
  lists: ListsDocs,
  "open-source": OpenSourceDocs,
};

type El = { type: unknown; props: { children?: ReactNode } & Record<string, unknown> };
const isEl = (n: unknown): n is El => typeof n === "object" && n !== null && "type" in n && "props" in n;

/** The text of every H2 in a page's element tree — what the HTML page shows. */
function h2s(node: ReactNode): string[] {
  const text = (n: ReactNode): string =>
    Array.isArray(n) ? n.map(text).join("") : typeof n === "string" || typeof n === "number" ? String(n) : isEl(n) ? text(n.props.children) : "";
  const out: string[] = [];
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isEl(n)) return;
    if (n.type === H2) out.push(text(n.props.children).trim());
    walk(n.props.children);
    if (Array.isArray(n.props.rows)) walk(n.props.rows as ReactNode);
  };
  walk(node);
  return out;
}

describe("docs as Markdown", () => {
  it("has a Markdown twin for every docs page but the API reference, with the same sections", () => {
    expect(DOC_PAGES.filter(hasMarkdown).map((p) => p.slug).sort()).toEqual(Object.keys(PAGES).sort());
    for (const page of DOC_PAGES.filter(hasMarkdown)) {
      const md = pageMarkdown(page.slug, ORIGIN)!;
      const sections = h2s(PAGES[page.slug]!());
      expect(sections.length, page.path).toBeGreaterThan(0);
      expect(md, page.path).toMatch(/^# \S/);
      for (const s of sections) expect(md, `${page.path}: ${s}`).toContain(`\n## ${s}\n`);
      // The code's own undefined, in the code a page shows, isn't a hole in the page.
      const typed = (code: string) => code.replace(/[|?=] undefined\b|[)}] : undefined\b|', undefined\]/g, "");
      expect(md.replace(/^```[\s\S]*?^```/gm, typed), page.path).not.toMatch(/\[object Object\]|undefined|NaN/);
    }
    expect(DOC_PAGES.find((p) => p.slug === "api")).toMatchObject({ path: "/developers/api", markdown: false });
    expect(pageMarkdown("api", ORIGIN)).toBeNull();
  });

  it("turns links into absolute URLs, docs links into their .md twins, and leaves the API reference as a page", () => {
    const md = pageMarkdown("", ORIGIN)!;
    expect(md).toContain(`(${ORIGIN}/developers/users.md)`);
    expect(md).toContain(`(${ORIGIN}/developers/connect-your-code.md)`);
    expect(md).toContain(`(${ORIGIN}/developers/api)`);
    expect(md).toContain(`(${ORIGIN}/developers/openapi.json)`);
    expect(md).toContain("(https://www.npmjs.com/package/@yougrowai/node)");
    expect(md).not.toMatch(/\]\(\//); // no relative links left
    expect(md).not.toContain("/developers/events");
  });

  it("says who joins a journey once it is live, as this environment does it", () => {
    const ourselves = "; and when a journey goes live, or is turned on again after a pause, we enrol everyone still inside it ourselves (see test mode)";
    const again = "Once the journey is live, or is turned on again after a pause, send the people who signed up meanwhile again.";
    vi.stubEnv("LIFECYCLE_GO_LIVE_SWEEP", "true");
    const on = pageMarkdown("users", ORIGIN)!;
    expect([on.includes(`inside the window${ourselves}`), on.includes("We do the same when a live journey, or your product, is turned on again"), on.includes(again)]).toEqual([true, true, false]);
    vi.stubEnv("LIFECYCLE_GO_LIVE_SWEEP", "false");
    const off = pageMarkdown("users", ORIGIN)!;
    expect([off.includes("inside the window (see test mode)"), off.includes("ourselves"), off.includes(again)]).toEqual([true, false, true]);
    vi.unstubAllEnvs();
  });

  it("documents API v2 with this environment's origin, every field and every response", () => {
    const md = pageMarkdown("users", ORIGIN)!;
    const origin = docsOrigin(); // code samples show this environment's origin
    expect(md).toContain(`curl -u "$YOUGROW_KEY_ID:$YOUGROW_SECRET" -X PATCH "${origin}/api/v2/users/user_123"`);
    expect(md).toContain("requests.patch(url, json=patch, auth=AUTH, timeout=10)");
    expect(md).toContain("await yg.users.update(");
    expect(md).toContain("| Field | Type | Notes |");
    for (const key of Object.keys(UserPatchSchema.shape)) expect(md, key).toMatch(new RegExp(`\\| \`${key}\` \\| `));
    expect(md).toMatch(/\| `signedUpAt` \| `string` \| When the account was created/);
    for (const code of ["200 applied: true", "200 applied: false", "204", "400 invalid", "401 unauthorized", "404 not_found", "413 body_too_large", "429 rate_limited"]) {
      expect(md, code).toContain(`| \`${code}\` |`);
    }
    expect(md).toContain("traits: { yg_invite:"); // invited from a waitlist
    const security = pageMarkdown("security", ORIGIN)!;
    expect(security).toContain("## Authenticating your requests");
    expect(security).toContain("> **Important:** Verify against the **raw** body.");
  });

  it("names exactly the events v2 refuses, and allows onboarding.completed", () => {
    const md = pageMarkdown("users", ORIGIN)!;
    for (const name of Object.values(RESERVED_EVENTS)) {
      const refused = !EventRequestSchema.safeParse({ event: name }).success;
      if (refused) expect(md, name).toContain(`\`${name}\``);
    }
    expect(EventRequestSchema.safeParse({ event: RESERVED_EVENTS.onboardingCompleted }).success).toBe(true);
    expect(md).toContain("`onboarding.completed` marks the user activated");
  });

  it("documents every field, in the order of the contract", () => {
    expect(USER_FIELDS.map((f) => f.name)).toEqual(Object.keys(UserPatchSchema.shape));
    expect(Object.keys(STATE_NOTES).length).toBeGreaterThan(0);
  });

  it("mentions API v1 only to say it's gone", () => {
    const full = llmsFullTxt(ORIGIN);
    const v1 = full.split("\n").filter((l) => /api\/v1|HMAC-SHA256|x-yougrow-signature|x-yougrow-timestamp|messageId|identify|onboarding\.step_completed` events/i.test(l));
    expect(v1).toEqual([expect.stringContaining("Removed on 2026-09-25")]);
  });

  it("says what is open and what is Enterprise, in the house style", () => {
    const md = pageMarkdown("open-source", ORIGIN)!;
    expect(md).toContain("\n## What is open and what is Enterprise\n");
    const section = md.split("\n## ").find((s) => s.startsWith("What is open and what is Enterprise\n"))!;
    for (const f of ENTERPRISE_FEATURES) expect(section, f.id).toContain(`- ${f.label}\n`);
    for (const item of HOSTED_ONLY) expect(section, item).toContain(`- ${item}\n`);
    expect(section).toContain("None is released yet.");
    expect(section).toContain("/blob/main/LICENSING.md)");
    expect(section).toContain("drafts under legal review, not yet in force.");
    expect(section).not.toMatch(/[\u2014\u2013]/);
    expect(dashesIn(section)).toEqual([]);
    expect(aiTellsIn(section)).toEqual([]);
    expect(md).toContain("/blob/main/docs/cla/individual.md): a draft under legal review, not yet in force.");
    expect(pageMarkdown("", ORIGIN)).toContain(`see [the licences](${ORIGIN}/developers/open-source.md)`);
    expect(llmsTxt(ORIGIN)).toContain("and see what is open and what is Enterprise.");
  });

  it("returns null for a page that doesn't exist", () => {
    expect(pageMarkdown("nope", ORIGIN)).toBeNull();
    expect(pageMarkdown("constructor", ORIGIN)).toBeNull();
    expect(pageMarkdown("events", ORIGIN)).toBeNull();
  });
});

describe("llms.txt and llms-full.txt", () => {
  it("indexes every page with a twin, the OpenAPI spec, every schema and the test vectors", () => {
    const txt = llmsTxt(ORIGIN);
    expect(txt).toMatch(/^# YouGrow\n\n> /);
    for (const p of DOC_PAGES.filter(hasMarkdown)) expect(txt).toContain(`](${ORIGIN}${p.path}.md): `);
    expect(txt).not.toContain(`${ORIGIN}/developers/api.md`);
    expect(txt).toContain(`(${ORIGIN}/developers/openapi.json)`);
    for (const name of Object.keys(SCHEMAS)) expect(txt).toContain(`(${ORIGIN}/developers/schema/${name})`);
    expect(txt).toContain(`(${ORIGIN}/developers/test-vectors.json)`);
    expect(txt).toContain(`(${ORIGIN}/developers/llms-full.txt)`);
    expect(txt).toContain("API v1 (`POST /api/v1/events`, HMAC-signed) was removed on 2026-09-25");
  });

  it("puts every page with a twin in one file, in reading order", () => {
    const full = llmsFullTxt(ORIGIN);
    const pages = DOC_PAGES.filter(hasMarkdown);
    const at = pages.map((p) => full.indexOf(`<!-- ${ORIGIN}${p.path} -->`));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(full).not.toContain(`<!-- ${ORIGIN}/developers/api -->`);
  });
});

describe("JSON Schemas", () => {
  it("publishes each API message, generated from the API's validators", () => {
    expect(Object.keys(SCHEMAS)).toEqual([
      "user-patch.json",
      "batch-request.json",
      "event.json",
      "user.json",
      "patch-response.json",
      "batch-response.json",
      "context-request.json",
      "context-response.json",
      "webhook.json",
    ]);
    for (const name of Object.keys(SCHEMAS)) {
      const s = jsonSchema(name, ORIGIN)!;
      expect(s).toMatchObject({ $schema: "https://json-schema.org/draft/2020-12/schema", $id: `${ORIGIN}/developers/schema/${name}` });
      expect(s.type === "object" || Array.isArray(s.anyOf), name).toBe(true);
    }
    expect(jsonSchema("nope.json", ORIGIN)).toBeNull();
    expect(jsonSchema("toString", ORIGIN)).toBeNull();
    expect(jsonSchema("events.json", ORIGIN)).toBeNull(); // API v1 is gone
  });

  it("describes what you send strictly, with the contract's limits and the field notes", () => {
    type Obj = { properties: Record<string, { description?: string; maxProperties?: number }>; additionalProperties?: unknown; required?: string[] };
    const patch = jsonSchema("user-patch.json", ORIGIN) as unknown as Obj;
    expect(Object.keys(patch.properties)).toEqual(Object.keys(UserPatchSchema.shape));
    expect(patch.additionalProperties).toBe(false); // unknown fields are refused
    expect(patch.required).toBeUndefined(); // every field is optional
    expect(patch.properties.steps!.maxProperties).toBe(50);
    expect(patch.properties.signedUpAt!.description).toMatch(/^When the account was created/);

    const batch = jsonSchema("batch-request.json", ORIGIN) as unknown as { properties: { users: { maxItems: number; minItems: number; items: Obj } } };
    expect(batch.properties.users).toMatchObject({ minItems: 1, maxItems: 100 });
    expect(batch.properties.users.items.required).toEqual(["userId"]);
    expect(batch.properties.users.items.properties.userId!.description).toMatch(/^Your own id for the user/);

    const response = jsonSchema("context-response.json", ORIGIN) as { required?: string[] };
    expect(response.required).toEqual(["asOf"]); // what a customer sends: defaults are optional
  });

  it("lets what we send gain fields", () => {
    for (const name of ["user.json", "batch-response.json", "context-request.json", "webhook.json"]) {
      expect(JSON.stringify(jsonSchema(name, ORIGIN)), name).not.toContain('"additionalProperties":false');
    }
    const user = jsonSchema("user.json", ORIGIN) as { properties: Record<string, { description?: string }> };
    expect(user.properties.optOuts!.description).toContain("The API can't lift them");
  });

  it("serves the same test vectors the SDK pins", () => {
    expect(vectors.outbound.tokens.length).toBeGreaterThan(0);
    expect(vectors.outbound.jwks.keys.length).toBeGreaterThan(0);
  });
});

describe("the API reference viewer", () => {
  it("loads Scalar pinned to an exact version, with Subresource Integrity", () => {
    expect(SCALAR_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(SCALAR_SCRIPT.src).toBe(`https://cdn.jsdelivr.net/npm/@scalar/api-reference@${SCALAR_VERSION}/dist/browser/standalone.js`);
    expect(SCALAR_SCRIPT.integrity).toMatch(/^sha384-[A-Za-z0-9+/]{64}$/);
  });
});

describe("agent files follow the docs flag", () => {
  const before = process.env.DEVELOPERS_DOCS_ENABLED;
  afterEach(() => {
    process.env.DEVELOPERS_DOCS_ENABLED = before;
  });

  it("404s while the docs are off", async () => {
    process.env.DEVELOPERS_DOCS_ENABLED = "false";
    const res = agentFile(() => "# hi\n", MARKDOWN);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(agentRedirect("/developers/users.md").status).toBe(404);
  });

  it("serves Markdown, not indexed, while they're on — and 404s an unknown name", async () => {
    process.env.DEVELOPERS_DOCS_ENABLED = "true";
    const res = agentFile(() => "# hi\n", MARKDOWN);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(await res.text()).toBe("# hi\n");
    expect(agentFile(() => null, MARKDOWN).status).toBe(404);
  });
});

describe("the old events page", () => {
  const before = process.env.DEVELOPERS_DOCS_ENABLED;
  afterEach(() => {
    process.env.DEVELOPERS_DOCS_ENABLED = before;
  });

  it("redirects permanently to Sending users", () => {
    let thrown: unknown;
    try {
      EventsMoved();
    } catch (err) {
      thrown = err;
    }
    expect(String((thrown as { digest?: string }).digest)).toMatch(/^NEXT_REDIRECT;replace;\/developers\/users;308;/);
  });

  it("sends agents from events.md to users.md with a 301", () => {
    process.env.DEVELOPERS_DOCS_ENABLED = "true";
    const res = eventsMarkdown();
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("/developers/users.md");
    process.env.DEVELOPERS_DOCS_ENABLED = "false";
    expect(eventsMarkdown().status).toBe(404);
  });
});

describe("docs for features behind a switch", () => {
  afterEach(() => {
    delete process.env.CONNECT_DATE_FACTS;
    delete process.env.LIFECYCLE_DATE_START;
  });

  it("describe date facts only where they're switched on, in the pages and their markdown", () => {
    const users = () => pageMarkdown("users", ORIGIN)!;
    const context = () => pageMarkdown("context-endpoint", ORIGIN)!;
    expect(users()).not.toContain("### Dates");
    expect(context()).not.toContain("**Dates.**");

    process.env.CONNECT_DATE_FACTS = "true";
    expect(users()).toContain("### Dates");
    expect(users()).toContain('{ "facts": { "last_active_at": "2026-10-08T09:12:00Z", "trial_ends_on": "2026-11-01" } }');
    expect(users()).toContain("**Send the date itself, never a count of days.**");
    // Who to send it for: everyone once (a quiet person's date never changes), and nobody who has none.
    expect(users()).toContain("**Send it once for everyone you already hold, then whenever it changes.**");
    expect(users()).toContain("**Leave it out for someone who has no such date**");
    expect(users()).toContain("set the fact's type to **date** in your product's Catalog");
    expect(users()).toContain("Send any date fact a journey starts from");
    // A bad date is reported like a bad profile field, wherever the docs describe those.
    expect(users()).toContain("or a date fact whose value isn't a date, doesn't sink a write");
    expect(users()).toContain("or date fact whose invalid value we left as it was");
    expect(context()).toContain("**Dates.**");
    // Starting a journey from a date has its own switch.
    expect(users()).not.toContain("A journey can start from a date");
    process.env.LIFECYCLE_DATE_START = "true";
    expect(users()).toContain("A journey can start from a date");
    expect(users()).toContain("we check everyone's stored date once a day");
  });

  it("say which date Audience reads as last active only where the person view is on", () => {
    process.env.CONNECT_DATE_FACTS = "true";
    const users = () => pageMarkdown("users", ORIGIN)!;
    expect(users()).not.toContain("Last active");
    process.env.AUDIENCE_PERSON_VIEW = "true";
    process.env.LIFECYCLE_ENABLED = "true";
    try {
      expect(users()).toContain("Name the date someone last used your product `last_active_at`, a date kept per person.");
      expect(users()).toContain("shows it as their **Last active** and marks them quiet once it is 14 days old");
    } finally {
      delete process.env.AUDIENCE_PERSON_VIEW;
      delete process.env.LIFECYCLE_ENABLED;
    }
  });

  it("with date facts off, describes ignored fields exactly as before", () => {
    const users = pageMarkdown("users", ORIGIN)!;
    expect(users).toContain("An invalid `email`, `firstName`, `lastName`, `timezone` or `locale` doesn't sink a write");
    expect(users).toContain("`ignoredFields` lists any profile field (`email`, `firstName`, `lastName`, `timezone`, `locale`) whose invalid value we left as it was.");
    expect(users).not.toContain("date fact");
  });

  it("say, with or without date facts, that a request about one entity can return the person's own facts", () => {
    expect(pageMarkdown("context-endpoint", ORIGIN)).toContain("Facts are matched by id, so the person's own facts");
  });
});

describe("Sign-ups from your site (LAUNCH_SITE_SIGNUPS_ENABLED)", () => {
  afterEach(() => {
    process.env.LAUNCH_SITE_SIGNUPS_ENABLED = "true";
  });

  it("documents the call, every field and every response", () => {
    const md = pageMarkdown("site-signups", ORIGIN)!;
    expect(md).toContain('-u "$YOUGROW_KEY_ID:$YOUGROW_SECRET"');
    for (const field of ["email", "firstName", "locale", "source"]) expect(md, field).toMatch(new RegExp(`\\| \`${field}\` \\| `));
    for (const body of ["confirmation_sent", "already_confirmed", "not_sent: recently_sent", "not_sent: blocked", "not_sent: removed", "launch_closed", "rate_limited", "email_unavailable"]) {
      expect(md, body).toContain(body);
    }
    expect(pageMarkdown("users", ORIGIN)).toContain(`(${ORIGIN}/developers/site-signups.md)`);
  });

  it("is listed only while the switch is on", () => {
    expect(llmsTxt(ORIGIN)).toContain(`${ORIGIN}/developers/site-signups.md`);
    process.env.LAUNCH_SITE_SIGNUPS_ENABLED = "false";
    expect(llmsTxt(ORIGIN)).not.toContain("site-signups");
    expect(llmsFullTxt(ORIGIN)).not.toContain("Sign-ups from your site");
    expect(pageMarkdown("users", ORIGIN)).not.toContain("site-signups");
  });
});

describe("launches called ideas on the screens (NEXT_PUBLIC_NAV_IDEAS_ENABLED)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const NOTE = "YouGrow's screens call a launch an idea. It is the same thing, with the same id and the same site key, and the API keeps the word launch, as in the error `launch_closed`.";
  const wordsOn = () => {
    for (const name of ["NEXT_PUBLIC_NAV_V2_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE2_ENABLED", "NEXT_PUBLIC_NAV_V2_PHASE3_ENABLED", "NEXT_PUBLIC_NAV_IDEAS_ENABLED", "LAUNCH_IDEAS_ENABLED"]) {
      vi.stubEnv(name, "true");
    }
  };

  it("say on the two pages that name launches that the API keeps the word, and change nothing else in it", () => {
    wordsOn();
    for (const slug of ["site-signups", "users"]) expect(pageMarkdown(slug, ORIGIN), slug).toContain(`**Launches and ideas.** ${NOTE}`);
    expect(dashesIn(NOTE)).toEqual([]);
    expect(aiTellsIn(NOTE)).toEqual([]);
    expect(pageMarkdown("site-signups", ORIGIN)).toContain("launch_closed");
  });

  it("say nothing about ideas while the words are off, or ideas are", () => {
    for (const slug of ["site-signups", "users"]) expect(pageMarkdown(slug, ORIGIN), slug).not.toContain("Launches and ideas");
    wordsOn();
    vi.stubEnv("LAUNCH_IDEAS_ENABLED", "false");
    expect(pageMarkdown("site-signups", ORIGIN)).not.toContain("Launches and ideas");
  });
});
