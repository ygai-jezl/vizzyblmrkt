import type { Firestore } from "firebase-admin/firestore";
import { databaseIdForRegion, type Region } from "../config";
import { getDb } from "../firestore";
import { cloneAndCollect, scrubCredentials } from "../sources/git";
import { fetchGitToken } from "../gitToken";
import { RepoReader, type RepoFile } from "./reader";
import { analyseRepo, type AnalysisPass, type ModelClient } from "./analyst";
import { verifyProductMap } from "./verify";
import { vertexModel, modelFor } from "./vertex";
import { countingModel, recordModelSpend, type ModelSpend } from "./usage";

/**
 * "Learn from your repo": clone the connection's repos READ-ONLY, let the
 * analysis agent answer the question set, verify its evidence, and write the
 * product map back onto the tenant's `repo_analyses` doc for review in the app.
 *
 * Only the map (with ≤240-char redacted evidence excerpts) is stored — never the
 * source. The clone lives in a temp dir that cloneAndCollect always removes.
 */

export const ANALYSIS_COLLECTION = "repo_analyses";
const MAX_REPOS = 3;

export interface ProductMapEnv {
  analysisId: string;
  tenantId: string;
  region: Region;
  project: string;
  /**
   * The app that asked takes date facts (it passes DATE_FACTS=true with the run). Absent or
   * false: the analysis is exactly as before, so this image and the app can deploy in either order.
   */
  dateFacts?: boolean;
  /** The app's usage meter is on (USAGE_METER_ENABLED=true with the run): record the model use. */
  usageMeter?: boolean;
  /**
   * The paid action (AI credits) a run that finishes counts as, from CREDIT_ACTION with the run:
   * the app sends it only for a learn after the first. Counted in the same write as the run's
   * tokens, and only when the run finished.
   */
  creditAction?: string;
}

interface AnalysisRepo {
  provider: "github" | "gitlab";
  url: string;
  ref: string | null;
  label: string;
}

export function readProductMapEnv(env: NodeJS.ProcessEnv = process.env): ProductMapEnv {
  const need = (k: string) => {
    const v = env[k];
    if (!v) throw new Error(`missing required env ${k}`);
    return v;
  };
  const region = need("REGION") as Region;
  if (!["us", "eu", "asia"].includes(region)) throw new Error(`invalid REGION '${region}'`);
  // A plain action id, or none: anything else is ignored rather than written.
  const creditAction = /^[a-z_]{1,40}$/.test(env.CREDIT_ACTION ?? "") ? env.CREDIT_ACTION : undefined;
  return {
    analysisId: need("ANALYSIS_ID"),
    tenantId: need("TENANT_ID"),
    region,
    project: need("GOOGLE_CLOUD_PROJECT"),
    dateFacts: env.DATE_FACTS === "true",
    usageMeter: env.USAGE_METER_ENABLED === "true",
    ...(creditAction ? { creditAction } : {}),
  };
}

export interface ProductMapDeps {
  db?: Firestore;
  model?: ModelClient;
  collect?: typeof cloneAndCollect;
  token?: typeof fetchGitToken;
  now?: () => string;
  /** Tests: run one general pass instead of the parallel focused passes. */
  passes?: AnalysisPass[];
}

export async function runProductMap(env: ProductMapEnv = readProductMapEnv(), deps: ProductMapDeps = {}): Promise<void> {
  const db = deps.db ?? getDb(databaseIdForRegion(env.region));
  const now = deps.now ?? (() => new Date().toISOString());
  const ref = db.collection(ANALYSIS_COLLECTION).doc(env.analysisId);

  // Ownership guard: the ids came from trusted env, but check the doc anyway.
  const snap = await ref.get();
  if (!snap.exists) throw new Error("analysis_not_found");
  const doc = snap.data() as { tenantId?: string; status?: string; repos?: AnalysisRepo[]; productName?: string };
  if (doc.tenantId !== env.tenantId) throw new Error("analysis_tenant_mismatch");
  if (doc.status !== "queued") throw new Error(`analysis_not_queued:${doc.status}`);
  await ref.update({ status: "running", startedAt: now(), error: null });

  let metered: { name: string; spend: ModelSpend } | null = null;
  let finished = false;
  try {
    const repos = (doc.repos ?? []).slice(0, MAX_REPOS);
    if (repos.length === 0) throw new Error("no_repos");
    const files: RepoFile[] = [];
    for (const repo of repos) {
      // Only repos the admin selected on the connection get its token (PR #24).
      const token = await (deps.token ?? fetchGitToken)(env.tenantId, repo.provider, repo.url);
      const { files: got } = await (deps.collect ?? cloneAndCollect)({
        source: repo.provider,
        sourceUri: repo.url,
        ref: repo.ref,
        token,
        extraFileNames: ["package.json"],
      });
      for (const f of got) files.push({ repo: repo.label, path: f.path, text: f.text });
    }
    if (files.length === 0) throw new Error("no_readable_files");

    const reader = new RepoReader(files);
    const base = deps.model ?? vertexModel({ project: env.project, region: env.region });
    const counted = env.usageMeter ? countingModel(base) : null;
    if (counted) metered = { name: base.name ?? modelFor(env.region), spend: counted.spend };
    const result = await analyseRepo(reader, counted?.model ?? base, {
      productName: doc.productName ?? "the product",
      passes: deps.passes,
      dateFacts: env.dateFacts,
      repos: repos.map((r) => `${r.label} — ${r.url.replace(/^https:\/\//, "")}${r.ref ? ` @ ${r.ref}` : ""}`),
    });
    // An app that didn't ask for date facts can't read one: whatever the model called it, it's text there.
    if (!env.dateFacts) result.map.facts = result.map.facts.map((f) => (f.type === "date" ? { ...f, type: "string" as const } : f));
    const verified = verifyProductMap(result.map, reader);
    finished = Boolean(result.stats.submitted);
    await ref.update({
      status: result.stats.submitted ? "done" : "incomplete",
      map: verified.map,
      stats: { files: reader.size, ...result.stats, dropped: result.dropped, ...verified.stats },
      finishedAt: now(),
    });
  } catch (err) {
    const msg = scrubCredentials(err instanceof Error ? err.message : "error").slice(0, 300);
    await ref.update({ status: "failed", error: msg, finishedAt: now() }).catch(() => {});
    throw new Error(msg);
  } finally {
    // A run that failed part way still spent what it spent.
    if (metered) {
      await recordModelSpend(db, {
        tenantId: env.tenantId,
        model: metered.name,
        spend: metered.spend,
        now: new Date(now()),
        ...(finished && env.creditAction ? { action: env.creditAction } : {}),
      });
    }
  }
}
