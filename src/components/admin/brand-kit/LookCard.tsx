"use client";

import Link from "next/link";
import { useState } from "react";
import type { LookChoiceView, LookView } from "@/lib/looks/view";
import { LOOK_PAGE_WORDS as W } from "@/lib/looks/words";

/**
 * Brand › Look's body (SITES_LOOKS_ENABLED): six cards, each a small page drawn with the look's own
 * tokens in the brand's colour and fonts; the brand's look marked; Use this look for admins; the
 * colour and fonts the looks start from; and the public links once a look is picked.
 */
export function LookCard({
  initial,
  canEdit,
  facesCss,
  coloursHref,
  fontsHref,
}: {
  initial: LookView;
  canEdit: boolean;
  /** @font-face rules for the brand's uploaded fonts, built and checked on the server. */
  facesCss: string;
  coloursHref: string;
  fontsHref: string;
}) {
  const [view, setView] = useState(initial);
  const [saving, setSaving] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  async function use(choice: LookChoiceView) {
    setSaving(choice.key);
    setStatus(null);
    try {
      const res = await fetch("/api/admin/brand-kit/look", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ key: choice.key }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as { look: LookView };
      setView(data.look);
      setStatus(data.look.decks ? W.savedWithDecks(choice.label) : W.saved(choice.label));
    } catch {
      setStatus(W.failed);
    } finally {
      setSaving(null);
    }
  }

  async function copy(text: string) {
    await navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopied(text);
  }

  return (
    <div className="space-y-5">
      {facesCss ? <style>{facesCss}</style> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {view.choices.map((c) => {
          const mine = view.key === c.key;
          return (
            <div
              key={c.key}
              className={`flex flex-col gap-2 rounded-lg border p-2.5 ${mine ? "border-blue-600 ring-1 ring-blue-600" : "border-neutral-200 dark:border-neutral-800"}`}
            >
              <LookSample choice={c} />
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold">{c.label}</span>
                {mine ? (
                  <span className="ml-auto rounded-full bg-blue-600 px-2 py-0.5 text-[11px] font-semibold text-white">{W.yours}</span>
                ) : c.deck ? (
                  <span className="ml-auto rounded-full border border-neutral-200 px-2 py-0.5 text-[11px] text-neutral-500 dark:border-neutral-700">{W.decksToo}</span>
                ) : null}
              </div>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">{c.line}</p>
              {canEdit && !mine ? (
                <button
                  type="button"
                  onClick={() => void use(c)}
                  disabled={saving !== null}
                  className="self-start rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium disabled:opacity-50 dark:border-neutral-700"
                >
                  {saving === c.key ? W.saving : W.use}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
      <p role="status" aria-live="polite" className="min-h-[1.25rem] text-sm text-neutral-600 dark:text-neutral-300">
        {status ?? (canEdit ? "" : W.adminsOnly)}
      </p>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <section className="space-y-3 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="text-sm font-semibold">{W.colours}</h2>
          {view.colour ? (
            <div className="flex items-center gap-2 text-sm">
              <span aria-hidden className="h-6 w-6 rounded-md border border-neutral-200 dark:border-neutral-700" style={{ background: view.colour.hex }} />
              <span>
                {view.colour.name ? `${view.colour.name}, ` : ""}
                {W.mainColour}
              </span>
            </div>
          ) : (
            <p className="text-sm text-neutral-500">{W.noColour}</p>
          )}
          <p className="text-sm">
            <b className="font-semibold">{W.headings}</b> {view.fonts.heading} · <b className="font-semibold">{W.body}</b> {view.fonts.body}
          </p>
          <p className="text-sm">
            <Link href={coloursHref} className="text-blue-600 hover:underline dark:text-blue-400">
              {W.changeColours}
            </Link>{" "}
            ·{" "}
            <Link href={fontsHref} className="text-blue-600 hover:underline dark:text-blue-400">
              {W.changeFonts}
            </Link>
          </p>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">{W.contrast}</p>
        </section>

        <section className="space-y-3 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="text-sm font-semibold">{W.developers}</h2>
          <p className="text-sm text-neutral-600 dark:text-neutral-300">{W.developersLine}</p>
          {view.links ? (
            <div className="space-y-2">
              {[
                { label: W.cssLabel, url: view.links.css },
                { label: W.tokensLabel, url: view.links.tokens },
              ].map((l) => (
                <div key={l.url} className="space-y-1">
                  <p className="text-xs text-neutral-500">{l.label}</p>
                  <div className="flex items-center gap-2">
                    <code className="min-w-0 flex-1 break-all rounded bg-neutral-100 px-2 py-1 text-xs dark:bg-neutral-900">{l.url}</code>
                    <button
                      type="button"
                      onClick={() => void copy(l.url)}
                      className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs dark:border-neutral-700"
                    >
                      {copied === l.url ? W.copied : W.copy}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-neutral-500">{W.pickFirst}</p>
          )}
        </section>
      </div>
    </div>
  );
}

/** A small page in the look: a heading, a line, a field and a button, drawn with its own tokens. */
/** A look drawn small in the brand's colour and fonts: Brand › Look's cards and the page editor's look picker. */
export function LookSample({ choice }: { choice: Pick<LookChoiceView, "key" | "preview"> }) {
  const t = choice.preview;
  const bold = choice.key === "bold";
  return (
    <div
      aria-hidden
      className="flex h-32 flex-col gap-2 overflow-hidden border p-3"
      style={{ background: bold ? t.band.ground : t.ground, borderColor: t.hairline, borderRadius: Math.min(t.radius + 4, 18), fontFamily: t.bodyFont }}
    >
      <span
        style={{
          fontFamily: t.headingFont,
          fontWeight: t.headingWeight,
          textTransform: t.headlineUpper ? "uppercase" : "none",
          color: bold ? t.band.ink : t.ink,
          fontSize: 15,
          lineHeight: 1.15,
        }}
      >
        {W.sample}
      </span>
      <span className="block h-1.5 w-4/5 rounded-full" style={{ background: bold ? t.band.muted : t.muted, opacity: 0.35 }} />
      <span className="mt-auto flex items-center gap-1.5">
        <span
          className="flex h-7 flex-1 items-center px-2 text-[11px]"
          style={{ background: bold ? t.ground : t.surface, border: `1px solid ${t.border}`, borderRadius: t.radius, color: t.muted }}
        >
          {W.sampleField}
        </span>
        <span
          className="flex h-7 items-center px-3 text-[11px] font-semibold"
          style={{ background: bold ? t.ground : t.button.fill, color: bold ? t.link : t.button.ink, borderRadius: t.buttonRadius }}
        >
          {W.sampleButton}
        </span>
      </span>
    </div>
  );
}
