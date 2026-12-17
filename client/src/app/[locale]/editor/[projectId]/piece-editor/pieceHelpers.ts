import type { CustomPiece } from '@/types/firestore';

const STANDARD_TYPES = ['pawn', 'knight', 'bishop', 'rook', 'queen', 'king'];

/**
 * Removes every placed copy of `removed` from the board data. Custom pieces are placed under their
 * id, `<id>_<color>` (what the board editor stores) or, in older data, their name. A name is only
 * used when it is not a standard piece and no remaining piece shares it.
 */
export function removePlacedCopies<T>(
    placedPieces: Record<string, T & { type: string }> | undefined,
    removed: Pick<CustomPiece, 'id' | 'name'>,
    remaining: Pick<CustomPiece, 'id' | 'name'>[] = []
): Record<string, T & { type: string }> {
    const source = placedPieces || {};
    const types = new Set<string>();
    if (removed.id) {
        types.add(removed.id);
        types.add(`${removed.id}_white`);
        types.add(`${removed.id}_black`);
    }
    const name = removed.name;
    if (name && !STANDARD_TYPES.includes(name.toLowerCase()) && !remaining.some(p => p.name === name)) {
        types.add(name);
    }
    const result: Record<string, T & { type: string }> = {};
    for (const [square, piece] of Object.entries(source)) {
        if (!types.has(piece?.type)) result[square] = piece;
    }
    return result;
}

/** Applies `patch` to the piece with this id (or name). `patched` tells whether it was found. */
export function patchPieceInList(
    pieces: CustomPiece[],
    pieceId: string,
    patch: (piece: CustomPiece) => Partial<CustomPiece>
): { pieces: CustomPiece[]; patched: CustomPiece | null } {
    let patched: CustomPiece | null = null;
    const next = pieces.map(p => {
        if (patched || (p.id !== pieceId && p.name !== pieceId)) return p;
        patched = { ...p, ...patch(p), updatedAt: new Date() };
        return patched;
    });
    return { pieces: next, patched };
}

/** Size that fits `width` x `height` into a `max` x `max` box, never enlarging, keeping the ratio. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
    if (width <= 0 || height <= 0) return { width: 1, height: 1 };
    const scale = Math.min(1, max / Math.max(width, height));
    return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
    };
}
