"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Contact } from "@/lib/types/contact";
import { isPersonId, personHref } from "@/lib/audience/paths";
import { FIRM_WORDS } from "@/lib/audience/firmWords";
import type { Company } from "@/lib/types/company";
import { Modal } from "@/components/admin/email/Modal";
import { COMPANY_REMOVE, companyFoundLine, companyPastedLine } from "@/lib/crm/paste/words";
import { FieldsPanel } from "../audience/FieldsPanel";
import { InLists } from "../lists/InLists";
import { Banner } from "../connect/ui";
import { day } from "../people/format";
import { removeCompany, removeError } from "./pasteApi";

interface DetailResponse {
  company: Company;
  contacts: Contact[];
}

/** What the panel says when a company can't be shown. House style: src/lib/content/writingRules.ts. */
export const COMPANY_DETAIL_WORDS = {
  gone: "This company isn't here any more. It was removed, or the link is old.",
  error: "Couldn't load this company. Close it and try again.",
} as const;

/**
 * The company detail route's answer: the company only from a good answer that holds one. A 404 (a
 * stale or wrong ?company= link, or another brand's id) is gone, never data, so the panel says so
 * rather than loading for ever.
 */
export function detailOutcome(status: number, body: unknown): { kind: "ok"; data: DetailResponse } | { kind: "gone" } | { kind: "error" } {
  if (status === 404) return { kind: "gone" };
  const b = body as Partial<DetailResponse> | null;
  return status >= 200 && status < 300 && b && typeof b === "object" && b.company && Array.isArray(b.contacts) ? { kind: "ok", data: b as DetailResponse } : { kind: "error" };
}

async function readDetail(companyId: string) {
  const res = await fetch(`/api/admin/crm/companies/${encodeURIComponent(companyId)}`);
  return detailOutcome(res.status, await res.json().catch(() => null));
}

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
      <div className="text-xs uppercase tracking-wide text-neutral-400">{label}</div>
      <div className="mt-0.5 text-sm">{value || "—"}</div>
    </div>
  );
}

/** Where a company added from a pasted list or a connected tool's search came from, or null for any other company. */
export function pastedLine(company: Pick<Company, "addedBy">): string | null {
  if (company.addedBy?.via === "tool") return company.addedBy.source ? companyFoundLine(company.addedBy.source) : null;
  return company.addedBy?.via === "paste" ? companyPastedLine(day(company.addedBy.at), company.addedBy.source ?? null) : null;
}

export function CompanyDetail({
  companyId,
  isAdmin,
  onClose,
  fields = false,
  canRemove = false,
  onRemoved,
  lists = false,
  personLinks = false,
}: {
  companyId: string;
  isAdmin: boolean;
  onClose: () => void;
  /** Company fields are on (AUDIENCE_FIELDS_ENABLED): the brand's own company fields. */
  fields?: boolean;
  /** An admin with Paste a list on (RAISE_PASTE_ENABLED): Remove company, while it has no people. */
  canRemove?: boolean;
  /** The company was removed: the list drops its row. */
  onRemoved?: (id: string) => void;
  /** Lists are on (LISTS_ENABLED): In lists, under its fields. */
  lists?: boolean;
  /** PERSON_FIRM_PANEL_ENABLED: each of its people links to their page. */
  personLinks?: boolean;
}) {
  const [data, setData] = useState<DetailResponse | null>(null);
  const [problem, setProblem] = useState<"gone" | "error" | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeFailed, setRemoveFailed] = useState<string | null>(null);

  const show = (r: Awaited<ReturnType<typeof readDetail>>) => {
    if (r.kind === "ok") {
      setData(r.data);
      setProblem(null);
    } else setProblem(r.kind);
  };
  const reload = () =>
    readDetail(companyId)
      .then(show)
      .catch(() => setProblem("error"));

  useEffect(() => {
    let live = true;
    readDetail(companyId)
      .then((r) => {
        if (live) show(r);
      })
      .catch(() => {
        if (live) setProblem("error");
      });
    return () => {
      live = false;
    };
  }, [companyId]);

  async function reEnrich() {
    setBusy(true);
    const res = await fetch(`/api/admin/crm/companies/${companyId}/enrich`, { method: "POST" });
    setBusy(false);
    if (!res.ok) {
      window.alert("Re-enrich failed.");
      return;
    }
    await reload();
  }

  async function remove() {
    if (!window.confirm(COMPANY_REMOVE.confirm)) return;
    setRemoving(true);
    setRemoveFailed(null);
    const r = await removeCompany(companyId);
    setRemoving(false);
    if (!r.ok) return setRemoveFailed(removeError(r));
    onRemoved?.(companyId);
    onClose();
  }

  const company = data?.company;
  const p = company?.profile;
  const pasted = company ? pastedLine(company) : null;

  return (
    <Modal open onClose={onClose} title={company?.name ?? company?.domain ?? "Company"} wide>
      {problem && !data ? (
        <Banner tone={problem === "gone" ? "info" : "err"}>{COMPANY_DETAIL_WORDS[problem]}</Banner>
      ) : !data || !company ? (
        <p className="text-sm text-neutral-500">Loading…</p>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-base font-semibold">{company.name ?? company.domain}</div>
              <div className="text-xs text-neutral-500">{company.domain}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              {canRemove && isAdmin && data.contacts.length === 0 ? (
                <button
                  disabled={removing}
                  onClick={() => void remove()}
                  className="rounded-md border border-red-300 px-3 py-1 text-xs text-red-700 hover:bg-red-50 disabled:opacity-60 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950/40"
                >
                  {COMPANY_REMOVE.button}
                </button>
              ) : null}
              {isAdmin ? (
                <button
                  disabled={busy}
                  onClick={reEnrich}
                  className="rounded-md border border-neutral-300 px-3 py-1 text-xs hover:bg-neutral-50 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-900"
                >
                  {busy ? "Queuing…" : "Re-enrich"}
                </button>
              ) : null}
            </div>
          </div>
          {pasted ? <p className="text-xs text-neutral-500">{pasted}</p> : null}
          {removeFailed ? <Banner tone="err">{removeFailed}</Banner> : null}

          {p ? (
            <>
              {p.description ? (
                <p className="text-sm text-neutral-600 dark:text-neutral-400">{p.description}</p>
              ) : null}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <Field label="Industry" value={p.industry} />
                <Field label="Size" value={p.employeeRange} />
                <Field label="HQ" value={p.hqLocation} />
                <Field label="Founded" value={p.foundedYear ? String(p.foundedYear) : null} />
                <Field label="Funding" value={p.fundingStage} />
                <Field label="Website" value={p.website} />
              </div>
            </>
          ) : (
            <p className="text-sm text-neutral-500">
              Enrichment status: <span className="font-medium">{company.enrichmentStatus}</span>
              {company.lastError ? ` (${company.lastError})` : ""}
            </p>
          )}

          {fields ? <FieldsPanel object="company" recordId={company.id} initialValues={company.fields ?? {}} canEdit={isAdmin} title="Company fields" /> : null}
          {lists ? <InLists object="company" recordId={company.id} /> : null}

          <div>
            <div className="mb-1 text-xs uppercase tracking-wide text-neutral-400">
              Contacts ({data.contacts.length})
            </div>
            <ul className="divide-y divide-neutral-100 overflow-hidden rounded-md border border-neutral-200 dark:divide-neutral-900 dark:border-neutral-800">
              {data.contacts.map((c) => (
                <li key={c.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="flex-1 truncate font-medium">
                    {personLinks && isPersonId(c.id) ? (
                      <Link href={personHref(c.id)} className="underline underline-offset-2">
                        {[c.firstName, c.lastName].filter(Boolean).join(" ") || c.email || c.linkedin || FIRM_WORDS.unnamed}
                      </Link>
                    ) : (
                      [c.firstName, c.lastName].filter(Boolean).join(" ") || "—"
                    )}
                  </span>
                  <span className="flex-1 truncate text-neutral-500">{c.email ?? "—"}</span>
                </li>
              ))}
              {data.contacts.length === 0 ? (
                <li className="px-3 py-2 text-sm text-neutral-400">No contacts.</li>
              ) : null}
            </ul>
          </div>
        </div>
      )}
    </Modal>
  );
}
