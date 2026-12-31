"use client";

import { useEffect, useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import {
  BlogSeenSchema,
  SEEN_ADDED_BY_YOU,
  type BlogSeen,
  type BlogSeenNote,
  type BlogSeenQuestion,
  type BlogSeenResting,
  BlogEntityRelation,
  BlogIntent,
  BlogLinkIntent,
  CONTENT_PLAN_LIMITS,
  type BlogBrief,
  type BlogEntity,
  type BlogLink,
  type BlogQuestion,
  type BlogPress,
  type BlogSource,
  type BlogTheirBar,
  type BlogTheirCoverage,
  type BlogTheirPoints,
} from "@/lib/types/contentPlan";
import { NO_PRESS_SOURCES, PRESS_LEFT_OUT_TITLE, PRESS_SOURCES_TITLE, PRESS_TITLE, PRESS_WORDS_LINE, leftOutLine, leftOutMoreLine, pressBadge, pressOriginLine } from "@/lib/publishers/pressWords";
import { dayMonth } from "@/lib/nextUp/chipText";
import { BAR_BEAT, BAR_BEAT_NOBODY, BAR_TITLE, barFrom, barLines } from "@/lib/competitors/barView";
import { hostOf, normalizeUrl } from "@/lib/content/blog/brief";
import { evidenceItems, outlineIsOld } from "@/lib/content/blog/outlineEvidence";
import {
  editOf,
  MAX_OUTLINE_SECTIONS,
  MIN_OUTLINE_SECTIONS,
  OUTLINE_CHANGE,
  OUTLINE_EMPTY,
  OUTLINE_FORMAT_OPTIONS,
  OUTLINE_HELD,
  OUTLINE_MAKE,
  OUTLINE_MAKE_AGAIN,
  OUTLINE_MAKING,
  OUTLINE_NEEDS,
  OUTLINE_REPLACES,
  OUTLINE_SKILL_CHANGED,
  OUTLINE_SKILL_REFUSED,
  OUTLINE_STALE,
  OUTLINE_TITLE,
  OUTLINE_WRITE,
  outlineBadge,
  outlineMissing,
  outlineQuestion,
  sectionChips,
  type OutlineEdit,
} from "@/lib/content/blog/outlineView";
import { mapQuestion, withSubject, type ArticleMap } from "@/lib/content/blog/articleMap";
import { notOnMap } from "@/lib/content/blog/names";
import type { BlogHubControls, OutlineControls } from "./types";
import { MapSubjectSearch } from "@/components/admin/brand-kit/MapSubjectSearch";
import { BRAND_KIT_NOTES_ROUTE } from "@/lib/content/brandKit";
import { BRAND_NOTE_LIMITS } from "@/lib/types/brandNote";
import { restDate, tookItOut } from "@/lib/brandNotes/rest";
import type { AnswerSave, SeenAnswers } from "./useSeenAnswers";
import { GetFromGoogle } from "@/components/admin/signals/GetFromGoogle";

/**
 * The blog hub's brief, editable: the question the article answers, what buyers ask, and
 * the lists research fills in — questions, pages to link to, sources to cite, entities.
 * The pages and sources are ALLOW-lists (the writer may link and cite only what is here),
 * so the operator can read exactly what the article is allowed to lean on, and correct it,
 * before a word is written.
 *
 * The canvas owns the brief and sends it with every save, so each edit hands back a whole
 * new one — and never one the plan's schema would refuse (a link that isn't https, a
 * half-typed site address, a row past the cap), because that would fail the whole save.
 */

const LABEL_TEXT = "text-xs font-medium text-neutral-600 dark:text-neutral-300";
const LABEL = `block ${LABEL_TEXT}`;
const HINT = "text-[11px] text-neutral-500 dark:text-neutral-400";
const ERROR = "text-xs text-red-600 dark:text-red-400";
const FIELD =
  "rounded-md border border-neutral-300 px-2 py-1.5 disabled:opacity-60 dark:border-neutral-700 dark:bg-neutral-900";
const INPUT = `${FIELD} text-xs`;
const SELECT =
  "max-w-full rounded-md border border-neutral-300 px-1.5 py-1 text-xs disabled:opacity-60 dark:border-neutral-700 dark:bg-neutral-900";
const SMALL_BUTTON =
  "rounded border border-neutral-300 px-2 py-1 text-[11px] hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800";
const REMOVE =
  "shrink-0 rounded px-1.5 py-0.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 disabled:opacity-50 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100";

const INTENT_LABEL: Record<BlogIntent, string> = {
  definition: "What it is",
  how_to: "How to do it",
  alternatives: "Alternatives",
  comparison: "Comparison",
  integrations: "Integrations",
  use_cases: "Use cases",
  pricing: "Pricing",
  limits: "Limits",
  benchmarks: "Benchmarks",
  other: "Related",
};

const LINK_INTENT_LABEL: Record<BlogLinkIntent, string> = {
  convert: "Converts (pricing, demo, sign-up)",
  product: "Product",
  proof: "Customer proof",
  compare: "Comparison",
  learn: "Goes deeper",
};

const RELATION_LABEL: Record<BlogEntityRelation, string> = {
  brand: "Brand",
  product: "Product",
  category: "Category",
  alternative: "Alternative",
  integration: "Integration",
  audience: "Audience",
  use_case: "Use case",
};

const SOURCE_STATUS: Record<BlogSource["status"], { label: string; cls: string }> = {
  verified: {
    label: "Checked on the page",
    cls: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  },
  unverified: {
    label: "Not confirmed — check it",
    cls: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  },
  operator: {
    label: "Added by you",
    cls: "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300",
  },
};

/** A source research found: the brand's own cite sources and the web are two places it
 *  looks, and once the list holds both, each row says which it came from. */
function sourceBadge(s: BlogSource, mixed: boolean): { label: string; cls: string } {
  if (s.status === "verified" && s.origin === "cited") {
    return { label: "From your cite sources", cls: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300" };
  }
  if (s.status === "verified" && mixed) return { ...SOURCE_STATUS.verified, label: "From the web · checked on the page" };
  return SOURCE_STATUS[s.status];
}

/** The only kind of link the brief stores, and the only kind shown as a link (the plan
 *  schema's own rule) — plus a host, so the row has something to be called. */
const HTTPS_URL = /^https:\/\/[^\s<>"']+$/i;
const isHttpsUrl = (url: string) => HTTPS_URL.test(url) && hostOf(url) !== "";
const NOT_HTTPS = "Use a full link that starts with https://";
const DUPLICATE = "That's already in the list.";

/** The same entry, give or take capitals and spacing. */
const fold = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

function removeAt<T>(rows: T[], index: number): T[] {
  return rows.filter((_, i) => i !== index);
}

function replaceAt<T>(rows: T[], index: number, row: T): T[] {
  return rows.map((r, i) => (i === index ? row : r));
}

/** Enter adds the row — the inspector is not a form, so there is nothing to submit. */
function onEnter(run: () => void) {
  return (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    run();
  };
}

/** One list, folded away. Its summary carries the count, so the panel reads at a glance
 *  while it stays short. */
function Section({ summary, hint, children }: { summary: ReactNode; hint?: string; children: ReactNode }) {
  return (
    <details className="py-2 last:pb-0">
      {/* Not `block`: that would take the disclosure triangle away. */}
      <summary className={`cursor-pointer ${LABEL_TEXT}`}>{summary}</summary>
      <div className="mt-2 space-y-2">
        {hint ? <p className={HINT}>{hint}</p> : null}
        {children}
      </div>
    </details>
  );
}

function AtTheCap({ max }: { max: number }) {
  return <p className={HINT}>Up to {max} — remove one to add another.</p>;
}

/** Why a row was not added — said next to the row, and read out. */
function Refused({ why }: { why: string | null }) {
  return why ? (
    <p role="alert" className={ERROR}>
      {why}
    </p>
  ) : null;
}

function RemoveButton({ what, onClick }: { what: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={`Remove ${what}`} onClick={onClick} className={REMOVE}>
      ✕
    </button>
  );
}

/** A brief's URL, small and clickable — and a link only when it is https. */
function UrlLink({ url }: { url: string }) {
  const cls = "block truncate text-[11px]";
  return HTTPS_URL.test(url) ? (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={url}
      className={`${cls} text-blue-600 hover:underline dark:text-blue-400`}
    >
      {url}
    </a>
  ) : (
    <span title={url} className={`${cls} text-neutral-500 dark:text-neutral-400`}>
      {url}
    </span>
  );
}

function Questions({ rows, onChange }: { rows: BlogQuestion[]; onChange: (next: BlogQuestion[]) => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  function add() {
    const question = text.trim();
    if (!question) return;
    if (rows.some((r) => fold(r.question) === fold(question))) {
      setError(DUPLICATE);
      return;
    }
    onChange([...rows, { question, intent: "other", by: "operator" }]);
    setText("");
    setError(null);
  }

  // A row the operator changes becomes theirs, so researching again keeps the change
  // (research only ever replaces its own rows).
  function setIntent(index: number, row: BlogQuestion, intent: BlogIntent) {
    onChange(replaceAt(rows, index, { ...row, intent, by: "operator" }));
  }

  return (
    <>
      {rows.length ? (
        <ul className="space-y-1.5">
          {rows.map((q, i) => (
            <li key={`${i}-${q.question}`} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="min-w-[12rem] flex-1 text-xs">{q.question}</span>
              <select
                aria-label={`Kind of question: ${q.question}`}
                value={q.intent}
                onChange={(e) => setIntent(i, q, e.target.value as BlogIntent)}
                className={SELECT}
              >
                {BlogIntent.options.map((id) => (
                  <option key={id} value={id}>
                    {INTENT_LABEL[id]}
                  </option>
                ))}
              </select>
              <RemoveButton what={`question: ${q.question}`} onClick={() => onChange(removeAt(rows, i))} />
            </li>
          ))}
        </ul>
      ) : null}
      {rows.length >= CONTENT_PLAN_LIMITS.MAX_BLOG_QUESTIONS ? (
        <AtTheCap max={CONTENT_PLAN_LIMITS.MAX_BLOG_QUESTIONS} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <input
            aria-label="A question to add"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            onKeyDown={onEnter(add)}
            maxLength={300}
            placeholder="A question buyers ask next"
            className={`min-w-[12rem] flex-1 ${INPUT}`}
          />
          <button type="button" onClick={add} disabled={!text.trim()} className={SMALL_BUTTON}>
            Add
          </button>
        </div>
      )}
      <Refused why={error} />
    </>
  );
}

function Links({ rows, onChange }: { rows: BlogLink[]; onChange: (next: BlogLink[]) => void }) {
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);

  function add() {
    const link = url.trim();
    if (!link) return;
    if (!isHttpsUrl(link)) {
      setError(NOT_HTTPS);
      return;
    }
    if (rows.some((r) => normalizeUrl(r.url) === normalizeUrl(link))) {
      setError(DUPLICATE);
      return;
    }
    onChange([...rows, { url: link, label: label.trim(), intent: "learn", by: "operator" }]);
    setUrl("");
    setLabel("");
    setError(null);
  }

  // As with a question: a row the operator changes becomes theirs and survives research.
  function setIntent(index: number, row: BlogLink, intent: BlogLinkIntent) {
    onChange(replaceAt(rows, index, { ...row, intent, by: "operator" }));
  }

  return (
    <>
      {rows.length ? (
        <ul className="space-y-2">
          {rows.map((l, i) => {
            const name = l.label.trim() || hostOf(l.url) || l.url;
            return (
              <li key={`${i}-${l.url}`} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <div className="min-w-[12rem] flex-1">
                  <div className="truncate text-xs font-medium text-neutral-800 dark:text-neutral-200">{name}</div>
                  <UrlLink url={l.url} />
                </div>
                <select
                  aria-label={`What ${name} is for`}
                  value={l.intent}
                  onChange={(e) => setIntent(i, l, e.target.value as BlogLinkIntent)}
                  className={SELECT}
                >
                  {BlogLinkIntent.options.map((id) => (
                    <option key={id} value={id}>
                      {LINK_INTENT_LABEL[id]}
                    </option>
                  ))}
                </select>
                <RemoveButton what={`page: ${name}`} onClick={() => onChange(removeAt(rows, i))} />
              </li>
            );
          })}
        </ul>
      ) : null}
      {rows.length >= CONTENT_PLAN_LIMITS.MAX_BLOG_LINKS ? (
        <AtTheCap max={CONTENT_PLAN_LIMITS.MAX_BLOG_LINKS} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <input
            aria-label="Link to a page to add"
            type="url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError(null);
            }}
            onKeyDown={onEnter(add)}
            maxLength={2000}
            placeholder="https://example.com/pricing"
            className={`min-w-[12rem] flex-1 ${INPUT}`}
          />
          <input
            aria-label="What the page is"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={onEnter(add)}
            maxLength={160}
            placeholder="What the page is"
            className={`min-w-[8rem] flex-1 ${INPUT}`}
          />
          <button type="button" onClick={add} disabled={!url.trim()} className={SMALL_BUTTON}>
            Add
          </button>
        </div>
      )}
      <Refused why={error} />
    </>
  );
}

function Sources({
  rows,
  onChange,
  onKeep,
}: {
  rows: BlogSource[];
  onChange: (next: BlogSource[]) => void;
  onKeep?: (url: string) => Promise<"kept" | "failed">;
}) {
  const [url, setUrl] = useState("");
  const [fact, setFact] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Which pages have been kept as cite sources this visit (or are being, or couldn't be).
  const [keeping, setKeeping] = useState<Record<string, "saving" | "kept" | "failed">>({});
  const mixed = rows.some((r) => r.origin === "cited");

  async function keep(link: string) {
    if (!onKeep) return;
    const key = normalizeUrl(link);
    setKeeping((k) => ({ ...k, [key]: "saving" }));
    const result = await onKeep(link).catch(() => "failed" as const);
    setKeeping((k) => ({ ...k, [key]: result }));
  }

  function add() {
    const link = url.trim();
    const says = fact.trim();
    if (!link && !says) return;
    if (!isHttpsUrl(link)) {
      setError(NOT_HTTPS);
      return;
    }
    // A source with no fact is never given to the writer, so it would sit here unused.
    if (!says) {
      setError("Add the fact this source supports.");
      return;
    }
    if (rows.some((r) => normalizeUrl(r.url) === normalizeUrl(link) && fold(r.fact) === fold(says))) {
      setError(DUPLICATE);
      return;
    }
    onChange([
      ...rows,
      { url: link, title: "", publisher: hostOf(link).slice(0, 120), year: null, fact: says, status: "operator" },
    ]);
    setUrl("");
    setFact("");
    setError(null);
  }

  return (
    <>
      {rows.length ? (
        <ul className="space-y-2">
          {rows.map((s, i) => {
            const name = s.publisher.trim() || hostOf(s.url) || s.url;
            const badge = sourceBadge(s, mixed);
            // A source a web search turned up, or one typed in by hand, can be kept for
            // every later article. One from the cite sources already is.
            const kept = keeping[normalizeUrl(s.url)];
            const keepable = Boolean(onKeep) && s.origin !== "cited" && s.status !== "unverified" && isHttpsUrl(s.url);
            return (
              <li
                key={`${i}-${s.url}`}
                className="space-y-1 rounded-md border border-neutral-200 p-2 dark:border-neutral-800"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${badge.cls}`}>{badge.label}</span>
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-neutral-800 dark:text-neutral-200">
                    {name}
                    {s.year ? `, ${s.year}` : ""}
                  </span>
                  <RemoveButton what={`source: ${name}`} onClick={() => onChange(removeAt(rows, i))} />
                </div>
                {s.fact ? <p className="text-xs leading-snug text-neutral-700 dark:text-neutral-300">{s.fact}</p> : null}
                <UrlLink url={s.url} />
                {s.status === "unverified" ? (
                  <button
                    type="button"
                    onClick={() => onChange(replaceAt(rows, i, { ...s, status: "operator" }))}
                    className={SMALL_BUTTON}
                  >
                    I&apos;ve checked it
                  </button>
                ) : null}
                {keepable ? (
                  kept === "kept" ? (
                    <p role="status" className={HINT}>
                      Kept as a cite source — it is being read now, and later articles can draw on it.
                    </p>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void keep(s.url)}
                        disabled={kept === "saving"}
                        title="Add this page to your cite sources, so every later article can draw on it"
                        className={SMALL_BUTTON}
                      >
                        {kept === "saving" ? "Keeping…" : "Keep as a cite source"}
                      </button>
                      {kept === "failed" ? (
                        <span role="alert" className={ERROR}>
                          Couldn&apos;t keep it — try again.
                        </span>
                      ) : null}
                    </div>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {rows.length >= CONTENT_PLAN_LIMITS.MAX_BLOG_SOURCES ? (
        <AtTheCap max={CONTENT_PLAN_LIMITS.MAX_BLOG_SOURCES} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <input
            aria-label="Link to a source to add"
            type="url"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError(null);
            }}
            onKeyDown={onEnter(add)}
            maxLength={2000}
            placeholder="https://example.org/report"
            className={`min-w-[12rem] flex-1 ${INPUT}`}
          />
          <input
            aria-label="The fact it supports"
            value={fact}
            onChange={(e) => {
              setFact(e.target.value);
              setError(null);
            }}
            onKeyDown={onEnter(add)}
            maxLength={600}
            placeholder="The fact it supports"
            className={`min-w-[12rem] flex-1 ${INPUT}`}
          />
          <button type="button" onClick={add} disabled={!url.trim() && !fact.trim()} className={SMALL_BUTTON}>
            Add
          </button>
        </div>
      )}
      <Refused why={error} />
    </>
  );
}

function Entities({
  rows,
  onChange,
  isNew,
}: {
  rows: BlogEntity[];
  onChange: (next: BlogEntity[]) => void;
  /** With a brand map: is this a name the map does not have? */
  isNew?: ((e: BlogEntity) => boolean) | null;
}) {
  const [name, setName] = useState("");
  // No default: the article states the relation as fact ("X is an alternative to Y"), so
  // it has to be chosen, not left on whatever came first.
  const [relation, setRelation] = useState<BlogEntityRelation | "">("");
  const [error, setError] = useState<string | null>(null);

  function add() {
    const entity = name.trim();
    if (!entity) return;
    if (!relation) {
      setError("Choose how it relates to your brand.");
      return;
    }
    if (rows.some((r) => fold(r.name) === fold(entity))) {
      setError(DUPLICATE);
      return;
    }
    onChange([...rows, { name: entity, relation, by: "operator" }]);
    setName("");
    setRelation("");
    setError(null);
  }

  return (
    <>
      {rows.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {rows.map((e, i) => (
            <li
              key={`${i}-${e.name}`}
              title={isNew?.(e) ? "Not on your brand map" : undefined}
              className={`flex max-w-full items-center gap-1 rounded-full border border-neutral-300 py-0.5 pl-2.5 pr-1 text-[11px] dark:border-neutral-700 ${
                isNew?.(e) ? "border-dashed" : ""
              }`}
            >
              <span className="min-w-0 truncate">
                {e.name} <span className="text-neutral-500 dark:text-neutral-400">· {RELATION_LABEL[e.relation].toLowerCase()}</span>
                {isNew?.(e) ? <span className="sr-only"> (not on your brand map)</span> : null}
              </span>
              <RemoveButton what={e.name} onClick={() => onChange(removeAt(rows, i))} />
            </li>
          ))}
        </ul>
      ) : null}
      {rows.length >= CONTENT_PLAN_LIMITS.MAX_BLOG_ENTITIES ? (
        <AtTheCap max={CONTENT_PLAN_LIMITS.MAX_BLOG_ENTITIES} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <input
            aria-label="Name to add"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            onKeyDown={onEnter(add)}
            maxLength={120}
            placeholder="A product, category or company"
            className={`min-w-[12rem] flex-1 ${INPUT}`}
          />
          <select
            aria-label="How it relates to your brand"
            value={relation}
            onChange={(e) => {
              setRelation(e.target.value as BlogEntityRelation | "");
              setError(null);
            }}
            className={SELECT}
          >
            <option value="">How it relates…</option>
            {BlogEntityRelation.options.map((id) => (
              <option key={id} value={id}>
                {RELATION_LABEL[id]}
              </option>
            ))}
          </select>
          <button type="button" onClick={add} disabled={!name.trim() || !relation} className={SMALL_BUTTON}>
            Add
          </button>
        </div>
      )}
      <Refused why={error} />
    </>
  );
}

function Publisher({
  brief,
  brandName,
  set,
}: {
  brief: BlogBrief;
  brandName: string;
  set: (patch: Partial<BlogBrief>) => void;
}) {
  // A site address is typed a character at a time, and most of those are not a link yet.
  // What is typed is kept here; the brief is only handed a whole https link, or none.
  const [site, setSite] = useState(brief.publisherUrl);
  const [held, setHeld] = useState(brief.publisherUrl);
  if (held !== brief.publisherUrl) {
    // The brief moved on (research filled the site in, or a valid edit landed) — show it.
    setHeld(brief.publisherUrl);
    setSite(brief.publisherUrl);
  }
  const typed = site.trim();
  const invalid = typed !== "" && !isHttpsUrl(typed);

  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <label className={LABEL}>
        Name
        <input
          value={brief.publisherName}
          onChange={(e) => set({ publisherName: e.target.value })}
          maxLength={120}
          placeholder={brandName}
          className={`mt-1 w-full ${INPUT}`}
        />
      </label>
      <label className={LABEL}>
        Site
        <input
          type="url"
          value={site}
          onChange={(e) => {
            setSite(e.target.value);
            const next = e.target.value.trim();
            if (next === "" || isHttpsUrl(next)) set({ publisherUrl: next });
          }}
          maxLength={2000}
          aria-invalid={invalid}
          placeholder="https://example.com"
          className={`mt-1 w-full ${INPUT}`}
        />
      </label>
      {invalid ? (
        <p role="alert" className={`sm:col-span-2 ${ERROR}`}>
          {NOT_HTTPS}, or leave it blank.
        </p>
      ) : null}
      <label className={`sm:col-span-2 ${LABEL}`}>
        Author
        <input
          value={brief.author}
          onChange={(e) => set({ author: e.target.value })}
          maxLength={120}
          placeholder="Leave blank and the brand is the author"
          className={`mt-1 w-full ${INPUT}`}
        />
      </label>
    </div>
  );
}

/**
 * The author's role, bio and profile link (CREATE_BLOG_EDITORIAL_ENABLED): the byline under
 * the title, the author box at the end of the article (the bio word for word) and the
 * markup's Person. Kept for the author's next article.
 */
function AuthorDetails({ brief, set }: { brief: BlogBrief; set: (patch: Partial<BlogBrief>) => void }) {
  const id = useId();
  // As with the site: what is typed is kept here; the brief only takes a whole https link, or none.
  const [link, setLink] = useState(brief.authorUrl ?? "");
  const [held, setHeld] = useState(brief.authorUrl ?? "");
  if (held !== (brief.authorUrl ?? "")) {
    setHeld(brief.authorUrl ?? "");
    setLink(brief.authorUrl ?? "");
  }
  const typed = link.trim();
  const invalid = typed !== "" && !isHttpsUrl(typed);
  if (!brief.author.trim()) {
    return <p className={HINT}>Name an author to add their role and a short bio: the byline and the author box at the end of the article.</p>;
  }
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <label className={LABEL}>
        Role
        <input
          value={brief.authorRole ?? ""}
          onChange={(e) => set({ authorRole: e.target.value })}
          maxLength={120}
          placeholder="Head of Growth"
          className={`mt-1 w-full ${INPUT}`}
        />
      </label>
      <label className={LABEL}>
        Their profile page
        <input
          type="url"
          value={link}
          onChange={(e) => {
            setLink(e.target.value);
            const next = e.target.value.trim();
            if (next === "" || isHttpsUrl(next)) set({ authorUrl: next });
          }}
          maxLength={2000}
          aria-invalid={invalid}
          placeholder="https://example.com/team/ana"
          className={`mt-1 w-full ${INPUT}`}
        />
      </label>
      {invalid ? (
        <p role="alert" className={`sm:col-span-2 ${ERROR}`}>
          {NOT_HTTPS}, or leave it blank.
        </p>
      ) : null}
      <div className="sm:col-span-2">
        <label htmlFor={`${id}-bio`} className={LABEL}>
          Bio
        </label>
        <textarea
          id={`${id}-bio`}
          aria-describedby={`${id}-bio-hint`}
          value={brief.authorBio ?? ""}
          onChange={(e) => set({ authorBio: e.target.value })}
          rows={3}
          maxLength={600}
          placeholder="What they do, and what they have done that makes them worth reading on this."
          className={`mt-1 w-full ${INPUT} leading-relaxed`}
        />
        <p id={`${id}-bio-hint`} className={`mt-1 ${HINT}`}>
          Shown word for word in the author box at the end of the article. One line about your product can go here too. Kept
          for this author: research fills it in on their next article.
        </p>
      </div>
    </div>
  );
}

const ANSWER_STATUS: Record<AnswerSave, string> = {
  saving: "Saving…",
  saved: "Saved to What we've seen",
  failed: "Couldn't save. Your text is kept; it tries again as you type.",
};

/** One of the article's questions for its team: + opens its own box, which saves as it is typed. */
function QuestionCard({
  q,
  save,
  locked,
  onType,
  onLeave,
}: {
  q: BlogSeenQuestion;
  save: AnswerSave | undefined;
  locked: boolean;
  onType: (text: string) => void;
  onLeave: () => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const answered = q.answer.trim().length >= BRAND_NOTE_LIMITS.MIN_TEXT;
  const tone =
    save === "failed" ? "text-red-600 dark:text-red-400" : save === "saved" ? "text-emerald-700 dark:text-emerald-300" : "text-neutral-500 dark:text-neutral-400";
  return (
    <div className="rounded-md border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-answer`}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-start gap-1.5 rounded-md px-2.5 py-2 text-left text-xs leading-snug hover:bg-neutral-50 dark:hover:bg-neutral-900"
      >
        <span aria-hidden className="mt-px shrink-0 text-blue-700 dark:text-blue-300">
          {open ? <Minus size={13} strokeWidth={2.5} /> : <Plus size={13} strokeWidth={2.5} />}
        </span>
        <span className="min-w-0 flex-1">
          {q.question}
          {q.also?.length ? <span className={`mt-1 block ${HINT}`}>Also asked for: {q.also.join(", ")}</span> : null}
        </span>
        {!open && answered ? (
          <span className="shrink-0 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
            Answered
          </span>
        ) : null}
      </button>
      {open ? (
        <div id={`${id}-answer`} className="space-y-1 px-2.5 pb-2.5 pl-7">
          <label htmlFor={`${id}-text`} className="sr-only">
            Your answer to: {q.question}
          </label>
          <textarea
            id={`${id}-text`}
            value={q.answer}
            onChange={(e) => onType(e.target.value)}
            onBlur={onLeave}
            disabled={locked}
            rows={4}
            maxLength={BRAND_NOTE_LIMITS.MAX_TEXT}
            placeholder="In your own words. A few sentences is plenty."
            className={`w-full ${INPUT} leading-relaxed disabled:opacity-60`}
          />
          <div className="flex items-start justify-between gap-2">
            <span className={HINT}>What happened, to whom (no names needed), and what surprised you.</span>
            <span role="status" className={`shrink-0 text-right text-[11px] ${tone}`}>
              {save ? ANSWER_STATUS[save] : ""}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Why a note that fits rests, in a line: taken out of other articles, used up, written into another article lately, or held by another draft. */
function whyResting(n: BlogSeenResting, ref: string | null): string {
  if (n.takenOut) return `${tookItOut(n.takenOut)} · goes in only when you add it`;
  if (n.reason === "used_up") return `Used in ${n.usedIn ?? 0} articles · goes in only when you add it`;
  const title = n.byTitle ? `“${n.byTitle}”` : "another article";
  if (n.reason === "held") return `In the draft ${title}, not written yet`;
  const on = n.byAt ? ` on ${restDate(n.byAt, ref)}` : "";
  const until = n.until ? ` · rests until ${restDate(n.until, ref)}` : "";
  return `Used in ${title}${on}${until}`;
}

/**
 * What we've seen, for this article: the brand's notes that match its question strongly (put in
 * by the match, removable), the weaker ones a person may add, and what a person writes for this
 * article alone. With nothing matched, three questions the team could answer. The writer takes
 * first-hand experience from here and nowhere else. With `answers` (BRAND_NOTES_QUESTIONS_ENABLED)
 * each question has its own box that saves as it is typed, and the questions are kept on What
 * we've seen whether answered or not. With `rest` (BRAND_NOTES_REST_ENABLED) each note says how
 * often it was used, the ones that fit but rest are listed apart with Use anyway, and the
 * questions are new for this article whatever matched.
 */
function SeenBox({
  brief,
  set,
  onFind,
  busy,
  answers,
  locked = false,
  rest = false,
}: {
  brief: BlogBrief;
  set: (patch: Partial<BlogBrief>) => void;
  onFind: () => void;
  busy: boolean;
  answers?: SeenAnswers;
  /** Research or a match is running: what is typed now would be lost. */
  locked?: boolean;
  rest?: boolean;
}) {
  const id = useId();
  const [showNear, setShowNear] = useState(false);
  const [showResting, setShowResting] = useState(true);
  const seen = brief.seen;
  const notes = seen?.notes ?? [];
  const near = seen?.near ?? [];
  const resting = rest ? (seen?.resting ?? []) : [];
  const lookedAt = seen?.matchedAt ?? null;
  const asks = seen?.asks ?? [];
  const own = seen?.own ?? "";
  const looked = Boolean(seen?.matchedAt);
  const questions = answers ? (seen?.questions ?? []) : [];
  // The questions' own boxes replace the one shared box, unless an article from before has text in it.
  const ownBox = !questions.length || own.trim() !== "";
  // Answered questions are experience the article can speak from, as notes are.
  const answered = questions.filter((q) => q.answer.trim().length >= BRAND_NOTE_LIMITS.MIN_TEXT).length;
  const toAnswer = questions.length - answered;
  const has = notes.length > 0 || answered > 0;
  const patch = (p: Partial<BlogSeen>) => set({ seen: BlogSeenSchema.parse({ ...(seen ?? {}), ...p }) });
  const remove = (noteId: string) =>
    patch({ notes: notes.filter((n) => n.id !== noteId), removed: [...new Set([...(seen?.removed ?? []), noteId])].slice(-50) });
  const use = (n: BlogSeenNote) =>
    patch({
      notes: [...notes, { ...n, why: SEEN_ADDED_BY_YOU }].slice(0, 6),
      near: near.filter((x) => x.id !== n.id),
      ...(seen?.resting ? { resting: seen.resting.filter((x) => x.id !== n.id) } : {}),
      removed: (seen?.removed ?? []).filter((x) => x !== n.id),
    });
  const answer = (qid: string, text: string) => {
    patch({ questions: questions.map((x) => (x.id === qid ? { ...x, answer: text } : x)) });
    answers?.save(qid, text);
  };
  const ask = (q: string) => {
    if (!own.includes(q)) patch({ own: `${q}\n${own}`.slice(0, 3000) });
    document.getElementById(`${id}-own`)?.focus();
  };
  const tone = has
    ? "border-blue-200 bg-blue-50/40 dark:border-blue-900 dark:bg-blue-950/30"
    : looked
      ? "border-amber-200 bg-amber-50/40 dark:border-amber-900 dark:bg-amber-950/30"
      : "border-neutral-200 dark:border-neutral-800";

  return (
    <section aria-label="What we've seen" className={`space-y-2.5 rounded-lg border p-3 ${tone}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-100">What we&rsquo;ve seen</span>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
            has
              ? "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-100"
              : looked
                ? "bg-amber-100 text-amber-900 dark:bg-amber-900 dark:text-amber-100"
                : "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300"
          }`}
        >
          {rest && looked && (notes.length || answered) && toAnswer
            ? `${notes.length ? `${notes.length} from your brand` : `${answered} answered`} · ${toAnswer} to answer`
            : rest && looked && toAnswer
              ? `${toAnswer} to answer`
              : rest && looked && !notes.length && !answered && resting.length
                ? `${resting.length} resting`
                : notes.length
                ? `${notes.length} from your brand`
                : answered
                  ? `${answered} answered`
                  : looked
                    ? "Nothing matched"
                    : "Not looked yet"}
        </span>
      </div>

      {notes.map((n) => (
        <div key={n.id} className="space-y-1.5 rounded-md border border-neutral-200 bg-white p-2.5 dark:border-neutral-800 dark:bg-neutral-950">
          <p className="text-xs leading-relaxed text-neutral-800 dark:text-neutral-200">{n.text}</p>
          <div className="flex items-end justify-between gap-2">
            <span className="flex flex-col gap-0.5">
              <span className={HINT}>{n.why ? `From your notes · ${n.why}` : "From your notes"}</span>
              {rest && n.usedIn !== undefined ? (
                n.usedIn ? (
                  <span className={HINT}>
                    Used in {n.usedIn} {n.usedIn === 1 ? "article" : "articles"} before{n.lastUsedAt ? ` · last on ${restDate(n.lastUsedAt, lookedAt)}` : ""}
                  </span>
                ) : (
                  <span className="text-[11px] text-emerald-700 dark:text-emerald-300">First time in an article</span>
                )
              ) : null}
            </span>
            <button type="button" onClick={() => remove(n.id)} className={SMALL_BUTTON}>
              Remove
            </button>
          </div>
        </div>
      ))}

      {!looked ? (
        <p className={HINT}>Research looks for the notes on Brand › What we&rsquo;ve seen that fit this question.</p>
      ) : !notes.length && answered ? (
        <p className="text-xs leading-relaxed text-neutral-700 dark:text-neutral-300">
          None of your brand&rsquo;s notes fits this question closely enough, so the article speaks from your team&rsquo;s answers
          below.
        </p>
      ) : !notes.length && resting.length ? (
        <p className="text-xs leading-relaxed text-neutral-700 dark:text-neutral-300">
          {resting.some((n) => n.takenOut) ? "The notes that fit this question are resting." : "The notes that fit this question were used recently, so they rest."}{" "}
          {questions.length ? "Answer a question below, or use one anyway." : "Use one anyway, or write what you’ve seen below."}
        </p>
      ) : !notes.length ? (
        <p className="text-xs leading-relaxed text-neutral-700 dark:text-neutral-300">
          None of your brand&rsquo;s notes fits this question closely enough. Without one, the article is written as analysis and
          claims no experience of its own.
        </p>
      ) : null}

      {resting.length ? (
        <div className="space-y-1.5">
          <button
            type="button"
            onClick={() => setShowResting((v) => !v)}
            aria-expanded={showResting}
            className="text-xs text-amber-800 underline-offset-2 hover:underline dark:text-amber-300"
          >
            {resting.length} {resting.length === 1 ? "fits this question but is resting" : "fit this question but are resting"} · {showResting ? "Hide" : "Show"}
          </button>
          {showResting
            ? resting.map((n) => (
                <div key={n.id} className="space-y-1.5 rounded-md border border-dashed border-amber-300 bg-amber-50 p-2.5 dark:border-amber-800 dark:bg-amber-950/40">
                  <p className="text-xs leading-relaxed text-neutral-700 dark:text-neutral-300">{n.text}</p>
                  <div className="flex items-end justify-between gap-2">
                    <span className="text-[11px] text-amber-900 dark:text-amber-200">{whyResting(n, lookedAt)}</span>
                    <button type="button" onClick={() => use(n)} className={SMALL_BUTTON}>
                      Use anyway
                    </button>
                  </div>
                </div>
              ))
            : null}
        </div>
      ) : null}

      {questions.length ? (
        <div className="space-y-1.5">
          <div className={LABEL_TEXT}>
            {rest ? "New for this article" : notes.length ? "Your team's answers for this article" : "Answer any of these and the article can speak from experience"}
          </div>
          <p className={HINT}>
            {rest
              ? "Answer any of these and the article says something none of your others do. Each is kept on What we’ve seen, answered or not."
              : "Each question is kept on What we’ve seen, linked to this article, answered or not."}
          </p>
          {questions.map((q) => (
            <QuestionCard
              key={q.id}
              q={q}
              save={answers?.state[q.id]}
              locked={locked}
              onType={(text) => answer(q.id, text)}
              onLeave={() => answers?.done(q.id)}
            />
          ))}
        </div>
      ) : looked && !notes.length && asks.length ? (
        <div className="space-y-1.5">
          <div className={LABEL_TEXT}>Answer one of these and the article can speak from experience</div>
          {asks.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => ask(q)}
              className="block w-full rounded-md border border-neutral-200 bg-white px-2.5 py-2 text-left text-xs leading-snug hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 dark:hover:bg-neutral-900"
            >
              <span aria-hidden className="mr-1.5 font-semibold text-blue-700 dark:text-blue-300">+</span>
              {q}
            </button>
          ))}
        </div>
      ) : null}

      {ownBox ? (
        <>
          <div>
            <label htmlFor={`${id}-own`} className={LABEL}>
              {notes.length ? "Anything else for this article" : "Your answer"}
            </label>
            <textarea
              id={`${id}-own`}
              aria-describedby={`${id}-own-hint`}
              value={own}
              onChange={(e) => patch({ own: e.target.value })}
              rows={notes.length ? 2 : 4}
              maxLength={3000}
              placeholder={notes.length ? "What else have you seen on this question?" : "In your own words. A few sentences is plenty."}
              className={`mt-1 w-full ${INPUT} leading-relaxed`}
            />
            <p id={`${id}-own-hint`} className={`mt-1 ${HINT}`}>
              Good answers are specific: what happened, to whom (no names needed), and what surprised you.
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300">
            <input type="checkbox" checked={seen?.save ?? true} onChange={(e) => patch({ save: e.target.checked })} />
            Also save to your brand&rsquo;s notes
          </label>
        </>
      ) : null}

      {near.length ? (
        <div className="space-y-1.5">
          <button type="button" onClick={() => setShowNear((v) => !v)} aria-expanded={showNear} className="text-xs text-blue-700 underline-offset-2 hover:underline dark:text-blue-300">
            {showNear ? "Hide the weaker matches" : `${near.length} weaker match${near.length === 1 ? "" : "es"} left out · Show`}
          </button>
          {showNear
            ? near.map((n) => (
                <div key={n.id} className="flex items-start justify-between gap-2 rounded-md border border-dashed border-neutral-300 p-2 dark:border-neutral-700">
                  <p className="min-w-0 text-xs leading-relaxed text-neutral-700 dark:text-neutral-300">{n.text}</p>
                  <button type="button" onClick={() => use(n)} className={SMALL_BUTTON}>
                    Use it
                  </button>
                </div>
              ))
            : null}
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2">
        <a href={BRAND_KIT_NOTES_ROUTE} className="text-[11px] text-neutral-500 underline-offset-2 hover:underline dark:text-neutral-400">
          Your notes: Brand › What we&rsquo;ve seen
        </a>
        <button type="button" onClick={onFind} disabled={busy} className={SMALL_BUTTON}>
          {busy ? "Looking…" : looked ? "Look again" : "Look now"}
        </button>
      </div>
    </section>
  );
}

/** "None of these" in the subject list (a map id never looks like this). */
const NO_SUBJECT = "none";

/** Which of the brand map's subjects the article is for. */
function SubjectPicker({ map, brief, onChange }: { map: ArticleMap; brief: BlogBrief; onChange: (next: BlogBrief) => void }) {
  // At any size, a subject just found by searching isn't on the part of the map this page read: its name comes from the pick.
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(null);
  const value = brief.subjectId === null ? NO_SUBJECT : (brief.subjectId ?? "");
  const gone = Boolean(brief.subjectId) && !map.subjects.some((s) => s.id === brief.subjectId);
  if (map.atScale) {
    // At any size, the article's own subject is on the part of the map it reads; another is found by searching.
    const own = brief.subjectId ? map.subjects.find((s) => s.id === brief.subjectId) : undefined;
    const name = own?.name ?? (picked && picked.id === brief.subjectId ? picked.name : "No longer on your brand map");
    const pick = brief.subjectId === null ? null : brief.subjectId ? { id: brief.subjectId, name } : undefined;
    return (
      <MapSubjectSearch
        value={pick}
        onPick={(next) => {
          if (next) setPicked(next);
          onChange(withSubject(brief, next === null ? null : next?.id, map));
        }}
        inputClassName={`w-full ${INPUT}`}
      />
    );
  }
  return (
    <label className={LABEL}>
      Subject
      <select
        value={value}
        onChange={(e) => onChange(withSubject(brief, e.target.value === NO_SUBJECT ? null : e.target.value || undefined, map))}
        className={`mt-1 block w-full ${SELECT}`}
      >
        <option value="">Not chosen yet: research picks one</option>
        {map.subjects.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
        {gone ? <option value={value}>No longer on your brand map</option> : null}
        <option value={NO_SUBJECT}>None of these</option>
      </select>
    </label>
  );
}

/** "Not one situation" in the buying situations list. */
const NO_SITUATION = "none";

/** Which buying situation the article is written for (BRAND_MAP_SITUATIONS_ENABLED). */
function SituationPicker({ map, brief, onChange }: { map: ArticleMap; brief: BlogBrief; onChange: (next: BlogBrief) => void }) {
  const [all, setAll] = useState<Array<{ id: string; text: string; focus: boolean }> | null>(null);
  useEffect(() => {
    let gone = false;
    void fetch("/api/admin/brand-kit/map/situations")
      .then((r) => (r.ok ? r.json() : { situations: [] }))
      .then((d: { situations?: Array<{ id: string; text: string; focus: boolean; status?: string }> }) => {
        if (!gone) setAll((d.situations ?? []).filter((x) => x.status === "decided"));
      })
      .catch(() => !gone && setAll([]));
    return () => {
      gone = true;
    };
  }, []);
  const value = brief.situationId === null ? NO_SITUATION : (brief.situationId ?? "");
  // The chosen one, the nearest to the article, then every other.
  const options = [...(map.situation ? [map.situation] : []), ...(map.situations ?? []), ...(all ?? [])].filter((x, i, xs) => xs.findIndex((y) => y.id === x.id) === i);
  const gone = Boolean(brief.situationId) && all !== null && !options.some((x) => x.id === brief.situationId);
  return (
    <label className={LABEL}>
      Who it&apos;s for
      <select
        value={value}
        onChange={(e) => {
          const next = { ...brief };
          if (e.target.value === NO_SITUATION) next.situationId = null;
          else if (e.target.value) next.situationId = e.target.value;
          else delete next.situationId;
          onChange(next);
        }}
        className={`mt-1 block w-full ${SELECT}`}
      >
        <option value="">Not chosen yet: research picks one</option>
        {options.map((x) => (
          <option key={x.id} value={x.id}>
            “{x.text}”
          </option>
        ))}
        {gone ? <option value={value}>No longer on your brand map</option> : null}
        <option value={NO_SITUATION}>Not one situation</option>
      </select>
      <span className={HINT}>The buying situation its reader is in. The article opens by meeting them there.</span>
    </label>
  );
}

/** The line under What they cover: what the article takes from them, and what it never does. */
export const THEIR_WORDS_LINE = "Their words and figures are never copied; only their points guide the article.";

/** "Heel Clinic, Knee Co, 2 more": who makes a point. */
const makers = (by: string[]) => (by.length > 2 ? `${by.slice(0, 2).join(", ")}, ${by.length - 2} more` : by.join(", "));
const isWebLink = (url: string) => /^https?:\/\//i.test(url);

/**
 * The bar (CREATE_BLOG_BAR_ENABLED): how deep competitors' articles on this question go, what they
 * argue and what evidence they use, in our words with no figures or names, worked out by research.
 * Nothing shows when none of its lines is known.
 */
export function TheirBarBox({ bar, nobody }: { bar: BlogTheirBar; nobody: boolean }) {
  const lines = barLines(bar);
  if (!lines.length) return null;
  return (
    <section aria-label={BAR_TITLE} className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-100">{BAR_TITLE}</span>
        <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">{barFrom(bar)}</span>
      </div>
      <ul className="space-y-1">
        {lines.map((l) => (
          <li key={l.label} className="text-xs text-neutral-800 dark:text-neutral-200">
            <b className="font-medium">{l.label}:</b> {l.text}
          </li>
        ))}
      </ul>
      <p className={HINT}>{nobody ? BAR_BEAT_NOBODY : BAR_BEAT}</p>
    </section>
  );
}

const PILL = "rounded-full px-2 py-0.5 text-[11px] font-medium";
const PILL_PLAIN = `${PILL} bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200`;
const PILL_MISSING = `${PILL} bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300`;

/** The same rows with the one at `index` moved by one place. */
function moved<T>(rows: T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (to < 0 || to >= rows.length) return rows;
  const next = [...rows];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

/** The outline changed in place: what it argues, its format, and its sections' words and order. */
function OutlineForm({ start, onSave, onClose }: { start: OutlineEdit; onSave: OutlineControls["onSave"]; onClose: () => void }) {
  const [edit, setEdit] = useState(start);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<OutlineEdit>) => setEdit((e) => ({ ...e, ...patch }));
  const { sections } = edit;
  const setSection = (i: number, patch: Partial<OutlineEdit["sections"][number]>) => set({ sections: replaceAt(sections, i, { ...sections[i]!, ...patch }) });
  const ready = sections.length >= MIN_OUTLINE_SECTIONS && sections.every((s) => s.heading.trim());
  const save = async () => {
    setSaving(true);
    setError(null);
    const wrong = await onSave(edit);
    setSaving(false);
    if (wrong) setError(wrong);
    else onClose();
  };
  return (
    <fieldset disabled={saving} aria-label="Change the outline" className="min-w-0 space-y-2.5">
      <label className={LABEL}>
        The question it argues
        <input value={edit.question} onChange={(e) => set({ question: e.target.value })} maxLength={300} className={`mt-1 w-full ${INPUT}`} />
      </label>
      <label className={LABEL}>
        What it argues
        <textarea value={edit.answer} onChange={(e) => set({ answer: e.target.value })} rows={2} maxLength={240} className={`mt-1 w-full ${INPUT} leading-relaxed`} />
      </label>
      <label className={LABEL}>
        Format
        <select value={edit.format} onChange={(e) => set({ format: e.target.value as OutlineEdit["format"] })} className={`mt-1 block ${SELECT}`}>
          {OUTLINE_FORMAT_OPTIONS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
      </label>
      <ol className="space-y-2">
        {sections.map((s, i) => (
          <li key={i} className="space-y-1 rounded-md border border-neutral-200 p-2 dark:border-neutral-800">
            <div className="flex items-center gap-1">
              <input
                aria-label={`Section ${i + 1} heading`}
                value={s.heading}
                onChange={(e) => setSection(i, { heading: e.target.value })}
                maxLength={120}
                placeholder="Heading"
                className={`min-w-0 flex-1 ${INPUT}`}
              />
              <button type="button" aria-label={`Move section ${i + 1} up`} disabled={i === 0} onClick={() => set({ sections: moved(sections, i, -1) })} className={REMOVE}>
                ↑
              </button>
              <button type="button" aria-label={`Move section ${i + 1} down`} disabled={i === sections.length - 1} onClick={() => set({ sections: moved(sections, i, 1) })} className={REMOVE}>
                ↓
              </button>
              <button
                type="button"
                aria-label={`Remove section ${i + 1}`}
                disabled={sections.length <= MIN_OUTLINE_SECTIONS}
                onClick={() => set({ sections: removeAt(sections, i) })}
                className={REMOVE}
              >
                ✕
              </button>
            </div>
            <textarea
              aria-label={`What section ${i + 1} argues`}
              value={s.claim}
              onChange={(e) => setSection(i, { claim: e.target.value })}
              rows={2}
              maxLength={240}
              placeholder="What this section argues"
              className={`w-full ${INPUT} leading-relaxed`}
            />
          </li>
        ))}
      </ol>
      {sections.length < MAX_OUTLINE_SECTIONS ? (
        <button type="button" onClick={() => set({ sections: [...sections, { heading: "", claim: "", evidence: [], missing: "" }] })} className={SMALL_BUTTON}>
          Add a section
        </button>
      ) : (
        <AtTheCap max={MAX_OUTLINE_SECTIONS} />
      )}
      {ready ? null : <p className={HINT}>{OUTLINE_NEEDS}</p>}
      <Refused why={error} />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={!ready}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
        >
          {saving ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={onClose} className={SMALL_BUTTON}>
          Cancel
        </button>
      </div>
    </fieldset>
  );
}

/**
 * The outline (CREATE_BLOG_OUTLINE_ENABLED): what the article will argue, section by section, with
 * what backs each and which figure is missing, before it is written. A person can change it in
 * place, make it again or write from it.
 */
export function OutlineBox({ brief, controls, press, busy, note }: { brief: BlogBrief; controls: OutlineControls; press: boolean; busy: boolean; note: string | null }) {
  const [editing, setEditing] = useState(false);
  const { outline } = brief;
  const items = evidenceItems(brief, controls.proofAssets, { press, figures: controls.figures });
  const old = outlineIsOld(brief, controls.skills);
  const question = outlineQuestion(brief);
  const missing = outline ? outlineMissing(outline) : "";
  const act = !controls.held && !(editing && outline);
  return (
    <section aria-label={OUTLINE_TITLE} className="space-y-2.5 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-100">{OUTLINE_TITLE}</span>
        {outline ? <span className={PILL_PLAIN}>{outlineBadge(brief)}</span> : null}
      </div>
      {!outline ? (
        <p className={HINT}>{OUTLINE_EMPTY}</p>
      ) : editing && !controls.held ? (
        <OutlineForm start={editOf(outline)} onSave={controls.onSave} onClose={() => setEditing(false)} />
      ) : (
        <>
          {question ? (
            <p className="text-xs text-neutral-800 dark:text-neutral-200">
              <b className="font-medium">Question:</b> {question}
            </p>
          ) : null}
          {outline.answer ? (
            <p className="text-xs text-neutral-800 dark:text-neutral-200">
              <b className="font-medium">Argues:</b> {outline.answer}
            </p>
          ) : null}
          <ol className="space-y-2">
            {outline.sections.map((s, i) => (
              <li key={i} className="flex items-start gap-2 text-xs text-neutral-800 dark:text-neutral-200">
                <span className="w-4 shrink-0 text-neutral-500">{i + 1}.</span>
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="block font-medium">{s.heading}</span>
                  {s.claim ? <span className="block text-neutral-600 dark:text-neutral-300">{s.claim}</span> : null}
                  <span className="flex flex-wrap gap-1">
                    {sectionChips(s, items).map((c) => (
                      <span key={c.label} title={c.missing ? s.missing : undefined} className={c.missing ? PILL_MISSING : PILL_PLAIN}>
                        {c.label}
                        {c.missing ? <span className="sr-only">: {s.missing}</span> : null}
                      </span>
                    ))}
                  </span>
                </span>
              </li>
            ))}
          </ol>
          {missing ? (
            <p className="text-xs text-neutral-800 dark:text-neutral-200">
              <b className="font-medium">Would make it stronger:</b> {missing}
            </p>
          ) : null}
          {old ? <p className={HINT}>{old === "refused" ? OUTLINE_SKILL_REFUSED : old === "changed" ? OUTLINE_SKILL_CHANGED : OUTLINE_STALE}</p> : null}
          {outline.by === "person" && !controls.held ? <p className={HINT}>{OUTLINE_REPLACES}</p> : null}
        </>
      )}
      {controls.held ? <p className={HINT}>{OUTLINE_HELD}</p> : null}
      {act ? (
        <div className="flex flex-wrap items-center gap-2">
          {outline && !old ? (
            <button type="button" onClick={controls.onWrite} className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900">
              {OUTLINE_WRITE}
            </button>
          ) : null}
          {outline ? (
            <button type="button" onClick={() => setEditing(true)} className={SMALL_BUTTON}>
              {OUTLINE_CHANGE}
            </button>
          ) : null}
          <button type="button" onClick={controls.onMake} className={SMALL_BUTTON}>
            {busy ? OUTLINE_MAKING : outline ? OUTLINE_MAKE_AGAIN : OUTLINE_MAKE}
          </button>
        </div>
      ) : null}
      <p role="status" className={note ? HINT : "sr-only"}>
        {busy ? null : note}
      </p>
    </section>
  );
}

/**
 * What they cover (COMPETITOR_COVERAGE_ENABLED): the points competitors' articles on this question
 * make, in our words, with who makes each and, once written, whether this article covers it (✓) or
 * not (○); the brief's questions none of them answer; their pages to beat. An article of theirs read
 * before it had points shows its headings instead, here only: they are their words, so the writer
 * never sees them. The count is over the points shown now, and is left out while the last check is
 * older than them (research ran again since the article was written).
 */
export function TheirCoverageBox({ coverage, checked }: { coverage: BlogTheirCoverage; checked: BlogTheirPoints | null }) {
  const covered = new Set(checked?.covered ?? []);
  const missing = new Set(checked?.missing ?? []);
  const total = coverage.points.length;
  const coveredNow = coverage.points.filter((p) => covered.has(p.text)).length;
  const older = Boolean(checked && coverage.at && checked.at < coverage.at);
  const badge = !total ? "No points read yet" : !checked ? "Checked once the article is written" : older ? "Checked again when the article is next written" : `You cover ${coveredNow} of ${total} of their points`;
  const standIns = coverage.pages.filter((p) => p.headings?.length);
  return (
    <section aria-label="What they cover" className="space-y-2.5 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-100">What they cover</span>
        <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">
          {badge}
        </span>
      </div>
      {coverage.points.length ? (
        <ul className="space-y-1">
          {coverage.points.map((p) => {
            const mark = covered.has(p.text) ? "✓" : missing.has(p.text) ? "○" : "·";
            return (
              <li key={p.text} className="flex items-start gap-2 text-xs text-neutral-800 dark:text-neutral-200">
                <span aria-hidden className={`w-3 shrink-0 ${mark === "✓" ? "text-emerald-700 dark:text-emerald-300" : "text-neutral-500"}`}>
                  {mark}
                </span>
                <span className="min-w-0 flex-1">
                  {p.text}
                  {missing.has(p.text) ? <span className="ml-1 text-[11px] text-amber-700 dark:text-amber-400">(missing)</span> : null}
                  {covered.has(p.text) ? <span className="sr-only"> (covered)</span> : null}
                </span>
                <span className={`shrink-0 text-right ${HINT}`}>{makers(p.by)}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {standIns.length ? (
        <div className="space-y-1">
          <p className={HINT}>Until we read their articles again for their points, their headings stand in. They guide you only: the writer never sees them.</p>
          {standIns.map((p) => (
            <p key={`h-${p.url}`} className="text-xs text-neutral-700 dark:text-neutral-300">
              <b className="font-medium">{p.competitor}:</b> {(p.headings ?? []).join(" · ")}
            </p>
          ))}
        </div>
      ) : null}
      {coverage.nobody?.length ? (
        <p className="text-xs text-neutral-800 dark:text-neutral-200">
          <b className="font-medium">Nobody answers:</b> {coverage.nobody.map((q) => `“${q}”`).join(", ")}
        </p>
      ) : null}
      {coverage.pages.length ? (
        <p className="text-xs text-neutral-800 dark:text-neutral-200">
          <b className="font-medium">Their pages to beat:</b>{" "}
          {coverage.pages.map((p, i) => {
            const day = dayMonth(p.publishedAt);
            const label = `${p.competitor} “${p.title}”${day ? ` (${day})` : ""}`;
            return (
              <span key={`p-${p.url}-${i}`}>
                {i ? " · " : null}
                {isWebLink(p.url) ? (
                  <a href={p.url} target="_blank" rel="noopener noreferrer" className="underline decoration-neutral-300 underline-offset-2 hover:decoration-neutral-600">
                    {label} ↗
                  </a>
                ) : (
                  label
                )}
              </span>
            );
          })}
        </p>
      ) : null}
      <p className={HINT}>{THEIR_WORDS_LINE}</p>
    </section>
  );
}

/** A point's mark: ✓ covered, ○ missing, · not checked. */
function PointRow({ text, by, covered, missing }: { text: string; by: string[]; covered: boolean; missing: boolean }) {
  const mark = covered ? "✓" : missing ? "○" : "·";
  return (
    <li className="flex items-start gap-2 text-xs text-neutral-800 dark:text-neutral-200">
      <span aria-hidden className={`w-3 shrink-0 ${mark === "✓" ? "text-emerald-700 dark:text-emerald-300" : "text-neutral-500"}`}>
        {mark}
      </span>
      <span className="min-w-0 flex-1">
        {text}
        {missing ? <span className="ml-1 text-[11px] text-amber-700 dark:text-amber-400">(missing)</span> : null}
        {covered ? <span className="sr-only"> (covered)</span> : null}
      </span>
      <span className={`shrink-0 text-right ${HINT}`}>{makers(by)}</span>
    </li>
  );
}

/**
 * What the press says (PUBLISHER_SOURCES_ENABLED, and the brand has publisher articles): the points
 * the publisher articles on this question make, in our words, with who makes each and, once written,
 * whether this article covers it (✓) or not (○); their articles; the sources the article may cite,
 * each its original (a publication's own research, or the page it named, read with the figure found
 * on it); and each figure left out, with why. The count is over the points shown now, and is left out
 * while the last check is older than them.
 */
export function PressBox({ press, checked }: { press: BlogPress; checked: BlogTheirPoints | null }) {
  const covered = new Set(checked?.covered ?? []);
  const missing = new Set(checked?.missing ?? []);
  const coveredNow = press.points.filter((p) => covered.has(p.text)).length;
  const older = Boolean(checked && press.at && checked.at < press.at);
  const badge = pressBadge(press.points.length, coveredNow, !checked ? "unchecked" : older ? "older" : "checked");
  return (
    <section aria-label={PRESS_TITLE} className="space-y-2.5 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-100">{PRESS_TITLE}</span>
        <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">
          {badge}
        </span>
      </div>
      {press.points.length ? (
        <ul className="space-y-1">
          {press.points.map((p) => (
            <PointRow key={p.text} text={p.text} by={p.by} covered={covered.has(p.text)} missing={missing.has(p.text)} />
          ))}
        </ul>
      ) : null}
      {press.pages.length ? (
        <p className="text-xs text-neutral-800 dark:text-neutral-200">
          <b className="font-medium">Their articles:</b>{" "}
          {press.pages.map((p, i) => {
            const day = dayMonth(p.publishedAt);
            const label = `${p.publisher} “${p.title}”${day ? ` (${day})` : ""}`;
            return (
              <span key={`pp-${p.url}-${i}`}>
                {i ? " · " : null}
                {isWebLink(p.url) ? (
                  <a href={p.url} target="_blank" rel="noopener noreferrer" className="underline decoration-neutral-300 underline-offset-2 hover:decoration-neutral-600">
                    {label} ↗
                  </a>
                ) : (
                  label
                )}
              </span>
            );
          })}
        </p>
      ) : null}
      <div className="space-y-1">
        <p className="text-xs font-medium text-neutral-800 dark:text-neutral-100">{PRESS_SOURCES_TITLE}</p>
        {press.sources.length ? (
          <ul className="space-y-1.5">
            {press.sources.map((s, i) => (
              <li key={`ps-${s.url}-${i}`} className="text-xs text-neutral-800 dark:text-neutral-200">
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="font-medium underline decoration-neutral-300 underline-offset-2 hover:decoration-neutral-600">
                  {s.publisher || hostOf(s.url)}
                  {s.year ? `, ${s.year}` : ""} ↗
                </a>{" "}
                “{s.fact}”
                <span className={`block ${HINT}`}>{pressOriginLine(s)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className={HINT}>{NO_PRESS_SOURCES}</p>
        )}
      </div>
      {press.leftOut.length ? (
        <div className="space-y-0.5">
          <p className="text-xs font-medium text-neutral-800 dark:text-neutral-100">{PRESS_LEFT_OUT_TITLE}</p>
          <ul className="space-y-0.5">
            {press.leftOut.map((l, i) => (
              <li key={`pl-${i}`} className={HINT}>
                {leftOutLine(l)}
              </li>
            ))}
            {press.leftOutMore ? <li className={HINT}>{leftOutMoreLine(press.leftOutMore)}</li> : null}
          </ul>
        </div>
      ) : null}
      <p className={HINT}>{PRESS_WORDS_LINE}</p>
    </section>
  );
}

export function BlogBriefPanel({ controls, disabled }: { controls: BlogHubControls; disabled?: boolean }) {
  const id = useId();
  const { brief, busy } = controls;
  // A note about the fact check belongs beside Check facts, under the copy — not here.
  const note = controls.noteFor === "research" ? controls.note : null;
  // Research hands back a whole new brief, so an edit made while it runs would be lost;
  // one made while the article is written or checked would not be in what they read. So
  // the panel waits while anything runs.
  const locked = Boolean(disabled) || busy !== null;
  const set = (patch: Partial<BlogBrief>) => controls.onBriefChange({ ...brief, ...patch });
  const toCheck = brief.sources.filter((s) => s.status === "unverified").length;
  // With a brand map: the map question this article answers, and the names the map does not have.
  const map = controls.map ?? null;
  const linked = map ? mapQuestion(map, brief.primaryRef) : null;
  const isNew = map ? notOnMap(map, brief.entities) : null;
  const newNames = isNew ? brief.entities.filter(isNew).length : 0;
  const unlink = () => {
    const next = { ...brief };
    delete next.primaryRef;
    controls.onBriefChange(next);
  };

  return (
    <fieldset disabled={locked} aria-label="Blog brief" className="min-w-0 space-y-3">
      <div>
        <label className={LABEL}>
          The question this article answers
          <input
            value={brief.primaryQuestion}
            onChange={(e) => set({ primaryQuestion: e.target.value })}
            maxLength={300}
            placeholder="Worded the way a buyer would ask it"
            className={`mt-1 w-full ${FIELD} text-sm`}
          />
        </label>
        {linked ? (
          <div className="mt-1 flex items-center gap-1">
            <p className={`min-w-0 flex-1 ${HINT}`}>Answers “{linked.question.text}” on your brand map.</p>
            <RemoveButton what="the link to your brand map's question" onClick={unlink} />
          </div>
        ) : null}
      </div>

      {map?.situations ? <SituationPicker map={map} brief={brief} onChange={controls.onBriefChange} /> : null}

      {map?.subjects.length || map?.atScale ? <SubjectPicker map={map} brief={brief} onChange={controls.onBriefChange} /> : null}

      <div>
        <label htmlFor={`${id}-asks`} className={LABEL}>
          What buyers ask
        </label>
        <textarea
          id={`${id}-asks`}
          aria-describedby={`${id}-asks-hint`}
          value={brief.buyerQuestions}
          onChange={(e) => set({ buyerQuestions: e.target.value })}
          rows={3}
          maxLength={6000}
          className={`mt-1 w-full ${INPUT} leading-relaxed`}
        />
        <p id={`${id}-asks-hint`} className={`mt-1 ${HINT}`}>
          Paste anything you know buyers ask — sales calls, support tickets, search data. Used as leads, never
          copied.
        </p>
        <GetFromGoogle
          query={linked?.question.text || brief.primaryQuestion}
          questionId={brief.primaryRef ?? null}
          subjectId={linked?.subject.id ?? brief.subjectId ?? null}
          current={brief.buyerQuestions}
          onAdd={(text) => set({ buyerQuestions: text })}
          disabled={locked}
        />
      </div>

      {controls.onFindSeen ? (
        <SeenBox
          brief={brief}
          set={set}
          onFind={controls.onFindSeen}
          busy={busy === "seen"}
          answers={controls.answers}
          locked={locked}
          rest={Boolean(controls.seenRest && controls.answers)}
        />
      ) : null}

      {controls.theirCoverage?.bar && brief.theirCoverage?.bar ? <TheirBarBox bar={brief.theirCoverage.bar} nobody={Boolean(brief.theirCoverage.nobody?.length)} /> : null}

      {controls.outline ? (
        <OutlineBox brief={brief} controls={controls.outline} press={Boolean(controls.press)} busy={busy === "outline"} note={controls.noteFor === "outline" ? controls.note : null} />
      ) : null}

      {controls.theirCoverage && brief.theirCoverage ? <TheirCoverageBox coverage={brief.theirCoverage} checked={controls.theirCoverage.checked} /> : null}

      {controls.press && brief.press ? <PressBox press={brief.press} checked={controls.press.checked} /> : null}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => controls.onResearch()}
          disabled={locked}
          title="Find the questions buyers ask, pages to link to and sources to cite"
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
        >
          {busy === "research" ? "Researching…" : brief.researchedAt ? "Research again" : "Research"}
        </button>
        <span role="status" className="min-w-0 flex-1 text-xs text-neutral-500 dark:text-neutral-400">
          {note}
        </span>
      </div>

      <div className="divide-y divide-neutral-200 border-t border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
        <Section
          summary={`Questions to answer · ${brief.questions.length}`}
          hint="What buyers ask next — each one becomes a section of the article."
        >
          <Questions rows={brief.questions} onChange={(questions) => set({ questions })} />
        </Section>
        <Section
          summary={`Pages to link to · ${brief.links.length}`}
          hint="The only pages on your own site the article may link to."
        >
          <Links rows={brief.links} onChange={(links) => set({ links })} />
        </Section>
        <Section
          summary={
            <>
              Sources to cite · {brief.sources.length}
              {toCheck ? <span className="text-amber-700 dark:text-amber-400"> ({toCheck} to check)</span> : null}
            </>
          }
          hint={
            controls.onKeepSource
              ? "The only sources the article may cite: checked facts from your cite sources and from a web search, side by side — neither comes first, and the article uses the ones that fit. One that isn't confirmed is left out until you've checked it."
              : "The only other sites the article may cite. One that isn't confirmed is left out until you've checked it."
          }
        >
          <Sources rows={brief.sources} onChange={(sources) => set({ sources })} onKeep={controls.onKeepSource} />
        </Section>
        <Section
          summary={
            <>
              Entities · {brief.entities.length}
              {newNames ? <span className="text-neutral-500 dark:text-neutral-400"> ({newNames} not on your brand map)</span> : null}
            </>
          }
          hint={
            map
              ? "The things the article should name, and how each relates to your brand. A dashed one is not on your brand map."
              : "The things the article should name, and how each relates to your brand."
          }
        >
          <Entities rows={brief.entities} onChange={(entities) => set({ entities })} isNew={isNew} />
        </Section>
        <Section
          summary={`Publisher · ${brief.publisherName.trim() || controls.brandName.trim() || "not set"}`}
          hint="Who publishes the article — used in the suggested schema markup."
        >
          <Publisher brief={brief} brandName={controls.brandName} set={set} />
          {controls.editorial ? <AuthorDetails brief={brief} set={set} /> : null}
        </Section>
      </div>
    </fieldset>
  );
}
