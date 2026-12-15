import { z } from "zod";
import { BASE44_FUNCTION, BASE44_SECRET } from "@/lib/connect/base44Code";
import { invalidateConnectionCaches } from "@/lib/connect/connectionAuth";
import { buildIntegrationGuide } from "@/lib/connect/integrationGuide";
import { listRepoAnalyses, proposeProductMap } from "@/lib/connect/repoAnalysis";
import { docsOrigin, isDevelopersDocsEnabled } from "@/lib/developers/flags";
import { forTenant, isRateLimited, type RateLimitConfig } from "@/lib/tenant";
import type { ProductConnection } from "@/lib/types/productConnection";
import { isSitesPagesEnabled } from "../flags";
import { ideaOf, pageLine, pagesOf } from "./reads";
import { sitesDone, sitesRefuse, sitesTool, type SitesCall, type SitesRefusal, type SitesTool } from "./tools";
import { PRODUCTS_WORDS as W, SITES_CALL_WORDS, SITES_READ_WORDS, SITES_WRITE_WORDS } from "./words";

/**
 * The Products tools (Work task 34, BASE44_MCP_ENABLED): what Base44's AI reads about the brand's
 * Base44 app, so it can wire the app to YouGrow from inside Base44 and check it worked. Only for a
 * key with Products ticked (SitesTool.needs), and only the key's brand: the connection is always
 * one of the brand's own, read through forTenant.
 *
 * - get_connect_kit: the app's connection, its public key id, the secret's NAME (never the
 *   secret), the function to write and the whole prompt Connect a product gives a person.
 * - check_connection: whether a sign up has reached YouGrow, when the last one came, how many
 *   people the app has sent (counted to 100, never listed), and an idea's pages.
 * - propose_catalog: the app's getting started steps and facts as a proposal, which a person
 *   reviews on the product's Learn from repo tab (src/lib/connect/repoAnalysis.ts,
 *   proposeProductMap). An admin's key only, and nothing reaches the catalog without a person.
 *
 * The X-Base44-App-Id header (SitesCall.base44AppId) only helps choose among the brand's own
 * Base44 apps, and an admin's key that may write stamps it on an app that has none yet. It is never
 * a reason to allow anything.
 */

const dbOf = (call: SitesCall) => call.deps.regionDb?.(call.ctx.region);

/** How many people check_connection counts before it says "more than". */
export const USERS_COUNTED = 100;
/** How many of the brand's connections the tools read, at most. */
const CONNECTIONS_READ = 50;

const AppRef = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .optional()
  .describe("The app's name or connection id, only when the brand has more than one app built with Base44.");

/** The brand's Base44 apps that can still send: built with Base44, and not revoked. */
async function base44Apps(call: SitesCall): Promise<ProductConnection[]> {
  const all = await forTenant(call.ctx, dbOf(call)).productConnections.find({ limit: CONNECTIONS_READ });
  return all.filter((c) => c.kind === "custom" && c.status !== "revoked" && c.builtWith?.platform === "base44").sort((a, b) => a.name.localeCompare(b.name));
}

const appsLine = (apps: readonly ProductConnection[]) => apps.map((c) => `${c.name} (${c.id})`).join(", ");

/**
 * The app the call means: the one named, else the one the app id hint names, else the only one.
 * `picked` says it wasn't chosen by the hint, so the hint may be stamped on it.
 */
async function appFor(call: SitesCall, ref: string | undefined): Promise<{ app: ProductConnection; picked: boolean } | SitesRefusal> {
  const apps = await base44Apps(call);
  if (!apps.length) return sitesRefuse(404, "no_base44_app", W.noApp);
  if (ref) {
    const want = ref.toLowerCase();
    const app = apps.find((c) => c.id === ref) ?? apps.find((c) => c.name.toLowerCase() === want);
    return app ? { app, picked: true } : sitesRefuse(404, "app_missing", `${W.appMissing} ${appsLine(apps)}.`);
  }
  const hinted = call.base44AppId ? apps.filter((c) => c.builtWith?.appId === call.base44AppId) : [];
  if (hinted.length === 1) return { app: hinted[0]!, picked: false };
  if (apps.length === 1) return { app: apps[0]!, picked: true };
  return sitesRefuse(409, "which_app", `${W.whichApp} ${appsLine(apps)}.`);
}

/**
 * Stamps the Base44 app id the call carried on an app that has none, with an admin's key that may
 * write: Base44 named the app (`by: "base44"`). Never over another id, and never when another of
 * the brand's apps already has it. A stamp that fails leaves the answer as it is.
 */
async function stampAppId(call: SitesCall, app: ProductConnection): Promise<ProductConnection> {
  const appId = call.base44AppId;
  if (!appId || app.builtWith?.appId || call.ctx.role !== "admin") return app;
  if ((await call.access()) !== "write") return app;
  try {
    if ((await base44Apps(call)).some((c) => c.builtWith?.appId === appId)) return app;
    const at = new Date().toISOString();
    const builtWith = { platform: "base44" as const, appId, by: "base44" as const, at };
    await forTenant(call.ctx, dbOf(call)).productConnections.update(app.id, { builtWith, updatedAt: at });
    invalidateConnectionCaches(app.keyId, call.ctx.tenantId, app.id);
    return { ...app, builtWith };
  } catch (err) {
    console.error(JSON.stringify({ severity: "WARNING", message: "[sites_mcp] base44 app id stamp failed", keyId: call.key.id, error: err instanceof Error ? err.message.slice(0, 200) : "error" }));
    return app;
  }
}

async function openApp(call: SitesCall, ref: string | undefined): Promise<ProductConnection | SitesRefusal> {
  const found = await appFor(call, ref);
  if ("ok" in found) return found;
  return found.picked ? stampAppId(call, found.app) : found.app;
}

const appLine = (c: ProductConnection) => ({ id: c.id, name: c.name, status: c.status, environment: c.environment ?? null, appId: c.builtWith?.appId ?? null });

// get_connect_kit -------------------------------------------------------------------------------

const getConnectKit = sitesTool({
  name: "get_connect_kit",
  title: "Get the kit to send the app's sign ups",
  description:
    "What a Base44 app needs to send its sign ups to YouGrow: the app's public key id, the name of the secret to ask the person for (never the secret), the backend function to write, and the whole job as a prompt with the brand's steps and facts.",
  kind: "read",
  needs: "products",
  input: z.object({ app: AppRef }).strict(),
  run: async (call, args) => {
    const app = await openApp(call, args.app);
    if ("ok" in app) return app;
    const origin = docsOrigin(call.origin);
    const docs = isDevelopersDocsEnabled();
    const analysis = (await listRepoAnalyses(call.ctx, app.id, dbOf(call))).find((a) => a.map) ?? null;
    const guide = buildIntegrationGuide({ connection: app, analysis, origin, productName: app.name, docs });
    return sitesDone({
      app: appLine(app),
      keyId: app.keyId,
      secretName: BASE44_SECRET,
      secret: W.secret,
      functionName: BASE44_FUNCTION,
      prompt: guide.base44Prompt,
      guide: docs ? `${origin}/developers/base44.md` : null,
      next: W.kitNext,
    });
  },
});

// check_connection ------------------------------------------------------------------------------

const checkConnection = sitesTool({
  name: "check_connection",
  title: "Check the app is sending",
  description:
    "Whether the Base44 app's sign ups reach YouGrow: if one has, when the last came, and how many people the app has sent. With an idea, also whether its waitlist is on a live page. Totals only, never a person.",
  kind: "read",
  needs: "products",
  input: z
    .object({
      app: AppRef,
      idea: z
        .string()
        .regex(/^[A-Za-z0-9_-]{1,128}$/, "an idea's id, from list_ideas")
        .optional()
        .describe("An idea's id, from list_ideas, to check its waitlist's pages too."),
    })
    .strict(),
  run: async (call, args) => {
    const app = await openApp(call, args.app);
    if ("ok" in app) return app;
    // Counted, never listed: a find on one field needs no composite index, and stops at 101.
    const sent = await forTenant(call.ctx, dbOf(call)).productUsers.find({ where: [["connectionId", "==", app.id]], limit: USERS_COUNTED + 1 });
    const lastEventAt = app.health?.lastEventAt ?? null;
    let waitlist: Record<string, unknown> | null = null;
    if (args.idea) {
      const c = await ideaOf(call, args.idea);
      if (!c) return sitesRefuse(404, "not_found", SITES_READ_WORDS.ideaMissing);
      if (!isSitesPagesEnabled()) waitlist = { idea: c.id, pages: null, off: SITES_WRITE_WORDS.pagesOff };
      else {
        const pages = (await pagesOf(call, c.id)).map(pageLine);
        const live = pages.some((p) => p.status === "live");
        waitlist = { idea: c.id, pages, live, says: live ? W.waitlistLive : W.waitlistNotYet };
      }
    }
    return sitesDone({
      app: appLine(app),
      signUpSeen: Boolean(lastEventAt),
      lastEventAt,
      usersSent: Math.min(sent.length, USERS_COUNTED),
      moreThan: sent.length > USERS_COUNTED,
      says: lastEventAt ? W.signUpSeen : W.noSignUp,
      ...(waitlist ? { waitlist } : {}),
    });
  },
});

// propose_catalog -------------------------------------------------------------------------------

/** Proposals, per brand: each is one write, and a person reviews each one. */
export const PROPOSE_LIMIT: RateLimitConfig = { prefix: "base44_propose", burstLimit: 3, hourlyLimit: 10 };

const CatalogId = z.string().trim().min(1).max(64);
const ProposedStepIn = z
  .object({
    id: CatalogId.describe("A short id in lower case with underscores, such as create_project."),
    label: z.string().trim().min(1).max(120).describe("What the person does, in the app's own words."),
    completion: z.string().trim().max(500).optional().describe("How the app knows it's done, in plain words."),
    path: z.string().trim().max(300).optional().describe("Where in the app it's done, such as /projects/new."),
  })
  .strict();
const ProposedFactIn = z
  .object({
    id: CatalogId.describe("A short id in lower case with underscores, such as projects_made."),
    label: z.string().trim().min(1).max(120).describe("What the number or value is, in plain words."),
    type: z.enum(["number", "string", "boolean", "date"]).default("number"),
    unit: z.string().trim().max(20).optional(),
    description: z.string().trim().max(500).optional(),
    source: z.string().trim().max(200).optional().describe("Where the app keeps it, such as the Project entity."),
    appliesWhen: z.string().trim().max(200).optional().describe("Who has it, when only some people do."),
  })
  .strict();

const PROPOSE_REFUSALS: Record<string, { status: number; message: string }> = {
  not_found: { status: 404, message: W.noApp },
  nothing_proposed: { status: 400, message: W.nothingProposed },
  duplicate_id: { status: 400, message: W.duplicateId },
  analysis_daily_cap: { status: 429, message: W.dailyCap },
};

const proposeCatalog = sitesTool({
  name: "propose_catalog",
  title: "Propose the app's steps and facts",
  description:
    "Proposes the Base44 app's getting started steps (up to 20) and the facts it keeps about each person (up to 30), so YouGrow's emails can name them. A person reviews the proposal in YouGrow and keeps what's right: nothing changes until they do. An admin's key only.",
  kind: "write",
  needs: "products",
  input: z
    .object({
      app: AppRef,
      summary: z.string().trim().max(1500).optional().describe("What the app is for, in a few sentences."),
      steps: z.array(ProposedStepIn).max(20).default([]).describe("The steps a new person takes to get going, in order."),
      facts: z.array(ProposedFactIn).max(30).default([]).describe("Facts the app keeps about each person, such as how many projects they made."),
    })
    .strict(),
  run: async (call, args) => {
    if (call.ctx.role !== "admin") return sitesRefuse(403, "admin_only", W.adminPropose);
    if (!args.steps.length && !args.facts.length) return sitesRefuse(400, "nothing_proposed", W.nothingProposed);
    const app = await openApp(call, args.app);
    if ("ok" in app) return app;
    const limit = call.deps.limit ?? ((s: string, c: RateLimitConfig) => isRateLimited(s, c, { db: call.deps.controlDb }));
    if (await limit(call.ctx.tenantId, PROPOSE_LIMIT)) return sitesRefuse(429, "propose_limited", W.proposeLimited);
    const r = await proposeProductMap(call.ctx, app.id, { summary: args.summary, steps: args.steps, facts: args.facts }, { db: dbOf(call) });
    if (!r.ok) {
      const known = PROPOSE_REFUSALS[r.error];
      if (known) return sitesRefuse(known.status, r.error, known.message);
      return sitesRefuse(400, r.error, `${SITES_CALL_WORDS.invalidInput}${typeof r.detail === "string" ? ` ${r.detail.slice(0, 300)}` : ""}`);
    }
    const map = r.value.analysis.map;
    return sitesDone({
      app: appLine(app),
      proposal: r.value.analysis.id,
      steps: map?.onboardingSteps.map((s) => s.id) ?? [],
      facts: map?.facts.map((f) => f.id) ?? [],
      review: `${call.origin}/admin/products/${app.id}?tab=learn`,
      says: r.value.replaced ? `${W.proposed} ${W.replaced}` : W.proposed,
    });
  },
});

/** The Products tools, in the order tools/list gives them. */
export const PRODUCTS_TOOLS: readonly SitesTool[] = [getConnectKit, checkConnection, proposeCatalog];
