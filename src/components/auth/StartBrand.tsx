"use client";

import { useEffect, useId, useState } from "react";
import { signOut, type User } from "firebase/auth";
import { goToStoppedPage, mintSession, mustSignOut, rememberSignupLink, startBrand, type MintResult } from "@/lib/auth/clientSession";
import { getClientAuth } from "@/lib/auth/firebaseClient";
import { AUTH_LABELS, AUTH_MESSAGES, goToBrandLabel } from "@/lib/auth/messages";
import { afterSignInPath } from "@/lib/auth/passwordClient";
import type { LegalHrefs } from "@/lib/legal/hrefs";
import { BRAND_NAME_MAX, isBrandName } from "@/lib/signupLinks/brandName";
import { regionForTimeZone } from "@/lib/signupLinks/region";
import { MAKING_MAX } from "@/lib/signupLinks/types";
import { signedInAs, START_WORDS } from "@/lib/signupLinks/words";
import { REGION_CONFIGS } from "@/lib/tenant/region";
import type { Region } from "@/lib/types/tenant";
import { AuthCard, FieldLabel, INPUT_CLASS, LinkButton, LINK_CLASS, LiveRegion, Messages, PRIMARY_BUTTON_CLASS, PrimaryButton } from "./parts";
import { PasswordLogin } from "./PasswordLogin";
import { AgreeLine, Foot, Form } from "./views";

/**
 * A sign-up link's page (Work task 81): somebody new makes their account, then names their brand. The
 * account is Firebase's, and nothing of ours is on it until the brand is made, so somebody who stops
 * in between is still nobody here. Opening the link again finds them at Name your brand, in any
 * browser once they sign in; so does signing in on /login in the browser they opened it in, which is
 * the only one that remembers it.
 */

/** How long to look for who is signed in here before the buttons work anyway. */
const LOOK_MS = 10_000;
/** How long making the brand and getting in to it may take before saying so. */
const MAKE_MS = 45_000;

export interface StartBrandProps {
  /** What the link's address ends with. */
  token: string;
  /** Password sign-in can be offered (isPasswordSigninAvailable). Off: Google alone. */
  passwordSignin: boolean;
  /** The legal pages this copy publishes. */
  legal: LegalHrefs;
  /** The regions this copy keeps data in, at least one. */
  regions: Region[];
  /** What are you making? is asked (isIdeaStartEnabled). */
  asksMaking: boolean;
}

/** The account a brand will belong to, as the page shows it. */
interface Account {
  uid: string;
  email: string | null;
}

/** `back`: they came back to the invitation from Name your brand, with the reason when there is one. */
type Phase = { kind: "account"; back: boolean; error: string | null } | { kind: "brand"; account: Account } | { kind: "closed" } | { kind: "here" };

export function StartBrand({ token, passwordSignin, legal, regions, asksMaking }: StartBrandProps) {
  const [phase, setPhase] = useState<Phase>({ kind: "account", back: false, error: null });
  const [looking, setLooking] = useState(true);

  // Before any button can be pressed: every sign-in from here on carries the link.
  useEffect(() => {
    rememberSignupLink(token);
    let gone = false;
    void within(LOOK_MS, whoIsHere, null).then(async (answer) => {
      if (gone) return;
      switch (answer) {
        case "ok":
        case "name_your_brand":
        case "link_closed":
          setPhase(phaseOf(answer));
          break;
        case "brand_stopped":
          return goToStoppedPage();
        default:
          // Anything else a fresh sign-in says better.
          if (answer && mustSignOut(answer)) await signOut(getClientAuth()).catch(() => undefined);
      }
      setLooking(false);
    });
    return () => {
      gone = true;
    };
  }, [token]);

  // Back, after leaving for their brand: a page the browser kept whole would still say it is being made.
  useEffect(() => {
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);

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
        return <NameBrand token={token} account={phase.account} legal={legal} regions={regions} asksMaking={asksMaking} onLeave={setPhase} />;
      case "account":
        return (
          <PasswordLogin
            selfServeSignup={false}
            founders="links"
            legal={legal}
            onBrandStopped={goToStoppedPage}
            invited={{
              googleOnly: !passwordSignin,
              looking,
              back: phase.back,
              error: phase.error,
              onAnswer: (answer) => setPhase(phaseOf(answer)),
            }}
          />
        );
    }
  }
}

/** What a screen reader hears when the page changes under it, and why. The errors of one screen are its own to say. */
function said(phase: Phase): string {
  switch (phase.kind) {
    case "closed":
      return `${START_WORDS.closedTitle}. ${START_WORDS.closedLead}`;
    case "here":
      return `${START_WORDS.hereTitle}. ${START_WORDS.hereLead}`;
    case "brand":
      return START_WORDS.nameTitle;
    case "account":
      return phase.error ?? (phase.back ? START_WORDS.title : "");
  }
}

const currentUser = (): User | null => getClientAuth().currentUser;
const accountOf = (user: User | null): Account => ({ uid: user?.uid ?? "", email: user?.email ?? null });

/** The page for each of the door's answers that has one of its own here. */
function phaseOf(answer: "ok" | "name_your_brand" | "link_closed"): Phase {
  if (answer === "name_your_brand") return { kind: "brand", account: accountOf(currentUser()) };
  return { kind: answer === "ok" ? "here" : "closed" };
}

/** What the door says to whoever this browser is signed in as. Null for nobody, and when it can't be asked. */
async function whoIsHere(late: AbortSignal): Promise<MintResult | null> {
  try {
    const auth = getClientAuth();
    await auth.authStateReady();
    return auth.currentUser ? await mintSession(auth.currentUser, late) : null;
  } catch {
    return null; // no client sign-in config, or offline: the buttons will say so
  }
}

/** What `work` gives, or `instead` once it has taken this long. Its signal then stops whatever it still had to ask. */
async function within<T>(ms: number, work: (late: AbortSignal) => Promise<T>, instead: T): Promise<T> {
  const late = new AbortController();
  let timer = 0;
  const tooLong = new Promise<T>((give) => {
    timer = window.setTimeout(() => {
      late.abort();
      give(instead);
    }, ms);
  });
  try {
    return await Promise.race([work(late.signal), tooLong]);
  } finally {
    window.clearTimeout(timer);
  }
}

/** Name your brand: what they typed, and pressing Make my brand. */
function NameBrand({ token, account, legal, regions, asksMaking, onLeave }: Pick<StartBrandProps, "token" | "legal" | "regions" | "asksMaking"> & { account: Account; onLeave: (next: Phase) => void }) {
  const [name, setName] = useState("");
  const [making, setMaking] = useState("");
  const [website, setWebsite] = useState("");
  // This only ever runs in the browser, which knows its own time zone. Null when that says nothing.
  const [picked] = useState(() => regionForTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone, regions));
  const [region, setRegion] = useState<Region>(picked ?? regions[0]!);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function fail(message: string) {
    setError(message);
    setBusy(false);
  }

  async function make() {
    if (!isBrandName(name)) return fail(START_WORDS.nameMissing);
    const user = currentUser();
    // A browser has one account for all its tabs, and no brand can be given to another account later.
    if (!user) return onLeave({ kind: "account", back: true, error: START_WORDS.signedOut });
    if (user.uid !== account.uid) {
      onLeave({ kind: "brand", account: accountOf(user) });
      return fail(START_WORDS.otherNow);
    }
    setBusy(true);
    setError(null);
    const made = await within(MAKE_MS, (late) => startBrand(user, token, { name: name.trim(), website: website.trim(), region, ...(asksMaking ? { making: making.trim() } : {}) }, late), "late" as const).catch(() => "error" as const);
    switch (made) {
      case "ok":
        // Stay busy: the page is leaving. A whole page load, so the new brand starts from a clean page.
        return window.location.assign(afterSignInPath(""));
      case "invalid_website":
        return fail(START_WORDS.websiteWrong);
      case "shared_website":
        return fail(START_WORDS.websiteShared);
      case "rate_limited":
        return fail(AUTH_MESSAGES.tooManyTriesWait);
      case "not_made":
        return fail(START_WORDS.notMade);
      case "late":
        return fail(START_WORDS.tooSlow);
      case "link_closed":
        return onLeave({ kind: "closed" });
      case "link_unreadable":
        return fail(START_WORDS.linkUnreadable);
      case "brand_unreadable":
        return fail(AUTH_MESSAGES.brandUnreadable);
      case "brand_stopped":
        return goToStoppedPage();
      case "forbidden":
        return fail(START_WORDS.refused);
      default:
        if (!mustSignOut(made)) return fail(AUTH_MESSAGES.somethingWentWrong);
        // The door can't use this sign-in again: from the start, saying why.
        await signOut(getClientAuth()).catch(() => undefined);
        return onLeave({ kind: "account", back: true, error: made === "address_updated" ? AUTH_MESSAGES.googleAddressChanged : AUTH_MESSAGES.signInAgainBody });
    }
  }

  async function anotherAccount() {
    setBusy(true);
    await signOut(getClientAuth()).catch(() => undefined);
    onLeave({ kind: "account", back: true, error: null });
  }

  return (
    <NameBrandView
      name={name}
      onName={setName}
      {...(asksMaking ? { making, onMaking: setMaking } : {})}
      website={website}
      onWebsite={setWebsite}
      regions={regions}
      region={region}
      onRegion={setRegion}
      regionPicked={region === picked}
      email={account.email}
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
  /** Asked only where onMaking is given. */
  making?: string;
  onMaking?: (v: string) => void;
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
  const [nameId, ideaId, ideaHint, siteId, siteHint, regionId, regionHint] = ["name", "idea", "idea-hint", "site", "site-hint", "region", "region-hint"].map((part) => `${id}-${part}`);
  const choice = props.regions.length > 1;
  return (
    <>
      <AuthCard title={START_WORDS.nameTitle}>
        <Form onSubmit={props.onSubmit}>
          <div>
            <FieldLabel htmlFor={nameId!}>{START_WORDS.brandName}</FieldLabel>
            <input id={nameId} name="organization" autoComplete="organization" maxLength={BRAND_NAME_MAX} required value={props.name} onChange={(e) => props.onName(e.target.value)} disabled={props.busy} autoFocus className={INPUT_CLASS} />
          </div>
          {props.onMaking ? (
            <div>
              <OptionalLabel htmlFor={ideaId!}>{START_WORDS.idea}</OptionalLabel>
              <textarea id={ideaId} rows={2} maxLength={MAKING_MAX} aria-describedby={ideaHint} value={props.making ?? ""} onChange={(e) => props.onMaking!(e.target.value)} disabled={props.busy} className={`${INPUT_CLASS} resize-none`} />
              <Hint id={ideaHint!}>{START_WORDS.ideaHint}</Hint>
            </div>
          ) : null}
          <div>
            <OptionalLabel htmlFor={siteId!}>{START_WORDS.website}</OptionalLabel>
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

function OptionalLabel({ htmlFor, children }: { htmlFor: string; children: string }) {
  return (
    <FieldLabel htmlFor={htmlFor}>
      {children} <span className="font-normal text-neutral-500 dark:text-neutral-400">{START_WORDS.optional}</span>
    </FieldLabel>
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
