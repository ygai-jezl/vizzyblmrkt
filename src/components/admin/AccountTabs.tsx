"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";
import { isPlansUiEnabled } from "@/lib/plans/flags";

/**
 * Tab strip for the global Account Settings area. Mirrors {@link LaunchTabs}'
 * "border pill" style. Domains lives at the base route (exact match); Billing
 * (Plan and usage with NEXT_PUBLIC_PLANS_ENABLED) is a child route matched by prefix.
 */
export function AccountTabs({ dataModel = false, organisation = false, history = false, loops = false, pageReports = false, signupLinks = false }: {
  /** Settings › Data model (AUDIENCE_FIELDS_ENABLED, a server switch): worked out by the layout. */
  dataModel?: boolean;
  /** Settings › History (SETTINGS_HISTORY_ENABLED, a server switch): worked out by the layout. */
  history?: boolean;
  /**
   * Settings › Organisation (Connectors 3): for an owner of the brand's organisation who is an
   * admin of the brand they are in, read live on the server while sharing or the join is on.
   */
  organisation?: boolean;
  /**
   * Settings › Loops (LOOPS_ENABLED, learning loops step 5, or the weekly retro's
   * LOOPS_RETRO_ENABLED, step 6): the last tab in both tab lists, for the people
   * LOOPS_OPERATOR_EMAILS names only, worked out by the layout on the server.
   */
  loops?: boolean;
  /**
   * Settings › Page reports (SITES_PUBLISH_ENABLED): after Loops, for the same people only, worked
   * out by the layout on the server.
   */
  pageReports?: boolean;
  /**
   * Settings › Sign-up links (SIGNUP_LINKS_ENABLED): after Page reports, for the same people only,
   * worked out by the layout on the server.
   */
  signupLinks?: boolean;
} = {}) {
  const pathname = usePathname();
  // Nav v2 phase 3: General first; the guidelines moved to Brand; Billing stays
  // hidden until there is something to bill (no "Coming soon" tabs). With
  // NEXT_PUBLIC_PLANS_ENABLED its page is Plan and usage, which always has
  // something to show, so it joins the list.
  const plans = isPlansUiEnabled();
  const tabs = isNavV2Phase3Enabled()
    ? [
        { href: "/admin/account/settings", label: "General", exact: false },
        { href: "/admin/account", label: "Sending", exact: true },
        { href: "/admin/account/connections", label: "Connections", exact: false },
        ...(plans ? [{ href: "/admin/account/billing", label: "Plan and usage", exact: false }] : []),
        ...(dataModel ? [{ href: "/admin/account/data-model", label: "Data model", exact: false }] : []),
        ...(organisation ? [{ href: "/admin/account/organisation", label: "Organisation", exact: false }] : []),
        ...(history ? [{ href: "/admin/account/history", label: "History", exact: false }] : []),
        ...(loops ? [{ href: "/admin/account/loops", label: "Loops", exact: false }] : []),
        ...(pageReports ? [{ href: "/admin/account/page-reports", label: "Page reports", exact: false }] : []),
        ...(signupLinks ? [{ href: "/admin/account/signup-links", label: "Sign-up links", exact: false }] : []),
      ]
    : [
        { href: "/admin/account", label: "Domains", exact: true },
        { href: "/admin/account/brand", label: "Brand", exact: false },
        { href: "/admin/account/settings", label: "Settings", exact: false },
        { href: "/admin/account/connections", label: "Connections", exact: false },
        { href: "/admin/account/billing", label: plans ? "Plan and usage" : "Billing", exact: false },
        ...(dataModel ? [{ href: "/admin/account/data-model", label: "Data model", exact: false }] : []),
        ...(organisation ? [{ href: "/admin/account/organisation", label: "Organisation", exact: false }] : []),
        ...(history ? [{ href: "/admin/account/history", label: "History", exact: false }] : []),
        ...(loops ? [{ href: "/admin/account/loops", label: "Loops", exact: false }] : []),
        ...(pageReports ? [{ href: "/admin/account/page-reports", label: "Page reports", exact: false }] : []),
        ...(signupLinks ? [{ href: "/admin/account/signup-links", label: "Sign-up links", exact: false }] : []),
      ];

  return (
    <div className="flex flex-wrap gap-2 text-sm">
      {tabs.map((t) => {
        const active = t.exact
          ? pathname === t.href
          : (pathname?.startsWith(t.href) ?? false);
        return (
          <Link
            key={t.href}
            href={t.href}
            className={`rounded-md border px-3 py-1 ${
              active
                ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
                : "border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </div>
  );
}
