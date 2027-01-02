"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { SaveError } from "@/components/admin/settings/LearningSettingCard";
import type { AppChoice } from "@/lib/results/app";
import type { ResultOption, ResultOptions, ToolToCome } from "@/lib/results/options";
import type { AccountActions } from "@/lib/results/siteActions";
import { RESULT_WORDS as W } from "@/lib/results/words";
import { numberKey, type ResultNumber } from "@/lib/types/brandResult";

const HERE = "/admin/analytics";
const LINK = "text-sm font-medium text-blue-700 hover:underline dark:text-blue-300";
const SMALL = "text-xs text-neutral-600 dark:text-neutral-400";

/** "Kiln Club", "Kiln Club and Kiln Shop" or "Kiln Club, Kiln Shop and Kiln Fair". */
const AND = new Intl.ListFormat("en-GB", { type: "conjunction" });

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

/** What a tool gives, while it can't be counted: what is in the way, and where to put it right. */
function ToCome({ name, from, choice }: { name: string; /** What it is, from the tool that would give it. */ from: (tool: string) => string; choice: ToolToCome }) {
  if (choice.state === "unread") return <Row name={name} hint={W.notChecked} />;
  if (choice.state === "not_connected") {
    return (
      <Row name={name} hint={from(choice.could.map((c) => c.tool).join(" or "))}>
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
    <Row name={name} hint={shared ? W.notWorking(choice.tool) : W.notShared(choice.tool)}>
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

/** Which of several it is, beside the row's name. Choosing one picks the row too. */
function Choose({ label, value, onChoose, children }: { label: string; value: string; onChoose?: (key: string) => void; children: ReactNode }) {
  return (
    <select
      aria-label={label}
      value={value}
      disabled={!onChoose}
      onChange={(e) => onChoose?.(e.target.value)}
      className="max-w-full rounded-md border border-neutral-300 bg-white px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-950"
    >
      <option value="" disabled>
        {label}
      </option>
      {children}
    </select>
  );
}

/** Which of several actions it is, under where each is from when they aren't all from one place, so two of one name stay apart. */
function ChooseAction({ label, value, onChoose, options }: { label: string; value: string; onChoose?: (key: string) => void; options: readonly ResultOption[] }) {
  const groups = new Map<string, ResultOption[]>();
  for (const o of options) {
    const id = "connectionId" in o.number ? o.number.connectionId : "";
    groups.set(id, [...(groups.get(id) ?? []), o]);
  }
  const listed = (own: readonly ResultOption[]) =>
    own.map((o) => (
      <option key={numberKey(o.number)} value={numberKey(o.number)}>
        {o.name}
      </option>
    ));
  return (
    <Choose label={label} value={value} onChoose={onChoose}>
      {groups.size === 1
        ? listed(options)
        : [...groups].map(([id, own]) => (
            <optgroup key={id} label={own[0]!.source}>
              {listed(own)}
            </optgroup>
          ))}
    </Choose>
  );
}

/** Under what a site marks: that the one they have isn't there, an account that couldn't be read, and how to get what isn't in the list. */
function SiteNotes({ tool, accounts, gone }: { tool: string; accounts: readonly AccountActions[]; /** The one they have isn't marked any more. */ gone: boolean }) {
  const read = accounts.filter((a) => !a.problem);
  return (
    <>
      {gone ? <p>{W.notMarkedNow(tool)}</p> : null}
      {accounts.map(({ connectionId, problem }) =>
        problem ? (
          <p key={connectionId}>
            {problem.said}{" "}
            {problem.href ? (
              <Link href={problem.href} className="font-medium text-blue-700 hover:underline dark:text-blue-300">
                {W.checkTool}
              </Link>
            ) : null}
          </p>
        ) : null,
      )}
      {read.length ? <p>{read.some((a) => a.actions.length) ? W.notListed(tool) : W.nothingMarked(tool)}</p> : null}
    </>
  );
}

/**
 * What do you want more of? (BRAND_RESULT_ENABLED), at the top of Insights until an admin picks, and
 * again when they want to change it. Only what YouGrow can count for the brand can be picked. What a
 * choice came to last week is asked for once it is chosen, and what the site marks once its row is, so
 * opening the page calls no tool unless the number they have is one of those. `children` is the tick
 * for tagging links, where the copy has it.
 */
export function PickNumber({ options, picked, signupsLastWeek, isAdmin, children }: { options: ResultOptions; /** The key of the number they have. */ picked: string | null; signupsLastWeek: string | null; isAdmin: boolean; children?: ReactNode }) {
  const router = useRouter();
  const { signups, payments, site, app } = options;
  const accounts = payments?.state === "ready" ? payments.options : [];
  const actions = app?.state === "ready" ? app.options : [];
  const signupsKey = numberKey(signups.number);
  const sites = site?.state === "ready" ? site.accounts : [];
  const theirs =
    [signups, ...accounts, ...actions].find((o) => numberKey(o.number) === picked)?.number.kind ?? (sites.some((a) => picked?.startsWith(`action|${a.connectionId}|`)) ? "action" : null);
  const [row, setRow] = useState<Kind | null>(theirs);
  /** The one of a row's several: the one they have, or the only one there is. */
  const first = (kind: Kind, list: readonly ResultOption[]) => (theirs === kind ? picked! : list.length === 1 ? numberKey(list[0]!.number) : "");
  const [account, setAccount] = useState(first("payments", accounts));
  const [action, setAction] = useState(first("event", actions));
  const [onSite, setOnSite] = useState("");
  /** What the site marks: asked for once its row is, and null until it is in. */
  const [siteAsked, setSiteAsked] = useState(theirs === "action");
  const [listed, setListed] = useState<AccountActions[] | "unread" | null>(null);
  const [said, setSaid] = useState<Record<string, string | null>>({ [signupsKey]: signupsLastWeek });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const marked = Array.isArray(listed) ? listed.flatMap((a) => a.actions) : [];
  const isMarked = (k: string | null) => marked.some((o) => numberKey(o.number) === k);
  // Only what is marked now: the one they chose, else the one they have, else the only one there is. That one is
  // never chosen for somebody whose own isn't there: they would swap their number without having asked to.
  const theirsAway = theirs === "action" && Array.isArray(listed) && !isMarked(picked);
  const siteKey = [onSite, picked, marked.length === 1 && !theirsAway ? numberKey(marked[0]!.number) : null].find(isMarked) ?? "";
  /** Whether their own account could be read, and doesn't mark it now. */
  const gone = theirsAway && listed.some((a) => !a.problem && picked!.startsWith(`action|${a.connectionId}|`));
  const keys: Record<Kind, string> = { signups: signupsKey, payments: account, action: siteKey, event: action };
  const key = (row && keys[row]) || null;
  /** Whether what it came to last week is in, or doesn't have to be asked for. */
  const told = key === null || key in said;

  useEffect(() => {
    if (!isAdmin || !siteAsked) return;
    const left = new AbortController();
    void fetch("/api/admin/insights/result?actions=1", { signal: left.signal })
      .then(async (res) => (res.ok ? ((await res.json()) as { accounts: AccountActions[] }).accounts : null))
      .catch(() => null)
      .then((found) => {
        if (left.signal.aborted) return;
        setListed(found ?? "unread");
        // Each comes with what it came to last week, so none is asked for again.
        setSaid((s) => ({ ...s, ...Object.fromEntries((found ?? []).flatMap((a) => a.actions).map((o) => [numberKey(o.number), o.said])) }));
      });
    return () => left.abort();
  }, [isAdmin, siteAsked]);

  useEffect(() => {
    if (!isAdmin || !key || told) return;
    const left = new AbortController();
    void fetch(`/api/admin/insights/result?number=${encodeURIComponent(key)}`, { signal: left.signal })
      .then(async (res) => (res.ok ? ((await res.json()) as { said: string | null }).said : W.notCounted))
      .catch(() => W.notCounted)
      .then((words) => {
        if (!left.signal.aborted) setSaid((s) => ({ ...s, [key]: words }));
      });
    return () => left.abort();
  }, [isAdmin, key, told]);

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

  // While a choice is being saved no other can be made, so what comes back is about the one on screen.
  const live = isAdmin && !busy;
  /** Takes a row. Why a save was turned down was said of the choice before it. */
  const take = (kind: Kind) => {
    setRow(kind);
    if (kind === "action") setSiteAsked(true);
    setError(null);
  };
  const pick = (kind: Kind) => (live ? () => take(kind) : undefined);
  const choose = (kind: Kind, set: (key: string) => void) =>
    live
      ? (chosen: string) => {
          set(chosen);
          take(kind);
        }
      : undefined;
  /** Its place is there before its words, so a screen reader says them as they come. */
  const beside = (words: string | null | undefined) => (
    <span className={SMALL} aria-live="polite">
      {words}
    </span>
  );
  /** What a number came to last week, or that it is on its way. */
  const lastWeek = (k: string | null) => beside(!k ? null : k in said ? said[k] : isAdmin ? W.countingLast : null);

  return (
    <section className="space-y-4 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <fieldset className="min-w-0 space-y-2">
        <legend className="text-sm font-semibold">{W.pickTitle}</legend>
        <p className={`pb-1 ${SMALL}`}>{W.pickLead}</p>
        <Row name={signups.name} hint={W.countedByUs} checked={row === "signups"} onPick={pick("signups")}>
          {lastWeek(signupsKey)}
        </Row>
        {payments?.state === "ready" ? (
          <Row name={W.payments} hint={W.from(accounts.length === 1 ? accounts[0]!.source : payments.tool)} checked={row === "payments"} onPick={pick("payments")}>
            {accounts.length > 1 ? (
              <Choose label={W.accountChoose} value={account} onChoose={choose("payments", setAccount)}>
                {accounts.map((o) => (
                  <option key={numberKey(o.number)} value={numberKey(o.number)}>
                    {o.source}
                  </option>
                ))}
              </Choose>
            ) : null}
            {lastWeek(row === "payments" ? key : null)}
          </Row>
        ) : payments ? (
          <ToCome name={W.payments} from={W.from} choice={payments} />
        ) : null}
        {site?.state === "ready" ? (
          <Row name={W.site} hint={marked.length === 1 && !theirsAway ? W.oneAction(marked[0]!.name, marked[0]!.source) : W.siteHint(site.tool)} checked={row === "action"} onPick={pick("action")}>
            {marked.length > 1 || (marked.length && theirsAway) ? <ChooseAction label={W.siteChoose} value={siteKey} onChoose={choose("action", setOnSite)} options={marked} /> : null}
            {row === "action" && !Array.isArray(listed) ? beside(listed === "unread" ? W.notChecked : W.siteLooking(site.tool)) : lastWeek(row === "action" ? key : null)}
            {/* As far in as the row's own words, past its button. */}
            <div aria-live="polite" className={`basis-full space-y-1 pl-[25px] ${SMALL}`}>
              {row === "action" && Array.isArray(listed) ? <SiteNotes tool={site.tool} accounts={listed} gone={gone} /> : null}
            </div>
          </Row>
        ) : site ? (
          <ToCome name={W.site} from={W.siteHint} choice={site} />
        ) : null}
        {app?.state === "ready" ? (
          <Row
            name={W.app}
            hint={actions.length === 1 ? W.oneAction(actions[0]!.name, actions[0]!.source) : W.from(AND.format(new Set(actions.map((o) => o.source))))}
            checked={row === "event"}
            onPick={pick("event")}
          >
            {actions.length > 1 ? <ChooseAction label={W.appChoose} value={action} onChoose={choose("event", setAction)} options={actions} /> : null}
            {lastWeek(row === "event" ? key : null)}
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
