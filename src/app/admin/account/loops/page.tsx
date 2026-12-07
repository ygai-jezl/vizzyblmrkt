import { notFound } from "next/navigation";
import { requireAdminContext } from "@/lib/auth/session";
import { isLoopsEnabled, isLoopsRetroOn } from "@/lib/loops/flags";
import { loopsSection } from "@/lib/loops/loopsSection";
import { isLoopsOperator } from "@/lib/loops/operators";
import { retroPanel } from "@/lib/loops/retro/panel";
import { LoopsSection } from "@/components/admin/settings/LoopsSection";
import { RetroPanel } from "@/components/admin/settings/RetroPanel";

export const dynamic = "force-dynamic";

/**
 * Settings › Loops (LOOPS_ENABLED, learning loops step 5): the counts across every brand in this
 * copy, for closed weeks, by organisation. Only the people LOOPS_OPERATOR_EMAILS names see it,
 * with a verified address; for anyone else, or with the switch off, it is not found and its tab
 * isn't there. The week is a search parameter (one of the last 2 closed weeks); the page reads
 * only those weeks' fh: rows, by id, in one batched read. The sidebar doesn't change.
 *
 * With the weekly retro on (LOOPS_RETRO_ENABLED, step 6), its panel sits at the top: where it
 * writes, when it runs and what it reads, with Run it now. The tab shows while either switch is on;
 * with only the retro on, the page is the panel alone and says counts across brands are off.
 */
export default async function LoopsPage({ searchParams }: { searchParams: Promise<{ week?: string | string[] }> }) {
  const ctx = await requireAdminContext();
  const loops = isLoopsEnabled();
  const retro = isLoopsRetroOn();
  if ((!loops && !retro) || !isLoopsOperator(ctx)) notFound();
  const { week } = await searchParams;
  const now = new Date();
  const [panel, view] = await Promise.all([retro ? retroPanel(ctx, now) : Promise.resolve(null), loops ? loopsSection({ week: typeof week === "string" ? week : null, now }) : Promise.resolve(null)]);
  return (
    <div className="space-y-8">
      {panel ? <RetroPanel view={panel} /> : null}
      {view ? <LoopsSection view={view} /> : null}
    </div>
  );
}
