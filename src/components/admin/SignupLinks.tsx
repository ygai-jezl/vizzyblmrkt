"use client";

import { useState } from "react";
import { SIGNUP_LINK_DEFAULTS, SIGNUP_LINK_LIMITS, type SignupBrandRow, type SignupLinkLists, type SignupLinkRow } from "@/lib/signupLinks/types";
import { brandLine, linkLine, SIGNUP_LINKS_ERRORS, SIGNUP_LINKS_WORDS as W } from "@/lib/signupLinks/words";
import { Badge, Banner, Button, Field, inputClass, Section } from "./connect/ui";

/** What somebody pressed, asked about first: ending a link, stopping a brand, starting it again. */
type Ask = { action: "end" | "stop" | "start"; id: string } | null;
/** What went wrong, or is left to do, and what Try again presses. */
type Problem = { text: string; again?: Ask } | null;

const named = (text: string, name: string) => text.replace("{name}", () => name);
const errorWords = (code: unknown): string => (typeof code === "string" && Object.hasOwn(SIGNUP_LINKS_ERRORS, code) ? SIGNUP_LINKS_ERRORS[code as keyof typeof SIGNUP_LINKS_ERRORS] : SIGNUP_LINKS_ERRORS.failed);

const ASKS = {
  end: { question: W.endConfirm, yes: W.end, busy: W.ending, danger: true },
  stop: { question: W.stopConfirm, yes: W.stop, busy: W.stopping, danger: true },
  start: { question: W.startConfirm, yes: W.start, busy: W.starting, danger: false },
} as const;

/**
 * Sign-up links for the people who run this copy: New link, Copy link and End it, and Stop and Start
 * again for the brands made with one, each asked first where it changes something for others.
 */
export function SignupLinks({ initial, everything }: { initial: SignupLinkLists; everything: boolean }) {
  const [lists, setLists] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [ask, setAsk] = useState<Ask>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);

  /** Sends one change and loads the lists again. Answers whether it was done. */
  async function send(body: Record<string, unknown>, name: string, again?: Ask): Promise<boolean> {
    setBusy(true);
    setProblem(null);
    const res = await fetch("/api/admin/signup-links", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { error?: string; left?: string | null } | null;
    if (!res?.ok) {
      setBusy(false);
      setProblem({ text: named(errorWords(out?.error), name) });
      return false;
    }
    const fresh = await fetch("/api/admin/signup-links").then((r) => (r.ok ? (r.json() as Promise<SignupLinkLists>) : null)).catch(() => null);
    setBusy(false);
    if (fresh) setLists(fresh);
    // Stopping again finishes what it left. A start's pages follow on their own.
    if (out?.left) setProblem({ text: named(errorWords(out.left), name), ...(again?.action === "stop" ? { again } : {}) });
    else if (!fresh) setProblem({ text: SIGNUP_LINKS_ERRORS.not_shown });
    return true;
  }

  async function act(what: NonNullable<Ask>) {
    const row = what.action === "end" ? lists.links.find((l) => l.id === what.id) : lists.brands.find((b) => b.id === what.id);
    await send(what.action === "end" ? { action: "end", linkId: what.id } : { action: what.action, brandId: what.id }, row?.name ?? what.id, what);
    setAsk(null);
  }

  const confirm = (row: { id: string; name: string }) => {
    if (ask?.id !== row.id) return null;
    const words = ASKS[ask.action];
    return (
      <div role="dialog" aria-label={words.yes} className="space-y-2 rounded-md border border-neutral-300 p-3 dark:border-neutral-700">
        <p className="text-sm">{named(words.question, row.name)}</p>
        <div className="flex gap-2">
          <Button tone={words.danger ? "danger" : "primary"} disabled={busy} onClick={() => void act(ask)}>
            {busy ? words.busy : words.yes}
          </Button>
          <Button disabled={busy} onClick={() => setAsk(null)}>
            {W.cancel}
          </Button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl space-y-1">
          <h2 className="text-sm font-semibold">{W.title}</h2>
          <p className="text-sm text-neutral-500">{W.intro}</p>
          {everything ? <p className="text-sm text-neutral-500">{W.everything}</p> : null}
        </div>
        {adding ? null : (
          <Button tone="primary" disabled={busy} onClick={() => setAdding(true)}>
            {W.newLink}
          </Button>
        )}
      </div>
      <div aria-live="polite">
        {problem ? (
          <div className="space-y-2">
            <Banner tone="err">{problem.text}</Banner>
            {problem.again ? (
              <Button disabled={busy} onClick={() => void act(problem.again!)}>
                {W.tryAgain}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {adding ? (
        <NewLink
          busy={busy}
          onCancel={() => {
            setAdding(false);
            setProblem(null);
          }}
          onMake={async (link) => {
            if (await send({ action: "make", ...link }, link.name)) setAdding(false);
          }}
        />
      ) : null}
      <Section title={W.links}>
        <Rows none={W.noLinks} rows={lists.links}>
          {(link) => (
            <LinkRow key={link.id} link={link} now={lists.now} busy={busy} onEnd={() => setAsk({ action: "end", id: link.id })}>
              {confirm(link)}
            </LinkRow>
          )}
        </Rows>
      </Section>
      <Section title={W.brands}>
        <Rows none={W.noBrands} rows={lists.brands}>
          {(brand) => (
            <BrandRow key={brand.id} brand={brand} now={lists.now} busy={busy} onAsk={(action) => setAsk({ action, id: brand.id })}>
              {confirm(brand)}
            </BrandRow>
          )}
        </Rows>
      </Section>
    </div>
  );
}

function Rows<T>({ none, rows, children }: { none: string; rows: T[]; children: (row: T) => React.ReactNode }) {
  if (rows.length === 0) return <p className="text-sm text-neutral-500">{none}</p>;
  return <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">{rows.map(children)}</ul>;
}

/** What a new link is called, how many places it has and how long it is open. */
function NewLink({ busy, onMake, onCancel }: { busy: boolean; onMake: (link: { name: string; places: number; days: number }) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [places, setPlaces] = useState<number>(SIGNUP_LINK_DEFAULTS.places);
  const [days, setDays] = useState<number>(SIGNUP_LINK_DEFAULTS.days);
  return (
    <Section title={W.newLink}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          onMake({ name: name.trim(), places, days });
        }}
      >
        <Field label={W.name} hint={W.nameHint}>
          <input className={inputClass} required autoFocus maxLength={SIGNUP_LINK_LIMITS.name} value={name} disabled={busy} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={W.places} hint={W.placesHint}>
            <input className={inputClass} type="number" required min={1} max={SIGNUP_LINK_LIMITS.places} step={1} value={Number.isNaN(places) ? "" : places} disabled={busy} onChange={(e) => setPlaces(e.target.valueAsNumber)} />
          </Field>
          <Field label={W.days} hint={W.daysHint}>
            <input className={inputClass} type="number" required min={1} max={SIGNUP_LINK_LIMITS.days} step={1} value={Number.isNaN(days) ? "" : days} disabled={busy} onChange={(e) => setDays(e.target.valueAsNumber)} />
          </Field>
        </div>
        <div className="flex gap-2">
          <Button type="submit" tone="primary" disabled={busy}>
            {busy ? W.making : W.make}
          </Button>
          <Button disabled={busy} onClick={onCancel}>
            {W.cancel}
          </Button>
        </div>
      </form>
    </Section>
  );
}

const TONES = { open: "green", full: "amber", ended: "neutral" } as const;

function LinkRow({ link, now, busy, onEnd, children }: { link: SignupLinkRow; now: string; busy: boolean; onEnd: () => void; children: React.ReactNode }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);

  async function copy(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setCopied("yes");
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setCopied("no");
    }
  }

  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <span className="break-words">{link.name}</span>
            <Badge tone={TONES[link.state]}>{W.states[link.state]}</Badge>
          </p>
          <p className="text-sm text-neutral-500">{linkLine(link, now)}</p>
        </div>
        {link.address ? (
          <div className="flex gap-2">
            <Button aria-label={`${W.copy}: ${link.name}`} onClick={() => void copy(link.address!)}>
              {copied === "yes" ? W.copied : W.copy}
            </Button>
            <Button tone="danger" aria-label={`${W.end}: ${link.name}`} disabled={busy} onClick={onEnd}>
              {W.end}
            </Button>
          </div>
        ) : null}
      </div>
      {copied === "no" && link.address ? (
        <label className="block space-y-1 text-sm">
          <span>{W.copyFailed}</span>
          <input className={inputClass} readOnly value={link.address} onFocus={(e) => e.target.select()} />
        </label>
      ) : null}
      {children}
    </li>
  );
}

function BrandRow({ brand, now, busy, onAsk, children }: { brand: SignupBrandRow; now: string; busy: boolean; onAsk: (action: "stop" | "start") => void; children: React.ReactNode }) {
  const action = brand.state === "open" ? "stop" : brand.state === "stopped" ? "start" : null;
  return (
    <li className="space-y-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium">{brand.name}</p>
          <p className="text-sm text-neutral-500">{brandLine(brand, now)}</p>
        </div>
        {action ? (
          <Button tone={action === "stop" ? "danger" : "secondary"} aria-label={`${W[action]}: ${brand.name}`} disabled={busy} onClick={() => onAsk(action)}>
            {W[action]}
          </Button>
        ) : null}
      </div>
      {children}
    </li>
  );
}
