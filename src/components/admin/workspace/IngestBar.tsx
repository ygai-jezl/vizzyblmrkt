"use client";

import { useState } from "react";
import Link from "next/link";
import { CONTENT_MATRIX_TOPICS } from "@/lib/content/contentMatrix";
import { CITE_TAG, isCiteSourcesUiEnabled, isWebSource, withCiteTag } from "@/lib/knowledge/cite";
import { KNOWLEDGE_DRIVE_MESSAGES, KNOWLEDGE_DRIVE_WORDS as DW, knowledgeDriveMessage, type KnowledgeDriveView } from "@/lib/knowledge/driveSource";
import { DrivePicker, GOOGLE_FILE_TYPES } from "@/components/admin/connectors/DrivePicker";
import { GitConnectHint, gitRepoDatalistId } from "./GitConnectHint";

const SOURCE_TYPES = [
  { id: "docs_url", label: "Docs / page" },
  { id: "website", label: "Website (crawl)" },
  { id: "github", label: "GitHub repo" },
  { id: "gitlab", label: "GitLab repo" },
] as const;

const ERRORS: Record<string, string> = {
  invalid_input: "Check the form fields.",
  invalid_topic: "Pick a valid topic.",
  invalid_source_url: "That URL isn't allowed (https only; git sources must be github.com / gitlab.com).",
  too_many_active_ingestions: "Too many ingestions in progress — wait for some to finish.",
  owner_not_found: "Workspace not found.",
  job_trigger_failed: "Couldn't start the ingestion worker.",
};

/** The choice for a file from Google Drive (KNOWLEDGE_GOOGLE_DRIVE_ENABLED), beside the web and repo sources. */
const DRIVE = "google_drive";

/**
 * The "Ingest Grounding Source" bar — vectorizes a URL into the workspace KB. With Google Drive on
 * (`drive`, isKnowledgeDriveEnabled), a Google Drive choice picks a Doc, Slides deck or Sheet in
 * Google's Picker on the admin's own Drive connection, and the server reads it.
 */
export function IngestBar({
  workspaceId,
  onIngested,
  drive,
}: {
  workspaceId: string;
  onIngested: () => void | Promise<void>;
  drive?: KnowledgeDriveView;
}) {
  const [source, setSource] = useState<string>("docs_url");
  const [url, setUrl] = useState("");
  const [topic, setTopic] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState("");
  const [gitRef, setGitRef] = useState("");
  // Read the address given and nothing behind it (a study is a page, not a site).
  const [onePage, setOnePage] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const isRepo = source === "github" || source === "gitlab";
  const isDrive = !!drive && source === DRIVE;
  // A cite source is the `cite` tag, shown as a tick-box so it can't be mistyped. Only a
  // page on the web can be one.
  const canCite = isCiteSourcesUiEnabled() && isWebSource(source);
  const cite = tags.includes(CITE_TAG);

  function changeSource(next: string) {
    setSource(next);
    if (!isWebSource(next)) {
      setTags(withCiteTag(tags, false));
      setOnePage(false);
    }
  }

  function setCite(on: boolean) {
    setTags(withCiteTag(tags, on));
    // What an article cites is one page; the box can be unticked to crawl from it instead.
    if (on) setOnePage(true);
  }

  function addTag(raw: string) {
    const t = raw.trim().toLowerCase().replace(/\s+/g, " ");
    if (t && !tags.includes(t) && tags.length < 20) setTags([...tags, t]);
    setTagDraft("");
  }

  /** Add a file picked in Google's Picker: only its id and the connection go; Drive says the rest. */
  async function addFromDrive(connectionId: string, fileId: string) {
    setBusy(true);
    setNote(null);
    try {
      const body: Record<string, unknown> = { op: "add", ownerKind: "workspace", ownerId: workspaceId, connectionId, fileId, tags };
      if (topic) body.topic = topic;
      const res = await fetch("/api/admin/knowledge/drive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; status?: string };
      if (!res.ok) {
        setNote(data.error === "invalid_topic" || data.error === "invalid_input" ? ERRORS[data.error]! : knowledgeDriveMessage(data.error));
        return;
      }
      if (data.status === "duplicate") setNote(KNOWLEDGE_DRIVE_MESSAGES.source_busy!);
      else {
        setTags([]);
        setTagDraft("");
      }
      await onIngested();
    } catch {
      setNote(knowledgeDriveMessage(null));
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (isDrive) return;
    if (!url.trim()) return setNote("Add a source URL.");
    setBusy(true);
    setNote(null);
    try {
      const body: Record<string, unknown> = {
        ownerKind: "workspace",
        ownerId: workspaceId,
        source,
        sourceUri: url.trim(),
        tags,
      };
      if (topic) body.topic = topic;
      if (canCite) body.onePage = onePage;
      if (isRepo && gitRef.trim()) body.ref = gitRef.trim();
      const res = await fetch("/api/admin/knowledge/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        status?: string;
        warning?: string;
      };
      if (!res.ok) {
        setNote(ERRORS[data.error ?? ""] ?? "Couldn't ingest that source.");
        return;
      }
      if (data.status === "duplicate") {
        setNote("That source is already ingested.");
        await onIngested();
        return;
      }
      if (data.warning === "repo_not_selected") {
        setNote(
          "That repo isn't selected on your connection, so it's ingested without access — this only works if it's public.",
        );
      }
      setUrl("");
      setGitRef("");
      setTags([]);
      setTagDraft("");
      setOnePage(false);
      await onIngested();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-3 rounded-md border border-neutral-300 p-4 dark:border-neutral-700"
    >
      <div className="flex flex-wrap gap-2">
        <select
          value={source}
          onChange={(e) => changeSource(e.target.value)}
          className="rounded-md border border-neutral-300 px-2 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
        >
          {SOURCE_TYPES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
          {drive ? <option value={DRIVE}>{DW.tab}</option> : null}
        </select>
        {isDrive ? (
          <div className="min-w-[16rem] flex-1 space-y-0.5 text-xs text-neutral-600 dark:text-neutral-400">
            <p>{DW.lead}</p>
            <p>{DW.kinds}</p>
          </div>
        ) : (
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            list={isRepo ? gitRepoDatalistId(source as "github" | "gitlab") : undefined}
            placeholder="https://… (docs page, site, or repo URL)"
            className="min-w-[16rem] flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          />
        )}
        {isRepo ? (
          <input
            value={gitRef}
            onChange={(e) => setGitRef(e.target.value)}
            placeholder="branch / tag / SHA (optional)"
            className="w-44 rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          />
        ) : null}
      </div>

      {isRepo ? (
        <div className="flex items-center">
          <GitConnectHint provider={source as "github" | "gitlab"} />
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <select
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          className="rounded-md border border-neutral-300 px-2 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-900"
        >
          <option value="">Topic (optional)…</option>
          {CONTENT_MATRIX_TOPICS.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>

        <div className="flex flex-1 flex-wrap items-center gap-1 rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700">
          {/* The cite tag has its own tick-box below; it is not shown twice. */}
          {tags.filter((t) => !(canCite && t === CITE_TAG)).map((t) => (
            <span
              key={t}
              className="flex items-center gap-1 rounded bg-neutral-100 px-2 py-0.5 text-xs dark:bg-neutral-800"
            >
              {t}
              <button
                type="button"
                onClick={() => setTags(tags.filter((x) => x !== t))}
                className="text-neutral-400 hover:text-neutral-700"
              >
                ×
              </button>
            </span>
          ))}
          <input
            value={tagDraft}
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === ",") {
                e.preventDefault();
                addTag(tagDraft);
              }
            }}
            onBlur={() => tagDraft && addTag(tagDraft)}
            placeholder={tags.some((t) => !(canCite && t === CITE_TAG)) ? "" : "custom tags (Enter)"}
            className="min-w-[8rem] flex-1 bg-transparent px-1 py-1 text-sm outline-none"
          />
        </div>

        {isDrive ? null : (
          <button
            type="submit"
            disabled={busy}
            className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-2 text-sm text-white disabled:opacity-50 dark:border-white dark:bg-white dark:text-neutral-900"
          >
            {busy ? "Ingesting…" : "Ingest"}
          </button>
        )}
      </div>
      {isDrive && drive ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {!drive.admin ? (
            <p className="text-neutral-600 dark:text-neutral-400">{DW.adminsOnly}</p>
          ) : drive.mine.length ? (
            <>
              {drive.mine.map((c) => (
                <DrivePicker
                  key={c.id}
                  connectionId={c.id}
                  mimeTypes={GOOGLE_FILE_TYPES}
                  label={drive.mine.length > 1 ? DW.pickFrom(c.label) : DW.pick}
                  disabled={busy}
                  onPicked={(files) => void addFromDrive(c.id, files[0]!.fileId)}
                  onError={(message) => setNote(message)}
                />
              ))}
              {busy ? <span className="text-neutral-500">{DW.adding}</span> : null}
            </>
          ) : (
            <p className="text-neutral-600 dark:text-neutral-400">
              {DW.connectOwnLead}{" "}
              <Link href="/admin/account/connections/browse" className="text-blue-700 underline dark:text-blue-300">
                {DW.connectOwnPage}
              </Link>
              .
            </p>
          )}
        </div>
      ) : null}
      {canCite ? (
        <div className="space-y-1 text-xs">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={cite} onChange={(e) => setCite(e.target.checked)} />
              Cite source
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={onePage} onChange={(e) => setOnePage(e.target.checked)} />
              This page only
            </label>
          </div>
          <p className="text-neutral-500">
            {cite
              ? "A study, report or data page your articles can cite, alongside what a web search finds. On someone else's site it is used as evidence only — never as what you say about yourself."
              : onePage
                ? "Reads the address above and nothing else on that site."
                : "Tick Cite source for a study, report or data page your articles can cite."}
          </p>
        </div>
      ) : null}
      {note ? <p className="text-xs text-amber-600 dark:text-amber-400">{note}</p> : null}
    </form>
  );
}
