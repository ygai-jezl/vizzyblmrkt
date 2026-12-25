import { z } from "zod";
import { getPrimaryLogo } from "@/lib/admin/brandLogos";
import { getAdminContext } from "@/lib/auth/session";
import { readBrandMap } from "@/lib/brandMap/store";
import type { AdminGate } from "@/lib/connect/admin";
import { brandLogoPublicUrl } from "@/lib/content/brandKit";
import { sameOriginGuard } from "@/lib/http/sameOrigin";
import { brandCanUse } from "@/lib/plans/brandAccess";
import { TERMS_RE } from "@/lib/raise/docs/checks";
import { isEnglishDeck } from "@/lib/raise/docs/language";
import { listRaiseDocs, readRaiseDoc } from "@/lib/raise/docs/store";
import { BLOCK_ID, RAISE_DOC_ID, type RaiseDoc, type Slide } from "@/lib/raise/docs/types";
import { getTenantById, isRateLimited, type RateLimitConfig, type TenantContext } from "@/lib/tenant";
import type { FirestoreLike } from "@/lib/tenant/types";
import type { Tenant } from "@/lib/types/tenant";
import { isRoomDriveEnabled, isRoomStoryEnabled } from "../flags";
import { roomPageHtml } from "../pageHtml";
import { roomPageView } from "../pageView";
import { ROOM_KITS, type RoomKit } from "../types";
import { STORY_AUDIENCE, storyFromDeck, storyNumbers } from "./fill";
import { changeStory, readRoomWithStory, type StoryRefusal } from "./store";
import { STORY_LIMITS as L, STORY_PART_KEYS, cleanStoryParts, storyHasWords, type RoomStory, type StoryNumber, type StoryPartKey, type StoryParts } from "./types";
import { storyNumberView, storyPageView, type StoryNumberView } from "./view";

/**
 * Room › Your story (RAISE_ROOM_STORY_ENABLED), /api/admin/raise/room/story. Any member reads it; an
 * admin of a brand with the Raise kit changes it. The brand comes from the session, never the body.
 *
 * - `fill` reads one of the brand's decks for this list (never a fund's own copy, whose words are for
 *   that fund) and gives a draft. It saves nothing.
 * - `save` keeps the words, and the numbers ticked by their id only: the figure, its date and where it
 *   came from are read from that version of the deck again, or from the story as kept when that
 *   version has gone, never from the browser. Whether it is on stays as it was.
 * - `on` puts it on every investor's room page, or takes it off. An empty story, or one written for
 *   the other list, can't be turned on.
 * - `preview` gives the investor's page with the words as typed. It saves nothing.
 *
 * A save and Turn on name the story the page showed (`seen`), so nobody saves over, or puts in front of
 * investors, words another admin changed since. A deck that can't be read for a moment is never taken
 * for one that has gone.
 */

export type ApiResult = { status: number; body: unknown };
export const ROOM_STORY_LIMIT: RateLimitConfig = { prefix: "room_story_admin", burstLimit: 30, hourlyLimit: 300 };

export interface StoryDeps {
  db?: FirestoreLike;
  now?: () => Date;
  granted?: (ctx: TenantContext) => Promise<boolean>;
  loadTenant?: (id: string) => Promise<Tenant | null>;
  /** The brand's logo address for the preview, or null. */
  logo?: (ctx: TenantContext) => Promise<string | null>;
  rateLimited?: (subject: string) => Promise<boolean>;
}

/** The gate, in the room's order: the switch (off = 404), same origin, a session (401), then admin for a change (403). */
export async function roomStoryAdmin(req: Request, opts: { mutate: boolean }): Promise<AdminGate> {
  const json = (status: number, body: unknown) => Response.json(body, { status, headers: { "cache-control": "no-store" } });
  if (!isRoomStoryEnabled()) return { ok: false, response: json(404, { error: "not_found" }) };
  const blocked = sameOriginGuard(req);
  if (blocked) return { ok: false, response: blocked };
  const ctx = await getAdminContext();
  if (!ctx) return { ok: false, response: json(401, { error: "unauthorized" }) };
  if (opts.mutate && ctx.role !== "admin") return { ok: false, response: json(403, { error: "forbidden" }) };
  return { ok: true, ctx };
}

export interface StoryDeckChoice {
  id: string;
  title: string;
  n: number;
}

/** The story as the card shows it. */
export interface StoryView {
  kit: RoomKit;
  on: boolean;
  /** When it was saved: with `on`, how a save and Turn on say which story the page showed. */
  at: string;
  parts: StoryParts;
  /** The numbers ticked, by id. */
  ticked: string[];
  /** The deck and version it was filled from; `title` and `newest` are null when that deck has gone (`gone`) or can't be read now. */
  deck: { id: string; n: number; title: string | null; newest: number | null; gone: boolean } | null;
  /** Its words' language when that isn't English. */
  language: string | null;
}

export interface RoomStoryRead {
  /** The brand's plan has the Raise kit. */
  included: boolean;
  brand: string;
  /** The room's list now. */
  kit: RoomKit;
  story: StoryView | null;
  /** The numbers to choose from: the version it was filled from has them, or the ones kept when that has gone. */
  offered: StoryNumberView[];
  /** The brand's decks a story for this list can start from, newest first. */
  decks: StoryDeckChoice[];
  /** Room links investors have now. */
  links: number;
}

/** What Fill gives the card: nothing is saved until the admin saves it. */
export interface StoryDraft {
  parts: StoryParts;
  /** The parts the deck has nothing for. */
  missing: StoryPartKey[];
  offered: StoryNumberView[];
  ticked: string[];
  deck: { id: string; n: number; title: string };
  language: string | null;
}

const hasKit = (ctx: TenantContext, deps: StoryDeps) => (deps.granted ?? ((c) => brandCanUse(c, "raise_kit")))(ctx).catch(() => false);
const nowOf = (deps: StoryDeps) => deps.now?.() ?? new Date();
const brandOf = async (ctx: TenantContext, deps: StoryDeps) => (await (deps.loadTenant ?? getTenantById)(ctx.tenantId).catch(() => null))?.tenantName ?? "";

async function primaryLogo(ctx: TenantContext): Promise<string | null> {
  const logo = await getPrimaryLogo(ctx);
  return logo ? brandLogoPublicUrl(ctx.tenantId, logo.filename) : null;
}

/** A deck a story for this list may start from: the right kind, and not a fund's own copy. */
const canStart = (d: Pick<RaiseDoc, "audience" | "fund" | "copyOf">, kit: RoomKit) => d.audience === STORY_AUDIENCE[kit] && !d.fund && !d.copyOf;

/** One version of a deck: its slides, or null when that version isn't kept any more. */
function versionOf(doc: RaiseDoc | null, n: number): { title: string; slides: Slide[] } | null {
  if (!doc) return null;
  if (doc.version === n) return { title: doc.title, slides: doc.current.slides };
  const v = doc.versions.find((x) => x.n === n);
  return v ? { title: v.title, slides: v.slides } : null;
}

const UNREAD = "unread";
/** One of the brand's decks, null when it isn't there, or UNREAD when the read failed. */
const readDeck = (ctx: TenantContext, id: string, deps: StoryDeps): Promise<RaiseDoc | null | typeof UNREAD> => readRaiseDoc(ctx, id, { db: deps.db }).catch(() => UNREAD);

/** The numbers a kept or typed story may tick: its deck version's own, with the ones kept when that version has gone. */
function numbersFor(deck: { id: string; n: number } | null, doc: RaiseDoc | null, kit: RoomKit, kept: RoomStory | null | undefined): StoryNumber[] | null {
  if (!deck) return [];
  const v = versionOf(doc, deck.n);
  if (v) return storyNumbers(v.slides, kit, doc?.language);
  return kept?.deck?.id === deck.id && kept.deck.n === deck.n && kept.kit === kit ? kept.numbers : null;
}

/**
 * What the card shows. A room that doesn't read shows as no story yet; a change to it is refused. When the
 * store doesn't answer it throws, so the card is never shown as if there were no story.
 */
export async function roomStoryRead(ctx: TenantContext, deps: StoryDeps = {}): Promise<ApiResult> {
  const [included, brand, kept, decks] = await Promise.all([
    hasKit(ctx, deps),
    brandOf(ctx, deps),
    readRoomWithStory(ctx, { db: deps.db }),
    listRaiseDocs(ctx, { db: deps.db }).catch(() => []),
  ]);
  const kit: RoomKit = kept.room?.kit ?? "investor";
  const s = kept.story;
  const found = s?.deck ? await readDeck(ctx, s.deck.id, deps) : null;
  const doc = found === UNREAD ? null : found;
  const now = nowOf(deps);
  const offered = s ? (numbersFor(s.deck ?? null, doc, s.kit, s) ?? s.numbers) : [];
  const body: RoomStoryRead = {
    included,
    brand,
    kit,
    story: s
      ? {
          kit: s.kit,
          on: s.on,
          at: s.at,
          parts: s.parts,
          ticked: s.numbers.map((n) => n.id),
          deck: s.deck ? { id: s.deck.id, n: s.deck.n, title: doc?.title ?? null, newest: doc?.version ?? null, gone: found === null } : null,
          language: s.language ?? null,
        }
      : null,
    offered: offered.map((n) => storyNumberView(n, brand, now, s?.language)),
    // A fund's own copy carries the fund's name in the list, so it is never offered here.
    decks: decks.filter((d) => d.audience === STORY_AUDIENCE[kit] && !d.fund).map((d) => ({ id: d.id, title: d.title, n: d.version })),
    links: kept.links,
  };
  return { status: 200, body };
}

const Parts = z.object(Object.fromEntries(STORY_PART_KEYS.map((k) => [k, z.string().max(L.part).optional()])) as Record<StoryPartKey, z.ZodOptional<z.ZodString>>).strict();
const Written = {
  /** The list the page showed: the story is refused when the room's list has changed since. */
  kit: z.enum(ROOM_KITS),
  parts: Parts,
  /** The numbers ticked, by id only. */
  numbers: z.array(z.string().regex(BLOCK_ID)).max(L.numbers),
  deck: z.object({ id: z.string().regex(RAISE_DOC_ID), n: z.number().int().min(1) }).strict().nullable(),
};
/** The story the page showed, by when it was saved and whether it was on; null when it showed none. */
const Seen = z.object({ at: z.string().max(40), on: z.boolean() }).strict().nullable();
const Body = z.discriminatedUnion("op", [
  z.object({ op: z.literal("fill"), kit: z.enum(ROOM_KITS), docId: z.string().regex(RAISE_DOC_ID) }).strict(),
  z.object({ op: z.literal("save"), ...Written, seen: Seen }).strict(),
  z.object({ op: z.literal("preview"), ...Written }).strict(),
  z.object({ op: z.literal("on"), kit: z.enum(ROOM_KITS), on: z.boolean(), seen: Seen }).strict(),
]);
type WrittenBody = Extract<z.infer<typeof Body>, { op: "save" | "preview" }>;

/** Whether the story kept now is still the one the page showed. */
const isSeen = (story: RoomStory | undefined, seen: z.infer<typeof Seen>) => (story ? seen?.at === story.at && seen.on === story.on : !seen);

const refused = (error: string): ApiResult => ({ status: error === "deck_gone" ? 404 : 409, body: { error } });
const REFUSED: Record<StoryRefusal, ApiResult> = {
  wrong_kit: refused("wrong_kit"),
  changed: refused("changed"),
  empty: refused("empty"),
  unreadable: refused("room_unreadable"),
  invalid: { status: 400, body: { error: "invalid_input" } },
};

/** The store didn't answer: nothing was changed, and the same press may work in a moment. */
const UNREAD_NOW: ApiResult = { status: 503, body: { error: "unread" } };

/** What a save or a preview would show: the typed words, and the ticked numbers read from the deck again. Null: the deck version has gone. */
function written(ctx: TenantContext, body: WrittenBody, doc: RaiseDoc | null, kept: RoomStory | null | undefined, at: string): Omit<RoomStory, "on"> | null {
  const numbers = numbersFor(body.deck, doc, body.kit, kept);
  if (!numbers) return null;
  const language = body.deck ? (doc?.language ?? (kept?.deck?.id === body.deck.id ? kept.language : undefined)) : undefined;
  return {
    kit: body.kit,
    parts: cleanStoryParts(body.kit, body.parts),
    numbers: numbers.filter((n) => body.numbers.includes(n.id)).slice(0, L.numbers),
    ...(body.deck ? { deck: body.deck } : {}),
    ...(language && !isEnglishDeck(language) ? { language } : {}),
    at,
    ...(ctx.userId ? { by: ctx.userId } : {}),
  };
}

/** One change from the card. Admins only. */
export async function roomStoryChange(ctx: TenantContext, raw: unknown, deps: StoryDeps = {}): Promise<ApiResult> {
  if (ctx.role !== "admin") return { status: 403, body: { error: "forbidden" } };
  const parsed = Body.safeParse(raw);
  if (!parsed.success) return { status: 400, body: { error: "invalid_input" } };
  const body = parsed.data;
  if (!(await hasKit(ctx, deps))) return { status: 403, body: { error: "not_included" } };
  const limited = deps.rateLimited ?? ((s: string) => isRateLimited(s, ROOM_STORY_LIMIT, { db: deps.db }));
  if (await limited(`tenant:${ctx.tenantId}`)) return { status: 429, body: { error: "rate_limited" } };
  const now = nowOf(deps);
  const at = now.toISOString();

  if (body.op === "on") {
    const r = await changeStory(
      ctx,
      ({ kit, story }) => {
        // Turning it off always works, whatever list it was written for.
        if (!body.on) return story ? { ...story, on: false } : { refuse: "empty" };
        if (kit !== body.kit) return { refuse: "wrong_kit" };
        if (!isSeen(story, body.seen)) return { refuse: "changed" };
        if (!story || story.kit !== kit || !storyHasWords(story)) return { refuse: "empty" };
        return { ...story, on: true };
      },
      at,
      deps,
    );
    return r.ok ? roomStoryRead(ctx, deps) : REFUSED[r.error];
  }

  if (body.op === "fill") {
    const [doc, brand, map] = await Promise.all([readDeck(ctx, body.docId, deps), brandOf(ctx, deps), readBrandMap(ctx, deps.db).catch(() => null)]);
    if (doc === UNREAD) return UNREAD_NOW;
    if (!doc || !canStart(doc, body.kit)) return refused("deck_gone");
    const statement = map?.state === "ok" ? map.map.identity.statement : "";
    const f = storyFromDeck({ title: doc.title, slides: doc.current.slides, language: doc.language }, body.kit, { brand, statement });
    // A valuation is for the meeting, so a number named as one is offered and never ticked for them.
    const ticked = f.offered.filter((n) => body.kit !== "investor" || !TERMS_RE.test(n.name));
    const draft: StoryDraft = {
      parts: f.parts,
      missing: f.missing,
      offered: f.offered.map((n) => storyNumberView(n, brand, now, doc.language)),
      ticked: ticked.slice(0, L.numbers).map((n) => n.id),
      deck: { id: doc.id, n: doc.version, title: doc.title },
      language: isEnglishDeck(doc.language) ? null : (doc.language ?? null),
    };
    return { status: 200, body: { draft } };
  }

  const doc = body.deck ? await readDeck(ctx, body.deck.id, deps) : null;
  if (doc === UNREAD) return UNREAD_NOW;
  // Another list's deck, or a fund's own copy, never becomes every investor's story.
  if (doc && !canStart(doc, body.kit)) return refused("deck_gone");

  if (body.op === "preview") {
    const [kept, brand, logo] = await Promise.all([readRoomWithStory(ctx, { db: deps.db }).catch(() => null), brandOf(ctx, deps), (deps.logo ?? primaryLogo)(ctx).catch(() => null)]);
    if (!kept) return UNREAD_NOW;
    // The list changed since the page loaded: these words above the other list's files is a page nobody gets.
    if (kept.room && kept.room.kit !== body.kit) return refused("wrong_kit");
    const s = written(ctx, body, doc, kept.story, at);
    if (!s) return refused("deck_gone");
    const view = roomPageView(kept.room, { brand, logo, name: null, firm: null }, { files: isRoomDriveEnabled() });
    const story = storyHasWords(s) ? storyPageView({ ...s, on: true }, brand, now) : null;
    return { status: 200, body: { html: roomPageHtml({ ...view, story }) } };
  }

  let gone = false;
  const r = await changeStory(
    ctx,
    ({ kit, story }) => {
      if (kit !== body.kit) return { refuse: "wrong_kit" };
      if (!isSeen(story, body.seen)) return { refuse: "changed" };
      const s = written(ctx, body, doc, story, at);
      if (!s) {
        gone = true;
        return { refuse: "invalid" };
      }
      // On stays as it was, for a story of this list that still has something to show.
      return { ...s, on: !!story?.on && story.kit === kit && storyHasWords(s) };
    },
    at,
    deps,
  );
  if (gone) return refused("deck_gone");
  return r.ok ? roomStoryRead(ctx, deps) : REFUSED[r.error];
}
