/** Where application drafts live in the admin. Plain strings, shared by server and client code. */

/** Content › Raise kit, Applications tab. */
export const APPLICATIONS_HREF = "/admin/raise?tab=applications";

/** One application's page. */
export const applicationHref = (id: string) => `/admin/raise/applications/${id}`;

/** The admin API: the list and New application. */
export const APPLICATIONS_API = "/api/admin/raise/applications";

/** The admin API for one application. */
export const applicationApi = (id: string) => `${APPLICATIONS_API}/${id}`;

/** The cap table's figures for one application's money questions, asked for after its page opens (RAISE_CAP_TABLE_ENABLED). */
export const applicationCapTableApi = (id: string) => `${applicationApi(id)}/cap-table`;
