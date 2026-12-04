import { NextResponse } from "next/server";
import { z } from "zod";
import { addListEntries, isRateLimited, type TenantContext } from "@/lib/tenant";
import { addPersonAdmin } from "@/lib/audience/admin";
import { addPerson, newPersonInfo } from "@/lib/audience/addPerson";
import { parseNewPerson } from "@/lib/audience/newPerson";
import { closeNewPersonDraft } from "@/lib/audience/personDrafts";
import { isFieldsEnabled } from "@/lib/audience/peopleFlags";
import { isListsEnabled } from "@/lib/lists/flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "cache-control": "no-store" };
/** Generous for a team typing people in, tight enough to stop a script filling the list. */
const ADD_LIMIT = { prefix: "audience_add_person", burstLimit: 30, hourlyLimit: 500 };

/**
 * New person (AUDIENCE_ADD_PERSON_ENABLED), admins only. GET is what the form shows first: the
 * plan's people (it warns, never blocks) and, with `?email=`, the company the address matches.
 * POST adds someone by hand: 201 `{ personId }`, or 200 `{ existing: true, personId }` when their
 * address or phone is already held, writing nothing. With `draftId` (the form Vizzy filled in), the
 * draft is then closed with only the person's id kept, its details cleared.
 */
export async function GET(req: Request) {
  const gate = await addPersonAdmin(req);
  if (!gate.ok) return gate.response;
  const email = new URL(req.url).searchParams.get("email")?.slice(0, 320) ?? null;
  return NextResponse.json(await newPersonInfo(gate.ctx, email), { headers: noStore });
}

export async function POST(req: Request) {
  const gate = await addPersonAdmin(req);
  if (!gate.ok) return gate.response;
  if (await isRateLimited(`user:${gate.ctx.tenantId}:${gate.ctx.userId ?? "anon"}`, ADD_LIMIT)) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429, headers: noStore });
  }
  const raw = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  // A list and a stage to put them in (LISTS_ENABLED, piece E), taken out before the person's own form is read.
  const { list: listRaw, ...body } = raw && typeof raw === "object" ? raw : { list: undefined };
  const list = isListsEnabled() ? ListPick.safeParse(listRaw ?? null) : null;
  if (list && !list.success) return NextResponse.json({ error: "invalid_input" }, { status: 400, headers: noStore });
  if (!isListsEnabled() && listRaw !== undefined) return NextResponse.json({ error: "invalid_input" }, { status: 400, headers: noStore });
  const parsed = parseNewPerson(raw && typeof raw === "object" ? body : raw);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400, headers: noStore });
  const r = await addPerson(gate.ctx, parsed.value, { fields: isFieldsEnabled() });
  // The draft Vizzy filled in has done its job: keep only who was added, clear what was typed.
  if (parsed.value.draftId && r.outcome !== "rejected") await closeNewPersonDraft(gate.ctx, parsed.value.draftId, r.personId).catch(() => false);
  if (r.outcome === "rejected") {
    if (r.error === "no_user") return NextResponse.json({ error: "forbidden" }, { status: 403, headers: noStore });
    return NextResponse.json({ error: r.error, ...(r.fieldId ? { fieldId: r.fieldId } : {}) }, { status: 400, headers: noStore });
  }
  // Into the list too, through the entries' one writer: never consent, and a list never sends.
  const inList = list?.success && list.data ? await joinList(gate.ctx, list.data, r.personId) : null;
  if (r.outcome === "existing") return NextResponse.json({ existing: true, personId: r.personId, ...(inList ? { list: inList } : {}) }, { headers: noStore });
  return NextResponse.json({ personId: r.personId, fields: r.fields, ...(inList ? { list: inList } : {}) }, { status: 201, headers: noStore });
}

const ListPick = z.object({ listId: z.string().regex(/^lst_[a-z0-9]{12}$/), stage: z.string().regex(/^opt_[a-z0-9]{8}$/).nullable() }).strict().nullable();

/** New person's List and Stage: the person joins the list (a people list of this brand) at the stage. */
async function joinList(ctx: TenantContext, pick: { listId: string; stage: string | null }, personId: string): Promise<"added" | "already" | "not_added"> {
  const r = await addListEntries(ctx, { listId: pick.listId, recordIds: [personId], stage: pick.stage, by: { type: "member", id: ctx.userId ?? null }, how: "new_person" }).catch(() => null);
  if (!r?.ok) return "not_added";
  return r.added ? "added" : r.already ? "already" : "not_added";
}
