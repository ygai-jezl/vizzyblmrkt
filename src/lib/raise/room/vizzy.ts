import { z } from "zod";
import { isCanvasAuthConfigured, tenantContextFromCanvasToken, verifyCanvasContext } from "@/lib/canvas/auth";
import { countMade } from "@/lib/loops/count";
import { learnedFor } from "@/lib/loops/read";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { isVizzyRaiseEnabled } from "@/lib/raise/docs/flags";
import type { SectionKey } from "@/lib/raise/docs/types";
import { getTenantById, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { isRaiseRoomVizzyEnabled, isRoomDriveEnabled, isRoomPathEnabled, isRoomStoryEnabled, isRoomViewsEnabled, isRoomViewsPeopleEnabled, isSendCheckEnabled } from "./flags";
import { sendCheckForVizzy, type SendCheckForVizzy } from "@/lib/raise/ready/checkWords";
import { isVizzyRaiseReasonsEnabled } from "@/lib/raise/said/flags";
import { readRoomPath } from "@/lib/raise/ready/read";
import { roomPathForVizzy, type RoomPathForVizzy } from "@/lib/raise/ready/words";
import { withViewerNames } from "./papermark";
import { ROOM_HREF } from "./paths";
import { readRoomChecked } from "./store";
import { readRoomWithStory } from "./story/store";
import { STORY_PARTS, storyShown, type RoomStory } from "./story/types";
import { storyNumberView } from "./story/view";
import { STORY_PART_WORDS } from "./story/words";
import { ROOM_SUGGEST_STATUSES, openRoomSuggestions, roomItemHref, suggestRoomChange, type SuggestRoomError } from "./suggestions";
import { ROOM_ITEM_ID, ROOM_LIMITS as L, driveAnsweredAt, roomView, type RoomItemView, type RoomKit, type RoomStatus } from "./types";
import { ROOM_GROUP_WORDS, ROOM_STATUS_WORDS, ROOM_VIZZY_WORDS, ROOM_WHERE_WORDS, fileCheckLines, fileKind, viewsLines } from "./words";

/**
 * Vizzy and the data room (RAISE_ROOM_VIZZY_ENABLED with VIZZY_RAISE_ENABLED), for Raise Ops'
 * get_raise_room and room_propose through /api/agent/raise/room. The brand comes from the signed canvas
 * token in `X-Canvas-Context`, never the request; every call needs the brand's Raise kit grant.
 *
 * The read gives each item the Room tab shows with its status, where its file lives (a label from the
 * fixed list) and whether it has a link, never the link itself, and never who changed what. With
 * Drive on, an item's picked file gives its name, kind, edit date, when it was checked and the
 * check's warning or information line, from the kept check (Vizzy never calls Drive), never its link
 * or ids. With RAISE_ROOM_STORY_ENABLED it gives the brand's story too, and whether investors see it,
 * and with RAISE_ROOM_PATH_ENABLED the steps left before the first private link. A suggestion is for
 * admins and waits for one to confirm it on the Room tab (./suggestions.ts).
 */

export type ApiResult = { status: number; body: unknown };

/** Vizzy's reads and suggestions together, per brand. */
export const ROOM_VIZZY_LIMIT: RateLimitConfig = { prefix: "raise_room_vizzy", burstLimit: 30, hourlyLimit: 300 };
/** Suggestions alone, per brand. */
export const ROOM_SUGGEST_LIMIT: RateLimitConfig = { prefix: "raise_room_suggest", burstLimit: 10, hourlyLimit: 60 };

export interface RoomVizzyDeps {
  db?: FirestoreLike;
  now?: () => Date;
  /** The Raise kit grant (tests pass their own). */
  granted?: (ctx: TenantContext) => Promise<boolean>;
  rateLimited?: (subject: string, config: RateLimitConfig) => Promise<boolean>;
  /** Review's count, forgotten after a suggestion is saved (tests pass their own). */
  forget?: (tenantId: string) => void;
  loadTenant?: (id: string) => Promise<Tenant | null>;
}

/** Review's sidebar count is cached: a new row should show on the next poll. Never throws. */
export function forgetRoomReview(ctx: TenantContext, forget?: (tenantId: string) => void): void {
  if (forget) forget(ctx.tenantId);
  else void import("@/lib/review/summary").then((m) => m.forgetReviewCount(ctx.tenantId)).catch(() => null);
}

const hasKit = (ctx: TenantContext, deps: RoomVizzyDeps) => (deps.granted ?? ((c) => brandCanUse(c, "raise_kit")))(ctx).catch(() => false);
const limited = (deps: RoomVizzyDeps, subject: string, config: RateLimitConfig) => (deps.rateLimited ?? ((s, c) => isRateLimited(s, c, { db: deps.db })))(subject, config);
const NOT_INCLUDED: ApiResult = { status: 403, body: { error: "not_included" } };

/**
 * What Vizzy's chat envelope says about the data room (`raiseRoom`): "1" with the switch on and the
 * brand granted the Raise kit, "" otherwise so a chat that had it loses it, and nothing at all while
 * Vizzy can't work on decks. The grant is read only with the switch on.
 */
export async function roomForVizzy(ctx: TenantContext, deps: Pick<RoomVizzyDeps, "granted"> = {}): Promise<string | undefined> {
  if (!isVizzyRaiseEnabled()) return undefined;
  if (!isRaiseRoomVizzyEnabled()) return "";
  return (await hasKit(ctx, deps)) ? "1" : "";
}

/** Vizzy's gate: the switch, Vizzy's raise tools, the canvas key, the token and the limit. */
export async function roomAgentGate(req: Request, deps: RoomVizzyDeps = {}): Promise<{ ok: true; ctx: TenantContext } | { ok: false; result: ApiResult }> {
  if (!isRaiseRoomVizzyEnabled() || !isVizzyRaiseEnabled()) return { ok: false, result: { status: 503, body: { error: "unavailable" } } };
  if (!isCanvasAuthConfigured()) return { ok: false, result: { status: 503, body: { error: "canvas_auth_unconfigured" } } };
  const verified = verifyCanvasContext(req.headers.get("x-canvas-context") ?? "");
  if (!verified.ok) return { ok: false, result: { status: 401, body: { error: "unauthorized", reason: verified.error } } };
  const ctx = tenantContextFromCanvasToken(verified.claims);
  if (await limited(deps, `tenant:${ctx.tenantId}`, ROOM_VIZZY_LIMIT)) return { ok: false, result: { status: 429, body: { error: "rate_limited" } } };
  return { ok: true, ctx };
}

/** The deck slide Vizzy may offer to draft for an item that is mostly words. Only these; others null. */
export const ROOM_DRAFT_AS: Readonly<Record<string, SectionKey>> = {
  s_use_of_funds: "ask",
  s_money_for: "use_of_funds",
  s_founder_bios: "team",
  s_business_plan: "business_model",
};

const KIT_FOR_VIZZY: Readonly<Record<RoomKit, string>> = { investor: "an investor round", funding: "a loan or grant" };

export interface RoomItemForVizzy {
  id: string;
  name: string;
  hint: string | null;
  group: string;
  status: RoomStatus;
  where: string | null;
  hasLink: boolean;
  note: string | null;
  custom: boolean;
  waiting: { status: RoomStatus; note: string | null } | null;
  draftAs: SectionKey | null;
  /** The file picked from Google Drive (with Drive on): never its link or ids. */
  file: RoomFileForVizzy | null;
  /**
   * Who opened its Papermark link, as the Room tab says it from the last check kept (with
   * RAISE_ROOM_VIEWS_ENABLED on): the totals line, then the brand's own people by name with when and
   * for how long, and how many more, only while personal data from connectors is on. Never an email.
   * Null when the item isn't on Papermark or hasn't been checked.
   */
  opened: string[] | null;
}

/** A picked Drive file as Vizzy reads it, from the last check kept. */
export interface RoomFileForVizzy {
  /** Its name in Drive: the brand's own words, data only. */
  name: string;
  /** "Google Slides", "PDF" and so on. */
  kind: string;
  editedAt: string | null;
  /** When Drive last answered about it, even while the connection can't be used; null when that isn't known (checks kept before it was). */
  checkedAt: string | null;
  /** The Room tab's warning: anyone can open it, it is in the trash (where people it's shared with may still open it), Drive can't find it, or Drive no longer lets YouGrow check it; while the connection can't be used, what the last check found (in the trash, gone, no access, or anyone with the link or on the internet could open it). */
  warning: string | null;
  /** The Room tab's information line: only people added or anyone at the brand's organisation can open it, or why it wasn't checked. */
  info: string | null;
}

export interface RoomGapForVizzy {
  id: string;
  name: string;
  hint: string | null;
  draftAs: SectionKey | null;
}

/** The brand's story on the room page (RAISE_ROOM_STORY_ENABLED), as the Room tab labels it. */
export interface RoomStoryForVizzy {
  /** Investors see it on their room page now. */
  shown: boolean;
  /** It was written for the room's other list (an investor round, or a loan or a grant), so it can't show on this one. */
  forOtherList?: true;
  parts: Array<{ part: string; text: string }>;
  /** What each number is and when it is for, its figure, and where it came from with its day. */
  numbers: Array<{ name: string; figure: string; from: string }>;
}

export interface RoomForVizzy {
  kit: string;
  ready: number;
  counted: number;
  missing: number;
  items: RoomItemForVizzy[];
  hidden: Array<{ id: string; name: string }>;
  /** Every shown Missing item with nothing waiting, in the Room tab's order: the walk, one at a time. */
  gaps: RoomGapForVizzy[];
  /** The first of `gaps`. */
  nextGap: { id: string; name: string; hint: string | null } | null;
  /** Whether this person may suggest a change (an admin): a member is told what's missing only. */
  canSuggest: boolean;
  /** The brand's story above the files, or null when none is written. Left out while the switch is off. */
  story?: RoomStoryForVizzy | null;
  /** Get your room ready, as Raise kit's Decks tab says it: null once a private room link exists, or when it can't be read. Left out while the switch is off. */
  path?: RoomPathForVizzy | null;
  /** Before you send, as Raise kit's Decks tab says it once a private room link exists: null before then, or when it can't be read. Left out while the switch is off. */
  check?: SendCheckForVizzy | null;
  roomHref: string;
  note: string;
}

/** The story for Vizzy, on investors' pages or not, so it can say what it says and whether anyone sees it yet. */
export function storyForVizzy(room: { kit: RoomKit; story: RoomStory | null }, brand: string, now: Date): RoomStoryForVizzy | null {
  const s = room.story;
  if (!s) return null;
  return {
    shown: !!storyShown({ kit: room.kit, story: s }),
    ...(s.kit !== room.kit ? { forOtherList: true as const } : {}),
    parts: STORY_PARTS[s.kit].flatMap((k) => (s.parts[k] ? [{ part: STORY_PART_WORDS[k], text: s.parts[k] }] : [])),
    numbers: s.numbers.map((n) => storyNumberView(n, brand, now, s.language)).map((n) => ({ name: n.words, figure: n.display, from: n.from })),
  };
}

/**
 * Vizzy's read of the room: the items the Room tab shows, the hidden ones by name, the gaps with
 * nothing waiting in order, what waits, and whether this person may suggest. Never a link. A kept
 * room that doesn't read answers room_unreadable rather than an empty room.
 */
export async function roomAgentRead(ctx: TenantContext, deps: RoomVizzyDeps = {}): Promise<ApiResult> {
  if (!(await hasKit(ctx, deps))) return NOT_INCLUDED;
  const [read, waiting] = await Promise.all([readRoomChecked(ctx, deps.db), openRoomSuggestions(ctx, { db: deps.db, now: deps.now })]);
  if (!read.ok) return { status: 409, body: { error: "room_unreadable" } };
  const people = isRoomViewsPeopleEnabled();
  const shown = roomView(read.room, undefined, { files: isRoomDriveEnabled(), views: isRoomViewsEnabled(), people });
  // Named with hidden items too, as the tab does, so anyone gone is swept off those as well.
  const named = people ? await withViewerNames(ctx, { items: [...shown.items, ...shown.hidden] }, deps.db) : null;
  const v = named ? { ...shown, items: named.items.slice(0, shown.items.length), hidden: named.items.slice(shown.items.length) } : shown;
  const now = (deps.now ?? (() => new Date()))();
  const nowMs = now.getTime();
  const story = isRoomStoryEnabled() ? await readStoryForVizzy(ctx, now, deps) : undefined;
  const path = isRoomPathEnabled() ? await readRoomPath(ctx, { db: deps.db }).catch(() => null) : undefined;
  const byItem = new Map(waiting.map((w) => [w.itemId, w] as const));
  const items: RoomItemForVizzy[] = v.items.map((i) => {
    const w = byItem.get(i.id);
    return {
      id: i.id,
      name: i.name,
      hint: i.hint,
      group: ROOM_GROUP_WORDS[i.group],
      status: i.status,
      where: i.where ? ROOM_WHERE_WORDS[i.where] : null,
      hasLink: !!i.link,
      note: i.note,
      custom: i.custom,
      waiting: w ? { status: w.status, note: w.note } : null,
      draftAs: ROOM_DRAFT_AS[i.id] ?? null,
      file: i.file ? fileForVizzy(i.file) : null,
      opened: i.views ? viewsLines(i.views, nowMs, people) : null,
    };
  });
  const gaps = items.filter((i) => i.status === "missing" && !i.waiting).map((i) => ({ id: i.id, name: i.name, hint: i.hint, draftAs: i.draftAs }));
  const first = gaps[0];
  const body: RoomForVizzy = {
    kit: KIT_FOR_VIZZY[v.kit],
    ready: v.ready,
    counted: v.counted,
    missing: items.filter((i) => i.status === "missing").length,
    items,
    hidden: v.hidden.map((i) => ({ id: i.id, name: i.name })),
    gaps,
    nextGap: first ? { id: first.id, name: first.name, hint: first.hint } : null,
    canSuggest: ctx.role === "admin",
    ...(story !== undefined ? { story } : {}),
    ...(path !== undefined ? { path: path?.state === "path" ? roomPathForVizzy(path.path) : null } : {}),
    ...(path !== undefined && isSendCheckEnabled() ? { check: path?.state === "check" ? sendCheckForVizzy(path.check, { deck: isVizzyRaiseEnabled(), faq: isVizzyRaiseReasonsEnabled() }) : null } : {}),
    roomHref: ROOM_HREF,
    note: ROOM_VIZZY_WORDS.readNote,
  };
  return { status: 200, body };
}

/** The story as kept, or null when none is written or it can't be read now. The brand's name only when there is one to word. */
async function readStoryForVizzy(ctx: TenantContext, now: Date, deps: RoomVizzyDeps): Promise<RoomStoryForVizzy | null> {
  const kept = await readRoomWithStory(ctx, { db: deps.db }).catch(() => null);
  if (!kept?.room || !kept.story) return null;
  const tenant = await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null);
  return storyForVizzy({ kit: kept.room.kit, story: kept.story }, tenant?.tenantName ?? "", now);
}

function fileForVizzy(f: NonNullable<RoomItemView["file"]>): RoomFileForVizzy {
  const lines = fileCheckLines(f.check);
  return {
    name: f.name,
    kind: fileKind(f.mimeType),
    editedAt: f.editedAt,
    checkedAt: driveAnsweredAt(f.check),
    warning: lines.find((l) => l.warning)?.text ?? null,
    info: lines.find((l) => !l.warning)?.text ?? null,
  };
}

const SuggestBody = z
  .object({
    itemId: z.string().regex(ROOM_ITEM_ID),
    status: z.enum(ROOM_SUGGEST_STATUSES),
    note: z.string().max(L.note * 2).optional(),
  })
  .strict();

const SUGGEST_STATUS: Record<SuggestRoomError, number> = { not_found: 404, no_change: 409, too_many_waiting: 409, already_decided: 409 };

/** One suggestion from Vizzy for one item: Missing or Not needed with a note. Admins only, by the token's role. */
export async function roomAgentSuggest(ctx: TenantContext, raw: unknown, deps: RoomVizzyDeps = {}): Promise<ApiResult> {
  if (ctx.role !== "admin") return { status: 403, body: { error: "forbidden" } };
  const parsed = SuggestBody.safeParse(raw);
  if (!parsed.success) return { status: 400, body: { error: "invalid_input" } };
  if (!(await hasKit(ctx, deps))) return NOT_INCLUDED;
  if (await limited(deps, `tenant:${ctx.tenantId}`, ROOM_SUGGEST_LIMIT)) return { status: 429, body: { error: "rate_limited" } };
  // What made it: vizzy_chat, by Vizzy, as Vizzy's other chat suggestions (unstamped while LOOPS_ENABLED is off).
  const { stamp } = await learnedFor(ctx, "vizzy_chat", { by: "vizzy" });
  const r = await suggestRoomChange(ctx, parsed.data, { db: deps.db, now: deps.now, made: stamp });
  if (!r.ok) return { status: SUGGEST_STATUS[r.error], body: { error: r.error } };
  if (r.outcome !== "open") {
    await countMade(ctx, "vizzy_chat", stamp, { type: "agent_action", db: deps.db });
    forgetRoomReview(ctx, deps.forget);
  }
  const url = roomItemHref(r.suggestion.itemId);
  const status = ROOM_STATUS_WORDS[r.suggestion.status];
  return {
    status: 200,
    body: {
      ok: true,
      id: r.suggestion.id,
      outcome: r.outcome,
      url,
      summary: r.outcome === "open" ? ROOM_VIZZY_WORDS.waiting(r.itemName) : ROOM_VIZZY_WORDS.saved(r.itemName, r.outcome === "replaced"),
      card: {
        kind: "raise_room",
        id: r.suggestion.id,
        title: ROOM_VIZZY_WORDS.cardTitle(r.itemName),
        url,
        stats: [],
        warnings: 0,
        subtitle: r.suggestion.note ? `${status} · "${r.suggestion.note}"` : status,
        note: ROOM_VIZZY_WORDS.cardNote,
        cta: ROOM_VIZZY_WORDS.cardCta,
      },
    },
  };
}
