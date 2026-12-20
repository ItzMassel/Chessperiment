/**
 * Pure helpers for changing the board size/shape. A board is made of three things that are
 * all keyed by a square id ("x,y" on square boards): the active squares, the placed pieces
 * and the per-square logic. They must always be moved and trimmed together, otherwise
 * pieces or logic stay behind on squares that no longer exist (or on the wrong square).
 */

export interface BoardParts<P = unknown, L = unknown> {
    activeSquares: Set<string>;
    placedPieces: Record<string, P>;
    squareLogic: Record<string, L>;
}

const parseKey = (key: string): { x: number; y: number } | null => {
    const [x, y] = key.split(',').map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    return { x, y };
};

/**
 * Resizes a square board to newCols x newRows. Everything is first moved by
 * (shiftX, shiftY) (used when growing/shrinking from the left or top edge) and then
 * everything outside the new bounds is dropped. Squares that did not exist before
 * (outside the old bounds, after the shift) become active.
 */
export function resizeSquareBoard<P, L extends { squareId?: string }>(
    state: BoardParts<P, L>,
    oldCols: number,
    oldRows: number,
    newCols: number,
    newRows: number,
    shiftX = 0,
    shiftY = 0
): BoardParts<P, L> {
    const move = (key: string): string | null => {
        const c = parseKey(key);
        if (!c) return null;
        const x = c.x + shiftX;
        const y = c.y + shiftY;
        if (x < 0 || y < 0 || x >= newCols || y >= newRows) return null;
        return `${x},${y}`;
    };

    const activeSquares = new Set<string>();
    state.activeSquares.forEach(key => {
        const next = move(key);
        if (next) activeSquares.add(next);
    });
    for (let x = 0; x < newCols; x++) {
        for (let y = 0; y < newRows; y++) {
            const oldX = x - shiftX;
            const oldY = y - shiftY;
            if (oldX < 0 || oldY < 0 || oldX >= oldCols || oldY >= oldRows) activeSquares.add(`${x},${y}`);
        }
    }

    const placedPieces: Record<string, P> = {};
    Object.entries(state.placedPieces).forEach(([key, val]) => {
        const next = move(key);
        if (next) placedPieces[next] = val;
    });

    const squareLogic: Record<string, L> = {};
    Object.entries(state.squareLogic).forEach(([key, val]) => {
        const next = move(key);
        if (next) squareLogic[next] = val && typeof val === 'object' && 'squareId' in val ? { ...val, squareId: next } : val;
    });

    return { activeSquares, placedPieces, squareLogic };
}

/**
 * Drops pieces and square logic that are not on one of the given active squares
 * (used for hex boards, which are regenerated, and when squares are switched off).
 */
export function trimToActiveSquares<P, L>(
    pieces: Record<string, P>,
    squareLogic: Record<string, L>,
    activeSquares: Set<string>
): { placedPieces: Record<string, P>; squareLogic: Record<string, L> } {
    const placedPieces: Record<string, P> = {};
    Object.entries(pieces).forEach(([key, val]) => {
        if (activeSquares.has(key)) placedPieces[key] = val;
    });
    const logic: Record<string, L> = {};
    Object.entries(squareLogic).forEach(([key, val]) => {
        if (activeSquares.has(key)) logic[key] = val;
    });
    return { placedPieces, squareLogic: logic };
}

/** Removes the pieces standing on the given (just disabled) squares. */
export function removePiecesOnSquares<P>(pieces: Record<string, P>, squares: Iterable<string>): Record<string, P> {
    const next = { ...pieces };
    for (const key of squares) delete next[key];
    return next;
}
