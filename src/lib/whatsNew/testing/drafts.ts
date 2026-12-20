import type { WhatsNewDraft } from "@/lib/types/whatsNew";

/** A product's What's new setting, on, for tests. */
export const WHATS_NEW_ON = { enabled: true, repos: [{ id: 11, fullPath: "acme-example/app" }], branch: null, skipLabels: [], heading: null };

/** A stored What's new draft for tests, with made-up pull requests; `over` changes any part. */
export function whatsNewDraftRow(over: Partial<WhatsNewDraft> = {}): WhatsNewDraft {
  const at = over.createdAt ?? "2026-12-18T09:00:00.000Z";
  return {
    id: "wnd_1",
    tenantId: "ten_A",
    connectionId: "pcn_app",
    status: "draft",
    window: { from: "2026-12-11T09:00:00.000Z", to: at },
    repos: ["acme-example/app"],
    pulls: [
      { key: "acme-example/app#1", repo: "acme-example/app", number: 1, title: "feat: CSV export", url: "https://github.com/acme-example/app/pull/1", labels: [], kind: "feature", off: false, sortedBy: "ai", reason: null, why: "A new download.", evidence: "CSV export", written: true, ticked: null },
    ],
    groups: [],
    ai: [],
    lines: [{ id: "L1", pulls: ["acme-example/app#1"], title: "CSV export", text: "Download any report as a CSV file.", check: "passed", problems: [], note: "" }],
    heading: "What's new",
    markdown: "## What's new\n\n- **CSV export**: Download any report as a CSV file.",
    left: { repos: [], filesLeft: 0, notAnalysed: 0, notSorted: false, notWritten: false, uncited: 0 },
    made: null,
    createdAt: at,
    createdBy: "usr_a",
    updatedAt: at,
    updatedBy: "usr_a",
    ...over,
  };
}
