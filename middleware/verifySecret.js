/**
 * Layer 3 — Shared secret header validation.
 * Only clients that know INTERNAL_API_SECRET (e.g. your Next.js app) may call the API.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {import("express").NextFunction} next
 */
export default function verifySecret(req, res, next) {
  const expected = process.env.INTERNAL_API_SECRET;

  if (!expected) {
    console.error("[verifySecret] INTERNAL_API_SECRET is not set");
    return res.status(500).json({ error: "Server misconfigured" });
  }

  const provided = req.headers["x-internal-secret"];

  if (!provided || provided !== expected) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  return next();
}
