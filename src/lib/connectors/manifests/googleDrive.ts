import type { ConnectorManifestInput } from "../manifest";

const SCOPE = "https://www.googleapis.com/auth/drive.file";

/**
 * Google Drive and Slides, by signing in with Google: a files connector. It gives no numbers. A
 * person picks their own files in Google's Picker for a feature to use (files.pick), and an admin
 * saves a deck version as a new Google Slides file in their own Drive (files.save, the write line;
 * src/lib/raise/docs/slides/, behind RAISE_SLIDES_EXPORT_ENABLED). YouGrow never changes, moves or
 * deletes a file it made. An admin may add a picked file's text to a programme's Knowledge
 * (src/lib/knowledge/drive.ts, behind KNOWLEDGE_GOOGLE_DRIVE_ENABLED): its read line and Disconnect
 * words show only then. And an admin may add investors from a picked Google Sheet
 * (src/lib/crm/paste/sheet.ts, behind RAISE_BRIEF_ENABLED), whose read line shows only then.
 *
 * - One scope, drive.file, which Google classes as non sensitive (only Google's brand check): it
 *   reaches only the files a person uses with this app: the ones they pick in Google's Picker, and
 *   the Slides files it makes. Never drive.readonly or drive, which are restricted and need a yearly
 *   security assessment, and never presentations, which is sensitive: drive.file is enough for the
 *   Slides API on files the app makes (developers.google.com/workspace/drive/api/guides/
 *   api-specific-auth, developers.google.com/workspace/slides/api/scopes).
 * - No picker of sites or properties: the connection's account is the signed in Google account's
 *   stable id and its label that account's address, both named by the verify request (Drive's
 *   about.get) and cleared on Disconnect. The Picker opens on that account's files with a short
 *   lived access token, only for the admin who signed in (src/lib/connectors/picker.ts).
 * - Google's Picker needs a browser key limited to the Picker API (CONNECTOR_GOOGLE_PICKER_KEY) and
 *   the connectors project's number as its app id (CONNECTOR_GOOGLE_PROJECT_NUMBER), from the same
 *   Google Cloud project as the sign in's client (docs/self-host.md, Google connectors).
 * - Hosts: www.googleapis.com (the Drive API) and Google's token endpoint, 15 seconds a call. While
 *   saving is on, also slides.googleapis.com (the Slides API), whose calls wait 30 seconds: a save's
 *   batch of slides is the slowest. The verify request and the Picker keep 15.
 */
export const googleDriveManifest = {
  schema: 1,
  id: "google-drive",
  name: "Google Drive and Slides",
  // Google's product icon from gstatic.com (public/marks/NOTICE.md).
  icon: { light: "/marks/connectors/google-drive/icon.png", owner: "Google LLC" },
  home: "https://drive.google.com/",
  summary: "Pick files from your Drive in Google's Picker. YouGrow can only ever reach the files you pick.",
  category: "files",
  publisher: "yougrow",
  switch: "CONNECTOR_GOOGLE_DRIVE_ENABLED",
  connect: [
    {
      method: "oauth_pkce",
      client: "google",
      scopes: [SCOPE],
      asks: "On Google's screen, allow YouGrow to see, edit, create and delete only the Drive files you use with it. That means only the files you pick in the Picker. YouGrow never sees the rest of your Drive.",
    },
  ],
  api: {
    hosts: ["www.googleapis.com", "oauth2.googleapis.com"],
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
      where: "Each file is one you chose in the Picker; YouGrow never lists the rest of your Drive.",
      needs: [SCOPE],
    },
    {
      what: "Each picked file's sharing setting",
      detail: "whether anyone with the link, anyone at your organisation or anyone on the internet can open it, never who by name",
      direction: "read",
      where: "Shown under a file you pick for the data room, so you know who can open it. YouGrow never changes who can open a file.",
      needs: [SCOPE],
    },
    {
      what: "New Google Slides files, when you press Save to Google Slides on a deck",
      detail: "the deck's slides, words, tables, chart pictures and speaker notes, in a new file named after the deck and its version",
      direction: "write",
      where: "A new file in your Drive each time. YouGrow keeps its link on the deck, and never changes or deletes the file afterwards.",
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
      description: "Files you pick in Google's Picker.",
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
  // What shows while each feature that uses it is offered (offeredAs). With them all off, the registry
  // drops files.save and the write line, and the words and api above stand.
  whileOn: {
    // Save to Google Slides (RAISE_SLIDES_EXPORT_ENABLED).
    saving: {
      hosts: ["slides.googleapis.com"],
      timeoutMs: 30_000,
      summary: "Pick files from your Drive in Google's Picker. YouGrow can only ever reach the files you pick and the Slides files it makes for you.",
      asks: "On Google's screen, allow YouGrow to see, edit, create and delete only the Drive files you use with it: the files you pick and the Slides files it makes. YouGrow never sees the rest of your Drive.",
    },
    // Google Drive files in Knowledge (KNOWLEDGE_GOOGLE_DRIVE_ENABLED). Knowledge picks files too, so
    // the summary and Google's asks line stay true as they are.
    knowledge: {
      shares: [
        {
          what: "The text of files you add to Knowledge",
          detail: "the words of each Doc, Slides deck or Sheet you add, and its name",
          direction: "read",
          where: "Kept in that programme's Knowledge, so Vizzy and drafts can write from it. Read again only when an admin presses Refresh.",
          needs: [SCOPE],
        },
      ],
      disconnect:
        "Disconnecting deletes the sign in YouGrow keeps. Your files stay in your Drive as they are, and data room files stay listed without checks. Text read into Knowledge stays until you delete its source. To end access at Google too, remove YouGrow from your Google account's third party connections.",
    },
    // Pick a Google Sheet on Find investors (RAISE_BRIEF_ENABLED). The sheet isn't kept, so Disconnect's
    // words stay true, and so do the summary and Google's asks line.
    sheets: {
      shares: [
        {
          what: "The rows of a Google Sheet you pick on Find investors",
          detail: "its first tab, 50 rows at a time, and its name",
          direction: "read",
          where: "Shown on a card, for you to add or dismiss. What you add goes in People and Companies. YouGrow doesn't keep the sheet.",
          needs: [SCOPE],
        },
      ],
    },
  },
  hooks: {},
  disconnect: "Disconnecting deletes the sign in YouGrow keeps. Your files stay in your Drive as they are, and files picked for the data room stay listed there, without checks. To end access at Google too, remove YouGrow from your Google account's third party connections.",
} satisfies ConnectorManifestInput;
