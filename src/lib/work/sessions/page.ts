import { getOrganisation, setOrganisationWorkTranscripts, transcriptStoreOf } from "@/lib/tenant";
import { FORMER_TEAM_MEMBER } from "@/lib/team/former";
import { namesFor } from "../agentApi";
import { isWorkSessionStatusEnabled, isWorkSessionTitlesEnabled, isWorkTranscriptsEnabled } from "../flags";
import { ok, refuse, type WorkResult } from "../result";
import { dayIn } from "../schedule";
import { brandIn, nowOf, workNameOf, type WorkDeps, type WorkScope } from "../scope";
import { possessive, whenWords } from "../screenWords";
import { dayOf } from "../words";
import type { TranscriptItem } from "./lines";
import { readSession } from "./service";
import { readTranscript, regionName, type TranscriptInclude, type TranscriptPage } from "./transcript";
import { keptUntilLine, pageWords, removedLine, TRANSCRIPT_COPY, transcriptKeyOffLine, transcriptNoOwnersLine, transcriptOffLine, transcriptSizeLine } from "./transcriptWords";
import { sessionRow, transcriptOpenersLine, type SessionRowView } from "./view";
import { opensSession } from "./who";

/**
 * What the session page (/admin/work/sessions/[id], plan screen 9) and the Work keys page's
 * transcripts row (screen 10) show, read on the server for the person and handed down as plain
 * data. Who sees and opens what comes from the sessions service and decision S13's rule.
 */

// --- The organisation's setting ----------------------------------------------------------------

export interface TranscriptsRow {
  title: string;
  /** "For all of Hearth Bakery. Owners only. Turned on by you on 26 Nov." */
  line: string;
  on: boolean;
  /** An owner may turn it on or off. */
  canChange: boolean;
  /** New Claude Code keys may keep transcripts: on, in a region with a bucket. */
  keysMayKeep: boolean;
  /** The make dialog's line under Keep full transcripts. */
  keyHint: string;
  /** The organisation's name as Work shows it. */
  name: string;
  /** The organisation has no owners, so nobody can turn it on. */
  noOwners: boolean;
  /** Why a key made now won't keep transcripts, for the make dialog; null when it can keep them. */
  keyOff: string | null;
  /** The person may turn it on from the make dialog: an owner, off, in a region with a bucket. */
  turnOnHere: boolean;
}

async function whoName(scope: WorkScope, userId: string, deps: WorkDeps): Promise<string> {
  if (userId === scope.userId) return "you";
  const names = await namesFor(scope, [userId], deps);
  return names[userId] ?? FORMER_TEAM_MEMBER;
}

/** The Work keys page's row for Keep full transcripts of coding sessions; null while WORK_TRANSCRIPTS_ENABLED is off. */
export async function transcriptsRowFor(scope: WorkScope, deps: WorkDeps = {}): Promise<TranscriptsRow | null> {
  if (!isWorkTranscriptsEnabled()) return null;
  const name = workNameOf(scope);
  const region = regionName(scope.session.region);
  const base = { title: TRANSCRIPT_COPY.orgTitle, keyHint: keyHintOf(scope), name };
  if (scope.standalone) {
    const line = transcriptOffLine("standalone", { region, organisation: null });
    return { ...base, line, on: false, canChange: false, keysMayKeep: false, noOwners: false, keyOff: line, turnOnHere: false };
  }
  const ready = transcriptStoreOf(deps).ready(scope.session.region);
  const org = await getOrganisation(scope.organisationId, deps.controlDb);
  const set = org?.workTranscripts ?? null;
  const on = set?.on === true;
  // An organisation older than owners (made by the backfill) may have none: say so, rather than a bare Off.
  const noOwners = !!org && org.ownerIds.length === 0;
  const head = `For all of ${name}. ${TRANSCRIPT_COPY.orgOwnersOnly}`;
  const said = set ? ` Turned ${on ? "on" : "off"} by ${await whoName(scope, set.by, deps)} on ${dayOf(set.at, scope.session.timeZone)}.` : "";
  const regionOff = transcriptOffLine("region", { region, organisation: name });
  const line = !ready ? `${head} ${regionOff}` : noOwners && !on ? `${head} ${transcriptNoOwnersLine(name)}` : `${head}${said}${on ? "" : ` ${TRANSCRIPT_COPY.orgOff}`}`;
  const keysMayKeep = on && ready;
  const keyOff = keysMayKeep ? null : !ready ? regionOff : noOwners ? transcriptNoOwnersLine(name) : transcriptKeyOffLine(name, scope.owner);
  return { ...base, line, on, canChange: scope.owner, keysMayKeep, noOwners, keyOff, turnOnHere: scope.owner && ready && !on };
}

/** "The whole conversation, with secrets and contact details removed on this computer and again on the server. Kept 180 days, in Europe. You, Hearth Bakery's admins and its owners can open them." */
function keyHintOf(scope: WorkScope): string {
  const brand = scope.session.name;
  const owners = scope.standalone || !scope.organisationName ? "" : scope.organisationName === brand ? " and its owners" : ` and ${possessive(scope.organisationName)} owners`;
  return `The whole conversation, with secrets and contact details removed on this computer and again on the server. Kept 180 days, in ${regionName(scope.session.region)}. You, ${possessive(brand)} admins${owners} can open them.`;
}

/** An owner turns Keep full transcripts of coding sessions on or off for the whole organisation. */
export async function setTranscriptsByOwner(scope: WorkScope, on: boolean, deps: WorkDeps = {}): Promise<WorkResult<{ on: boolean; row: TranscriptsRow | null }>> {
  if (scope.actor.kind !== "person") return refuse("transcripts_owners");
  if (scope.standalone) return refuse("transcripts_no_organisation");
  if (!scope.owner) return refuse("transcripts_owners");
  const org = await setOrganisationWorkTranscripts(scope.organisationId, on, scope.userId, deps.controlDb);
  if (!org) return refuse("no_organisation");
  console.info(JSON.stringify({ severity: "INFO", message: "[work_transcripts] organisation setting", event: "work_transcripts_set", organisationId: scope.organisationId, on }));
  return ok({ on, row: await transcriptsRowFor(scope, deps) });
}

// --- The session page --------------------------------------------------------------------------

/** One line of a transcript as the page draws it. */
export interface TranscriptLineView {
  key: string;
  kind: TranscriptItem["kind"];
  /** "Tom", "You", "Claude", "Tool call", "Tool result". */
  who: string;
  time: string;
  tool: string | null;
  trigger: "auto" | "manual" | null;
  text: string;
}

export interface TranscriptPageView {
  part: number;
  parts: number;
  page: number;
  pages: number;
  /** "Part 3 of 7 · page 2 of 4". */
  where: string;
  gone: boolean;
  find: string | null;
  include: TranscriptInclude[];
  lines: TranscriptLineView[];
}

/** A page as the page draws it: who said each line, in the brand's time zone. */
export function transcriptPageView(p: TranscriptPage, o: { person: string; timeZone: string; today: string }): TranscriptPageView {
  const who = (i: TranscriptItem) =>
    i.kind === "person" ? o.person : i.kind === "claude" ? TRANSCRIPT_COPY.claude : i.kind === "tool_call" ? TRANSCRIPT_COPY.toolCall : i.kind === "tool_result" ? TRANSCRIPT_COPY.toolResult : "";
  return {
    part: p.part,
    parts: p.parts,
    page: p.page,
    pages: p.pages,
    where: pageWords(p),
    gone: p.gone,
    find: p.find,
    include: p.include,
    lines: p.items.map((i, k) => ({ key: `${i.line}:${k}`, kind: i.kind, who: who(i), time: i.at ? whenWords(i.at, o.timeZone, o.today) : "", tool: i.tool ?? null, trigger: i.trigger ?? null, text: i.text })),
  };
}

export interface SessionPageView {
  id: string;
  row: SessionRowView;
  /** The tasks it worked on that the reader sees, for its line and the crumbs. */
  tasks: Array<{ ref: number; title: string; href: string }>;
  facts: Array<{ label: string; value: string }>;
  /** "Only Tom, Hearth Bakery's admins and its owners can open this transcript." */
  openers: string;
  transcript:
    | { kind: "open"; removed: string; kept: string; size: string; page: TranscriptPageView }
    | { kind: "closed"; line: string }
    | { kind: "none"; line: string };
}

/** The session page for a reader who sees the session; null when they don't. */
export async function sessionPage(scope: WorkScope, id: string, deps: WorkDeps = {}, o: { part?: number; page?: number } = {}): Promise<SessionPageView | null> {
  const r = await readSession(scope, id, deps);
  if (!r) return null;
  const s = r.facts.session;
  const now = nowOf(deps);
  const tz = scope.session.timeZone;
  const today = dayIn(now, tz);
  const names = await namesFor(scope, [s.userId, ...r.notes.flatMap((x) => (x.textRemoved ? [x.textRemoved.by] : []))], deps);
  const mine = s.userId === scope.userId;
  const person = mine ? "you" : (names[s.userId] ?? FORMER_TEAM_MEMBER);
  const openers = transcriptOpenersLine({ person, mine, brandName: brandIn(scope, s.brandId)?.name ?? "its brand", organisationName: scope.standalone ? null : scope.organisationName });
  const row = sessionRow({ session: s, keyName: r.facts.keyName, notes: r.notes, tasks: r.tasks, can: r.can, transcriptLine: openers }, { me: scope.userId, names, now, timeZone: tz, titles: isWorkSessionTitlesEnabled(), status: isWorkSessionStatusEnabled() });
  const t = s.transcript;
  const newest = s.commits.list[s.commits.list.length - 1];
  const summaries = r.notes.filter((x) => x.kind === "compaction").length;
  const others = r.notes.length - summaries;
  const facts: SessionPageView["facts"] = [
    ...(r.tasks.length ? [{ label: TRANSCRIPT_COPY.facts.task, value: r.tasks.map((x) => `#${x.ref} ${x.title}`).join(", ") }] : []),
    ...(s.repo ? [{ label: TRANSCRIPT_COPY.facts.repo, value: s.repo.name }] : []),
    ...(s.branch ? [{ label: TRANSCRIPT_COPY.facts.branch, value: s.branch }] : []),
    ...(s.prs.length ? [{ label: TRANSCRIPT_COPY.facts.prs, value: s.prs.map((p) => `${p.repo} ${p.number}`).join(", ") }] : []),
    ...(s.commits.n ? [{ label: TRANSCRIPT_COPY.facts.commits, value: `${s.commits.n.toLocaleString("en-GB")}${newest ? ` (newest: ${newest.subject})` : ""}` }] : []),
    {
      label: TRANSCRIPT_COPY.facts.notes,
      value: `${summaries} ${summaries === 1 ? "summary" : "summaries"}, ${others} ${others === 1 ? "note" : "notes"}`,
    },
    ...(t?.on ? [{ label: TRANSCRIPT_COPY.facts.transcript, value: transcriptSizeLine(t) }] : []),
    { label: TRANSCRIPT_COPY.facts.ranOn, value: s.where === "cloud" ? "the cloud" : [r.facts.keyName, s.folder ? `in the folder ${s.folder}` : null].filter(Boolean).join(", ") || "a computer" },
  ];
  const tasks = r.tasks.map((x) => ({ ref: x.ref, title: x.title, href: `/admin/work/${x.ref}` }));
  const base = { id: s.id, row, tasks, facts, openers };
  if (!t?.on) return { ...base, transcript: { kind: "none", line: row.transcriptLine } };
  if (!isWorkTranscriptsEnabled()) return { ...base, transcript: { kind: "none", line: transcriptOffLine("copy", { region: regionName(s.region), organisation: null }) } };
  if (!opensSession(scope, s)) return { ...base, transcript: { kind: "closed", line: openers } };
  const read = await readTranscript(scope, s, { part: o.part, page: o.page }, deps);
  if (!read.ok) return { ...base, transcript: { kind: "none", line: row.transcriptLine } };
  return {
    ...base,
    transcript: {
      kind: "open",
      removed: removedLine({ hook: t.removed, serverCaught: t.serverCaught, person: names[s.userId] ?? FORMER_TEAM_MEMBER, mine, cloud: s.where === "cloud" }),
      kept: keptUntilLine({ region: regionName(s.region), deleteAfter: t.deleteAfter, timeZone: tz }),
      size: transcriptSizeLine(t),
      page: transcriptPageView(read.value, { person: mine ? "You" : (names[s.userId] ?? FORMER_TEAM_MEMBER), timeZone: tz, today }),
    },
  };
}
