// Pure helpers shared by the marketplace/creator server actions (no I/O, unit-tested).

export const LIMITS = {
    title: 100,
    description: 2000,
    reviewText: 2000,
    reportReason: 100,
    reportDetails: 2000,
    displayName: 50,
    bio: 1000,
    url: 2048,
    keywords: 64,
    keywordLength: 40,
} as const;

/** Escapes text for interpolation into HTML (email bodies). */
export function escapeHtml(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** Reviews are whole stars from 1 to 5 (rejects fractions, NaN, strings, Infinity). */
export function isValidRating(rating: unknown): rating is number {
    return typeof rating === 'number' && Number.isInteger(rating) && rating >= 1 && rating <= 5;
}

/** Canonical form of a creator handle: "@" + lowercase letters, digits and underscores (3-20). */
export function normalizeHandle(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const stripped = raw.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_]{3,20}$/.test(stripped)) return null;
    return `@${stripped}`;
}

/** Trimmed string within [min, max] characters, or null when invalid. */
export function cleanText(value: unknown, max: number, min = 0): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (trimmed.length < min || trimmed.length > max) return null;
    return trimmed;
}

/**
 * Empty string (clears the field), an absolute http(s) URL, or an own upload path
 * ("/uploads/..." as returned by uploadImage), of reasonable length.
 */
export function isValidPhotoUrl(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    if (value === '') return true;
    if (value.length > LIMITS.url) return false;
    if (value.startsWith('/uploads/')) return !value.includes('..') && !/[\\\s]/.test(value);
    try {
        const url = new URL(value);
        return url.protocol === 'https:' || url.protocol === 'http:';
    } catch {
        return false;
    }
}

/** Unique, bounded list of lower-case search tokens. */
export function buildSearchKeywords(parts: string[]): string[] {
    const seen = new Set<string>();
    for (const part of parts) {
        for (const token of part.toLowerCase().split(/\s+/)) {
            if (!token || token.length > LIMITS.keywordLength) continue;
            seen.add(token);
            if (seen.size >= LIMITS.keywords) return [...seen];
        }
    }
    return [...seen];
}
