import { isGoogleDriveConnectorEnabled } from "@/lib/connectors/flags";

/**
 * Google Drive files in Knowledge (KNOWLEDGE_GOOGLE_DRIVE_ENABLED, Google Drive plan piece 5b2): an
 * admin who signed in to a Google Drive and Slides connection picks a Google Doc, Slides deck or
 * Sheet in Google's Picker on a programme's Knowledge tab, and the app reads its text, cuts it into
 * chunks, embeds them and stores them beside the website's (src/lib/knowledge/drive.ts). Any admin
 * can press Refresh to read the same file again through the stored connection. Needs Google Drive
 * and Slides (CONNECTOR_GOOGLE_DRIVE_ENABLED). Server only: the page passes it down.
 *
 * Off, Knowledge is as it was before: no Google Drive choice, the Drive route answers that it is
 * off, and text already read stays in Knowledge until its source is deleted, as a website's does.
 */
export function isKnowledgeDriveEnabled(): boolean {
  return isGoogleDriveConnectorEnabled() && process.env.KNOWLEDGE_GOOGLE_DRIVE_ENABLED === "true";
}
