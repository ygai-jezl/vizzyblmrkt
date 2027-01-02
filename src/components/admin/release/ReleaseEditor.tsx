"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Redo2, Undo2 } from "lucide-react";
import { Badge, Button } from "@/components/admin/connect/ui";
import { useAskToStay } from "@/components/admin/saving/leaving";
import { IconButton, Notice } from "@/components/admin/saving/parts";
import { useUndoKeys } from "@/components/admin/saving/undoKeys";
import { useVersionSaver, type Saved } from "@/components/admin/saving/versionSaver";
import { DraftSkills } from "@/components/admin/workspace/create/DraftSkills";
import { DRAFT_SKILLS_COPY } from "@/components/admin/workspace/create/draftSkillsWords";
import { adoptFromServer, canRedo, canUndo, recordChange, redo, startHistory, undo, type History } from "@/components/sites/editor/undo";
import { checksOn } from "@/lib/pressReleases/checks";
import { asItStands, isKept, withoutOldTicks } from "@/lib/pressReleases/edit";
import { PRESS_RELEASE } from "@/lib/pressReleases/kind";
import { whatIsMissing } from "@/lib/pressReleases/missing";
import { hasWords, releaseWordsOf, type Release, type ReleaseWords } from "@/lib/pressReleases/types";
import { RELEASE_COPY_WORDS, RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";
import type { PieceSkills } from "@/lib/types/brandSkill";
import type { PressContact } from "@/lib/types/pressDetails";
import { BeforeItGoesOut } from "./BeforeItGoesOut";
import { CopyRelease } from "./CopyRelease";
import { AT, useGoOn } from "./keyboard";
import { News } from "./News";
import { PressContactBox, usePressContact } from "./PressContactBox";
import { fieldId, ReleaseFields, type Change } from "./ReleaseFields";
import { ReleaseHead } from "./ReleaseHead";

/** What's wrong with the last save, by the server's name for it. Anything else is worth trying again. */
const NOT_SAVED: Record<string, string> = { too_long: W.noRoom, too_big: W.noRoom, unreadable: W.unreadable, press_releases_disabled: W.off, not_included: W.off, not_found: W.notYours, not_a_release: W.notYours, unauthorized: W.notYours };
/** How a release is written again, for the line that names its skills. */
const SKILLS_SAID = { noted: DRAFT_SKILLS_COPY.noted(W.again), unread: DRAFT_SKILLS_COPY.unread(W.again) };
const RELEASE: Saved<ReleaseWords, Release> = { name: "release", isKept, leave: W.leave };

interface Answer {
  error?: string;
  release?: Release;
  news?: string;
  warnings?: string[];
  skills?: PieceSkills | null;
}
/** What a release was last written from, as the server has it. */
interface From {
  news: string;
  /** The brand's skills its last draft followed. */
  skills: PieceSkills | null;
  /** The brand's ideas couldn't be read for it. */
  ideasUnread: boolean;
}
/** What the release's API says. Empty when no answer came. */
async function answerTo(url: string, method: "GET" | "POST", body?: object): Promise<Answer> {
  const res = await fetch(url, { method, cache: "no-store", ...(body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}) }).catch(() => null);
  return ((await res?.json().catch(() => null)) as Answer | null) ?? {};
}

const isSame = (a: ReleaseWords, b: ReleaseWords): boolean => JSON.stringify(a) === JSON.stringify(b);
/** All that is typed in it. A paragraph or a quote that is still empty is nothing yet. */
const typedIn = ({ headline, place, date, opening, about, blocks }: ReleaseWords): string =>
  [headline, place, date, opening, about, ...blocks.flatMap((b) => (b.kind === "quote" ? [b.words, b.person, b.role] : b.text))].filter(Boolean).join("\n");
const everyStep = ({ past, present, future, ...rest }: History<ReleaseWords>, make: (words: ReleaseWords) => ReleaseWords): History<ReleaseWords> => ({ ...rest, past: past.map(make), present: make(present), future: future.map(make) });

/**
 * A press release, to write, check, approve and copy. It is changed where it is read, it saves
 * itself, and Undo takes back any change made here, one the AI made too. What is missing, and what
 * to look at, comes from the words on the page as they are typed. Only an admin gets Approve, and
 * the server says so too.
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
  /** What the server keeps: its version, who approved it and who agreed to what. */
  const [kept, setKept] = useState(start);
  const [history, setHistory] = useState(() => startHistory(releaseWordsOf(start)));
  // The latest of both, for two changes in one go and for what goes on once an answer comes.
  const latest = useRef(history);
  const lastKept = useRef(start);
  const words = history.present;
  const router = useRouter();
  /** The approval this page knows of. Nothing here goes over a newer one without asking. */
  const seen = () => ({ approved: lastKept.current.approved?.at ?? null });
  // The drafts list was made before this release changed, and Back would show it as it was.
  const { saving, saver } = useVersionSaver({ ...RELEASE, also: seen }, api, start.version, () => router.refresh(), keep);

  const [open, setOpen] = useState(hasWords(start));
  const [from, setFrom] = useState<From>({ news: told, skills: used, ideasUnread });
  /** The news in its box. It is kept once something is written from it. */
  const [news, setNews] = useState(told);
  const [contact, setContact] = usePressContact(named);
  const [busy, setBusy] = useState<"write" | "approve" | "look" | null>(null);
  /** What went wrong with a press. `look`: no answer came, so they can look again at what came of it. */
  const [problem, setProblem] = useState<{ say: string; look?: () => void } | null>(null);
  /** What to say when the words on screen came from elsewhere, until they're changed here. */
  const [came, setCame] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const goOn = useGoOn(busy !== null);

  const release = asItStands(kept, words);
  const missing = whatIsMissing(release);
  // What the AI writes goes over these words, and nobody who has left by then can take it back.
  const over = busy === "write" && hasWords(release);
  const unkept = busy !== "write" && Boolean(news.trim()) && news.trim() !== from.news.trim();
  useAskToStay(over || unkept, over ? W.leaveWriting : unkept ? W.leaveNews : null);

  function keep(now: Release): void {
    lastKept.current = now;
    setKept(now);
  }
  function show(next: typeof history): void {
    latest.current = next;
    setHistory(next);
    setCame(null);
    setProblem(null);
  }
  /** Every change goes through here: on screen, into Undo, and to be saved. */
  const change: Change = (make, typing) => {
    if (busy) return;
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
  /**
   * What is kept is theirs now. A tick they have taken away since is gone from mine, and from every step
   * Undo goes back to. `sent`: saves of mine that never got an answer, and may have been kept in between.
   */
  function goOnFrom(theirs: Release, sent: readonly ReleaseWords[] = []): void {
    const was = [lastKept.current, ...sent];
    keep(theirs);
    show(everyStep(latest.current, (mine) => withoutOldTicks(mine, was, theirs)));
  }
  /** The steps here with anything written in them, or typed. An About was there from the start, so it only counts once somebody has changed it. */
  function mySteps(): ReleaseWords[] {
    const steps = [...latest.current.past, latest.current.present];
    const atFirst = typedIn(steps[0]!);
    return steps.filter((step) => hasWords(asItStands(lastKept.current, step)) || typedIn(step) !== atFirst);
  }
  const hasMine = () => mySteps().length > 0;
  /** The server's own, as a step that Undo takes back: to what was written here, and never to an empty page, which would be saved in place of theirs. */
  function adopt(theirs: Release, say: string): void {
    goOnFrom(theirs);
    const mine = mySteps();
    const present = mine.pop();
    show(present ? adoptFromServer({ ...latest.current, past: mine, present }, releaseWordsOf(theirs), Date.now(), isSame) : startHistory(releaseWordsOf(theirs)));
    setOpen(true);
    setCame(say);
  }
  /** A newer one that came by itself: Vizzy's, or what the AI wrote when its answer was lost. */
  const adoptNewest = (now: Release) => adopt(now, hasMine() ? W.newest : W.written);
  /** Somebody else's in place of mine. The news it was written from comes with the page, asked for again. */
  function adoptTheirs(theirs: Release, say: string): void {
    adopt(theirs, say);
    router.refresh();
  }
  /** Somebody else saved in between: go on from theirs, or put mine over it. */
  function keepMine(mine: boolean): void {
    const { theirs } = saving;
    goOn(AT.words);
    const sent = saver.chosen();
    if (theirs) goOnFrom(theirs, sent);
    if (theirs && !mine) return adoptTheirs(theirs, hasMine() ? W.tookTheirs : W.already);
    saver.edited(latest.current.present);
  }
  // The shell asks for this page again when Vizzy saves. With something here not saved yet, saving that finds Vizzy's, and the person says which one to keep.
  useEffect(() => {
    if (!busy && saver.adopt(start.version)) adoptNewest(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a newer version, or the end of a press or a choice, can change the answer.
  }, [start, busy, saving.status]);
  // An approval is no newer version. One given or taken back elsewhere comes with the page too. With something here not saved yet, saving that finds it.
  useEffect(() => {
    if (saving.status === "saved" && start.version === saving.version && start.approved?.at !== lastKept.current.approved?.at) approvedOrNot(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a page asked for again brings one. After a press here, the page from before it is the older one.
  }, [start]);

  /** What it was last written from is this now. News typed here since stays in its box. */
  function wroteFrom(now: From): void {
    setNews((mine) => (mine === from.news ? now.news : mine));
    setFrom(now);
  }
  useEffect(() => {
    wroteFrom({ news: told, skills: used, ideasUnread });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the page, asked for again, can change it.
  }, [told, used, ideasUnread]);

  /** Another release came in before a press. Everything here is saved, so nobody has to choose: theirs takes its place, and Undo brings mine back. */
  function cameFirst(what: "write" | "approve", theirs: Release): void {
    saver.took(theirs.version);
    const isMine = isKept(latest.current.present, theirs);
    adoptTheirs(theirs, what === "approve" ? W.newest : !hasMine() ? W.already : isMine && theirs.approved ? W.approvedFirst : W.changedFirst);
  }
  /** Sends one press, over what is saved. No `release` in what comes back: no answer did. Null: there is nothing to go on with, and the page says why. */
  async function press(what: "write" | "approve", body: (version: number) => object, notDone: string): Promise<Answer | null> {
    setBusy(what);
    setProblem(null);
    const last = await saver.now();
    // What stopped the save is said already.
    if (last.status !== "saved") return setBusy(null), null;
    const out = await answerTo(`${api}/${what}`, "POST", body(last.version));
    setBusy(null);
    if (!out.error) return out;
    if (out.error === "changed" && out.release) cameFirst(what, out.release);
    else setProblem({ say: NOT_SAVED[out.error] ?? notDone });
    return null;
  }
  const fromOf = ({ news: about = from.news, skills = null, warnings = [] }: Answer): From => ({ news: about, skills, ideasUnread: warnings.includes("ideas_unread") });
  async function write(): Promise<void> {
    goOn(...(open ? [] : [AT.words]), AT.write);
    const out = await press("write", (base) => ({ base, ...seen(), news: news.trim() }), W.notWritten);
    if (!out) return;
    if (!out.release) return look();
    saver.took(out.release.version);
    adopt(out.release, W.written);
    wroteFrom(fromOf(out));
  }
  async function approve(approved: boolean): Promise<void> {
    goOn(AT.takeBack, AT.approve);
    const out = await press("approve", (version) => ({ version, approved }), W.notApproved);
    if (!out) return;
    if (!out.release) return look({ approved });
    pressed(out.release);
  }
  /** What was said about the release before is over. */
  function approvedOrNot(now: Release): void {
    keep(now);
    setCame(null);
    setProblem(null);
  }
  function pressed(now: Release): void {
    approvedOrNot(now);
    // Review and the drafts list were made before this.
    router.refresh();
  }
  /** No answer came to a press, so only the server knows what came of it. `approved`: what an admin pressed. */
  async function look({ approved, again = false }: { approved?: boolean; again?: boolean } = {}): Promise<void> {
    if (again) goOn(AT.look, AT.words);
    setBusy("look");
    const out = await answerTo(api, "GET");
    setBusy(null);
    const now = out.release;
    if (now && saver.adopt(now.version)) return adoptNewest(now), wroteFrom(fromOf(out));
    if (now && approved !== undefined) {
      pressed(now);
      return setProblem(Boolean(now.approved) === approved ? null : { say: W.notApproved });
    }
    setProblem({ say: NOT_SAVED[out.error ?? ""] ?? (now && again ? W.notYet : W.noAnswer), look: () => void look({ approved, again: true }) });
  }

  const root = useRef<HTMLDivElement>(null);
  useUndoKeys(root, step);

  const again = (
    <News value={news} again={open} writing={busy === "write"} disabled={busy !== null} onChange={setNews} onWrite={() => void write()} onByHand={() => (goOn(fieldId({ part: "headline" })), setOpen(true))} />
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
                  <button id={AT.takeBack} type="button" disabled={busy !== null} className="text-xs text-neutral-500 underline underline-offset-2 hover:text-neutral-800 disabled:opacity-50 dark:hover:text-neutral-200" onClick={() => void approve(false)}>
                    {W.takeBack}
                  </button>
                ) : null}
              </span>
            ) : admin ? (
              <Button id={AT.approve} tone="primary" disabled={busy !== null || missing.length > 0} title={missing.length ? W.approveWait : undefined} onClick={() => void approve(true)}>
                {W.approve}
              </Button>
            ) : (
              <span className="py-2 text-xs text-neutral-500">{W.onlyAdmin}</span>
            )}
          </>
        ) : null}
      </ReleaseHead>

      {saving.status === "conflict" ? (
        <Notice tone="err" text={saving.theirs?.approved ? W.approvedWhile : W.changed}>
          <Button onClick={() => keepMine(false)}>{W.useTheirs}</Button>
          {/* Nothing written here never takes the place of something. */}
          {hasWords(release) ? <Button onClick={() => keepMine(true)}>{W.keepMine}</Button> : null}
        </Notice>
      ) : saving.status === "failed" ? (
        <Notice tone="err" text={NOT_SAVED[saving.why ?? ""] ?? W.notSaved}>
          <Button onClick={() => (goOn(AT.words), void saver.now())}>{W.tryAgain}</Button>
        </Notice>
      ) : problem ? (
        <Notice tone="err" text={problem.say}>
          {problem.look ? (
            <Button id={AT.look} disabled={busy !== null} onClick={problem.look}>
              {W.lookAgain}
            </Button>
          ) : null}
        </Notice>
      ) : came ? (
        <Notice tone="info" text={came} />
      ) : release.approved ? (
        <Notice tone="info" text={W.approvedNote} />
      ) : null}

      {open ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <div id={AT.words} tabIndex={-1} role="group" aria-label={PRESS_RELEASE} className="space-y-4 rounded-lg border border-neutral-200 p-4 outline-none dark:border-neutral-800">
            <p className="text-xs text-neutral-500 dark:text-neutral-400">{W.inPlace}</p>
            {/* While the AI writes or an admin approves, the words stay as they were sent. */}
            <fieldset disabled={busy !== null} className="min-w-0">
              <ReleaseFields release={release} words={words} still={busy !== null} change={change} />
            </fieldset>
            <PressContactBox workspaceId={workspaceId} contact={contact} admin={admin} onChange={setContact} />
          </div>
          <div className="space-y-4 lg:sticky lg:top-4 lg:self-start">
            <BeforeItGoesOut
              missing={missing}
              checks={checksOn(release, { contact: contact !== null, today })}
              disabled={busy !== null}
              onRight={(number) => change((now) => ({ ...now, unsure: now.unsure?.filter((n) => n !== number) }))}
            />
            {again}
            {from.ideasUnread ? <p className="text-xs text-amber-800 dark:text-amber-300">{W.ideasUnread}</p> : null}
            <DraftSkills skills={from.skills} piece={{ workspaceId, planId, nodeId }} said={SKILLS_SAID} onNoted={(skills) => setFrom((was) => ({ ...was, skills }))} />
          </div>
        </div>
      ) : (
        again
      )}
      {copying ? <CopyRelease release={release} contact={contact} onClose={() => setCopying(false)} /> : null}
    </div>
  );
}
