import { z } from "zod";
import { BASE44_FUNCTION } from "@/lib/connect/base44Code";
import { BUILDERS, type Builder } from "@/lib/connect/builders";
import { isBuilderAiOn } from "@/lib/connect/builders/on";
import { connectStatus } from "@/lib/connect/builders/status";
import { environmentOf } from "@/lib/connect/environments";
import { buildIntegrationGuide } from "@/lib/connect/integrationGuide";
import { LOVABLE_EDGE_FUNCTION, LOVABLE_FUNCTION } from "@/lib/connect/lovableNames";
import { latestUsableMap, PROPOSALS_PER_DAY, proposeProductMap } from "@/lib/connect/repoAnalysis";
import { docsOrigin, isDevelopersDocsEnabled } from "@/lib/developers/flags";
import { forTenant } from "@/lib/tenant";
import { BUILT_WITH_PLATFORMS, type ProductConnection } from "@/lib/types/productConnection";
import { isSitesPagesEnabled } from "../flags";
import { ideaOf, pageLine, pagesOf } from "./reads";
import { sitesDone, sitesRefuse, sitesTool, type SitesCall, type SitesRefusal, type SitesTool } from "./tools";
import { LOVABLE_PRODUCTS_WORDS, PRODUCTS_WORDS, SHARED_DAILY_CAP, SITES_CALL_WORDS, SITES_READ_WORDS, SITES_WRITE_WORDS, type ProductsWords } from "./words";

/**
 * The Products tools: what an app builder's AI reads about the brand's app built there, so it can wire
 * the app to YouGrow from inside the builder and check it worked. Base44's AI has them with a key
 * made for Base44 (Work task 34, BASE44_MCP_ENABLED), and Lovable's with one made for Lovable (Work task 85,
 * LOVABLE_MCP_ENABLED).
 * Each builder has its own three, under the same names, and reads only the products built with it
 * (SitesTool.builder). Only with Products ticked, and only the caller's brand: the connection is always
 * one of the brand's own, read through forTenant.
 *
 * - get_connect_kit: the app's connection, its public key id, the secret's NAME (never the
 *   secret), the function to write and the whole prompt Connect a product gives a person.
 * - check_connection: whether a sign up has reached YouGrow, when the last one came, how many
 *   people the app has sent (counted to 100, never listed), and an idea's pages.
 * - propose_catalog: the app's getting started steps and facts as a proposal, which a person
 *   reviews on the product's Learn from repo tab (src/lib/connect/repoAnalysis.ts,
 *   proposeProductMap). An admin only, and nothing reaches the catalog without a person.
 *
 * Base44's X-Base44-App-Id header (SitesCall.base44AppId) only helps choose among the brand's own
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

/** What differs between one builder's Products tools and another's. */
interface ProductsKit {
  builder: Builder;
  words: ProductsWords;
  /** What its AI calls with, as the descriptions say it. */
  holds: "key" | "connection";
  /** What the app writes to send a sign up, and its name there. */
  code: string;
  functionName: string | { newer: string; older: string };
  /** The brand has no app built with it that can still send. */
  noApp: () => SitesRefusal;
  /** The builder's own id for the app a call says it came from, for a builder that sends one. */
  appId?: (call: SitesCall) => string | null;
}

const BASE44_KIT: ProductsKit = {
  builder: BUILDERS.base44,
  words: PRODUCTS_WORDS,
  holds: "key",
  code: "the backend function to write",
  functionName: BASE44_FUNCTION,
  noApp: () => sitesRefuse(404, "no_base44_app", PRODUCTS_WORDS.noApp),
  appId: (call) => call.base44AppId ?? null,
};

const LOVABLE_KIT: ProductsKit = {
  builder: BUILDERS.lovable,
  words: LOVABLE_PRODUCTS_WORDS,
  holds: "connection",
  code: "the server code to write",
  functionName: { newer: LOVABLE_FUNCTION, older: LOVABLE_EDGE_FUNCTION },
  noApp: () => sitesRefuse(404, "no_lovable_app", LOVABLE_PRODUCTS_WORDS.noApp),
};

/** The brand's apps built with this builder that can still send: not revoked. One field, so no composite index. */
async function appsOf(call: SitesCall, platform: Builder["id"]): Promise<ProductConnection[]> {
  const all = await forTenant(call.ctx, dbOf(call)).productConnections.find({ where: [["builtWith.platform", "==", platform]], limit: CONNECTIONS_READ });
  return all.filter((c) => c.kind === "custom" && c.status !== "revoked" && c.builtWith?.platform === platform).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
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
 * The app the call means, among the brand's own built with this builder: the one named by id, or by a
 * name only one has; else the one whose app id the call's hint matches; else the only one. An app that
 * carries another app's id is never this caller's, so the hint rules it out.
 */
async function openApp(call: SitesCall, kit: ProductsKit, ref: string | undefined): Promise<ProductConnection | SitesRefusal> {
  const W = kit.words;
  const all = await appsOf(call, kit.builder.id);
  const hint = kit.appId?.(call) ?? null;
  const apps = hint ? all.filter((c) => !c.builtWith?.appId || c.builtWith.appId === hint) : all;
  if (!apps.length) return kit.noApp();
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

/** The app as every answer names it, with the builder's own id for it where the builder sends one. */
const appLine = (kit: ProductsKit, c: ProductConnection) => ({ id: c.id, name: c.name, status: c.status, environment: environmentOf(c), ...(kit.appId ? { appId: c.builtWith?.appId ?? null } : {}) });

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

/** One builder's three tools, in the order tools/list gives them. */
function productsTools(kit: ProductsKit): readonly SitesTool[] {
  const { builder, words: W } = kit;
  const app = z.string().trim().min(1).max(120).optional().describe(`The app's name or connection id, only when the brand has more than one app built with ${builder.label}.`);
  const forBuilder = { needs: "products", builder: builder.id } as const;

  const getConnectKit = sitesTool({
    name: "get_connect_kit",
    title: "Get the kit to send the app's sign ups",
    description: `What a ${builder.label} app needs to send its sign ups to YouGrow: the app's public key id, the name of the secret to ask the person for (never the secret), ${kit.code}, and the whole job as a prompt with the brand's steps and facts.`,
    kind: "read",
    ...forBuilder,
    input: z.object({ app }).strict(),
    run: async (call, args) => {
      const c = await openApp(call, kit, args.app);
      if ("ok" in c) return c;
      const origin = docsOrigin(call.origin);
      const docs = isDevelopersDocsEnabled();
      const analysis = await latestUsableMap(call.ctx, c.id, dbOf(call));
      const guide = buildIntegrationGuide({ connection: c, analysis, origin, productName: c.name, docs });
      return sitesDone({
        app: appLine(kit, c),
        keyId: c.keyId,
        secretName: builder.secretName,
        secret: W.secret,
        functionName: kit.functionName,
        prompt: guide.builderPrompt?.prompt ?? null,
        guide: docs ? `${origin}/developers/${builder.guide}.md` : null,
        next: W.kitNext,
      });
    },
  });

  const checkConnection = sitesTool({
    name: "check_connection",
    title: "Check the app is sending",
    description: `Whether the ${builder.label} app's sign ups reach YouGrow: if one has, when the last came, and how many people the app has sent. With an idea, also whether its waitlist is on a live page. Totals only, never a person.`,
    kind: "read",
    ...forBuilder,
    input: z
      .object({
        app,
        idea: z
          .string()
          .regex(/^[A-Za-z0-9_-]{1,128}$/, "an idea's id, from list_ideas")
          .optional()
          .describe("An idea's id, from list_ideas, to check its waitlist's pages too."),
      })
      .strict(),
    run: async (call, args) => {
      const c = await openApp(call, kit, args.app);
      if ("ok" in c) return c;
      // Counted, never read: an aggregate on one field, so no person's record is loaded and no composite index is needed.
      const sent = await forTenant(call.ctx, dbOf(call)).productUsers.count([["connectionId", "==", c.id]]);
      const lastEventAt = c.health?.lastEventAt ?? null;
      // As the product's panel says it, for a builder whose AI is told what to do about it.
      const wrongSecret = W.wrongSecret && connectStatus(c.health) === "wrong_secret" ? W.wrongSecret : null;
      let waitlist: Record<string, unknown> | null = null;
      if (args.idea) {
        const idea = await ideaOf(call, args.idea);
        if (!idea) return sitesRefuse(404, "not_found", SITES_READ_WORDS.ideaMissing);
        if (!isSitesPagesEnabled()) waitlist = { idea: idea.id, pages: null, off: SITES_WRITE_WORDS.pagesOff };
        else {
          const pages = (await pagesOf(call, idea.id)).map(pageLine);
          const live = pages.some((p) => p.status === "live");
          waitlist = { idea: idea.id, pages, live, says: live ? W.waitlistLive : W.waitlistNotYet };
        }
      }
      return sitesDone({
        app: appLine(kit, c),
        signUpSeen: Boolean(lastEventAt),
        lastEventAt,
        usersSent: Math.min(sent, USERS_COUNTED),
        moreThan: sent > USERS_COUNTED,
        ...(wrongSecret ? { wrongSecretAt: c.health?.lastWrongSecretAt } : {}),
        says: wrongSecret ?? (lastEventAt ? W.signUpSeen : W.noSignUp),
        ...(waitlist ? { waitlist } : {}),
      });
    },
  });

  const refusals: Record<string, { status: number; message: string }> = {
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
    description: `Proposes the ${builder.label} app's getting started steps (up to 20) and the facts it keeps about each person (up to 30), so YouGrow's emails can name them. A person reviews the proposal in YouGrow and keeps what's right: nothing changes until they do. An admin's ${kit.holds} only.`,
    kind: "write",
    ...forBuilder,
    input: z
      .object({
        app,
        summary: z.string().trim().max(1500).optional().describe("What the app is for, in a few sentences."),
        steps: z.array(ProposedStepIn).max(20).default([]).describe("The steps a new person takes to get going, in order."),
        facts: z.array(ProposedFactIn).max(30).default([]).describe("Facts the app keeps about each person, such as how many projects they made."),
      })
      .strict(),
    run: async (call, args) => {
      if (call.ctx.role !== "admin") return sitesRefuse(403, "admin_only", W.adminPropose);
      if (!args.steps.length && !args.facts.length) return sitesRefuse(400, "nothing_proposed", W.nothingProposed);
      const c = await openApp(call, kit, args.app);
      if ("ok" in c) return c;
      const r = await proposeProductMap(call.ctx, c.id, { source: builder.id, summary: args.summary, steps: args.steps, facts: args.facts }, { db: dbOf(call) });
      if (!r.ok) {
        const known = refusals[r.error];
        // The day's limit is the brand's: with two builders' AIs on, the five may all be the other one's.
        const shared = r.error === "proposals_daily_cap" && BUILT_WITH_PLATFORMS.filter(isBuilderAiOn).length > 1;
        if (known) return sitesRefuse(known.status, r.error, shared ? SHARED_DAILY_CAP : known.message);
        return sitesRefuse(400, r.error, `${SITES_CALL_WORDS.invalidInput}${typeof r.detail === "string" ? ` ${r.detail.slice(0, 300)}` : ""}`);
      }
      const map = r.value.analysis.map;
      return sitesDone({
        app: appLine(kit, c),
        proposal: r.value.analysis.id,
        steps: map?.onboardingSteps.map((s) => s.id) ?? [],
        facts: map?.facts.map((f) => f.id) ?? [],
        review: `${call.origin}/admin/products/${c.id}?tab=learn`,
        says: r.value.replaced ? `${W.proposed} ${W.replaced}` : W.proposed,
      });
    },
  });

  return [getConnectKit, checkConnection, proposeCatalog];
}

/** The Products tools for Base44's AI. */
export const PRODUCTS_TOOLS: readonly SitesTool[] = productsTools(BASE44_KIT);
/** The same three for Lovable's AI, which read, check and propose for Lovable products. */
export const LOVABLE_PRODUCTS_TOOLS: readonly SitesTool[] = productsTools(LOVABLE_KIT);
