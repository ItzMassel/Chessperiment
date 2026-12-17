// Minimal in-memory fixed-window rate limiter. State is per server instance (not shared
// across serverless instances / restarts), so it only blunts casual abuse; put a real
// limiter (e.g. Redis/edge) in front for anything stronger.

const buckets = new Map<string, { count: number; resetAt: number }>();
const MAX_BUCKETS = 10_000;

/** Returns true if the call is allowed, false if `key` exceeded `max` calls within `windowMs`. */
export function rateLimit(key: string, max: number, windowMs: number, now: number = Date.now()): boolean {
    if (buckets.size >= MAX_BUCKETS) {
        for (const [k, v] of buckets) {
            if (v.resetAt <= now) buckets.delete(k);
        }
        // Still full of live entries: drop the oldest ones rather than grow without bound.
        while (buckets.size >= MAX_BUCKETS) {
            const oldest = buckets.keys().next().value;
            if (oldest === undefined) break;
            buckets.delete(oldest);
        }
    }
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
        buckets.set(key, { count: 1, resetAt: now + windowMs });
        return true;
    }
    bucket.count += 1;
    return bucket.count <= max;
}

export function resetRateLimits(): void {
    buckets.clear();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_EMAIL_LENGTH = 254;
export const MIN_PASSWORD_LENGTH = 6;
// bcrypt only uses the first 72 bytes; reject longer instead of silently truncating.
export const MAX_PASSWORD_BYTES = 72;

export function isValidEmail(email: string): boolean {
    return email.length <= MAX_EMAIL_LENGTH && EMAIL_RE.test(email);
}

/** Returns an error message, or null if the password is acceptable. */
export function validatePassword(password: string): string | null {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
        return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
    }
    if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
        return `Password must be at most ${MAX_PASSWORD_BYTES} bytes`;
    }
    return null;
}
