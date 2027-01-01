import type { JobsClient } from "@google-cloud/run";
import { isMainBrand } from "@/lib/platform/mainBrand";
import type { Region } from "@/lib/types/tenant";
import type {
  KnowledgeChunkSource,
  KnowledgeOwnerKind,
} from "@/lib/types/knowledgeBase";

/**
 * Trigger the containerised knowledge-scraper Cloud Run Job, passing the ticket
 * coordinates as a per-execution override. Uses ADC — the App Hosting runtime SA
 * needs `run.jobs.runWithOverrides` on the job. Region in the resource name is
 * where the JOB is deployed (KNOWLEDGE_JOB_LOCATION), not the data region.
 *
 * @google-cloud/run brings its own Google API and gRPC stack, so it loads with the first job
 * started, not with this file: an instance that never starts a job never loads it.
 */

let _client: JobsClient | null = null;
async function client(): Promise<JobsClient> {
  if (_client) return _client;
  const { JobsClient } = await import("@google-cloud/run");
  // Another call may have made the client while this one waited for the import.
  _client ??= new JobsClient();
  return _client;
}

export interface IngestionJobVars {
  ticketId: string;
  tenantId: string;
  ownerKind: KnowledgeOwnerKind;
  ownerId: string;
  region: Region;
  source: KnowledgeChunkSource;
  sourceUri: string;
  ref?: string | null;
  includeGlobs?: string[] | null;
  topic: string | null;
  tags: string[];
  /** Read the address given and nothing else — no crawl of the site behind it. */
  onePage?: boolean;
  /** The usage meter is on (USAGE_METER_ENABLED): the job records the embedding tokens it spends. */
  usageMeter?: boolean;
}

export function isIngestionJobConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLOUD_PROJECT && process.env.KNOWLEDGE_JOB_NAME);
}

export function ingestionJobResourceName(): string {
  const project = process.env.GOOGLE_CLOUD_PROJECT;
  const job = process.env.KNOWLEDGE_JOB_NAME;
  const location = process.env.KNOWLEDGE_JOB_LOCATION ?? "us-central1";
  if (!project || !job) throw new Error("ingestion_job_not_configured");
  return `projects/${project}/locations/${location}/jobs/${job}`;
}

/**
 * The copy's own Git token (GIT_TOKEN_GITHUB, GIT_TOKEN_GITLAB on the Job) opens whatever the person
 * who set the copy up can open, so only the main brand's runs may use it. The Job can't tell which
 * brand that is: the app says so with the run, and without it the reader uses a brand's own
 * connection or no token at all (workers/knowledge-scraper/src/gitToken.ts).
 */
function copyGitToken(tenantId: string): Array<{ name: string; value: string }> {
  return isMainBrand(tenantId) ? [{ name: "USE_COPY_GIT_TOKEN", value: "true" }] : [];
}

/** Build the runJob request (pure — unit-tested without the GCP client). */
export function buildRunJobRequest(vars: IngestionJobVars): {
  name: string;
  overrides: {
    containerOverrides: Array<{ env: Array<{ name: string; value: string }> }>;
  };
} {
  const env = [
    { name: "TICKET_ID", value: vars.ticketId },
    { name: "TENANT_ID", value: vars.tenantId },
    { name: "OWNER_KIND", value: vars.ownerKind },
    { name: "OWNER_ID", value: vars.ownerId },
    { name: "REGION", value: vars.region },
    { name: "INGEST_SOURCE", value: vars.source },
    { name: "SOURCE_URI", value: vars.sourceUri },
    { name: "TOPIC", value: vars.topic ?? "" },
  ];
  if (vars.ref) env.push({ name: "INGEST_REF", value: vars.ref });
  if (vars.includeGlobs && vars.includeGlobs.length > 0) {
    env.push({ name: "INCLUDE_GLOBS", value: JSON.stringify(vars.includeGlobs) });
  }
  if (vars.tags && vars.tags.length > 0) {
    env.push({ name: "TAGS", value: JSON.stringify(vars.tags) });
  }
  // The worker's page cap, for this run only. It has read KNOWLEDGE_MAX_PAGES since it
  // was first built, so a one-page source needs no new worker.
  if (vars.onePage) env.push({ name: "KNOWLEDGE_MAX_PAGES", value: "1" });
  // Only sent when on, so a job image from before the embedding count sees nothing new.
  if (vars.usageMeter) env.push({ name: "USAGE_METER_ENABLED", value: "true" });
  env.push(...copyGitToken(vars.tenantId));
  return {
    name: ingestionJobResourceName(),
    overrides: { containerOverrides: [{ env }] },
  };
}

export interface JobRunner {
  runJob(request: ReturnType<typeof buildRunJobRequest>): Promise<unknown>;
}

export async function triggerIngestionJob(
  vars: IngestionJobVars,
  runner?: JobRunner,
): Promise<void> {
  const request = buildRunJobRequest(vars);
  const c = runner ?? ((await client()) as unknown as JobRunner);
  await c.runJob(request);
}

// ---- "Learn from your repo" (same Job image, JOB_KIND=product_map) -------------------

export interface ProductMapJobVars {
  analysisId: string;
  tenantId: string;
  region: Region;
  /** This app takes date facts (CONNECT_DATE_FACTS): the analysis may propose them. */
  dateFacts?: boolean;
  /** The usage meter is on (USAGE_METER_ENABLED): the job records the model use it spends. */
  usageMeter?: boolean;
  /**
   * AI credits (AI_CREDITS_ENABLED): the paid action a run that finishes counts as, in the same
   * write as its tokens. Absent for a product's first learn, which is free.
   */
  creditAction?: "repo_learn";
}

/** Build the runJob request for a repo analysis (pure — unit-tested). */
export function buildProductMapRunRequest(vars: ProductMapJobVars): ReturnType<typeof buildRunJobRequest> {
  return {
    name: ingestionJobResourceName(),
    overrides: {
      containerOverrides: [
        {
          env: [
            { name: "JOB_KIND", value: "product_map" },
            { name: "ANALYSIS_ID", value: vars.analysisId },
            { name: "TENANT_ID", value: vars.tenantId },
            { name: "REGION", value: vars.region },
            // Only sent when on, so a job image from before date facts sees nothing new.
            ...(vars.dateFacts ? [{ name: "DATE_FACTS", value: "true" }] : []),
            ...(vars.usageMeter ? [{ name: "USAGE_METER_ENABLED", value: "true" }] : []),
            // Only sent with the meter on and for a charged run, so an image from before credits sees nothing new.
            ...(vars.usageMeter && vars.creditAction ? [{ name: "CREDIT_ACTION", value: vars.creditAction }] : []),
            ...copyGitToken(vars.tenantId),
          ],
        },
      ],
    },
  };
}

export async function triggerProductMapJob(vars: ProductMapJobVars, runner?: JobRunner): Promise<void> {
  if (!isIngestionJobConfigured()) throw new Error("product_map_job_not_configured");
  const c = runner ?? ((await client()) as unknown as JobRunner);
  await c.runJob(buildProductMapRunRequest(vars));
}

// ---- A picture of a public page (same Job image, JOB_KIND=screens) -------------------

export interface ScreensJobVars {
  /** The page, whatever it is: the Job opens public https pages only. */
  url: string;
  /** A one-time address for each file it puts away. The Job is told nothing about whose they are. */
  putAt: Record<"computer" | "phone" | "result", string>;
}

/** Build the runJob request for a page's pictures (pure, unit-tested). */
export function buildScreensRunRequest({ url, putAt }: ScreensJobVars): ReturnType<typeof buildRunJobRequest> {
  const env = [
    { name: "JOB_KIND", value: "screens" },
    { name: "PAGE_URL", value: url },
    { name: "PUT_AT", value: JSON.stringify(putAt) },
  ];
  return { name: ingestionJobResourceName(), overrides: { containerOverrides: [{ env }] } };
}

export async function triggerScreensJob(vars: ScreensJobVars, runner?: JobRunner): Promise<void> {
  const c = runner ?? ((await client()) as unknown as JobRunner);
  await c.runJob(buildScreensRunRequest(vars));
}
