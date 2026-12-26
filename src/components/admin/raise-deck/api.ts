import type { DeckView } from "@/lib/raise/docs/adminApi";
import type { Check } from "@/lib/raise/docs/checks";
import type { SaveBody } from "@/lib/raise/docs/edit";
import type { Slide } from "@/lib/raise/docs/types";
import { RAISE_MESSAGES, SCRIPT_WORDS } from "@/lib/raise/docs/words";

/**
 * The studio's and the list's calls to the Raise kit's admin API (/api/admin/raise/docs). Never
 * throws: every answer is { ok, status, data }, and `messageFor` turns an error into the words
 * people read.
 */

export interface Answer<T> {
  ok: boolean;
  status: number;
  data: T & { error?: string; version?: number };
}

async function call<T>(path: string, init: RequestInit = {}): Promise<Answer<T>> {
  try {
    const res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
    const data = (await res.json().catch(() => ({}))) as Answer<T>["data"];
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: { error: "network" } as Answer<T>["data"] };
  }
}

const BASE = "/api/admin/raise/docs";
const one = (id: string) => `${BASE}/${encodeURIComponent(id)}`;
const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export const newDeck = (body: { audience: "investor" | "lender"; stage?: "pre_seed" | "seed"; brief?: string; language?: string }) =>
  call<{ doc?: DeckView; drafted?: boolean; warnings?: string[] }>(BASE, post(body));

export const readDeck = (id: string) => call<{ doc?: DeckView }>(one(id));

/** What the deck's readers look for, rows only (RAISE_NUMBERS_ENABLED): when the tab gets focus back. */
export const readEvidence = (id: string) => call<{ evidence?: DeckView["evidence"] }>(`${one(id)}?evidence=1`);

/** `warnings`: why a number just inserted has nothing to show. */
export const saveDeck = (id: string, body: SaveBody) => call<{ doc?: DeckView; saved?: boolean; warnings?: string[] }>(one(id), { method: "PUT", body: JSON.stringify(body) });

export const deleteDeck = (id: string) => call<{ ok?: boolean }>(one(id), { method: "DELETE" });

export const refreshNumbers = (id: string, baseVersion: number) =>
  call<{ doc?: DeckView; changed?: Array<{ slideN: number; name: string; from: string; to: string }>; warnings?: string[] }>(`${one(id)}/numbers`, post({ baseVersion }));

export interface KeptVersion {
  n: number;
  note: string;
  by: string;
  at: string;
  title: string;
  slides: Slide[];
  checks: Check[];
  /** RAISE_REASONS_ENABLED: the look it is drawn in, and its theme. */
  look?: string;
  theme?: DeckView["theme"];
}

export const readVersion = (id: string, n: number) => call<{ version?: KeptVersion }>(`${one(id)}/versions/${n}`);

export const restoreVersion = (id: string, n: number, baseVersion: number) => call<{ doc?: DeckView }>(`${one(id)}/versions/${n}/restore`, post({ baseVersion }));

/** Change the deck's look as a new version, and maybe the brand's default (RAISE_REASONS_ENABLED). */
export const changeLook = (id: string, body: { look: string; baseVersion: number; makeDefault?: boolean }) =>
  call<{ doc?: DeckView; saved?: boolean }>(`${one(id)}/look`, post(body));

/** A deck for one fund: a linked copy in the brand's default look (RAISE_REASONS_ENABLED). */
export const copyForFund = (id: string, body: { fund: string; companyId?: string }) => call<{ doc?: DeckView }>(`${one(id)}/copy`, post(body));

/** Save to Google Slides (RAISE_SLIDES_EXPORT_ENABLED): the deck's current version as a new file in the admin's Drive. */
export interface SlidesSaved {
  saved?: { version: number; url: string; message: string };
  notes?: string[];
  copies?: DeckView["copies"];
  message?: string;
  url?: string;
}
export const saveToSlides = (id: string, version: number, connectionId: string) => call<SlidesSaved>(`${one(id)}/slides`, post({ version, connectionId }));

/** Write a 1 or 3 minute pitch script from the deck's saved version (RAISE_SCRIPTS_ENABLED). */
export const writeScript = (id: string, body: { minutes: 1 | 3; ask?: string }) => call<{ doc?: DeckView }>(`${one(id)}/scripts`, post(body));

/** The words for an error writing a script got back. */
export function scriptMessageFor(error: string | undefined): string {
  switch (error) {
    case "not_written":
    case "deck_full":
    case "rate_limited":
    case "not_included":
      return SCRIPT_WORDS.errors[error];
    case "forbidden":
      return SCRIPT_WORDS.onlyAdmins;
    default:
      return SCRIPT_WORDS.errors.failed;
  }
}

/** Download data: the export route sends the deck as a file. */
export const exportHref = (id: string) => `${one(id)}/export`;

/** The words for an error Save changes got back: a field the save refused is too long or empty. */
export function saveMessageFor(error: string | undefined): string {
  return error === "invalid_input" ? RAISE_MESSAGES.tooLong : messageFor(error);
}

/** The words for an error the API answered with. */
export function messageFor(error: string | undefined): string {
  switch (error) {
    case "not_included":
      return RAISE_MESSAGES.notIncluded;
    case "language_not_offered":
      return RAISE_MESSAGES.languageNotOffered;
    case "forbidden":
      return RAISE_MESSAGES.memberOnly;
    case "deck_limit":
      return RAISE_MESSAGES.deckLimit;
    case "rate_limited":
      return RAISE_MESSAGES.rateLimited;
    case "stale_version":
      return RAISE_MESSAGES.stale;
    case "version_not_kept":
      return RAISE_MESSAGES.versionNotKept;
    case "deck_full":
      return RAISE_MESSAGES.deckFull;
    default:
      return RAISE_MESSAGES.failed;
  }
}
