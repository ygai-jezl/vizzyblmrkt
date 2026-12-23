import Link from "next/link";
import { requireAdminContext } from "@/lib/auth/session";
import { forTenant } from "@/lib/tenant";
import { NewWorkspaceForm } from "@/components/admin/workspace/NewWorkspaceForm";
import { isNavV2Enabled, isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { isRaiseKitEnabled } from "@/lib/raise/docs/flags";
import { countRaiseDocs } from "@/lib/raise/docs/store";
import { RaiseKitCard } from "@/components/admin/raise-deck/RaiseKitCard";
import { isOneNewsletterEnabled } from "@/lib/newsletter/flags";
import { getBrandNewsletter } from "@/lib/tenant/newsletter";
import { NewsletterCard } from "@/components/admin/newsletter/NewsletterCard";

export const dynamic = "force-dynamic";

export default async function WorkspaceListPage() {
  const ctx = await requireAdminContext();
  const all = await forTenant(ctx).workspaces.find({ where: [], limit: 200 });
  // The brand's one newsletter (NEWSLETTER_ONE_PER_BRAND_ENABLED) has its own card, so it leaves the list.
  const oneNewsletter = isOneNewsletterEnabled();
  const newsletter = oneNewsletter ? await getBrandNewsletter(ctx).catch(() => null) : null;
  const workspaces = all
    .filter((w) => !w.archivedAt && w.id !== newsletter?.id)
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  // Content › Raise kit's row, only while RAISE_KIT_ENABLED is on.
  const decks = isRaiseKitEnabled() ? await countRaiseDocs(ctx).catch(() => 0) : null;

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold">{isNavV2Enabled() ? "Content" : "Workspaces"}</h1>
        <p className="text-sm text-neutral-500">
          {isNavV2Phase3Enabled()
            ? oneNewsletter
              ? "Your newsletter and your content programmes, such as a blog or a LinkedIn series. Each has its own scrapbook, drafts, calendar and knowledge."
              : "Your content programmes, such as a newsletter or a LinkedIn series. Each has its own scrapbook, drafts, calendar and knowledge."
            : "Content production spaces. Each workspace has its own grounded knowledge base (Curate → Templatize → Create → Distribute)."}
        </p>
        {isNavV2Phase3Enabled() ? (
          <Link href="/admin/brand-kit/images" className="mt-2 inline-block text-sm font-medium text-blue-700 hover:underline dark:text-blue-300">
            Library: every AI-generated image →
          </Link>
        ) : null}
      </div>

      {oneNewsletter ? <NewsletterCard canEdit={ctx.role === "admin"} phase3={isNavV2Phase3Enabled()} /> : null}

      {decks !== null ? <RaiseKitCard count={decks} /> : null}

      <NewWorkspaceForm />

      <div className="grid gap-3 sm:grid-cols-2">
        {workspaces.length === 0 ? (
          <div className="col-span-full rounded-md border border-dashed border-neutral-300 p-8 text-sm text-neutral-500 dark:border-neutral-700">
            {isNavV2Phase3Enabled()
              ? "No programmes yet. Create one above to start saving clippings and sources."
              : "No workspaces yet. Create one above to start curating grounding sources."}
          </div>
        ) : (
          workspaces.map((w) => (
            <Link
              key={w.id}
              href={isNavV2Phase3Enabled() ? `/admin/workspace/${w.id}` : `/admin/workspace/${w.id}/curate`}
              className="rounded-md border border-neutral-300 p-4 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
            >
              <div className="font-medium">{w.name}</div>
              {w.description ? (
                <p className="mt-1 line-clamp-2 text-sm text-neutral-500">{w.description}</p>
              ) : null}
            </Link>
          ))
        )}
      </div>
    </div>
  );
}
