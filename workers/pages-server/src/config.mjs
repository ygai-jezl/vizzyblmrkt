/**
 * The pages server's settings, read once as it starts. It needs three: where the pages are served,
 * where the app is, and where the files are. Anything wrong stops it with a line that says what.
 */

const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}$/;
const LOCAL_HOST = /^(?:[a-z0-9-]+\.)+localhost:\d{2,5}$/;

/**
 * @typedef {object} Config
 * @property {string} pagesHost What each brand's name goes in front of, such as pages.example.com.
 * @property {boolean} local A run on a person's own computer: http, and a port in the host.
 * @property {string} appOrigin The app's origin, where sites.js comes from and sign ups go.
 * @property {string} bucket The bucket the app puts live pages in, or "" with a folder.
 * @property {string} folder The folder npm run local puts them in, or "".
 * @property {string} oldCookieDomain A domain whose old analytics cookies are cleared, or "".
 * @property {number} port
 */

/**
 * @param {Record<string, string | undefined>} env
 * @returns {Config}
 */
export function readConfig(env) {
  const get = (/** @type {string} */ k) => (env[k] ?? "").trim();
  const pagesHost = get("SITES_PAGES_HOST").toLowerCase();
  const local = LOCAL_HOST.test(pagesHost);
  if (!local && !HOST.test(pagesHost)) throw new Error("Set SITES_PAGES_HOST to the host brands' names go in front of, such as pages.example.com.");
  let app;
  try {
    app = new URL(get("PAGES_APP_ORIGIN"));
  } catch {
    app = null;
  }
  if (!app || (app.protocol !== "https:" && !local) || `${app.origin}` !== get("PAGES_APP_ORIGIN").replace(/\/$/, "")) throw new Error("Set PAGES_APP_ORIGIN to the app's own address, such as https://app.example.com.");
  const bucket = get("SITES_LIVE_BUCKET");
  const folder = local ? get("PAGES_LOCAL_FOLDER") : "";
  if (!bucket && !folder) throw new Error("Set SITES_LIVE_BUCKET to the bucket the app puts live pages in.");
  const oldCookieDomain = get("OLD_ANALYTICS_COOKIE_DOMAIN").toLowerCase();
  if (oldCookieDomain && (!HOST.test(oldCookieDomain) || !pagesHost.endsWith(`.${oldCookieDomain}`))) throw new Error("OLD_ANALYTICS_COOKIE_DOMAIN is a domain SITES_PAGES_HOST is under, or empty.");
  const port = Number(get("PORT") || "8080");
  return { pagesHost, local, appOrigin: app.origin, bucket, folder, oldCookieDomain, port };
}
