import { z } from "zod";
import { MetricBlockSchema, PERIOD_MONTH } from "@/lib/raise/docs/types";

/**
 * An investor update (RAISE_UPDATES_ENABLED): one record in the brand's `raise_docs` store, kind
 * "update", beside its decks. A draft holds the subject, an opening line, up to six numbers (the
 * deck's metric blocks: filled by the server, never written by the model, each with its source and
 * date), what went well, what's hard and how people could help. Sending freezes it: the email as it
 * went (without each person's own unsubscribe link), its numbers and how many it went to. A sent
 * update is read only. Pure and client safe.
 */

export const RAISE_UPDATE_LIMITS = {
  /** Drafts a brand can hold at once; sent updates never count against it. */
  drafts: 20,
  /** The most updates a list reads (years of monthly ones). */
  listed: 500,
  subject: 120,
  intro: 800,
  items: 5,
  item: 280,
  numbers: 6,
  brief: 1500,
  /** The most people one update goes to. */
  recipients: 500,
  html: 250_000,
  text: 60_000,
  from: 320,
} as const;

const L = RAISE_UPDATE_LIMITS;

export const RAISE_UPDATE_ID = /^ru_[a-z0-9]{12}$/;
export const isRaiseUpdateId = (id: unknown): id is string => typeof id === "string" && RAISE_UPDATE_ID.test(id);

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
/** A fresh random id of `n` lowercase letters and digits after the prefix (Web Crypto, so client safe). */
export function randomId(prefix: string, n: number): string {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return `${prefix}${out}`;
}
export const newUpdateId = () => randomId("ru_", 12);

export const UPDATE_STATUSES = ["draft", "sent"] as const;
export type UpdateStatus = (typeof UPDATE_STATUSES)[number];

/** The three lists an update holds, in the order the email shows them. */
export const UPDATE_SECTIONS = ["wins", "hard", "help"] as const;
export type UpdateSection = (typeof UPDATE_SECTIONS)[number];

const Text = (max: number) => z.string().max(max);
const Stamp = z.string().max(40);

/** A number in an update, with the same number in the last update that went out, when there was one. */
export const UpdateNumberSchema = z.object({
  block: MetricBlockSchema,
  was: z
    .object({
      value: z.number().finite(),
      display: Text(80),
      /** The month that update was for. */
      month: z.string().regex(PERIOD_MONTH),
    })
    .optional(),
});
export type UpdateNumber = z.infer<typeof UpdateNumberSchema>;

/** Where each person's own unsubscribe link goes in the kept email; replaced per person when it is sent. */
export const UNSUBSCRIBE_PLACEHOLDER = "https://unsubscribe.placeholder.invalid/";

/** What went out, kept as it was. */
export const SentSchema = z.object({
  at: Stamp,
  /** The admin's user id. */
  by: Text(128),
  /** How many confirmed people it was for when it was sent: the length of `to`. */
  recipients: z.number().int().min(0),
  /** How many of them were queued; less than recipients only while a send is being finished. */
  queued: z.number().int().min(0),
  /** The rest weren't sent it, as the brand was stopped when it was due (src/lib/brands/startAgain.ts). Gone once the send is finished. */
  stopped: z.literal(true).optional(),
  /** Of the rest, how many may have had it all the same: theirs was on its way as the brand stopped. Gone with `stopped`. */
  unsure: z.number().int().min(1).optional(),
  /** The sign-up ids it was for, fixed at Send: exactly these are queued, and nobody who confirmed later. Read whole only. */
  to: z.array(Text(128)).max(L.recipients).optional(),
  subject: Text(L.subject + 20),
  /** The email's HTML as it went, with UNSUBSCRIBE_PLACEHOLDER where each person's own link goes. Read whole only. */
  html: Text(L.html).optional(),
  text: Text(L.text).optional(),
  /** The From line it went with, and its parts as every email uses them. */
  from: Text(L.from),
  fromName: Text(200).optional(),
  /** The brand's own verified address, or none for the deployment's own. */
  fromEmail: Text(L.from).optional(),
  replyTo: Text(L.from).optional(),
  /** The privacy policy it linked to. */
  privacyUrl: Text(600).optional(),
});
export type Sent = z.infer<typeof SentSchema>;

/** How many people a sent update has gone to: everyone it was for, less any it couldn't go to while the brand was stopped. */
export const wentTo = (sent: Pick<Sent, "recipients" | "queued" | "stopped">): number => (sent.stopped ? sent.queued : sent.recipients);

/** Who an update couldn't go to while the brand was stopped: those who never had it, and those who may have, as theirs was on its way. */
export function heldBack(sent: Pick<Sent, "recipients" | "queued" | "stopped" | "unsure">): { never: number; unsure: number } {
  const left = sent.stopped ? sent.recipients - sent.queued : 0;
  const unsure = Math.min(sent.unsure ?? 0, left);
  return { never: left - unsure, unsure };
}

export const RaiseUpdateSchema = z.object({
  id: z.string().regex(RAISE_UPDATE_ID),
  tenantId: z.string().min(1),
  kind: z.literal("update"),
  status: z.enum(UPDATE_STATUSES),
  /** The month it's about: "2026-11". */
  month: z.string().regex(PERIOD_MONTH),
  /** The email's subject. */
  title: Text(L.subject),
  intro: Text(L.intro),
  numbers: z.array(UpdateNumberSchema).max(L.numbers),
  wins: z.array(Text(L.item)).max(L.items),
  hard: z.array(Text(L.item)).max(L.items),
  help: z.array(Text(L.item)).max(L.items),
  /** Starts at 1; each saved change adds one, so a save from an older copy is refused. */
  version: z.number().int().min(1),
  made: z.object({ promptId: Text(60), version: z.number().int(), model: Text(80) }).optional(),
  sent: SentSchema.optional(),
  /** Set, in a transaction, as a draft is deleted: it can no longer be sent or saved. */
  deleting: z.literal(true).optional(),
  createdAt: Stamp,
  createdBy: Text(128),
  updatedAt: Stamp,
  updatedBy: Text(128),
});
export type RaiseUpdate = z.infer<typeof RaiseUpdateSchema>;

/** A stored update, or null when the record isn't one or can't be read. */
export function parseRaiseUpdate(raw: unknown): RaiseUpdate | null {
  const r = RaiseUpdateSchema.safeParse(raw);
  return r.success ? r.data : null;
}

/** What a person can change on a draft. */
export interface UpdateText {
  title: string;
  intro: string;
  wins: string[];
  hard: string[];
  help: string[];
}

/** An update in the list. */
export interface RaiseUpdateSummary {
  id: string;
  title: string;
  month: string;
  status: UpdateStatus;
  version: number;
  updatedAt: string;
  sentAt?: string;
  recipients?: number;
}
