/**
 * Shared origin/referer validation for CORS and checkOrigin middleware.
 * Pattern is read from ALLOWED_ORIGIN_PATTERN (default: *.10tracker.com over HTTPS).
 */

const DEV_ALLOWED_ORIGINS = new Set([
  "http://localhost:3000",
]);

/**
 * Build the allowed-origin RegExp from environment.
 * @returns {RegExp}
 */
export function getAllowedOriginPattern() {
  const raw =
    process.env.ALLOWED_ORIGIN_PATTERN ||
    "^https:\\/\\/([\\w-]+\\.)?10tracker\\.com";
  return new RegExp(raw);
}

/**
 * Test whether a URL, origin, or referer value is from an allowed 10tracker host.
 * Referer values may include a path — only the origin portion is validated.
 *
 * @param {string | undefined} value - Origin or Referer header value
 * @returns {boolean}
 */
export function isAllowedOriginOrReferer(value) {
  if (!value || typeof value !== "string") return false;

  const pattern = getAllowedOriginPattern();
  const trimmed = value.trim();

  if (DEV_ALLOWED_ORIGINS.has(trimmed)) return true;
  if (pattern.test(trimmed)) return true;

  try {
    const { origin } = new URL(trimmed);
    if (DEV_ALLOWED_ORIGINS.has(origin)) return true;
    return pattern.test(origin);
  } catch {
    return false;
  }
}
