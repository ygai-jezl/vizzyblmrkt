"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BookOpenCheck, ChevronDown, ChevronRight, GitBranch, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { proves, type MapSection, type ProductMap } from "@/lib/connect/productMapSchema";
import { isProposal, type RepoAnalysis } from "@/lib/types/repoAnalysis";
import { api, errorText, timeAgo, type ConnectionCatalog, type PublicConnection } from "./api";
import { Badge, Banner, Button, Field, Section, inputClass } from "./ui";
import { GitHubRepoChooser } from "./GitHubRepoChooser";
import { CopyAgentPrompt } from "./CopyAgentPrompt";
import { IntegrationTasks } from "./IntegrationTasks";
import { buildIntegrationTasks } from "@/lib/connect/integrationTasks";
import { builderOf } from "@/lib/connect/builders";
import { proposedWords } from "@/lib/connect/builders/words";
import { place } from "@/lib/nav/places";

/**
 * "Learn from your repo": we read the product's code (read-only — clone, read,
 * discard) and propose its catalog: onboarding steps and how each completes,
 * events, traits, facts and glossary, each with the code it came from. A person
 * ticks what's right and adds it to the catalog.
 */

type SectionId = "entities" | "steps" | "events" | "traits" | "facts" | "glossary";
type Evidence = ProductMap["events"][number]["evidence"][number];
type Item = { key: string; title: string; detail: string; badges: string[]; confidence: string; evidence: Evidence[] };

const RUNNING = new Set(["queued", "running"]);

/** "per brand" for an item done or measured per entity of a kind. */
const perKind = (kind: string | null | undefined, map: ProductMap) =>
  kind ? [`per ${(map.entityKinds ?? []).find((k) => k.kind === kind)?.label ?? kind}`] : [];

function itemsOf(map: ProductMap): Record<SectionId, Item[]> {
  return {
    entities: (map.entityKinds ?? []).map((k) => ({
      key: k.kind,
      title: `${k.plural} (${k.kind})`,
      detail: [k.description, k.parent ? `Inside a ${k.parent}` : "", k.membership, k.limit ? `Limit: ${k.limit}` : ""].filter(Boolean).join(" · "),
      badges: [k.multiple ? "several per person" : "one per person"],
      confidence: k.confidence,
      evidence: k.evidence,
    })),
    steps: map.onboardingSteps.map((s) => ({
      key: s.id,
      title: `${s.label} (${s.id})`,
      detail: [s.completion, s.path ? `Route: ${s.path}` : ""].filter(Boolean).join(" · "),
      badges: [s.detection === "server_event" ? "server event" : s.detection === "reconcile" ? "from stored state" : "browser only", ...perKind(s.entityKind, map)],
      confidence: s.confidence,
      evidence: s.evidence,
    })),
    events: map.events.map((e) => ({ key: e.name, title: e.name, detail: [e.description, e.when].filter(Boolean).join(" — "), badges: perKind(e.entityKind, map), confidence: e.confidence, evidence: e.evidence })),
    traits: map.traits.map((t) => ({ key: t.key, title: `${t.label || t.key} (${t.key})`, detail: t.description, badges: [t.type], confidence: t.confidence, evidence: t.evidence })),
    facts: map.facts.map((f) => ({
      key: f.id,
      title: `${f.label} (${f.id})`,
      detail: [f.description, f.source ? `Source: ${f.source}` : "", f.appliesWhen ? `Only for ${f.appliesWhen}` : ""].filter(Boolean).join(" · "),
      badges: [f.unit ? `${f.type}, ${f.unit}` : f.type, ...perKind(f.entityKind, map), ...(f.appliesWhen ? ["not everyone has it"] : [])],
      confidence: f.confidence,
      evidence: f.evidence,
    })),
    glossary: map.glossary.map((g) => ({ key: g.term, title: g.term, detail: g.definition, badges: [], confidence: g.confidence, evidence: g.evidence })),
  };
}

const MAP_SECTION: Record<SectionId, MapSection> = {
  entities: "entityKinds",
  steps: "onboardingSteps",
  events: "events",
  traits: "traits",
  facts: "facts",
  glossary: "glossary",
};

/**
 * Backed by code that runs: verified evidence from a source file. Plans, docs and
 * tests describe intentions or checks, not what's built — except for glossary
 * terms, where docs are a fine source — and a type's declaration doesn't show
 * where a fact's value is kept.
 */
const proven = (i: Item, section: SectionId) => i.evidence.some((e) => proves(e, MAP_SECTION[section]));
/** Only type declarations from code that runs back this fact. */
const typeOnly = (i: Item) => i.evidence.some((e) => e.verified && e.declaration);

/**
 * Ticked by default: proven by code and not low confidence. A map an AI proposed has no code to
 * prove it, so there it's what isn't low confidence; nothing is kept until a person adds it.
 */
const trusted = (i: Item, section: SectionId, proposed = false) => i.confidence !== "low" && (proposed || proven(i, section));

/** Glossary terms match whatever their case (as adding them does). */
const matchKey = (section: SectionId, key: string) => (section === "glossary" ? key.toLowerCase() : key);

/** What the catalog already has, per section: the id adding would match → what the catalog calls it. */
function inCatalog(c: ConnectionCatalog): Record<SectionId, Map<string, string>> {
  const m = <T,>(items: T[] | undefined, key: (t: T) => string, name: (t: T) => string) => new Map((items ?? []).map((t) => [key(t), name(t)]));
  return {
    entities: m(c.entityKinds, (k) => k.kind, (k) => k.plural || k.kind),
    steps: m(c.onboardingSteps, (s) => s.id, (s) => s.label),
    events: m(c.events, (e) => e.name, (e) => e.label || e.name),
    traits: m(c.traits, (t) => t.key, (t) => t.label || t.key),
    facts: m(c.facts, (f) => f.id, (f) => f.label),
    glossary: m(c.glossary, (g) => g.term.toLowerCase(), (g) => g.term),
  };
}

const SECTIONS: Array<{ id: SectionId; title: string; description: string }> = [
  {
    id: "entities",
    title: "Things people have several of",
    description: "Workspaces, brands, projects: what one person can own or join several of. Journeys can say which of them each email is about.",
  },
  { id: "steps", title: "Onboarding steps", description: "What getting started means in your product, and how each step counts as done." },
  { id: "events", title: "Events", description: "Actions your product can report to us." },
  { id: "traits", title: "Traits", description: "Attributes journeys can branch on." },
  { id: "facts", title: "Facts", description: "Numbers your context endpoint can return about each user — for insights and branching." },
  { id: "glossary", title: "Glossary", description: "Your product's terms, for the writing." },
];

export function LearnFromRepo({
  connection,
  canEdit,
  onAccepted,
  onOpenCatalog,
}: {
  connection: PublicConnection;
  canEdit: boolean;
  onAccepted: () => void;
  /** Opens the Catalog tab (to add steps by hand when none were found). */
  onOpenCatalog?: () => void;
}) {
  const [analyses, setAnalyses] = useState<RepoAnalysis[] | null>(null);
  /** Repos ticked from the read-only GitHub app's list. */
  const [picked, setPicked] = useState<string[]>([]);
  /** Other repositories by address (GitLab, or a public repo). */
  const [repos, setRepos] = useState<Array<{ url: string; ref: string }>>([]);
  const [selected, setSelected] = useState<Record<SectionId, Set<string>>>({
    entities: new Set(),
    steps: new Set(),
    events: new Set(),
    traits: new Set(),
    facts: new Set(),
    glossary: new Set(),
  });
  const [open, setOpen] = useState<string | null>(null);
  const [origin, setOrigin] = useState(connection.linkDomains[0] ? `https://${connection.linkDomains[0]}` : "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err" | "info"; text: string } | null>(null);

  const latest = analyses?.[0] ?? null;
  /** GitHub repos this product was analysed from before — pre-ticked for a re-run. */
  const previousUrls = useMemo(
    () => (analyses === null ? null : analyses.flatMap((a) => a.repos.filter((r) => r.provider === "github").map((r) => r.url)).slice(0, 3)),
    [analyses],
  );
  const map = latest?.map ?? null;
  /** A builder's AI proposed the latest map (propose_catalog): it wasn't learned from code. */
  const proposed = latest ? isProposal(latest) : false;
  const P = proposedWords(builderOf(latest?.source)?.label);
  const items = useMemo(() => (map ? itemsOf(map) : null), [map]);
  const existing = useMemo(() => inCatalog(connection.catalog), [connection.catalog]);
  const already = (s: SectionId, key: string) => existing[s].get(matchKey(s, key));

  const load = useCallback(async () => {
    const r = await api<{ analyses: RepoAnalysis[] }>(`/api/admin/connections/${connection.id}/learn`);
    if (!r.ok) return setMsg({ tone: "err", text: errorText(r.data) });
    setAnalyses(r.data.analyses);
  }, [connection.id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Poll while a run is in progress.
  useEffect(() => {
    if (!latest || !RUNNING.has(latest.status)) return;
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [latest, load]);

  // Pre-tick the trustworthy items the catalog doesn't have yet whenever a new map (or catalog) arrives:
  // one it has is only replaced when a person ticks it.
  useEffect(() => {
    if (!items) return;
    const pick = (s: SectionId) => new Set(items[s].filter((i) => trusted(i, s, proposed) && !existing[s].has(matchKey(s, i.key))).map((i) => i.key));
    setSelected({ entities: pick("entities"), steps: pick("steps"), events: pick("events"), traits: pick("traits"), facts: pick("facts"), glossary: pick("glossary") });
  }, [items, existing, proposed]);

  const start = async () => {
    setBusy(true);
    setMsg(null);
    const body = {
      repos: [
        ...picked.map((url) => ({ url, ref: null })),
        ...repos.filter((r) => r.url.trim()).map((r) => ({ url: r.url.trim(), ref: r.ref.trim() || null })),
      ].slice(0, 3),
    };
    const r = await api(`/api/admin/connections/${connection.id}/learn`, { method: "POST", body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "err", text: errorText(r.data) });
    await load();
  };

  const accept = async () => {
    if (!latest) return;
    setBusy(true);
    setMsg(null);
    const body = {
      steps: [...selected.steps],
      events: [...selected.events],
      traits: [...selected.traits],
      facts: [...selected.facts],
      glossary: [...selected.glossary],
      entityKinds: [...selected.entities],
      appOrigin: origin.trim() || null,
    };
    const r = await api<{ accepted: Record<SectionId, number> }>(`/api/admin/connections/${connection.id}/learn/${latest.id}/accept`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "err", text: errorText(r.data) });
    const n = Object.values(r.data.accepted).reduce((a, b) => a + b, 0);
    setMsg({ tone: "ok", text: `Added ${n} item${n === 1 ? "" : "s"} to the catalog.` });
    await load();
    onAccepted();
  };

  const toggle = (s: SectionId, key: string) =>
    setSelected((cur) => {
      const next = new Set(cur[s]);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return { ...cur, [s]: next };
    });

  const blobUrl = (ev: Evidence): string | null => {
    if (!latest) return null;
    const multi = latest.repos.length > 1;
    const repo = multi ? latest.repos.find((r) => ev.path.startsWith(`${r.label}/`)) : latest.repos[0];
    if (!repo) return null;
    const path = multi ? ev.path.slice(repo.label.length + 1) : ev.path;
    const sep = repo.provider === "gitlab" ? "/-/blob/" : "/blob/";
    return `${repo.url}${sep}${repo.ref || "HEAD"}/${path}${ev.line ? `#L${ev.line}` : ""}`;
  };

  const anySelected = Object.values(selected).some((s) => s.size > 0);

  return (
    <div className="space-y-4">
      {msg ? <Banner tone={msg.tone}>{msg.text}</Banner> : null}

      <Section
        title="Learn from your repo"
        description="We read your product's code and propose its catalog — the steps of getting started and how each is done, the events it can send, and the facts it can report — with the code each came from. You choose what to keep."
      >
        <p className="flex items-start gap-1.5 text-xs text-neutral-500">
          <ShieldCheck size={14} className="mt-px shrink-0" />
          Read-only: we clone, read and delete the copy — we never change your code, and we keep only short excerpts as evidence
          (secrets are removed). GitLab connects in{" "}
          <Link className="underline" href={place("integrations").href}>
            {place("integrations").label}
          </Link>
          .
        </p>
        <GitHubRepoChooser
          selected={picked}
          onChange={setPicked}
          max={3 - repos.filter((r) => r.url.trim()).length}
          canEdit={canEdit}
          productName={connection.name}
          previousUrls={previousUrls}
        />
        {canEdit ? (
          <div className="space-y-2">
            {repos.map((r, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[3fr_1fr_auto]">
                <input className={inputClass} value={r.url} placeholder="github.com/your-org/your-app" onChange={(e) => setRepos(repos.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} />
                <input className={inputClass} value={r.ref} placeholder="branch (default)" onChange={(e) => setRepos(repos.map((x, j) => (j === i ? { ...x, ref: e.target.value } : x)))} />
                <Button aria-label="Remove repo" onClick={() => setRepos(repos.filter((_, j) => j !== i))}>
                  <Trash2 size={14} />
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button disabled={picked.length + repos.length >= 3} onClick={() => setRepos([...repos, { url: "", ref: "" }])}>
                <Plus size={14} /> {repos.length ? "Another address" : "Add a repository by address (GitLab or public)"}
              </Button>
              <Button
                tone="primary"
                disabled={busy || (picked.length === 0 && !repos.some((r) => r.url.trim())) || (latest !== null && RUNNING.has(latest.status))}
                onClick={() => void start()}
              >
                <GitBranch size={14} /> {latest && RUNNING.has(latest.status) ? "Reading your code…" : "Learn from repo"}
              </Button>
            </div>
          </div>
        ) : null}
      </Section>

      {latest ? (
        <div className="space-y-1 text-sm">
          {RUNNING.has(latest.status) ? (
            <Banner tone="info">Reading your code — this usually takes a few minutes. You can leave this page.</Banner>
          ) : latest.status === "failed" ? (
            <Banner tone="err">The analysis failed: {errorText({ error: latest.error ?? "error" })}</Banner>
          ) : latest.status === "incomplete" ? (
            <Banner tone="info">The analysis ran out of budget before finishing — here&apos;s what it found.</Banner>
          ) : null}
          <p className="text-xs text-neutral-500">
            {proposed ? `${P.from} ${timeAgo(latest.createdAt)}` : null}
            {proposed ? null : `${latest.repos.map((r) => r.url.replace("https://", "") + (r.ref ? `@${r.ref}` : "")).join(", ")} · started ${timeAgo(latest.createdAt)}`}
            {latest.stats ? ` · ${latest.stats.files} files read · ${latest.stats.verifiedItems}/${latest.stats.items} items backed by code` : ""}
            {latest.stats?.dropped ? ` · ${latest.stats.dropped} left out (not in a form we could use)` : ""}
            {latest.acceptedAt ? ` · added to the catalog ${timeAgo(latest.acceptedAt)}` : ""}
          </p>
        </div>
      ) : null}

      {map && items ? (
        <>
          {map.summary ? <p className="rounded-md bg-neutral-50 p-3 text-sm dark:bg-neutral-900">{map.summary}</p> : null}
          {map.warnings.length > 0 ? (
            <Banner tone="info">
              <span className="font-medium">Worth knowing:</span> {map.warnings.join(" · ")}
            </Banner>
          ) : null}

          {proposed ? <Banner tone="info">{canEdit ? P.note : P.memberNote}</Banner> : null}

          {items.steps.length === 0 && latest && !RUNNING.has(latest.status) && !proposed ? (
            <Banner tone="info">
              <span className="font-medium">No onboarding steps found.</span> Your welcome email&apos;s checklist and next-step
              button are built from them. Run it again with the repository that holds your sign-up and setup flow, or add the
              steps yourself in{" "}
              {onOpenCatalog ? (
                <button type="button" className="underline" onClick={onOpenCatalog}>
                  Catalog
                </button>
              ) : (
                "Catalog"
              )}
              .
            </Banner>
          ) : null}

          {SECTIONS.filter((s) => items[s.id].length > 0).map((s) => (
            <Section key={s.id} title={s.title} description={s.description}>
              <ul className="divide-y divide-neutral-100 dark:divide-neutral-900">
                {items[s.id].map((it) => {
                  const id = `${s.id}:${it.key}`;
                  const verified = it.evidence.filter((e) => e.verified).length;
                  const ours = already(s.id, it.key);
                  return (
                    <li key={id} className="py-2">
                      <div className="flex items-start gap-2">
                        <input type="checkbox" className="mt-1" disabled={!canEdit} checked={selected[s.id].has(it.key)} onChange={() => toggle(s.id, it.key)} aria-label={`Keep ${it.title}`} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                            {it.title}
                            {it.badges.map((b) => (
                              <Badge key={b}>{b}</Badge>
                            ))}
                            <Badge tone={it.confidence === "high" ? "green" : it.confidence === "low" ? "red" : "amber"}>{it.confidence}</Badge>
                            {ours !== undefined ? (
                              <Badge tone="amber">in your catalog{ours ? ` as ‘${ours}’` : ""} — ticking replaces it</Badge>
                            ) : null}
                            {verified === 0 && proposed ? (
                              <Badge>{P.badge}</Badge>
                            ) : verified === 0 ? (
                              <Badge tone="red">no verified code</Badge>
                            ) : proven(it, s.id) ? null : s.id === "facts" && typeOnly(it) ? (
                              <Badge tone="amber">a type, not a value — check where it&apos;s stored</Badge>
                            ) : (
                              <Badge tone="amber">docs/tests only — not proof it&apos;s built</Badge>
                            )}
                          </div>
                          {it.detail ? <p className="text-sm text-neutral-600 dark:text-neutral-400">{it.detail}</p> : null}
                          {it.evidence.length > 0 ? (
                            <button type="button" className="mt-1 inline-flex items-center gap-1 text-xs text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200" onClick={() => setOpen(open === id ? null : id)}>
                              {open === id ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Evidence ({verified}/{it.evidence.length} verified)
                            </button>
                          ) : null}
                          {open === id ? (
                            <ul className="mt-1 space-y-1">
                              {it.evidence.map((ev, k) => {
                                const href = blobUrl(ev);
                                return (
                                  <li key={k} className="rounded border border-neutral-200 p-2 text-xs dark:border-neutral-800">
                                    <div className="flex items-center gap-1.5 font-mono">
                                      {href ? (
                                        <a className="underline" href={href} target="_blank" rel="noreferrer noopener">
                                          {ev.path}
                                          {ev.line ? `:${ev.line}` : ""}
                                        </a>
                                      ) : (
                                        <span>{ev.path}</span>
                                      )}
                                      {ev.verified ? <Badge tone="green">found in file</Badge> : <Badge tone="red">not found</Badge>}
                                      {ev.kind && ev.kind !== "source" ? <Badge>{ev.kind}</Badge> : null}
                                      {ev.declaration ? <Badge>type declaration</Badge> : null}
                                    </div>
                                    <pre className="mt-1 whitespace-pre-wrap text-neutral-600 dark:text-neutral-400">{ev.excerpt}</pre>
                                  </li>
                                );
                              })}
                            </ul>
                          ) : null}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Section>
          ))}

          <Section
            title="What your developers need to do"
            description="Your side of the integration, in priority order, with where each piece goes in your code. Only sign-ups are required for journeys to run; the rest make emails personal or keep them compliant. The full detail is on the Integration guide tab."
          >
            <CopyAgentPrompt connectionId={connection.id} />
            <IntegrationTasks tasks={buildIntegrationTasks({ map, health: null, contextEnabled: false })} showDone={false} />
          </Section>

          {canEdit ? (
            <Section
              title="Add to the catalog"
              description="Ticked items are added. Ones already in your catalog start unticked: tick one only to replace yours with what was found."
            >
              <Field label="Your app's web address" hint="Turns the step routes above into links in emails. It's added to the connection's allowed link domains.">
                <input className={inputClass} value={origin} placeholder="https://app.example.com" onChange={(e) => setOrigin(e.target.value)} />
              </Field>
              <Button tone="primary" disabled={busy || !anySelected} onClick={() => void accept()}>
                <BookOpenCheck size={14} /> Add selected to the catalog
              </Button>
            </Section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
