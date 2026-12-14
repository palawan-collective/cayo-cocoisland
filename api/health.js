import { neon } from "@neondatabase/serverless";

/**
 * Private database health check.
 *
 * Set HEALTHCHECK_TOKEN and DATABASE_URL in the hosting environment, then call:
 *   GET /api/health  with header  x-health-token: <HEALTHCHECK_TOKEN>
 *
 * Without HEALTHCHECK_TOKEN the route behaves as if it does not exist. It never
 * returns database versions, connection details or raw errors.
 */
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const expected = process.env.HEALTHCHECK_TOKEN;
  if (!expected) return res.status(404).json({ ok: false, error: "Not found" });

  const supplied = req.headers["x-health-token"];
  if (typeof supplied !== "string" || supplied !== expected) {
    return res.status(401).json({ ok: false, error: "Unauthorized" });
  }

  if (!process.env.DATABASE_URL) return res.status(503).json({ ok: false });

  try {
    const sql = neon(process.env.DATABASE_URL);
    await sql`SELECT 1`;
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error("Database health check failed", error);
    return res.status(503).json({ ok: false });
  }
}
