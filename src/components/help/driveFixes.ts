import type { DRIVE_ACCOUNT_MESSAGES } from "@/lib/connectors/messages";

/** What to do about each message about the Google account a Drive file is read through, on every page that lists them. */
export const DRIVE_ACCOUNT_FIXES: Readonly<Record<keyof typeof DRIVE_ACCOUNT_MESSAGES, string>> = {
  not_signer: "Connect your own Google account, then pick the file with it.",
  drive_paused: "An admin resumes the connection, then you try again.",
  drive_disconnected: "Connect it again from Browse, then pick the file again.",
  drive_signin_ended: "Sign in again, then try again.",
  drive_vault_unconfigured: "Whoever runs your YouGrow sets the key, then you try again.",
  drive_signin_unconfigured: "Whoever runs your YouGrow sets up Google sign in, then you try again.",
  drive_held: "Wait, then try again.",
  drive_later: "Wait a minute, then try again.",
};
