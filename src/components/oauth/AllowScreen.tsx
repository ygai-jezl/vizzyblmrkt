"use client";

import { useId, useState } from "react";
import { AuthCard, LINK_CLASS, PRIMARY_BUTTON_CLASS } from "@/components/auth/parts";
import { useSignInAgain, useSignOut } from "@/components/admin/LogoutButton";
import type { AllowBrand } from "@/lib/oauth/authorize";
import type { SignInServer } from "@/lib/oauth/types";
import {
  ALLOW_REFUSALS,
  ALLOW_WORDS,
  PAGE_REFUSAL_SAFE,
  PAGE_REFUSAL_TITLE,
  PAGE_REFUSALS,
  pageRefusalForMaker,
  pageRefusalNext,
  PRODUCTS_CAN,
  SERVER_NAME,
  SIGN_IN_CAN,
  STALE_WORDS,
  type AllowRefusal,
  type PageRefusal,
} from "@/lib/oauth/words";
import { KEY_CAN_RULES_WORDS } from "@/lib/work/keys/screenWords";

/**
 * Sign in with YouGrow's page (website builder 9), in its four states: Allow for an app YouGrow
 * can check, Allow for one that registered itself (Unverified), a sign in older than 10 minutes,
 * and a link YouGrow refuses. No admin shell, like the sign in page.
 *
 * Allow and Cancel post to /oauth/consent with the page's one time request; the answer names the
 * app's address, and the page goes there. No form is sent, so the page's security rules stay as
 * they are.
 */

export interface AllowApp {
  /** The app's own name, cleaned; "" when it gave none. */
  name: string;
  /** The checked host of the app's own page; null for an app that registered itself. */
  host: string | null;
  /** The rest of that page's address (path and query), escaped; null for an app that registered itself. */
  path: string | null;
}

export interface AllowScreenProps {
  app: AllowApp;
  /** Where Allow sends the person back: a host, and whether it is this computer. */
  back: { host: string; local: boolean };
  server: SignInServer;
  /** Brands here keep rules for their coding agents (WORK_RULES_ENABLED), and an app that writes to Work may suggest one. */
  rules?: boolean;
  /** The app builder this sign in goes back to, by name, when it may help with the products built there; null shows no tick. */
  products?: string | null;
  /** The server's own address on this copy: what the person should have added in that builder. */
  address: string;
  brands: AllowBrand[];
  request: string;
  /** Who is signed in, as their address. */
  signedInAs: string;
  /** This page's own path, for Not you? to come back to. */
  here: string;
}

const BOX = "rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-800";
const SECONDARY_BUTTON_CLASS =
  "w-full rounded-md border border-neutral-300 px-4 py-2.5 text-sm font-medium hover:bg-neutral-50 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-900";

/** The title: plain for an app with a checked address (the address follows in full), else its own name in quotes. */
function appTitle(app: AllowApp): string {
  if (app.host) return ALLOW_WORDS.titleChecked;
  return ALLOW_WORDS.title(app.name ? `“${app.name}”` : ALLOW_WORDS.unnamed);
}

async function send(body: Record<string, unknown>): Promise<{ redirect: string } | { error: AllowRefusal }> {
  try {
    const res = await fetch("/oauth/consent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as { redirect?: unknown; error?: unknown };
    if (res.ok && typeof json.redirect === "string") return { redirect: json.redirect };
    const error = typeof json.error === "string" && json.error in ALLOW_REFUSALS ? (json.error as AllowRefusal) : "invalid_input";
    return { error };
  } catch {
    return { error: "invalid_input" };
  }
}

export function AllowScreen(props: AllowScreenProps) {
  const { app, back, server, brands, request, products = null } = props;
  const title = appTitle(app);
  const [brandId, setBrandId] = useState(brands[0]?.id ?? "");
  const brand = brands.find((b) => b.id === brandId) ?? brands[0];
  // Null until the person picks: then it starts from the connection the app already has here, if any.
  const [picked, setPicked] = useState<boolean | null>(null);
  const wantsWrite = picked ?? (brand?.access ? brand.access === "read_write" : true);
  const setWantsWrite = setPicked;
  // The same for Products: on the first time, since it's what the person came for, then as they left it.
  const [ticked, setTicked] = useState<boolean | null>(null);
  const wantsProducts = products !== null && (ticked ?? brand?.products ?? true);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<AllowRefusal | null>(null);
  const notYou = useSignOut(props.here);
  const brandGroup = useId();
  const accessGroup = useId();
  const can = SIGN_IN_CAN[server];
  const readOnly = !brand || brand.readOnly;
  const access = wantsWrite && !readOnly ? "read_write" : "read";

  async function go(body: Record<string, unknown>) {
    setBusy(true);
    setRefusal(null);
    const r = await send({ request, ...body });
    if ("redirect" in r) {
      window.location.assign(r.redirect);
      return;
    }
    setRefusal(r.error);
    setBusy(false);
  }

  if (brands.length === 0) {
    return (
      <AuthCard title={title}>
        <p className={BOX}>{ALLOW_WORDS.noBrand}</p>
        <button type="button" className={SECONDARY_BUTTON_CLASS} disabled={busy} onClick={() => go({ deny: true })}>
          {ALLOW_WORDS.cancel}
        </button>
      </AuthCard>
    );
  }

  const already = brand?.connected.filter((s) => s !== server) ?? [];
  const writes = access === "read_write";
  const lines = [
    ...can.read,
    ...(writes ? can.write : []),
    ...(writes && server === "work" && props.rules ? [KEY_CAN_RULES_WORDS.write] : []),
    ...(products && wantsProducts ? [PRODUCTS_CAN.read(products), ...(writes ? [PRODUCTS_CAN.write] : [])] : []),
  ];

  return (
    <AuthCard title={title}>
      <section className={BOX} aria-label="The app">
        {app.host ? (
          <>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">{ALLOW_WORDS.address}</p>
            <p className="break-all font-mono">
              <span className="font-semibold">{app.host}</span>
              {app.path ?? ""}
            </p>
            {app.name ? <p className="mt-2 text-neutral-600 dark:text-neutral-400">{ALLOW_WORDS.callsItself(app.name)}</p> : null}
            <p className="mt-2 text-neutral-600 dark:text-neutral-400">{products ? `${ALLOW_WORDS.addressWhy} ${ALLOW_WORDS.addedYourself}` : ALLOW_WORDS.addressWhy}</p>
          </>
        ) : (
          <>
            <p className="font-medium">
              {app.name ? `“${app.name}”` : ALLOW_WORDS.unnamed}{" "}
              <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">{ALLOW_WORDS.unverified}</span>
            </p>
            <p className="mt-2 text-neutral-600 dark:text-neutral-400">{ALLOW_WORDS.unverifiedWhy}</p>
          </>
        )}
        {products ? <p className="mt-2 break-words text-neutral-600 dark:text-neutral-400">{ALLOW_WORDS.addedAddress(products, props.address)}</p> : null}
        <p className="mt-2 text-neutral-600 dark:text-neutral-400">{back.local ? ALLOW_WORDS.local : ALLOW_WORDS.sendsBack(back.host)}</p>
      </section>

      <p className="text-center text-sm text-neutral-500 dark:text-neutral-400">
        {ALLOW_WORDS.signedInAs(props.signedInAs)} ·{" "}
        <button type="button" className={LINK_CLASS} onClick={notYou} disabled={busy}>
          {ALLOW_WORDS.notYou}
        </button>
      </p>

      {brands.length > 1 ? (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{ALLOW_WORDS.whichBrand}</legend>
          {brands.map((b) => (
            <label key={b.id} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name={brandGroup}
                value={b.id}
                checked={b.id === brand?.id}
                onChange={() => {
                  setBrandId(b.id);
                  setPicked(null);
                  setTicked(null);
                }}
                disabled={busy}
              />
              <span>{b.name}</span>
              {b.readOnly ? <span className="text-xs text-neutral-500">{ALLOW_WORDS.readOnlyBrand}</span> : null}
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="text-sm font-medium">{ALLOW_WORDS.brand(brand!.name)}</p>
      )}

      {already.length > 0 ? (
        <p className="text-sm text-neutral-600 dark:text-neutral-400">{ALLOW_WORDS.connected(already.map((s) => SERVER_NAME[s]).join(" and "), SERVER_NAME[server])}</p>
      ) : null}

      <section className={BOX} aria-label={ALLOW_WORDS.itCan}>
        <p className="mb-2 font-medium">{ALLOW_WORDS.itCan}</p>
        <ul className="space-y-1">
          {lines.map((line) => (
            <li key={line}>✓ {line}</li>
          ))}
        </ul>
        <p className="mt-2 text-neutral-600 dark:text-neutral-400">{can.never}</p>
      </section>

      {products ? (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{ALLOW_WORDS.products}</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={wantsProducts} onChange={(e) => setTicked(e.target.checked)} disabled={busy} />
            {ALLOW_WORDS.productsTick(products)}
          </label>
        </fieldset>
      ) : null}

      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium">{ALLOW_WORDS.access}</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name={accessGroup} checked={access === "read_write"} onChange={() => setWantsWrite(true)} disabled={busy || readOnly} />
          {ALLOW_WORDS.readWrite}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name={accessGroup} checked={access === "read"} onChange={() => setWantsWrite(false)} disabled={busy} />
          {ALLOW_WORDS.readOnly}
        </label>
        {/* Why Read and make changes is greyed out, for the one sign in whose steps ask for it. */}
        {products && readOnly ? <p className="text-xs text-neutral-500">{ALLOW_WORDS.readOnlyBrand}</p> : null}
        <p className="text-xs text-neutral-500">{ALLOW_WORDS.actsAsYou}</p>
      </fieldset>

      {refusal ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {ALLOW_REFUSALS[refusal]}
        </p>
      ) : null}

      <div className="flex gap-3">
        <button type="button" className={SECONDARY_BUTTON_CLASS} disabled={busy} onClick={() => go({ deny: true })}>
          {ALLOW_WORDS.cancel}
        </button>
        <button type="button" className={PRIMARY_BUTTON_CLASS} disabled={busy || !brand} onClick={() => go({ brandId: brand!.id, access, ...(products ? { products: wantsProducts } : {}) })}>
          {busy ? ALLOW_WORDS.working : ALLOW_WORDS.allow}
        </button>
      </div>
    </AuthCard>
  );
}

/** A sign in older than 10 minutes: sign in again, and come back here. */
export function SignInAgainScreen({ here }: { here: string }) {
  const again = useSignInAgain(here);
  const [busy, setBusy] = useState(false);
  return (
    <AuthCard title={STALE_WORDS.title} lead={STALE_WORDS.why}>
      <button
        type="button"
        className={PRIMARY_BUTTON_CLASS}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void again();
        }}
      >
        {STALE_WORDS.button}
      </button>
      <p className="text-center text-sm text-neutral-500 dark:text-neutral-400">{STALE_WORDS.after}</p>
    </AuthCard>
  );
}

/** A link YouGrow refuses: nothing goes back to the app. */
export function RefusedScreen({ why, detail }: { why: PageRefusal; detail?: string }) {
  return (
    <AuthCard title={PAGE_REFUSAL_TITLE} lead={PAGE_REFUSALS[why]}>
      <p className={BOX}>{pageRefusalNext(why)}</p>
      {detail ? <p className="text-xs text-neutral-500 dark:text-neutral-400">{pageRefusalForMaker(detail)}</p> : null}
      <p className="text-center text-sm text-neutral-500 dark:text-neutral-400">{PAGE_REFUSAL_SAFE}</p>
    </AuthCard>
  );
}
