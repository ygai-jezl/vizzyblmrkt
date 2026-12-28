/**
 * The safety rules sent with every answer. A published page is code someone else wrote, so the
 * browser is told what it may do: run its own scripts, the app's waitlist script and reCAPTCHA, send
 * to the app's public waitlist routes and nowhere else, never submit a form, never be framed, and
 * never share a process or a window with the app.
 */

/** Browser features a page has no use for here. */
const FEATURES = ["accelerometer", "autoplay", "bluetooth", "browsing-topics", "camera", "display-capture", "encrypted-media", "geolocation", "gyroscope", "hid", "identity-credentials-get", "idle-detection", "local-fonts", "magnetometer", "microphone", "midi", "otp-credentials", "payment", "publickey-credentials-create", "publickey-credentials-get", "screen-wake-lock", "serial", "storage-access", "usb", "xr-spatial-tracking"];

/** @param {string} appOrigin */
export function contentPolicy(appOrigin) {
  return [
    "default-src 'none'",
    `script-src 'self' 'unsafe-inline' ${appOrigin}/sites.js https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/`,
    `style-src 'self' 'unsafe-inline' ${appOrigin}/looks/`,
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    `connect-src 'self' ${appOrigin}/api/sites/ ${appOrigin}/api/waitlist/ https://www.google.com/recaptcha/`,
    "frame-src https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/",
    "manifest-src 'self'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "worker-src 'none'",
  ].join("; ");
}

/**
 * @param {import("./config.mjs").Config} config
 * @returns {Record<string, string>}
 */
export function safetyHeaders(config) {
  return {
    "content-security-policy": contentPolicy(config.appOrigin),
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
    "cross-origin-opener-policy": "same-origin",
    "cross-origin-resource-policy": "same-origin",
    "origin-agent-cluster": "?1",
    "permissions-policy": FEATURES.map((f) => `${f}=()`).join(", "),
    ...(config.local ? {} : { "strict-transport-security": "max-age=31536000" }),
  };
}
