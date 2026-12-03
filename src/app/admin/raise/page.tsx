import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { isPlansUiEnabled } from "@/lib/plans/flags";
import { canUseRaiseKit, newDeckEvidence } from "@/lib/raise/docs/adminApi";
import { isRaiseKitEnabled } from "@/lib/raise/docs/flags";
import { listRaiseDocs } from "@/lib/raise/docs/store";
import { RAISE_DOC_LIMITS } from "@/lib/raise/docs/types";
import { RaiseKitList } from "@/components/admin/raise-deck/RaiseKitList";

export const dynamic = "force-dynamic";

/**
 * Content › Raise kit (RAISE_KIT_ENABLED): the brand's decks and New deck. Not found while the switch
 * is off. With RAISE_NUMBERS_ENABLED, New deck shows what each kind of deck's readers look for, read
 * once for all three (kept docs only, so no tool is called).
 */
export default async function RaiseKitPage() {
  if (!isRaiseKitEnabled()) notFound();
  const ctx = await requireAdminContext();
  const [docs, granted] = await Promise.all([listRaiseDocs(ctx).catch(() => []), canUseRaiseKit(ctx).catch(() => false)]);
  const canMake = ctx.role === "admin" && granted && docs.length < RAISE_DOC_LIMITS.decks;
  const evidence = canMake ? await newDeckEvidence(ctx) : null;
  return <RaiseKitList docs={docs} granted={granted} isAdmin={ctx.role === "admin"} limit={RAISE_DOC_LIMITS.decks} plansUi={isPlansUiEnabled()} evidence={evidence} />;
}
