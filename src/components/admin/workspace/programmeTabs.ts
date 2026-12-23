/**
 * The programme's tabs, pure so they can be tested. Nav v2 phase 3 follows the pipeline
 * (Scrapbook, Templates, Drafts, Calendar) with Knowledge and Settings apart; Scrapbook was Ideas
 * and its route stays. The brand's one newsletter (Work task 57) calls its Drafts "Issues", and
 * its weekly page is This week, a tab of its own.
 */

export interface WorkspaceTab {
  href: string;
  label: string;
  /** Match the href exactly (Overview is the prefix of every tab). */
  exact?: boolean;
  /** Other paths this tab owns (e.g. Calendar owns the weekly newsletter). */
  also?: string[];
  /** Paths under `href` that belong to another tab. */
  not?: string[];
  /** Pushed to the right-hand side (Knowledge, Settings). */
  aside?: boolean;
}

export function tabsFor(workspaceId: string, opts: { phase3: boolean; newsletter?: boolean }): WorkspaceTab[] {
  const base = `/admin/workspace/${workspaceId}`;
  if (!opts.phase3) {
    return [
      { href: `${base}/curate`, label: "Curate" },
      { href: `${base}/templatize`, label: "Templatize" },
      { href: `${base}/create`, label: opts.newsletter ? "Issues" : "Create" },
      { href: `${base}/distribute`, label: "Distribute" },
      { href: `${base}/weekly`, label: opts.newsletter ? "This week" : "Weekly" },
      { href: `${base}/settings`, label: "Settings" },
    ];
  }
  if (opts.newsletter) {
    return [
      { href: base, label: "Overview", exact: true },
      { href: `${base}/weekly`, label: "This week" },
      { href: `${base}/curate/idea-board`, label: "Scrapbook", also: [`${base}/curate`], not: [`${base}/curate/grounding`] },
      { href: `${base}/templatize`, label: "Templates" },
      { href: `${base}/create`, label: "Issues" },
      { href: `${base}/distribute`, label: "Calendar" },
      { href: `${base}/curate/grounding`, label: "Knowledge", aside: true },
      { href: `${base}/settings`, label: "Settings", aside: true },
    ];
  }
  return [
    { href: base, label: "Overview", exact: true },
    { href: `${base}/curate/idea-board`, label: "Scrapbook", also: [`${base}/curate`], not: [`${base}/curate/grounding`] },
    { href: `${base}/templatize`, label: "Templates" },
    { href: `${base}/create`, label: "Drafts" },
    { href: `${base}/distribute`, label: "Calendar", also: [`${base}/weekly`] },
    { href: `${base}/curate/grounding`, label: "Knowledge", aside: true },
    { href: `${base}/settings`, label: "Settings", aside: true },
  ];
}

/** Whether a tab is the one open at this path. */
export function isTabActive(t: WorkspaceTab, pathname: string | null | undefined): boolean {
  const path = pathname ?? "";
  if (t.exact) return path === t.href;
  if (t.not?.some((n) => path.startsWith(n))) return false;
  return [t.href, ...(t.also ?? [])].some((h) => path.startsWith(h));
}
