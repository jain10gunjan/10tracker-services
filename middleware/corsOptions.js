import cors from "cors";
import { isAllowedOriginOrReferer } from "./allowedOrigin.js";

const CORS_ERROR = "CORS_NOT_ALLOWED";

/**
 * Layer 1 — CORS whitelist middleware.
 * Only reflects Access-Control-Allow-Origin for 10tracker.com and subdomains.
 * Rejects unknown origins so browsers cannot call the API from other sites.
 *
 * @type {import("express").RequestHandler}
 */
export const corsMiddleware = cors({
  origin(origin, callback) {
    // No Origin = server-side / curl / Postman — allowed (secret header still required)
    if (!origin) {
      return callback(null, true);
    }
    if (isAllowedOriginOrReferer(origin)) {
      return callback(null, true);
    }
    return callback(new Error(CORS_ERROR), false);
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
});

export { CORS_ERROR };
