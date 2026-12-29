"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { NewsletterView } from "@/lib/newsletter/adminApi";
import {
  formBody,
  formFrom,
  isDirty,
  moveSection,
  toggleList,
  toggleProduct,
  toggleSection,
  type NewsletterForm,
} from "@/lib/newsletter/form";
import { DEFAULT_WHATS_NEW_HEADING } from "@/lib/newsletter/settings";
import { SECTION_WORDS, SETTINGS_WORDS, newsletterError } from "@/lib/newsletter/words";
import { place } from "@/lib/nav/places";

const input = "rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900";
const smallButton =
  "rounded border border-neutral-300 px-1.5 text-xs leading-5 hover:bg-neutral-50 disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-900";

/**
 * The brand's newsletter's Settings (NEWSLETTER_ONE_PER_BRAND_ENABLED; Work task 57): its name,
 * which sign-up lists get it (each starts unticked until a person ticks it), its sections in order,
 * and who it sends as. Shown on the newsletter programme's Settings tab; nothing for any other.
 */
export function NewsletterSettings({ workspaceId, canEdit }: { workspaceId: string; canEdit: boolean }) {
  const router = useRouter();
  const [view, setView] = useState<NewsletterView | null>(null);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState<NewsletterForm | null>(null);
  const [form, setForm] = useState<NewsletterForm | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/admin/newsletter", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const v = (await res.json()) as NewsletterView;
        if (!live) return;
        setView(v);
        if (v.newsletter?.id === workspaceId) {
          const f = formFrom(v.newsletter);
          setSaved(f);
          setForm(f);
        }
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [workspaceId]);

  if (failed) return <p className="text-sm text-neutral-500">{SETTINGS_WORDS.loadFailed}</p>;
  if (!view) return <div aria-busy="true" className="h-24 max-w-2xl animate-pulse rounded-md bg-neutral-100 dark:bg-neutral-800" />;
  if (!form || !saved) return null;

  const change = (next: NewsletterForm) => {
    setForm(next);
    setStatus("idle");
    setError(null);
  };

  async function save() {
    if (!form) return;
    setStatus("saving");
    setError(null);
    try {
      const res = await fetch("/api/admin/newsletter/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formBody(workspaceId, form)),
      });
      const d = (await res.json().catch(() => ({}))) as { error?: string; newsletter?: NewsletterView["newsletter"] };
      if (!res.ok || !d.newsletter) {
        setStatus("idle");
        setError(newsletterError(d.error));
        return;
      }
      const f = formFrom(d.newsletter);
      setSaved(f);
      setForm(f);
      setStatus("saved");
      if (f.name !== saved?.name) router.refresh();
    } catch {
      setStatus("idle");
      setError(newsletterError(undefined));
    }
  }

  const locked = !canEdit || status === "saving";
  const sending = place("sending");
  const connections = place("integrations");

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h2 className="text-sm font-semibold">{SETTINGS_WORDS.title}</h2>
        <p className="text-sm text-neutral-500">{SETTINGS_WORDS.line}</p>
      </div>

      <section className="space-y-1">
        <label htmlFor="newsletter-name" className="text-sm font-medium">
          {SETTINGS_WORDS.name}
        </label>
        <input
          id="newsletter-name"
          value={form.name}
          maxLength={120}
          disabled={locked}
          onChange={(e) => change({ ...form, name: e.target.value })}
          className={`${input} block w-full max-w-sm`}
        />
        <p className="text-xs text-neutral-500">{SETTINGS_WORDS.nameHelp}</p>
      </section>

      <section className="space-y-2">
        <div>
          <h3 className="text-sm font-medium">{SETTINGS_WORDS.whoTitle}</h3>
          <p className="text-xs text-neutral-500">{SETTINGS_WORDS.whoLine}</p>
          <p className="text-xs text-neutral-500">{SETTINGS_WORDS.whoConsent}</p>
        </div>
        {view.launches.length === 0 ? (
          <p className="text-sm text-neutral-500">{SETTINGS_WORDS.noLists}</p>
        ) : (
          <ul className="divide-y divide-neutral-200 rounded-md border border-neutral-300 dark:divide-neutral-800 dark:border-neutral-700">
            {view.launches.map((l) => (
              <li key={l.id}>
                <label className="flex items-center gap-3 px-3 py-2 text-sm">
                  <input type="checkbox" checked={form.lists.includes(l.id)} disabled={locked} onChange={() => change(toggleList(form, l.id))} />
                  <span className="min-w-0 flex-1">
                    <span className="block">{SETTINGS_WORDS.listRow(l.name)}</span>
                    {l.siteSignups || l.archived ? (
                      <span className="block text-xs text-neutral-500">
                        {[l.siteSignups ? SETTINGS_WORDS.siteSignups : null, l.archived ? SETTINGS_WORDS.archived : null].filter(Boolean).join(". ")}
                      </span>
                    ) : null}
                  </span>
                  {l.count !== null ? <span className="tabular-nums text-neutral-600 dark:text-neutral-400">{l.count}</span> : null}
                </label>
                {l.feed && l.feed.state !== "ok" && form.lists.includes(l.id) ? (
                  <p className="pb-2 pl-9 pr-3 text-xs text-amber-700 dark:text-amber-400">
                    {SETTINGS_WORDS.notFilling[l.feed.state]}{" "}
                    <Link href={l.feed.href} className="underline">
                      {SETTINGS_WORDS.openJourney}
                    </Link>
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {!view.counts.ok ? (
          <p className="text-xs text-neutral-500">
            {view.counts.why === "no_mailchimp" && !view.mailchimpConnect ? (
              SETTINGS_WORDS.countsMailchimpMissing
            ) : view.counts.why === "no_mailchimp" ? (
              <>
                {SETTINGS_WORDS.countsNoMailchimp}{" "}
                <Link href={connections.href} className="underline">
                  {connections.label}
                </Link>
              </>
            ) : (
              SETTINGS_WORDS.countsUnreadable
            )}
          </p>
        ) : null}
        <p className="text-xs text-neutral-500">{SETTINGS_WORDS.whoStop}</p>
      </section>

      <section className="space-y-2">
        <div>
          <h3 className="text-sm font-medium">{SETTINGS_WORDS.sectionsTitle}</h3>
          <p className="text-xs text-neutral-500">{SETTINGS_WORDS.sectionsLine}</p>
        </div>
        <ol className="space-y-2">
          {form.sections.map((s, i) => {
            const words = SECTION_WORDS[s.kind];
            return (
              <li key={s.kind} className="space-y-2 rounded-md border border-neutral-300 p-3 dark:border-neutral-700">
                <div className="flex items-start gap-3">
                  <div className="flex flex-col gap-1">
                    <button
                      type="button"
                      aria-label={`${SETTINGS_WORDS.moveUp}: ${words.label}`}
                      disabled={locked || i === 0}
                      onClick={() => change(moveSection(form, s.kind, -1))}
                      className={smallButton}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      aria-label={`${SETTINGS_WORDS.moveDown}: ${words.label}`}
                      disabled={locked || i === form.sections.length - 1}
                      onClick={() => change(moveSection(form, s.kind, 1))}
                      className={smallButton}
                    >
                      ↓
                    </button>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{words.label}</div>
                    <div className="text-xs text-neutral-500">{words.line}</div>
                  </div>
                  {s.kind === "opening" ? (
                    <span className="text-xs text-neutral-500">{SETTINGS_WORDS.alwaysOn}</span>
                  ) : (
                    <label className="flex items-center gap-1 text-xs">
                      <input type="checkbox" checked={s.on} disabled={locked} onChange={() => change(toggleSection(form, s.kind))} />
                      {SETTINGS_WORDS.on}
                    </label>
                  )}
                </div>
                {s.kind === "whats_new" && s.on ? (
                  <div className="space-y-2 pl-9">
                    {view.products.length === 0 ? (
                      <p className="text-xs text-neutral-500">{SETTINGS_WORDS.noProducts}</p>
                    ) : (
                      <ul className="space-y-1">
                        {view.products.map((p) => (
                          <li key={p.id} className="text-sm">
                            {p.whatsNewOn ? (
                              <label className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={form.productIds.includes(p.id)}
                                  disabled={locked}
                                  onChange={() => change(toggleProduct(form, p.id))}
                                />
                                {p.name}
                              </label>
                            ) : (
                              <span className="flex flex-wrap items-center gap-2 text-neutral-500">
                                <input type="checkbox" disabled checked={false} readOnly aria-label={p.name} />
                                {p.name}: {SETTINGS_WORDS.productOff}{" "}
                                <Link href={`/admin/products/${p.id}?tab=settings#whats-new`} className="underline">
                                  {SETTINGS_WORDS.productTurnOn}
                                </Link>
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    <label className="block space-y-1 text-sm">
                      <span className="block text-xs font-medium">{SETTINGS_WORDS.heading}</span>
                      <input
                        value={form.heading}
                        maxLength={80}
                        placeholder={DEFAULT_WHATS_NEW_HEADING}
                        disabled={locked}
                        onChange={(e) => change({ ...form, heading: e.target.value })}
                        className={`${input} w-64`}
                      />
                    </label>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      </section>

      <section className="space-y-1">
        <h3 className="text-sm font-medium">{SETTINGS_WORDS.sendsAsTitle}</h3>
        <p className="text-sm">{SETTINGS_WORDS.sendsAs(view.sendsAs.name, view.sendsAs.replyTo)}</p>
        <p className="text-xs text-neutral-500">
          {SETTINGS_WORDS.sendsAsFrom}{" "}
          <Link href={sending.href} className="underline">
            {sending.label}
          </Link>
          .
        </p>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={locked || !isDirty(saved, form)}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
        >
          {status === "saving" ? SETTINGS_WORDS.saving : SETTINGS_WORDS.save}
        </button>
        {status === "saved" ? <span className="text-sm text-green-700 dark:text-green-400">{SETTINGS_WORDS.saved}</span> : null}
        {!canEdit ? <span className="text-xs text-neutral-500">{SETTINGS_WORDS.memberOnly}</span> : null}
        {error ? (
          <p role="alert" className="w-full text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
