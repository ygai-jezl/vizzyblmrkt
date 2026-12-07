import { NextResponse } from "next/server";
import { z } from "zod";
import { getAdminContext } from "@/lib/auth/session";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { lastClosedWeek } from "@/lib/loops/fold";
import { isLoopsRetroOn } from "@/lib/loops/flags";
import { isLoopsOperator } from "@/lib/loops/operators";
import { mayPickRetroHome, type HomePickRefusal } from "@/lib/loops/retro/home";
import { retroReadyAt } from "@/lib/loops/retro/run";
import type { RetroLaneDoc } from "@/lib/loops/retro/types";
import { getTenantById } from "@/lib/tenant";
import { readRetroLane, setRetroHome, updateRetroLane } from "@/lib/tenant/loopLane";
import { isWorkEnabled } from "@/lib/work/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The weekly retro's settings (LOOPS_RETRO_ENABLED, learning loops step 6), from Settings › Loops,
 * for the people LOOPS_OPERATOR_EMAILS names only:
 * - `set_home`: write it into the session brand's organisation's Work. Only an owner of that
 *   organisation who runs the copy may (or the brand's admin on a copy with plans off, or for a
 *   brand on its own). Setting or changing the home clears what the last home carried.
 * - `set_branch`: read pull requests into this branch of this copy's repo, or null to let the
 *   retro work it out from the week's merges.
 * - `run_now`: Run it now. The next lane run, within about 10 minutes, writes the week once it is
 *   ready; before that the answer says when it will be.
 *
 * The order: the origin check, the switches (both LOOPS_RETRO_ENABLED and WORK_ENABLED, else not
 * found, so with the switch off nobody can set a home), sign in, then the operator check (not
 * found for anyone else, as the Loops tab is), then the body. The home's organisation and brand and
 * who set it come from the session, never from the body. Answers the retro's settings: ids and
 * dates only, no address, no words and no counts.
 */

const BRANCH = /^[A-Za-z0-9._/-]{1,100}$/;

const BodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set_home") }).strict(),
  z.object({ action: z.literal("set_branch"), branch: z.string().trim().regex(BRANCH).nullable() }).strict(),
  z.object({ action: z.literal("run_now") }).strict(),
]);

/** Why a person can't pick where the retro writes, in words they read. */
const HOME_REFUSED: Record<HomePickRefusal, { status: number; message: string }> = {
  not_owner: { status: 403, message: "Only an owner of this organisation who runs this copy can pick where the retro writes." },
  no_work_home: { status: 409, message: "This brand's Work isn't kept under an organisation, so the retro can't write into it." },
  no_brand: { status: 409, message: "This brand can't hold the retro right now." },
};

/** The retro's settings as Settings › Loops reads them: no address, no words and no counts. */
function settingsOf(doc: RetroLaneDoc) {
  return {
    home: doc.home ?? null,
    homeLost: doc.homeLost ?? null,
    branch: doc.branch ?? null,
    lastWeek: doc.lastWeek ?? null,
    lastRunAt: doc.lastRunAt ?? null,
    due: doc.due ?? null,
    failedDays: doc.failedDays,
    lastFailure: doc.lastFailure ?? null,
  };
}

export async function POST(req: Request) {
  const blocked = sameOriginGuard(req);
  if (blocked) return blocked;
  if (!isLoopsRetroOn() || !isWorkEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const ctx = await getAdminContext();
  if (!ctx?.userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isLoopsOperator(ctx)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) }, { status: 400 });
  }
  const body = parsed.data;
  const now = new Date();

  if (body.action === "set_home") {
    const may = await mayPickRetroHome({ userId: ctx.userId, tenantId: ctx.tenantId, role: ctx.role });
    if (!may.ok) return NextResponse.json({ error: may.why, message: HOME_REFUSED[may.why].message }, { status: HOME_REFUSED[may.why].status });
    const doc = await setRetroHome({ organisationId: may.organisationId, brandId: ctx.tenantId, setBy: ctx.userId, setAt: now.toISOString() });
    return NextResponse.json({ retro: settingsOf(doc) });
  }

  if (body.action === "set_branch") {
    const branch = body.branch;
    const doc = await updateRetroLane((d) => {
      const { branch: _was, ...rest } = d;
      return branch ? { ...rest, branch } : rest;
    });
    return NextResponse.json({ retro: settingsOf(doc) });
  }

  // Run it now: the next lane run writes the week once it is ready.
  const current = await readRetroLane();
  const home = current.home;
  if (!home) return NextResponse.json({ error: "no_home", message: "Pick where the retro writes first." }, { status: 409 });
  const week = lastClosedWeek(now);
  const brand = await getTenantById(home.brandId);
  const readyAt = retroReadyAt(week, brand?.timeZone ?? "UTC");
  if (current.lastWeek === week) return NextResponse.json({ retro: settingsOf(current), week, readyAt, written: true });
  const doc = await updateRetroLane((d) => (d.home && d.home.setAt === home.setAt && d.home.organisationId === home.organisationId ? { ...d, due: { at: now.toISOString() } } : null));
  return NextResponse.json({ retro: settingsOf(doc), week, readyAt, written: false });
}
