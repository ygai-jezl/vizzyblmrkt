"use client";

import { useState } from "react";
import { Modal } from "@/components/admin/email/Modal";
import { measureOf, readsOf, windowsAt, type MeasureKey } from "@/lib/metrics/measures";
import { pendingServerBlock, typedLocalBlock, type PendingRequest } from "@/lib/raise/docs/edit";
import type { MenuLine } from "@/lib/raise/docs/evidence";
import { uniqueRows, type EvidenceView, type TypeAs } from "@/lib/raise/docs/evidenceView";
import { lastFullMonth, lastMonths, monthOfLabel, typedPeriodWords } from "@/lib/raise/docs/text";
import { FIRST_CURRENCIES, MONTH_AMOUNTS, RAISE_DOC_LIMITS as L, TYPED_ABOUT, type Currency, type MetricBlock, type SectionKey } from "@/lib/raise/docs/types";
import { BLOCK_NAME, EDITOR_WORDS, NUMBER_DIALOG, TYPED_LINES } from "@/lib/raise/docs/words";
import { typedSignError, typedValue } from "./InsertNumberDialog";

const FIELD = "w-full rounded-md border border-neutral-300 px-2 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-900";
const GROUP = "text-xs font-medium uppercase tracking-wide text-neutral-500";

type Row = { label: string; value: string };

/** One way to read a number: one figure over a window, or a chart by week or month. */
export interface WindowOption {
  label: string;
  grain: "total" | "week" | "month";
  weeks?: 4 | 8 | 12;
  months?: 3 | 6 | 12;
  days?: 28 | 90;
}

/**
 * The windows and charts the registry offers for a number, one figure first. With a tool's month
 * rows (CONNECTOR_MONTHS_ENABLED), more months, and a chart by month over the most months the reader
 * fills at that grain (12 for revenue), and a level's months only as that chart. Off, as before.
 */
export function windowOptions(key: MeasureKey, monthRows = false): WindowOption[] {
  const e = measureOf(key);
  const { grains, windows: w } = readsOf(e, monthRows);
  const chartMonths = windowsAt(e, monthRows, "month")?.months ?? [];
  const out: WindowOption[] = [];
  for (const weeks of w?.weeks ?? []) out.push({ label: NUMBER_DIALOG.weeks[weeks as 4 | 8 | 12] ?? `${weeks}`, grain: "total", weeks: weeks as 4 | 8 | 12 });
  // A level (recurring revenue, customers) is one figure as of a day: its months are only a chart.
  if (!monthRows || e.kind !== "level") for (const months of w?.months ?? []) out.push({ label: NUMBER_DIALOG.months[months as 3 | 6 | 12], grain: "total", months: months as 3 | 6 | 12 });
  for (const days of w?.days ?? []) out.push({ label: NUMBER_DIALOG.days[days as 28 | 90], grain: "total", days: days as 28 | 90 });
  if (!out.length) out.push({ label: NUMBER_DIALOG.asOne, grain: "total" });
  if (grains.includes("week")) out.push({ label: NUMBER_DIALOG.byWeek, grain: "week", weeks: 12 });
  if (!monthRows) {
    if (e.grains.includes("month") && w?.months?.length) out.push({ label: NUMBER_DIALOG.byMonth, grain: "month", months: 12 });
  } else if (grains.includes("month") && chartMonths.length) out.push({ label: NUMBER_DIALOG.byMonth, grain: "month", months: Math.max(...chartMonths) as 3 | 6 | 12 });
  return out;
}

/** A menu line's name, with its launch or product. */
export function lineName(l: MenuLine): string {
  const n = BLOCK_NAME[l.key];
  return typeof n === "function" ? n(l.subject ?? "") : n;
}

/** The menu in the dialog's groups: this slide's first, then YouGrow's own, then a tool's. */
export function groupsOf(menu: readonly MenuLine[], section: SectionKey) {
  const forSlide = menu.filter((l) => l.section === section);
  const rest = menu.filter((l) => l.section !== section);
  return { forSlide, more: rest.filter((l) => !l.connectionId), tools: rest.filter((l) => l.connectionId) };
}

/** The numbers a person may say a typed one is: what this deck's readers look for first, then the rest. */
export function typedChoices(evidence: EvidenceView | null): MeasureKey[] {
  const first = evidence ? uniqueRows(evidence).flatMap((r) => (r.typeAs ? [r.typeAs.about] : [])) : [];
  const out = [...new Set([...first, ...(evidence?.outline === "lender_loan" ? [] : TYPED_ABOUT)])];
  return out.filter((k) => TYPED_ABOUT.includes(k));
}

/** The 12 months a run of months is typed over: the last 12 for what happened, the next 12 for a forecast. */
export function monthsFor(about: MeasureKey | null, now: Date): string[] {
  if (about === "cashFlowForecast" || about === "salesForecast") {
    return lastMonths(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 12, 1)));
  }
  return lastMonths(now);
}

/**
 * One pasted line as a label and a figure. A tab or a semicolon splits columns. Otherwise a month
 * first ("Jan 2026,450", "Oct 2026, 5,900"), else a label up to where the rest is one figure ("Week
 * 3 4,100", "Q1,450"), or a figure on its own ("4,100").
 */
export function splitLine(line: string): { label: string; value: number | null } {
  const cols = line.includes("\t") ? line.split("\t") : line.includes(";") ? line.split(";") : null;
  if (cols) {
    const parts = cols.map((p) => p.trim()).filter(Boolean);
    return { label: parts.slice(0, -1).join(" ").slice(0, 24), value: typedValue(parts[parts.length - 1] ?? "") };
  }
  if (!/[A-Za-z]/.test(line)) return { label: "", value: typedValue(line) };
  // A month first ("Jan 2026", "2026-01", "01/2026"), then its figure.
  const month = /^([A-Za-z]{3,9}\.?\s+\d{4}|\d{4}-\d{1,2}|\d{1,2}\/\d{4})[\s,:]+(.+)$/.exec(line.trim());
  if (month && monthOfLabel(month[1]!)) return { label: month[1]!.slice(0, 24), value: typedValue(month[2]!) };
  // Any other label: up to the first comma or space after which the rest is one figure with no spaces.
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== "," && line[i] !== " ") continue;
    const label = line.slice(0, i).trim().replace(/,$/, "");
    const rest = line.slice(i + 1).trim();
    const value = typedValue(rest);
    if (/[A-Za-z]/.test(label) && value !== null && !/\s/.test(rest.replace(/^["£$€₹]\s*/, "").replace(/^(?:US|CA|AU|NZ|[CAS])\$\s*/i, ""))) return { label: label.slice(0, 24), value };
  }
  return { label: line.trim().slice(0, 24), value: null };
}

/**
 * Rows pasted from a sheet: "Oct 2026<tab>5,200", "Oct 2026,5200" or just "5200" a line. Figures on
 * their own take the months in order. Lines with no figure are left out; at most the last 12 stay.
 */
export function pasteRows(text: string, months: readonly string[]): Row[] {
  const got = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map(splitLine)
    .filter((r): r is { label: string; value: number } => r.value !== null);
  if (got.every((r) => r.label)) return got.slice(-L.series).map((r) => ({ label: r.label, value: String(r.value) }));
  // Figures only, oldest first: they take the last months in order.
  const last = months.slice(-Math.min(got.length, L.series));
  return got.slice(-L.series).map((r, i) => ({ label: typedPeriodWords(last[i] ?? months[months.length - 1]!, false), value: String(r.value) }));
}

export interface InsertNumberMenuProps {
  open: boolean;
  menu: readonly MenuLine[];
  evidence: EvidenceView | null;
  section: SectionKey;
  /** The deck's currency: its last amount's. */
  currency: Currency | null;
  /** The currencies an amount can be in here (DeckView.currencies). */
  currencies?: readonly Currency[];
  /** Opened from a Need's Type it: what it shows, and whether by month. */
  preset?: TypeAs | null;
  now: Date;
  onClose: () => void;
  onInsert: (b: MetricBlock) => void;
}

/**
 * Insert a number with RAISE_NUMBERS_ENABLED: the numbers this slide's readers look for first, then
 * the rest of YouGrow's own, then a tool's, each filled by the server when the slide is saved; the
 * numbers a tool could give with where to connect or share it; and a typed number that says what it
 * shows, its month and currency, typed month by month or pasted from a sheet.
 */
export function InsertNumberMenu({ open, menu, evidence, section, currency: deckCurrency, currencies = FIRST_CURRENCIES, preset, now, onClose, onInsert }: InsertNumberMenuProps) {
  const groups = groupsOf(menu, section);
  const firstLine = groups.forSlide[0] ?? groups.more[0] ?? groups.tools[0] ?? null;
  const [pick, setPick] = useState<string>(preset || !firstLine ? "typed" : firstLine.ref);
  const [win, setWin] = useState(0);
  const choices = typedChoices(evidence);
  const [about, setAbout] = useState<MeasureKey | "">(preset?.about ?? "");
  const [name, setName] = useState(preset ? (BLOCK_NAME[preset.about] as string) : "");
  const [value, setValue] = useState("");
  const [unit, setUnit] = useState<MetricBlock["unit"]>(preset?.unit ?? "count");
  const [currency, setCurrency] = useState<Currency>(deckCurrency ?? "GBP");
  const [period, setPeriod] = useState(lastFullMonth(now));
  const [from, setFrom] = useState("");
  const [several, setSeveral] = useState(preset?.series === true);
  const months = monthsFor(preset?.about ?? null, now);
  const [rows, setRows] = useState<Row[]>(() => months.map((m) => ({ label: typedPeriodWords(m, false), value: "" })));
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const [error, setError] = useState<string | null>(null);

  const line = menu.find((l) => l.ref === pick) ?? null;
  const windows = line ? windowOptions(line.key, line.monthRows === true) : [];
  const notConnected = evidence ? uniqueRows(evidence).filter((r) => r.state === "not_connected" || r.state === "not_shared" || r.state === "failed") : [];
  const aboutKey = about === "" ? null : about;
  const aboutUnit = aboutKey ? measureOf(aboutKey).unit : null;
  const fixedUnit: MetricBlock["unit"] | null = aboutUnit === null ? null : aboutUnit === "change" ? "percent" : aboutUnit;
  const shownUnit = fixedUnit ?? unit;
  const monthly = aboutKey !== null && MONTH_AMOUNTS.has(aboutKey);

  function chooseAbout(k: MeasureKey | "") {
    setAbout(k);
    if (k) {
      setName(BLOCK_NAME[k] as string);
      const next = monthsFor(k, now);
      setRows(next.map((m) => ({ label: typedPeriodWords(m, false), value: "" })));
    }
  }

  function insert() {
    setError(null);
    if (line) {
      const w = windows[win] ?? windows[0]!;
      const req: PendingRequest = {
        meaning: line.key,
        grain: w.grain,
        ...(w.weeks ? { weeks: w.weeks } : {}),
        ...(w.months ? { months: w.months } : {}),
        ...(w.days ? { days: w.days } : {}),
        ...(line.launchId ? { launchId: line.launchId, launchName: line.subject } : {}),
        ...(line.productId ? { productId: line.productId, productName: line.subject } : {}),
      };
      return onInsert(pendingServerBlock(req, line.monthRows === true));
    }
    const series = several ? rows.map((r) => ({ label: r.label.trim(), value: typedValue(r.value) })).filter((r) => r.label && r.value !== null) : [];
    const figure = several ? (series.at(-1)?.value ?? null) : typedValue(value);
    if (!name.trim() || figure === null) return setError(EDITOR_WORDS.typedMissing);
    const signError = typedSignError(several ? rows.filter((r) => r.label.trim()).map((r) => r.value).join("\n") : value, shownUnit === "money" ? currency : null);
    if (signError) return setError(signError);
    // A run of months is for its last label's month, as typed or pasted ("Jun 2026"); one amount for the month chosen.
    const lastMonth = several ? (monthOfLabel(series.at(-1)?.label ?? "") ?? undefined) : monthly ? period : undefined;
    onInsert(
      typedLocalBlock({
        name,
        value: figure,
        unit: shownUnit,
        currency: shownUnit === "money" ? currency : undefined,
        per: null,
        from,
        ...(aboutKey ? { about: aboutKey } : {}),
        ...(aboutKey && lastMonth ? { period: lastMonth } : {}),
        series: series.length > 1 ? series.map((r) => ({ label: r.label, value: r.value as number })) : undefined,
      }),
    );
  }

  function usePasted() {
    const got = pasteRows(pasted, monthsFor(aboutKey, now));
    if (!got.length) return setError(NUMBER_DIALOG.pasteNone);
    // Rows keep only their figures, so a sign that doesn't fit is caught here, before it's dropped.
    const signError = typedSignError(pasted, shownUnit === "money" ? currency : null);
    if (signError) return setError(signError);
    setError(null);
    setRows(got);
    setPasting(false);
    setPasted("");
  }

  const radio = (ref: string, title: string, sub?: string) => (
    <label key={ref} className="flex cursor-pointer items-start gap-2 text-sm">
      <input type="radio" name="raise-number" checked={pick === ref} onChange={() => (setPick(ref), setWin(0))} className="mt-0.5" />
      <span>
        <span className="block font-medium">{title}</span>
        {sub ? <span className="block text-xs text-neutral-500">{sub}</span> : null}
      </span>
    </label>
  );
  const heldWordsOf = (l: MenuLine) => evidence?.held.find((h) => h.key === l.key && (h.subjectId ?? null) === (l.launchId ?? l.productId ?? null))?.words;
  const lineRadio = (l: MenuLine) => (
    <div key={l.ref} className="space-y-1">
      {radio(l.ref, lineName(l), heldWordsOf(l))}
      {pick === l.ref && windows.length > 1 ? (
        <div className="ml-6">
          <select aria-label={lineName(l)} value={win} onChange={(e) => setWin(Number(e.target.value))} className={FIELD}>
            {windows.map((w, i) => (
              <option key={w.label} value={i}>
                {w.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}
    </div>
  );
  const group = (title: string, lines: readonly MenuLine[]) =>
    lines.length ? (
      <div className="space-y-2">
        <h4 className={GROUP}>{title}</h4>
        {lines.map(lineRadio)}
      </div>
    ) : null;

  return (
    <Modal open={open} onClose={onClose} title={NUMBER_DIALOG.title} bounded>
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        {/* The one scroll area: the choices shrink to fit the window, so the error and Cancel and Insert under them stay in view. */}
        <div className="-mx-1 min-h-0 flex-1 space-y-4 overflow-y-auto px-1 py-0.5">
          {group(NUMBER_DIALOG.forSlide, groups.forSlide)}
          {group(NUMBER_DIALOG.more, groups.more)}
          {group(NUMBER_DIALOG.tools, groups.tools)}
          {notConnected.length ? (
            <div className="space-y-1">
              <h4 className={GROUP}>{NUMBER_DIALOG.notConnected}</h4>
              <ul className="space-y-1 text-sm">
                {notConnected.map((r) => {
                  const href = r.actions.find((a) => a.href)?.href;
                  return (
                    <li key={r.key}>
                      <span className="font-medium">{r.label}</span>
                      {r.says ? <span className="text-neutral-600 dark:text-neutral-400">: {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline dark:text-blue-300">{r.says}</a> : r.says}</span> : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          <div className="space-y-2">
            {radio("typed", NUMBER_DIALOG.typed)}
            {pick === "typed" ? (
              <div className="ml-6 grid gap-2 sm:grid-cols-2">
                <label className="text-xs sm:col-span-2">
                  {NUMBER_DIALOG.whatItShows}
                  <select value={about} onChange={(e) => chooseAbout(e.target.value as MeasureKey | "")} className={FIELD}>
                    {choices.map((k) => (
                      <option key={k} value={k}>
                        {BLOCK_NAME[k] as string}
                      </option>
                    ))}
                    <option value="">{NUMBER_DIALOG.somethingElse}</option>
                  </select>
                  {aboutKey && TYPED_LINES[aboutKey] ? <span className="mt-1 block text-neutral-500">{TYPED_LINES[aboutKey]}</span> : null}
                </label>
                <label className="text-xs sm:col-span-2">
                  {NUMBER_DIALOG.typedName}
                  <input value={name} maxLength={L.typedName} onChange={(e) => setName(e.target.value)} placeholder={NUMBER_DIALOG.typedNamePlaceholder} className={FIELD} />
                </label>
                {!several ? (
                  <label className="text-xs">
                    {NUMBER_DIALOG.typedValue}
                    <input value={value} inputMode="decimal" onChange={(e) => setValue(e.target.value)} className={FIELD} />
                  </label>
                ) : null}
                {fixedUnit ? null : (
                  <label className="text-xs">
                    {NUMBER_DIALOG.unit}
                    <select value={unit} onChange={(e) => setUnit(e.target.value as MetricBlock["unit"])} className={FIELD}>
                      {(["count", "money", "percent"] as const).map((u) => (
                        <option key={u} value={u}>
                          {NUMBER_DIALOG.units[u]}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {shownUnit === "money" ? (
                  <label className="text-xs">
                    {NUMBER_DIALOG.currency}
                    <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)} className={FIELD}>
                      {currencies.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {monthly && !several ? (
                  <label className="text-xs">
                    {NUMBER_DIALOG.forMonth}
                    <select value={period} onChange={(e) => setPeriod(e.target.value)} className={FIELD}>
                      {[...lastMonths(now)].reverse().map((m) => (
                        <option key={m} value={m}>
                          {typedPeriodWords(m, false)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
                <label className="text-xs sm:col-span-2">
                  {NUMBER_DIALOG.from}
                  <input value={from} maxLength={L.typedFrom} onChange={(e) => setFrom(e.target.value)} placeholder={NUMBER_DIALOG.fromAny} className={FIELD} />
                </label>
                <label className="flex items-center gap-1 text-xs sm:col-span-2">
                  <input type="checkbox" checked={several} onChange={(e) => setSeveral(e.target.checked)} />
                  {NUMBER_DIALOG.severalMonths}
                </label>
                {several ? (
                  <div className="space-y-1 sm:col-span-2">
                    {rows.map((r, i) => (
                      <div key={i} className="flex gap-2">
                        <input aria-label={EDITOR_WORDS.rowLabel} value={r.label} maxLength={24} onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))} className={FIELD} />
                        <input aria-label={EDITOR_WORDS.rowValue} placeholder={EDITOR_WORDS.rowValue} value={r.value} inputMode="decimal" onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, value: e.target.value } : x)))} className={FIELD} />
                      </div>
                    ))}
                    {pasting ? (
                      <div className="space-y-1">
                        <span className="block text-xs text-neutral-500">{NUMBER_DIALOG.pasteLine}</span>
                        <textarea aria-label={NUMBER_DIALOG.paste} value={pasted} onChange={(e) => setPasted(e.target.value)} rows={4} className={FIELD} />
                        <button type="button" onClick={usePasted} className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700">
                          {NUMBER_DIALOG.pasteUse}
                        </button>
                      </div>
                    ) : (
                      <button type="button" onClick={() => setPasting(true)} className="text-xs text-blue-700 hover:underline dark:text-blue-300">
                        {NUMBER_DIALOG.paste}
                      </button>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
        <p className="text-xs text-neutral-500">{NUMBER_DIALOG.typedLine}</p>
        {error ? (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm dark:border-neutral-700">
            {NUMBER_DIALOG.cancel}
          </button>
          <button type="button" onClick={insert} className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-sm text-white dark:border-white dark:bg-white dark:text-neutral-900">
            {NUMBER_DIALOG.insert}
          </button>
        </div>
      </div>
    </Modal>
  );
}
