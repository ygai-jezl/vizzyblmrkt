/**
 * Google's Picker, for a files connector (Google Drive and Slides): the browser opens it on the
 * signed in account's files with a short lived access token, a browser key limited to the Picker
 * API and the connectors project's number as its app id
 * (developers.google.com/workspace/drive/picker/guides/web-picker). With drive.file, a file a person
 * picks there becomes one this app may open; nothing else in their Drive does.
 *
 * The key and the number aren't secrets (the browser uses both), but they are a deployment's
 * values, so they are read at runtime here, never baked into the build: changing one needs no new
 * build. The service (pickerAccess in service.ts) hands them to the brand's admins with the token.
 */

/** What the browser needs to open the Picker: never logged, never stored. */
export interface PickerAccess {
  accessToken: string;
  apiKey: string;
  appId: string;
  /** When the token stops working, ISO; the browser asks again after it. */
  expiresAt: string | null;
}

/** A Google API key: letters, digits, underscore and hyphen. */
const KEY = /^[A-Za-z0-9_-]{20,100}$/;
/** A Google Cloud project number. */
const PROJECT_NUMBER = /^\d{6,20}$/;

/** The Picker's key and app id on this copy, or null when either is missing or isn't one. */
export function pickerSettings(env: NodeJS.ProcessEnv = process.env): { apiKey: string; appId: string } | null {
  const apiKey = env.CONNECTOR_GOOGLE_PICKER_KEY?.trim() ?? "";
  const appId = env.CONNECTOR_GOOGLE_PROJECT_NUMBER?.trim() ?? "";
  return KEY.test(apiKey) && PROJECT_NUMBER.test(appId) ? { apiKey, appId } : null;
}

/** The words when this copy has no Picker key or project number. */
export const PICKER_UNCONFIGURED = "Google's Picker isn't set up on this copy of YouGrow yet. Whoever runs it adds the Picker's key and project number.";
/**
 * The words for another admin: Google's Picker shows the whole Drive of the account it opens on, so
 * it opens only for the person who last signed in, never on a teammate's Google account. An admin
 * who can sign in to that account too signs in again on the connection, which makes them its signer.
 */
export const PICKER_NOT_YOURS = "Only the admin who last signed in to this Google account can open its Picker. To pick its files yourself, press Sign in again to pick files on the connection, or connect your own Google account.";
/** The words when the connection isn't one that picks files. */
export const PICKER_NOT_FILES = "This connection doesn't pick files.";
/** The words when Google Drive and Slides is off on this copy. */
export const DRIVE_OFF_MESSAGE = "Google Drive and Slides isn't turned on for this copy of YouGrow.";

/**
 * Saving to a files connection (files.save: a deck as Google Slides). Only the admin who last signed
 * in saves with its sign in, so a file lands in the Drive of the person who pressed the button, never
 * a teammate's. The token stays in server code (filesSaveAccess in service.ts).
 */
export const SAVE_NOT_YOURS = "Only the admin who signed in to this Google account can save to its Drive.";
/** The words when the connection isn't one that saves files. */
export const SAVE_NOT_FILES = "This connection doesn't save files.";
