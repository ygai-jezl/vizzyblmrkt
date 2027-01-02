"use client";

import { lazy, Suspense, useState } from "react";
import { pickFrom, SHEET_WORDS } from "@/lib/crm/paste/sheetWords";
import type { InvestorsPage } from "@/lib/raise/brief/page";
import { Banner, Button } from "../connect/ui";
import type { PickedSheet } from "../crm/pasteApi";

/** Loaded for the few who have it: the connections' screens come with it. */
const DrivePicker = lazy(() => import("../connectors/DrivePicker").then((m) => ({ default: m.DrivePicker })));

/** Google's own sheets: Drive gives no other file as rows. */
const SHEETS = ["application/vnd.google-apps.spreadsheet"];

/**
 * Pick a Google Sheet (isPickSheetEnabled), for Find investors' own page to put where it has room: a
 * button for each Google account this admin signed in to, which opens Google's Picker there, and why it
 * didn't open. `button` is null for an admin who signed in to none.
 */
export function usePickSheet(drives: InvestorsPage["drives"], onPicked: (sheet: PickedSheet) => void) {
  const [error, setError] = useState<string | null>(null);
  const button = drives.map(({ id, label }) => {
    const words = drives.length > 1 ? pickFrom(label) : SHEET_WORDS.pick;
    return (
      <Suspense key={id} fallback={<Button disabled>{words}</Button>}>
        <DrivePicker
          connectionId={id}
          mimeTypes={SHEETS}
          label={words}
          className="font-medium"
          onPicked={([file]) => {
            setError(null);
            if (file) onPicked({ connectionId: id, fileId: file.fileId, name: file.name });
          }}
          onError={setError}
        />
      </Suspense>
    );
  });
  return {
    button: button.length ? button : null,
    error: error ? (
      <div role="alert">
        <Banner tone="err">{error}</Banner>
      </div>
    ) : null,
  };
}
