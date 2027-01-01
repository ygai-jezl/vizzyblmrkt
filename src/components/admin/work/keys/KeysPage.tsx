"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Plus, X } from "lucide-react";
import { Button } from "@/components/admin/connect/ui";
import { isLocalOrigin } from "@/lib/sites/origins";
import type { AppRow, KeyRow, KeysScreen } from "@/lib/work/keys/screen";
import { CONNECTED_APPS_COPY, KEYS_PAGE_COPY, KEYS_PAGE_PATH } from "@/lib/work/keys/screenWords";
import { WORK_KEY_LINES } from "@/lib/work/keys/words";
import { WorkNote } from "../WorkTabs";
import { ConnectedAppList } from "./ConnectedAppList";
import { KeyList } from "./KeyList";
import { MakeKeyDialog } from "./MakeKeyDialog";
import { TranscriptsSetting } from "./TranscriptsSetting";
import { DisconnectDialog, RevokeDialog } from "./RevokeDialog";

/**
 * Work keys (/admin/work/keys, K's Work slice, plan section 9, screen 1): a person's keys for their
 * coding agent or a script, what a key can and never does, Make a key, and for a brand's admins and
 * the organisation's owners everyone else's keys they may revoke. While MCP_SIGN_IN_ENABLED is on,
 * the apps connected by signing in show apart, with Disconnect (website builder 9). The data is read on the server
 * (src/lib/work/keys/screen.ts); making and revoking go through /api/admin/work/keys. With
 * `openMake` (back from the fresh sign in the make dialog asked for), the dialog opens at once and
 * the address loses its ?make=1, so a reload doesn't open it again.
 */
export function KeysPage({ screen, openMake = false }: { screen: KeysScreen; openMake?: boolean }) {
  const router = useRouter();
  const [making, setMaking] = useState(openMake ? 1 : 0);
  useEffect(() => {
    if (openMake) router.replace(KEYS_PAGE_PATH, { scroll: false });
  }, [openMake, router]);
  const [revoking, setRevoking] = useState<KeyRow | null>(null);
  const [disconnecting, setDisconnecting] = useState<AppRow | null>(null);
  const { page } = screen;
  return (
    <div className="space-y-6">
      {page.readOnly ? <WorkNote tone="warn">{page.readOnly.page}</WorkNote> : null}
      <Link href="/admin/work" className="inline-flex items-center gap-1 text-sm text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200">
        <ArrowLeft size={14} aria-hidden />
        Work
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-xl font-semibold">{KEYS_PAGE_COPY.title}</h1>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">{page.intro}</p>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">{WORK_KEY_LINES.seesWhatYouSee}</p>
          {screen.view === "brand" ? <p className="text-sm text-neutral-600 dark:text-neutral-400">{page.sees}</p> : null}
        </div>
        <Button tone="primary" onClick={() => setMaking((n) => n + 1)}>
          <Plus size={14} aria-hidden />
          {KEYS_PAGE_COPY.make}
        </Button>
      </div>

      <div className="grid gap-4 rounded-lg border border-neutral-200 p-4 text-sm sm:grid-cols-2 dark:border-neutral-800">
        <div className="space-y-1.5">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">{KEYS_PAGE_COPY.canTitle}</h2>
          <ul className="space-y-1">
            {screen.can.map((c) => (
              <li key={c} className="flex gap-2">
                <Check size={14} aria-hidden className="mt-1 shrink-0 text-green-600 dark:text-green-400" />
                {c}
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-1.5">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">{KEYS_PAGE_COPY.neverTitle}</h2>
          <ul className="space-y-1">
            {screen.never.map((c) => (
              <li key={c} className="flex gap-2">
                <X size={14} aria-hidden className="mt-1 shrink-0 text-neutral-400" />
                {c}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {screen.transcripts ? <TranscriptsSetting row={screen.transcripts} /> : null}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">{KEYS_PAGE_COPY.yours}</h2>
        <KeyList rows={screen.yours} empty={KEYS_PAGE_COPY.noKeys} onRevoke={setRevoking} />
      </section>

      {screen.apps ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{CONNECTED_APPS_COPY.title}</h2>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">{CONNECTED_APPS_COPY.intro}</p>
          <ConnectedAppList rows={screen.apps} empty={CONNECTED_APPS_COPY.none} onDisconnect={setDisconnecting} addresses={screen.signInAt} />
        </section>
      ) : null}

      {screen.everyone && page.everyone ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{screen.everyone.title}</h2>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">{page.everyone.leavers}</p>
          {page.everyone.otherBrands ? <p className="text-sm text-neutral-600 dark:text-neutral-400">{page.everyone.otherBrands}</p> : null}
          <KeyList rows={screen.everyone.rows} empty={KEYS_PAGE_COPY.noOthers} onRevoke={setRevoking} />
        </section>
      ) : null}

      {screen.everyoneApps ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">{screen.everyoneApps.title}</h2>
          <p className="text-sm text-neutral-600 dark:text-neutral-400">{CONNECTED_APPS_COPY.adminsOnly}</p>
          <ConnectedAppList rows={screen.everyoneApps.rows} empty={CONNECTED_APPS_COPY.noOthers} onDisconnect={setDisconnecting} />
        </section>
      ) : null}

      {making ? (
        <MakeKeyDialog
          key={making}
          open
          // Lovable calls over the internet, so a copy only this computer reaches offers it no key.
          facts={{ ...page, lovable: page.lovable && !isLocalOrigin(screen.urls.mcp), transcripts: screen.transcripts }}
          freshUntil={screen.freshUntil}
          urls={screen.urls}
          onClose={(made) => {
            setMaking(0);
            if (made) router.refresh();
          }}
        />
      ) : null}
      <DisconnectDialog
        row={disconnecting}
        onClose={() => setDisconnecting(null)}
        onDone={() => {
          setDisconnecting(null);
          router.refresh();
        }}
      />
      <RevokeDialog
        row={revoking}
        onClose={() => setRevoking(null)}
        onDone={() => {
          setRevoking(null);
          router.refresh();
        }}
      />
    </div>
  );
}
