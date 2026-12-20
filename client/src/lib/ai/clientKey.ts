/**
 * Pure helper to derive a rate-limit key from request headers.
 *
 * Never trust the first x-forwarded-for entry: the client controls it. Options:
 *  - AI_TRUSTED_IP_HEADER: name of a header that your edge/proxy always overwrites
 *    (e.g. "x-vercel-forwarded-for", "cf-connecting-ip", "x-real-ip").
 *  - otherwise the x-forwarded-for entry appended by the closest trusted proxy:
 *    AI_TRUSTED_PROXY_HOPS (default 1) trusted proxies -> take the entry that many
 *    positions from the END of the list (the last hop for a single proxy).
 * Without any usable value the key is "unknown" (one shared bucket - fail closed).
 */
export interface ClientKeyOptions {
  trustedHeader?: string;
  trustedHops?: number;
}

export function getClientIp(
  getHeader: (name: string) => string | null | undefined,
  opts: ClientKeyOptions = {}
): string {
  const trustedHeader = opts.trustedHeader?.trim().toLowerCase();
  if (trustedHeader) {
    const v = getHeader(trustedHeader)?.trim();
    if (v) return v.split(',')[0].trim();
  }
  const hops = Number.isInteger(opts.trustedHops) && (opts.trustedHops as number) > 0
    ? (opts.trustedHops as number)
    : 1;
  const xff = getHeader('x-forwarded-for');
  if (xff) {
    const parts = xff.split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[Math.max(0, parts.length - hops)];
  }
  return 'unknown';
}

/** Authenticated user id wins; otherwise fall back to the trusted source address. */
export function buildRateLimitKey(userId: string | null | undefined, ip: string): string {
  return userId ? `user:${userId}` : `ip:${ip}`;
}

/** getClientIp configured from the AI_TRUSTED_IP_HEADER / AI_TRUSTED_PROXY_HOPS env vars. */
export function getTrustedClientIp(
  getHeader: (name: string) => string | null | undefined,
  env: Record<string, string | undefined> = process.env
): string {
  return getClientIp(getHeader, {
    trustedHeader: env.AI_TRUSTED_IP_HEADER,
    trustedHops: env.AI_TRUSTED_PROXY_HOPS ? Number(env.AI_TRUSTED_PROXY_HOPS) : undefined,
  });
}
