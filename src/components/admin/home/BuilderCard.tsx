import Link from "next/link";
import { ArrowRight, Lock, TriangleAlert } from "lucide-react";
import type { BuilderCardView } from "@/lib/onboarding/homeOrder";
import { BetaTag } from "@/components/admin/connectors/ConnectorTile";

/**
 * Home's card for an app made with a builder (Work tasks 34 and 85), in the next action card's place
 * until the app sends its first sign up: the waitlist, the sign ups, then the welcome journey, and on
 * the builder's own host where to add a sending domain. What it shows is decided in builderCard.
 */
export function BuilderCard({ view }: { view: BuilderCardView }) {
  return (
    <section className="rounded-xl border border-shell-line bg-shell-card p-4" aria-labelledby="home-builder">
      <h2 id="home-builder" className="flex items-center gap-2 text-sm font-semibold">
        {view.title}
        <BetaTag />
      </h2>
      <p className="mt-0.5 text-xs text-shell-muted">{view.lead}</p>
      <ol className="mt-3 space-y-1">
        {view.rows.map((row, i) => (
          <li key={row.key} className="flex items-start gap-2.5 py-1">
            {row.href ? (
              <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border border-shell-faint text-[11px] font-semibold text-shell-muted">
                {i + 1}
              </span>
            ) : (
              <Lock size={14} aria-label="Needs the step before" className="mt-0.5 h-5 w-5 shrink-0 p-0.5 text-shell-faint" />
            )}
            <span className="min-w-0 flex-1 text-sm">
              {row.href ? (
                <Link href={row.href} className="inline-flex items-center gap-1 text-shell-ink hover:underline">
                  {row.title}
                  <ArrowRight size={13} aria-hidden />
                </Link>
              ) : (
                <span className="text-shell-muted">{row.title}</span>
              )}
              <span className="block text-xs text-shell-faint">{row.detail}</span>
            </span>
          </li>
        ))}
      </ol>
      {view.domain ? (
        <p className="mt-3 flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-400">
          <TriangleAlert size={12} aria-hidden className="mt-0.5 shrink-0" />
          <Link href={view.domain.href} className="hover:underline">
            {view.domain.text}
          </Link>
        </p>
      ) : null}
    </section>
  );
}
