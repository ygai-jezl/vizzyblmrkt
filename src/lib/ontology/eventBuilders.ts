import { EventWriteSchema, type EventWrite } from "@/lib/types/ontologyEvent";
import type { AgentActionId } from "@/lib/types/agentAction";
import { changeProperties, consentEventKey, type ConsentChange, type ConsentPurpose, type ConsentState } from "./consent";
import {
  LIST_STAGE_FIELD,
  subjectKey,
  type EventActor,
  type EventSubject,
  type FieldChangeSource,
  type FieldObject,
  type ListAddedProperties,
  type ListRemovedProperties,
} from "./events";
import type { ContactPersonId } from "./person";

/**
 * Builders for the event history's rows: each gives an EventWrite that the writers in
 * src/lib/tenant/ontologyEvents.ts accept. Pure (no Firestore, no Node), so a bad input throws
 * here, at build time, not at commit.
 *
 * Keys make a write idempotent: the same key in the same brand is stored once. Recommended keys
 * for consumers:
 * - a field change (the default here): `field|<subjectKey>|<fieldId>|<nonce>`, unique per
 *   committed change. A retried transaction makes a new nonce and only one attempt commits, so
 *   dedupe never fires for these keys, by design;
 * - B5's stage and tag moves: `move|<personId>|<changedAt>|<tag>`, deterministic, so a retried
 *   sync writes nothing twice;
 * - agent steps: `agent|<actionId>|<rev>`, written by the tenant layer only.
 * Never an address or a name in a key.
 *
 * productUserId goes on a row only when the row is about one product user's own data (B5's
 * product-derived moves), never on a change to the person as a whole, so erasing one product
 * never removes the person's own history.
 */

/** The instant in the one stored form (toISOString), or an error for one that isn't a time. */
function canonical(at: string): string {
  const ms = Date.parse(at);
  if (!Number.isFinite(ms)) throw new Error("bad_event_at");
  return new Date(ms).toISOString();
}

/** The write, checked: a bad one throws with the field and the rule, never the value. */
function checked(write: EventWrite): EventWrite {
  const parsed = EventWriteSchema.safeParse(write);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new Error(`bad_event:${issue ? `${issue.path.join(".")}:${issue.message}` : "invalid"}`);
  }
  return parsed.data as EventWrite;
}

export interface FieldChangedArgs {
  subject: EventSubject;
  /** The person, for a person subject (equal to subject.id); null for a company or an idea. */
  personId: ContactPersonId | null;
  fieldId: string;
  object: FieldObject;
  before: unknown;
  after: unknown;
  source: FieldChangeSource;
  actor: EventActor;
  at: string;
  /** Only on a change about one product user's own data. */
  productUserId?: string | null;
  /** The agent action that made the change, when one did. */
  agentActionId?: AgentActionId | null;
  key?: string;
  /** Makes the default key unique; inject one in tests. */
  nonce?: () => string;
}

/** One field's change on a person, company or idea, with its value before and after. */
export function fieldChangedEvent(a: FieldChangedArgs): EventWrite {
  const nonce = a.nonce ?? (() => globalThis.crypto.randomUUID());
  return checked({
    key: a.key ?? `field|${subjectKey(a.subject)}|${a.fieldId}|${nonce()}`,
    kind: "record.field_changed",
    at: canonical(a.at),
    subject: a.subject,
    personId: a.personId,
    productUserId: a.productUserId ?? null,
    fieldId: a.fieldId,
    agentActionId: a.agentActionId ?? null,
    source: { system: a.source === "agent" ? "agent" : "app" },
    actor: a.actor,
    properties: { fieldId: a.fieldId, object: a.object, before: a.before ?? null, after: a.after ?? null, source: a.source },
  });
}

export interface RecordCreatedArgs {
  subject: EventSubject;
  personId: ContactPersonId | null;
  /** How it was created, e.g. "form", "palette" or "vizzy". */
  via: string;
  actor: EventActor;
  at: string;
  /** The agent action that filled it, when one did (a pasted list's card, too). */
  agentActionId?: AgentActionId | null;
  /** Where a pasted list, or the firm someone was added at, came from: at most 80 characters, written only when set. */
  source?: string | null;
  key?: string;
}

/**
 * A person, company or idea created. The default key carries the time, so a person removed by a
 * sync and created again later never collides with their first row.
 */
export function recordCreatedEvent(a: RecordCreatedArgs): EventWrite {
  if (a.subject.type === "agent_action") throw new Error("bad_event:subject:an agent action is created through proposeAgentAction");
  const at = canonical(a.at);
  return checked({
    key: a.key ?? `created|${subjectKey(a.subject)}|${at}`,
    kind: "record.created",
    at,
    subject: a.subject,
    personId: a.personId,
    agentActionId: a.agentActionId ?? null,
    source: { system: a.agentActionId ? "agent" : "app" },
    actor: a.actor,
    properties: { object: a.subject.type, via: a.via, ...(a.source ? { source: a.source } : {}) },
  });
}

export interface ConsentRecordedArgs {
  personId: ContactPersonId;
  purpose: ConsentPurpose;
  /** A short code (B4 owns the list), e.g. "verbal". */
  how: string;
  note: string | null;
  /** The team member's user id, never an address. */
  recordedBy: string;
  agreedAt: string | null;
  at: string;
  actor: EventActor;
  /** Granted unless said: B withdraws only what the team recorded for someone added by hand. */
  state?: ConsentState;
  key?: string;
}

/**
 * A person's consent to one purpose, granted or withdrawn. B records both for people added by
 * hand; piece F owns consent for every channel.
 */
export function consentRecordedEvent(a: ConsentRecordedArgs): EventWrite {
  const at = canonical(a.at);
  const state = a.state ?? "granted";
  return checked({
    // A grant keeps the key it always had; a withdrawal at the same moment has its own.
    key: a.key ?? (state === "granted" ? `consent|${a.personId}|${a.purpose}|${at}` : `consent|${a.personId}|${a.purpose}|${state}|${at}`),
    kind: "consent.recorded",
    at,
    subject: { type: "person", id: a.personId },
    personId: a.personId,
    source: { system: "app" },
    actor: a.actor,
    properties: { purpose: a.purpose, state, how: a.how, note: a.note, recordedBy: a.recordedBy, agreedAt: a.agreedAt },
  });
}

/**
 * Piece F's consent.recorded row for one change (CONSENT_RECORD_ENABLED): the place, the basis,
 * where it came from and the ids it names in refs (never an address). The key is
 * consentEventKey's, so a retried write is stored once. A product's change comes from the product
 * (source connect); a spam report from Mandrill; everything else from the app.
 */
export function consentChangeEvent(c: ConsentChange, actor: EventActor): EventWrite {
  const at = canonical(c.at);
  const personId = c.personId as ContactPersonId;
  const system = c.source === "your_app" ? "connect" : c.source === "spam_report" ? "mandrill" : "app";
  const connectionId = c.source === "your_app" ? c.refs?.connectionId : undefined;
  return checked({
    key: consentEventKey({ ...c, at }),
    kind: "consent.recorded",
    at,
    subject: { type: "person", id: personId },
    personId,
    productUserId: c.productUserId ?? null,
    source: { system, ...(connectionId ? { connectionId } : {}) },
    actor,
    refs: c.refs && Object.keys(c.refs).length ? { ...c.refs } : null,
    properties: { ...changeProperties(c) },
  });
}

// --- Lists (piece E) ----------------------------------------------------------------------------

/** A list entry's record: its person (personId set) or its company, and the list and entry in refs. */
export interface ListEntryRef {
  object: "person" | "company";
  recordId: string;
  listId: string;
  entryId: string;
}

function listSubject(e: ListEntryRef): { subject: EventSubject; personId: ContactPersonId | null } {
  return e.object === "person"
    ? { subject: { type: "person", id: e.recordId }, personId: e.recordId as ContactPersonId }
    : { subject: { type: "company", id: e.recordId }, personId: null };
}

export interface ListAddedArgs {
  entry: ListEntryRef;
  stage: string;
  how: ListAddedProperties["how"];
  actor: EventActor;
  at: string;
  agentActionId?: AgentActionId | null;
  key?: string;
}

/**
 * A record joined a list, at a stage. The default key is the entry and the moment, so a retried add
 * writes it once, and a record removed and added again later gets a row of its own.
 */
export function listAddedEvent(a: ListAddedArgs): EventWrite {
  const at = canonical(a.at);
  const { subject, personId } = listSubject(a.entry);
  const properties: ListAddedProperties = { object: a.entry.object, stage: a.stage, how: a.how };
  return checked({
    key: a.key ?? `list_added|${a.entry.entryId}|${at}`,
    kind: "record.list_added",
    at,
    subject,
    personId,
    agentActionId: a.agentActionId ?? null,
    source: { system: a.agentActionId ? "agent" : "app" },
    actor: a.actor,
    refs: { listId: a.entry.listId, entryId: a.entry.entryId },
    properties: properties as unknown as Record<string, unknown>,
  });
}

export interface ListRemovedArgs {
  entry: ListEntryRef;
  was: Omit<ListRemovedProperties, "object">;
  actor: EventActor;
  at: string;
  key?: string;
}

/** A record left a list. Its stage and values before stay on the row, so Undo can put them back. */
export function listRemovedEvent(a: ListRemovedArgs): EventWrite {
  const at = canonical(a.at);
  const { subject, personId } = listSubject(a.entry);
  const properties: ListRemovedProperties = { object: a.entry.object, ...a.was };
  return checked({
    key: a.key ?? `list_removed|${a.entry.entryId}|${at}`,
    kind: "record.list_removed",
    at,
    subject,
    personId,
    source: { system: "app" },
    actor: a.actor,
    refs: { listId: a.entry.listId, entryId: a.entry.entryId },
    properties: properties as unknown as Record<string, unknown>,
  });
}

export interface ListFieldChangedArgs {
  entry: ListEntryRef;
  /** The list's stage (LIST_STAGE_FIELD) or one of the list's own fields. */
  fieldId: string;
  before: unknown;
  after: unknown;
  source: FieldChangeSource;
  actor: EventActor;
  at: string;
  agentActionId?: AgentActionId | null;
  key?: string;
  nonce?: () => string;
}

/** A move between a list's stages, or a change to one of a list's own values, on the record's subject. */
export function listFieldChangedEvent(a: ListFieldChangedArgs): EventWrite {
  const { subject, personId } = listSubject(a.entry);
  const nonce = a.nonce ?? (() => globalThis.crypto.randomUUID());
  const write = fieldChangedEvent({
    subject,
    personId,
    fieldId: a.fieldId,
    object: a.entry.object,
    before: a.before,
    after: a.after,
    source: a.source,
    actor: a.actor,
    at: a.at,
    agentActionId: a.agentActionId ?? null,
    key: a.key ?? `list_field|${a.entry.entryId}|${a.fieldId}|${nonce()}`,
  });
  return checked({ ...write, refs: { listId: a.entry.listId, entryId: a.entry.entryId } });
}

export { LIST_STAGE_FIELD };
