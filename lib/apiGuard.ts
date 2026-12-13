// Small guards shared by the AI routes. These endpoints spend the site
// owner's Anthropic credits and require no sign-in, so every route needs
// bounded input and a rate limit.

/** Best-effort client IP from the proxy headers Vercel sets. */
export function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

/**
 * Fixed-window limiter held in module memory. On serverless each warm
 * instance keeps its own counts, so this is a speed bump against a script
 * hammering one instance (or a runaway client loop), not a global quota.
 * A shared store (Upstash/Redis or a Supabase table) is the upgrade path.
 */
export function rateLimit(
  key: string,
  limit: number,
  windowMs: number,
  now: number = Date.now()
): { ok: true } | { ok: false; retryAfterSec: number } {
  if (buckets.size > 5000) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  }
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true };
  }
  if (bucket.count >= limit) {
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  bucket.count += 1;
  return { ok: true };
}

export function tooManyRequests(retryAfterSec: number): Response {
  return Response.json(
    { error: "You're going a bit fast. Please wait a moment and try again." },
    { status: 429, headers: { "Retry-After": String(retryAfterSec) } }
  );
}

/** Parse a JSON body into an object, or return null if it isn't one. */
export async function readJsonObject(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const MAX_PROMPT_CHARS = 8000;
