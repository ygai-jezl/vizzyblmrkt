import { ownFilesConnections, type OwnFilesConnection } from "@/lib/connectors/files";
import { canUseRaiseKit } from "@/lib/raise/docs/adminApi";
import { isRaiseApplicationsEnabled } from "@/lib/raise/applications/flags";
import type { RaiseKit } from "@/lib/raise/pipeline/presets";
import { isRaiseReasonsEnabled } from "@/lib/raise/said/flags";
import type { TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import { isPickSheetEnabled, isRaiseBriefEnabled } from "./flags";

/** What Find investors' own page has for one admin. */
export interface InvestorsPage {
  /** Drafting an intro, and applying to an accelerator: both part of the Raise kit. */
  kit: boolean;
  programmes: boolean;
  /** The Google accounts they can pick a sheet from (isPickSheetEnabled): the ones they signed in to. */
  drives: Pick<OwnFilesConnection, "id" | "label">[];
}

/**
 * What Find investors' own page on People has for this admin (RAISE_BRIEF_ENABLED), or null where there
 * is none: a member reads the board, and a board for loans and grants finds no investors. The page is in
 * every plan, and what can't be read is taken as not there, so it always works.
 */
export async function investorsPage(ctx: TenantContext, kind: RaiseKit, deps: Parameters<typeof canUseRaiseKit>[1] & { db?: FirestoreLike } = {}): Promise<InvestorsPage | null> {
  if (kind !== "raising" || ctx.role !== "admin" || !isRaiseBriefEnabled()) return null;
  const [kit, drives] = await Promise.all([
    canUseRaiseKit(ctx, deps).catch(() => false),
    isPickSheetEnabled() ? ownFilesConnections(ctx, ctx.userId ?? "", deps).catch(() => []) : [],
  ]);
  return { kit: kit && isRaiseReasonsEnabled(), programmes: kit && isRaiseApplicationsEnabled(), drives };
}
