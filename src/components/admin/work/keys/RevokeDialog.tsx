"use client";

import { useState } from "react";
import { Button } from "@/components/admin/connect/ui";
import type { AppRow, KeyRow } from "@/lib/work/keys/screen";
import { CONNECTED_APPS_COPY, KEYS_PAGE_COPY } from "@/lib/work/keys/screenWords";
import { WORK_KEY_REVOKE_LABEL, WORK_KEY_REVOKE_WHY, type WorkKeyRevokeWhy } from "@/lib/work/keys/types";
import { WORK_KEY_LINES } from "@/lib/work/keys/words";
import { workCall, workErrorText } from "../api";
import { WorkDialog } from "../WorkDialog";

/**
 * Revoke a Work key, with why (K's Work slice, plan section 9, screen 1g). Its own person, its
 * brand's admins and the organisation's owners may; the route checks again. It stops working
 * within a minute, and its record is kept. An app connected by signing in is disconnected instead
 * (DisconnectDialog, website builder 9), through the same route, with no why to pick.
 */

/** The reasons to choose from. Exported for its test. */
export function RevokeWhy({ why, onChange }: { why: WorkKeyRevokeWhy | null; onChange: (why: WorkKeyRevokeWhy) => void }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-xs font-medium text-neutral-600 dark:text-neutral-400">{KEYS_PAGE_COPY.revokeWhy}</legend>
      {WORK_KEY_REVOKE_WHY.map((w) => (
        <label key={w} className="flex items-center gap-2">
          <input type="radio" name="revoke-why" value={w} checked={why === w} onChange={() => onChange(w)} />
          {WORK_KEY_REVOKE_LABEL[w]}
        </label>
      ))}
    </fieldset>
  );
}

export function RevokeDialog({ row, onClose, onDone }: { row: KeyRow | null; onClose: () => void; onDone: () => void }) {
  const [why, setWhy] = useState<WorkKeyRevokeWhy | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setWhy(null);
    setError(null);
    onClose();
  };
  const revoke = async () => {
    if (!row || !why) return;
    setBusy(true);
    setError(null);
    const r = await workCall(`/keys/${encodeURIComponent(row.id)}`, "DELETE", { why });
    setBusy(false);
    if (!r.ok) return setError(workErrorText(r.data));
    setWhy(null);
    onDone();
  };
  return (
    <WorkDialog
      open={row !== null}
      onClose={close}
      title={row?.revokeTitle ?? KEYS_PAGE_COPY.revoke}
      about={WORK_KEY_LINES.revokeSoon}
      footer={
        <>
          <Button onClick={close}>{KEYS_PAGE_COPY.cancel}</Button>
          <Button tone="danger" disabled={!why || busy} onClick={() => void revoke()}>
            {busy ? KEYS_PAGE_COPY.revoking : KEYS_PAGE_COPY.revoke}
          </Button>
        </>
      }
    >
      <RevokeWhy why={why} onChange={setWhy} />
      {error ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </WorkDialog>
  );
}

/**
 * Disconnect an app connected by signing in (website builder 9). The same people may as for a key;
 * the route revokes its connection and deletes its tokens, and it stops within a minute.
 */
export function DisconnectDialog({ row, onClose, onDone }: { row: AppRow | null; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => {
    setError(null);
    onClose();
  };
  const disconnect = async () => {
    if (!row) return;
    setBusy(true);
    setError(null);
    const r = await workCall(`/keys/${encodeURIComponent(row.id)}`, "DELETE", { why: "not_needed" });
    setBusy(false);
    if (!r.ok) return setError(workErrorText(r.data));
    onDone();
  };
  return (
    <WorkDialog
      open={row !== null}
      onClose={close}
      title={row?.disconnect.title ?? CONNECTED_APPS_COPY.disconnect}
      about={row?.disconnect.about ?? ""}
      footer={
        <>
          <Button onClick={close}>{KEYS_PAGE_COPY.cancel}</Button>
          <Button tone="danger" disabled={!row || busy} onClick={() => void disconnect()}>
            {busy ? CONNECTED_APPS_COPY.disconnecting : CONNECTED_APPS_COPY.disconnect}
          </Button>
        </>
      }
    >
      {row ? <p className="text-sm text-neutral-600 dark:text-neutral-400">{row.disconnect.again}</p> : null}
      {error ? (
        <p role="alert" className="text-xs text-red-700 dark:text-red-400">
          {error}
        </p>
      ) : null}
    </WorkDialog>
  );
}
