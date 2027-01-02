"use client";

import { useState } from "react";
import type { PickerAccess } from "@/lib/connectors/picker";
import { callApi, ROUTES } from "./api";
import { BUTTON, DRIVE_COPY, HINT, NOTE_ERR } from "./words";

/**
 * Google's Picker on a Google Drive and Slides connection
 * (developers.google.com/workspace/drive/picker/guides/web-picker). The browser asks the picker
 * route for a short lived token, the Picker's key and its app id, loads Google's script and opens
 * the Picker on the signed in account's files. With drive.file, only a file picked here becomes one
 * YouGrow may open. Nothing here stores anything: it calls back with what was picked.
 */

/** A file picked in Google's Picker. */
export interface PickedFile {
  fileId: string;
  name: string;
  mimeType: string;
  url: string;
}

/** Google's own files: Docs, Slides and Sheets. */
export const GOOGLE_FILE_TYPES = ["application/vnd.google-apps.document", "application/vnd.google-apps.presentation", "application/vnd.google-apps.spreadsheet"] as const;

const SCRIPT = "https://apis.google.com/js/api.js";

/** The few parts of google.picker this file uses. */
interface PickerDoc {
  [field: string]: unknown;
}
interface PickerNamespace {
  Action: { PICKED: string; CANCEL: string };
  Response: { ACTION: string; DOCUMENTS: string };
  Document: { ID: string; NAME: string; MIME_TYPE: string; URL: string };
  Feature: { MULTISELECT_ENABLED: string };
  ViewId: { DOCS: string };
  DocsView: new (viewId?: string) => { setMimeTypes(types: string): unknown; setIncludeFolders(on: boolean): unknown };
  PickerBuilder: new () => PickerBuilder;
}
interface PickerBuilder {
  addView(view: unknown): PickerBuilder;
  setOAuthToken(token: string): PickerBuilder;
  setDeveloperKey(key: string): PickerBuilder;
  setAppId(appId: string): PickerBuilder;
  setCallback(cb: (data: Record<string, unknown>) => void): PickerBuilder;
  enableFeature(feature: string): PickerBuilder;
  build(): { setVisible(on: boolean): void };
}
interface PickerWindow {
  gapi?: { load(name: string, opts: { callback: () => void; onerror: () => void }): void };
  google?: { picker?: PickerNamespace };
}

/** The files the Picker answered with, each with an id and a name, or [] for a cancel. */
export function pickedFilesOf(data: Record<string, unknown>, picker: Pick<PickerNamespace, "Action" | "Response" | "Document">): PickedFile[] {
  if (data[picker.Response.ACTION] !== picker.Action.PICKED) return [];
  const docs = data[picker.Response.DOCUMENTS];
  if (!Array.isArray(docs)) return [];
  const text = (v: unknown) => (typeof v === "string" ? v : "");
  return docs
    .filter((d): d is PickerDoc => typeof d === "object" && d !== null)
    .map((d) => ({ fileId: text(d[picker.Document.ID]), name: text(d[picker.Document.NAME]), mimeType: text(d[picker.Document.MIME_TYPE]), url: text(d[picker.Document.URL]) }))
    .filter((f) => /^[A-Za-z0-9_-]{10,200}$/.test(f.fileId) && f.name !== "")
    .map((f) => (f.url.startsWith("https://") ? f : { ...f, url: "" }));
}

let loading: Promise<PickerNamespace> | null = null;

/** Load Google's script once, then its Picker; a failure lets the next click try again. */
function loadPicker(): Promise<PickerNamespace> {
  const w = window as unknown as PickerWindow;
  if (w.google?.picker) return Promise.resolve(w.google.picker);
  loading ??= new Promise<PickerNamespace>((resolve, reject) => {
    const ready = () =>
      w.gapi!.load("picker", {
        callback: () => (w.google?.picker ? resolve(w.google.picker) : reject(new Error("no picker"))),
        onerror: () => reject(new Error("picker failed")),
      });
    if (w.gapi) return ready();
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => (w.gapi ? ready() : reject(new Error("no gapi")));
    script.onerror = () => reject(new Error("script failed"));
    document.head.appendChild(script);
  }).catch((e: unknown) => {
    loading = null;
    throw e;
  });
  return loading;
}

export interface DrivePickerProps {
  connectionId: string;
  /** The kinds of file shown; all of them when empty. */
  mimeTypes?: readonly string[];
  multiSelect?: boolean;
  label?: string;
  /** Added to the button's own look. */
  className?: string;
  disabled?: boolean;
  onPicked: (files: PickedFile[]) => void;
  onError?: (message: string) => void;
}

/** A button that opens Google's Picker on the connection's account. */
export function DrivePicker({ connectionId, mimeTypes = [], multiSelect = false, label = DRIVE_COPY.pick, className = "", disabled = false, onPicked, onError }: DrivePickerProps) {
  const [busy, setBusy] = useState(false);

  async function open() {
    setBusy(true);
    try {
      const access = await callApi<PickerAccess>(ROUTES.picker(connectionId), { method: "POST" });
      if (!access.ok) return onError?.(access.message);
      let picker: PickerNamespace;
      try {
        picker = await loadPicker();
      } catch {
        return onError?.(DRIVE_COPY.didntLoad);
      }
      const view = new picker.DocsView(picker.ViewId.DOCS);
      if (mimeTypes.length) view.setMimeTypes(mimeTypes.join(","));
      let builder = new picker.PickerBuilder()
        .addView(view)
        .setOAuthToken(access.data.accessToken)
        .setDeveloperKey(access.data.apiKey)
        .setAppId(access.data.appId)
        .setCallback((data) => {
          const files = pickedFilesOf(data, picker);
          if (files.length) onPicked(files);
        });
      if (multiSelect) builder = builder.enableFeature(picker.Feature.MULTISELECT_ENABLED);
      builder.build().setVisible(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" className={`${BUTTON} ${className}`.trim()} disabled={disabled || busy} onClick={() => void open()}>
      {busy ? DRIVE_COPY.opening : label}
    </button>
  );
}

/**
 * Try Google's Picker, on a Google Drive and Slides connection's card: names what was picked, and
 * neither opens it nor keeps anything. Reading a picked file from Drive comes with the features that
 * use one.
 */
export function DrivePickCheck({ connectionId, disabled = false }: { connectionId: string; disabled?: boolean }) {
  const [picked, setPicked] = useState<PickedFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-1.5 border-t border-neutral-200 pt-3 dark:border-neutral-800">
      <p className={HINT}>{DRIVE_COPY.lead}</p>
      <DrivePicker
        connectionId={connectionId}
        mimeTypes={GOOGLE_FILE_TYPES}
        disabled={disabled}
        onPicked={(files) => {
          setError(null);
          setPicked(files);
        }}
        onError={(message) => {
          setPicked([]);
          setError(message);
        }}
      />
      {picked.length ? (
        <p role="status" className="text-sm">
          {DRIVE_COPY.picked(picked.map((f) => f.name))}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className={NOTE_ERR}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
