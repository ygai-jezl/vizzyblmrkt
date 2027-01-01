"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Eye, Plus, Trash2 } from "lucide-react";
import type { ContentPool, PoolItem } from "@/lib/types/lifecycle";
import type { ConnectionCatalog } from "@/lib/types/productConnection";
import { renderLifecycleEmail, type RenderValues } from "@/lib/lifecycle/render";
import { compileJourneyEmail } from "@/lib/agents/compiler";
import type { ResolvedEmailStyle } from "@/lib/email/emailStyle";
import type { Campaign } from "@/lib/types/campaign";
import type { Signup } from "@/lib/types/signup";
import { ConditionList } from "./ConditionList";
import { EMAIL_TYPE_HINT, type FieldOption } from "./model";
import { Badge, Button, Field, inputClass } from "../connect/ui";
import { EditModeSwitch } from "../editor/EditModeSwitch";
import { EditModeView } from "../editor/EditModeView";
import { isEditModeEmailsEnabled } from "@/lib/content/editor/flags";
import { ideaWord, type IdeaWord } from "@/lib/nav/terms";
import { useWords } from "../nav/WordsProvider";
import type { EmailLanguage } from "@/lib/email/emailRender";
import type { TranslationsViewBody } from "@/lib/i18n/translationsAdmin";
import type { EmailWords } from "@/lib/types/translation";
import { LanguageStrip, TranslationPanel } from "./LanguageTabs";

/** The journey's translations (ASSET_TRANSLATIONS_ENABLED), for each email's language tabs. */
export interface PoolTranslations {
  journeyId: string;
  view: TranslationsViewBody;
  canAct: boolean;
  onChanged: () => void;
}

/**
 * Content pools: the emails each Email step can send. A step sends the FIRST
 * email in its pool that the person hasn't had and is eligible for — so order
 * matters. Previews render with sample values through the same renderer the
 * runner uses, wearing the same Email style.
 *
 * A launch's welcome journey (`waitlist`, engine move) uses the original
 * waitlist emails' merge tags, hero images and renderer, and a pool can be an
 * A/B test: the first email is the control, the others its variants.
 */

const SLUG = /^[a-z0-9][a-z0-9_-]{0,39}$/;

function uniqueId(base: string, taken: Set<string>): string {
  if (!taken.has(base) && SLUG.test(base)) return base;
  for (let i = 2; i < 100; i += 1) if (!taken.has(`${base}_${i}`)) return `${base}_${i}`;
  return `${base}_${Math.random().toString(36).slice(2, 6)}`;
}

const TOKENS = [
  ["{{user.first_name|there}}", "First name, with a fallback"],
  ["{{product.name}}", "Your product's name"],
  ["{{next_step.label}} / {{next_step.url}}", "The person's next onboarding step"],
  ["{{onboarding.steps_remaining}}", "Steps still to do"],
  ["{{trait.plan}}", "Any trait the product sends"],
  ["{{fact.share_of_voice}}", "A fact's value, as the product sent it (or its context endpoint returned it)"],
  ["{{block.checklist}}", "✓/☐ onboarding checklist"],
  ["{{block.next_step}}", "Button (or link, in letters) to the next step"],
  ["{{block.insight}}", "The product's insight for this person"],
] as const;

/** The What's new block (LIFECYCLE_WHATS_NEW_BLOCK_ENABLED), offered after the others while on. */
const WHATS_NEW_TOKEN = ["{{block.whats_new}}", "Your product's latest approved What's new section, the same for everyone"] as const;
const productTokensFor = (whatsNew: boolean) => (whatsNew ? [...TOKENS, WHATS_NEW_TOKEN] : TOKENS);
const WHATS_NEW_SAMPLE = "## What's new\n\n- (Your product's latest approved What's new section appears here. With none from the last 14 days, nothing shows.)";

/** A welcome journey's tokens; `w` names the launch, or the idea while the words are on. */
const waitlistTokens = (w: IdeaWord) =>
  [
    ["{{first_name}}", "First name (blank if unknown)"],
    ["{{last_name}}", "Last name"],
    ["{{current_rank}}", "Their place on the waitlist"],
    ["{{referral_count}}", "How many people they've referred"],
    ["{{referral_link}}", "Their referral link"],
    ["{{waitlist_name}}", `The ${w.own} product name`],
    ["{{voice_chat_link}}", "Link that opens the voice chat"],
    ["{{metadata.company}}", "Anything captured at signup"],
  ] as const;
const WAITLIST_TOKENS = waitlistTokens(ideaWord(false));

/** Every token a list above names, one by one, for Edit mode's Merge values. */
function tokensOf(list: readonly (readonly [string, string])[]): string[] {
  return list.flatMap(([t]) => t.split(" / "));
}

/** A welcome-journey email as it will look, rendered by the original engine's compiler. */
function renderWaitlistPreview(
  item: PoolItem,
  launchName: string,
  brand: string,
  style: ResolvedEmailStyle | null,
  language: EmailLanguage | null = null,
): { subject: string; html: string } {
  const signup = { id: "preview", firstName: "Alex", lastName: "Doe", email: "alex@example.com", amountReferred: 2, referralLink: "https://example.com/r/alex" } as unknown as Signup;
  const campaign = { id: "preview", waitlistName: launchName, productName: launchName } as unknown as Campaign;
  const c = compileJourneyEmail(
    { subject: item.subject, body: item.body, heroImageUrl: item.heroImageUrl ?? null },
    { signup, campaign, rank: 12, footer: { brand, unsubscribeUrl: "#", managePreferencesUrl: "#", privacyUrl: "#" } },
    style,
    undefined,
    language,
  );
  return { subject: c.subject, html: c.html };
}

function sampleValues(catalog: ConnectionCatalog | undefined, productName: string, brand: string, postalAddress: string | null, whatsNew = false): RenderValues {
  const steps = [...(catalog?.onboardingSteps ?? [])].sort((a, b) => a.order - b.order);
  return {
    user: { id: "preview", first_name: "Alex", email: "alex@example.com" },
    product: { name: productName },
    traits: {},
    facts: [],
    nextStep: steps[1] ? { label: steps[1].label, url: steps[1].url ?? null } : null,
    checklist: steps.map((s, i) => ({ label: s.label, done: i === 0, url: s.url ?? null })),
    insight: { sentence: "(The product's insight for this person appears here.)", aiLine: null },
    footer: { brand, unsubscribeUrl: "#", managePreferencesUrl: "#", privacyUrl: "#", postalAddress },
    ...(whatsNew ? { whatsNew: { markdown: WHATS_NEW_SAMPLE } } : {}),
  };
}

export function PoolsEditor({
  pools,
  fields,
  catalog,
  productName,
  brand,
  emailStyle = null,
  emailStyleEnabled = false,
  postalAddress,
  readOnly,
  focusPoolId,
  onFocusPool,
  openItemId = null,
  onChange,
  waitlist = false,
  translations = null,
  whatsNewBlock = false,
}: {
  pools: ContentPool[];
  fields: FieldOption[];
  catalog: ConnectionCatalog | undefined;
  productName: string;
  brand: string;
  /** The tenant's Email style, as the send resolves it; null = today's look. */
  emailStyle?: ResolvedEmailStyle | null;
  /** The Email style flag: shows how Branded and Letter differ. */
  emailStyleEnabled?: boolean;
  postalAddress: string | null;
  readOnly: boolean;
  focusPoolId: string | null;
  onFocusPool: (id: string | null) => void;
  /** The email of the shown pool a link asked for: open in place of the first, at its AI line. */
  openItemId?: string | null;
  onChange: (pools: ContentPool[]) => void;
  /** A launch's welcome journey (engine move): `productName` is then the launch's name. */
  waitlist?: boolean;
  /** Each email's language tabs (ASSET_TRANSLATIONS_ENABLED); null = none, as before. */
  translations?: PoolTranslations | null;
  /** Offer {{block.whats_new}} and preview it (LIFECYCLE_WHATS_NEW_BLOCK_ENABLED); product journeys only. */
  whatsNewBlock?: boolean;
}) {
  const current = pools.find((p) => p.id === focusPoolId) ?? pools[0] ?? null;
  // An email's id is unique only inside its pool, so it is looked for in the pool that was asked for.
  const asked = (current?.id === focusPoolId && current?.items.find((i) => i.id === openItemId)?.id) || null;
  const w = ideaWord(useWords().ideas);
  const offerWhatsNew = whatsNewBlock && !waitlist;
  const values = useMemo(() => sampleValues(catalog, productName, brand, postalAddress, offerWhatsNew), [catalog, productName, brand, postalAddress, offerWhatsNew]);
  const productTokens = productTokensFor(offerWhatsNew);

  const setPool = (id: string, patch: Partial<ContentPool>) => onChange(pools.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const setItems = (pool: ContentPool, items: PoolItem[]) => setPool(pool.id, { items });

  const addPool = () => {
    // Random like a new email's id, so a pool added after one was deleted never inherits its translations.
    const id = uniqueId(`pool_${Math.random().toString(36).slice(2, 6)}`, new Set(pools.map((p) => p.id)));
    onChange([...pools, { id, label: "New content", items: [waitlist ? waitlistItem("control", "Email") : blankItem("email_1")] }]);
    onFocusPool(id);
  };
  const toggleTest = (pool: ContentPool, on: boolean) => {
    if (on) {
      const control = pool.items[0]!;
      const items = pool.items.length > 1 ? pool.items : [control, { ...control, id: variantId(), label: "Variant B" }];
      setPool(pool.id, { items, abTest: { splitPercent: 50 } });
      return;
    }
    if (pool.items.length > 1 && !window.confirm("Stop testing? The variants are removed and everyone gets the control.")) return;
    setPool(pool.id, { items: pool.items.slice(0, 1), abTest: undefined });
  };

  return (
    <div className="flex flex-col gap-4 lg:flex-row">
      <nav className="w-full shrink-0 space-y-1 lg:w-56">
        {pools.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onFocusPool(p.id)}
            className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-sm ${
              current?.id === p.id ? "bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" : "hover:bg-neutral-100 dark:hover:bg-neutral-900"
            }`}
          >
            <span className="truncate">{p.label}</span>
            <span className="text-xs opacity-70">{p.items.length}</span>
          </button>
        ))}
        {!readOnly ? (
          <Button onClick={addPool} className="mt-2 w-full justify-center">
            <Plus size={14} /> Content pool
          </Button>
        ) : null}
        <details className="mt-4 rounded-md border border-neutral-200 p-2 text-xs dark:border-neutral-800">
          <summary className="cursor-pointer font-medium">Personalisation tokens</summary>
          <ul className="mt-2 space-y-1.5">
            {(waitlist ? waitlistTokens(w) : productTokens).map(([t, d]) => (
              <li key={t}>
                <code className="break-all font-mono">{t}</code>
                <div className="text-neutral-500">{d}</div>
              </li>
            ))}
          </ul>
        </details>
      </nav>

      {current ? (
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Pool name">
              <input className={`${inputClass} w-64`} value={current.label} disabled={readOnly} onChange={(e) => setPool(current.id, { label: e.target.value.slice(0, 120) })} />
            </Field>
            <span className="pb-2 font-mono text-xs text-neutral-500">{current.id}</span>
            {!readOnly ? (
              <Button
                tone="danger"
                className="ml-auto"
                onClick={() => {
                  if (!window.confirm(`Delete "${current.label}"? Email steps using it will need new content.`)) return;
                  onChange(pools.filter((p) => p.id !== current.id));
                  onFocusPool(null);
                }}
              >
                <Trash2 size={14} /> Delete pool
              </Button>
            ) : null}
          </div>
          {waitlist ? (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" disabled={readOnly} checked={Boolean(current.abTest)} onChange={(e) => toggleTest(current, e.target.checked)} />
                A/B test this email
              </label>
              {current.abTest ? (
                <label className="flex items-center gap-2 text-neutral-600 dark:text-neutral-400">
                  <input
                    className={`${inputClass} w-20`}
                    type="number"
                    min={1}
                    max={100}
                    disabled={readOnly}
                    value={current.abTest.splitPercent}
                    onChange={(e) => setPool(current.id, { abTest: { splitPercent: Math.min(100, Math.max(1, Math.round(Number(e.target.value) || 1))) } })}
                  />
                  % of people get a variant (the rest get the control). Each person always gets the same one.
                </label>
              ) : null}
            </div>
          ) : (
            <p className="text-xs text-neutral-500">
              Sent in this order: each time a step uses this pool, the person gets the first email here they haven&rsquo;t had
              and are eligible for.
            </p>
          )}
          {/* By pool: two pools can hold emails of the same id, and one open in the first says nothing about the second. */}
          <ol key={current.id} className="space-y-3">
            {current.items.map((item, i) => (
              <li key={item.id}>
                <ItemEditor
                  item={item}
                  index={i}
                  startsOpen={asked ? item.id === asked : i === 0}
                  asked={item.id === asked}
                  count={current.items.length}
                  fields={fields}
                  values={values}
                  emailStyle={emailStyle}
                  emailStyleEnabled={emailStyleEnabled}
                  readOnly={readOnly}
                  waitlist={waitlist ? { launchName: productName, brand, arm: current.abTest ? (i === 0 ? "Control" : `Variant ${String.fromCharCode(65 + i)}`) : null } : null}
                  poolId={current.id}
                  translations={translations}
                  whatsNewBlock={offerWhatsNew}
                  onChange={(next) => setItems(current, current.items.map((x, j) => (j === i ? next : x)))}
                  onMove={(dir) => {
                    const items = [...current.items];
                    const [moved] = items.splice(i, 1);
                    items.splice(i + dir, 0, moved!);
                    setItems(current, items);
                  }}
                  onRemove={() => setItems(current, current.items.filter((_, j) => j !== i))}
                />
              </li>
            ))}
          </ol>
          {!readOnly && waitlist && current.abTest && current.items.length < 3 ? (
            <Button onClick={() => setItems(current, [...current.items, { ...current.items[0]!, id: variantId(), label: `Variant ${String.fromCharCode(65 + current.items.length)}` }])}>
              <Plus size={14} /> Variant
            </Button>
          ) : null}
          {!readOnly && !waitlist && current.items.length < 10 ? (
            <Button
              onClick={() => {
                // A short random part, so a new email never takes the id of one deleted before: a
                // translation kept for that one (ASSET_TRANSLATIONS_ENABLED) can't fit this one.
                const id = uniqueId(`email_${current.items.length + 1}_${Math.random().toString(36).slice(2, 6)}`, new Set(current.items.map((x) => x.id)));
                setItems(current, [...current.items, blankItem(id)]);
              }}
            >
              <Plus size={14} /> Email
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-neutral-500">No content yet. Add a content pool.</p>
      )}
    </div>
  );
}

/** A/B variant ids follow the original engine's shape, so each arm's results carry across engines. */
function variantId(): string {
  return `var_${crypto.randomUUID()}`;
}

function waitlistItem(id: string, label: string): PoolItem {
  return {
    id,
    label,
    subject: "",
    previewText: null,
    body: "Hi {{first_name}},\n\n",
    layout: null,
    heroImageUrl: null,
    format: "branded",
    messageClass: "marketing",
    personalization: "none",
  };
}

function blankItem(id: string): PoolItem {
  return {
    id,
    label: "New email",
    subject: "",
    previewText: null,
    body: "Hi {{user.first_name|there}},\n\n",
    layout: null,
    format: "letter",
    messageClass: "marketing",
    personalization: "none",
  };
}

function ItemEditor({
  item,
  index,
  startsOpen,
  asked,
  count,
  fields,
  values,
  emailStyle,
  emailStyleEnabled,
  readOnly,
  waitlist,
  poolId,
  translations,
  whatsNewBlock,
  onChange,
  onMove,
  onRemove,
}: {
  item: PoolItem;
  index: number;
  /** Whether it is open when it is first shown. */
  startsOpen: boolean;
  /** A link asked for this email: its AI line setting takes the focus. */
  asked: boolean;
  count: number;
  fields: FieldOption[];
  values: RenderValues;
  emailStyle: ResolvedEmailStyle | null;
  emailStyleEnabled: boolean;
  readOnly: boolean;
  /** A launch's welcome-journey email: its launch, brand, and A/B arm label. */
  waitlist: { launchName: string; brand: string; arm: string | null } | null;
  poolId: string;
  translations: PoolTranslations | null;
  /** Edit mode's Merge values include {{block.whats_new}} (LIFECYCLE_WHATS_NEW_BLOCK_ENABLED). */
  whatsNewBlock: boolean;
  onChange: (next: PoolItem) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(startsOpen);
  const aiLine = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (asked) aiLine.current?.focus();
  }, [asked]);
  const [preview, setPreview] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const set = (patch: Partial<PoolItem>) => onChange({ ...item, ...patch });
  // Edit mode (NEXT_PUBLIC_EDIT_MODE_EMAILS_ENABLED); an email from the layout editor keeps that editor.
  const canEditMode = isEditModeEmailsEnabled() && !readOnly && !item.layout;
  const rendered = useMemo(() => {
    if (!preview) return null;
    if (waitlist) return { ...renderWaitlistPreview(item, waitlist.launchName, waitlist.brand, emailStyle), missing: [] as string[] };
    return renderLifecycleEmail({ item, values, style: emailStyle });
  }, [preview, item, values, waitlist, emailStyle]);
  const eligibility = item.eligibility ?? { match: "all" as const, conditions: [] };
  // Its language tabs (ASSET_TRANSLATIONS_ENABLED): only once the email is in the published journey.
  const [lang, setLang] = useState<string | null>(null);
  const tabs = translations?.view.emails.find((e) => e.poolId === poolId && e.itemId === item.id)?.tabs ?? null;
  const selectedTab = (lang && tabs?.find((t) => t.lang === lang)) || null;
  const names = Object.fromEntries((translations?.view.languages ?? []).map((l) => [l.code, l.nativeName]));
  const previewIn = (words: EmailWords, language: EmailLanguage | null) =>
    waitlist
      ? renderWaitlistPreview({ ...item, ...words }, waitlist.launchName, waitlist.brand, emailStyle, language)
      : renderLifecycleEmail({ item: { ...item, ...words }, values, style: emailStyle, language });

  return (
    <div className="rounded-lg border border-neutral-200 dark:border-neutral-800">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen(!open)}>
          <span className="mr-2 text-xs text-neutral-400">{waitlist?.arm ?? `${index + 1}.`}</span>
          <span className="text-sm font-medium">{item.label}</span>
          <span className="ml-2 truncate text-xs text-neutral-500">{item.subject || "No subject"}</span>
        </button>
        <span className="flex gap-1">
          {item.messageClass === "service" ? <Badge tone="green">service</Badge> : null}
          {item.format === "letter" ? <Badge>letter</Badge> : null}
          {eligibility.conditions.length ? <Badge tone="amber">conditional</Badge> : null}
        </span>
        {!readOnly ? (
          <span className="flex gap-0.5">
            <button type="button" className="rounded p-1 text-neutral-400 hover:text-neutral-700 disabled:opacity-30" disabled={index === 0} onClick={() => onMove(-1)} aria-label="Move up">
              <ArrowUp size={14} />
            </button>
            <button type="button" className="rounded p-1 text-neutral-400 hover:text-neutral-700 disabled:opacity-30" disabled={index === count - 1} onClick={() => onMove(1)} aria-label="Move down">
              <ArrowDown size={14} />
            </button>
            <button type="button" className="rounded p-1 text-neutral-400 hover:text-red-600 disabled:opacity-30" disabled={count === 1} onClick={onRemove} aria-label="Delete email">
              <Trash2 size={14} />
            </button>
          </span>
        ) : null}
      </div>
      {open ? (
        <div className="space-y-3 border-t border-neutral-200 p-3 dark:border-neutral-800">
          {translations && tabs?.length ? (
            <LanguageStrip baseName={translations.view.base.nativeName} tabs={tabs} names={names} selected={selectedTab ? lang : null} onSelect={setLang} />
          ) : null}
          {translations && selectedTab ? (
            <TranslationPanel
              journeyId={translations.journeyId}
              tab={selectedTab}
              view={translations.view}
              base={{ subject: item.subject, previewText: item.previewText ?? null, body: item.body }}
              waitlist={Boolean(waitlist)}
              canAct={translations.canAct}
              preview={previewIn}
              onChanged={translations.onChanged}
            />
          ) : (
          <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name (internal)">
              <input className={inputClass} value={item.label} disabled={readOnly} onChange={(e) => set({ label: e.target.value.slice(0, 120) })} />
            </Field>
            <Field label="Subject">
              <input className={inputClass} value={item.subject} disabled={readOnly} onChange={(e) => set({ subject: e.target.value.slice(0, 200) })} />
            </Field>
            {waitlist ? (
              <Field label="Hero image URL" hint="Optional — shown above the body.">
                <input className={inputClass} value={item.heroImageUrl ?? ""} disabled={readOnly} onChange={(e) => set({ heroImageUrl: e.target.value.trim().slice(0, 2048) || null })} />
              </Field>
            ) : (
            <Field label="Preview text" hint="Shown after the subject in most inboxes.">
              <input className={inputClass} value={item.previewText ?? ""} disabled={readOnly} onChange={(e) => set({ previewText: e.target.value.slice(0, 200) || null })} />
            </Field>
            )}
            {waitlist ? null : (
            <div className="grid grid-cols-3 gap-2">
              <Field label="Style">
                <select className={inputClass} value={item.format} disabled={readOnly} onChange={(e) => set({ format: e.target.value as PoolItem["format"] })}>
                  <option value="branded">Branded</option>
                  <option value="letter">Letter</option>
                </select>
              </Field>
              <Field label="Type">
                <select className={inputClass} value={item.messageClass} disabled={readOnly} onChange={(e) => set({ messageClass: e.target.value as PoolItem["messageClass"] })}>
                  <option value="marketing">Marketing</option>
                  <option value="service">Service</option>
                </select>
              </Field>
              <Field label="AI line">
                <select ref={aiLine} className={inputClass} value={item.personalization} disabled={readOnly} onChange={(e) => set({ personalization: e.target.value as PoolItem["personalization"] })}>
                  <option value="none">Off</option>
                  <option value="ai_line">Reviewed</option>
                </select>
              </Field>
              <p className="col-span-3 text-xs text-neutral-500">{EMAIL_TYPE_HINT}</p>
              {emailStyleEnabled ? (
                <p className="col-span-3 text-xs text-neutral-500">Branded uses your Email style; Letter stays plain.</p>
              ) : null}
            </div>
            )}
          </div>
          {item.layout ? (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              This email was designed in the layout editor; the body below is generated from it and editing it here
              replaces the design.
            </p>
          ) : null}
          {canEditMode ? (
            <div className="-mb-2 flex justify-end">
              <EditModeSwitch raw="HTML" onOpen={() => setEditMode(true)} />
            </div>
          ) : null}
          {editMode ? (
            <EditModeView
              format="email"
              kicker="Lifecycle email"
              title={item.subject || item.label}
              value={item.body}
              primaryLabel="Done"
              draftKey={`pool:${item.id}`}
              maxChars={20000}
              tokens={tokensOf(waitlist ? WAITLIST_TOKENS : productTokensFor(whatsNewBlock))}
              onSave={(body) => {
                set({ body, layout: null });
                return true;
              }}
              onClose={() => setEditMode(false)}
            />
          ) : null}
          <Field label="Body" hint="HTML or plain text. Blank lines make paragraphs. Tokens are filled in per person at send time.">
            <textarea
              className={`${inputClass} min-h-40 font-mono text-xs`}
              value={item.body}
              disabled={readOnly}
              onChange={(e) => set({ body: e.target.value.slice(0, 20000), layout: null })}
            />
          </Field>
          {waitlist ? null : (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-neutral-600 dark:text-neutral-400">Only send when</span>
              {eligibility.conditions.length > 1 ? (
                <select className={`${inputClass} w-auto`} value={eligibility.match} disabled={readOnly} onChange={(e) => set({ eligibility: { ...eligibility, match: e.target.value as "all" | "any" } })}>
                  <option value="all">all of these hold</option>
                  <option value="any">any of these holds</option>
                </select>
              ) : null}
              {eligibility.conditions.length === 0 ? <span className="text-xs text-neutral-500">(always)</span> : null}
            </div>
            <ConditionList
              conditions={eligibility.conditions}
              fields={fields}
              disabled={readOnly}
              onChange={(conditions) => set({ eligibility: conditions.length ? { ...eligibility, conditions } : undefined })}
            />
          </div>
          )}
          <div className="space-y-2">
            <Button onClick={() => setPreview(!preview)}>
              <Eye size={14} /> {preview ? "Hide preview" : "Preview with sample data"}
            </Button>
            {rendered ? (
              <div className="space-y-1">
                <p className="text-sm">
                  <span className="text-neutral-500">Subject:</span> {rendered.subject || <i>empty</i>}
                </p>
                {rendered.missing.length && !waitlist ? (
                  <p className="text-xs text-amber-700 dark:text-amber-400">
                    No sample value for: {rendered.missing.join(", ")} — for a real person without these, this email is skipped
                    and the next eligible one sends instead. Add a fallback like {"{{token|fallback}}"}.
                  </p>
                ) : null}
                <iframe title={`Preview of ${item.label}`} sandbox="" srcDoc={rendered.html} className="h-[480px] w-full rounded-md border border-neutral-200 bg-white dark:border-neutral-800" />
              </div>
            ) : null}
          </div>
          </>
          )}
        </div>
      ) : null}
    </div>
  );
}
