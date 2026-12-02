/**
 * Switches for the BigQuery side of analytics that are read on their own. ANALYTICS_BQ_ENABLED
 * stays in ./bigquery.ts, beside the reads it gates.
 */

/**
 * The daily sweep that anonymises deleted rows in the BigQuery changelog mirror (ADR-0036,
 * ./anonymise.ts). It does not need ANALYTICS_BQ_ENABLED: the export extensions mirror every
 * change whatever that switch says. Off, the mirror is never written to by the app.
 */
export function isBqAnonymiseDeletedEnabled(): boolean {
  return process.env.BQ_ANONYMISE_DELETED_ENABLED === "true";
}
