import type { ConnectorResponse } from "@/lib/connectors/safeFetch";
import { DRIVE_FILE_ID, slidesFileUrl } from "../types";
import type { BuiltDeck, SlidesRequest } from "./build";

/**
 * Save a built deck to Google Slides with the signer's own sign in (drive.file), in Google's order:
 *
 * 1. Create the file, asking only for its id, its page size and its first slide's id.
 * 2. Batches of slides, shapes, text and tables, then the empty first slide deleted.
 * 3. Read each slide's speaker notes id (Slides makes the notes shape on the first insert).
 * 4. One batch of speaker notes.
 * 5. One batch of pictures (charts and logos), which Google fetches as it inserts them. If it
 *    fails, again with the logos only, then with the brand's name instead of the logos; the copy is
 *    saved without the chart pictures, and says so.
 *
 * Each batch is all or nothing at Google. A failure once the file exists leaves the file for the
 * person to open and delete: YouGrow never deletes a file. Every reply is read through a fields mask,
 * so no reply carries the deck back. No token or deck text is logged here.
 */

export const SLIDES_API = "https://slides.googleapis.com/v1/presentations";
/** At most this many requests a batch, so no batch grows past what one call should carry. */
export const BATCH_MAX = 400;
const EMU_PER_PT = 12_700;

export type SlidesCall = (call: { url: string; method: "GET" | "POST"; json?: unknown }) => Promise<ConnectorResponse>;

/** Why a save didn't happen: the sign in, the Slides API off on this copy's project, Google busy, or anything else. */
export type SaveFailure = "sign_in" | "api_off" | "busy" | "failed";

export type SendResult =
  | { ok: true; fileId: string; url: string; picturesLeftOut: boolean }
  | { ok: false; made: false; why: SaveFailure }
  /** Google made the file but couldn't fill it: the person opens it to delete it. */
  | { ok: false; made: true; why: SaveFailure; fileId: string; url: string };

export interface SendInput {
  title: string;
  /** The deck, built for the page size Google gives the new file. */
  build: (page: { width: number; height: number }) => BuiltDeck;
}

/** What a refusal means for the person. */
export function failureOf(r: Extract<ConnectorResponse, { ok: false }>): SaveFailure {
  if (r.code === "busy" || r.code === "rate_limited") return "busy";
  if (r.status === 403) {
    // Google says a project hasn't turned an API on with SERVICE_DISABLED or accessNotConfigured.
    const text = JSON.stringify(r.body ?? "");
    return /SERVICE_DISABLED|accessNotConfigured|has not been used in project|is disabled/i.test(text) ? "api_off" : "sign_in";
  }
  if (r.status === 401 || r.code === "token_refused") return "sign_in";
  return "failed";
}

const pts = (d: unknown): number | null => {
  const m = d as { magnitude?: unknown; unit?: unknown } | null;
  if (!m || typeof m.magnitude !== "number" || !Number.isFinite(m.magnitude) || m.magnitude <= 0) return null;
  return m.unit === "PT" ? m.magnitude : m.magnitude / EMU_PER_PT;
};

function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

export async function sendDeck(input: SendInput, call: SlidesCall): Promise<SendResult> {
  const fields = encodeURIComponent("presentationId,pageSize,slides(objectId)");
  const created = await call({ url: `${SLIDES_API}?fields=${fields}`, method: "POST", json: { title: input.title } });
  if (!created.ok) return { ok: false, made: false, why: failureOf(created) };
  const body = created.body as { presentationId?: unknown; pageSize?: { width?: unknown; height?: unknown }; slides?: Array<{ objectId?: unknown }> } | null;
  const fileId = typeof body?.presentationId === "string" && DRIVE_FILE_ID.test(body.presentationId) ? body.presentationId : null;
  if (!fileId) return { ok: false, made: false, why: "failed" };
  const url = slidesFileUrl(fileId);
  const page = { width: pts(body?.pageSize?.width) ?? 720, height: pts(body?.pageSize?.height) ?? 405 };
  const first = (body?.slides ?? []).map((s) => s.objectId).filter((id): id is string => typeof id === "string" && /^[A-Za-z0-9_:-]{1,100}$/.test(id));
  const unfilled = (why: SaveFailure): SendResult => ({ ok: false, made: true, why, fileId, url });

  const deck = input.build(page);
  const batch = (requests: SlidesRequest[]) =>
    call({ url: `${SLIDES_API}/${encodeURIComponent(fileId)}:batchUpdate?fields=presentationId`, method: "POST", json: { requests } });

  // 2. The slides, then the empty slide Google made with the file.
  const shapes = [...deck.requests, ...first.map((objectId) => ({ deleteObject: { objectId } }))];
  for (const part of chunks(shapes, BATCH_MAX)) {
    const r = await batch(part);
    if (!r.ok) return unfilled(failureOf(r));
  }

  // 3 and 4. Speaker notes, where a slide has any.
  const withNotes = deck.slides.filter((s) => s.notes.trim());
  if (withNotes.length) {
    const mask = encodeURIComponent("slides(objectId,slideProperties(notesPage(notesProperties(speakerNotesObjectId))))");
    const read = await call({ url: `${SLIDES_API}/${encodeURIComponent(fileId)}?fields=${mask}`, method: "GET" });
    if (!read.ok) return unfilled(failureOf(read));
    const pages = ((read.body as { slides?: unknown[] } | null)?.slides ?? []) as Array<{ objectId?: string; slideProperties?: { notesPage?: { notesProperties?: { speakerNotesObjectId?: string } } } }>;
    const notesId = new Map(pages.map((p) => [p.objectId, p.slideProperties?.notesPage?.notesProperties?.speakerNotesObjectId]));
    const notes = withNotes.flatMap((s) => {
      const id = notesId.get(s.objectId);
      return id ? [{ insertText: { objectId: id, insertionIndex: 0, text: s.notes } }] : [];
    });
    if (notes.length !== withNotes.length) return unfilled("failed");
    const r = await batch(notes);
    if (!r.ok) return unfilled(failureOf(r));
  }

  // 5. Pictures: Google fetches each from its link as it inserts it, all or nothing.
  let picturesLeftOut = false;
  if (deck.charts.length || deck.logos.length) {
    const all = await batch([...deck.logos, ...deck.charts]);
    if (!all.ok) {
      if (failureOf(all) === "sign_in") return unfilled("sign_in");
      picturesLeftOut = deck.charts.length > 0;
      const logos = deck.logos.length && deck.charts.length ? await batch(deck.logos) : null;
      if (!logos?.ok && deck.logoFallback.length) {
        const named = await batch(deck.logoFallback);
        if (!named.ok) return unfilled(failureOf(named));
      }
    }
  }
  return { ok: true, fileId, url, picturesLeftOut };
}
