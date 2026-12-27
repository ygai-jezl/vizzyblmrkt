"use client";

import { useEffect, useState } from "react";
import { api, type PublicConnection } from "@/components/admin/connect/api";
import { Banner, Button, Field, Section, inputClass } from "@/components/admin/connect/ui";
import { WHATS_NEW_LIMITS, whatsNewOf, type WhatsNewRepo, type WhatsNewSettings as Setting } from "@/lib/types/whatsNew";
import { whatsNewError, WHATS_NEW_WORDS as W } from "@/lib/whatsNew/words";
import { WhatsNewLearnedCards } from "./WhatsNewLearnedCard";
import { WhatsNewToggle } from "./WhatsNewToggle";
import { NewsletterNote } from "@/components/admin/newsletter/NewsletterNote";
import { productNote, whatsNewSaveBody, type ProductNewsletterView } from "@/lib/newsletter/productNote";

type ReposAnswer = { connection: "app" | "classic" | "none"; repos: WhatsNewRepo[]; suggested: string[] };
type Preview = { ok: true; merged: number; leftOut: number; cut: boolean } | { ok: false; why: string };

/**
 * What's new on a product's Settings tab (NEWSLETTER_WHATS_NEW_ENABLED, Work task 39): the switch,
 * then which of the GitHub App's repositories to read, the branch, labels to leave out and the
 * section's heading. Saved on its own through the product's PATCH route, not by Save settings.
 * See what it finds reads GitHub with fixed rules only, so a missing permission shows here first.
 * Under it, once What's new is on for the product, what Vizzy learned from the lines the team
 * changed and the pull requests it ticked (WhatsNewLearnedCards, each behind its own switch), the
 * brand's across its products.
 */
export function WhatsNewSettings({
  connection,
  canEdit,
  newsletter = null,
  onSaved,
}: {
  connection: PublicConnection;
  canEdit: boolean;
  /** The brand's one newsletter (Work task 57): given, its heading wins, so the Heading field goes. */
  newsletter?: ProductNewsletterView | null;
  onSaved: () => void;
}) {
  const headingHere = !newsletter;
  const [setting, setSetting] = useState<Setting | null>(whatsNewOf(connection));
  const [repos, setRepos] = useState<ReposAnswer | null>(null);
  const [picked, setPicked] = useState<string[]>(setting?.repos.map((r) => r.fullPath) ?? []);
  const [branch, setBranch] = useState(setting?.branch ?? "");
  const [labels, setLabels] = useState((setting?.skipLabels ?? []).join(", "));
  const [heading, setHeading] = useState(setting?.heading ?? "");
  const [busy, setBusy] = useState<"save" | "check" | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const disabled = !canEdit || connection.status === "revoked";

  useEffect(() => {
    void (async () => {
      const r = await api<ReposAnswer>(`/api/admin/connections/${connection.id}/whats-new/repos`);
      if (!r.ok) return setMsg({ tone: "err", text: whatsNewError(r.data) });
      setRepos(r.data);
      // Nothing picked yet: start from the repositories Learn from repo read.
      setPicked((cur) => (cur.length ? cur : r.data.suggested));
    })();
  }, [connection.id]);

  async function save() {
    setBusy("save");
    setMsg(null);
    setPreview(null);
    const whatsNew = whatsNewSaveBody({ picked, branch, labels, heading }, WHATS_NEW_LIMITS, headingHere);
    const r = await api<{ connection?: PublicConnection }>(`/api/admin/connections/${connection.id}`, { method: "PATCH", body: JSON.stringify({ whatsNew }) });
    setBusy(null);
    if (!r.ok) return setMsg({ tone: "err", text: whatsNewError(r.data) });
    setSetting(whatsNewOf(r.data.connection ?? null));
    setMsg({ tone: "ok", text: W.saved });
    onSaved();
  }

  async function check() {
    setBusy("check");
    setMsg(null);
    setPreview(null);
    const r = await api<{ preview?: Preview }>(`/api/admin/connections/${connection.id}/whats-new?preview=1`);
    setBusy(null);
    if (!r.ok) return setMsg({ tone: "err", text: whatsNewError(r.data) });
    setPreview(r.data.preview ?? null);
  }

  const toggle = (fullPath: string) =>
    setPicked((cur) => (cur.includes(fullPath) ? cur.filter((p) => p !== fullPath) : cur.length >= WHATS_NEW_LIMITS.repos ? cur : [...cur, fullPath]));
  const savedRepos = setting?.repos.length ?? 0;

  return (
    <div id="whats-new" className="scroll-mt-20 space-y-4">
      <Section title={W.title} description={W.description}>
        <WhatsNewToggle connectionId={connection.id} productName={connection.name} setting={setting} canEdit={!disabled} onSaved={(next) => setSetting(next)} />
        {repos && repos.connection !== "app" ? <Banner tone="info">{W.errors[repos.connection === "classic" ? "classic" : "no_app"]}</Banner> : null}
        {repos?.connection === "app" ? (
          <>
            <Field label={W.repos} hint={W.reposHint}>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                {repos.repos.length ? (
                  repos.repos.map((r) => (
                    <label key={r.id} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        disabled={disabled || (!picked.includes(r.fullPath) && picked.length >= WHATS_NEW_LIMITS.repos)}
                        checked={picked.includes(r.fullPath)}
                        onChange={() => toggle(r.fullPath)}
                      />
                      {r.fullPath}
                    </label>
                  ))
                ) : (
                  <span className="text-neutral-500">{W.errors.repo_not_on_install}</span>
                )}
              </div>
            </Field>
            <div className={`grid gap-3 ${headingHere ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
              <Field label={W.branch} hint={W.branchHint}>
                <input className={inputClass} disabled={disabled} value={branch} maxLength={WHATS_NEW_LIMITS.branch} placeholder="main" onChange={(e) => setBranch(e.target.value)} />
              </Field>
              <Field label={W.skipLabels} hint={W.skipLabelsHint}>
                <input className={inputClass} disabled={disabled} value={labels} placeholder="internal, ops" onChange={(e) => setLabels(e.target.value)} />
              </Field>
              {headingHere ? (
                <Field label={W.heading} hint={W.headingHint}>
                  <input className={inputClass} disabled={disabled} value={heading} maxLength={WHATS_NEW_LIMITS.heading} placeholder={W.title} onChange={(e) => setHeading(e.target.value)} />
                </Field>
              ) : null}
            </div>
            <NewsletterNote note={productNote(newsletter)} />
            <p className="text-xs text-neutral-500">{W.releaseNoteTip}</p>
            {setting?.enabled && !savedRepos ? <p className="text-xs text-amber-700 dark:text-amber-400">{W.pickRepos}</p> : null}
            <div className="flex flex-wrap items-center justify-end gap-2">
              {setting?.enabled && savedRepos ? (
                <Button disabled={busy !== null} onClick={() => void check()}>
                  {busy === "check" ? W.checking : W.check}
                </Button>
              ) : null}
              {canEdit ? (
                <Button tone="primary" disabled={disabled || busy !== null} onClick={() => void save()}>
                  {busy === "save" ? W.saving : W.save}
                </Button>
              ) : null}
            </div>
            {setting?.enabled && savedRepos && !preview ? <p className="text-right text-xs text-neutral-500">{W.checkHint}</p> : null}
          </>
        ) : null}
        {preview ? (
          preview.ok ? (
            <Banner tone="ok">
              {W.counts(preview.merged, preview.leftOut)}
              {preview.cut ? ` ${W.cut}` : ""}
            </Banner>
          ) : (
            <Banner tone="err">{W.errors[preview.why] ?? W.errors.error}</Banner>
          )
        ) : null}
        {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}
      </Section>
      {setting?.enabled ? <WhatsNewLearnedCards /> : null}
    </div>
  );
}
