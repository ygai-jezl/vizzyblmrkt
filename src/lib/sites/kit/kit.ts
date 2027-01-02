/**
 * The waitlist parts for any page (Work task 18, SITES_COMPONENTS_ENABLED), served as /sites.js.
 *
 *   <script src="https://<yougrow>/sites.js" defer></script>
 *   <yg-waitlist key="ygp_..."></yg-waitlist>
 *
 * In React, write `page-key` for `key`: React keeps `key` for itself and never sets it on the page.
 *
 * Five custom elements: yg-waitlist (the form, then You're in), yg-count, yg-leaderboard, yg-status
 * (Check my place) and yg-share. They draw in a shadow root, inherit the page's font and colour, and
 * take CSS variables (--yg-accent, --yg-accent-text, --yg-radius, --yg-button-radius, --yg-border,
 * --yg-gap, --yg-field-bg, --yg-muted) for the rest. Once the brand has picked a look, its button
 * colours and corners are the parts' defaults, under any of those the page sets (lookStyle).
 * Every call goes to the YouGrow that served this script,
 * with the page key in the address and no cookies.
 *
 * This file is self contained: no imports, so `npm run sites:kit` can compile it into the script
 * (src/lib/sites/kit/generated.ts) and its plain functions run under Vitest as they are. Text from
 * the server is only ever set as text, never as markup.
 */

// ---- Plain functions (tested in kit.test.ts) ----------------------------------------------------

export interface KitSettings {
  launch: string;
  name: string;
  closed: boolean;
  hideCounts: boolean;
  count: number | null;
  contact: "EMAIL" | "PHONE" | "BOTH" | "EITHER";
  names: boolean;
  questions: Array<{ question: string; options: string[] | null; optional: boolean; id?: string; several?: boolean }>;
  joinLabel: string | null;
  leaderboard: boolean;
  consent: { words: string; version: string; privacyUrl: string | null; privacyLabel: string; offers: { words: string; version: string } | null } | null;
  locale: string;
  dir: "ltr" | "rtl";
  messages: Record<string, string>;
  recaptchaSiteKey: string | null;
  test: boolean;
  /** Send one visit per page load (SITES_VISITS_ENABLED); never on a test page. */
  countVisits?: boolean;
  /** The brand's look for the button and corners (SITES_LOOKS_ENABLED), under the page's own variables. */
  look?: { accent: string; accentText: string; radius: number; buttonRadius: number } | null;
}

export interface KitShare {
  rank: number | null;
  amountReferred: number;
  referralLink: string;
  shareMessage: string;
  enabledSharePlatforms: string[];
  hideCounts: boolean;
}

export interface KitInput {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  /** By the question's id, or its words where it has none: what they typed or picked, or everything they ticked. */
  answers: Record<string, string | string[]>;
  offers: boolean;
}

/** The parts' own words, used when the launch's language has none. Kept to the house writing rules. */
export const KIT_WORDS: Record<string, string> = {
  "widget.common.error": "Something went wrong. Try again.",
  "widget.common.networkError": "YouGrow couldn't be reached. Check your connection and try again.",
  "widget.signup.join": "Join",
  "widget.signup.joinCta": "Join the waitlist",
  "widget.signup.joining": "Joining…",
  "widget.signup.firstName": "First name",
  "widget.signup.lastName": "Last name",
  "widget.signup.email": "Email",
  "widget.signup.emailPlaceholder": "you@example.com",
  "widget.signup.phone": "Phone",
  "widget.signup.optional": "(optional)",
  "widget.signup.selectPlaceholder": "Select…",
  "widget.signup.pickSeveral": "Pick all that apply.",
  "widget.signup.verify.title": "Almost there. Check your email.",
  "widget.signup.verify.body": "We sent a confirmation link to lock in your spot. Your place is not counted until you confirm.",
  "widget.success.onList": "You're on the list!",
  "widget.success.alreadyOnList": "You're already on the list.",
  "widget.share.position": "Your position",
  "widget.share.referPrompt": "Refer friends to move up the list.",
  "widget.share.copy": "Copy",
  "widget.share.copied": "Copied",
  "widget.status.checkStatus": "Check your status",
  "widget.status.enterEmail": "Enter the email you signed up with.",
  "widget.status.check": "Check",
  "widget.status.checking": "Checking…",
  "widget.status.notFound": "We couldn't find a signup for that email.",
  "widget.status.captchaFailed": "Verification failed. Try again.",
  "widget.status.onWaitlist": "You're on the waitlist!",
  "widget.status.almostThere": "Almost there.",
  "widget.closed.message": "This waitlist is closed and is no longer accepting signups.",
  "widget.header.joinOthers": "Join {count} others on the waitlist.",
  "widget.leaderboard.title": "Top referrers",
  "widget.leaderboard.someone": "Someone",
  "kit.test": "Test page: nothing sent from here is counted, and it is gone after a day.",
  "kit.contactEither": "Enter an email or a phone number.",
  "kit.required": "Fill in the fields marked as needed.",
};

/** A message in the visitor's language, else the parts' own words, with `{name}` filled in. */
export function say(messages: Record<string, string> | null | undefined, key: string, vars: Record<string, string | number> = {}): string {
  const text = messages?.[key] ?? KIT_WORDS[key] ?? key;
  return text.replace(/\{(\w+)\}/g, (all, name: string) => (name in vars ? String(vars[name]) : all));
}

/** The origin of the YouGrow that served this script. */
export function scriptOrigin(src: string | null | undefined, pageHref: string): string {
  try {
    if (src) return new URL(src, pageHref).origin;
  } catch {
    /* fall through */
  }
  return new URL(pageHref).origin;
}

/** What a confirm link landed with: the part shows You're in from it. */
export function landingFrom(search: string): { verified: boolean; referralToken: string | null; test: boolean } {
  const q = new URLSearchParams(search);
  const rt = q.get("yg_rt");
  return { verified: q.get("yg_verified") === "1", referralToken: rt && /^[A-Za-z0-9_-]{1,64}$/.test(rt) ? rt : null, test: q.get("yg_test") === "1" };
}

/**
 * The friend's code a share link carried (`?ref=`), or null. Every one is made by `generateReferralToken`:
 * 9 characters, with no 0, O, 1 or I to mix up. A site has a ref of its own, such as producthunt or nav, and
 * that is nobody's.
 */
export function refFrom(search: string): string | null {
  for (const [name, value] of new URLSearchParams(search)) if (name === "ref" && /^[A-HJ-NP-Z2-9]{9}$/.test(value)) return value;
  return null;
}

/** The page's utm_ values, as the hosted form keeps them. */
export function utmFrom(search: string): Record<string, string> | undefined {
  const q = new URLSearchParams(search);
  const out: Record<string, string> = {};
  for (const k of ["source", "medium", "campaign", "content", "term"]) {
    const v = q.get(`utm_${k}`);
    if (v) out[k] = v.slice(0, 200);
  }
  return Object.keys(out).length ? out : undefined;
}

/** The page's address as it is sent: scheme, host, port and path, never its query or fragment. */
export function pageUrlOf(href: string): string {
  const u = new URL(href);
  return `${u.origin}${u.pathname}`;
}

/**
 * A visit as the parts send it: the page's address (never its query or fragment), where the visitor
 * came from, the browser's own name (only its class is kept) and the page's utm_ values.
 */
export function visitBody(href: string, referrer: string, userAgent: string): Record<string, unknown> {
  const body: Record<string, unknown> = { page: pageUrlOf(href) };
  if (referrer) body.ref = referrer.slice(0, 2048);
  if (userAgent) body.ua = userAgent.slice(0, 512);
  const utm = utmFrom(new URL(href).search);
  if (utm) body.utm = utm;
  return body;
}

/** What a question's answers are kept under: two can ask in the same words. */
const keyOf = (q: Pick<KitSettings["questions"][number], "id" | "question">) => q.id ?? q.question;

/** What they answered a question with: nothing blank, and more than one only where they could tick several. */
function answersOf(input: KitInput, q: Pick<KitSettings["questions"][number], "id" | "question">): string[] {
  const a = input.answers[keyOf(q)] ?? input.answers[q.question] ?? [];
  return (Array.isArray(a) ? a : [a]).map((v) => v.trim()).filter(Boolean);
}

/** The fields the form needs that are still empty. */
export function missingFields(settings: Pick<KitSettings, "contact" | "names" | "questions">, input: KitInput): string[] {
  const missing: string[] = [];
  const email = Boolean(input.email?.trim());
  const phone = Boolean(input.phone?.trim());
  if ((settings.contact === "EMAIL" || settings.contact === "BOTH") && !email) missing.push("email");
  if ((settings.contact === "PHONE" || settings.contact === "BOTH") && !phone) missing.push("phone");
  if (settings.contact === "EITHER" && !email && !phone) missing.push("contact");
  if (settings.names) {
    if (!input.firstName?.trim()) missing.push("firstName");
    if (!input.lastName?.trim()) missing.push("lastName");
  }
  for (const q of settings.questions) if (!q.optional && !answersOf(input, q).length) missing.push(q.question);
  return missing;
}

/** The sign-up request body, in the shape the sign-up route takes from a page. */
export function signupBody(
  settings: Pick<KitSettings, "consent" | "locale" | "questions">,
  input: KitInput,
  opts: { ref: string | null; recaptchaToken: string | null; pageUrl: string; test: boolean; utm?: Record<string, string>; referrer?: string },
): Record<string, unknown> {
  const body: Record<string, unknown> = { locale: settings.locale, pageUrl: opts.pageUrl };
  for (const k of ["firstName", "lastName", "email", "phone"] as const) {
    const v = input[k]?.trim();
    if (v) body[k] = v;
  }
  const answers = settings.questions.flatMap((q) =>
    answersOf(input, q).map((answer_value) => ({ question_value: q.question, answer_value, ...(q.id ? { question_id: q.id } : {}) })),
  );
  if (answers.length) body.answers = answers;
  if (opts.ref) body.referredBySignupToken = opts.ref;
  if (opts.recaptchaToken) body.recaptchaToken = opts.recaptchaToken;
  if (opts.utm) body.utm = opts.utm;
  if (opts.referrer) body.referrerUrl = opts.referrer.slice(0, 2000);
  if (settings.consent) {
    body.consentVersion = settings.consent.version;
    if (input.offers && settings.consent.offers) body.offersVersion = settings.consent.offers.version;
  }
  if (opts.test) body.test = true;
  return body;
}

/** What to tell the visitor when a call didn't work: the server's own message when it sent one. */
export function refusalMessage(body: unknown, messages: Record<string, string> | null | undefined): string {
  const b = (body && typeof body === "object" ? body : {}) as { error?: unknown; message?: unknown };
  if (typeof b.message === "string" && b.message.trim()) return b.message;
  if (b.error === "captcha_failed") return say(messages, "widget.status.captchaFailed");
  if (b.error === "waitlist_closed") return say(messages, "widget.closed.message");
  if (b.error === "not_found") return say(messages, "widget.status.notFound");
  return say(messages, "widget.common.error");
}

/** A link the parts may open: http(s) or mailto only. */
/**
 * The brand's look as the parts' own defaults: `--yg-look-*` on the part itself, read only where
 * the page sets no `--yg-` variable of its own (even one on `:root`). Every value is checked again
 * here, since it goes into a style: six digit hex and whole pixels, else no style at all.
 */
export function lookStyle(look: KitSettings["look"]): string | null {
  if (!look) return null;
  const hex = (v: unknown) => typeof v === "string" && /^#[0-9A-Fa-f]{6}$/.test(v);
  const px = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 999;
  if (!hex(look.accent) || !hex(look.accentText) || !px(look.radius) || !px(look.buttonRadius)) return null;
  return `:host { --yg-look-accent: ${look.accent}; --yg-look-accent-text: ${look.accentText}; --yg-look-radius: ${look.radius}px; --yg-look-button-radius: ${look.buttonRadius}px; }`;
}

export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" || u.protocol === "mailto:" ? u.href : null;
  } catch {
    return null;
  }
}

const SHARE: Record<string, { label: string; href: (url: string, message: string) => string }> = {
  twitter: { label: "X", href: (u, m) => `https://twitter.com/intent/tweet?text=${encodeURIComponent(m)}&url=${encodeURIComponent(u)}` },
  whatsapp: { label: "WhatsApp", href: (u, m) => `https://wa.me/?text=${encodeURIComponent(`${m} ${u}`)}` },
  telegram: { label: "Telegram", href: (u, m) => `https://t.me/share/url?url=${encodeURIComponent(u)}&text=${encodeURIComponent(m)}` },
  facebook: { label: "Facebook", href: (u) => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(u)}` },
  linkedin: { label: "LinkedIn", href: (u) => `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(u)}` },
  email: { label: "Email", href: (u, m) => `mailto:?subject=${encodeURIComponent("Join me on the waitlist")}&body=${encodeURIComponent(`${m} ${u}`)}` },
  reddit: { label: "Reddit", href: (u, m) => `https://www.reddit.com/submit?url=${encodeURIComponent(u)}&title=${encodeURIComponent(m)}` },
};

/** A leaderboard row as the API sends it: already masked. */
export interface KitLeaderRow {
  rank: number;
  amount_referred: number;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
}

/** The name a leaderboard row shows: its masked name, else its masked address or phone, else "Someone". */
export function leaderName(row: KitLeaderRow, messages: Record<string, string> | null | undefined): string {
  const name = [row.first_name, row.last_name].filter(Boolean).join(" ").trim();
  return name || row.email || row.phone || say(messages, "widget.leaderboard.someone");
}

/** The share buttons for the platforms the launch has on. */
export function shareLinks(share: Pick<KitShare, "referralLink" | "shareMessage" | "enabledSharePlatforms">): Array<{ id: string; label: string; href: string }> {
  const link = safeHref(share.referralLink);
  if (!link) return [];
  return share.enabledSharePlatforms.filter((id) => id in SHARE).map((id) => ({ id, label: SHARE[id]!.label, href: SHARE[id]!.href(link, share.shareMessage) }));
}

// ---- The custom elements (browser only) ---------------------------------------------------------

const STYLE = `
:host { display: block; font: inherit; color: inherit; }
:host([hidden]) { display: none; }
* { box-sizing: border-box; }
p { margin: 0; }
.yg { display: grid; gap: var(--yg-gap, 0.75rem); }
.yg-row { display: grid; gap: var(--yg-gap, 0.75rem); grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); }
label { display: grid; gap: 0.25rem; font-size: 0.9em; }
input, select { font: inherit; color: inherit; width: 100%; padding: 0.6em 0.75em; border: 1px solid var(--yg-border, rgba(127,127,127,0.45)); border-radius: var(--yg-radius, var(--yg-look-radius, 8px)); background: var(--yg-field-bg, transparent); }
input[type=checkbox] { width: auto; }
.yg-check { display: flex; gap: 0.5rem; align-items: flex-start; }
.yg-several { display: grid; gap: 0.35rem; margin: 0; padding: 0; border: 0; min-width: 0; }
.yg-several legend { padding: 0; font-size: 0.9em; margin-bottom: 0.25rem; }
button { font: inherit; cursor: pointer; padding: 0.65em 1em; border: 0; border-radius: var(--yg-button-radius, var(--yg-radius, var(--yg-look-button-radius, 8px))); background: var(--yg-accent, var(--yg-look-accent, #111827)); color: var(--yg-accent-text, var(--yg-look-accent-text, #fff)); font-weight: 600; }
button[disabled] { opacity: 0.6; cursor: default; }
.yg-muted { color: var(--yg-muted, inherit); opacity: 0.75; font-size: 0.85em; }
.yg-note { padding: 0.5em 0.75em; border-radius: var(--yg-radius, var(--yg-look-radius, 8px)); border: 1px dashed var(--yg-border, rgba(127,127,127,0.45)); font-size: 0.85em; }
.yg-error { color: var(--yg-error, #b91c1c); font-size: 0.9em; }
.yg-title { font-weight: 700; font-size: 1.1em; }
.yg-link { display: flex; gap: 0.5rem; }
.yg-link input { flex: 1; }
.yg-share { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.yg-share a { color: inherit; font-size: 0.9em; }
ol { margin: 0; padding-inline-start: 1.25em; }
a { color: inherit; }
`;

type Json = { status: number; body: unknown };
type Loaded = { ok: true; settings: KitSettings } | { ok: false; message: string };
type Win = Window & typeof globalThis;
type Recaptcha = { enterprise: { ready(cb: () => void): void; execute(siteKey: string, opts: { action: string }): Promise<string> } };

function defineParts(win: Win): void {
  if (win.customElements.get("yg-waitlist")) return; // the script is on the page twice
  const doc = win.document;
  const own = doc.currentScript as HTMLScriptElement | null;
  const found = own?.src || Array.from(doc.querySelectorAll<HTMLScriptElement>("script[src]")).find((s) => /\/sites\.js(\?|$)/.test(s.src))?.src;
  const base = scriptOrigin(found, win.location.href);
  // The address this page was opened at. A site made with React, Lovable or Base44 changes it on the way
  // to the form without loading another page, and the tag or friend's code on the link somebody came by
  // goes with it.
  const openedAt = win.location.search;
  // The visitor's language goes in the address, so the form settings answer can be cached by it.
  const visitorLang = (win.navigator.language || "").slice(0, 35) || null;
  const settingsCache = new Map<string, Promise<Loaded>>();
  const visited = new Set<string>();

  const url = (path: string, key: string, extra = "") => `${base}${path}?key=${encodeURIComponent(key)}${extra}`;

  async function call(href: string, init: RequestInit = {}): Promise<Json> {
    const res = await win.fetch(href, { ...init, credentials: "omit", mode: "cors", headers: init.body ? { "content-type": "application/json" } : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
  }

  // One visit per key per page load, sent as a simple request (no preflight) that never breaks the page.
  function sendVisit(key: string): void {
    if (visited.has(key)) return;
    visited.add(key);
    try {
      const body = JSON.stringify(visitBody(win.location.href, doc.referrer, win.navigator.userAgent));
      void win.fetch(url("/api/sites/visit", key), { method: "POST", body, credentials: "omit", mode: "cors", keepalive: true, headers: { "content-type": "text/plain" } }).catch(() => undefined);
    } catch {
      // a visit is only a count
    }
  }

  function loadSettings(key: string, test: boolean, lang: string | null): Promise<Loaded> {
    const cacheKey = `${key}|${test}|${lang ?? ""}`;
    let p = settingsCache.get(cacheKey);
    if (!p) {
      p = call(url("/api/sites/form", key, `${test ? "&test=1" : ""}${lang ? `&lang=${encodeURIComponent(lang)}` : ""}`))
        .then((r): Loaded => (r.status === 200 && r.body ? { ok: true, settings: r.body as KitSettings } : { ok: false, message: refusalMessage(r.body, null) }))
        .then((loaded) => {
          if (loaded.ok && loaded.settings.countVisits && !loaded.settings.test) sendVisit(key);
          return loaded;
        })
        .catch((): Loaded => ({ ok: false, message: say(null, "widget.common.networkError") }));
      settingsCache.set(cacheKey, p);
    }
    return p;
  }

  let recaptcha: Promise<Recaptcha | null> | null = null;
  function loadRecaptcha(siteKey: string): Promise<Recaptcha | null> {
    recaptcha ??= new Promise((resolve) => {
      const s = doc.createElement("script");
      s.src = `https://www.google.com/recaptcha/enterprise.js?render=${encodeURIComponent(siteKey)}`;
      s.async = true;
      s.onload = () => {
        const g = (win as unknown as { grecaptcha?: Recaptcha }).grecaptcha;
        if (g?.enterprise) g.enterprise.ready(() => resolve(g));
        else resolve(null);
      };
      s.onerror = () => resolve(null);
      doc.head.appendChild(s);
    });
    return recaptcha;
  }

  async function recaptchaToken(settings: KitSettings, action: string): Promise<string | null> {
    if (!settings.recaptchaSiteKey) return null;
    const g = await loadRecaptcha(settings.recaptchaSiteKey);
    if (!g) return null;
    return g.enterprise.execute(settings.recaptchaSiteKey, { action }).catch(() => null);
  }

  function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, string | boolean> = {}, ...children: Array<Node | string | null>): HTMLElementTagNameMap[K] {
    const el = doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "text") el.textContent = String(v);
      else if (v === true) el.setAttribute(k, "");
      else if (v !== false) el.setAttribute(k, String(v));
    }
    for (const c of children) if (c !== null) el.append(c);
    return el;
  }

  class Part extends win.HTMLElement {
    protected root: ShadowRoot;
    protected box: HTMLDivElement;
    constructor() {
      super();
      this.root = this.attachShadow({ mode: "open" });
      const style = doc.createElement("style");
      style.textContent = STYLE;
      this.box = h("div", { class: "yg", part: "box" });
      this.root.append(style, this.box);
    }
    /** The page key: `key`, or `page-key` where a framework keeps `key` for itself (React does). */
    protected get key(): string {
      return (this.getAttribute("key") ?? this.getAttribute("page-key") ?? "").trim();
    }
    /** The part's `lang` attribute: the language to draw in, when the launch offers it. */
    protected get language(): string | null {
      return this.getAttribute("lang");
    }
    protected show(...nodes: Array<Node | null>): void {
      this.box.replaceChildren(...nodes.filter((n): n is Node => n !== null));
    }
    protected error(text: string): HTMLParagraphElement {
      return h("p", { class: "yg-error", role: "alert", part: "error", text });
    }
    protected testNote(settings: KitSettings): HTMLParagraphElement | null {
      return settings.test ? h("p", { class: "yg-note", part: "note", text: say(settings.messages, "kit.test") }) : null;
    }
    protected async settings(): Promise<Loaded> {
      if (!this.key) return { ok: false, message: say(null, "widget.common.error") };
      const loaded = await loadSettings(this.key, this.hasAttribute("test"), this.language ?? visitorLang);
      if (loaded.ok) this.wear(loaded.settings);
      return loaded;
    }
    /** The brand's look as this part's own defaults, once (lookStyle checks every value). */
    private worn = false;
    protected wear(settings: KitSettings): void {
      const css = lookStyle(settings.look);
      if (!css || this.worn) return;
      const style = doc.createElement("style");
      style.textContent = css;
      this.root.append(style);
      this.worn = true;
    }
    protected shareView(settings: KitSettings, share: KitShare, title: string): HTMLDivElement {
      const m = settings.messages;
      const link = h("input", { readonly: true, value: share.referralLink, "aria-label": say(m, "widget.share.referPrompt") });
      const copy = h("button", { type: "button", text: say(m, "widget.share.copy") });
      copy.addEventListener("click", () => {
        void win.navigator.clipboard?.writeText(share.referralLink).then(() => (copy.textContent = say(m, "widget.share.copied")));
      });
      const buttons = h("div", { class: "yg-share", part: "share" });
      for (const s of shareLinks(share)) buttons.append(h("a", { href: s.href, target: "_blank", rel: "noopener noreferrer", text: s.label }));
      return h(
        "div",
        { class: "yg", part: "joined" },
        h("p", { class: "yg-title", text: title }),
        share.rank !== null && !share.hideCounts ? h("p", { text: `${say(m, "widget.share.position")}: #${share.rank}` }) : null,
        h("p", { class: "yg-muted", text: say(m, "widget.share.referPrompt") }),
        h("div", { class: "yg-link" }, link, copy),
        buttons,
      );
    }
  }

  class Waitlist extends Part {
    connectedCallback(): void {
      void this.start();
    }
    private async start(): Promise<void> {
      const loaded = await this.settings();
      if (!loaded.ok) return this.show(this.error(loaded.message));
      const settings = loaded.settings;
      this.setAttribute("dir", settings.dir);
      const landing = landingFrom(win.location.search);
      if (landing.verified && landing.referralToken) {
        const r = await call(url(`/api/waitlist/${encodeURIComponent(settings.launch)}/status`, this.key), {
          method: "POST",
          body: JSON.stringify({ referralToken: landing.referralToken, ...(this.hasAttribute("test") ? { test: true } : {}) }),
        }).catch(() => null);
        if (r && r.status === 200 && (r.body as { status?: string }).status === "verified_active") return this.joined(settings, r.body as KitShare, false);
      }
      if (settings.closed) return this.show(this.testNote(settings), h("p", { part: "closed", text: say(settings.messages, "widget.closed.message") }));
      this.form(settings);
    }

    private joined(settings: KitSettings, share: KitShare, already: boolean): void {
      const title = say(settings.messages, already ? "widget.success.alreadyOnList" : "widget.success.onList");
      this.show(this.testNote(settings), this.shareView(settings, share, title));
      this.dispatchEvent(new win.CustomEvent("yg:joined", { bubbles: true, composed: true, detail: { key: this.key, launch: settings.launch, test: settings.test, share } }));
    }

    private form(settings: KitSettings): void {
      const m = settings.messages;
      const form = h("form", { class: "yg", part: "form", novalidate: true });
      const field = (name: string, label: string, type: string, required: boolean, placeholder = "") =>
        h(
          "label",
          {},
          `${label}${required ? "" : ` ${say(m, "widget.signup.optional")}`}`,
          h("input", { name, type, required, autocomplete: type === "email" ? "email" : type === "tel" ? "tel" : name === "firstName" ? "given-name" : name === "lastName" ? "family-name" : "off", placeholder }),
        );
      if (settings.names) form.append(h("div", { class: "yg-row" }, field("firstName", say(m, "widget.signup.firstName"), "text", true), field("lastName", say(m, "widget.signup.lastName"), "text", true)));
      const wantsEmail = settings.contact !== "PHONE";
      const wantsPhone = settings.contact === "PHONE" || settings.contact === "BOTH" || settings.contact === "EITHER";
      if (wantsEmail) form.append(field("email", say(m, "widget.signup.email"), "email", settings.contact !== "EITHER", say(m, "widget.signup.emailPlaceholder")));
      if (wantsPhone) form.append(field("phone", say(m, "widget.signup.phone"), "tel", settings.contact !== "EITHER"));
      settings.questions.forEach((q, i) => {
        const name = `q${i}`;
        const label = `${q.question}${q.optional ? ` ${say(m, "widget.signup.optional")}` : ""}`;
        if (q.several && q.options) {
          const ticks = q.options.map((o) => h("label", { class: "yg-check" }, h("input", { type: "checkbox", name, value: o }), h("span", { text: o })));
          form.append(h("fieldset", { class: "yg-several", "aria-describedby": `${name}-hint` }, h("legend", { text: label }), h("p", { class: "yg-muted", id: `${name}-hint`, text: say(m, "widget.signup.pickSeveral") }), ...ticks));
          return;
        }
        const control = q.options
          ? h("select", { name, required: !q.optional }, h("option", { value: "", text: say(m, "widget.signup.selectPlaceholder") }), ...q.options.map((o) => h("option", { value: o, text: o })))
          : h("input", { name, type: "text", required: !q.optional });
        form.append(h("label", {}, label, control));
      });
      let offers: HTMLInputElement | null = null;
      if (settings.consent) {
        const words = h("p", { class: "yg-muted", part: "consent" }, settings.consent.words);
        const privacy = safeHref(settings.consent.privacyUrl);
        if (privacy) words.append(" ", h("a", { href: privacy, target: "_blank", rel: "noopener noreferrer", text: settings.consent.privacyLabel }));
        if (settings.consent.offers) {
          offers = h("input", { type: "checkbox", name: "offers" });
          form.append(h("label", { class: "yg-check" }, offers, h("span", { text: settings.consent.offers.words })));
        }
        form.append(words);
      }
      const label = settings.joinLabel || say(m, "widget.signup.joinCta");
      const button = h("button", { type: "submit", part: "button", text: label });
      const message = h("div", { "aria-live": "polite" });
      form.append(button, message);
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        void this.submit(settings, form, button, message, offers, label);
      });
      this.show(this.testNote(settings), form);
    }

    private async submit(settings: KitSettings, form: HTMLFormElement, button: HTMLButtonElement, message: HTMLElement, offers: HTMLInputElement | null, label: string): Promise<void> {
      const m = settings.messages;
      const value = (name: string) => ((form.elements.namedItem(name) as HTMLInputElement | null)?.value ?? "").trim();
      const input: KitInput = { firstName: value("firstName"), lastName: value("lastName"), email: value("email"), phone: value("phone"), answers: {}, offers: Boolean(offers?.checked) };
      settings.questions.forEach((q, i) => {
        input.answers[keyOf(q)] = q.several ? Array.from(form.querySelectorAll<HTMLInputElement>(`input[name="q${i}"]:checked`), (tick) => tick.value) : value(`q${i}`);
      });
      const missing = missingFields(settings, input);
      if (missing.length) {
        message.replaceChildren(this.error(say(m, missing.includes("contact") ? "kit.contactEither" : "kit.required")));
        return;
      }
      button.disabled = true;
      button.textContent = say(m, "widget.signup.joining");
      message.replaceChildren();
      try {
        const token = await recaptchaToken(settings, "signup");
        const body = signupBody(settings, input, {
          ref: refFrom(win.location.search) ?? refFrom(openedAt),
          recaptchaToken: token,
          pageUrl: pageUrlOf(win.location.href),
          test: this.hasAttribute("test"),
          utm: utmFrom(win.location.search) ?? utmFrom(openedAt),
          referrer: doc.referrer || undefined,
        });
        const r = await call(url(`/api/waitlist/${encodeURIComponent(settings.launch)}/signup`, this.key), { method: "POST", body: JSON.stringify(body) });
        if (r.status === 200 || r.status === 201) {
          const res = r.body as KitShare & { needsVerification?: boolean; alreadyJoined?: boolean };
          if (res.needsVerification) {
            this.show(this.testNote(settings), h("div", { class: "yg", part: "verify" }, h("p", { class: "yg-title", text: say(m, "widget.signup.verify.title") }), h("p", { text: say(m, "widget.signup.verify.body") })));
            this.dispatchEvent(new win.CustomEvent("yg:joined", { bubbles: true, composed: true, detail: { key: this.key, launch: settings.launch, test: settings.test, needsVerification: true } }));
            return;
          }
          return this.joined(settings, res, Boolean(res.alreadyJoined));
        }
        message.replaceChildren(this.error(refusalMessage(r.body, m)));
        this.dispatchEvent(new win.CustomEvent("yg:error", { bubbles: true, composed: true, detail: { key: this.key, status: r.status, body: r.body } }));
      } catch {
        message.replaceChildren(this.error(say(m, "widget.common.networkError")));
      }
      button.disabled = false;
      button.textContent = label;
    }
  }

  class Count extends Part {
    connectedCallback(): void {
      void this.settings().then((loaded) => {
        if (!loaded.ok || loaded.settings.hideCounts || loaded.settings.count === null) return this.show();
        const count = new Intl.NumberFormat(loaded.settings.locale).format(loaded.settings.count);
        this.show(h("span", { part: "count", text: this.hasAttribute("bare") ? count : say(loaded.settings.messages, "widget.header.joinOthers", { count }) }));
      });
    }
  }

  class Leaderboard extends Part {
    connectedCallback(): void {
      void this.start();
    }
    private async start(): Promise<void> {
      const loaded = await this.settings();
      if (!loaded.ok || !loaded.settings.leaderboard) return this.show();
      const m = loaded.settings.messages;
      const r = await call(url(`/api/waitlist/${encodeURIComponent(loaded.settings.launch)}/leaderboard`, this.key)).catch(() => null);
      const rows = (r?.status === 200 ? ((r.body as { leaderboard?: KitLeaderRow[] }).leaderboard ?? []) : []).slice(0, 25);
      if (!rows.length) return this.show();
      const list = h("ol", { part: "list" });
      for (const row of rows) list.append(h("li", { text: `${leaderName(row, m)} (${row.amount_referred})` }));
      this.show(h("p", { class: "yg-title", text: say(m, "widget.leaderboard.title") }), list);
    }
  }

  class Status extends Part {
    connectedCallback(): void {
      void this.settings().then((loaded) => {
        if (!loaded.ok) return this.show(this.error(loaded.message));
        const settings = loaded.settings;
        const m = settings.messages;
        const email = h("input", { type: "email", name: "email", required: true, autocomplete: "email", placeholder: say(m, "widget.signup.emailPlaceholder"), "aria-label": say(m, "widget.signup.email") });
        const button = h("button", { type: "submit", text: say(m, "widget.status.check") });
        const out = h("div", { "aria-live": "polite" });
        const form = h("form", { class: "yg", part: "form" }, h("p", { class: "yg-title", text: say(m, "widget.status.checkStatus") }), h("p", { class: "yg-muted", text: say(m, "widget.status.enterEmail") }), h("div", { class: "yg-link" }, email, button), out);
        form.addEventListener("submit", (e) => {
          e.preventDefault();
          void (async () => {
            if (!email.value.trim()) return;
            button.disabled = true;
            button.textContent = say(m, "widget.status.checking");
            try {
              const token = await recaptchaToken(settings, "status");
              const r = await call(url(`/api/waitlist/${encodeURIComponent(settings.launch)}/status`, this.key), {
                method: "POST",
                body: JSON.stringify({ email: email.value.trim(), ...(token ? { recaptchaToken: token } : {}), ...(this.hasAttribute("test") ? { test: true } : {}) }),
              });
              const b = r.body as (KitShare & { status?: string; message?: string }) | null;
              if (r.status === 200 && b?.status === "verified_active") out.replaceChildren(this.shareView(settings, b, say(m, "widget.status.onWaitlist")));
              else if (r.status === 200 && b?.message) out.replaceChildren(h("p", { text: b.message }));
              else out.replaceChildren(this.error(refusalMessage(r.body, m)));
            } catch {
              out.replaceChildren(this.error(say(m, "widget.common.networkError")));
            }
            button.disabled = false;
            button.textContent = say(m, "widget.status.check");
          })();
        });
        this.show(this.testNote(settings), form);
      });
    }
  }

  class Share extends Part {
    private listener = (e: Event) => {
      const d = (e as CustomEvent<{ key?: string; share?: KitShare }>).detail;
      if (!d?.share || (this.key && d.key !== this.key)) return;
      void this.settings().then((loaded) => {
        if (loaded.ok && d.share) this.show(this.shareView(loaded.settings, d.share, say(loaded.settings.messages, "widget.share.referPrompt")));
      });
    };
    connectedCallback(): void {
      this.show();
      doc.addEventListener("yg:joined", this.listener);
    }
    disconnectedCallback(): void {
      doc.removeEventListener("yg:joined", this.listener);
    }
  }

  win.customElements.define("yg-waitlist", Waitlist);
  win.customElements.define("yg-count", Count);
  win.customElements.define("yg-leaderboard", Leaderboard);
  win.customElements.define("yg-status", Status);
  win.customElements.define("yg-share", Share);
}

if (typeof window !== "undefined" && typeof window.customElements !== "undefined") defineParts(window);
