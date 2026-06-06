import { isAllowedOriginOrReferer } from "./allowedOrigin.js";

/**
 * Layer 2 — Origin / Referer validation.
 * Ensures the request originates from 10tracker.com or an allowed subdomain,
 * even if CORS preflight was satisfied.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {import("express").NextFunction} next
 */
export default function checkOrigin(req, res, next) {
  const origin = req.headers.origin;
  const referer = req.headers.referer;

  // No Origin/Referer = server-side Next.js, curl, Postman — skip origin check
  if (!origin && !referer) {
    return next();
  }

  if (isAllowedOriginOrReferer(origin) || isAllowedOriginOrReferer(referer)) {
    return next();
  }

  return res.status(403).json({ error: "Forbidden: Invalid origin" });
}
