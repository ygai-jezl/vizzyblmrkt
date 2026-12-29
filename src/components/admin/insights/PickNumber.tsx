"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { SaveError } from "@/components/admin/settings/LearningSettingCard";
import type { AppChoice, PaymentsChoice, ResultOption, ResultOptions } from "@/lib/results/options";
import { RESULT_WORDS as W } from "@/lib/results/words";
import { numberKey, type ResultNumber } from "@/lib/types/brandResult";

const HERE = "/admin/analytics";
const LINK = "text-sm font-medium text-blue-700 hover:underline dark:text-blue-300";
const SMALL = "text-xs text-neutral-600 dark:text-neutral-400";

type Kind = ResultNumber["kind"];

/** One thing they could want more of. With no `onPick` it can't be counted yet, and `children` says how to get there. */
function Row({ name, hint, checked = false, onPick, children }: { name: string; hint: string; checked?: boolean; onPick?: () => void; children?: ReactNode }) {
  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border px-3 py-2.5 ${checked ? "border-blue-600 dark:border-blue-500" : "border-neutral-200 dark:border-neutral-800"}`}>
      <label className="flex min-w-0 flex-[1_1_12rem] items-start gap-3">
        <input type="radio" name="result-number" checked={checked} disabled={!onPick} onChange={() => onPick?.()} className="mt-1" />
        <span className="min-w-0">
          <span className="block text-sm font-medium">{name}</span>
          <span className={`block ${SMALL}`}>{hint}</span>
        </span>
      </label>
      {children}
    </div>
  );
}

const GoTo = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link href={href} className={LINK}>
    {children}
  </Link>
);

/** Payments while they can't be counted: what is in the way, and where to put it right. */
function PaymentsToCome({ choice }: { choice: Exclude<PaymentsChoice, { state: "ready" }> }) {
  if (choice.state === "unread") return <Row name={W.payments} hint={W.notChecked} />;
  if (choice.state === "not_connected") {
    return (
      <Row name={W.payments} hint={W.from(choice.could.map((c) => c.tool).join(" or "))}>
        {choice.could.map((c) => (
          <GoTo key={c.href} href={c.href}>
            {choice.could.length === 1 ? W.connect : W.connectTool(c.tool)}
          </GoTo>
        ))}
      </Row>
    );
  }
  const shared = choice.state !== "not_shared";
  return (
    <Row name={W.payments} hint={shared ? W.notWorking(choice.tool) : W.notShared(choice.tool)}>
      <GoTo href={choice.href}>{shared ? W.fix : W.share}</GoTo>
    </Row>
  );
}

function AppToCome({ choice }: { choice: Exclude<AppChoice, { state: "ready" }> }) {
  if (choice.state === "unread") return <Row name={W.app} hint={W.notChecked} />;
  const connected = choice.state === "no_events";
  return (
    <Row name={W.app} hint={connected ? W.noActions(choice.product) : W.appHint}>
      <GoTo href={choice.href}>{connected ? W.setUp : W.connect}</GoTo>
    </Row>
  );
}

/** An app's actions by product, so two products' actions of one name stay apart. */
function byProduct(options: readonly ResultOption[]): Array<{ id: string; product: string; options: ResultOption[] }> {
  const groups = new Map<string, { id: string; product: string; options: ResultOption[] }>();
  for (const o of options) {
    const id = o.number.kind === "event" ? o.number.connectionId : "";
    const group = groups.get(id) ?? { id, product: o.source, options: [] };
    group.options.push(o);
    groups.set(id, group);
  }
  return [...groups.values()];
}

/**
 * What do you want more of? (BRAND_RESULT_ENABLED), at the top of Insights until an admin picks, and
 * again when they want to change it. Only what YouGrow can count for the brand can be picked. What a
 * choice came to last week is asked for once it is chosen, so opening the page calls no tool.
 * `children` is the tick for tagging links, where the copy has it.
 */
export function PickNumber({ options, picked, signupsLastWeek, isAdmin, children }: { options: ResultOptions; /** The key of the number they have. */ picked: string | null; signupsLastWeek: string | null; isAdmin: boolean; children?: ReactNode }) {
  const router = useRouter();
  const { signups, payments, app } = options;
  const paid = payments?.state === "ready" ? payments.option : null;
  const actions = app?.state === "ready" ? app.options : [];
  const signupsKey = numberKey(signups.number);
  const theirs = [signups, ...(paid ? [paid] : []), ...actions].find((o) => numberKey(o.number) === picked)?.number.kind ?? null;
  const [row, setRow] = useState<Kind | null>(theirs);
  const [action, setAction] = useState(theirs === "event" ? picked! : actions.length === 1 ? numberKey(actions[0]!.number) : "");
  const [said, setSaid] = useState<Record<string, string | null>>({ [signupsKey]: signupsLastWeek });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const key = (row === "event" ? action : row === "payments" ? paid && numberKey(paid.number) : row && signupsKey) || null;

  useEffect(() => {
    if (!isAdmin || !key || key in said) return;
    const left = new AbortController();
    void fetch(`/api/admin/insights/result?number=${encodeURIComponent(key)}`, { signal: left.signal })
      .then(async (res) => (res.ok ? ((await res.json()) as { said: string | null }).said : W.notCounted))
      .catch(() => W.notCounted)
      .then((words) => {
        if (!left.signal.aborted) setSaid((s) => ({ ...s, [key]: words }));
      });
    return () => left.abort();
  }, [isAdmin, key, said]);

  async function use() {
    if (!key) return;
    setBusy(true);
    setError(null);
    const res = await fetch("/api/admin/insights/result", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ number: key }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) {
      router.replace(HERE);
      router.refresh();
      return;
    }
    const why = ((await res?.json().catch(() => null)) as { error?: string } | null)?.error;
    setError(why === "not_offered" ? W.notOffered : res?.status === 403 ? W.member : W.failed);
  }

  const pick = (kind: Kind) => (isAdmin ? () => setRow(kind) : undefined);
  /** What a number came to last week, or that it is on its way. */
  const lastWeek = (k: string | null) => {
    const words = !k ? null : k in said ? said[k] : isAdmin ? W.countingLast : null;
    return words ? (
      <span className={SMALL} aria-live="polite">
        {words}
      </span>
    ) : null;
  };

  return (
    <section className="space-y-4 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <fieldset className="min-w-0 space-y-2">
        <legend className="text-sm font-semibold">{W.pickTitle}</legend>
        <p className={`pb-1 ${SMALL}`}>{W.pickLead}</p>
        <Row name={signups.name} hint={W.countedByUs} checked={row === "signups"} onPick={pick("signups")}>
          {lastWeek(signupsKey)}
        </Row>
        {payments?.state === "ready" ? (
          <Row name={payments.option.name} hint={W.from(payments.option.source)} checked={row === "payments"} onPick={pick("payments")}>
            {row === "payments" ? lastWeek(key) : null}
          </Row>
        ) : payments ? (
          <PaymentsToCome choice={payments} />
        ) : null}
        {app?.state === "ready" ? (
          <Row
            name={W.app}
            hint={actions.length === 1 ? W.oneAction(actions[0]!.name, actions[0]!.source) : W.from([...new Set(actions.map((o) => o.source))].join(" and "))}
            checked={row === "event"}
            onPick={pick("event")}
          >
            {actions.length > 1 ? (
              <select
                aria-label={W.appChoose}
                value={action}
                disabled={!isAdmin}
                onChange={(e) => {
                  setAction(e.target.value);
                  setRow("event");
                }}
                className="max-w-full rounded-md border border-neutral-300 bg-white px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-950"
              >
                <option value="" disabled>
                  {W.appChoose}
                </option>
                {byProduct(actions).map((g, _i, all) => {
                  const rows = g.options.map((o) => (
                    <option key={numberKey(o.number)} value={numberKey(o.number)}>
                      {o.name}
                    </option>
                  ));
                  return all.length === 1 ? (
                    rows
                  ) : (
                    <optgroup key={g.id} label={g.product}>
                      {rows}
                    </optgroup>
                  );
                })}
              </select>
            ) : null}
            {row === "event" ? lastWeek(key) : null}
          </Row>
        ) : app ? (
          <AppToCome choice={app} />
        ) : null}
      </fieldset>
      {children}
      {isAdmin ? (
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={() => void use()}
            disabled={!key || busy}
            className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
          >
            {W.use}
          </button>
          {picked ? <GoTo href={HERE}>{W.keep}</GoTo> : null}
        </div>
      ) : (
        <p className={SMALL}>{W.member}</p>
      )}
      <SaveError error={error} />
    </section>
  );
}
