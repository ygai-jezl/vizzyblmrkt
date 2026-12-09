import { z } from "zod";
import { RoomChatDaySchema, RoomChatSettingsReadSchema, RoomChatUseSchema } from "./chat/types";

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

export const ROOM_LIMITS = { custom: 30, name: 80, hint: 120, note: 200, link: 500, items: 80, links: 500 } as const;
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

/** A note as kept: one line, no email address or link, cut to length. Empty when nothing is left. */
export function cleanRoomNote(raw: string): string {
  return raw
    .replace(/\S+@\S+\.\S+/g, "")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, L.note);
}

/** A name or a hint as kept: one line, no email address or link, cut to `max`. */
export function cleanRoomText(raw: string, max: number): string {
  return cleanRoomNote(raw).slice(0, max);
}

const ItemStateSchema = z.object({
  status: z.enum(ROOM_STATUSES).optional(),
  link: z.string().max(L.link).optional(),
  where: z.enum(ROOM_WHERE).optional(),
  note: z.string().max(L.note).optional(),
  hidden: z.boolean().optional(),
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
/** A person's id on the board (ct_ and 40 hex). */
export const ROOM_PERSON_ID = /^ct_[0-9a-f]{40}$/;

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
  /** Questions sent to the model this month (ROOM_CHAT_ENABLED), counted in a transaction before each call. */
  chatUse: RoomChatUseSchema.optional().catch(undefined),
  /** Questions each link asked today (ROOM_CHAT_ENABLED), counted in a transaction before anything else. */
  chatDay: RoomChatDaySchema.optional().catch(undefined),
  updatedAt: z.string(),
});
export type RoomDoc = z.infer<typeof RoomDocSchema>;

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

/** An item has been filled in when it is Ready or Not needed, or has a link or a note. Missing is where every item starts. */
export const filledIn = (s: RoomItemState | undefined) => !!s && ((s.status !== undefined && s.status !== "missing") || !!s.link || !!s.note);

const view = (base: { id: string; name: string; hint?: string; group: RoomGroup }, s: RoomItemState | undefined, custom: boolean): RoomItemView => ({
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
});

/**
 * What the Room tab shows: the kit's starter items, any item filled in from the other kit's list (so
 * switching the list never hides what was filled in), and the brand's own items, less the hidden
 * ones. A brand with no room yet sees the investor list, all Missing. Pure.
 */
export function roomView(doc: Pick<RoomDoc, "kit" | "items" | "custom" | "updatedAt"> | null, kit?: RoomKit): RoomView {
  const k = kit ?? doc?.kit ?? "investor";
  const items = doc?.items ?? {};
  const own = STARTER_LISTS[k];
  const ownIds = new Set(own.map((i) => i.id));
  const other = STARTER_LISTS[k === "investor" ? "funding" : "investor"].filter((i) => !ownIds.has(i.id) && filledIn(items[i.id]));
  const all: RoomItemView[] = [...own.map((i) => view(i, items[i.id], false)), ...other.map((i) => view(i, items[i.id], false)), ...(doc?.custom ?? []).map((c) => view(c, items[c.id], true))];
  const order = (g: RoomGroup) => ROOM_GROUPS.indexOf(g);
  const sorted = all.map((v, i) => ({ v, i })).sort((a, b) => order(a.v.group) - order(b.v.group) || a.i - b.i).map((x) => x.v);
  const shown = sorted.filter((v) => !v.hidden);
  const counted = shown.filter((v) => v.status !== "not_needed");
  return { kit: k, items: shown, hidden: sorted.filter((v) => v.hidden), ready: counted.filter((v) => v.status === "ready").length, counted: counted.length, updatedAt: doc?.updatedAt ?? null };
}
