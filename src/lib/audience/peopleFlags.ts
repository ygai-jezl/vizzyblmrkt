import { isOneViewEnabled, isPersonBriefEnabled } from "./flags";
import { isOntologyPersonIdsEnabled } from "@/lib/ontology/flags";
import { isNavV2Phase3Enabled } from "@/lib/nav/flags";

/**
 * Switches for piece B's People features that write person rows. Each needs the one People
 * list and, by decision 25, the person on every row (ONTOLOGY_PERSON_IDS_ENABLED), so a field
 * change is always filed under the person it is about. Kept apart from ./flags.ts because
 * src/lib/ontology/flags.ts imports that file. Server only, each off unless "true": listed
 * "false" in apphosting.yaml and turned on per deployment.
 */

/**
 * Fields on people and companies (AUDIENCE_FIELDS_ENABLED): the brand's own field lists, kept
 * in Settings › Data model with every change versioned, and values set on a person's page or a
 * company's. Off: the routes don't exist and the screens hide them. Stored values stay, and
 * export and erase cover them whatever this says.
 */
export function isFieldsEnabled(): boolean {
  return isOneViewEnabled() && isOntologyPersonIdsEnabled() && process.env.AUDIENCE_FIELDS_ENABLED === "true";
}

/**
 * Filtering People by fields and by product group (AUDIENCE_FIELD_FILTERS_ENABLED, needs fields):
 * a pill for each select, multi select, status and checkbox field, and "Everyone in this group"
 * from a person's page, through the existing `memberOf` index. Off: the list as before. The field
 * tags are written with the values whatever this says; they are derived and harmless.
 */
export function isFieldFiltersEnabled(): boolean {
  return isFieldsEnabled() && process.env.AUDIENCE_FIELD_FILTERS_ENABLED === "true";
}

/**
 * New person (AUDIENCE_ADD_PERSON_ENABLED): an admin adds someone by hand from the People list or
 * ⌘K, with how they agreed to marketing email. Off: the form, the ⌘K entry and the routes don't
 * exist. Never a reason to drop anyone: the rule that keeps people added by hand keys on their
 * `addedBy` and has no switch, and export and erase cover them whatever this says.
 */
export function isAddPersonEnabled(): boolean {
  return isOneViewEnabled() && isOntologyPersonIdsEnabled() && process.env.AUDIENCE_ADD_PERSON_ENABLED === "true";
}

/**
 * Whether someone with this role can add a person by hand here: New person is on, the People list
 * that holds its form is on screen (nav phase 3), and they are an admin (decision 28). Every way in
 * (the People button, the empty list, ⌘K and Review's New person drafts) reads this, so none of
 * them leads to a page with no form.
 */
export function canAddPeople(role: string | null | undefined): boolean {
  return isNavV2Phase3Enabled() && isAddPersonEnabled() && role === "admin";
}

/**
 * The timeline on a person's page (AUDIENCE_TIMELINE_ENABLED): their stage, product, launch and
 * quiet moves, recorded as record.field_changed on `sys.` ids after each sync, beside field
 * changes, consent, sign-ups, launch emails and voice chats. It gates the recording too, so
 * nothing is written until it is on and history starts that day. Off: no moves are recorded and
 * the section is hidden; stored events stay, and export and erase cover them whatever this says.
 */
export function isTimelineEnabled(): boolean {
  return isOneViewEnabled() && isOntologyPersonIdsEnabled() && process.env.AUDIENCE_TIMELINE_ENABLED === "true";
}

/**
 * Vizzy reads fields and suggests edits (AUDIENCE_VIZZY_FIELDS_ENABLED, needs fields): on any
 * person's page Vizzy is told who is open, reads the field list and that person's select, multi
 * select, status, checkbox, number, currency and date values (never email, phone, link or team
 * member ones, and text only with AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED), and suggests changes that
 * an admin confirms on the page or from Review. It doesn't need the lifecycle person brief. Off:
 * Vizzy isn't told who is open unless the brief is on, its field routes answer unavailable, and
 * suggestions are hidden. Open suggestions stay, and export and erase cover them whatever this
 * says. Off in production until the DPA line.
 */
export function isVizzyFieldsEnabled(): boolean {
  return isFieldsEnabled() && process.env.AUDIENCE_VIZZY_FIELDS_ENABLED === "true";
}

/**
 * Vizzy reads text fields an admin let it read (AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED, needs Vizzy's
 * fields): a People text field ticked "Vizzy can read this field" in Settings › Data model is read
 * and suggested like the seven types, scrubbed of the person's name and address and cut to 500
 * characters. A kill switch for free text alone. Off: the tick can't be changed, the checkbox and
 * the "Vizzy reads" column are hidden, every text field stays hidden from Vizzy whatever is stored,
 * and a waiting text suggestion is set aside when someone confirms it. Email, phone, link and team
 * member fields stay hidden either way. Off in production until the DPA line.
 */
export function isVizzyTextFieldsEnabled(): boolean {
  return isVizzyFieldsEnabled() && process.env.AUDIENCE_VIZZY_TEXT_FIELDS_ENABLED === "true";
}

/**
 * Vizzy reads Companies fields (VIZZY_COMPANY_FIELDS_ENABLED, needs Vizzy's fields), by the rules
 * it reads People fields with (vizzyReadsCompanyField): one company by name or web address, and
 * companies matching conditions on the seven types. Read only, and never a person's details. A
 * company text field can be ticked "Vizzy can read this field" while text fields are on too, and
 * a pasted firm column made a text field starts ticked. Off: the company routes answer
 * unavailable, the tick can't be set on a company field, and the paste says Vizzy can't read them yet.
 */
export function isVizzyCompanyFieldsEnabled(): boolean {
  return isVizzyFieldsEnabled() && process.env.VIZZY_COMPANY_FIELDS_ENABLED === "true";
}

/** Vizzy reads company text fields an admin let it read: company fields and text fields both on. */
export function isVizzyCompanyTextEnabled(): boolean {
  return isVizzyCompanyFieldsEnabled() && isVizzyTextFieldsEnabled();
}

/**
 * The firm on a person's page (PERSON_FIRM_PANEL_ENABLED, needs the fields): for someone linked to a
 * company, its fields in use, which admins edit in place and members read, who else is at the firm
 * (names only, each linking to their page), and Open the firm in Companies, where each person links
 * back to their page. Off: the page and Companies are as before. Needs nav phase 3 too, where
 * People keeps its tab in the address, so Open the firm (?tab=companies&company=) lands on it.
 */
export function isPersonFirmPanelEnabled(): boolean {
  return isFieldsEnabled() && isNavV2Phase3Enabled() && process.env.PERSON_FIRM_PANEL_ENABLED === "true";
}

/**
 * Whether Vizzy is told which person is open: while it can read their situation (the lifecycle
 * person brief) or their fields (AUDIENCE_VIZZY_FIELDS_ENABLED). The admin layout passes it to the
 * shell and the chat route checks it again, so the id never leaves the app otherwise.
 */
export function isPersonInContextEnabled(): boolean {
  return isPersonBriefEnabled() || isVizzyFieldsEnabled();
}

/**
 * Vizzy fills in the New person form (AUDIENCE_VIZZY_ADD_PERSON_ENABLED, needs New person): asked to
 * add someone, Vizzy saves what the user typed (name, email or phone, and values of the field types
 * it may read) as a draft an admin opens, checks and confirms, recording how they agreed
 * themselves. Vizzy never records consent. The draft is kept until it is confirmed or dismissed,
 * or for at most 7 days. Off: no new drafts and the links to them are hidden; the tick still
 * clears open ones when they expire, and erase finds them, whatever this says. Off in production
 * until the DPA line.
 */
export function isVizzyAddPersonEnabled(): boolean {
  return isAddPersonEnabled() && process.env.AUDIENCE_VIZZY_ADD_PERSON_ENABLED === "true";
}
