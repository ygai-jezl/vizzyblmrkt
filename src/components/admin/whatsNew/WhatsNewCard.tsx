"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { api } from "@/components/admin/connect/api";
import { Banner, Button, inputClass } from "@/components/admin/connect/ui";
import { WHATS_NEW_KINDS, type WhatsNewDraft, type WhatsNewDraftLine, type WhatsNewDraftPull, type WhatsNewKind } from "@/lib/types/whatsNew";
import { choicesWait, withKind, withTick, type Kinds, type Ticks } from "@/lib/whatsNew/choices";
import { whatsNewError, WHATS_NEW_WORDS as W } from "@/lib/whatsNew/words";

/** A ready newsletter in this workspace the section can go into. */
export type WhatsNewHub = { planId: string; planName: string; subject: string; scheduled: boolean };

type Answer = { latest: WhatsNewDraft | null };
type Edit = { id: string; title: string; text: string };

const CHECK_TONE: Record<WhatsNewDraftLine["check"], string> = {
  passed: "text-emerald-700 dark:text-emerald-400",
  rewritten: "text-sky-700 dark:text-sky-400",
  flagged: "text-amber-700 dark:text-amber-400",
  unchecked: "text-amber-700 dark:text-amber-400",
};

/**
 * One product's What's new on the Weekly page (Work task 39): draft it from merged pull requests,
 * see how each was sorted and why, tick one in or out or change its kind and draft again, edit the
 * lines, approve, then copy the section or add it to one of this workspace's ready newsletters.
 * Members see it; only admins change it.
 */
export function WhatsNewCard({
  connectionId,
  productName,
  workspaceId,
  hubs,
  canEdit,
  addNote,
}: {
  connectionId: string;
  productName: string;
  workspaceId: string;
  hubs: WhatsNewHub[];
  canEdit: boolean;
  /**
   * Said in place of Add to a newsletter, where an approved section goes in by itself: on the
   * brand's newsletter, each issue takes it from Settings (Work task 57).
   */
  addNote?: string;
}) {
  const router = useRouter();
  const whyId = useId();
  const base = `/api/admin/connections/${connectionId}/whats-new`;
  const [draft, setDraft] = useState<WhatsNewDraft | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "err" | "info"; text: string } | null>(null);
  const [ticks, setTicks] = useState<Ticks>({});
  const [kinds, setKinds] = useState<Kinds>({});
  const [edits, setEdits] = useState<Edit[] | null>(null);
  const [planId, setPlanId] = useState("");
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    const r = await api<Answer>(base);
    setLoaded(true);
    if (!r.ok) return setMsg({ tone: "err", text: whatsNewError(r.data) });
    setDraft(r.data.latest);
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  function took(next: WhatsNewDraft) {
    setDraft(next);
    setTicks({});
    setKinds({});
    setEdits(null);
  }

  async function makeDraft() {
    setBusy("draft");
    setMsg(null);
    const again = draft?.status === "draft";
    const body = again ? { from: draft.id, ticks, kinds } : {};
    const r = await api<{ draft: WhatsNewDraft; error?: string; window?: { from: string } }>(base, { method: "POST", body: JSON.stringify(body) });
    setBusy(null);
    if (!r.ok) return setMsg({ tone: r.data?.error === "nothing_merged" ? "info" : "err", text: whatsNewError(r.data) });
    took(r.data.draft);
  }

  async function act(path: "approve" | "decline") {
    if (!draft) return;
    setBusy(path);
    setMsg(null);
    const r = await api<{ draft: WhatsNewDraft }>(`${base}/${draft.id}/${path}`, { method: "POST" });
    setBusy(null);
    if (!r.ok) return setMsg({ tone: "err", text: whatsNewError(r.data) });
    took(r.data.draft);
  }

  async function saveEdits() {
    if (!draft || !edits) return;
    setBusy("edit");
    setMsg(null);
    const r = await api<{ draft: WhatsNewDraft }>(`${base}/${draft.id}`, { method: "PATCH", body: JSON.stringify({ lines: edits }) });
    setBusy(null);
    if (!r.ok) return setMsg({ tone: "err", text: whatsNewError(r.data) });
    setDraft(r.data.draft);
    setEdits(null);
  }

  async function addToNewsletter() {
    if (!draft || !planId) return;
    setBusy("add");
    setMsg(null);
    const r = await api(`${base}/${draft.id}/add-to-newsletter`, { method: "POST", body: JSON.stringify({ workspaceId, planId }) });
    setBusy(null);
    if (!r.ok) return setMsg({ tone: "err", text: whatsNewError(r.data) });
    setMsg({ tone: "ok", text: W.added });
    router.refresh();
  }

  async function copy() {
    if (!draft) return;
    await navigator.clipboard.writeText(draft.markdown).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const byKey = useMemo(() => new Map((draft?.pulls ?? []).map((p) => [p.key, p])), [draft]);
  const changed = choicesWait(ticks, kinds);
  const open = draft?.status === "draft";
  const approved = draft?.status === "approved";
  const ready = hubs.filter((h) => !h.scheduled);

  return (
    <section className="space-y-3 rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">
            {W.title} · {productName}
          </h3>
          <p className="mt-0.5 text-xs text-neutral-500">
            {draft ? windowText(draft) : W.description}{" "}
            <Link className="underline" href={`/admin/products/${connectionId}?tab=settings#whats-new`}>
              Settings
            </Link>
          </p>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            {open ? (
              <>
                <Button disabled={busy !== null} onClick={() => void act("decline")}>
                  {W.decline}
                </Button>
                <Button disabled={busy !== null} onClick={() => void makeDraft()}>
                  {busy === "draft" ? W.drafting : W.draftAgain}
                </Button>
                <ApproveButton busy={busy !== null} empty={!draft.markdown.trim()} editing={edits !== null} waiting={changed} whyId={whyId} onApprove={() => void act("approve")} />
              </>
            ) : (
              <Button tone="primary" disabled={busy !== null} onClick={() => void makeDraft()}>
                {busy === "draft" ? W.drafting : W.draft}
              </Button>
            )}
          </div>
        ) : null}
      </div>

      {open && canEdit ? <ChoicesWait id={whyId} waiting={changed} /> : null}
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      {!loaded ? <p className="text-xs text-neutral-500">{W.loading}</p> : null}
      {loaded && !draft && !msg ? <p className="text-xs text-neutral-500">{W.none}</p> : null}

      {draft && draft.status !== "declined" ? (
        <>
          <LeftNotes draft={draft} />
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{draft.heading}</h4>
              {open && canEdit && draft.lines.length ? (
                edits ? (
                  <div className="flex gap-2">
                    <Button disabled={busy !== null} onClick={() => setEdits(null)}>
                      {W.cancel}
                    </Button>
                    <Button tone="primary" disabled={busy !== null} onClick={() => void saveEdits()}>
                      {W.saveEdits}
                    </Button>
                  </div>
                ) : (
                  <Button disabled={busy !== null} onClick={() => setEdits(draft.lines.map((l) => ({ id: l.id, title: l.title, text: l.text })))}>
                    {W.edit}
                  </Button>
                )
              ) : null}
            </div>
            {draft.lines.length === 0 ? <p className="text-xs text-neutral-500">{W.noLines}</p> : null}
            <ul className="space-y-2">
              {(edits ?? draft.lines).map((l) => {
                const line = draft.lines.find((x) => x.id === l.id)!;
                return (
                  <li key={l.id} className="rounded border border-neutral-100 p-2 text-sm dark:border-neutral-800">
                    {edits ? (
                      <div className="space-y-1">
                        <input
                          className={inputClass}
                          value={l.title}
                          maxLength={80}
                          onChange={(e) => setEdits(edits.map((x) => (x.id === l.id ? { ...x, title: e.target.value } : x)))}
                        />
                        <textarea
                          className={`${inputClass} min-h-[60px]`}
                          value={l.text}
                          maxLength={320}
                          onChange={(e) => setEdits(edits.map((x) => (x.id === l.id ? { ...x, text: e.target.value } : x)))}
                        />
                        <button type="button" className="text-xs text-red-600 underline" onClick={() => setEdits(edits.filter((x) => x.id !== l.id))}>
                          {W.removeLine}
                        </button>
                      </div>
                    ) : (
                      <p>
                        <span className="font-medium">{line.title}</span>
                        {line.title ? ": " : ""}
                        {line.text}
                      </p>
                    )}
                    <p className={`mt-1 text-xs ${CHECK_TONE[line.check]}`}>
                      {line.edited ? W.editedByPerson : W.checks[line.check]}
                      {line.problems.length ? `: ${line.problems.map((p) => W.problems[p] ?? p).join("; ")}` : ""}
                    </p>
                    {line.original && !edits ? (
                      <p className="mt-0.5 text-xs text-neutral-500">
                        {W.firstWords} {line.original.title ? `${line.original.title}: ` : ""}
                        {line.original.text}
                      </p>
                    ) : null}
                    <p className="mt-0.5 text-xs text-neutral-500">
                      {W.from}{" "}
                      {line.pulls.map((k, i) => {
                        const p = byKey.get(k);
                        return (
                          <span key={k}>
                            {i ? ", " : ""}
                            {p ? (
                              <a className="underline" href={p.url} target="_blank" rel="noreferrer">
                                {p.title}
                              </a>
                            ) : (
                              k
                            )}
                          </span>
                        );
                      })}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>

          <details className="text-sm" open={open && draft.lines.length === 0}>
            <summary className="cursor-pointer text-xs font-semibold text-neutral-600 dark:text-neutral-300">
              {W.pullsHeading(draft.pulls.length, draft.pulls.filter((p) => p.written).length)}
            </summary>
            {open && canEdit ? <p className="mt-1 text-xs text-neutral-500">{changed ? W.draftAgainToUse : W.tickHint}</p> : null}
            <ul className="mt-2 space-y-1.5">
              {draft.pulls.map((p) => (
                <PullRow
                  key={p.key}
                  pull={p}
                  editable={open && canEdit}
                  busy={busy !== null}
                  checked={ticks[p.key] ? ticks[p.key] === "in" : p.written}
                  kind={kinds[p.key] ?? p.kind}
                  onTick={(on) => setTicks(withTick(ticks, p, on))}
                  onKind={(k) => setKinds(withKind(kinds, p, k))}
                />
              ))}
            </ul>
          </details>

          {approved ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-neutral-100 pt-3 dark:border-neutral-800">
              <Button onClick={() => void copy()}>{copied ? W.copied : W.copy}</Button>
              {addNote ? (
                <span className="text-xs text-neutral-500">{addNote}</span>
              ) : canEdit ? (
                ready.length ? (
                  <>
                    <select className={`${inputClass} w-auto max-w-xs`} value={planId} onChange={(e) => setPlanId(e.target.value)}>
                      <option value="">{W.pickNewsletter}</option>
                      {ready.map((h) => (
                        <option key={h.planId} value={h.planId}>
                          {h.subject} ({h.planName})
                        </option>
                      ))}
                    </select>
                    <Button tone="primary" disabled={!planId || busy !== null} onClick={() => void addToNewsletter()}>
                      {W.addToNewsletter}
                    </Button>
                  </>
                ) : (
                  <span className="text-xs text-neutral-500">{W.noNewsletter}</span>
                )
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/**
 * Approve, held back while line edits aren't saved, and while ticks or kinds wait for Draft again:
 * the section was written without them, so approving it would drop them.
 */
function ApproveButton({ busy, empty, editing, waiting, whyId, onApprove }: { busy: boolean; empty: boolean; editing: boolean; waiting: boolean; whyId: string; onApprove: () => void }) {
  return (
    <Button tone="primary" disabled={busy || empty || editing || waiting} aria-describedby={waiting ? whyId : undefined} onClick={onApprove}>
      {W.approve}
    </Button>
  );
}

/** Why Approve is held back while ticks or kinds wait, said as it happens. */
function ChoicesWait({ id, waiting }: { id: string; waiting: boolean }) {
  return (
    <p id={id} role="status" className={waiting ? "text-xs text-amber-700 dark:text-amber-400" : "sr-only"}>
      {waiting ? W.approveWaits : ""}
    </p>
  );
}

function windowText(d: WhatsNewDraft): string {
  const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return W.window(day(d.window.from), day(d.window.to), W.status[d.status]);
}

function LeftNotes({ draft }: { draft: WhatsNewDraft }) {
  const notes = [
    draft.left.notSorted ? W.notSorted : null,
    draft.left.notWritten ? W.notWritten : null,
    draft.left.notAnalysed ? W.notAnalysed(draft.left.notAnalysed) : null,
    draft.left.filesLeft ? W.filesLeft(draft.left.filesLeft) : null,
    ...draft.left.repos.map((r) => W.repoCut(r.repo, W.errors[r.cut] ?? W.cut)),
  ].filter((n): n is string => Boolean(n));
  if (!notes.length) return null;
  return (
    <Banner tone="info">
      {notes.map((n) => (
        <span key={n} className="block">
          {n}
        </span>
      ))}
    </Banner>
  );
}

/** One pull request on the card. Held while a draft is being written or approved (`busy`): a tick made then would be in neither. */
function PullRow({
  pull,
  editable,
  busy,
  checked,
  kind,
  onTick,
  onKind,
}: {
  pull: WhatsNewDraftPull;
  editable: boolean;
  busy: boolean;
  checked: boolean;
  kind: WhatsNewKind;
  onTick: (on: boolean) => void;
  onKind: (k: WhatsNewKind) => void;
}) {
  const reason = pull.reason ? W.reasons[pull.reason] : null;
  // Where what was learned chose, what it does is said too, so a person can judge the choice.
  const learned = pull.reason === "learned_in" || pull.reason === "learned_out";
  return (
    <li className="flex items-start gap-2">
      <input type="checkbox" className="mt-1" disabled={!editable || busy} checked={checked} onChange={(e) => onTick(e.target.checked)} aria-label={W.tickLabel(pull.title)} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <a className="truncate font-medium underline-offset-2 hover:underline" href={pull.url} target="_blank" rel="noreferrer">
            {pull.title}
          </a>
          <span className="text-xs text-neutral-400">
            {pull.repo}#{pull.number}
          </span>
          {editable ? (
            <select className="rounded border border-neutral-300 bg-transparent px-1 py-0.5 text-xs dark:border-neutral-700" disabled={busy} value={kind} onChange={(e) => onKind(e.target.value as WhatsNewKind)}>
              {WHATS_NEW_KINDS.map((k) => (
                <option key={k} value={k}>
                  {W.kinds[k]}
                </option>
              ))}
            </select>
          ) : (
            <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs dark:bg-neutral-800">{W.kinds[kind]}</span>
          )}
          <span className="text-xs text-neutral-400">{W.sortedBy[pull.sortedBy]}</span>
        </div>
        {pull.off ? <p className="text-xs text-amber-700 dark:text-amber-400">{W.off}</p> : null}
        {reason || pull.why ? <p className="text-xs text-neutral-500">{reason ?? pull.why}</p> : null}
        {learned && pull.why ? <p className="text-xs text-neutral-500">{pull.why}</p> : null}
        {pull.evidence ? <p className="text-xs italic text-neutral-400">&ldquo;{pull.evidence}&rdquo;</p> : null}
      </div>
    </li>
  );
}
