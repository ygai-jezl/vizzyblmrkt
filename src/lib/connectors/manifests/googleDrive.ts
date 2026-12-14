import type { ConnectorManifestInput } from "../manifest";

const SCOPE = "https://www.googleapis.com/auth/drive.file";

/**
 * Google Drive and Slides, by signing in with Google: a files connector. It gives no numbers. A
 * person picks their own files in Google's Picker for a feature to use (files.pick), and a feature
 * saves a new file there when a person asks it to (files.save), such as a deck saved as Google Slides.
 *
 * - One scope, drive.file, which Google classes as non sensitive (only Google's brand check): it
 *   reaches only the files a person picks in Google's Picker with this app, and the files the app
 *   makes. Never drive.readonly or drive, which are restricted and need a yearly security
 *   assessment, and never presentations, which is sensitive: drive.file is enough for the Slides
 *   API on the files the app makes (developers.google.com/workspace/drive/api/guides/
 *   api-specific-auth, developers.google.com/workspace/slides/api/scopes).
 * - No picker of sites or properties: the connection's account is the signed in Google account's
 *   stable id and its label that account's address, both named by the verify request (Drive's
 *   about.get) and cleared on Disconnect. The Picker opens on that account's files with a short
 *   lived access token, only for the admin who signed in (src/lib/connectors/picker.ts).
 * - Google's Picker needs a browser key limited to the Picker API (CONNECTOR_GOOGLE_PICKER_KEY) and
 *   the connectors project's number as its app id (CONNECTOR_GOOGLE_PROJECT_NUMBER), from the same
 *   Google Cloud project as the sign in's client (docs/self-host.md, Google connectors).
 * - Hosts: www.googleapis.com (the Drive API), slides.googleapis.com (the Slides API, for saving a
 *   deck) and Google's token endpoint.
 */
export const googleDriveManifest = {
  schema: 1,
  id: "google-drive",
  name: "Google Drive and Slides",
  // Google's product icon from gstatic.com (public/marks/NOTICE.md).
  icon: { light: "/marks/connectors/google-drive/icon.png", owner: "Google LLC" },
  home: "https://drive.google.com/",
  summary: "Pick files from your Drive for YouGrow to use, and save a deck as Google Slides. It sees only the files you pick or the ones it makes for you.",
  category: "files",
  publisher: "yougrow",
  switch: "CONNECTOR_GOOGLE_DRIVE_ENABLED",
  connect: [
    {
      method: "oauth_pkce",
      client: "google",
      scopes: [SCOPE],
      asks: "On Google's screen, allow YouGrow to see the files you pick and to make new files for you. It never sees the rest of your Drive.",
    },
  ],
  api: {
    hosts: ["www.googleapis.com", "slides.googleapis.com", "oauth2.googleapis.com"],
    limits: {
      connection: { perMinute: 30, perHour: 600 },
      brand: { perMinute: 60, perHour: 1200 },
    },
    timeoutMs: 15_000,
    maxBytes: 512 * 1024,
  },
  verify: { method: "GET", url: "https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,permissionId)", hook: "googleDrive.aboutCheck" },
  shares: [
    {
      what: "The files you pick in Google's Picker",
      detail: "their name, type, link and when they were last edited",
      direction: "read",
      where: "Used for what you picked them for. Each file is one you chose; YouGrow never lists the rest of your Drive.",
      needs: [SCOPE],
    },
    {
      what: "New files YouGrow saves for you",
      detail: "such as a deck you save as Google Slides",
      direction: "write",
      where: "Saved in your Drive only when you press a Save button. YouGrow never changes them afterwards.",
      needs: [SCOPE],
    },
    {
      what: "The rest of your Drive",
      direction: "never",
      where: "YouGrow never browses or searches your Drive, and never deletes, moves or shares a file. Your Google password never reaches YouGrow.",
    },
  ],
  produces: [
    {
      stream: "picked_files",
      description: "Files you pick in Google's Picker, and the files YouGrow saves for you.",
      shape: "files",
      keys: ["file"],
      measures: [],
      joins: {},
      lagDays: 0,
      personal: false,
      liveBy: [],
    },
  ],
  uses: ["files.pick", "files.save"],
  hooks: {},
  disconnect: "Disconnecting deletes the sign in YouGrow keeps. Files YouGrow saved stay in your Drive. To end access at Google too, remove YouGrow from your Google account's third party connections.",
} satisfies ConnectorManifestInput;
