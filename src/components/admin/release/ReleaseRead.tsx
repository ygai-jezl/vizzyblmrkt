"use client";

import { useState } from "react";
import { Copy } from "lucide-react";
import { Banner, Button } from "@/components/admin/connect/ui";
import { copyOf, directionOf } from "@/lib/pressReleases/copy";
import { hasWords, type Release } from "@/lib/pressReleases/types";
import { RELEASE_COPY_WORDS, RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";
import type { PressContact } from "@/lib/types/pressDetails";
import { CopyRelease } from "./CopyRelease";
import { PressContactBox, usePressContact } from "./PressContactBox";
import { ReleaseHead } from "./ReleaseHead";

/**
 * A release nobody can change here: press releases are off for the brand, or its parts can't be
 * read. What somebody wrote is still theirs to read and copy, and the press contact can be taken out.
 */
export function ReleaseRead({ workspaceId, name, release, body, contact: named, admin }: { workspaceId: string; name: string; /** Null: its parts can't be read, so `body` is all there is. */ release: Release | null; body: string; contact: PressContact | null; admin: boolean }) {
  const [contact, setContact] = usePressContact(named);
  // Once they are taken out, their box says so.
  const [had] = useState(named !== null);
  const [copying, setCopying] = useState(false);
  const canCopy = Boolean(release && hasWords(release));
  const text = release ? (canCopy ? copyOf(release, contact, "text") : "") : body;
  return (
    <div className="space-y-4">
      <ReleaseHead workspaceId={workspaceId} name={name}>
        {canCopy ? (
          <Button onClick={() => setCopying(true)}>
            <Copy size={14} />
            {RELEASE_COPY_WORDS.open}
          </Button>
        ) : null}
      </ReleaseHead>
      <Banner tone="info">{!release ? W.unreadable : canCopy ? W.off : W.offEmpty}</Banner>
      <div className="max-w-3xl space-y-4 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        {text ? (
          <div lang={release?.language} dir={release ? directionOf(release.language) : "auto"} className="whitespace-pre-wrap text-sm">
            {text}
          </div>
        ) : null}
        {(had || contact) && admin ? <PressContactBox workspaceId={workspaceId} contact={contact} admin canChange={false} onChange={setContact} /> : null}
      </div>
      {copying && release ? <CopyRelease release={release} contact={contact} onClose={() => setCopying(false)} /> : null}
    </div>
  );
}
