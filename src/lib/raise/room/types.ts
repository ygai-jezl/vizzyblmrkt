import { z } from "zod";
import { RoomChatSettingsReadSchema } from "./chat/types";
import { RoomStorySchema } from "./story/types";
import { withoutEmailsOrLinks } from "@/lib/content/withoutEmailsOrLinks";

/**
 * The data room's model (RAISE_ROOM_ENABLED): one checklist per brand, kept as one Raise kit doc of
 * kind "room" in raise_docs (src/lib/raise/room/store.ts), so no new collection. It starts from a
 * short starter list for the brand's kit (an investor round, or a loan or a grant) and the brand
 * hides what doesn't apply and adds its own items.
 *
 * Each item keeps a status (Ready, Missing or Not needed), a link to the file in the brand's own tool
 * (https only), where it lives (a fixed list), and a one line note with email addresses and links
 * taken out. Never the file itself. Item ids are stable (starter ids are fixed, an item the brand
 * adds gets its own), so a later room page per investor can read the same items. Pure and client
 * safe.
 *
 * A file picked from Google Drive (CONNECTOR_GOOGLE_DRIVE_ENABLED) keeps what Drive said about it, as
 * the server read it: the connection and file ids, its name, kind and edit date, and the last check
 * (in the trash, gone, or who can open it, by kind only). The ids never leave the server: the tab,
 * Vizzy and the investor page get the name, kind, edit date and check.
 *
 * An item whose link is one of the brand's Papermark links (RAISE_ROOM_VIEWS_ENABLED) keeps what
 * Papermark last said about it (src/lib/raise/room/papermark.ts): the link it was about, its totals
 * (views, people, seconds), and, while this copy reads personal data from connectors, the brand's own
 * people who opened it by person id, with their last time and seconds. Never an email, a
 * place or a device; anyone not in the brand is only counted. Names are read when shown, so a person
 * deleted from the brand is never named. Beside it, the last check that couldn't finish: when, and
 * whether a read failed or the link wasn't in a list Papermark cut short. A link to one document
 * inside a data room (/view/<link>/d/<document>) keeps no totals and no one: Papermark counts views
 * for the data room's own link, whoever opened any document in it.
 */

export const ROOM_KITS = ["investor", "funding"] as const;
export type RoomKit = (typeof ROOM_KITS)[number];

export const ROOM_STATUSES = ["ready", "missing", "not_needed"] as const;
export type RoomStatus = (typeof ROOM_STATUSES)[number];

/** Where a file lives: a fixed list, so what is logged is a slug and never a link. */
export const ROOM_WHERE = ["google_drive", "dropbox", "notion", "papermark", "docsend", "onedrive", "box", "other"] as const;
export type RoomWhere = (typeof ROOM_WHERE)[number];

export const ROOM_GROUPS = ["company", "money", "customers", "team", "legal", "plan", "grant", "other"] as const;
export type RoomGroup = (typeof ROOM_GROUPS)[number];

export const ROOM_LIMITS = { custom: 30, name: 80, hint: 120, note: 200, link: 500, items: 80, links: 500, fileName: 200, viewers: 20 } as const;
const L = ROOM_LIMITS;

export const STARTER_ITEM_ID = /^s_[a-z0-9_]{2,40}$/;
export const CUSTOM_ITEM_ID = /^ri_[a-z0-9]{8}$/;
export const ROOM_ITEM_ID = /^(s_[a-z0-9_]{2,40}|ri_[a-z0-9]{8})$/;

export interface StarterItem {
  id: string;
  name: string;
  hint?: string;
  group: RoomGroup;
}

/** Starter items are written once here; an id never changes, so a saved status always finds its item. */
const S = (id: string, group: RoomGroup, name: string, hint?: string): StarterItem => ({ id: `s_${id}`, group, name, ...(hint ? { hint } : {}) });

const SHARED = {
  incorporation: S("incorporation", "company", "Certificate of incorporation", "Your company's registration"),
  accounts12: S("accounts_12m", "money", "Last 12 months of accounts", "Profit and loss, balance sheet"),
};

/** The starter lists: a common pattern, not legal advice. Short on purpose; a brand hides what doesn't apply. */
export const STARTER_LISTS: Readonly<Record<RoomKit, readonly StarterItem[]>> = {
  investor: [
    SHARED.incorporation,
    S("articles", "company", "Articles or constitution"),
    S("cap_table", "company", "Cap table", "Who owns what, after any SAFEs or notes"),
    S("earlier_rounds", "company", "Earlier SAFEs, notes or shareholder agreements"),
    S("board_minutes", "company", "Board minutes"),
    SHARED.accounts12,
    S("forecast", "money", "Forecast or model"),
    S("use_of_funds", "money", "Use of funds", "What this round pays for"),
    S("debts", "money", "Debts and liabilities"),
    S("key_numbers", "customers", "Key numbers with their source"),
    S("customer_contracts", "customers", "Top customer contracts"),
    S("product_demo", "customers", "Product demo or screens"),
    S("founder_bios", "team", "Founder bios"),
    S("team_agreements", "team", "Employment and contractor agreements"),
    S("option_pool", "team", "Option pool"),
    S("ip_assignments", "legal", "IP assignments", "Founders and anyone who built the product"),
    S("privacy", "legal", "Privacy policy and data records"),
    S("insurance", "legal", "Insurance"),
    S("leases", "legal", "Leases and licences", "For a shop, a clinic or an office"),
  ],
  funding: [
    SHARED.incorporation,
    S("owners", "company", "Who owns and runs it"),
    S("director_id", "company", "ID for directors", "The lender's own check"),
    S("bank_statements", "money", "Bank statements", "The last 6 to 12 months"),
    S("accounts_2y", "money", "Last 2 years of accounts"),
    S("tax_returns", "money", "Tax returns"),
    S("cash_flow", "money", "Cash flow forecast"),
    S("existing_loans", "money", "Existing loans"),
    S("business_plan", "plan", "Business plan"),
    S("money_for", "plan", "What the money is for"),
    S("security", "plan", "Security offered", "If any"),
    S("eligibility", "grant", "Eligibility evidence", "Grants only"),
    S("match_funding", "grant", "Match funding", "Grants only"),
    S("outcomes", "grant", "Outcomes you will report", "Grants only"),
  ],
};

const STARTER_BY_ID: ReadonlyMap<string, StarterItem> = new Map(Object.values(STARTER_LISTS).flatMap((list) => list.map((i) => [i.id, i] as const)));

export function starterItem(id: string): StarterItem | undefined {
  return STARTER_BY_ID.get(id);
}

/** A link a room item may keep: https only, no spaces, no user or password in it, within the length. Null when it isn't one. */
export function roomLink(raw: string): string | null {
  const v = raw.trim();
  if (!v || v.length > L.link || /\s/.test(v)) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || !u.hostname.includes(".") || u.username || u.password) return null;
  // Measured as kept: the URL encodes letters outside ASCII, so a pasted link can grow past the cap.
  const kept = u.toString();
  return kept.length > L.link ? null : kept;
}

/** A note as kept: one line, no email address or link (with or without https), cut to length. Empty when nothing is left. */
export function cleanRoomNote(raw: string): string {
  return withoutEmailsOrLinks(raw).replace(/\s+/g, " ").trim().slice(0, L.note);
}

/** A name or a hint as kept: one line, no email address or link, cut to `max`. */
export function cleanRoomText(raw: string, max: number): string {
  return cleanRoomNote(raw).slice(0, max);
}

/**
 * A picked Drive file's last check: ok, in the trash, gone (Drive can't find it for that account),
 * no access (Drive refused it), or not checked because the connection is paused, disconnected or its
 * sign in ended.
 */
export const ROOM_FILE_STATES = ["ok", "trashed", "gone", "no_access", "paused", "disconnected", "signin_ended"] as const;
export type RoomFileState = (typeof ROOM_FILE_STATES)[number];

/** The states Drive itself answers about a file. */
export const ROOM_DRIVE_STATES = ["ok", "trashed", "gone", "no_access"] as const;
export type RoomDriveState = (typeof ROOM_DRIVE_STATES)[number];

/** Who can open a picked file, by kind only (as src/lib/connectors/files.ts reads it): never who by name. */
export const ROOM_FILE_ANYONE = ["public", "link", "domain", "people", "unknown"] as const;
export type RoomFileAnyone = (typeof ROOM_FILE_ANYONE)[number];

const RoomFileCheckSchema = z.object({
  at: z.string().max(40),
  state: z.enum(ROOM_FILE_STATES),
  anyone: z.enum(ROOM_FILE_ANYONE),
  /**
   * While the connection can't be used (paused, disconnected, sign in ended): what Drive itself last
   * said about the file, kept until a check Drive answers or a pick replaces it. Absent otherwise,
   * and in checks kept before it was.
   */
  drive: z.enum(ROOM_DRIVE_STATES).optional(),
  /** When Drive gave that answer, beside `drive`. Absent in checks kept before it was. */
  driveAt: z.string().max(40).optional(),
});
export type RoomFileCheck = z.infer<typeof RoomFileCheckSchema>;

const isDriveState = (state: string): state is RoomDriveState => (ROOM_DRIVE_STATES as readonly string[]).includes(state);

/** What Drive itself last said about a file: the check's own state when Drive answered it, else what it kept, or null. */
export function driveSaid(check: RoomFileCheck | null | undefined): RoomDriveState | null {
  if (!check) return null;
  return isDriveState(check.state) ? check.state : (check.drive ?? null);
}

/** When Drive last answered about a file: the check's own time when Drive answered it, else the time it kept, or null. */
export function driveAnsweredAt(check: RoomFileCheck | null | undefined): string | null {
  if (!check) return null;
  return isDriveState(check.state) ? check.at : (check.driveAt ?? null);
}

/**
 * What a check that didn't learn everything from Drive keeps from the check before it: who could open
 * the file (Drive didn't say), and, when the connection couldn't be used, what Drive last said and
 * when. The store works it out from the check kept at write time, so a slow round never brings back
 * an older answer under a newer time.
 */
export function carriedFrom(was: RoomFileCheck | null | undefined, state: RoomFileState): Pick<RoomFileCheck, "anyone" | "drive" | "driveAt"> {
  const anyone = was?.anyone ?? "unknown";
  if (isDriveState(state)) return { anyone };
  const drive = driveSaid(was);
  const driveAt = drive ? driveAnsweredAt(was) : null;
  return { anyone, ...(drive ? { drive } : {}), ...(driveAt ? { driveAt } : {}) };
}

const RoomFileSchema = z.object({
  /** The brand's Google Drive and Slides connection it was picked with. Server only. */
  connectionId: z.string().regex(/^dcn_[a-z2-7]{20}$/),
  /** Drive's id for the file. Server only. */
  fileId: z.string().regex(/^[A-Za-z0-9_-]{10,200}$/),
  /** Its name as Drive gave it, without email addresses or links; may be empty. */
  name: z.string().max(L.fileName),
  mimeType: z.string().max(200),
  modifiedTime: z.string().max(40).nullable(),
  check: RoomFileCheckSchema,
});
export type RoomFile = z.infer<typeof RoomFileSchema>;

/**
 * What Papermark last said about an item's link: read (ok), the link isn't in the connected Papermark
 * account (not_listed), or no Papermark connection members and Vizzy may read (no_connection). And
 * one Papermark isn't asked about: a link to one document inside a data room (in_room), whose views
 * Papermark counts only for the data room's own link.
 */
export const ROOM_VIEWS_STATES = ["ok", "not_listed", "no_connection", "in_room"] as const;
export type RoomViewsState = (typeof ROOM_VIEWS_STATES)[number];

/**
 * A Papermark check that couldn't finish: a read failed (Papermark refused or was slow, or a limit
 * was reached: failed), the link wasn't in a list of links Papermark cut short, so whether it is
 * there can't be told yet (cut_short), or YouGrow couldn't check who is in the brand
 * (people_unavailable), which waits 10 minutes instead of an hour. Kept beside the last check, never
 * in its place.
 */
export const ROOM_VIEWS_TRIED_STATES = ["failed", "cut_short", "people_unavailable"] as const;
export type RoomViewsTriedState = (typeof ROOM_VIEWS_TRIED_STATES)[number];

/** A person's id on the board (ct_ and 40 hex). */
export const ROOM_PERSON_ID = /^ct_[0-9a-f]{40}$/;

/**
 * True for a Papermark link to one document inside a data room: /view/<link>/d/<document>, on any
 * host. Papermark counts its views only for the data room's own link (/view/<link>), so anyone who
 * opened any document in the room would show under it: nothing is read or kept for it.
 */
export function papermarkRoomDocument(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    return /^\/view\/[^/]+\/d\/[^/]+\/?$/.test(new URL(raw.trim()).pathname);
  } catch {
    return false;
  }
}

/**
 * True when a kept check, as stored and whether or not it reads, holds anything about people: anyone
 * named (people that is anything but an empty list), a count of anyone else, or whether it asked who
 * opened it, saw views that named no one, the list went on or some times weren't read. What clears
 * with personal data off (clearRoomViewsPeople).
 */
export function keepsPeople(v: unknown): boolean {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  const named = o.people !== undefined && !(Array.isArray(o.people) && o.people.length === 0);
  return named || (typeof o.others === "number" && o.others > 0) || o.withPeople === true || o.more === true || o.untimed === true || o.unnamed === true;
}

const RoomViewerSchema = z.object({
  /** Their person id in this brand: never an email. */
  person: z.string().regex(ROOM_PERSON_ID),
  /** When they last opened it. */
  at: z.string().max(40),
  /** Seconds on their latest view, when Papermark timed it. */
  seconds: z.number().min(0).nullable(),
});
export type RoomViewer = z.infer<typeof RoomViewerSchema>;

export const RoomViewsSchema = z.object({
  at: z.string().max(40),
  /** The link this check was about: it shows only while the item's link is still this one. */
  link: z.string().max(L.link),
  state: z.enum(ROOM_VIEWS_STATES),
  /** Papermark's totals for the link's whole life; null for a data room link, which has none, or when Papermark gave none. */
  views: z.number().int().min(0).nullable(),
  viewers: z.number().int().min(0).nullable(),
  seconds: z.number().min(0).nullable(),
  /** The brand's own people who opened it, newest first; empty while personal data is off. */
  people: z.array(RoomViewerSchema).max(L.viewers),
  /** People not in this brand who opened it: counted, never kept. */
  others: z.number().int().min(0),
  /** Papermark has more views of the link than one check reads, so the people may go on. Absent in checks kept before it was. */
  more: z.boolean().optional(),
  /**
   * The check asked Papermark who opened it (personal data was on). A check made without it is due
   * again once personal data is on, and never says to turn on Require email. Absent: it didn't.
   */
  withPeople: z.boolean().optional(),
  /** Papermark didn't give every time this check (a timing call failed), so some people show none. */
  untimed: z.boolean().optional(),
  /**
   * On a check that asked who opened it: whether some views named no one (a visitor who typed no
   * email), the one case Require email would help. Absent in checks kept before it was.
   */
  unnamed: z.boolean().optional(),
  /** The link opens a data room, which has no totals. Absent: a document link, or a check kept before it was. */
  dataroom: z.boolean().optional(),
});
export type RoomViews = z.infer<typeof RoomViewsSchema>;

export const RoomViewsTriedSchema = z.object({
  at: z.string().max(40),
  /** The link that was tried: it counts only while the item's link is still this one. */
  link: z.string().max(L.link),
  state: z.enum(ROOM_VIEWS_TRIED_STATES),
});
export type RoomViewsTried = z.infer<typeof RoomViewsTriedSchema>;

const ItemStateSchema = z.object({
  status: z.enum(ROOM_STATUSES).optional(),
  link: z.string().max(L.link).optional(),
  where: z.enum(ROOM_WHERE).optional(),
  note: z.string().max(L.note).optional(),
  hidden: z.boolean().optional(),
  /** A file picked from Google Drive: its link is the item's link. One that doesn't read is left out, never the room. */
  file: RoomFileSchema.optional().catch(undefined),
  /** What Papermark last said about its link (RAISE_ROOM_VIEWS_ENABLED). One that doesn't read is left out, never the room. */
  views: RoomViewsSchema.optional().catch(undefined),
  /** The last Papermark check that couldn't finish, when it came after the last check kept. One that doesn't read is left out. */
  viewsTried: RoomViewsTriedSchema.optional().catch(undefined),
  at: z.string().max(40),
  by: z.string().max(128).optional(),
});
export type RoomItemState = z.infer<typeof ItemStateSchema>;

const CustomItemSchema = z.object({
  id: z.string().regex(CUSTOM_ITEM_ID),
  name: z.string().min(1).max(L.name),
  hint: z.string().max(L.hint).optional(),
  group: z.enum(ROOM_GROUPS),
  at: z.string().max(40),
});
export type RoomCustomItem = z.infer<typeof CustomItemSchema>;

/**
 * A room link's token (RAISE_ROOM_LINKS_ENABLED): "r-" and 24 random URL safe characters (144 bits),
 * the whole address of one investor's room page. The brand's room keeps each person's token so an
 * admin can copy it again; the routing table (src/lib/tenant/roomLinks.ts) keeps only its hash.
 */
export const ROOM_TOKEN = /^r-[A-Za-z0-9_-]{24}$/;

const RoomLinkSchema = z.object({
  token: z.string().regex(ROOM_TOKEN),
  at: z.string().max(40),
  by: z.string().max(128).optional(),
});
export type RoomLink = z.infer<typeof RoomLinkSchema>;

export const RoomDocSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  kind: z.literal("room"),
  kit: z.enum(ROOM_KITS),
  /** Each item's state by its id, starter or custom; an item with no state is Missing. */
  items: z.record(z.string().regex(ROOM_ITEM_ID), ItemStateSchema),
  custom: z.array(CustomItemSchema).max(L.custom),
  /** Each investor's live room link by their person id (RAISE_ROOM_LINKS_ENABLED). Gone when switched off. */
  links: z
    .record(z.string().regex(ROOM_PERSON_ID), RoomLinkSchema)
    .refine((m) => Object.keys(m).length <= L.links)
    .optional(),
  /** Ask the room's settings (ROOM_CHAT_ENABLED): on, the brand map lines it may use, the hand off's name. */
  chat: RoomChatSettingsReadSchema.optional().catch(undefined),
  /** Your story (RAISE_ROOM_STORY_ENABLED), above the files on every investor's page. One that doesn't read is left out, never the room. */
  story: RoomStorySchema.optional().catch(undefined),
  updatedAt: z.string(),
});
export type RoomDoc = z.infer<typeof RoomDocSchema>;

/** A picked Drive file as the tab, Vizzy and the investor page see it: never its ids. */
export interface RoomFileView {
  /** Its name from Drive, or "" when nothing was left after cleaning. */
  name: string;
  mimeType: string;
  /** When it was last edited in Drive. */
  editedAt: string | null;
  check: RoomFileCheck;
}

/** One of the brand's own people who opened an item's Papermark link, named when shown. */
export interface RoomViewerView extends RoomViewer {
  /** Their name now; absent until the server names them (and a person no longer in the brand is dropped). */
  name?: string;
}

/** What Papermark last said about an item's link, as the tab and Vizzy see it. */
export interface RoomViewsView {
  at: string;
  state: RoomViewsState;
  views: number | null;
  viewers: number | null;
  seconds: number | null;
  /** Only while this copy reads personal data from connectors; else empty. */
  people: RoomViewerView[];
  others: number;
  /** Papermark has more views than one check reads, so the people may go on: only with people shown. */
  more: boolean;
  /** The check asked who opened it: only with people shown. */
  withPeople: boolean;
  /** Some times weren't read this check: only with people shown. */
  untimed: boolean;
  /** Some views named no one (a visitor who typed no email): only with people shown; null for a check kept before this was. */
  unnamed: boolean | null;
  /** The link opens a data room, which has no totals. */
  dataroom: boolean;
}

/** A Papermark check that couldn't finish, as the tab sees it. */
export interface RoomViewsTriedView {
  at: string;
  state: RoomViewsTriedState;
}

/** One item as the Room tab shows it. */
export interface RoomItemView {
  id: string;
  name: string;
  hint: string | null;
  group: RoomGroup;
  status: RoomStatus;
  link: string | null;
  where: RoomWhere | null;
  note: string | null;
  hidden: boolean;
  /** An item the brand added, which it can remove. */
  custom: boolean;
  /** The file picked from Google Drive, with Drive on (`files`); null otherwise. */
  file: RoomFileView | null;
  /** What Papermark last said about its link, with room views on (`views`) and the link still the one checked; null otherwise. */
  views: RoomViewsView | null;
  /** The last Papermark check that couldn't finish, with room views on, when it came after the last check of the same link; null otherwise. */
  viewsTried: RoomViewsTriedView | null;
}

export interface RoomView {
  kit: RoomKit;
  /** Shown items, in their group's order and then the starter list's or the order added. */
  items: RoomItemView[];
  /** Hidden starter items, to show again. */
  hidden: RoomItemView[];
  ready: number;
  /** Shown items that count: every shown item but those Not needed. */
  counted: number;
  updatedAt: string | null;
}

/** Whether an item offers Open: only a Ready item with a link, as an investor's room page will show it. */
export function opensFile(item: Pick<RoomItemView, "status" | "link">): boolean {
  return item.status === "ready" && !!item.link;
}

/**
 * A picked file Drive last said is in the trash or gone, even when the connection couldn't be used
 * since: the investor page offers no Open for it, and it doesn't count as ready there, in Ask the room
 * or in Send the room. People it's shared with may still open a trashed file until it's deleted
 * forever, so the Room tab says so.
 */
export const fileCantOpen = (file: RoomFileView | null | undefined) => {
  const said = driveSaid(file?.check);
  return said === "trashed" || said === "gone";
};

/** Whether an investor's room page offers Open: as opensFile, but never for a file Drive last said is in the trash or gone. */
export function pageOpens(item: Pick<RoomItemView, "status" | "link" | "file">): boolean {
  return opensFile(item) && !fileCantOpen(item.file);
}

/** Whether an investor, Ask the room or Send the room counts an item as ready: Ready, and not a file Drive last said is in the trash or gone. */
export function readyForInvestors(item: Pick<RoomItemView, "status" | "file">): boolean {
  return item.status === "ready" && !fileCantOpen(item.file);
}

/** An item has been filled in when it is Ready or Not needed, or has a link or a note. Missing is where every item starts. */
export const filledIn = (s: RoomItemState | undefined) => !!s && ((s.status !== undefined && s.status !== "missing") || !!s.link || !!s.note);

const fileView = (f: RoomFile): RoomFileView => ({ name: f.name, mimeType: f.mimeType, editedAt: f.modifiedTime, check: f.check });

/**
 * The kept check, as shown: only for a Papermark item whose link is still the one checked, people
 * only with `people`. A link to one document inside a data room shows only that (in_room), whatever
 * a check kept before said: no totals and no one.
 */
export function viewsView(s: RoomItemState | undefined, people: boolean): RoomViewsView | null {
  const v = s?.views;
  if (!v || s?.where !== "papermark" || !s.link || v.link !== s.link) return null;
  if (papermarkRoomDocument(s.link)) {
    return { at: v.at, state: "in_room", views: null, viewers: null, seconds: null, people: [], others: 0, more: false, withPeople: false, untimed: false, unnamed: false, dataroom: false };
  }
  return {
    at: v.at,
    state: v.state,
    views: v.views,
    viewers: v.viewers,
    seconds: v.seconds,
    people: people ? v.people.map((p) => ({ ...p })) : [],
    others: people ? v.others : 0,
    more: people && v.more === true,
    withPeople: people && v.withPeople === true,
    untimed: people && v.untimed === true,
    unnamed: people ? (v.unnamed ?? null) : false,
    dataroom: v.dataroom === true,
  };
}

/** One Papermark item a person opened, by its name, as the last check kept it. */
export interface RoomOpened {
  item: string;
  at: string;
  seconds: number | null;
}

/** Every item (hidden ones too) whose kept Papermark check, as shown, names this person, newest first. */
export function openedBy(view: { items: RoomItemView[]; hidden: RoomItemView[] }, personId: string): RoomOpened[] {
  const out: RoomOpened[] = [];
  for (const i of [...view.items, ...view.hidden]) {
    const p = i.views?.people.find((v) => v.person === personId);
    if (p) out.push({ item: i.name, at: p.at, seconds: p.seconds });
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

/** The last check that couldn't finish, as shown: only for a Papermark item whose link is still the one tried, and only when it came after the last check of that link. */
export function viewsTriedView(s: RoomItemState | undefined): RoomViewsTriedView | null {
  const t = s?.viewsTried;
  if (!t || s?.where !== "papermark" || !s.link || t.link !== s.link) return null;
  const checked = s.views && s.views.link === s.link ? Date.parse(s.views.at) || 0 : 0;
  return (Date.parse(t.at) || 0) > checked ? { at: t.at, state: t.state } : null;
}

type ViewOpts = { files: boolean; views: boolean; people: boolean };

const view = (base: { id: string; name: string; hint?: string; group: RoomGroup }, s: RoomItemState | undefined, custom: boolean, o: ViewOpts): RoomItemView => ({
  id: base.id,
  name: base.name,
  hint: base.hint ?? null,
  group: base.group,
  status: s?.status ?? "missing",
  link: s?.link ?? null,
  where: s?.where ?? null,
  note: s?.note ?? null,
  hidden: !!s?.hidden,
  custom,
  file: o.files && s?.file ? fileView(s.file) : null,
  views: o.views ? viewsView(s, o.people) : null,
  viewsTried: o.views ? viewsTriedView(s) : null,
});

/**
 * What the Room tab shows: the kit's starter items, any item filled in from the other kit's list (so
 * switching the list never hides what was filled in), and the brand's own items, less the hidden
 * ones. A brand with no room yet sees the investor list, all Missing. `files`: Drive is on
 * (isRoomDriveEnabled), so a picked file's name and check show; off, the room reads as it did before
 * Drive. `views`: room views are on (isRoomViewsEnabled), so what Papermark last said about a
 * Papermark item's link shows; `people`: and personal data too (isRoomViewsPeopleEnabled), so the
 * brand's own people who opened it are listed (by id: the server names them). Pure.
 */
export function roomView(doc: Pick<RoomDoc, "kit" | "items" | "custom" | "updatedAt"> | null, kit?: RoomKit, opts: { files?: boolean; views?: boolean; people?: boolean } = {}): RoomView {
  const files: ViewOpts = { files: opts.files === true, views: opts.views === true, people: opts.views === true && opts.people === true };
  const k = kit ?? doc?.kit ?? "investor";
  const items = doc?.items ?? {};
  const own = STARTER_LISTS[k];
  const ownIds = new Set(own.map((i) => i.id));
  const other = STARTER_LISTS[k === "investor" ? "funding" : "investor"].filter((i) => !ownIds.has(i.id) && filledIn(items[i.id]));
  const all: RoomItemView[] = [...own.map((i) => view(i, items[i.id], false, files)), ...other.map((i) => view(i, items[i.id], false, files)), ...(doc?.custom ?? []).map((c) => view(c, items[c.id], true, files))];
  const order = (g: RoomGroup) => ROOM_GROUPS.indexOf(g);
  const sorted = all.map((v, i) => ({ v, i })).sort((a, b) => order(a.v.group) - order(b.v.group) || a.i - b.i).map((x) => x.v);
  const shown = sorted.filter((v) => !v.hidden);
  const counted = shown.filter((v) => v.status !== "not_needed");
  return { kit: k, items: shown, hidden: sorted.filter((v) => v.hidden), ready: counted.filter((v) => v.status === "ready").length, counted: counted.length, updatedAt: doc?.updatedAt ?? null };
}
