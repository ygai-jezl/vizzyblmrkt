"use client";

import { useEffect, useId, useState } from "react";
import { signOut, type User } from "firebase/auth";
import { accessDeniedMessage } from "@/lib/auth/accessDenied";
import { goToStoppedPage, mintSession, mustSignOut, rememberSignupLink, startBrand } from "@/lib/auth/clientSession";
import { getClientAuth } from "@/lib/auth/firebaseClient";
import { AUTH_LABELS, AUTH_MESSAGES, goToBrandLabel } from "@/lib/auth/messages";
import { afterSignInPath } from "@/lib/auth/passwordClient";
import type { LegalHrefs } from "@/lib/legal/hrefs";
import { regionForTimeZone } from "@/lib/signupLinks/region";
import { signedInAs, START_WORDS } from "@/lib/signupLinks/words";
import { REGION_CONFIGS } from "@/lib/tenant/region";
import type { Region } from "@/lib/types/tenant";
import { AuthCard, FieldLabel, INPUT_CLASS, LinkButton, LINK_CLASS, LiveRegion, Messages, PRIMARY_BUTTON_CLASS, PrimaryButton } from "./parts";
import { PasswordLogin } from "./PasswordLogin";
import { AgreeLine, Foot, Form } from "./views";

/**
 * A sign-up link's page (Work task 81): somebody new makes their account, then names their brand. The
 * account is Firebase's, and nothing of ours is on it until the brand is made, so somebody who stops
 * in between is still nobody here. Coming back, on this page or by signing in on /login, finds them at
 * Name your brand again.
 */

export interface StartBrandProps {
  /** What the link's address ends with. */
  token: string;
  /** Password sign-in can be offered (isPasswordSigninAvailable). Off: Google alone. */
  passwordSignin: boolean;
  /** The legal pages this copy publishes. */
  legal: LegalHrefs;
  /** The regions this copy keeps data in, at least one. */
  regions: Region[];
}

type Phase = { kind: "account"; error: string | null } | { kind: "brand"; email: string | null } | { kind: "closed" } | { kind: "here" };

export function StartBrand({ token, passwordSignin, legal, regions }: StartBrandProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "account", error: null });
  const [looking, setLooking] = useState(true);

  // Before any button can be pressed: every sign-in from here on carries the link.
  useEffect(() => {
    rememberSignupLink(token);
    let gone = false;
    void whoIsHere().then((found) => {
      if (gone) return;
      if (found) setPhase(found);
      setLooking(false);
    });
    return () => {
      gone = true;
    };
  }, [token]);

  return (
    <>
      {screen()}
      <LiveRegion message={said(phase)} />
    </>
  );

  function screen() {
    switch (phase.kind) {
      case "closed":
        return <LinkClosedView />;
      case "here":
        return <HereAlreadyView name={null} />;
      case "brand":
        return <NameBrand token={token} email={phase.email} legal={legal} regions={regions} onLeave={setPhase} />;
      case "account":
        return (
          <PasswordLogin
            selfServeSignup={false}
            legal={legal}
            onBrandStopped={goToStoppedPage}
            invited={{
              googleOnly: !passwordSignin,
              looking,
              error: phase.error,
              onAnswer: (answer) => setPhase(answer === "ok" ? { kind: "here" } : answer === "link_closed" ? { kind: "closed" } : naming()),
            }}
          />
        );
    }
  }
}

/** What a screen reader hears when the page changes under it. PasswordLogin and Name your brand say their own errors. */
function said(phase: Phase): string {
  switch (phase.kind) {
    case "closed":
      return `${START_WORDS.closedTitle}. ${START_WORDS.closedLead}`;
    case "here":
      return `${START_WORDS.hereTitle}. ${START_WORDS.hereLead}`;
    case "brand":
      return START_WORDS.nameTitle;
    case "account":
      return "";
  }
}

const currentUser = (): User | null => getClientAuth().currentUser;
const naming = (): Phase => ({ kind: "brand", email: currentUser()?.email ?? null });

/** Where somebody this browser is already signed in as stands. Null for nobody, and for anything a fresh sign-in would say better. */
async function whoIsHere(): Promise<Phase | null> {
  try {
    const auth = getClientAuth();
    await auth.authStateReady();
    if (!auth.currentUser) return null;
    const result = await mintSession(auth.currentUser);
    if (mustSignOut(result)) await signOut(auth).catch(() => undefined);
    switch (result) {
      case "name_your_brand":
        return naming();
      case "ok":
        return { kind: "here" };
      case "link_closed":
        return { kind: "closed" };
      case "brand_stopped":
        goToStoppedPage();
        return null;
      default:
        return null;
    }
  } catch {
    return null; // no client sign-in config, or offline: the buttons will say so
  }
}

/** Name your brand: what they typed, and pressing Make my brand. */
function NameBrand({ token, email, legal, regions, onLeave }: { token: string; email: string | null; legal: LegalHrefs; regions: Region[]; onLeave: (next: Phase) => void }) {
  const [name, setName] = useState("");
  const [website, setWebsite] = useState("");
  // This only ever runs in the browser, which knows its own time zone.
  const [picked] = useState<Region>(() => regionForTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone, regions));
  const [region, setRegion] = useState<Region>(picked);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function fail(message: string) {
    setError(message);
    setBusy(false);
  }

  async function make() {
    if (!name.trim()) return fail(START_WORDS.nameMissing);
    const user = currentUser();
    // Signed out in another tab.
    if (!user) return onLeave({ kind: "account", error: null });
    setBusy(true);
    setError(null);
    const made = await startBrand(user, token, { name: name.trim(), website: website.trim(), region }).catch(() => "error" as const);
    switch (made) {
      case "ok":
        // Stay busy: the page is leaving. A whole page load, so the new brand starts from a clean page.
        return window.location.assign(afterSignInPath(""));
      case "invalid_website":
        return fail(START_WORDS.websiteWrong);
      case "rate_limited":
        return fail(AUTH_MESSAGES.tooManyTriesWait);
      case "not_made":
        return fail(START_WORDS.notMade);
      case "link_closed":
        return onLeave({ kind: "closed" });
      case "link_unreadable":
        return fail(START_WORDS.linkUnreadable);
      case "brand_unreadable":
        return fail(AUTH_MESSAGES.brandUnreadable);
      case "brand_stopped":
        return goToStoppedPage();
      case "forbidden":
        return fail(accessDeniedMessage());
      default:
        if (!mustSignOut(made)) return fail(AUTH_MESSAGES.somethingWentWrong);
        // The door can't use this sign-in again: from the start, saying why.
        await signOut(getClientAuth()).catch(() => undefined);
        return onLeave({ kind: "account", error: made === "address_updated" ? AUTH_MESSAGES.googleAddressChanged : AUTH_MESSAGES.signInAgainBody });
    }
  }

  async function anotherAccount() {
    setBusy(true);
    await signOut(getClientAuth()).catch(() => undefined);
    onLeave({ kind: "account", error: null });
  }

  return (
    <NameBrandView
      name={name}
      onName={setName}
      website={website}
      onWebsite={setWebsite}
      regions={regions}
      region={region}
      onRegion={setRegion}
      regionPicked={region === picked}
      email={email}
      legal={legal}
      busy={busy}
      error={error}
      onSubmit={() => void make()}
      onOtherAccount={() => void anotherAccount()}
    />
  );
}

/** Drawn from props only, as the sign-in screens are (./views.tsx). */
export function NameBrandView(props: {
  name: string;
  onName: (v: string) => void;
  website: string;
  onWebsite: (v: string) => void;
  regions: Region[];
  region: Region;
  onRegion: (v: Region) => void;
  /** The region is still the one their time zone picked. */
  regionPicked: boolean;
  /** The account the brand will belong to. */
  email: string | null;
  legal: LegalHrefs;
  busy: boolean;
  error: string | null;
  onSubmit: () => void;
  onOtherAccount: () => void;
}) {
  const id = useId();
  const [nameId, siteId, siteHint, regionId, regionHint] = ["name", "site", "site-hint", "region", "region-hint"].map((part) => `${id}-${part}`);
  const choice = props.regions.length > 1;
  return (
    <>
      <AuthCard title={START_WORDS.nameTitle}>
        <Form onSubmit={props.onSubmit}>
          <div>
            <FieldLabel htmlFor={nameId!}>{START_WORDS.brandName}</FieldLabel>
            <input id={nameId} name="organization" autoComplete="organization" maxLength={120} required value={props.name} onChange={(e) => props.onName(e.target.value)} disabled={props.busy} autoFocus className={INPUT_CLASS} />
          </div>
          <div>
            <FieldLabel htmlFor={siteId!}>
              {START_WORDS.website} <span className="font-normal text-neutral-500 dark:text-neutral-400">{START_WORDS.optional}</span>
            </FieldLabel>
            <input
              id={siteId}
              name="url"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={300}
              placeholder={START_WORDS.websitePlaceholder}
              aria-describedby={siteHint}
              value={props.website}
              onChange={(e) => props.onWebsite(e.target.value)}
              disabled={props.busy}
              className={INPUT_CLASS}
            />
            <Hint id={siteHint!}>{START_WORDS.websiteHint}</Hint>
          </div>
          <div>
            {choice ? <FieldLabel htmlFor={regionId!}>{START_WORDS.region}</FieldLabel> : <p className="mb-1 text-sm font-medium">{START_WORDS.region}</p>}
            {choice ? (
              <select id={regionId} aria-describedby={regionHint} value={props.region} onChange={(e) => props.onRegion(e.target.value as Region)} disabled={props.busy} className={INPUT_CLASS}>
                {props.regions.map((r) => (
                  <option key={r} value={r}>
                    {REGION_CONFIGS[r].displayName}
                  </option>
                ))}
              </select>
            ) : (
              <p className="text-sm">{REGION_CONFIGS[props.region].displayName}</p>
            )}
            <Hint id={regionHint!}>{choice && props.regionPicked ? START_WORDS.regionPicked : START_WORDS.regionFixed}</Hint>
          </div>
          <PrimaryButton busy={props.busy} busyLabel={START_WORDS.making} label={START_WORDS.make} />
        </Form>
        <Messages error={props.error} />
        <Foot>
          <AgreeLine legal={props.legal} prefix={START_WORDS.agreePrefix} />
          <p className="text-xs">
            {props.email ? <span className="break-words">{signedInAs(props.email)} </span> : null}
            <LinkButton onClick={props.onOtherAccount} disabled={props.busy}>
              {START_WORDS.otherAccount}
            </LinkButton>
          </p>
        </Foot>
      </AuthCard>
      <LiveRegion message={props.error ?? ""} />
    </>
  );
}

function Hint({ id, children }: { id: string; children: string }) {
  return (
    <p id={id} className="mt-1 text-xs text-neutral-500">
      {children}
    </p>
  );
}

/** Ended, full, mistyped or never made: all the same, so nobody can tell a real link from a guess. */
export function LinkClosedView() {
  return (
    <AuthCard title={START_WORDS.closedTitle} lead={START_WORDS.closedLead}>
      <a href="/login" className={`${PRIMARY_BUTTON_CLASS} block text-center`}>
        {START_WORDS.haveBrand}
      </a>
    </AuthCard>
  );
}

/** Whoever opened the link has a brand here: no place is used, and this is the way to it. */
export function HereAlreadyView({ name }: { name: string | null }) {
  return (
    <AuthCard title={START_WORDS.hereTitle} lead={START_WORDS.hereLead}>
      <a href="/admin" className={`${PRIMARY_BUTTON_CLASS} block break-words text-center`}>
        {goToBrandLabel(name)}
      </a>
    </AuthCard>
  );
}

/** Whether the link is open couldn't be read: said so, never taken for a no. */
export function LinkUnreadView({ href }: { href: string }) {
  return (
    <AuthCard title={START_WORDS.title} lead={START_WORDS.linkUnreadable}>
      <a href={href} className={`${PRIMARY_BUTTON_CLASS} block text-center`}>
        {AUTH_LABELS.tryAgain}
      </a>
      <p className="text-center text-sm">
        <a href="/login" className={LINK_CLASS}>
          {START_WORDS.haveBrand}
        </a>
      </p>
    </AuthCard>
  );
}
