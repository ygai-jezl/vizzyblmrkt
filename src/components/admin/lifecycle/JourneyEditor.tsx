"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Copy, Download, MessageSquare, Pause, Play, Rocket, Save, Sparkles } from "lucide-react";
import { continuesFromId, startsOnDate, type LifecycleDraft, type LifecycleGraph, type LifecycleJourney } from "@/lib/types/lifecycle";
import { api, errorText, timeAgo } from "../connect/api";
import { Badge, Banner, Button, Tabs, inputClass } from "../connect/ui";
import { LifecycleCanvas } from "./LifecycleCanvas";
import { PoolsEditor } from "./PoolsEditor";
import { WhoGetsWhich, useTranslations } from "./LanguageTabs";
import { SettingsPanel } from "./SettingsPanel";
import { DeliveryPanel } from "./DeliveryPanel";
import { EnrolmentsPanel } from "./EnrolmentsPanel";
import { TimelinePreview } from "./TimelinePreview";
import { AnalyticsPanel } from "./AnalyticsPanel";
import { ScreenDraftSkills } from "@/components/admin/workspace/create/DraftSkills";
import type { JourneySkills } from "@/lib/types/brandSkill";
import { GeneratePanel } from "./GeneratePanel";
import { CopyJourneyPanel } from "./CopyJourneyPanel";
import { LifecycleChatPanel } from "./LifecycleChatPanel";
import { useShell } from "../nav/ShellProvider";
import { useWords } from "../nav/WordsProvider";
import { ideaWord } from "@/lib/nav/terms";
import { fieldOptions, issueText, startLabel, waitlistFieldOptions, type GraphIssue, type JourneyDetail } from "./model";
import {
  draftForSave,
  isJourneyDraftCard,
  journeyPreviewStyle,
  publishConfirmText,
  sameJourneyStyle,
  withSavedJourneyStyle,
} from "./journeyStyleForm";

/**
 * One lifecycle journey: the canvas, its content, settings and delivery, the
 * people in it, a timeline preview and results. Edits change the DRAFT only;
 * nothing reaches anyone until an admin publishes. A launch's welcome journey
 * (engine move) is edited here too, in its waitlist mode: signup conditions,
 * waitlist merge tags, A/B tests and any-time sending.
 *
 * With journey styles on, Settings holds the journey's own Email style: the Content
 * preview wears the draft's, Save sends it only once its control is touched (so an
 * older tab can't undo Vizzy's), and Publish makes it live for every next email.
 * Vizzy can set it from the docked chat or the Ask Vizzy panel, and the editor reloads.
 *
 * With journey links on, a product journey can continue from another: its start
 * (Settings and the canvas's Trigger) picks the journey before it, and its End
 * lists and adds the journeys after it — which changes THEIR drafts, so only the
 * links are reloaded then, never this journey's unsaved edits.
 */

type Tab = "canvas" | "content" | "settings" | "delivery" | "people" | "preview" | "results";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "canvas", label: "Canvas" },
  { id: "content", label: "Content" },
  { id: "settings", label: "Settings" },
  { id: "delivery", label: "Delivery" },
  { id: "people", label: "People" },
  { id: "preview", label: "Timeline preview" },
  { id: "results", label: "Results" },
];

export function JourneyEditor({
  journeyId,
  canEdit,
  openAt = null,
}: {
  journeyId: string;
  canEdit: boolean;
  /** The email a link asked for: the editor starts on Content with it open, at its AI line. */
  openAt?: { poolId: string; itemId: string } | null;
}) {
  const { ideas } = useWords();
  const w = ideaWord(ideas);
  const [detail, setDetail] = useState<JourneyDetail | null>(null);
  const [draft, setDraft] = useState<LifecycleDraft | null>(null);
  const [issues, setIssues] = useState<GraphIssue[]>([]);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<Tab>(openAt ? "content" : "canvas");
  const [canvasKey, setCanvasKey] = useState(0);
  const [focusPool, setFocusPool] = useState<string | null>(openAt?.poolId ?? null);
  // Asked for once: after another tab or pool, the first email is open again as usual.
  const [askedItem, setAskedItem] = useState<string | null>(openAt?.itemId ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "err" | "info"; text: string } | null>(null);
  // The order guard asked: how many verified people are already on the launch's list.
  const [askExisting, setAskExisting] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [chatOpen, setChatOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  // The brand's skills Generate's emails followed, and the ones someone said aren't for this journey.
  const [skills, setSkills] = useState<JourneySkills | null>(null);
  const [notSkills, setNotSkills] = useState<string[]>([]);
  const [copying, setCopying] = useState(false);
  const [staleFromChat, setStaleFromChat] = useState(false);
  // The Email style control was touched since the draft loaded (journey styles on).
  const [styleTouched, setStyleTouched] = useState(false);
  // Its emails in other languages (ASSET_TRANSLATIONS_ENABLED): only when the brand sees them.
  const translations = useTranslations(journeyId, Boolean(detail?.features.translations));

  const load = useCallback(async () => {
    const r = await api<JourneyDetail>(`/api/admin/lifecycle/journeys/${journeyId}`);
    if (!r.ok) return setMsg({ tone: "err", text: errorText(r.data) });
    setDetail(r.data);
    setDraft(r.data.journey.draft);
    setIssues(r.data.issues);
    setName(r.data.journey.name);
    setDirty(false);
    setStaleFromChat(false);
    setStyleTouched(false);
    setCanvasKey((k) => k + 1);
  }, [journeyId]);

  // Vizzy saved a new draft of THIS journey: reload it, unless there are unsaved edits here.
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  const onChatSaved = useCallback(
    (card: { id: string; kind?: string }) => {
      if (card.id !== journeyId) return;
      // Vizzy's emails take the place of the ones these were about; Vizzy says what its own followed.
      if (card.kind !== "journey_style") setSkills(null);
      if (dirtyRef.current) setStaleFromChat(true);
      else void load();
    },
    [journeyId, load],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // With journey styles on, the Ask Vizzy panel names this journey too: reload for its drafts of it
  // (a launch's welcome journey has no docked chat).
  const subscribe = useShell()?.onCanvasSaved ?? null;
  const journeyStyles = Boolean(detail?.features.journeyEmailStyle);
  useEffect(() => {
    if (!journeyStyles || !subscribe) return;
    return subscribe((card) => {
      if (isJourneyDraftCard(card, journeyId)) onChatSaved(card);
    });
  }, [journeyStyles, subscribe, journeyId, onChatSaved]);

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [dirty]);

  const edit = useCallback((patch: Partial<LifecycleDraft>) => {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    setDirty(true);
  }, []);
  /** Another journey's draft now continues from this one: fetch the links again, keeping the edits here. */
  const reloadLinks = useCallback(async () => {
    const r = await api<JourneyDetail>(`/api/admin/lifecycle/journeys/${journeyId}`);
    if (r.ok) setDetail((d) => (d ? { ...d, chain: r.data.chain } : d));
  }, [journeyId]);
  const onGraph = useCallback((graph: LifecycleGraph) => edit({ graph }), [edit]);

  const waitlist = detail?.audience === "waitlist";
  const fields = useMemo(
    () => (waitlist ? waitlistFieldOptions() : fieldOptions(detail?.connection?.catalog)),
    [waitlist, detail?.connection?.catalog],
  );
  const journey = detail?.journey;
  // The journey's own Email style (journey styles on): what its Settings section and the preview work from.
  const ownStyle = (detail?.features.journeyEmailStyle && detail.journeyStyle) || null;
  // The Content preview wears the draft's own style over the brand's, as sends will once it's published.
  const previewStyle = useMemo(
    () =>
      detail && ownStyle
        ? journeyPreviewStyle(detail.emailStyle, draft?.settings.emailStyle, {
            fallbackName: ownStyle.fallbackName,
            headerOptions: Boolean(detail.features.emailHeaderOptions),
          })
        : (detail?.emailStyle ?? null),
    [detail, ownStyle, draft?.settings.emailStyle],
  );

  /** Save the draft; the saved journey, or null when it didn't save. */
  const save = async (): Promise<LifecycleJourney | null> => {
    if (!draft || !journey) return null;
    setBusy("save");
    setMsg(null);
    const r = await api<{ journey: LifecycleJourney; issues: GraphIssue[] }>(`/api/admin/lifecycle/journeys/${journey.id}/draft`, {
      method: "PUT",
      body: JSON.stringify(draftForSave(draft, styleTouched)),
    });
    setBusy(null);
    if (!r.ok) {
      setMsg({ tone: "err", text: errorText(r.data) });
      return null;
    }
    setIssues(r.data.issues);
    setDetail((d) => (d ? { ...d, journey: r.data.journey, issues: r.data.issues } : d));
    setDirty(false);
    // Show the style the save kept (Vizzy may have set one since this draft loaded).
    if (ownStyle) {
      setDraft((d) => (d ? { ...d, settings: withSavedJourneyStyle(d.settings, r.data.journey.draft.settings.emailStyle) } : d));
      setStyleTouched(false);
    }
    setMsg({ tone: "ok", text: r.data.issues.length ? "Draft saved — fix the issues below before publishing." : "Draft saved." });
    return r.data.journey;
  };

  const publish = async () => {
    if (!journey) return;
    const current = dirty ? await save() : journey;
    if (!current) return;
    const styleChanged = Boolean(ownStyle) && !sameJourneyStyle(current.draft.settings.emailStyle, current.emailStyle);
    if (!window.confirm(publishConfirmText(current, styleChanged))) return;
    await sendPublish();
  };

  /** Publish, with the admin's answer about a launch's existing signups when the server asked. */
  const sendPublish = async (existingSignups?: "include" | "skip") => {
    if (!journey) return;
    setBusy("publish");
    setAskExisting(null);
    const r = await api<{ journey: LifecycleJourney; version: { version: number } }>(`/api/admin/lifecycle/journeys/${journey.id}/publish`, {
      method: "POST",
      ...(existingSignups ? { body: JSON.stringify({ existingSignups }) } : {}),
    });
    setBusy(null);
    if (!r.ok) {
      const d = r.data as unknown as { error?: string; detail?: unknown };
      if (d.error === "confirm_existing_signups") {
        const existing = (d.detail as { existing?: number } | undefined)?.existing ?? 0;
        return setAskExisting(existing);
      }
      if (d.error === "invalid_journey" && Array.isArray(d.detail)) setIssues(d.detail as GraphIssue[]);
      return setMsg({ tone: "err", text: errorText({ error: d.error }) });
    }
    setMsg({
      tone: "ok",
      text:
        existingSignups === "skip"
          ? `Published version ${r.data.version.version}. It goes to people who join from now.`
          : `Published version ${r.data.version.version}.`,
    });
    await load();
  };

  const setStatus = async (status: "active" | "paused" | "archived") => {
    if (!journey) return;
    if (status === "archived" && !window.confirm("Archive this journey? Everyone in it stops receiving its emails.")) return;
    setBusy("status");
    const r = await api(`/api/admin/lifecycle/journeys/${journey.id}/status`, { method: "POST", body: JSON.stringify({ status }) });
    setBusy(null);
    if (!r.ok) return setMsg({ tone: "err", text: errorText(r.data) });
    if (status === "archived") window.location.assign("/admin/lifecycle");
    else await load();
  };

  const rename = async () => {
    if (!journey || !name.trim() || name.trim() === journey.name) return;
    const r = await api<{ journey: LifecycleJourney }>(`/api/admin/lifecycle/journeys/${journey.id}`, {
      method: "PATCH",
      body: JSON.stringify({ name: name.trim() }),
    });
    if (!r.ok) setMsg({ tone: "err", text: errorText(r.data) });
    else setDetail((d) => (d ? { ...d, journey: { ...d.journey, name: r.data.journey.name } } : d));
  };

  if (!detail || !draft || !journey) {
    return msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : <p className="text-sm text-neutral-500">Loading…</p>;
  }
  const readOnly = !canEdit;
  const connection = detail.connection;
  const launch = detail.launch;
  const tabs = waitlist ? TABS.filter((t) => t.id !== "preview") : TABS;
  // Journey links: product journeys only, while the flag is on.
  const chain = (!waitlist && detail.features.journeyLinks && detail.chain) || null;
  // A journey can start when a date passes: product journeys only, while the flag is on.
  const dateStart = !waitlist && Boolean(detail.features.dateStart);
  const startsOnADate = dateStart && startsOnDate(draft.settings);
  const styleChangedSincePublish =
    Boolean(ownStyle && journey.publishedVersion) && !sameJourneyStyle(draft.settings.emailStyle, journey.emailStyle);

  return (
    <div className="space-y-4">
      <Link
        href={waitlist && launch ? `/admin/launches/${launch.id}/emails` : "/admin/lifecycle"}
        className="inline-flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
      >
        <ArrowLeft size={14} /> {waitlist ? "Emails" : "Journeys"}
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          {canEdit ? (
            <input
              className={`${inputClass} w-80 text-lg font-semibold`}
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 120))}
              onBlur={() => void rename()}
              aria-label="Journey name"
            />
          ) : (
            <h1 className="text-lg font-semibold">{journey.name}</h1>
          )}
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-neutral-500">
            {waitlist ? (
              <span>
                welcome emails for{" "}
                {launch ? (
                  <Link className="underline" href={`/admin/launches/${launch.id}`}>
                    {launch.name}
                  </Link>
                ) : (
                  `a removed ${w.one}`
                )}
              </span>
            ) : (
              <span>
                for{" "}
                {connection ? (
                  <Link className="underline" href={`/admin/products/${connection.id}`}>
                    {connection.name}
                  </Link>
                ) : (
                  "a removed product"
                )}
              </span>
            )}
            <Badge tone={journey.status === "active" ? "green" : journey.status === "paused" ? "amber" : "neutral"}>{journey.status}</Badge>
            <Badge tone={journey.deliveryMode === "live" ? "green" : "amber"}>{journey.deliveryMode}</Badge>
            {detail.version ? (
              <span>
                v{detail.version.version} published {timeAgo(detail.version.publishedAt)}
              </span>
            ) : (
              <span>not published</span>
            )}
            {journey.authoredBy === "agent" ? <Badge>drafted with Vizzy</Badge> : null}
            {dirty ? <Badge tone="amber">unsaved changes</Badge> : null}
          </div>
        </div>
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            {detail.features.chatAuthoring ? (
              <Button onClick={() => setChatOpen(!chatOpen)}>
                <MessageSquare size={14} /> {chatOpen ? "Hide Vizzy" : "Ask Vizzy"}
              </Button>
            ) : null}
            {waitlist ? null : (
              <Button disabled={busy !== null || !connection} onClick={() => setGenerating(true)}>
                <Sparkles size={14} /> Generate
              </Button>
            )}
            <Button disabled={!dirty || busy !== null} onClick={() => void save()}>
              <Save size={14} /> {busy === "save" ? "Saving…" : "Save draft"}
            </Button>
            <Button tone="primary" disabled={busy !== null || (!connection && !waitlist)} onClick={() => void publish()}>
              <Rocket size={14} /> {busy === "publish" ? "Publishing…" : "Publish"}
            </Button>
            {journey.status === "active" ? (
              <Button disabled={busy !== null} onClick={() => void setStatus("paused")}>
                <Pause size={14} /> Pause
              </Button>
            ) : journey.status === "paused" ? (
              <Button disabled={busy !== null} onClick={() => void setStatus("active")}>
                <Play size={14} /> Resume
              </Button>
            ) : null}
            {waitlist ? null : (
              <Button disabled={busy !== null} onClick={() => setCopying(!copying)}>
                <Copy size={14} /> Copy to…
              </Button>
            )}
            <a
              className="inline-flex items-center gap-1 rounded-md border border-neutral-200 px-3 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900"
              href={`/api/admin/lifecycle/journeys/${journey.id}/export?which=${journey.publishedVersion ? "published" : "draft"}`}
              download
              title="Download this journey as a file you can import into another product or account"
            >
              <Download size={14} /> Download
            </a>
            {waitlist ? null : (
              <Button tone="danger" disabled={busy !== null} onClick={() => void setStatus("archived")}>
                Archive
              </Button>
            )}
          </div>
        ) : null}
      </div>

      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      <ScreenDraftSkills skills={skills} not={notSkills} press="Generate" onNot={(id) => setNotSkills((now) => [...now, id])} />
      {askExisting !== null ? (
        <div
          role="alertdialog"
          aria-label="Send to people already on the list?"
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <p className="font-medium">
            {askExisting.toLocaleString("en-GB")} {askExisting === 1 ? "person is" : "people are"} already on this {w.own} list.
          </p>
          <p className="mt-0.5">Should they get this welcome email too? Everyone who joins from now gets it either way.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button tone="primary" disabled={busy === "publish"} onClick={() => void sendPublish("include")}>
              Send to them too
            </Button>
            <Button disabled={busy === "publish"} onClick={() => void sendPublish("skip")}>
              Only people who join from now
            </Button>
            <Button disabled={busy === "publish"} onClick={() => setAskExisting(null)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {waitlist && journey.status === "paused" && detail.held ? (
        <Banner tone="info">
          {detail.held} {detail.held === 1 ? "person is" : "people are"} waiting while this is paused. They carry on when you resume it.
        </Banner>
      ) : null}
      {journey.status === "paused" && detail.resumeHours ? (
        <Banner tone="info">
          While this is paused, its emails wait and nobody new joins. When you resume it, everyone in it carries on, and anyone who
          signed up in the last {detail.resumeHours === 1 ? "hour" : `${detail.resumeHours} hours`} joins too.
        </Banner>
      ) : null}
      {waitlist && launch?.archived ? <Banner tone="info">This {w.one} is archived, so nothing is sent until it&rsquo;s restored.</Banner> : null}
      {staleFromChat ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          Vizzy saved a new version of this draft. Reloading shows it (your unsaved edits here will be lost).
          <Button onClick={() => void load()}>Reload</Button>
        </div>
      ) : null}
      {copying ? (
        <CopyJourneyPanel
          journeyId={journey.id}
          journeyName={journey.name}
          connectionId={journey.connectionId}
          published={Boolean(journey.publishedVersion)}
          onCancel={() => setCopying(false)}
        />
      ) : null}
      {generating ? (
        <GeneratePanel
          journeyId={journey.id}
          // A journey that continues from another is rebuilt as the sequence that follows it.
          after={(chain && chain.journeys.find((j) => j.id === continuesFromId(journey.draft.settings))) || null}
          notSkills={notSkills}
          onCancel={() => setGenerating(false)}
          onDone={(notes, followed) => {
            setGenerating(false);
            setSkills(followed);
            setMsg({
              tone: notes.length ? "info" : "ok",
              text: notes.length ? `Draft rebuilt — ${notes.join("; ")}.` : "Draft rebuilt with fresh copy. Review it, then publish.",
            });
            void load();
          }}
        />
      ) : null}
      {issues.length > 0 ? (
        <details className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300" open={issues.length <= 4}>
          <summary className="cursor-pointer font-medium">
            {issues.length} {issues.length === 1 ? "thing" : "things"} to fix before publishing
          </summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {issues.map((i, k) => (
              <li key={k}>{issueText(i, ideas)}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {connection && !connection.contextConfigured && connection.kind !== "sandbox" ? (
        <Banner tone="info">
          This product has no context endpoint yet, so emails can&rsquo;t include live facts or insights — conditions use
          the events it sends.
        </Banner>
      ) : null}

      <Tabs
        tabs={tabs}
        value={tab}
        onChange={(next) => {
          setAskedItem(null);
          setTab(next);
        }}
      />

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1 space-y-4">

      {tab === "canvas" ? (
        <LifecycleCanvas
          key={canvasKey}
          graph={draft.graph}
          pools={draft.pools}
          triggerEvent={startsOnADate ? startLabel(draft.settings, chain ?? undefined, connection?.catalog) : draft.settings.trigger.event}
          dateStart={startsOnADate}
          fields={fields}
          issues={issues}
          readOnly={readOnly}
          waitlist={waitlist}
          launch={waitlist && launch ? { id: launch.id, idea: launch.idea ?? null, newsletter: launch.newsletter ?? null } : null}
          links={
            chain
              ? {
                  journeyId: journey.id,
                  chain,
                  settings: draft.settings,
                  onSettings: (settings) => edit({ settings }),
                  onLinked: () => void reloadLinks(),
                }
              : null
          }
          onChange={onGraph}
          onEditContent={(poolId) => {
            setFocusPool(poolId);
            setTab("content");
          }}
        />
      ) : null}
      {tab === "content" && translations.view ? (
        <WhoGetsWhich journeyId={journeyId} view={translations.view} canAct={!readOnly} onChanged={translations.reload} />
      ) : null}
      {tab === "content" ? (
        <PoolsEditor
          pools={draft.pools}
          fields={fields}
          catalog={connection?.catalog}
          productName={waitlist ? (launch?.name ?? `your ${w.one}`) : (connection?.name ?? "your product")}
          waitlist={waitlist}
          // The footer's "sent by", resolved as the send does (a launch's journey uses the launch's sender).
          brand={(waitlist ? null : draft.settings.sender.fromName?.trim()) || detail.footerBrand}
          emailStyle={previewStyle}
          emailStyleEnabled={detail.features.emailStyle}
          postalAddress={detail.postalAddress}
          readOnly={readOnly}
          focusPoolId={focusPool}
          onFocusPool={(id) => {
            setAskedItem(null);
            setFocusPool(id);
          }}
          openItemId={askedItem}
          onChange={(pools) => edit({ pools })}
          translations={translations.view ? { journeyId, view: translations.view, canAct: !readOnly, onChanged: translations.reload } : null}
          whatsNewBlock={detail.features.whatsNewBlock === true}
        />
      ) : null}
      {tab === "settings" ? (
        <SettingsPanel
          settings={draft.settings}
          catalog={connection?.catalog}
          sender={detail.sender}
          readOnly={readOnly}
          waitlist={waitlist && launch ? { launchId: launch.id, launchName: launch.name } : null}
          consentAtSend={detail.features.consentAtSend}
          optInAfterSignup={detail.features.optInAfterSignup}
          entities={detail.features.entities}
          emailStyleEnabled={detail.features.emailStyle}
          chain={chain}
          dateStart={dateStart}
          liveTracking={Boolean(detail.features.sendTracking)}
          journeyStyle={
            ownStyle
              ? {
                  brand: detail.emailStyle,
                  palette: ownStyle.palette,
                  headerOptions: Boolean(detail.features.emailHeaderOptions),
                  changedSincePublish: styleChangedSincePublish,
                  onChange: (emailStyle) => {
                    setStyleTouched(true);
                    edit({ settings: { ...draft.settings, emailStyle } });
                  },
                }
              : null
          }
          onChange={(settings) => edit({ settings })}
        />
      ) : null}
      {tab === "delivery" ? (
        <DeliveryPanel
          detail={detail}
          canEdit={canEdit}
          onSaved={(j) => setDetail((d) => (d ? { ...d, journey: { ...j, draft: d.journey.draft } } : d))}
        />
      ) : null}
      {tab === "people" ? (
        <EnrolmentsPanel
          journey={journey}
          draft={draft}
          sandboxUserIds={(connection?.sandboxUsers ?? []).map((u) => u.userId)}
          canEdit={canEdit}
          dateStart={dateStart}
          personView={Boolean(detail.features.personView) && !waitlist}
        />
      ) : null}
      {tab === "preview" && !waitlist ? (
        <TimelinePreview
          journeyId={journey.id}
          catalog={connection?.catalog}
          defaultTimezone={connection?.defaults.timezone ?? draft.settings.sendPolicy.fallbackTimezone}
          dirty={dirty}
        />
      ) : null}
      {tab === "results" ? <AnalyticsPanel journeyId={journey.id} /> : null}
        </div>
        {chatOpen && connection ? (
          <LifecycleChatPanel
            connectionId={connection.id}
            journeyId={journey.id}
            onClose={() => setChatOpen(false)}
            onDraftSaved={onChatSaved}
          />
        ) : null}
      </div>
    </div>
  );
}
