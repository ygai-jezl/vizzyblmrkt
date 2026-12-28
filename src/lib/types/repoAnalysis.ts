import { z } from "zod";
import type { ProductMap } from "@/lib/connect/productMapSchema";
import type { BuiltWithPlatform } from "./productConnection";

/**
 * "Learn from your repo" runs (regional `repo_analyses`). The app creates one
 * (queued), the knowledge-scraper Job fills in the product map, a person reviews
 * it and accepts chosen items into the connection's catalog. Repos are read
 * only; the doc holds the map and short redacted evidence — never source code.
 */

export const RepoAnalysisStatus = z.enum(["queued", "running", "done", "incomplete", "failed"]);
export type RepoAnalysisStatus = z.infer<typeof RepoAnalysisStatus>;

export interface AnalysisRepo {
  provider: "github" | "gitlab";
  url: string;
  ref: string | null;
  /** Short name, used as a path prefix when several repos are analysed. */
  label: string;
}

export interface RepoAnalysisStats {
  files: number;
  turns: number;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  submitted: boolean;
  dropped: number;
  items: number;
  verifiedItems: number;
  evidence: number;
  verifiedEvidence: number;
}

export interface RepoAnalysis {
  id: string;
  tenantId: string;
  connectionId: string;
  productName: string;
  repos: AnalysisRepo[];
  /**
   * Who made the map when it wasn't Learn from repo: the app builder whose AI proposed it through
   * propose_catalog (Work tasks 34 and 85). It has no repos and no evidence, and waits for a person the
   * same way. Ask isProposal, never for one builder's name: a newer version may store one this doesn't know.
   */
  source?: BuiltWithPlatform;
  status: RepoAnalysisStatus;
  /** Written by the Job; re-validated by the app before use. */
  map?: ProductMap | null;
  stats?: RepoAnalysisStats | null;
  error?: string | null;
  createdAt: string;
  createdBy: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
  acceptedAt?: string | null;
  acceptedBy?: string | null;
  accepted?: { steps: number; events: number; traits: number; facts: number; glossary: number; entityKinds?: number } | null;
}

/**
 * An AI proposed this map, whichever builder's it was: there's no code behind it. Any source counts, even
 * one this version doesn't know, so a proposal is never taken for a map learned from code.
 */
export const isProposal = (a: Pick<RepoAnalysis, "source">): boolean => Boolean(a.source);
