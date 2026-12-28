import type { WorkKeyApp } from "@/lib/work/types";

/**
 * A page someone built in their own editor and saved to YouGrow (Work task 28, website builder 10;
 * SITES_HOSTING_ENABLED). One per idea, in the tenant's regional `built_pages` collection, with the
 * idea's id as its own. It holds what the draft is (its files' names and sizes, its checks, who saved
 * it), the versions published from drafts and which one is live, never the files: those are one zip
 * each in private storage (src/lib/tenant/builtPageStore.ts), and a copy of the live one's files
 * where the pages server reads them (src/lib/tenant/livePageStore.ts).
 *
 * Not a `site_page`, the page YouGrow draws from blocks, and not a `launch_page`, a brand's own page
 * elsewhere that carries the waitlist.
 *
 * Pure: plain data, so the card can use it in the browser.
 */

/** What a built page may be. The editor's tool, the upload and the help all quote these. */
export const BUILT_PAGE_LIMITS = {
  files: 200,
  /** One file, in bytes. */
  fileBytes: 5_000_000,
  /** Every file together, unpacked, in bytes. */
  pageBytes: 10_000_000,
  /**
   * The zip as sent: the page's own limit and room for the zip's list of files. Under the 10 MiB at
   * which Next cuts a request's body short when a middleware runs (middlewareClientMaxBodySize).
   */
  zipBytes: 10_400_000,
  /** How long an upload pass works. */
  passMs: 15 * 60_000,
  /** Published versions kept, the newest. An older one is gone, with its files. */
  versions: 20,
  /** How long a preview's address works. */
  previewMs: 24 * 60 * 60_000,
} as const;

/**
 * What a check looks at. The first seven stop Publish when they fail; the next three are advice; the
 * two after are what YouGrow can't see. `too_much` is a page YouGrow couldn't finish checking, which
 * stops Publish too.
 */
export const BUILT_PAGE_CHECK_CODES = ["title", "files", "waitlist", "privacy", "own_form", "outside_files", "sends_away", "picture_description", "outside_media", "phone", "contrast", "drawn_by_script", "too_much"] as const;
export type BuiltPageCheckCode = (typeof BUILT_PAGE_CHECK_CODES)[number];

/** What stops a page being shown to anyone, a preview included, when it's what a check found. The other checks are about going live. */
export const NEVER_SHOWN_CHECKS: ReadonlySet<BuiltPageCheckCode> = new Set(["own_form", "outside_files", "sends_away", "too_much"]);

/** How a check came out: it stops Publish, it's advice, YouGrow couldn't check, or it passed. */
export type BuiltPageCheckResult = "stops" | "advice" | "unchecked" | "passed";

export interface BuiltPageCheck {
  code: BuiltPageCheckCode;
  result: BuiltPageCheckResult;
  message: string;
  /** The files or addresses it is about, a few at most. */
  names?: string[];
}

export interface BuiltPageFile {
  /** Its path in the page's folder, such as `assets/app.js`. */
  path: string;
  bytes: number;
}

export interface BuiltPageDraft {
  /** Random, and the name of its zip in storage. */
  id: string;
  files: BuiltPageFile[];
  /** Every file together, in bytes. */
  bytes: number;
  /** The page's own title, or null when it has none. */
  title: string | null;
  checks: BuiltPageCheck[];
  /** A fingerprint of what the checks read from the brand (its privacy link, its page key), so they run again once that changes. */
  checkedAgainst: string;
  savedAt: string;
  /** Whose key saved it: a user id, never an address. */
  savedBy: string | null;
  /** The editor its key is for. */
  savedWith: WorkKeyApp | null;
  /** What the app called itself when it signed in with no key, cleaned. Unset for a key. */
  savedByApp?: string;
}

/** The one upload an editor may make now: a pass's fingerprint, never the pass. */
export interface BuiltPageUpload {
  hash: string;
  expiresAt: string;
  /** The Work key, or the sign in, that asked for it: the pass stops when that does. */
  keyId: string;
}

/** A version that went live. It never changes: a restore makes an earlier one's files a new version. */
export interface BuiltPageVersion {
  /** Counts up from 1, and a number is never used again. */
  number: number;
  /** The zip its files are in: the draft's own, kept while a version uses it. */
  zip: string;
  files: number;
  bytes: number;
  title: string | null;
  savedWith: WorkKeyApp | null;
  savedByApp?: string;
  publishedAt: string;
  /** Who published it: a user id, never an address. */
  publishedBy: string | null;
  restoredFrom: number | null;
  /** The copy of its files that went live with it: which publish made it, as two can be at once. */
  liveId: string;
}

/** The version that is live, and the copy of its files the pages server reads. */
export interface BuiltPageLive {
  number: number;
  liveId: string;
  since: string;
}

/** A draft opened at an address of its own for a day. */
export interface BuiltPagePreview {
  /** Random, and the name in its address. */
  id: string;
  liveId: string;
  /** The draft it shows, by its zip. */
  zip: string;
  expiresAt: string;
}

export interface BuiltPage {
  /** The idea's id. */
  id: string;
  tenantId: string;
  campaignId: string;
  /** The upload being waited for, or null. */
  upload: BuiltPageUpload | null;
  draft: BuiltPageDraft | null;
  /** Published versions, newest first, at most BUILT_PAGE_LIMITS.versions. None before the first Publish. */
  versions?: BuiltPageVersion[];
  /** The highest number any version had. */
  lastNumber?: number;
  live?: BuiltPageLive | null;
  /**
   * Whether the page is live: what the brand's address is built from is found by it. False while
   * `live` still holds one that is being taken away.
   */
  isLive?: boolean;
  /**
   * The change the address hasn't caught up with yet, by a random id; null once it has. One that
   * stays is a change that didn't finish.
   */
  behind?: string | null;
  preview?: BuiltPagePreview | null;
  createdAt: string;
  updatedAt: string;
}
