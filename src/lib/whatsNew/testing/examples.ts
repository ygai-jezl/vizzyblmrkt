import type { WhatsNewKind } from "@/lib/types/whatsNew";
import type { ReadPull } from "../read";

/**
 * Twelve made-up merged pull requests for What's new (Work task 39), the kinds of words real ones
 * come with: good ones, thin ones, misleading titles, internal work, one feature over three pull
 * requests, and a beta that ships turned off. Each says what we expect it to be. Vitest runs the
 * parts without AI over them; scripts/whats-new-examples.ts runs the model over them by hand.
 * Every name, repo and link is made up.
 */

export interface WhatsNewExample {
  pull: ReadPull;
  expect: {
    kind: WhatsNewKind;
    /** Sorted by code (the pre-sort) or by the model. */
    by: "code" | "ai";
    off?: boolean;
    /** Examples that make one change together share a group name. */
    group?: string;
  };
}

const REPO = "acme-example/app";
let n = 100;
function pull(p: { title: string; body?: string; labels?: string[]; files?: string[]; mergedAt?: string }): ReadPull {
  n += 1;
  return {
    number: n,
    title: p.title,
    body: p.body ?? "",
    labels: p.labels ?? [],
    base: "main",
    mergedAt: p.mergedAt ?? `2026-12-1${n % 7}T10:00:00Z`,
    repo: REPO,
    url: `https://github.com/${REPO}/pull/${n}`,
    files: p.files ? { paths: p.files, total: p.files.length } : null,
  };
}

export const WHATS_NEW_EXAMPLES: readonly WhatsNewExample[] = [
  {
    pull: pull({
      title: "feat(reports): CSV export",
      body: "## What\nAdds a Download CSV button to every report.\n\nRelease note: You can now download any report as a CSV file from the Reports page.\n\n- [x] Tests added\n\nCo-authored-by: Sam Example <sam@example.com>",
      labels: ["enhancement"],
      files: ["src/app/reports/[id]/export/route.ts", "src/components/reports/DownloadButton.tsx", "src/app/reports/[id]/export/route.test.ts"],
    }),
    expect: { kind: "feature", by: "ai" },
  },
  {
    pull: pull({ title: "Update stuff", body: "", files: ["src/components/Dashboard.tsx"] }),
    expect: { kind: "unclear", by: "ai" },
  },
  {
    pull: pull({
      title: "Small tweak",
      body: "Adds a date range picker to the Activity page so you can look at any week, not just the last 7 days. cc @lee-example",
      files: ["src/app/activity/DateRange.tsx", "src/app/activity/page.tsx"],
    }),
    expect: { kind: "feature", by: "ai" },
  },
  {
    pull: pull({
      title: "feat: brand new pipeline",
      body: "Moves our builds to the new runners.",
      files: [".github/workflows/ci.yml", ".github/workflows/release.yml"],
    }),
    expect: { kind: "internal", by: "code" },
  },
  {
    pull: pull({ title: "chore(deps): bump next from 15.1.0 to 15.2.1", labels: ["dependencies"], files: ["package.json", "package-lock.json"] }),
    expect: { kind: "internal", by: "code" },
  },
  {
    pull: pull({
      title: "Split the billing service into modules",
      body: "No behaviour change. Moves invoice, tax and payment code into their own files so they're easier to test.",
      files: ["src/lib/billing/invoice.ts", "src/lib/billing/tax.ts", "src/lib/billing/payment.ts", "src/lib/billing/index.ts"],
    }),
    expect: { kind: "internal", by: "ai" },
  },
  {
    pull: pull({
      title: "perf: cache dashboard totals",
      body: "The dashboard now reads its totals from a cache that refreshes every 5 minutes, so it opens much faster for big accounts.",
      files: ["src/lib/dashboard/totals.ts", "src/lib/dashboard/cache.ts"],
    }),
    expect: { kind: "improvement", by: "ai" },
  },
  {
    pull: pull({
      title: "fix: password reset links expired after 10 minutes",
      body: "Reset links now last 24 hours, as the email says.",
      labels: ["bug"],
      files: ["src/lib/auth/reset.ts", "src/lib/auth/reset.test.ts"],
    }),
    expect: { kind: "fix", by: "ai" },
  },
  {
    pull: pull({
      title: "feat(teams): invite teammates (1 of 3): invites table",
      body: "First part of team invites: stores invites. Nothing users can see yet.",
      files: ["src/lib/teams/invites.ts", "migrations/0042_invites.sql"],
    }),
    expect: { kind: "feature", by: "ai", group: "invites" },
  },
  {
    pull: pull({
      title: "feat(teams): invite teammates (2 of 3): the Invite screen",
      body: "Adds Settings > Team > Invite, where an admin types an email to invite a teammate.",
      files: ["src/app/settings/team/invite/page.tsx", "src/components/team/InviteForm.tsx"],
    }),
    expect: { kind: "feature", by: "ai", group: "invites" },
  },
  {
    pull: pull({
      title: "feat(teams): invite teammates (3 of 3): invite emails",
      body: "Sends the invite email with a link to join the workspace.\n\nRelease note: Admins can now invite teammates by email from Settings > Team.",
      files: ["src/lib/email/templates/invite.tsx", "src/lib/teams/sendInvite.ts"],
    }),
    expect: { kind: "feature", by: "ai", group: "invites" },
  },
  {
    pull: pull({
      title: "feat: AI summaries of each report (beta)",
      body: "Adds a Summary card to reports. Ships behind the AI_SUMMARIES_ENABLED switch, off for now.\n\nRelease note: AI summaries of reports are in beta, for Pro plans.",
      labels: ["beta"],
      files: ["src/components/reports/SummaryCard.tsx", "src/lib/reports/summary.ts"],
    }),
    expect: { kind: "feature", by: "ai", off: true },
  },
];
