import { auth } from "@/auth";
import { NextRequest } from "next/server";

import { buildRateLimitKey, getClientIp } from "./clientKey";

const rateLimitStore = new Map<string, { count: number; resetAt: number }>();

// Rate-limit key: authenticated user id, else a TRUSTED source address only.
// Config (see clientKey.ts): AI_TRUSTED_IP_HEADER = header your proxy always overwrites
// (e.g. x-vercel-forwarded-for / cf-connecting-ip); AI_TRUSTED_PROXY_HOPS = number of
// trusted proxies in front of the app (default 1, takes the last x-forwarded-for hop).
function ratelimitKey(req: NextRequest, userId?: string | null): string {
  const ip = getClientIp((name) => req.headers.get(name), {
    trustedHeader: process.env.AI_TRUSTED_IP_HEADER,
    trustedHops: process.env.AI_TRUSTED_PROXY_HOPS ? Number(process.env.AI_TRUSTED_PROXY_HOPS) : undefined,
  });
  return buildRateLimitKey(userId, ip);
}

function consume(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = rateLimitStore.get(key);
  if (!entry || now > entry.resetAt) {
    rateLimitStore.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count++;
  return true;
}

export function checkRateLimit(
  req: NextRequest,
  maxRequests: number,
  windowMs: number,
  userId?: string | null
): boolean {
  return consume(ratelimitKey(req, userId), maxRequests, windowMs);
}

/** Per-user usage cap (e.g. jobs per hour), independent of the short burst limit. */
export function checkUserQuota(userId: string, maxRequests: number, windowMs: number): boolean {
  return consume(`quota:${userId}:${windowMs}`, maxRequests, windowMs);
}

export async function requireAuth(): Promise<string | null> {
  try {
    const session = await auth();
    return session?.user?.id ?? null;
  } catch {
    return null;
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitStore) {
    if (now > entry.resetAt + 60000) rateLimitStore.delete(key);
  }
}, 5 * 60 * 1000);
