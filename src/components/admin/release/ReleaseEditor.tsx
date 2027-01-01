"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Redo2, Undo2 } from "lucide-react";
import { Badge, Button } from "@/components/admin/connect/ui";
import { IconButton, Notice } from "@/components/admin/saving/parts";
import { useUndoKeys } from "@/components/admin/saving/undoKeys";
import { useVersionSaver, type Saved } from "@/components/admin/saving/versionSaver";
import { DraftSkills } from "@/components/admin/workspace/create/DraftSkills";
import { DRAFT_SKILLS_COPY } from "@/components/admin/workspace/create/draftSkillsWords";
import { adoptFromServer, canRedo, canUndo, recordChange, redo, startHistory, undo } from "@/components/sites/editor/undo";
import { checksOn } from "@/lib/pressReleases/checks";
import { asItStands, isKept } from "@/lib/pressReleases/edit";
import { whatIsMissing } from "@/lib/pressReleases/missing";
import { hasWords, releaseWordsOf, type Release, type ReleaseWords } from "@/lib/pressReleases/types";
import { RELEASE_COPY_WORDS, RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";
import type { PieceSkills } from "@/lib/types/brandSkill";
import type { PressContact } from "@/lib/types/pressDetails";
import { BeforeItGoesOut } from "./BeforeItGoesOut";
import { CopyRelease } from "./CopyRelease";
import { News } from "./News";
import { PressContactBox } from "./PressContactBox";
import { ReleaseFields, type Change } from "./ReleaseFields";
import { ReleaseHead } from "./ReleaseHead";

/** What's wrong with the last save, by the server's name for it. Anything else is worth trying again. */
const NOT_SAVED: Record<string, string> = { too_long: W.noRoom, too_big: W.noRoom, unreadable: W.unreadable, press_releases_disabled: W.off, not_included: W.off, not_found: W.notYours, not_a_release: W.notYours, unauthorized: W.notYours };
/** How a release is written again, for the line that names its skills. */
const SKILLS_SAID = { noted: DRAFT_SKILLS_COPY.noted(W.again), unread: DRAFT_SKILLS_COPY.unread(W.again) };
const RELEASE: Saved<ReleaseWords, Release> = { name: "release", isKept, leave: W.leave };

interface Answer {
  error?: string;
  release?: Release;
  warnings?: string[];
  skills?: PieceSkills | null;
}

/**
 * A press release, to write, check, approve and copy. It saves itself, and Undo takes back any
 * change made here, one the AI made too. What is missing, and what to look at, comes from the
 * words on the page as they are typed. Only an admin gets Approve, and the server says so too.
 */
export function ReleaseEditor({
  workspaceId,
  planId,
  nodeId,
  name,
  news: told,
  start,
  contact: named,
  admin,
  today,
  skills: used,
  ideasUnread,
}: {
  workspaceId: string;
  planId: string;
  /** Its piece in the workflow. */
  nodeId: string;
  /** The workflow's name. */
  name: string;
  /** What it is about, as somebody put it. */
  news: string;
  /** As it is stored, or one nobody has saved yet. A newer one comes when Vizzy has changed it from the chat beside this page. */
  start: Release;
  contact: PressContact | null;
  admin: boolean;
  /** The day it is for the brand, as 2027-02-03. */
  today: string;
  /** The brand's skills its last draft followed. */
  skills: PieceSkills | null;
  /** The brand's ideas couldn't be read for its last draft. */
  ideasUnread: boolean;
}) {
  const api = `/api/admin/workspace/${workspaceId}/content-plans/${planId}/release`;
  /** What the server keeps: its version, who approved it, who agreed to what, and the numbers to look at. */
  const [kept, setKept] = useState(start);
  const [history, setHistory] = useState(() => startHistory(releaseWordsOf(start)));
  // The latest, for two changes in one go.
  const latest = useRef(history);
  const words = history.present;
  const router = useRouter();
  // The drafts list was made before this release changed, and Back would show it as it was.
  const { saving, saver } = useVersionSaver(RELEASE, api, start.version, () => router.refresh(), setKept);

  const [open, setOpen] = useState(hasWords(start));
  const [news, setNews] = useState(told);
  const [contact, setContact] = useState(named);
  const [skills, setSkills] = useState(used);
  const [unread, setUnread] = useState(ideasUnread);
  const [busy, setBusy] = useState<"write" | "approve" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** What to say when the words on screen came from elsewhere, until they're changed here. */
  const [came, setCame] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);

  const release = asItStands(kept, words);
  const missing = whatIsMissing(release);

  function show(next: typeof history): void {
    latest.current = next;
    setHistory(next);
    setCame(null);
    setProblem(null);
  }
  /** Every change goes through here: on screen, into Undo, and to be saved. */
  const change: Change = (make, typing) => {
    const next = recordChange(latest.current, make(latest.current.present), Date.now(), typing ?? null);
    if (next === latest.current) return;
    show(next);
    saver.edited(next.present);
  };
  function step(kind: "undo" | "redo"): void {
    if (busy) return;
    const next = kind === "undo" ? undo(latest.current) : redo(latest.current);
    if (next === latest.current) return;
    show(next);
    saver.edited(next.present);
  }
  /** The server's own, as a step that Undo takes back. */
  function adopt(theirs: Release): void {
    setKept(theirs);
    show(adoptFromServer(latest.current, releaseWordsOf(theirs), Date.now(), () => false));
    setOpen(true);
  }
  /** Somebody else saved in between: go on from theirs, or put mine over it. */
  function keepMine(mine: boolean): void {
    const { theirs } = saving;
    saver.chosen();
    if (mine || !theirs) return saver.edited(latest.current.present);
    adopt(theirs);
    setCame(W.tookTheirs);
  }
  // The shell asks for this page again when Vizzy saves. With something here not saved yet, saving that finds Vizzy's, and the person says which one to keep.
  useEffect(() => {
    if (busy || !saver.adopt(start.version)) return;
    adopt(start);
    setSkills(used);
    setUnread(ideasUnread);
    setCame(W.newest);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a newer version, or the end of a press, can change the answer.
  }, [start, busy]);

  /** Sends one press, over what is saved, and answers with what came back. Null when there is nothing to go on with. */
  async function press(what: "write" | "approve", body: (version: number) => object, notDone: Record<string, string>): Promise<Answer | null> {
    setBusy(what);
    setProblem(null);
    const last = await saver.now();
    // What stopped the save is said already.
    if (last.status !== "saved") return setBusy(null), null;
    const res = await fetch(`${api}/${what}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body(last.version)) }).catch(() => null);
    const out = ((await res?.json().catch(() => null)) ?? {}) as Answer;
    setBusy(null);
    if (res?.ok && out.release) return out;
    if (out.error === "changed" && out.release) saver.somebodyElse(out.release);
    else setProblem(NOT_SAVED[out.error ?? ""] ?? notDone[out.error ?? "no_answer"] ?? notDone.other!);
    return null;
  }
  async function write(): Promise<void> {
    const out = await press("write", (base) => ({ base, news: news.trim() }), { no_answer: W.noAnswer, other: W.notWritten });
    if (!out) return;
    adopt(out.release!);
    saver.took(out.release!.version);
    setSkills(out.skills ?? null);
    setUnread(Boolean(out.warnings?.includes("ideas_unread")));
  }
  async function approve(approved: boolean): Promise<void> {
    const out = await press("approve", (version) => ({ version, approved }), { other: W.notApproved });
    if (out) setKept(out.release!);
  }

  const root = useRef<HTMLDivElement>(null);
  useUndoKeys(root, step);

  const again = (
    <News value={news} again={open} writing={busy === "write"} disabled={busy !== null} onChange={setNews} onWrite={() => void write()} onByHand={() => setOpen(true)} />
  );
  return (
    <div ref={root} className="space-y-4">
      <ReleaseHead workspaceId={workspaceId} name={name}>
        {open ? (
          <>
            <span role="status" className="py-2 text-xs text-neutral-500">
              {saving.status === "waiting" || saving.status === "saving" ? W.saving : saving.status !== "saved" ? "" : saving.version ? W.saved : W.notSavedYet}
            </span>
            <div className="flex">
              <IconButton of={Undo2} label={W.undo} disabled={busy !== null || !canUndo(history)} onClick={() => step("undo")} />
              <IconButton of={Redo2} label={W.redo} disabled={busy !== null || !canRedo(history)} onClick={() => step("redo")} />
            </div>
            <Button disabled={!hasWords(release)} onClick={() => setCopying(true)}>
              <Copy size={14} />
              {RELEASE_COPY_WORDS.open}
            </Button>
            {release.approved ? (
              <span className="flex items-center gap-2 py-1.5">
                <Badge tone="green">{W.approved}</Badge>
                {admin ? (
                  <button type="button" disabled={busy !== null} className="text-xs text-neutral-500 underline underline-offset-2 hover:text-neutral-800 disabled:opacity-50 dark:hover:text-neutral-200" onClick={() => void approve(false)}>
                    {W.takeBack}
                  </button>
                ) : null}
              </span>
            ) : admin ? (
              <Button tone="primary" disabled={busy !== null || missing.length > 0} title={missing.length ? W.approveWait : undefined} onClick={() => void approve(true)}>
                {W.approve}
              </Button>
            ) : (
              <span className="py-2 text-xs text-neutral-500">{W.onlyAdmin}</span>
            )}
          </>
        ) : null}
      </ReleaseHead>

      {saving.status === "conflict" ? (
        <Notice tone="err" text={W.changed}>
          <Button onClick={() => keepMine(false)}>{W.useTheirs}</Button>
          <Button onClick={() => keepMine(true)}>{W.keepMine}</Button>
        </Notice>
      ) : saving.status === "failed" ? (
        <Notice tone="err" text={NOT_SAVED[saving.why ?? ""] ?? W.notSaved}>
          <Button onClick={() => void saver.now()}>{W.tryAgain}</Button>
        </Notice>
      ) : problem ? (
        <Notice tone="err" text={problem} />
      ) : came ? (
        <Notice tone="info" text={came} />
      ) : release.approved ? (
        <Notice tone="info" text={W.approvedNote} />
      ) : null}

      {open ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div className="space-y-5 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
            {/* While the AI writes or an admin approves, the words stay as they were sent. */}
            <fieldset disabled={busy !== null} className="min-w-0">
              <ReleaseFields release={release} words={words} change={change} />
            </fieldset>
            <PressContactBox contact={contact} admin={admin} onChange={setContact} />
          </div>
          <div className="space-y-4 lg:sticky lg:top-4 lg:self-start">
            <BeforeItGoesOut
              missing={missing}
              checks={checksOn(release, { contact: contact !== null, today })}
              disabled={busy !== null}
              onRight={(number) => change((now) => ({ ...now, sure: [...now.sure, number] }))}
            />
            {again}
            {unread ? <p className="text-xs text-amber-800 dark:text-amber-300">{W.ideasUnread}</p> : null}
            <DraftSkills skills={skills} piece={{ workspaceId, planId, nodeId }} said={SKILLS_SAID} onNoted={setSkills} />
          </div>
        </div>
      ) : (
        again
      )}
      {copying ? <CopyRelease release={release} contact={contact} onClose={() => setCopying(false)} /> : null}
    </div>
  );
}
