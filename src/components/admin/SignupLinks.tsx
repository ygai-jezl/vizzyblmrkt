"use client";

import { useEffect, useId, useRef, useState } from "react";
import { SIGNUP_LINK_DEFAULTS, SIGNUP_LINK_LIMITS, type SignupBrandRow, type SignupLinkLists, type SignupLinkRow } from "@/lib/signupLinks/types";
import { brandLine, linkLine, SIGNUP_LINKS_ERRORS, SIGNUP_LINKS_WORDS as W } from "@/lib/signupLinks/words";
import { Badge, Banner, Button, Field, inputClass, Section } from "./connect/ui";

/** What somebody pressed, asked about first: ending a link, stopping a brand, starting it again. */
type Ask = { action: "end" | "stop" | "start"; id: string };
/** What went wrong, or what a Stop left to do, which Try again finishes. */
type Problem = { text: string; again?: Ask };

/** The row of a problem that is about none. */
const PAGE = "page";
/** The button that opens the form. */
const NEW_LINK = "new-link";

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
 *
 * What comes up takes the focus, and so does the row, or New link, once that is answered or put away.
 * So somebody with a keyboard or a screen reader is where the change is and hears how it stands now.
 */
export function SignupLinks({ initial, everything }: { initial: SignupLinkLists; everything: boolean }) {
  const [lists, setLists] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<Record<string, Problem>>({});
  const [answered, setAnswered] = useState<{ row: string } | null>(null);

  useEffect(() => {
    if (answered) document.getElementById(answered.row)?.focus();
  }, [answered]);

  /** Sends one change and loads the lists again, also after a no: what was done can differ from what was answered. */
  async function send(body: Record<string, unknown>, name: string): Promise<{ done: boolean; id?: string; left: boolean; problem: string | null }> {
    setBusy(true);
    const res = await fetch("/api/admin/signup-links", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as { id?: string; error?: string; left?: string | null } | null;
    const fresh = await fetch("/api/admin/signup-links").then((r) => (r.ok ? (r.json() as Promise<SignupLinkLists>) : null)).catch(() => null);
    setBusy(false);
    if (fresh) setLists(fresh);
    const done = Boolean(res?.ok);
    const code = done ? out?.left ?? (fresh ? null : "not_shown") : out?.error ?? "no_answer";
    return { done, id: out?.id, left: Boolean(out?.left), problem: code && named(errorWords(code), name) };
  }

  /** What was said goes once something else is pressed, but for a Stop that isn't finished: that stays with its brand. */
  const unfinished = () => Object.fromEntries(Object.entries(problems).filter(([id, { again }]) => again && lists.brands.some((brand) => brand.id === id && brand.state === "stopped")));
  const say = (row: string, problem: Problem | null) => setProblems(({ [row]: _was, ...others }) => (problem ? { ...others, [row]: problem } : others));

  function question(action: Ask["action"], id: string) {
    setProblems(unfinished());
    setAsk({ action, id });
  }

  async function act(what: Ask) {
    const { name } = (what.action === "end" ? lists.links : lists.brands).find((row) => row.id === what.id) ?? { name: what.id };
    const { left, problem: text } = await send(what.action === "end" ? { action: "end", linkId: what.id } : { action: what.action, brandId: what.id }, name);
    setAsk(null);
    // Stopping again finishes what it left. A start's pages follow on their own.
    say(what.id, text ? { text, ...(left && what.action === "stop" ? { again: what } : {}) } : null);
    if (!text) setAnswered({ row: what.id });
  }

  async function make(link: { name: string; places: number; days: number }) {
    setProblems(unfinished());
    const { done, id, problem: text } = await send({ action: "make", ...link }, link.name);
    if (done) setAdding(false);
    if (text) say(PAGE, { text });
    else if (id) setAnswered({ row: id });
  }

  /** With its question back in its place, which says Stopping… and has the focus meanwhile. */
  function tryAgain(what: Ask) {
    setAsk(what);
    void act(what);
  }

  /** Under a row: what was asked about it, or what went wrong with it. */
  const under = (row: { id: string; name: string }) => {
    if (ask?.id === row.id) {
      return (
        <Question
          action={ask.action}
          name={row.name}
          busy={busy}
          onYes={() => void act(ask)}
          onCancel={() => {
            setAsk(null);
            setAnswered({ row: row.id });
          }}
        />
      );
    }
    const problem = problems[row.id];
    return problem ? <Trouble problem={problem} busy={busy} onAgain={tryAgain} /> : null;
  };
  /** About no row, or about one that has gone. */
  const onTheirOwn = Object.entries(problems).filter(([id]) => ![...lists.links, ...lists.brands].some((row) => row.id === id));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl space-y-1">
          <h2 className="text-sm font-semibold">{W.title}</h2>
          <p className="text-sm text-neutral-500">{W.intro}</p>
          {everything ? <p className="text-sm text-neutral-500">{W.everything}</p> : null}
        </div>
        {adding ? null : (
          <Button id={NEW_LINK} tone="primary" disabled={busy} onClick={() => setAdding(true)}>
            {W.newLink}
          </Button>
        )}
      </div>
      {onTheirOwn.map(([id, problem]) => (
        <Trouble key={id} problem={problem} busy={busy} onAgain={tryAgain} />
      ))}
      {adding ? (
        <NewLink
          busy={busy}
          onCancel={() => {
            setAdding(false);
            say(PAGE, null);
            setAnswered({ row: NEW_LINK });
          }}
          onMake={(link) => void make(link)}
        />
      ) : null}
      <Section title={W.links}>
        <Rows none={W.noLinks} rows={lists.links} more={lists.more.links}>
          {(link) => (
            <LinkRow key={link.id} link={link} now={lists.now} busy={busy} onEnd={() => question("end", link.id)}>
              {under(link)}
            </LinkRow>
          )}
        </Rows>
      </Section>
      <Section title={W.brands}>
        <Rows none={W.noBrands} rows={lists.brands} more={lists.more.brands}>
          {(brand) => (
            <BrandRow key={brand.id} brand={brand} now={lists.now} busy={busy} onAsk={(action) => question(action, brand.id)}>
              {under(brand)}
            </BrandRow>
          )}
        </Rows>
      </Section>
    </div>
  );
}

function Rows<T>({ none, rows, more, children }: { none: string; rows: T[]; more: boolean; children: (row: T) => React.ReactNode }) {
  if (rows.length === 0) return <p className="text-sm text-neutral-500">{none}</p>;
  return (
    <>
      <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">{rows.map(children)}</ul>
      {more ? <p className="text-sm text-neutral-500">{W.newest}</p> : null}
    </>
  );
}

/** The focus, as soon as it is there. */
function useFocus() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return box;
}

function Question({ action, name, busy, onYes, onCancel }: { action: Ask["action"]; name: string; busy: boolean; onYes: () => void; onCancel: () => void }) {
  const words = ASKS[action];
  const question = useId();
  return (
    <div
      ref={useFocus()}
      tabIndex={-1}
      role="dialog"
      aria-label={words.yes}
      aria-describedby={question}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) onCancel();
      }}
      className="space-y-2 rounded-md border border-neutral-300 p-3 dark:border-neutral-700"
    >
      <p id={question} className="text-sm">
        {named(words.question, name)}
      </p>
      <div className="flex gap-2">
        <Button tone={words.danger ? "danger" : "primary"} disabled={busy} onClick={onYes}>
          {busy ? words.busy : words.yes}
        </Button>
        <Button disabled={busy} onClick={onCancel}>
          {W.cancel}
        </Button>
      </div>
    </div>
  );
}

function Trouble({ problem, busy, onAgain }: { problem: Problem; busy: boolean; onAgain: (again: Ask) => void }) {
  const { text, again } = problem;
  return (
    <div ref={useFocus()} tabIndex={-1} className="space-y-2">
      <Banner tone="err">{text}</Banner>
      {again ? (
        <Button disabled={busy} onClick={() => onAgain(again)}>
          {W.tryAgain}
        </Button>
      ) : null}
    </div>
  );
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
  const [copied, setCopied] = useState(false);
  /** How often the browser wouldn't since it last did: each time, the address to copy by hand takes the focus. */
  const [refused, setRefused] = useState(0);

  async function copy(address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setRefused(0);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
      setRefused((n) => n + 1);
    }
  }

  return (
    <li id={link.id} tabIndex={-1} className="space-y-2 py-3">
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
            <Button aria-label={`${copied ? W.copied : W.copy}: ${link.name}`} onClick={() => void copy(link.address!)}>
              {copied ? W.copied : W.copy}
            </Button>
            <Button tone="danger" aria-label={`${W.end}: ${link.name}`} disabled={busy} onClick={onEnd}>
              {W.end}
            </Button>
          </div>
        ) : null}
      </div>
      {refused && link.address ? (
        <label key={refused} className="block space-y-1 text-sm">
          <span>{W.copyFailed}</span>
          <input className={inputClass} readOnly autoFocus value={link.address} onFocus={(e) => e.target.select()} />
        </label>
      ) : null}
      {children}
    </li>
  );
}

function BrandRow({ brand, now, busy, onAsk, children }: { brand: SignupBrandRow; now: string; busy: boolean; onAsk: (action: "stop" | "start") => void; children: React.ReactNode }) {
  const action = brand.state === "open" ? "stop" : brand.state === "stopped" ? "start" : null;
  return (
    <li id={brand.id} tabIndex={-1} className="space-y-2 py-3">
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
