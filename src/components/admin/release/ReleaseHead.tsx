import type { ReactNode } from "react";
import Link from "next/link";
import { PRESS_RELEASE } from "@/lib/pressReleases/kind";
import { RELEASE_PAGE_WORDS as W } from "@/lib/pressReleases/words";

/** The top of a release's page: where it belongs, what it is, and what can be done with it. */
export const ReleaseHead = ({ workspaceId, name, children }: { workspaceId: string; /** The workflow's. */ name: string; children: ReactNode }) => (
  <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
    <div className="min-w-0 flex-1 basis-60">
      <p className="truncate text-xs text-neutral-500">
        <Link href={`/admin/workspace/${workspaceId}/create`} className="hover:underline">
          {W.back}
        </Link>{" "}
        / {name}
      </p>
      <h2 className="text-lg font-semibold">{PRESS_RELEASE}</h2>
    </div>
    {children}
  </div>
);
