"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Copy, ExternalLink } from "lucide-react";
import { Button, inputClass } from "@/components/admin/connect/ui";
import { Chip } from "@/components/admin/people/Chip";
import { unescapeMarkdown, type ArticleBlock, type Inline } from "@/lib/content/blog/markdown";
import type { PlanScreen } from "@/lib/work/planScreen";
import { linkHost, PLAN_PAGE_COPY, planBlocks, planInline } from "@/lib/work/planView";
import { PLAN_APPROVAL_OPTIONS, WORK_LIMITS } from "@/lib/work/types";
import type { PlanState } from "@/lib/work/words";
import { workCall, workErrorText } from "./api";
import { ApproveWhy, approveWhyBody, NO_APPROVE_WHY } from "./ApproveWhy";
import { WorkDialog } from "./WorkDialog";

/**
 * The plan page (K's Work slice, plan section 9, screen 3): one version of a task's Plan or Build
 * plan, its versions, who wrote it and what was chosen, the plan itself from its Markdown, and
 * Approve, Change it and Not now on the newest version. Admins and owners may remove a version's
 * text when it holds a key, a password or someone's personal details.
 *
 * The plan is drawn as React elements from the blog's parser, never as HTML: raw HTML in a plan
 * stays text, and a link is a link only when it is https (planHref), with its host beside it.
 */

const LINK = "text-blue-600 underline underline-offset-2 hover:text-blue-500 dark:text-blue-400 dark:hover:text-blue-300";
const CODE = "rounded bg-neutral-100 px-1 py-0.5 font-mono text-[0.85em] dark:bg-neutral-800";
const CELL = "border border-neutral-300 px-3 py-2 align-top dark:border-neutral-700";

const STATE_TONE: Record<PlanState, "green" | "amber" | "neutral"> = {
  approved: "green",
  change_it: "amber",
  not_now: "neutral",
  not_approved_yet: "amber",
};

function inline(nodes: Inline[], key: string): ReactNode[] {
  return nodes.map((n, i) => {
    const k = `${key}-${i}`;
    switch (n.t) {
      case "text":
        return unescapeMarkdown(n.v);
      case "code":
        return (
          <code key={k} className={CODE}>
            {n.v}
          </code>
        );
      case "strong":
        return (
          <strong key={k} className="font-semibold">
            {inline(n.c, k)}
          </strong>
        );
      case "em":
        return <em key={k}>{inline(n.c, k)}</em>;
      default: {
        const host = linkHost(n.href);
        return (
          <span key={k}>
            <a href={n.href} target="_blank" rel="noopener noreferrer nofollow" className={LINK}>
              {inline(n.c, k)}
            </a>
            {host ? <span className="text-neutral-500 dark:text-neutral-400"> ({host})</span> : null}
          </span>
        );
      }
    }
  });
}

const text = (s: string, key: string) => inline(planInline(s), key);

function block(b: ArticleBlock, key: string): ReactNode {
  switch (b.kind) {
    case "heading": {
      // The page's title is the plan's, so a plan's own H1 is a section.
      const Tag = b.level <= 2 ? "h2" : b.level === 3 ? "h3" : "h4";
      const cls = Tag === "h2" ? "mt-7 text-lg font-semibold first:mt-0" : Tag === "h3" ? "mt-5 text-base font-semibold first:mt-0" : "mt-4 text-sm font-semibold first:mt-0";
      return (
        <Tag key={key} className={cls}>
          {text(b.text, key)}
        </Tag>
      );
    }
    case "paragraph":
      return (
        <p key={key} className="mt-3 first:mt-0">
          {text(b.text, key)}
        </p>
      );
    case "list": {
      if (!b.items.length) return null;
      const Tag = b.ordered ? "ol" : "ul";
      return (
        <Tag key={key} className={`mt-3 space-y-1 pl-6 first:mt-0 ${b.ordered ? "list-decimal" : "list-disc"}`}>
          {b.items.map((item, i) => (
            <li key={i}>{text(item, `${key}-${i}`)}</li>
          ))}
        </Tag>
      );
    }
    case "table":
      return (
        <div key={key} className="mt-4 overflow-x-auto first:mt-0">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                {b.header.map((cell, c) => (
                  <th key={c} scope="col" className={`${CELL} bg-neutral-100 font-semibold dark:bg-neutral-800`}>
                    {text(cell, `${key}-h${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c} className={CELL}>
                      {text(cell, `${key}-${r}-${c}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "callout":
      return (
        <blockquote key={key} className="mt-4 border-l-2 border-neutral-300 pl-3 text-neutral-700 first:mt-0 dark:border-neutral-700 dark:text-neutral-300">
          {b.label ? <p className="font-semibold">{text(b.label, `${key}-l`)}</p> : null}
          {b.blocks.map((c, i) => block(c, `${key}-${i}`))}
        </blockquote>
      );
    case "code":
      return (
        <pre key={key} className="mt-4 overflow-x-auto rounded-md bg-neutral-100 p-3 font-mono text-xs first:mt-0 dark:bg-neutral-900">
          <code>{b.text}</code>
        </pre>
      );
    case "rule":
      return <hr key={key} className="my-5 border-neutral-200 dark:border-neutral-800" />;
  }
}

/** A plan's Markdown, drawn with https links only and each link's host beside it. */
export function PlanText({ markdown }: { markdown: string }) {
  return <div className="text-sm leading-6 text-neutral-800 dark:text-neutral-200">{planBlocks(markdown).map((b, i) => block(b, `b${i}`))}</div>;
}

function CopyMarkdown({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      onClick={() => {
        void navigator.clipboard
          ?.writeText(value)
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
          .catch(() => {});
      }}
    >
      {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      {copied ? PLAN_PAGE_COPY.copied : PLAN_PAGE_COPY.copy}
    </Button>
  );
}

/** Approve (with why, when the person says), Change it with what should change, and Not now: a plan approval on this version. */
export function Decide({ screen }: { screen: PlanScreen }) {
  const router = useRouter();
  const [changing, setChanging] = useState(false);
  const [why, setWhy] = useState("");
  const [approveWhy, setApproveWhy] = useState(NO_APPROVE_WHY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!screen.canDecide || !screen.approves) return null;
  const choose = async (chosen: "a" | "b" | "c") => {
    setBusy(true);
    setError(null);
    const r = await workCall("/decisions", "POST", { ref: screen.ref, plan: screen.approves, chosen, ...(screen.askWhy && chosen === "a" && !changing ? approveWhyBody(approveWhy) : why.trim() ? { why: why.trim() } : {}) });
    setBusy(false);
    if (!r.ok) return setError(workErrorText(r.data));
    setChanging(false);
    router.refresh();
  };
  const [approve, change, notNow] = PLAN_APPROVAL_OPTIONS;
  return (
    <div role="group" aria-label="Approve the plan" className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button tone="primary" disabled={busy} onClick={() => void choose(approve.id)}>
          {approve.label}
        </Button>
        <Button disabled={busy} aria-expanded={changing} onClick={() => setChanging((c) => !c)}>
          {change.label}
        </Button>
        <Button disabled={busy} onClick={() => void choose(notNow.id)}>
          {notNow.label}
        </Button>
      </div>
      {changing ? (
        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{PLAN_PAGE_COPY.whatChange}</span>
            <textarea rows={3} maxLength={WORK_LIMITS.why} value={why} onChange={(e) => setWhy(e.target.value)} className={inputClass} />
          </label>
          <div className="flex gap-2">
            <Button tone="primary" disabled={busy || !why.trim()} onClick={() => void choose(change.id)}>
              {busy ? PLAN_PAGE_COPY.saving : PLAN_PAGE_COPY.sendChange}
            </Button>
            <Button onClick={() => setChanging(false)}>{PLAN_PAGE_COPY.cancel}</Button>
          </div>
        </div>
      ) : screen.askWhy ? (
        <ApproveWhy id="wk-plan-approve" value={approveWhy} onChange={setApproveWhy} disabled={busy} />
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** The remove dialog's body: which version, and why removing failed. Exported for its test. */
export function RemoveTextBody({ which, error }: { which: string; error: string | null }) {
  return (
    <div className="space-y-3">
      <p className="font-medium">{which}</p>
      {error ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Remove this version's text, for admins and owners. */
function RemoveText({ screen }: { screen: PlanScreen }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!screen.canRemove || !screen.planId) return null;
  const remove = async () => {
    setBusy(true);
    setError(null);
    const r = await workCall(`/tasks/${screen.ref}/plans/${encodeURIComponent(screen.planId!)}/text`, "DELETE");
    setBusy(false);
    if (!r.ok) return setError(workErrorText(r.data));
    setOpen(false);
    router.refresh();
  };
  return (
    <>
      <Button tone="danger" onClick={() => setOpen(true)}>
        {PLAN_PAGE_COPY.remove}
      </Button>
      <WorkDialog
        open={open}
        onClose={() => setOpen(false)}
        title={PLAN_PAGE_COPY.removeTitle}
        about={PLAN_PAGE_COPY.removeAbout}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{PLAN_PAGE_COPY.cancel}</Button>
            <Button tone="danger" disabled={busy} onClick={() => void remove()}>
              {busy ? PLAN_PAGE_COPY.removing : PLAN_PAGE_COPY.removeButton}
            </Button>
          </>
        }
      >
        <RemoveTextBody which={`${screen.stepLabel} ${screen.version}: ${screen.title}`} error={error} />
      </WorkDialog>
    </>
  );
}

const NOTE = "text-sm text-neutral-600 dark:text-neutral-400";

/** The plan page: one version, its versions, what was chosen, the plan, and what the person may do. */
export function PlanView({ screen }: { screen: PlanScreen }) {
  return (
    <article className="space-y-5">
      <Link href={`/admin/work/${screen.ref}`} className="inline-flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200">
        <ArrowLeft size={14} aria-hidden />#{screen.ref} {screen.taskTitle}
      </Link>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold">
            {screen.stepLabel} {screen.version}: {screen.title}
          </h1>
          <Chip tone={STATE_TONE[screen.state]}>{screen.stateLabel}</Chip>
        </div>
        {screen.versions.length > 1 ? (
          <nav aria-label={PLAN_PAGE_COPY.versions} className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">{PLAN_PAGE_COPY.versions}</span>
            {screen.versions.map((v) => (
              <Link
                key={v.href}
                href={v.href}
                aria-current={v.current ? "page" : undefined}
                className={`rounded-md border px-2 py-0.5 text-xs ${v.current ? "border-neutral-900 font-medium dark:border-white" : "border-neutral-300 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400"}`}
              >
                {v.label}
              </Link>
            ))}
          </nav>
        ) : null}
        {screen.written ? <p className={NOTE}>{screen.written}</p> : null}
      </header>

      {screen.outside ? (
        <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <p>{screen.outside.line}</p>
          {screen.outside.url ? (
            <a href={screen.outside.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 font-medium underline underline-offset-4">
              {PLAN_PAGE_COPY.openPage}
              <ExternalLink size={13} aria-hidden />
              {screen.outside.host ? <span className="font-normal">({screen.outside.host})</span> : null}
            </a>
          ) : null}
        </div>
      ) : null}
      {screen.prior ? <p className={NOTE}>{screen.prior}</p> : null}
      {screen.decided ? <p className="text-sm font-medium">{screen.decided}</p> : null}
      {screen.newest ? (
        <p className={NOTE}>
          {screen.newest.line}{" "}
          <Link href={screen.newest.href} className="font-medium underline underline-offset-4">
            {PLAN_PAGE_COPY.openNewest}
          </Link>
        </p>
      ) : null}

      {/* Each version is its own choice: a reason typed on one never carries to the next. */}
      <Decide key={screen.planId ?? screen.version} screen={screen} />

      {screen.removed ? (
        <p className="rounded-md border border-dashed border-neutral-300 p-6 text-center text-sm text-neutral-500 dark:border-neutral-700 dark:text-neutral-400">{screen.removed}</p>
      ) : screen.text !== null ? (
        <div className="rounded-lg border border-neutral-200 p-5 dark:border-neutral-800">
          <PlanText markdown={screen.text} />
        </div>
      ) : !screen.outside ? (
        <p className={NOTE}>{PLAN_PAGE_COPY.empty}</p>
      ) : null}

      {screen.text !== null || screen.canRemove ? (
        <div className="flex flex-wrap gap-2">
          {screen.text !== null ? <CopyMarkdown value={screen.text} /> : null}
          <RemoveText screen={screen} />
        </div>
      ) : null}
    </article>
  );
}
