"use client";

import { useState } from "react";
import { Check, Copy, Eye, EyeOff } from "lucide-react";
import { Button, Tabs } from "@/components/admin/connect/ui";
import { connectLines, isSignInEditor, KEYS_PAGE_COPY, maskedKey, signInConnectLines, type ConnectLines, type ConnectUrls } from "@/lib/work/keys/screenWords";
import { isBuilderKeyApp, WORK_KEY_APPS, type WorkKeyApp, type WorkKeyPermission } from "@/lib/work/keys/types";
import { WORK_KEY_LINES } from "@/lib/work/keys/words";

/**
 * A new Work key, shown once (K's Work slice, plan section 9, screen 1d): the key with Copy, and
 * for each app the lines a person runs in their own terminal or puts in their own app's settings.
 * The key is never put into those lines: they read it from a shell variable, so it stays out of
 * shell history, repos and chats. Work keeps only a fingerprint, so this is the only time it shows.
 */

/** `about` names what it copies, for a row of several that all say Copy. */
function CopyButton({ value, label, copiedLabel = KEYS_PAGE_COPY.copied, about }: { value: string; label: string; copiedLabel?: string; about?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      aria-label={about ? `${label} ${about}` : label}
      onClick={() => {
        void navigator.clipboard
          ?.writeText(value)
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          })
          .catch(() => {});
      }}
    >
      {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      {copied ? copiedLabel : label}
    </Button>
  );
}

/** Lines in a dark block with Copy: terminal lines get the prompt sign on their first line only. */
function LinesBlock({ lines, label, terminal }: { lines: string[]; label: string; terminal: boolean }) {
  return (
    <div className="relative">
      <pre aria-label={label} className="overflow-x-auto rounded-md bg-neutral-900 p-3 pr-24 font-mono text-xs leading-5 text-neutral-100 dark:bg-black">
        {lines.map((line, i) => (
          <div key={i} className="whitespace-pre">
            {/* Terminal lines are one ( ... ) block: the prompt sign only on its first line. */}
            {!terminal ? line : i === 0 ? `$ ${line}` : `  ${line}`}
          </div>
        ))}
      </pre>
      <div className="absolute right-2 top-2">
        <CopyButton value={lines.join("\n")} label={KEYS_PAGE_COPY.copy} />
      </div>
    </div>
  );
}

/** An app's own form, one field a row, with Copy beside each value to paste there. */
function SettingRows({ settings }: { settings: NonNullable<ConnectLines["settings"]> }) {
  return (
    <dl className="divide-y divide-neutral-200 rounded-md border border-neutral-200 text-xs dark:divide-neutral-800 dark:border-neutral-800">
      {settings.map((s) => (
        <div key={s.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto]">
          <dt className="col-span-2 text-neutral-500 sm:col-span-1 dark:text-neutral-400">{s.label}</dt>
          <dd className={`min-w-0 break-all ${s.copy ? "select-all font-mono" : "font-medium"}`}>{s.value}</dd>
          {s.copy ? (
            <dd>
              <CopyButton value={s.value} label={KEYS_PAGE_COPY.copy} about={s.label} />
            </dd>
          ) : null}
        </div>
      ))}
    </dl>
  );
}

/**
 * The lines that connect one app, with Copy; for a Claude Code or Antigravity key that records
 * sessions, with the hook's line. For Grok Build and VS Code with a key that opens Sites (website
 * builder 8), how the YouGrow plugin goes in comes first.
 */
export function ConnectSteps({ app, urls, records = false, opens, signIn = false }: { app: WorkKeyApp; urls: ConnectUrls; records?: boolean; opens?: readonly WorkKeyPermission[]; signIn?: boolean }) {
  // Sign in with YouGrow (website builder 9): the editors' lines with no key.
  const c = signIn && isSignInEditor(app) ? signInConnectLines(app, urls, opens) : connectLines(app, urls, { records, opens });
  return (
    <div className="space-y-2">
      {c.plugin ? (
        <div className="space-y-2">
          <p className="text-neutral-700 dark:text-neutral-300">{c.plugin.intro}</p>
          {c.plugin.link ? (
            <a href={c.plugin.link.href} className="inline-flex items-center gap-1.5 rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200">
              {c.plugin.link.label}
            </a>
          ) : null}
          {c.plugin.lines.length ? <LinesBlock lines={c.plugin.lines} label={`${c.label} plugin lines`} terminal /> : null}
          <p className="text-xs text-neutral-500 dark:text-neutral-400">{c.plugin.note}</p>
        </div>
      ) : null}
      <p className="text-neutral-700 dark:text-neutral-300">{c.intro}</p>
      {c.file ? <p className="font-mono text-xs text-neutral-500 dark:text-neutral-400">{c.file}</p> : null}
      {c.settings ? (
        <SettingRows settings={c.settings} />
      ) : (
        <LinesBlock lines={c.lines} label={c.file ? c.file : `${c.label} lines`} terminal={!(c.file || c.app === "mcp_other" || c.app === "base44")} />
      )}
      <p className="text-xs text-neutral-500 dark:text-neutral-400">{c.note}</p>
    </div>
  );
}

/** The apps whose lines a new key shows: VS Code's only while SITES_MORE_EDITORS_ENABLED is on. Exported for its test. */
export function tabsFor(app: WorkKeyApp, urls: ConnectUrls): WorkKeyApp[] {
  if (isBuilderKeyApp(app)) return [app];
  return WORK_KEY_APPS.filter((a) => !isBuilderKeyApp(a) && (a !== "antigravity" || (urls.plugin && app === "antigravity")) && (a !== "vscode" || urls.pluginRepo));
}

export function KeyShownOnce({ token, app, urls, records = false, opens }: { token: string; app: WorkKeyApp; urls: ConnectUrls; records?: boolean; opens?: readonly WorkKeyPermission[] }) {
  const [tab, setTab] = useState<WorkKeyApp>(app);
  const [shown, setShown] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 break-all rounded-md border border-neutral-200 bg-neutral-50 px-2.5 py-1.5 font-mono text-xs dark:border-neutral-800 dark:bg-neutral-900">{shown ? token : maskedKey(token)}</code>
        <Button aria-pressed={shown} aria-label={shown ? KEYS_PAGE_COPY.hideKey : KEYS_PAGE_COPY.showKey} onClick={() => setShown((s) => !s)}>
          {shown ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
        </Button>
        <CopyButton value={token} label={KEYS_PAGE_COPY.copyKey} />
      </div>
      <ul className="space-y-1 text-sm text-neutral-700 dark:text-neutral-300">
        <li>{WORK_KEY_LINES.shownOnce}</li>
        <li className="font-medium">{WORK_KEY_LINES.keepItOut}</li>
      </ul>
      {/* Antigravity's lines replace both of its YouGrow servers, so only an Antigravity key shows them: another app's key would switch its Sites tools off. An app builder's key opens no Work, so it shows only that builder's settings, and no other key shows them. The other editors' lines add only the servers this key opens (website builder 8). */}
      <Tabs tabs={tabsFor(app, urls).map((a) => ({ id: a, label: connectLines(a, urls).label }))} value={tab} onChange={setTab} />
      <div role="tabpanel">
        <ConnectSteps app={tab} urls={urls} records={records && tab === app} opens={opens} />
      </div>
    </div>
  );
}
