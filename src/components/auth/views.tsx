"use client";

import { Fragment, type ReactNode } from "react";
import { AUTH_LABELS, AUTH_MESSAGES, closedBrandWords, codeSentMessage, forAddressMessage, resendInMessage, sendLinkInMessage, type ClosedBrand } from "@/lib/auth/messages";
import type { LegalHrefs } from "@/lib/legal/hrefs";
import { START_WORDS } from "@/lib/signupLinks/words";
import {
  AuthCard,
  CodeField,
  EmailField,
  GoogleButton,
  LinkButton,
  LiveRegion,
  Messages,
  OrRule,
  PasswordField,
  PRIMARY_BUTTON_CLASS,
  PrimaryButton,
  TextField,
} from "./parts";

/**
 * The password sign-in screens, drawn from props only: PasswordLogin holds the state and does the
 * work. Each form validates itself (noValidate) so people read our messages, not the browser's.
 */

/** Which action is running: the Google button, the screen's form, or none. Every button waits while one runs. */
export type Busy = null | "google" | "form";

export function Form({ onSubmit, children }: { onSubmit: () => void; children: ReactNode }) {
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  );
}

export function Foot({ children }: { children: ReactNode }) {
  return <div className="space-y-2 text-center text-sm text-neutral-500 dark:text-neutral-400">{children}</div>;
}

export function SignInView(props: {
  email: string;
  onEmail: (v: string) => void;
  password: string;
  onPassword: (v: string) => void;
  busy: Busy;
  error: string | null;
  notice?: string | null;
  onGoogle: () => void;
  onSubmit: () => void;
  onForgot: () => void;
  onCreate: () => void;
}) {
  const locked = props.busy !== null;
  return (
    <AuthCard title={AUTH_LABELS.signInTitle}>
      <GoogleButton onClick={props.onGoogle} busy={props.busy === "google"} disabled={locked} />
      <OrRule />
      <Form onSubmit={props.onSubmit}>
        <EmailField value={props.email} onChange={props.onEmail} disabled={locked} />
        <PasswordField
          isNew={false}
          value={props.password}
          onChange={props.onPassword}
          disabled={locked}
          labelAside={
            <span className="text-xs">
              <LinkButton onClick={props.onForgot} disabled={locked}>
                {AUTH_LABELS.forgotPassword}
              </LinkButton>
            </span>
          }
        />
        <PrimaryButton busy={props.busy === "form"} busyLabel={AUTH_LABELS.signingIn} label={AUTH_LABELS.signIn} disabled={locked} />
      </Form>
      <Messages error={props.error} notice={props.notice} />
      <Foot>
        <p>
          {AUTH_LABELS.firstTime}{" "}
          <LinkButton onClick={props.onCreate} disabled={locked}>
            {AUTH_LABELS.createLink}
          </LinkButton>
        </p>
      </Foot>
    </AuthCard>
  );
}

/** "By creating an account you agree to the Terms and Privacy Policy." with the pages this copy publishes. */
export function AgreeLine({ legal, prefix = AUTH_LABELS.agreePrefix }: { legal: LegalHrefs; prefix?: string }) {
  const links: Array<{ href: string; label: string }> = [];
  if (legal.terms) links.push({ href: legal.terms, label: AUTH_LABELS.terms });
  if (legal.privacy) links.push({ href: legal.privacy, label: AUTH_LABELS.privacy });
  if (links.length === 0) return null;
  return (
    <p className="text-xs">
      {prefix}{" "}
      {links.map((l, i) => (
        <Fragment key={l.href}>
          {i > 0 ? ` ${AUTH_LABELS.and} ` : null}
          <a href={l.href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-neutral-800 dark:hover:text-neutral-200">
            {l.label}
            <span className="sr-only"> {AUTH_LABELS.newTab}</span>
          </a>
        </Fragment>
      ))}
      .
    </p>
  );
}

/**
 * What somebody with a sign-up link sees first (Work task 81): Google, or an account of their own.
 * `googleOnly` where this copy offers no passwords.
 */
export function InviteView(props: {
  googleOnly: boolean;
  email: string;
  onEmail: (v: string) => void;
  password: string;
  onPassword: (v: string) => void;
  busy: Busy;
  /** Every button waits: the page is still looking whether this browser is signed in. */
  looking: boolean;
  /** The screen before it is gone, and what had the focus with it: the first button takes it. */
  back: boolean;
  error: string | null;
  onGoogle: () => void;
  onSubmit: () => void;
  onSignIn: () => void;
}) {
  const locked = props.busy !== null || props.looking;
  return (
    <AuthCard title={START_WORDS.title} lead={START_WORDS.lead}>
      <GoogleButton onClick={props.onGoogle} busy={props.busy === "google"} disabled={locked} autoFocus={props.back} />
      {props.googleOnly ? null : (
        <>
          <OrRule />
          <Form onSubmit={props.onSubmit}>
            <EmailField value={props.email} onChange={props.onEmail} disabled={locked} />
            <PasswordField isNew value={props.password} onChange={props.onPassword} label={AUTH_LABELS.password} hint={AUTH_MESSAGES.passwordRule} disabled={locked} />
            <PrimaryButton busy={props.busy === "form"} busyLabel={AUTH_LABELS.creatingAccount} label={AUTH_LABELS.createAccount} disabled={locked} />
          </Form>
        </>
      )}
      <Messages error={props.error} />
      {props.googleOnly ? null : (
        <Foot>
          <p>
            {AUTH_LABELS.haveAccount}{" "}
            <LinkButton onClick={props.onSignIn} disabled={locked}>
              {AUTH_LABELS.signIn}
            </LinkButton>
          </p>
        </Foot>
      )}
    </AuthCard>
  );
}

export function CreateView(props: {
  name: string;
  onName: (v: string) => void;
  email: string;
  onEmail: (v: string) => void;
  password: string;
  onPassword: (v: string) => void;
  busy: Busy;
  error: string | null;
  selfServeSignup: boolean;
  /** This copy has sign-up links: whoever was sent one makes their account on its own page. */
  signupLinks?: boolean;
  legal: LegalHrefs;
  onSubmit: () => void;
  onSignIn: () => void;
}) {
  const locked = props.busy !== null;
  return (
    <AuthCard title={AUTH_LABELS.createTitle} lead={props.selfServeSignup ? undefined : props.signupLinks ? AUTH_MESSAGES.createListedOrLink : AUTH_MESSAGES.createListedOnly}>
      <Form onSubmit={props.onSubmit}>
        <TextField label={AUTH_LABELS.name} autoComplete="name" value={props.name} onChange={props.onName} disabled={locked} autoFocus />
        <EmailField value={props.email} onChange={props.onEmail} disabled={locked} />
        <PasswordField isNew value={props.password} onChange={props.onPassword} label={AUTH_LABELS.password} hint={AUTH_MESSAGES.passwordRule} disabled={locked} />
        <PrimaryButton busy={props.busy === "form"} busyLabel={AUTH_LABELS.creatingAccount} label={AUTH_LABELS.createAccount} disabled={locked} />
      </Form>
      <Messages error={props.error} />
      <Foot>
        <AgreeLine legal={props.legal} />
        <p>
          {AUTH_LABELS.haveAccount}{" "}
          <LinkButton onClick={props.onSignIn} disabled={locked}>
            {AUTH_LABELS.signIn}
          </LinkButton>
        </p>
      </Foot>
    </AuthCard>
  );
}

export function CodeView(props: {
  email: string;
  /** No code went to that address from here: the error says why, and the screen only whose it is. */
  unsent?: boolean;
  code: string;
  onCode: (v: string) => void;
  busy: Busy;
  error: string | null;
  notice?: string | null;
  /** Seconds until another code can be sent; 0 shows the Resend code button. */
  resendIn: number;
  selfServeSignup: boolean;
  /** This copy has sign-up links, and a founder is sent their code only in the browser that knows theirs. */
  signupLinks?: boolean;
  /**
   * The address had too many wrong codes today (code_locked): no code field and no Resend code,
   * only Email me a link instead. The error says why (AUTH_MESSAGES.codeLocked).
   */
  codesLocked?: boolean;
  /**
   * A link was sent: the button becomes Send another link, and waits resendIn seconds first,
   * because a new link replaces the one on its way.
   */
  linkSent?: boolean;
  onSubmit: () => void;
  onResend: () => void;
  /** Emails a link that confirms the address in place of a code. */
  onEmailLink?: () => void;
  onStartAgain: () => void;
}) {
  const locked = props.busy !== null;
  const linkOnly = props.codesLocked === true && props.onEmailLink !== undefined;
  return (
    <AuthCard title={AUTH_LABELS.codeTitle} lead={linkOnly ? undefined : props.unsent ? forAddressMessage(props.email) : codeSentMessage(props.email)}>
      {linkOnly ? (
        props.linkSent === true && props.resendIn > 0 ? (
          <p className="text-center text-sm text-neutral-500 dark:text-neutral-400">{sendLinkInMessage(props.resendIn)}</p>
        ) : (
          <Form onSubmit={props.onEmailLink!}>
            <PrimaryButton
              busy={props.busy === "form"}
              busyLabel={AUTH_LABELS.sending}
              label={props.linkSent === true ? AUTH_LABELS.sendAnotherLink : AUTH_LABELS.emailLinkInstead}
              disabled={locked}
            />
          </Form>
        )
      ) : (
        <Form onSubmit={props.onSubmit}>
          <CodeField value={props.code} onChange={props.onCode} disabled={locked} />
          <PrimaryButton busy={props.busy === "form"} busyLabel={AUTH_LABELS.confirming} label={AUTH_LABELS.confirmEmail} disabled={locked} />
        </Form>
      )}
      <Messages error={props.error} notice={props.notice} />
      <Foot>
        {linkOnly ? null : (
          <p>
            {props.resendIn > 0 ? (
              resendInMessage(props.resendIn)
            ) : (
              <LinkButton onClick={props.onResend} disabled={locked}>
                {AUTH_LABELS.resendCode}
              </LinkButton>
            )}
          </p>
        )}
        <p>
          {AUTH_LABELS.wrongAddress}{" "}
          <LinkButton onClick={props.onStartAgain} disabled={locked}>
            {AUTH_LABELS.startAgain}
          </LinkButton>
        </p>
        <p className="text-xs">{props.selfServeSignup ? AUTH_MESSAGES.codeHelpOpen : props.signupLinks ? AUTH_MESSAGES.codeHelpLinks : AUTH_MESSAGES.codeHelp}</p>
      </Foot>
    </AuthCard>
  );
}

export function ForgotView(props: {
  email: string;
  onEmail: (v: string) => void;
  busy: Busy;
  error: string | null;
  /** resetSentMessage once the link is asked for. */
  notice: string | null;
  onSubmit: () => void;
  onBack: () => void;
}) {
  const locked = props.busy !== null;
  return (
    <AuthCard title={AUTH_LABELS.forgotTitle}>
      <Form onSubmit={props.onSubmit}>
        <EmailField value={props.email} onChange={props.onEmail} disabled={locked} autoFocus />
        <PrimaryButton busy={props.busy === "form"} busyLabel={AUTH_LABELS.sending} label={AUTH_LABELS.sendResetLink} disabled={locked} />
      </Form>
      <Messages error={props.error} notice={props.notice} />
      <Foot>
        <p>
          <LinkButton onClick={props.onBack} disabled={locked}>
            {AUTH_LABELS.backToSignIn}
          </LinkButton>
        </p>
      </Foot>
    </AuthCard>
  );
}

/** After the door removed an account it couldn't trust (the browser is signed out already). */
export function SignInAgainView({ onContinue }: { onContinue: () => void }) {
  return (
    <AuthCard title={AUTH_MESSAGES.signInAgainTitle} lead={AUTH_MESSAGES.signInAgainBody}>
      <button type="button" onClick={onContinue} className={PRIMARY_BUTTON_CLASS} autoFocus>
        {AUTH_LABELS.signIn}
      </button>
    </AuthCard>
  );
}

/**
 * A brand they had open is stopped or deleted. There is nothing here but why, who can open it again,
 * and the way out: to their own brand when it was another one, or else to sign in as someone else. The
 * button takes the focus and reads the heading and the line, since the screen before it is gone.
 */
export function BrandClosedView({ closed, error, onLeave }: { closed: ClosedBrand; error: string | null; onLeave: () => void }) {
  const { title, lead, button } = closedBrandWords(closed);
  return (
    <div className="break-words">
      <AuthCard title={title} lead={lead} headId="brand-closed">
        <button type="button" onClick={onLeave} className={PRIMARY_BUTTON_CLASS} aria-describedby="brand-closed" autoFocus>
          {button}
        </button>
        <Messages error={error} />
        <LiveRegion message={error ?? ""} />
      </AuthCard>
    </div>
  );
}
