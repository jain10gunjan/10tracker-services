/**
 * SERVER-SIDE ONLY — copy to your Next.js project: lib/apiFetch.js
 *
 * Use only in Route Handlers, Server Actions, or Server Components.
 * Never import this from a Client Component ("use client") — the secret would leak.
 *
 * .env.local (no NEXT_PUBLIC_ prefix — server-only):
 *   INTERNAL_API_SECRET=your-strong-random-secret
 *   MCQ_API_URL=https://your-mcq-api.hostinger.app
 *
 * Example (app/api/extract/route.js):
 *   import apiFetch from "@/lib/apiFetch";
 *   export async function POST(req) {
 *     const form = await req.formData();
 *     const res = await apiFetch("/api/extract", { method: "POST", body: form });
 *     return new Response(res.body, { headers: res.headers });
 *   }
 */

const API_BASE = process.env.MCQ_API_URL ?? "";

/**
 * Authenticated fetch for the MCQ Extractor API (server-side only).
 *
 * @param {string} path - API path (e.g. "/api/health")
 * @param {RequestInit} [options] - Standard fetch options
 * @returns {Promise<Response>}
 */
export default async function apiFetch(path, options = {}) {
  const secret = process.env.INTERNAL_API_SECRET;

  if (!secret) {
    throw new Error("INTERNAL_API_SECRET is not set");
  }
  if (!API_BASE && !path.startsWith("http")) {
    throw new Error("MCQ_API_URL is not set");
  }

  const url = path.startsWith("http") ? path : `${API_BASE}${path}`;
  const headers = new Headers(options.headers);

  headers.set("x-internal-secret", secret);

  return fetch(url, {
    ...options,
    headers,
  });
}
