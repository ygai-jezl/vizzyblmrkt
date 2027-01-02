import { NextResponse } from "next/server";
import { queueLaunchSoftly } from "@/lib/i18n/launchTranslations";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { forTenant, deleteLaunch, TenantIsolationError } from "@/lib/tenant";
import { CampaignSettingsSchema, toSettingsQuestion } from "@/lib/admin/campaignSettings";
import { isIdeaSignalsEnabled } from "@/lib/ideas/flags";
import { keepQuestions } from "@/lib/waitlist/questions";
import { lockedListFields } from "@/lib/raise/updates/list";
import { UPDATE_ERRORS } from "@/lib/raise/updates/words";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Update a campaign's editable settings. Authenticated via the admin session
 * cookie (NOT host origin); the update goes through the tenant-scoped
 * repository, so an admin can only ever modify their own tenant's campaign
 * (forTenant verifies ownership before the write). The strict schema rejects
 * any attempt to change identity/immutable fields (tenantId/id/createdAt).
 */
export async function PUT(
  req: Request,
  { params }: { params: Promise<{ campaignId: string }> },
) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;

  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { campaignId } = await params;

  const parsed = CampaignSettingsSchema.safeParse(
    await req.json().catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "invalid_input",
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      { status: 400 },
    );
  }

  // An investor updates list keeps what makes it private: confirmation, no counts, no leaderboard,
  // no referrals and no voice chat. Any other setting saves as usual.
  // A read that fails stops the save (fails closed), rather than skipping the check.
  const stored = await forTenant(ctx).campaigns.getById(campaignId);
  if (stored?.raiseUpdates) {
    const changed = lockedListFields(parsed.data);
    if (changed.length) return NextResponse.json({ error: "updates_list_locked", fields: changed, issues: [UPDATE_ERRORS.updates_list_locked] }, { status: 409 });
  }

  // Each question keeps its id and the answers it has, however it is worded now.
  const questions = keepQuestions(stored?.questions ?? [], parsed.data.questions, isIdeaSignalsEnabled());
  try {
    await forTenant(ctx).campaigns.update(campaignId, { ...parsed.data, questions });
  } catch (err) {
    // The repository refuses cross-tenant / missing ids — surface as 404 rather
    // than leaking whether the id exists in another tenant.
    if (err instanceof TenantIsolationError) {
      return NextResponse.json({ error: "campaign_not_found" }, { status: 404 });
    }
    throw err;
  }

  // Its page's own words in other languages are made again when they changed (PAGE_LANGUAGES_ENABLED).
  await queueLaunchSoftly(ctx, campaignId);

  // Echo the SERVER-NORMALISED settings (questions collapsed, fields trimmed) so
  // the editor can re-seed its state to exactly what was persisted.
  return NextResponse.json({ ok: true, settings: { ...parsed.data, questions: questions.map(toSettingsQuestion) } });
}

/**
 * Permanently delete a launch and purge all of its data (campaign config,
 * signups, broadcasts, journeys, queued email jobs), leaving only an immutable,
 * PII-free audit record. Irreversible.
 *
 * Defence in depth:
 *  - same-origin guard + admin session cookie (authn);
 *  - ADMIN role required — a `member` is refused (separation of duties, SOC 2
 *    CC6.x). The role comes from the verified token, never the request;
 *  - an explicit `confirm` field that must echo the launch id, so a stray/replayed
 *    request cannot destroy a launch without intent;
 *  - the purge itself runs through the tenant-scoped repository, so it can only
 *    ever touch the admin's own tenant.
 *
 * Body: `{ confirm: "<campaignId>", reason?: string }`.
 */
export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ campaignId: string }> },
) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;

  const ctx = await getAdminContext();
  if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  // The role is read from the verified session-cookie claims (getAdminContext →
  // verifySessionCookie with checkRevoked=true), so a disabled/revoked user is
  // already rejected. The one residual gap — shared with EVERY admin mutation in
  // this claims-based layer — is a role DOWNGRADE that hasn't yet propagated to a
  // refreshed token; the correct fix is to revoke sessions on role change (in the
  // membership-management flow), NOT a per-request tenant_users lookup here (the
  // home tenant deliberately has no membership row, so that would 403 every
  // legitimate home admin).
  if (ctx.role !== "admin") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { campaignId } = await params;

  const body = (await req.json().catch(() => null)) as
    | { confirm?: unknown; reason?: unknown }
    | null;
  // Typed-confirmation: the caller must echo the exact launch id. Guards against
  // accidental/replayed deletes; the UI makes the operator type it to enable.
  if (!body || body.confirm !== campaignId) {
    return NextResponse.json(
      { error: "confirmation_required" },
      { status: 400 },
    );
  }
  const reason =
    typeof body.reason === "string" && body.reason.trim()
      ? body.reason.trim().slice(0, 2000)
      : undefined;

  // Its sign-ups' voice chat summaries leave brand search first, while the sign-ups still say
  // which they are (ADR-0032), whatever any switch says. Another brand's id finds nothing. If one
  // can't be taken out, nothing is deleted: the admin tries again, and the sign-ups still name them.
  const { removeLaunchVoiceChats } = await import("@/lib/voiceInsights/searchKind");
  const searchLeft = await removeLaunchVoiceChats(ctx, campaignId).then(
    () => false,
    (err: unknown) => {
      console.warn(`[launch-delete] removing voice chats from search failed tenant=${ctx.tenantId}:`, err instanceof Error ? err.message.slice(0, 200) : "error");
      return true;
    },
  );
  if (searchLeft) return NextResponse.json({ error: "search_cleanup_failed" }, { status: 503 });

  try {
    const { deleted, auditComplete } = await deleteLaunch(ctx, campaignId, { reason });
    if (!auditComplete) {
      // The launch was purged but the authoritative WORM outcome record could not
      // be persisted (the durable "initiated" record still exists). Don't hide it
      // behind a clean 200 — flag it so the operator/monitoring can reconcile.
      console.error(
        `[audit] launch ${campaignId} (tenant ${ctx.tenantId}) purged but WORM outcome record FAILED — needs reconciliation`,
      );
    }
    return NextResponse.json({ ok: true, deleted, auditComplete });
  } catch (err) {
    // Unknown / cross-tenant id — surface as 404 rather than leaking existence
    // in another tenant. (A partial-failure mid-purge still recorded a "failed"
    // audit row inside deleteLaunch before re-throwing here.)
    if (err instanceof TenantIsolationError) {
      return NextResponse.json({ error: "campaign_not_found" }, { status: 404 });
    }
    throw err;
  }
}
