// Best-effort, per-process throttle so one viewer cannot inflate an item's view counter by
// replaying the action. Not shared across server instances, which is fine for a vanity counter.

const WINDOW_MS = 30 * 60 * 1000;
const MAX_ENTRIES = 10_000;
const seen = new Map<string, number>();

/** Returns true when this viewer/item pair should be counted now (and records it). */
export function shouldCountView(viewerKey: string, itemId: string, now: number = Date.now()): boolean {
    const key = `${viewerKey}:${itemId}`;
    const last = seen.get(key);
    if (last !== undefined && now - last < WINDOW_MS) return false;

    if (seen.size >= MAX_ENTRIES) {
        for (const [k, t] of seen) {
            if (now - t >= WINDOW_MS) seen.delete(k);
        }
        if (seen.size >= MAX_ENTRIES) seen.clear();
    }
    seen.set(key, now);
    return true;
}

export function _resetViewThrottleForTests() {
    seen.clear();
}
