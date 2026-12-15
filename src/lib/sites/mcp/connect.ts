import { z } from "zod";
import { BASE44_FUNCTION, BASE44_SECRET } from "@/lib/connect/base44Code";
import { environmentOf } from "@/lib/connect/environments";
import { buildIntegrationGuide } from "@/lib/connect/integrationGuide";
import { listRepoAnalyses, PROPOSALS_PER_DAY, proposeProductMap } from "@/lib/connect/repoAnalysis";
import { docsOrigin, isDevelopersDocsEnabled } from "@/lib/developers/flags";
import { forTenant } from "@/lib/tenant";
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
 * Base44 apps that already carry an app id, and rules out one that carries another. Nothing here
 * writes it: a key lives in a Base44 workspace's settings, so every app there calls with the same
 * key and its own id, and a call can't show which product it belongs to. It is never a reason to
 * allow anything.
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

/** The brand's Base44 apps that can still send: built with Base44, and not revoked. One field, so no composite index. */
async function base44Apps(call: SitesCall): Promise<ProductConnection[]> {
  const all = await forTenant(call.ctx, dbOf(call)).productConnections.find({ where: [["builtWith.platform", "==", "base44"]], limit: CONNECTIONS_READ });
  return all.filter((c) => c.kind === "custom" && c.status !== "revoked" && c.builtWith?.platform === "base44").sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** Each app with its copy (staging and production share a name) and its id, which always tells them apart. */
const appsLine = (apps: readonly ProductConnection[]) =>
  apps
    .map((c) => {
      const env = environmentOf(c);
      return `${c.name}${env ? `, ${env}` : ""} (${c.id})`;
    })
    .join(", ");

/**
 * The app the call means, among the brand's own: the one named by id, or by a name only one has;
 * else the one whose app id the call's hint matches; else the only one. An app that carries another
 * Base44 app's id is never this caller's, so the hint rules it out.
 */
async function openApp(call: SitesCall, ref: string | undefined): Promise<ProductConnection | SitesRefusal> {
  const all = await base44Apps(call);
  const hint = call.base44AppId ?? null;
  const apps = hint ? all.filter((c) => !c.builtWith?.appId || c.builtWith.appId === hint) : all;
  if (!apps.length) return sitesRefuse(404, "no_base44_app", W.noApp);
  if (ref) {
    const byId = apps.find((c) => c.id === ref);
    if (byId) return byId;
    const named = apps.filter((c) => c.name.toLowerCase() === ref.toLowerCase());
    if (named.length === 1) return named[0]!;
    if (named.length > 1) return sitesRefuse(409, "which_app", `${W.sameName} ${appsLine(named)}.`);
    return sitesRefuse(404, "app_missing", `${W.appMissing} ${appsLine(apps)}.`);
  }
  const hinted = hint ? apps.filter((c) => c.builtWith?.appId === hint) : [];
  if (hinted.length === 1) return hinted[0]!;
  if (apps.length === 1) return apps[0]!;
  return sitesRefuse(409, "which_app", `${W.whichApp} ${appsLine(apps)}.`);
}

const appLine = (c: ProductConnection) => ({ id: c.id, name: c.name, status: c.status, environment: environmentOf(c), appId: c.builtWith?.appId ?? null });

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

/** Proposals a brand may get in a day, for the docs: proposeProductMap holds to it. */
export { PROPOSALS_PER_DAY };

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
  proposals_daily_cap: { status: 429, message: W.dailyCap },
  analysis_in_progress: { status: 409, message: W.learning },
  code_map_waiting: { status: 409, message: W.codeMapWaiting },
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
