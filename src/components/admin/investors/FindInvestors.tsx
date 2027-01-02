"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from "react";
import {
  CLOSED_MONTHS,
  closedOption,
  FIND_MESSAGES,
  FIND_WORDS,
  findErrorText,
  fromTool,
  goneLine,
  reviewButton,
  showingLine,
  suggestLine,
  tickLabel,
  unnamedLine,
  usageLine,
} from "@/lib/raise/find/words";
import { BRIEF_MESSAGES, searchWith } from "@/lib/raise/brief/words";
import { Badge, Banner, Button, inputClass } from "../connect/ui";
import { ConnectorTile } from "../connectors/ConnectorTile";
import {
  askOf,
  BOARD_IDS,
  firmLines,
  hideSuggestion,
  loadFind,
  markHere,
  namesOf,
  picksFrom,
  reviewFirms,
  searchFirms,
  startPicks,
  takesFocus,
  type FindAnswer,
  type FindAsk,
  type FindPicks,
  type FindRow,
  type FindState,
  type FindTool,
} from "./findApi";

/**
 * Find investors on the investor board (ADR-0051), for admins: one line suggesting a tool to connect
 * while none is, or a Find investors button beside Paste a list once one is. Never both, and neither
 * on a funding board: the server says which (readFindState). The button opens a panel over the
 * board: a few filters, a search only when Search is pressed, and the firms to tick. Review opens the
 * same card a pasted list makes, where an admin adds them. Words: src/lib/raise/find/words.ts.
 *
 * On Find investors' own page (RAISE_BRIEF_ENABLED, InvestorsPanel.tsx) the same two are one of the ways
 * to add more, so there the button and its panel are named by the tool.
 */

type Suggested = Extract<FindState, { show: "suggest" }>["tool"];
type Busy = "searching" | "reviewing" | null;

/** The line, before a tool is connected. No hooks, so a test can press it. */
export function SuggestTool({ tool, error, busy, onHide }: { tool: Suggested; error: string | null; busy: boolean; onHide: () => void }) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm dark:border-neutral-800 dark:bg-neutral-900">
        <ConnectorTile id={tool.connectorId} name={tool.name} initials={tool.initials ?? undefined} icon={tool.icon} size="sm" />
        <p className="min-w-0 flex-1 basis-64 text-neutral-700 dark:text-neutral-300">{suggestLine(tool.name, tool.filters, tool.note)}</p>
        <span className="flex items-center gap-3">
          <Link
            href={`/admin/account/connections/${encodeURIComponent(tool.connectorId)}`}
            className="rounded-md border border-neutral-300 bg-white px-3 py-1 font-medium hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950 dark:hover:bg-neutral-900"
          >
            {FIND_WORDS.connect}
          </Link>
          <button type="button" disabled={busy} onClick={onHide} className="underline underline-offset-2 disabled:opacity-50">
            {FIND_WORDS.notForUs}
          </button>
        </span>
      </div>
      {error ? <Banner tone="err">{error}</Banner> : null}
    </div>
  );
}

/** The button, once a tool is connected. `open`: left out where it goes to another page. No hooks. */
export function FindButton({ open, onPress, buttonRef, children = FIND_WORDS.button }: { open?: boolean; onPress: () => void; buttonRef?: Ref<HTMLButtonElement>; children?: string }) {
  return (
    <button
      id={BOARD_IDS.find}
      ref={buttonRef}
      type="button"
      aria-expanded={open}
      onClick={onPress}
      className="inline-flex items-center gap-1.5 rounded-md border border-neutral-300 px-3 py-1 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
    >
      <Search size={14} aria-hidden /> {children}
    </button>
  );
}

const field = "text-xs font-medium text-neutral-600 dark:text-neutral-400";
const link = "underline underline-offset-2";

function Pick({ id, label, value, disabled, onChange, children }: { id: string; label: string; value: string; disabled: boolean; onChange: (v: string) => void; children: ReactNode }) {
  return (
    <div className="min-w-36 flex-1 space-y-1">
      <label htmlFor={id} className={field}>
        {label}
      </label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={inputClass}>
        {children}
      </select>
    </div>
  );
}

const options = (of: ReadonlyArray<{ value: string; label: string }>, prefix = "") =>
  of.map((o) => (
    <option key={o.value} value={`${prefix}${o.value}`}>
      {o.label}
    </option>
  ));

const BLOCKED: Readonly<Record<NonNullable<FindRow["blocked"]>, string>> = { here: FIND_WORDS.here, repeat: FIND_WORDS.repeat, no_site: FIND_WORDS.noSite };

function FirmRow({ firm, ticked, disabled, onTick }: { firm: FindRow; ticked: boolean; disabled: boolean; onTick: (domain: string, on: boolean) => void }) {
  const lines = firmLines(firm);
  const domain = firm.blocked ? null : firm.domain;
  return (
    <li className="flex items-start gap-3 border-t border-neutral-200 py-2.5 dark:border-neutral-800">
      <input
        type="checkbox"
        aria-label={tickLabel(firm.name)}
        checked={ticked}
        disabled={disabled || !domain}
        onChange={(e) => domain && onTick(domain, e.target.checked)}
        className="mt-1 disabled:opacity-40"
      />
      <div className="min-w-0 flex-1">
        <p>
          <span className="font-medium">{firm.name}</span> {lines.place ? <span className="text-xs text-neutral-500">{lines.place}</span> : null}
        </p>
        {lines.fund ? <p className="text-neutral-600 dark:text-neutral-400">{lines.fund}</p> : null}
        {firm.website || firm.profile ? (
          <p className="flex flex-wrap gap-x-3 text-xs text-neutral-600 dark:text-neutral-400">
            {firm.website ? (
              <a href={firm.website} target="_blank" rel="noopener noreferrer" className={`${link} break-all`}>
                {firm.domain ?? FIND_WORDS.website}
              </a>
            ) : null}
            {firm.profile ? (
              <a href={firm.profile} target="_blank" rel="noopener noreferrer" className={link}>
                {FIND_WORDS.profile}
              </a>
            ) : null}
          </p>
        ) : null}
      </div>
      {firm.blocked ? <Badge>{BLOCKED[firm.blocked]}</Badge> : null}
    </li>
  );
}

/** The panel as it is drawn: the filters, then the firms the last search found. No hooks. */
export function FindPanel({
  tools,
  tool,
  picks,
  answer,
  answerPlaced,
  ticked,
  busy,
  error,
  named = false,
  onTool,
  onPicks,
  onSearch,
  onTick,
  onReview,
  onClose,
}: {
  tools: readonly FindTool[];
  tool: FindTool;
  picks: FindPicks;
  /** The last search's answer, and whether a country was picked for it. */
  answer: FindAnswer | null;
  answerPlaced: boolean;
  ticked: ReadonlySet<string>;
  busy: Busy;
  error: string | null;
  /** Its title names the tool: on Find investors' own page. */
  named?: boolean;
  onTool: (connectionId: string) => void;
  onPicks: (next: Partial<FindPicks>) => void;
  onSearch: (e: FormEvent) => void;
  onTick: (domain: string, on: boolean) => void;
  onReview: () => void;
  onClose: () => void;
}) {
  const waiting = busy !== null;
  const title = named ? searchWith([tool.name]) : FIND_WORDS.button;
  const about = [named ? null : fromTool(tool.name), usageLine(answer?.usage ?? null)].filter(Boolean).join(" · ");
  const started = picksFrom(tool, picks);
  const firms = answer?.firms ?? [];
  return (
    <section ref={takesFocus} tabIndex={-1} aria-label={title} className="space-y-3 rounded-lg border border-neutral-200 p-4 text-sm outline-none dark:border-neutral-800">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <ConnectorTile id={tool.connectorId} name={tool.name} initials={tool.initials ?? undefined} icon={tool.icon} size="sm" />
        <h3 className="font-semibold">{title}</h3>
        {about ? <p className="text-neutral-500">{about}</p> : null}
        <button type="button" onClick={onClose} className={`ml-auto ${link}`}>
          {FIND_WORDS.close}
        </button>
      </div>
      <form onSubmit={onSearch} className="flex flex-wrap items-end gap-3" aria-label={title}>
        {tools.length > 1 ? (
          <Pick id="find-tool" label={FIND_WORDS.tool} value={tool.connectionId} disabled={waiting} onChange={onTool}>
            {tools.map((t) => (
              <option key={t.connectionId} value={t.connectionId}>
                {t.name}
              </option>
            ))}
          </Pick>
        ) : null}
        {tool.stages.length ? (
          <Pick id="find-stage" label={FIND_WORDS.stage} value={picks.stage} disabled={waiting} onChange={(stage) => onPicks({ stage })}>
            <option value="">{FIND_WORDS.anyStage}</option>
            {options(tool.stages)}
          </Pick>
        ) : null}
        {tool.sectors.length ? (
          <Pick id="find-sector" label={FIND_WORDS.sector} value={picks.sector} disabled={waiting} onChange={(sector) => onPicks({ sector })}>
            <option value="">{FIND_WORDS.anySector}</option>
            {options(tool.sectors)}
          </Pick>
        ) : null}
        {tool.regions.length || tool.countries.length ? (
          <Pick id="find-where" label={FIND_WORDS.where} value={picks.where} disabled={waiting} onChange={(where) => onPicks({ where })}>
            <option value="">{FIND_WORDS.anywhere}</option>
            {tool.regions.length ? <optgroup label={FIND_WORDS.regions}>{options(tool.regions, "region:")}</optgroup> : null}
            {tool.countries.length ? <optgroup label={FIND_WORDS.countries}>{options(tool.countries, "country:")}</optgroup> : null}
          </Pick>
        ) : null}
        {tool.closed ? (
          <Pick id="find-closed" label={FIND_WORDS.closed} value={picks.closed} disabled={waiting} onChange={(closed) => onPicks({ closed })}>
            <option value="">{FIND_WORDS.anyTime}</option>
            {options(CLOSED_MONTHS.map((m) => ({ value: String(m), label: closedOption(m) })))}
          </Pick>
        ) : null}
        <Button type="submit" tone="primary" disabled={waiting}>
          {busy === "searching" ? FIND_WORDS.searching : FIND_WORDS.search}
        </Button>
      </form>
      {started ? <p className="text-xs text-neutral-500">{started}</p> : null}
      {firms.length ? (
        <ul>
          {firms.map((f, i) => (
            <FirmRow key={`${f.domain ?? f.name}:${i}`} firm={f} ticked={!f.blocked && !!f.domain && ticked.has(f.domain)} disabled={waiting} onTick={onTick} />
          ))}
        </ul>
      ) : null}
      {/* Read out as it changes: how the search went, never the whole list of firms. */}
      <div aria-live="polite" className="space-y-2">
        {error ? <Banner tone="err">{error}</Banner> : null}
        {busy === "searching" ? (
          <p className="text-xs text-neutral-500">{FIND_WORDS.searching}</p>
        ) : !answer ? (
          error ? null : <p className="text-xs text-neutral-500">{FIND_WORDS.before}</p>
        ) : !firms.length ? (
          <p className="text-neutral-600 dark:text-neutral-400">{FIND_WORDS.none}</p>
        ) : (
          <p className="text-xs text-neutral-500">
            {showingLine(firms.length, answer.matched, answer.more, tool.countries.length && !answerPlaced ? "country" : "filter")}
            {answer.unnamed ? ` ${unnamedLine(answer.unnamed)}` : ""}
          </p>
        )}
      </div>
      {firms.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button tone="primary" disabled={waiting || !ticked.size} onClick={onReview}>
            {busy === "reviewing" ? FIND_WORDS.reviewing : reviewButton(ticked.size)}
          </Button>
          <span className="text-xs text-neutral-500">{FIND_WORDS.uses}</span>
        </div>
      ) : null}
    </section>
  );
}

/**
 * What the board draws for finding investors: `button` beside its other buttons, `below` under its
 * header (the suggestion, or the panel while it is open). Nothing loads while `on` is false.
 * `addedFirms`: a new array once a list was added. Its firms are in Companies now, so they can't be
 * ticked again; the rest of the search stays, as another search uses one of the brand's reads.
 * `opens`: open the panel now, or as soon as a tool is found to search with, told back with `onOpened`.
 * When the tools can't load it says so, as the search was asked for. `named`: on Find investors' own
 * page, where the button and the panel are named by the tool, and it always says so. `since`: a new
 * number each time what the brand is raising was saved, as the filters start from it.
 */
export function useFindInvestors({
  on,
  onReview,
  addedFirms,
  opens,
  onOpened,
  named = false,
  since = 0,
}: {
  on: boolean;
  onReview: (batchId: string, notice: string | null) => void;
  addedFirms?: readonly string[];
  opens: boolean;
  onOpened: () => void;
  named?: boolean;
  since?: number;
}): { button: ReactNode; below: ReactNode } {
  const [state, setState] = useState<FindState>({ show: "nothing" });
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [connectionId, setConnectionId] = useState<string | null>(null);
  const [picks, setPicks] = useState<FindPicks>({ stage: "", sector: "", where: "", closed: "" });
  /** The last answer with the filters it was asked with: a review repeats those, whatever the selects say now. */
  const [found, setFound] = useState<{ ask: FindAsk; answer: FindAnswer } | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<Busy>(null);
  const [hiding, setHiding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** A search is on screen, or on its way: its filters stay as they are. */
  const searched = useRef(false);
  useEffect(() => {
    searched.current = !!found || busy === "searching";
  }, [found, busy]);

  useEffect(() => {
    if (!on || !opens) return;
    setOpen(true);
    onOpened();
  }, [on, opens, onOpened]);

  useEffect(() => {
    if (!on) return;
    let live = true;
    // A suggestion or a button that can't load is left out, unless the search was asked for: the board works without it.
    void loadFind().then((r) => {
      if (!live) return;
      setFailed(!r.ok);
      if (!r.ok) return;
      setState(r.data);
      if (r.data.show === "button" && r.data.tools[0] && !searched.current) {
        setConnectionId(r.data.tools[0].connectionId);
        setPicks(startPicks(r.data.tools[0]));
      }
    });
    return () => {
      live = false;
    };
  }, [on, since]);

  useEffect(() => {
    if (!addedFirms?.length) return;
    setFound((f) => f && { ...f, answer: { ...f.answer, firms: markHere(f.answer.firms, addedFirms) } });
    setTicked((t) => new Set([...t].filter((domain) => !addedFirms.includes(domain))));
  }, [addedFirms]);

  if (on && (open || named) && failed && state.show === "nothing") {
    return {
      button: null,
      below: (
        <div role="alert">
          <Banner tone="err">{(named ? BRIEF_MESSAGES : FIND_MESSAGES).tools_not_loaded}</Banner>
        </div>
      ),
    };
  }
  if (!on || state.show === "nothing") return { button: null, below: null };

  if (state.show === "suggest") {
    const hide = async () => {
      setHiding(true);
      setError(null);
      const r = await hideSuggestion();
      setHiding(false);
      if (r.ok) setState({ show: "nothing" });
      else setError(findErrorText(r.data));
    };
    return { button: null, below: <SuggestTool tool={state.tool} error={error} busy={hiding} onHide={() => void hide()} /> };
  }

  const tool = state.tools.find((t) => t.connectionId === connectionId) ?? state.tools[0];
  if (!tool) return { button: null, below: null };

  const clear = () => {
    setFound(null);
    setTicked(new Set());
    setError(null);
  };
  const pickTool = (id: string) => {
    const next = state.tools.find((t) => t.connectionId === id);
    if (!next) return;
    setConnectionId(id);
    setPicks(startPicks(next));
    clear();
  };
  const search = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const ask = askOf(picks);
    clear();
    setBusy("searching");
    const r = await searchFirms(tool.connectionId, ask);
    setBusy(null);
    if (r.ok) setFound({ ask, answer: r.data });
    else setError(findErrorText(r.data));
  };
  const review = async () => {
    if (busy || !found || !ticked.size) return;
    setError(null);
    setBusy("reviewing");
    const r = await reviewFirms(tool.connectionId, found.ask, [...ticked]);
    setBusy(null);
    // The second search used a read, whether or not it made a card.
    const usage = r.data?.usage;
    if (usage) setFound({ ...found, answer: { ...found.answer, usage } });
    if (!r.ok) return setError(findErrorText(r.data));
    const { batch, gone } = r.data;
    onReview(batch.id, gone.length ? goneLine(namesOf(found.answer.firms, gone)) : null);
  };

  return {
    button: (
      <FindButton open={open} onPress={() => setOpen((o) => !o)} buttonRef={button}>
        {named ? searchWith(state.tools.map((t) => t.name)) : undefined}
      </FindButton>
    ),
    below: open ? (
      <FindPanel
        named={named}
        tools={state.tools}
        tool={tool}
        picks={picks}
        answer={found?.answer ?? null}
        answerPlaced={!!found?.ask.country}
        ticked={ticked}
        busy={busy}
        error={error}
        onTool={pickTool}
        onPicks={(next) => setPicks((p) => ({ ...p, ...next }))}
        onSearch={(e) => void search(e)}
        onTick={(domain, on) =>
          setTicked((t) => {
            const next = new Set(t);
            if (on) next.add(domain);
            else next.delete(domain);
            return next;
          })
        }
        onReview={() => void review()}
        onClose={() => {
          setOpen(false);
          button.current?.focus();
        }}
      />
    ) : null,
  };
}
