"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useShell } from "@/components/admin/nav/ShellProvider";
import { ScreenDraftSkills } from "@/components/admin/workspace/create/DraftSkills";
import { usePersonRefresh } from "@/components/admin/audience/personRefresh";
import { day } from "@/components/admin/people/format";
import type { IntroContext } from "@/lib/raise/said/introContext";
import { RAISE_INTRO_KEEP, type RaiseIntroDraft, type RaiseIntroSent } from "@/lib/types/contact";
import { namesFirm } from "@/lib/raise/said/firmWords";
import { hasWords, messageSummary, sentViews, toThem, wentBy, type SentMessageView } from "@/lib/raise/said/messageView";
import { deckBeside } from "@/lib/raise/said/introDecks";
import { checkNumbers } from "@/lib/raise/said/oldNumbers";
import { LINKEDIN_NOTE_MAX, gmailComposeUrl, gmailSearchUrl, mailtoUrl, withPrivacy } from "@/lib/raise/said/links";
import { FOLLOW_UP_NEWS_MAX, INTRO_WORDS as W, saidMessage } from "@/lib/raise/said/words";
import { introPanelLine } from "@/lib/loops/introWords";
import type { IntroScope } from "@/lib/loops/registry";
import type { PieceSkills } from "@/lib/types/brandSkill";
import { RAISE_KIT_HREF } from "@/lib/raise/docs/paths";

/**
 * The Intro panel on an investor's page (RAISE_REASONS_ENABLED, screen 1): pick a deck (this fund's
 * first, or make one for them), send by email or LinkedIn (LinkedIn only people are never emailed),
 * draft it with Vizzy, then open it in Gmail or the mail app, or copy it and open their profile.
 * YouGrow never sends it. I sent it records Stage, Last touch and Deck sent (with no deck, Stage and
 * Last touch only). With RAISE_INTRO_KEEP_ENABLED (`initial.keep`) the draft is saved on the person's
 * record a moment after each change, one save at a time, and once more when the page is left, so a
 * reload brings it back; I sent it keeps the words sent and lists them under Sent. With
 * RAISE_MESSAGE_HISTORY_ENABLED (`initial.history`) every I sent it is kept, with the channel even
 * when there is no draft, and the list names their first message and each follow-up. With
 * RAISE_STALE_INTROS_ENABLED the panel names each figure a kept draft still says that its deck has
 * changed since, until the words change. With RAISE_FOLLOWUP_DRAFTS_ENABLED (`initial.followUps`) and a
 * message to them kept, it drafts a follow-up instead of another intro, with a box for any news. With RAISE_INTRO_LEARNING_ENABLED a fresh draft in Vizzy's
 * words says whether it followed what Vizzy learned from the team's intro edits, or was held back to
 * check that learning helps. With BRAND_SKILLS_WRITERS_ENABLED an intro names the brand's skills it
 * followed, and one that isn't for this person is left out of the next. Admins only.
 */

type Channel = "email" | "linkedin";
interface Draft {
  subject: string;
  body: string;
  privacyLine: string | null;
  to: string | null;
  profile: string | null;
  warm: string | null;
  drafted: boolean;
  /** Written as a follow-up to messages already sent. */
  followUp?: boolean;
  /** The kept draft's id, which each save names; null when it isn't kept. */
  id: string | null;
  /** The deck it was written with (a kept draft: the one it opened beside), until another is picked. */
  deck: string | null;
  /** Intro learning: whether this fresh draft followed the channel's learned rules (absent on a kept draft). */
  learned?: { scope: IntroScope; arm: "learned" | "holdback" | "none"; rules: number };
  /** The brand's skills its words followed; absent when none fitted. */
  skills?: PieceSkills;
  /** The skills of a draft that failed a check, when these are the plain words in its place. */
  stopped?: string[];
}

/** How long typing pauses before the draft is saved. */
const SAVE_AFTER_MS = 1200;
const DRAFT_PATH = "/api/admin/raise/said/intro/draft";

const BUTTON = "rounded-md border border-neutral-300 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-neutral-700";
const PRIMARY = "rounded-md border border-blue-700 bg-blue-700 px-3 py-1.5 text-sm text-white disabled:opacity-50";

async function post<T>(path: string, body: unknown, method: "POST" | "PUT" = "POST"): Promise<{ ok: boolean; data: T & { error?: string } }> {
  try {
    const res = await fetch(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { ok: res.ok, data: (await res.json().catch(() => ({}))) as T & { error?: string } };
  } catch {
    return { ok: false, data: { error: "network" } as T & { error?: string } };
  }
}

/** A kept draft as the panel shows it; null when it is written to them and its channel can't be used any more. */
function fromKept(k: Omit<RaiseIntroDraft, "made"> | null, c: IntroContext, can: (ch: Channel) => boolean): Draft | null {
  if (!k) return null;
  // Who it was written to, whatever Route in says now. One kept before that was recorded goes by Route in,
  // unless it has the privacy line, which only they get.
  const warm = k.warm === undefined ? (k.privacyLine ? null : c.routeIn) : k.warm;
  if (!warm && !can(k.channel)) return null;
  return {
    subject: k.subject,
    body: k.body,
    privacyLine: k.privacyLine,
    to: k.channel === "email" && !warm ? c.email : null,
    profile: k.channel === "linkedin" && !warm ? c.profile : null,
    warm,
    drafted: k.drafted || k.offered === null,
    followUp: !!k.followUp,
    id: k.id,
    deck: deckBeside(c.decks, c.company?.name || c.firm, k.numbersFrom?.docId)?.id ?? null,
    ...(k.skills ? { skills: k.skills } : {}),
  };
}

/** Route in as the intro writer reads it. */
const asRead = (routeIn: string | null) => (routeIn ?? "").slice(0, RAISE_INTRO_KEEP.warm);

type Save = null | "saving" | "saved" | "failed" | "replaced" | "unkept";
type SaveBody = { personId: string; draftId: string; rev: number; channel: Channel; subject: string; body: string; privacyLine: string | null };

const SAVE_WORDS: Record<Exclude<Save, null>, string> = { saving: W.saving, saved: W.saved, failed: W.notSaved, replaced: W.draftReplaced, unkept: W.draftNotKept };
const SAVE_PROBLEM: ReadonlySet<Save> = new Set<Save>(["failed", "replaced", "unkept"]);

export function IntroPanel({ initial }: { initial: IntroContext }) {
  const shell = useShell();
  const router = useRouter();
  // I sent it changes Stage, Last touch and Deck sent: the page's Fields and timeline read them again.
  const refresh = usePersonRefresh();
  // The page reads `initial` again when a field is saved, so a changed Firm shows here at once, beside
  // the decks this tab made.
  const [made, setMade] = useState<IntroContext["decks"]>([]);
  const [deckSent, setDeckSent] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const decks = [...made.filter((m) => !initial.decks.some((d) => d.id === m.id)), ...initial.decks];
  const ctx = { ...initial, decks, canMakeDeck: initial.canMakeDeck && decks.length < 20, deckSent: deckSent ?? initial.deckSent };
  // A warm intro goes to whoever Route in names, by either channel, whatever the investor's own details.
  const warm = !!initial.routeIn;
  const can = (c: Channel) => warm || (c === "email" ? !!initial.email : !!initial.profile);
  const kept = fromKept(initial.draft, initial, can);
  // A follow-up starts where the last message to them went, when that was LinkedIn.
  const lastOnLinkedIn = initial.followUps && !warm && !!initial.profile && toThem(initial.sent, initial.firstName)[0]?.channel === "linkedin";
  const [channel, setChannel] = useState<Channel>(kept && initial.draft ? initial.draft.channel : (initial.email && !lastOnLinkedIn) || warm ? "email" : "linkedin");
  // As their kept draft had it. A note to an introducer never has the line, so it says nothing about the next one to them.
  const [privacy, setPrivacy] = useState(kept && initial.draft?.warm === null ? initial.draft.privacyLine !== null : (initial.fromPaste && !(initial.followUps && initial.sent.some((s) => s.privacyLine))) || !!initial.draft?.privacyLine);
  const [draft, setDraft] = useState<Draft | null>(kept);
  const [sent, setSent] = useState<SentMessageView[]>(initial.sent);
  // Messages to a person: whether the oldest is their first message (the server says after each send).
  const [complete, setComplete] = useState(initial.complete);
  const [save, setSave] = useState<Save>(kept?.id ? "saved" : null);
  // Follow-ups: what the admin typed as new, and whether they asked for a new intro instead.
  const [news, setNews] = useState("");
  const [asIntro, setAsIntro] = useState(false);
  // Skills someone said aren't for this person: those kept with their draft, and any said here since.
  const [notSkills, setNotSkills] = useState<string[]>(kept?.skills?.not ?? []);
  // Keeping intros: the newest words not yet saved, the timer that saves them, and the saves in order.
  const pending = useRef<SaveBody | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());
  // Each save's count, higher than the last (a reload starts above the old ones), so the server drops a late older save.
  const rev = useRef(initial.draft?.rev ?? 0);
  // Set before anything waits, so a second click can't start the same thing twice.
  const acting = useRef(false);
  const [busy, setBusy] = useState<null | "draft" | "copy" | "sent">(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const fund = ctx.company?.name || ctx.firm;
  const isTheirs = (d: IntroContext["decks"][number]) => !!fund && d.fund?.toLowerCase() === fund.toLowerCase();
  const hasFundDeck = decks.some(isTheirs);
  // Shown, and recorded by I sent it: the deck the draft on screen was written with, else the one picked,
  // else the best for their Firm. A new draft starts from it too, unless it was made for another fund.
  const best = decks.find((d) => d.id === picked) ?? decks[0] ?? null;
  const itsDeck = decks.find((d) => d.id === draft?.deck);
  const deck = itsDeck ?? best;
  const startFrom = itsDeck && (!itsDeck.fund || isTheirs(itsDeck)) ? itsDeck : best;
  const full = draft ? withPrivacy(draft.body, draft.privacyLine) : "";
  // Once a message went to them, the next is a follow-up. Not while Route in names someone: nothing says who one kept before this went to.
  const theirs = toThem(sent, initial.firstName);
  const canFollow = initial.followUps && !warm && theirs.length > 0;
  const following = canFollow && !asIntro;
  // A follow-up on LinkedIn is a message, not a connection note, once something went to them there.
  const asMessage = !!draft?.followUp && wentBy(theirs, "linkedin");
  // One by email is best sent as a reply, once an email went.
  const asReply = !!draft?.followUp && !!draft.to && wentBy(theirs, "email");
  // Route in changed after this draft, so a new one would be written to someone else.
  const otherReader = !!draft && asRead(draft.warm) !== asRead(initial.routeIn);
  const namesOther = !!draft && !!ctx.otherCompany && namesFirm(`${draft.subject}\n${draft.body}`, ctx.otherCompany.named);
  // The figures this draft still says that its deck has changed since: the deck on screen when its numbers
  // were read with the page, else the one the draft was written from, named when it isn't on screen. One just
  // drafted has none: `initial` holds the draft the page was read with, and its decks as they were then.
  const from = draft?.id && draft.id === initial.draft?.id ? initial.draft.numbersFrom : undefined;
  const now = initial.deckNow;
  const numbers = draft && from && now ? checkNumbers(draft, from.numbers, now.from, now.beside && now.beside.id === deck?.id ? now.beside.numbers : undefined) : null;
  const itsSource = from && from.docId !== deck?.id ? (decks.find((d) => d.id === from.docId)?.title ?? null) : null;

  function pickDeck(id: string | null) {
    setPicked(id);
    setDraft((d) => d && { ...d, deck: null });
  }

  /** Save the newest words now, after any save still on its way, so they arrive in order. */
  function flush(): Promise<void> {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    chain.current = chain.current.then(async () => {
      const body = pending.current;
      if (!body) return;
      pending.current = null;
      setSave("saving");
      const r = await post<{ at?: string; older?: boolean }>(DRAFT_PATH, body, "PUT");
      // Newer words are waiting: their save says how it went. Older: newer words were saved elsewhere.
      if (!pending.current) setSave(r.ok && !r.data.older ? "saved" : r.data.older || r.data.error === "draft_replaced" ? "replaced" : "failed");
    });
    return chain.current;
  }

  /** Forget words not yet saved, once a new draft or I sent it has replaced the draft they were for. */
  function dropPending() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    pending.current = null;
  }

  function edit(next: Draft) {
    setDraft(next);
    if (!initial.keep || !next.id) return;
    rev.current = Math.max(rev.current + 1, Date.now());
    pending.current = { personId: ctx.personId, draftId: next.id, rev: rev.current, channel, subject: channel === "email" ? next.subject : "", body: next.body, privacyLine: next.privacyLine };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), SAVE_AFTER_MS);
  }

  // Leaving the page (or this panel) saves what is waiting, with keepalive so it outlives the page.
  useEffect(() => {
    if (!initial.keep) return;
    const leave = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const body = pending.current;
      if (!body) return;
      pending.current = null;
      void fetch(DRAFT_PATH, { method: "PUT", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [initial.keep]);

  async function makeDraft() {
    if (acting.current) return;
    acting.current = true;
    setBusy("draft");
    setNote(null);
    // Words still waiting are saved first: a draft that fails to come keeps them.
    await flush();
    const r = await post<Omit<Draft, "id" | "deck"> & { kept?: boolean; draftId?: string | null }>("/api/admin/raise/said/intro", { personId: ctx.personId, channel, privacy, ...(startFrom ? { docId: startFrom.id } : {}), ...(following ? { followUp: true, news: news.trim() } : notSkills.length ? { notSkills } : {}) });
    acting.current = false;
    setBusy(null);
    if (r.ok) {
      dropPending();
      setDraft({ ...r.data, id: r.data.draftId ?? null, deck: startFrom?.id ?? null });
      // Route in changed somewhere else since this page was read: read it again, or the panel says who the draft is to
      // wrongly. Not `refresh`: that redraws the page, and a field someone is typing in would lose their words.
      if (asRead(r.data.warm) !== asRead(initial.routeIn)) router.refresh();
      // Drafting kept these words on their record, or says it couldn't (they live in this tab only).
      setSave(initial.keep ? (r.data.kept === false ? "unkept" : "saved") : null);
    } else setNote({ tone: "error", text: saidMessage(r.data.error) });
  }

  async function makeFundDeck() {
    if (!startFrom || !fund) return;
    setBusy("copy");
    setNote(null);
    const r = await post<{ doc?: { id: string; title: string; version: number } }>(`/api/admin/raise/docs/${encodeURIComponent(startFrom.id)}/copy`, { fund, ...(ctx.company ? { companyId: ctx.company.id } : {}) });
    setBusy(null);
    if (r.ok && r.data.doc) {
      const d = r.data.doc;
      setMade([{ id: d.id, title: d.title, version: d.version, fund }, ...made]);
      // First in the list while they're at this fund. A pick would outlast their move to another.
      pickDeck(null);
      setNote({ tone: "ok", text: W.madeForFund(fund) });
    } else setNote({ tone: "error", text: saidMessage(r.data.error) });
  }

  async function copy() {
    try {
      // A reply already has its subject.
      await navigator.clipboard.writeText(channel === "email" && draft?.subject && !asReply ? `${draft.subject}\n\n${full}` : full);
      setNote({ tone: "ok", text: W.copied });
      // What was copied is what is kept.
      if (initial.keep) void flush();
    } catch {
      setNote({ tone: "error", text: saidMessage(undefined) });
    }
  }

  async function sentIt() {
    if (acting.current) return;
    acting.current = true;
    setBusy("sent");
    setNote(null);
    // Words still waiting are saved first, so they are kept if I sent it fails; the server refuses any
    // save for this draft once I sent it has cleared it.
    await flush();
    // Messages to a person: how it went is kept even with no draft on the panel.
    const words =
      initial.keep && draft
        ? { channel, subject: channel === "email" ? draft.subject : "", body: draft.body, privacyLine: draft.privacyLine, ...(draft.id ? { draftId: draft.id } : {}) }
        : initial.history
          ? { channel }
          : {};
    // No version: the server records the deck as it is now, also when Vizzy tuned it after this page loaded.
    const r = await post<{ stage?: string | null; deckSent?: string | null; kept?: boolean; intro?: RaiseIntroSent | SentMessageView | null; complete?: boolean | null; since?: string | null }>("/api/admin/raise/said/sent", {
      personId: ctx.personId,
      ...(deck ? { docId: deck.id } : {}),
      ...words,
    });
    acting.current = false;
    setBusy(null);
    if (r.ok) {
      if (r.data.deckSent) setDeckSent(r.data.deckSent);
      const said = W.sent(r.data.stage ?? null, !!deck);
      if (r.data.intro) {
        const intro = r.data.intro;
        dropPending();
        // Whole only where this panel holds their first message: a whole history starts at it, so the
        // oldest here must be from that moment. A list loaded before someone else's send, or before
        // a join brought older messages, marks none until a reload.
        const list = [intro, ...sent];
        const whole = initial.history && !!r.data.complete && !!r.data.since && list[list.length - 1]!.at === r.data.since;
        if (initial.history) setComplete(whole);
        setSent(sentViews(list, whole));
        // The next one to them is a follow-up: with its own news, and without a line they have had.
        setNews("");
        setAsIntro(false);
        if (initial.followUps && list.some((m) => m.privacyLine)) setPrivacy(false);
        // The server cleared the draft when words went, or when the send named it.
        if (draft && (!initial.history || hasWords(intro) || draft.id)) {
          setDraft(null);
          setSave(null);
        }
      }
      setNote(r.data.kept === false ? { tone: "error", text: `${said} ${W.notKept}` } : { tone: "ok", text: said });
      refresh?.();
    } else setNote({ tone: "error", text: saidMessage(r.data.error) });
  }

  const count = full.length;
  // Messages to a person: their first message and the follow-ups since, or since when they were kept.
  // With follow-ups on, a note that asked someone else for the intro is neither.
  const counted = initial.followUps ? theirs : sent;
  const summary = initial.history ? messageSummary(counted, complete) : null;
  const orderOf = (s: SentMessageView) => (!counted.includes(s) ? null : s === counted[counted.length - 1] ? W.firstMessage : W.followUp);
  return (
    <section id="intro" aria-labelledby="intro-h" className="space-y-3 rounded-md border border-neutral-200 p-4 dark:border-neutral-800">
      <h2 id="intro-h" className="text-sm font-semibold">
        {W.title}
      </h2>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="w-16 text-xs text-neutral-500">{W.deck}</span>
        {ctx.decks.length ? (
          <select aria-label={W.deck} value={deck?.id ?? ""} disabled={busy !== null} onChange={(e) => pickDeck(e.target.value)} className="rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950">
            {ctx.decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title} · v{d.version}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-neutral-500">{W.noDeck}</span>
        )}
        {fund && !hasFundDeck && startFrom && ctx.canMakeDeck ? (
          <button type="button" className="text-blue-700 underline disabled:opacity-50 dark:text-blue-300" disabled={busy !== null} onClick={() => void makeFundDeck()}>
            {W.makeForFund}
          </button>
        ) : null}
      </div>
      {ctx.firm && ctx.otherCompany ? <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.otherCompany(ctx.firm, ctx.otherCompany.shown)}</p> : null}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="w-16 text-xs text-neutral-500">{W.sendBy}</span>
        <div role="radiogroup" aria-label={W.sendBy} className="inline-flex overflow-hidden rounded-md border border-neutral-300 dark:border-neutral-700">
          {(["email", "linkedin"] as const).map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={channel === c}
              aria-disabled={!can(c) || busy !== null}
              disabled={!can(c) || busy !== null}
              onClick={() => {
                // The words on this channel stay its kept draft, as last typed.
                if (initial.keep) void flush();
                setChannel(c);
                setDraft(null);
                setSave(null);
              }}
              className={`px-3 py-1 disabled:opacity-40 ${channel === c ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" : ""}`}
            >
              {c === "email" ? W.email : W.linkedin}
            </button>
          ))}
        </div>
        {warm ? (
          otherReader ? null : <span className="text-xs text-neutral-500">{W.warm(initial.routeIn!)}</span>
        ) : !ctx.email ? (
          <span className="text-xs text-neutral-500">{W.linkedinOnly}</span>
        ) : !ctx.profile ? (
          <span className="text-xs text-neutral-500">{W.noLinkedin}</span>
        ) : null}
      </div>
      {warm ? null : (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={privacy} onChange={(e) => setPrivacy(e.target.checked)} />
          {W.privacy}
        </label>
      )}
      {following ? (
        <label className="block text-sm">
          <span className="text-xs text-neutral-500">{W.news}</span>
          <textarea value={news} readOnly={busy !== null} maxLength={FOLLOW_UP_NEWS_MAX} rows={2} onChange={(e) => setNews(e.target.value)} className="mt-1 w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950" />
        </label>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={PRIMARY} disabled={busy !== null || !can(channel)} onClick={() => void makeDraft()}>
          {busy === "draft" ? W.drafting : draft && (!canFollow || !!draft.followUp === following) ? W.redraft : following ? W.draftFollowUp : W.draft}
        </button>
        {canFollow ? (
          <button type="button" className="text-sm text-blue-700 underline disabled:opacity-50 dark:text-blue-300" disabled={busy !== null} onClick={() => setAsIntro(following)}>
            {following ? W.newIntro : W.backToFollowUp}
          </button>
        ) : null}
      </div>
      {draft ? (
        <div className="space-y-2">
          {otherReader ? (
            <p className="text-xs text-amber-800 dark:text-amber-300">{W.writtenTo(ctx.firstName ?? "this person", draft.warm, initial.routeIn, can(channel) ? null : channel === "email" ? "linkedin" : "email")}</p>
          ) : draft.warm ? (
            <p className="text-xs text-neutral-600 dark:text-neutral-400">{W.warm(draft.warm)}</p>
          ) : null}
          {!draft.drafted ? <p className="text-xs text-amber-800 dark:text-amber-300">{draft.stopped?.length ? W.skillStopped(draft.stopped.join(" and ")) : W.outline}</p> : null}
          {namesOther ? <p className="text-xs text-amber-800 dark:text-amber-300">{W.namesOther(ctx.otherCompany!.shown)}</p> : null}
          {numbers?.old.length ? (
            <div className="space-y-0.5 text-xs text-amber-800 dark:text-amber-300">
              {numbers.old.map((o) => (
                <p key={`${o.name} ${o.was}`}>{W.oldNumber(o.name, o.was, o.now, o.beside ? null : itsSource)}</p>
              ))}
              <p>{W.oldNumbersFix}</p>
            </div>
          ) : null}
          {numbers?.unchecked ? <p className="text-xs text-amber-800 dark:text-amber-300">{W.numbersUnchecked}</p> : null}
          {channel === "email" ? (
            <label className="block text-sm">
              <span className="text-xs text-neutral-500">{W.subject}</span>
              <input value={draft.subject} readOnly={busy !== null} maxLength={RAISE_INTRO_KEEP.subject} onBlur={() => (initial.keep && pending.current ? void flush() : undefined)} onChange={(e) => edit({ ...draft, subject: e.target.value })} className="mt-1 w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950" />
            </label>
          ) : null}
          <label className="block text-sm">
            <span className="text-xs text-neutral-500">{W.message}</span>
            <textarea value={draft.body} readOnly={busy !== null} maxLength={RAISE_INTRO_KEEP.body} onBlur={() => (initial.keep && pending.current ? void flush() : undefined)} onChange={(e) => edit({ ...draft, body: e.target.value })} rows={channel === "email" ? 8 : 5} className="mt-1 w-full rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-950" />
          </label>
          {initial.keep && save ? (
            <p role={SAVE_PROBLEM.has(save) ? "alert" : "status"} className={`text-xs ${SAVE_PROBLEM.has(save) ? "text-red-700 dark:text-red-400" : "text-neutral-400"}`}>
              {SAVE_WORDS[save]}
            </p>
          ) : null}
          {draft.privacyLine ? <p className="text-xs text-neutral-600 dark:text-neutral-400">{draft.privacyLine}</p> : null}
          {draft.learned && introPanelLine(draft.learned) ? (
            <p className="rounded-md bg-blue-50 px-2 py-1.5 text-xs text-neutral-700 dark:bg-blue-950/40 dark:text-neutral-200">
              {introPanelLine(draft.learned)}{" "}
              {draft.learned.arm === "learned" ? (
                <a href={`${RAISE_KIT_HREF}#learned-intros`} className="text-blue-700 underline dark:text-blue-300">
                  See them
                </a>
              ) : null}
            </p>
          ) : null}
          <ScreenDraftSkills skills={draft.skills} not={notSkills} press={W.redraft} onNot={(id) => setNotSkills((now) => [...now, id])} />
          {channel === "linkedin" && asMessage ? <p className="text-xs text-neutral-500">{W.linkedinMessage}</p> : null}
          {channel === "email" && asReply ? <p className="text-xs text-neutral-500">{W.sameThread}</p> : null}
          {channel === "linkedin" && !asMessage ? <p className={`text-xs ${count > LINKEDIN_NOTE_MAX ? "text-red-700 dark:text-red-400" : "text-neutral-500"}`}>{count > LINKEDIN_NOTE_MAX ? W.tooLong(count) : W.count(count)}</p> : null}
          <div className="flex flex-wrap gap-2">
            {channel === "email" ? (
              <>
                {asReply ? (
                  <>
                    <button type="button" className={BUTTON} onClick={() => void copy()}>
                      {W.copy}
                    </button>
                    <a className={BUTTON} href={gmailSearchUrl(draft.to ?? "")} target="_blank" rel="noopener noreferrer">
                      {W.findEmail}
                    </a>
                  </>
                ) : null}
                <a className={BUTTON} href={gmailComposeUrl({ to: draft.to, subject: draft.subject, body: full })} target="_blank" rel="noopener noreferrer">
                  {W.gmail}
                </a>
                <a className={BUTTON} href={mailtoUrl({ to: draft.to, subject: draft.subject, body: full })}>
                  {W.mailApp}
                </a>
                {asReply ? null : (
                  <button type="button" className={BUTTON} onClick={() => void copy()}>
                    {W.copy}
                  </button>
                )}
              </>
            ) : (
              <>
                <button type="button" className={BUTTON} onClick={() => void copy()}>
                  {W.copyMessage}
                </button>
                {draft.profile ? (
                  <a className={BUTTON} href={draft.profile} target="_blank" rel="noopener noreferrer">
                    {W.openProfile}
                  </a>
                ) : null}
              </>
            )}
            <button type="button" className={BUTTON} onClick={() => shell?.setVizzyOpen(true)}>
              {W.askVizzy}
            </button>
          </div>
          <p className="text-xs text-neutral-500">{W.never}</p>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 border-t border-neutral-200 pt-3 text-sm dark:border-neutral-800">
        <button type="button" className={BUTTON} disabled={busy !== null || !ctx.setUp} onClick={() => void sentIt()}>
          {W.sentIt}
        </button>
        {ctx.deckSent ? (
          <span className="text-xs text-neutral-500">
            {W.deckSentNow}: {ctx.deckSent.replace(/\s*\(rd_[a-z0-9]{12}\)\s*$/, "")}
          </span>
        ) : null}
        {!ctx.setUp ? <span className="text-xs text-neutral-500">{saidMessage("setup_needed")}</span> : null}
      </div>
      {initial.history && !draft && ctx.setUp ? <p className="text-xs text-neutral-500">{W.recordedAs(channel)}</p> : null}
      {sent.length ? (
        <div className="space-y-1">
          <h3 className="text-xs font-semibold text-neutral-500">{W.sentList}</h3>
          {summary ? (
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              {summary.complete ? W.summary(day(summary.first.at), summary.first.channel, summary.followUps) : W.summaryPartial(day(summary.since), summary.count)}
            </p>
          ) : null}
          <ul className="space-y-1">
            {sent.map((s) => (
              <li key={s.id}>
                <details>
                  <summary className="cursor-pointer text-xs text-neutral-600 dark:text-neutral-400">
                    {initial.history && complete && orderOf(s) ? `${orderOf(s)}: ` : null}
                    {W.sentOn(day(s.at), s.channel)}
                    {counted.includes(s) ? null : `. ${W.toIntroducer}`}
                    {s.drafted && s.edited !== null ? `. ${s.edited ? W.sentEdited : W.sentAsDrafted}` : null}
                  </summary>
                  <div className="mt-1 whitespace-pre-wrap break-words rounded-md bg-neutral-50 p-2 text-xs dark:bg-neutral-900">
                    {hasWords(s) ? (
                      <>
                        {s.subject ? `${s.subject}\n\n` : ""}
                        {withPrivacy(s.body, s.privacyLine)}
                      </>
                    ) : (
                      W.noWords
                    )}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {note ? (
        <p role={note.tone === "error" ? "alert" : "status"} className={`text-sm ${note.tone === "error" ? "text-red-700 dark:text-red-400" : "text-green-800 dark:text-green-300"}`}>
          {note.text}
        </p>
      ) : null}
    </section>
  );
}
